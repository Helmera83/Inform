import 'dotenv/config';
import express from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {GoogleGenAI} from '@google/genai';
import {XMLParser} from 'fast-xml-parser';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

app.use(express.json({limit: '1mb'}));

// Shared Gemini client (server-side only)
const geminiApiKey = process.env.GEMINI_API_KEY;
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {headers: {'User-Agent': 'aistudio-build'}},
    })
  : null;

// --- Security Helpers (SSRF Prevention) ---

function isBlockedIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // Private
  if (a === 192 && b === 168) return true; // Private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isBlockedIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (normalized === '::1' || normalized === '::' || normalized === '0:0:0:0:0:0:0:1') {
    return true;
  }
  // IPv4-mapped IPv6
  if (normalized.startsWith('::ffff:')) {
    const v4Part = normalized.slice(7);
    if (net.isIPv4(v4Part)) return isBlockedIPv4(v4Part);
  }
  if (
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb') ||
    normalized.startsWith('ff')
  ) {
    return true;
  }
  return false;
}

function isBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isBlockedIPv4(ip);
  if (version === 6) return isBlockedIPv6(ip);
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    throw new Error('Local or internal addresses are not allowed.');
  }

  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new Error('Restricted network address.');
    }
    return parsed;
  }

  let resolved: Array<{address: string; family: number}>;
  try {
    resolved = await dns.lookup(hostname, {all: true, verbatim: true});
  } catch {
    throw new Error('Unable to resolve feed host.');
  }

  if (!resolved.length || resolved.some((entry) => isBlockedIp(entry.address))) {
    throw new Error('Feed host resolves to a restricted address.');
  }

  return parsed;
}

async function safeFetchText(
  initialUrl: string,
  options: {maxBytes: number; timeoutMs: number; accept: string}
): Promise<{finalUrl: string; text: string; contentType: string}> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < 4; hop++) {
    const safeUrl = await assertSafeExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);

    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'FolioRSSReader/1.0 (+editorial-reader)',
          Accept: options.accept,
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error('Redirect without location header.');
        }
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }

      if (!response.ok) {
        throw new Error(`Feed responded with HTTP ${response.status}.`);
      }

      const contentType = response.headers.get('content-type') ?? '';
      const reader = response.body?.getReader();
      if (!reader) {
        const text = await response.text();
        return {finalUrl: safeUrl.toString(), text: text.slice(0, options.maxBytes), contentType};
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > options.maxBytes) {
          chunks.push(value.subarray(0, Math.max(0, options.maxBytes - (total - value.byteLength))));
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }

      const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      return {
        finalUrl: safeUrl.toString(),
        text: merged.toString('utf-8'),
        contentType,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Too many redirects while fetching URL.');
}

// --- RSS / Atom Parsing Helpers ---

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: false,
  trimValues: true,
  parseTagValue: false,
  cdataPropName: '__cdata',
});

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function getText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node).trim();
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if ('__cdata' in obj && obj.__cdata !== undefined) return getText(obj.__cdata);
    if ('#text' in obj && obj['#text'] !== undefined) return getText(obj['#text']);
    if ('@_href' in obj && typeof obj['@_href'] === 'string') return obj['@_href'];
  }
  return '';
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeImageUrl(raw: string | undefined, baseUrl: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = decodeHtmlEntities(raw).trim();
  if (!cleaned || cleaned.startsWith('data:')) return undefined;
  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return undefined;
    // Skip tiny tracking pixels
    if (/1x1|pixel|spacer|beacon|feedburner|doubleclick/i.test(resolved.href)) {
      return undefined;
    }
    return resolved.toString();
  } catch {
    return undefined;
  }
}

function sanitizeLinkUrl(raw: string | undefined, baseUrl: string): string {
  if (!raw) return baseUrl;
  const cleaned = decodeHtmlEntities(raw).trim();
  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return baseUrl;
    return resolved.toString();
  } catch {
    return baseUrl;
  }
}

function extractFirstImgFromHtml(html: string, baseUrl: string): string | undefined {
  if (!html) return undefined;
  const decoded = decodeHtmlEntities(html);
  const imgMatches = decoded.matchAll(/<img[^>]+(?:src|data-src)=["']([^"']+)["'][^>]*>/gi);
  for (const match of imgMatches) {
    const candidate = sanitizeImageUrl(match[1], baseUrl);
    if (candidate) return candidate;
  }
  return undefined;
}

function extractMediaImage(item: Record<string, unknown>, baseUrl: string): string | undefined {
  // media:content
  for (const node of asArray(item['media:content'])) {
    if (node && typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      const type = String(obj['@_type'] ?? '');
      const medium = String(obj['@_medium'] ?? '');
      const url = String(obj['@_url'] ?? '');
      if (url && (!type || type.startsWith('image/') || medium === 'image')) {
        const clean = sanitizeImageUrl(url, baseUrl);
        if (clean) return clean;
      }
    }
  }
  // media:group -> media:content / media:thumbnail
  for (const group of asArray(item['media:group'])) {
    if (group && typeof group === 'object') {
      const nested = extractMediaImage(group as Record<string, unknown>, baseUrl);
      if (nested) return nested;
    }
  }
  // media:thumbnail
  for (const node of asArray(item['media:thumbnail'])) {
    if (node && typeof node === 'object') {
      const clean = sanitizeImageUrl(String((node as Record<string, unknown>)['@_url'] ?? ''), baseUrl);
      if (clean) return clean;
    }
  }
  // enclosure
  for (const node of asArray(item.enclosure)) {
    if (node && typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      const type = String(obj['@_type'] ?? '');
      const url = String(obj['@_url'] ?? '');
      if (url && (type.startsWith('image/') || /\.(jpe?g|png|webp|avif)(\?|$)/i.test(url))) {
        const clean = sanitizeImageUrl(url, baseUrl);
        if (clean) return clean;
      }
    }
  }
  // itunes:image
  const itunesImg = item['itunes:image'];
  if (itunesImg && typeof itunesImg === 'object') {
    const clean = sanitizeImageUrl(String((itunesImg as Record<string, unknown>)['@_href'] ?? ''), baseUrl);
    if (clean) return clean;
  }
  return undefined;
}

function estimateReadTime(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.min(45, Math.ceil(words / 220)));
}

function hashId(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0).toString(36);
}

interface ParsedFeedArticle {
  id: string;
  title: string;
  link: string;
  author: string;
  publishedAt: string;
  excerpt: string;
  contentHtml: string;
  imageUrl?: string;
  categories: string[];
  readTimeMinutes: number;
}

function parseRssOrAtom(xmlText: string, feedUrl: string): {
  title: string;
  description: string;
  siteUrl: string;
  articles: ParsedFeedArticle[];
} {
  const parsed = xmlParser.parse(xmlText) as Record<string, unknown>;

  // RSS 2.0
  const rss = parsed.rss as Record<string, unknown> | undefined;
  const rdf = parsed['rdf:RDF'] as Record<string, unknown> | undefined;
  const rssChannel = (rss?.channel ?? rdf?.channel) as Record<string, unknown> | undefined;

  if (rssChannel) {
    const feedTitle = stripTags(getText(rssChannel.title)) || new URL(feedUrl).hostname;
    const feedDesc = stripTags(getText(rssChannel.description));
    const siteUrl = sanitizeLinkUrl(getText(rssChannel.link), feedUrl);
    const items = asArray(rssChannel.item ?? rdf?.item) as Array<Record<string, unknown>>;

    const articles: ParsedFeedArticle[] = items.slice(0, 24).map((item, idx) => {
      const title = stripTags(getText(item.title)) || 'Untitled Dispatch';
      const link = sanitizeLinkUrl(getText(item.link) || getText(item.guid), siteUrl);
      const author =
        stripTags(getText(item['dc:creator'] ?? item.author)) || feedTitle;
      const rawDate = getText(item.pubDate ?? item['dc:date'] ?? item.updated);
      const parsedDate = rawDate ? new Date(rawDate) : null;
      const publishedAt =
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toISOString()
          : new Date(Date.now() - idx * 3600_000).toISOString();

      const rawEncoded = getText(item['content:encoded']);
      const rawDescription = getText(item.description);
      const contentHtml = decodeHtmlEntities(rawEncoded || rawDescription || '');
      const plainSummary = stripTags(rawDescription || rawEncoded);
      const excerpt =
        plainSummary.length > 210
          ? `${plainSummary.slice(0, 207).trimEnd()}…`
          : plainSummary;

      const imageUrl =
        extractMediaImage(item, link) ??
        extractFirstImgFromHtml(rawEncoded, link) ??
        extractFirstImgFromHtml(rawDescription, link);

      const categories = asArray(item.category)
        .map((c) => stripTags(getText(c)))
        .filter(Boolean)
        .slice(0, 3);

      const guid = getText(item.guid) || link || `${feedUrl}-${idx}`;
      return {
        id: `art-${hashId(`${feedUrl}:${guid}`)}`,
        title,
        link,
        author,
        publishedAt,
        excerpt,
        contentHtml,
        imageUrl,
        categories,
        readTimeMinutes: estimateReadTime(stripTags(contentHtml) || excerpt),
      };
    });

    return {title: feedTitle, description: feedDesc, siteUrl, articles};
  }

  // Atom 1.0
  const feed = parsed.feed as Record<string, unknown> | undefined;
  if (feed) {
    const feedTitle = stripTags(getText(feed.title)) || new URL(feedUrl).hostname;
    const feedDesc = stripTags(getText(feed.subtitle));
    const linkCandidates = asArray(feed.link) as Array<Record<string, unknown>>;
    const altLink =
      linkCandidates.find((l) => l['@_rel'] === 'alternate')?.['@_href'] ??
      linkCandidates[0]?.['@_href'];
    const siteUrl = sanitizeLinkUrl(typeof altLink === 'string' ? altLink : undefined, feedUrl);

    const entries = asArray(feed.entry) as Array<Record<string, unknown>>;
    const articles: ParsedFeedArticle[] = entries.slice(0, 24).map((entry, idx) => {
      const title = stripTags(getText(entry.title)) || 'Untitled Dispatch';
      const entryLinks = asArray(entry.link) as Array<Record<string, unknown>>;
      const entryAlt =
        entryLinks.find((l) => l['@_rel'] === 'alternate')?.['@_href'] ??
        entryLinks.find((l) => !String(l['@_type'] ?? '').startsWith('image/'))?.['@_href'] ??
        entryLinks[0]?.['@_href'];
      const link = sanitizeLinkUrl(typeof entryAlt === 'string' ? entryAlt : undefined, siteUrl);

      const authorNode = asArray(entry.author)[0] as Record<string, unknown> | undefined;
      const author = stripTags(getText(authorNode?.name ?? entry.author)) || feedTitle;

      const rawDate = getText(entry.published ?? entry.updated);
      const parsedDate = rawDate ? new Date(rawDate) : null;
      const publishedAt =
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toISOString()
          : new Date(Date.now() - idx * 3600_000).toISOString();

      const rawContent = getText(entry.content);
      const rawSummary = getText(entry.summary);
      const contentHtml = decodeHtmlEntities(rawContent || rawSummary || '');
      const plainSummary = stripTags(rawSummary || rawContent);
      const excerpt =
        plainSummary.length > 210
          ? `${plainSummary.slice(0, 207).trimEnd()}…`
          : plainSummary;

      const enclosureImg = entryLinks.find(
        (l) => l['@_rel'] === 'enclosure' && String(l['@_type'] ?? '').startsWith('image/')
      )?.['@_href'];

      const imageUrl =
        extractMediaImage(entry, link) ??
        sanitizeImageUrl(typeof enclosureImg === 'string' ? enclosureImg : undefined, link) ??
        extractFirstImgFromHtml(rawContent, link) ??
        extractFirstImgFromHtml(rawSummary, link);

      const categories = asArray(entry.category)
        .map((c) => {
          if (c && typeof c === 'object') {
            return stripTags(String((c as Record<string, unknown>)['@_term'] ?? getText(c)));
          }
          return stripTags(getText(c));
        })
        .filter(Boolean)
        .slice(0, 3);

      const entryId = getText(entry.id) || link || `${feedUrl}-${idx}`;
      return {
        id: `art-${hashId(`${feedUrl}:${entryId}`)}`,
        title,
        link,
        author,
        publishedAt,
        excerpt,
        contentHtml,
        imageUrl,
        categories,
        readTimeMinutes: estimateReadTime(stripTags(contentHtml) || excerpt),
      };
    });

    return {title: feedTitle, description: feedDesc, siteUrl, articles};
  }

  throw new Error('Unrecognized RSS or Atom feed format.');
}

// --- API Routes ---

app.get('/api/health', (_req, res) => {
  res.json({ok: true});
});

app.get('/api/rss', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({error: 'Missing feed url parameter.'});
    return;
  }

  try {
    const {finalUrl, text} = await safeFetchText(rawUrl, {
      maxBytes: 2_500_000,
      timeoutMs: 10_000,
      accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
    });
    const feed = parseRssOrAtom(text, finalUrl);
    res.json({...feed, feedUrl: finalUrl});
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to fetch RSS feed.';
    res.status(502).json({error: message});
  }
});

app.get('/api/og-image', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({error: 'Missing url parameter.'});
    return;
  }

  try {
    const {finalUrl, text} = await safeFetchText(rawUrl, {
      maxBytes: 260_000,
      timeoutMs: 7_000,
      accept: 'text/html,application/xhtml+xml;q=0.9',
    });

    const patterns = [
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
      /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image(?::src)?["']/i,
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match?.[1]) {
        const clean = sanitizeImageUrl(match[1], finalUrl);
        if (clean) {
          res.json({imageUrl: clean});
          return;
        }
      }
    }

    res.json({imageUrl: null});
  } catch {
    res.json({imageUrl: null});
  }
});

// Validated Art-Directed Cover Spec (rendered safely as React SVG)
const ALLOWED_MOTIFS = ['horizon', 'arch', 'orbit', 'monolith', 'grid', 'waves'] as const;
type CoverMotif = (typeof ALLOWED_MOTIFS)[number];

interface CoverArtworkSpec {
  background: string;
  primary: string;
  secondary: string;
  accent: string;
  motif: CoverMotif;
  focalX: number;
  focalY: number;
  rotation: number;
  caption: string;
}

function isValidHex(color: unknown): color is string {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color);
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function validateCoverSpec(raw: unknown): CoverArtworkSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const motif = ALLOWED_MOTIFS.includes(obj.motif as CoverMotif)
    ? (obj.motif as CoverMotif)
    : 'monolith';

  if (!isValidHex(obj.background) || !isValidHex(obj.primary) || !isValidHex(obj.secondary) || !isValidHex(obj.accent)) {
    return null;
  }

  return {
    background: obj.background,
    primary: obj.primary,
    secondary: obj.secondary,
    accent: obj.accent,
    motif,
    focalX: clamp(obj.focalX, 20, 80, 52),
    focalY: clamp(obj.focalY, 22, 78, 48),
    rotation: clamp(obj.rotation, -30, 30, 0),
    caption: typeof obj.caption === 'string' ? obj.caption.slice(0, 72) : 'Editorial Illustration',
  };
}

app.post('/api/generate-cover', async (req, res) => {
  if (!ai) {
    res.status(503).json({
      error: 'AI art direction is unavailable because no server API key is configured.',
    });
    return;
  }

  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 200) : '';
  const excerpt = typeof req.body?.excerpt === 'string' ? req.body.excerpt.trim().slice(0, 400) : '';
  const category = typeof req.body?.category === 'string' ? req.body.category.trim().slice(0, 60) : 'Editorial';

  if (!title) {
    res.status(400).json({error: 'Article title is required.'});
    return;
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Design a refined, museum-grade minimalist magazine cover illustration specification for this article.

Category: ${category}
Title: ${title}
Summary: ${excerpt || 'Long-form editorial feature.'}

Choose an understated archival print palette (no neon colors, no pure #00ff00/#ff00ff), a geometric motif that evokes the subject matter, composition coordinates, and a crisp 3-6 word editorial caption.`,
      system_instruction:
        'You are the art director of an independent print magazine similar to Kinfolk, Monocle, and Aperture. Respond strictly with valid JSON matching the schema.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            background: {type: 'string', description: '6-digit hex color for muted archival paper/slate background'},
            primary: {type: 'string', description: '6-digit hex color for dominant geometric shape'},
            secondary: {type: 'string', description: '6-digit hex color for supporting architectural layer'},
            accent: {type: 'string', description: '6-digit hex color for subtle focal mark'},
            motif: {
              type: 'string',
              enum: ['horizon', 'arch', 'orbit', 'monolith', 'grid', 'waves'],
            },
            focalX: {type: 'number', description: 'Horizontal focal point between 20 and 80'},
            focalY: {type: 'number', description: 'Vertical focal point between 22 and 78'},
            rotation: {type: 'number', description: 'Gentle angle between -25 and 25'},
            caption: {type: 'string', description: 'Short 3-6 word editorial plate caption'},
          },
          required: ['background', 'primary', 'secondary', 'accent', 'motif', 'focalX', 'focalY', 'rotation', 'caption'],
        },
      },
    });

    const jsonText = interaction.output_text?.trim();
    if (!jsonText) {
      throw new Error('No art direction response returned.');
    }

    const parsedSpec = validateCoverSpec(JSON.parse(jsonText));
    if (!parsedSpec) {
      throw new Error('Received invalid cover specification.');
    }

    res.json({spec: parsedSpec});
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Cover generation failed.';
    res.status(502).json({error: message});
  }
});

// --- Vite Middleware / Static Serving ---

async function start() {
  if (!isProduction) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Vite 8 still injects /@vite/client with a fallback WebSocket port (24678)
    // in middlewareMode even when hmr/ws are false. Neutralize the WS transport
    // client-side while preserving updateStyle/removeStyle/createHotContext exports.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in middleware mode */'
          )
          .replace(
            'setupForwardConsoleHandler(transport, forwardConsole);',
            '/* Forward console disabled in middleware mode */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          )
          .replace('wsTransport.send(data);', '/* HMR WebSocket disabled */');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.get('/dev-sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(
        `self.addEventListener('install',()=>self.skipWaiting());` +
          `self.addEventListener('activate',(e)=>e.waitUntil(` +
          `caches.keys().then((ks)=>Promise.all(ks.filter((k)=>k.startsWith('workbox-')).map((k)=>caches.delete(k))))` +
          `.then(()=>self.registration.unregister())));`
      );
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname);
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Folio server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

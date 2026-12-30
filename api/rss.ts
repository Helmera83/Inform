import type {IncomingMessage, ServerResponse} from 'node:http';
import dns from 'node:dns/promises';
import net from 'node:net';
import {XMLParser} from 'fast-xml-parser';

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function getQueryParam(
  req: IncomingMessage & {query?: Record<string, unknown>},
  key: string
): string {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string') return fromQuery.trim();
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') return fromQuery[0].trim();
  try {
    const parsed = new URL(req.url ?? '', 'http://localhost');
    return parsed.searchParams.get(key)?.trim() ?? '';
  } catch {
    return '';
  }
}

// --- Security Helpers (SSRF Prevention) ---

function isBlockedIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (normalized === '::1' || normalized === '::' || normalized === '0:0:0:0:0:0:0:1') {
    return true;
  }
  if (normalized.startsWith('::ffff:')) {
    const v4Part = normalized.slice(7);
    if (net.isIPv4(v4Part)) return isBlockedIPv4(v4Part);
  }
  return (
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb') ||
    normalized.startsWith('ff')
  );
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

async function safeFetchText(initialUrl: string): Promise<{finalUrl: string; text: string}> {
  let currentUrl = initialUrl;
  const maxBytes = 2_500_000;
  const timeoutMs = 10_000;

  for (let hop = 0; hop < 4; hop++) {
    const safeUrl = await assertSafeExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'FolioRSSReader/1.0 (+editorial-reader)',
          Accept:
            'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new Error('Redirect without location header.');
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }

      if (!response.ok) {
        throw new Error(`Feed responded with HTTP ${response.status}.`);
      }

      const reader = response.body?.getReader();
      if (!reader) {
        const text = await response.text();
        return {finalUrl: safeUrl.toString(), text: text.slice(0, maxBytes)};
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          chunks.push(value.subarray(0, Math.max(0, maxBytes - (total - value.byteLength))));
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }

      return {
        finalUrl: safeUrl.toString(),
        text: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf-8'),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Too many redirects while fetching URL.');
}

// --- RSS / Atom Parsing ---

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
  for (const group of asArray(item['media:group'])) {
    if (group && typeof group === 'object') {
      const nested = extractMediaImage(group as Record<string, unknown>, baseUrl);
      if (nested) return nested;
    }
  }
  for (const node of asArray(item['media:thumbnail'])) {
    if (node && typeof node === 'object') {
      const clean = sanitizeImageUrl(
        String((node as Record<string, unknown>)['@_url'] ?? ''),
        baseUrl
      );
      if (clean) return clean;
    }
  }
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
  const itunesImg = item['itunes:image'];
  if (itunesImg && typeof itunesImg === 'object') {
    const clean = sanitizeImageUrl(
      String((itunesImg as Record<string, unknown>)['@_href'] ?? ''),
      baseUrl
    );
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

function parseRssOrAtom(xmlText: string, feedUrl: string) {
  const parsed = xmlParser.parse(xmlText) as Record<string, unknown>;

  const rss = parsed.rss as Record<string, unknown> | undefined;
  const rdf = parsed['rdf:RDF'] as Record<string, unknown> | undefined;
  const rssChannel = (rss?.channel ?? rdf?.channel) as Record<string, unknown> | undefined;

  if (rssChannel) {
    const feedTitle = stripTags(getText(rssChannel.title)) || new URL(feedUrl).hostname;
    const feedDesc = stripTags(getText(rssChannel.description));
    const siteUrl = sanitizeLinkUrl(getText(rssChannel.link), feedUrl);
    const items = asArray(rssChannel.item ?? rdf?.item) as Array<Record<string, unknown>>;

    const articles = items.slice(0, 24).map((item, idx) => {
      const title = stripTags(getText(item.title)) || 'Untitled Dispatch';
      const link = sanitizeLinkUrl(getText(item.link) || getText(item.guid), siteUrl);
      const author = stripTags(getText(item['dc:creator'] ?? item.author)) || feedTitle;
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
        plainSummary.length > 210 ? `${plainSummary.slice(0, 207).trimEnd()}…` : plainSummary;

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

    return {title: feedTitle, description: feedDesc, siteUrl, articles, feedUrl};
  }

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
    const articles = entries.slice(0, 24).map((entry, idx) => {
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
        plainSummary.length > 210 ? `${plainSummary.slice(0, 207).trimEnd()}…` : plainSummary;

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

    return {title: feedTitle, description: feedDesc, siteUrl, articles, feedUrl};
  }

  throw new Error('Unrecognized RSS or Atom feed format.');
}

export default async function handler(
  req: IncomingMessage & {query?: Record<string, unknown>},
  res: ServerResponse
) {
  if (req.method !== 'GET') {
    sendJson(res, 405, {error: 'Method not allowed.'});
    return;
  }

  const rawUrl = getQueryParam(req, 'url');
  if (!rawUrl) {
    sendJson(res, 400, {error: 'Missing feed url parameter.'});
    return;
  }

  try {
    const {finalUrl, text} = await safeFetchText(rawUrl);
    const feed = parseRssOrAtom(text, finalUrl);
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    sendJson(res, 200, feed);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to fetch RSS feed.';
    sendJson(res, 502, {error: message});
  }
}

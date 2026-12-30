export interface ImportedFeedArticle {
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

export interface ImportedFeedResult {
  kind: 'feed';
  title: string;
  description: string;
  siteUrl: string;
  articles: ImportedFeedArticle[];
}

export interface ImportedOpmlEntry {
  title: string;
  url: string;
  siteUrl?: string;
  folder?: string;
}

export interface ImportedOpmlResult {
  kind: 'opml';
  feeds: ImportedOpmlEntry[];
}

export type ParsedXmlImport = ImportedFeedResult | ImportedOpmlResult;

function hashId(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0).toString(36);
}

function stripTags(html: string): string {
  if (!html) return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
  }
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function sanitizeHttpUrl(raw: string | null | undefined, baseUrl?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return undefined;
    return resolved.toString();
  } catch {
    return undefined;
  }
}

function sanitizeImageUrl(raw: string | null | undefined, baseUrl?: string): string | undefined {
  const clean = sanitizeHttpUrl(raw, baseUrl);
  if (!clean) return undefined;
  if (/1x1|pixel|spacer|beacon|feedburner|doubleclick/i.test(clean)) return undefined;
  return clean;
}

function estimateReadTime(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.min(45, Math.ceil(words / 220)));
}

function getChildByLocalName(parent: Element, localName: string): Element | null {
  for (const child of Array.from(parent.children)) {
    if (child.localName?.toLowerCase() === localName.toLowerCase()) {
      return child;
    }
  }
  return null;
}

function getChildrenByLocalName(parent: Element, localName: string): Element[] {
  return Array.from(parent.children).filter(
    (child) => child.localName?.toLowerCase() === localName.toLowerCase()
  );
}

function getChildText(parent: Element, names: string[]): string {
  for (const name of names) {
    const el = getChildByLocalName(parent, name);
    const val = el?.textContent?.trim();
    if (val) return val;
  }
  return '';
}

function extractFirstImgFromHtml(html: string, baseUrl?: string): string | undefined {
  if (!html) return undefined;
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const imgs = Array.from(doc.querySelectorAll('img'));
    for (const img of imgs) {
      const candidate = sanitizeImageUrl(
        img.getAttribute('src') ?? img.getAttribute('data-src'),
        baseUrl
      );
      if (candidate) return candidate;
    }
  }
  return undefined;
}

function extractMediaImage(item: Element, baseUrl?: string): string | undefined {
  const allDescendants = Array.from(item.getElementsByTagName('*'));
  for (const el of allDescendants) {
    const local = el.localName?.toLowerCase();
    if (local === 'content' || local === 'thumbnail') {
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      const medium = (el.getAttribute('medium') ?? '').toLowerCase();
      const url = el.getAttribute('url');
      if (url && (!type || type.startsWith('image/') || medium === 'image')) {
        const clean = sanitizeImageUrl(url, baseUrl);
        if (clean) return clean;
      }
    } else if (local === 'enclosure') {
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      const url = el.getAttribute('url');
      if (url && (type.startsWith('image/') || /\.(jpe?g|png|webp|avif)(\?|$)/i.test(url))) {
        const clean = sanitizeImageUrl(url, baseUrl);
        if (clean) return clean;
      }
    } else if (local === 'image') {
      const href = el.getAttribute('href');
      if (href) {
        const clean = sanitizeImageUrl(href, baseUrl);
        if (clean) return clean;
      }
    }
  }
  return undefined;
}

function parseOpml(doc: Document): ImportedOpmlResult {
  const seen = new Set<string>();
  const feeds: ImportedOpmlEntry[] = [];

  const walkOutlines = (parent: Element, folder?: string) => {
    for (const outline of getChildrenByLocalName(parent, 'outline')) {
      const xmlUrl = sanitizeHttpUrl(
        outline.getAttribute('xmlUrl') ?? outline.getAttribute('xmlurl')
      );
      const text =
        outline.getAttribute('title')?.trim() ||
        outline.getAttribute('text')?.trim() ||
        '';
      const siteUrl = sanitizeHttpUrl(
        outline.getAttribute('htmlUrl') ?? outline.getAttribute('htmlurl')
      );

      if (xmlUrl) {
        const key = xmlUrl.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          let fallbackTitle = text;
          if (!fallbackTitle) {
            try {
              fallbackTitle = new URL(xmlUrl).hostname;
            } catch {
              fallbackTitle = xmlUrl;
            }
          }
          feeds.push({title: fallbackTitle, url: xmlUrl, siteUrl, folder});
        }
      } else {
        walkOutlines(outline, text || folder);
      }
    }
  };

  const body = getChildByLocalName(doc.documentElement, 'body') ?? doc.documentElement;
  walkOutlines(body);

  if (feeds.length === 0) {
    throw new Error('No RSS feed URLs were found inside this OPML file.');
  }

  return {kind: 'opml', feeds};
}

export function parseUploadedXml(xmlText: string, fileName: string): ParsedXmlImport {
  if (!xmlText.trim()) {
    throw new Error('The selected XML file is empty.');
  }

  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const parserError = doc.querySelector('parsererror');
  if (parserError) {
    throw new Error('Could not parse this file — make sure it is valid XML.');
  }

  const root = doc.documentElement;
  const rootName = root.localName?.toLowerCase() ?? '';
  const fallbackName = fileName.replace(/\.(xml|rss|atom|opml)$/i, '').trim() || 'Uploaded Feed';

  // OPML subscription list
  if (rootName === 'opml' || doc.querySelector('outline[xmlUrl], outline[xmlurl]')) {
    return parseOpml(doc);
  }

  // RSS 2.0 or RDF RSS 1.0
  const channel =
    rootName === 'rss' || rootName === 'rdf'
      ? getChildByLocalName(root, 'channel')
      : rootName === 'channel'
        ? root
        : null;

  if (channel) {
    const title = stripTags(getChildText(channel, ['title'])) || fallbackName;
    const description = stripTags(getChildText(channel, ['description']));
    const siteUrl = sanitizeHttpUrl(getChildText(channel, ['link'])) ?? '';

    const directItems = getChildrenByLocalName(channel, 'item');
    const items = directItems.length > 0 ? directItems : getChildrenByLocalName(root, 'item');

    const articles: ImportedFeedArticle[] = items.slice(0, 50).map((item, idx) => {
      const itemTitle = stripTags(getChildText(item, ['title'])) || 'Untitled Dispatch';
      const rawLink = getChildText(item, ['link', 'guid']);
      const link = sanitizeHttpUrl(rawLink, siteUrl || undefined) ?? siteUrl;
      const author = stripTags(getChildText(item, ['creator', 'author'])) || title;
      const rawDate = getChildText(item, ['pubDate', 'date', 'updated']);
      const parsedDate = rawDate ? new Date(rawDate) : null;
      const publishedAt =
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toISOString()
          : new Date(Date.now() - idx * 3600_000).toISOString();

      const rawEncoded = getChildText(item, ['encoded']);
      const rawDescription = getChildText(item, ['description']);
      const contentHtml = rawEncoded || rawDescription || '';
      const plainSummary = stripTags(rawDescription || rawEncoded);
      const excerpt =
        plainSummary.length > 210
          ? `${plainSummary.slice(0, 207).trimEnd()}…`
          : plainSummary;

      const imageUrl =
        extractMediaImage(item, link || undefined) ??
        extractFirstImgFromHtml(rawEncoded, link || undefined) ??
        extractFirstImgFromHtml(rawDescription, link || undefined);

      const categories = getChildrenByLocalName(item, 'category')
        .map((c) => stripTags(c.textContent ?? ''))
        .filter(Boolean)
        .slice(0, 3);

      const guid = getChildText(item, ['guid']) || link || `${fileName}-${idx}`;
      return {
        id: `xml-${hashId(`${fileName}:${guid}`)}`,
        title: itemTitle,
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

    if (articles.length === 0) {
      throw new Error('This RSS XML file does not contain any articles.');
    }

    return {kind: 'feed', title, description, siteUrl, articles};
  }

  // Atom 1.0
  if (rootName === 'feed') {
    const title = stripTags(getChildText(root, ['title'])) || fallbackName;
    const description = stripTags(getChildText(root, ['subtitle']));
    const feedLinks = getChildrenByLocalName(root, 'link');
    const altLink =
      feedLinks.find((l) => l.getAttribute('rel') === 'alternate')?.getAttribute('href') ??
      feedLinks[0]?.getAttribute('href');
    const siteUrl = sanitizeHttpUrl(altLink) ?? '';

    const entries = getChildrenByLocalName(root, 'entry');
    const articles: ImportedFeedArticle[] = entries.slice(0, 50).map((entry, idx) => {
      const itemTitle = stripTags(getChildText(entry, ['title'])) || 'Untitled Dispatch';
      const entryLinks = getChildrenByLocalName(entry, 'link');
      const altHref =
        entryLinks.find((l) => l.getAttribute('rel') === 'alternate')?.getAttribute('href') ??
        entryLinks.find((l) => !(l.getAttribute('type') ?? '').startsWith('image/'))?.getAttribute('href') ??
        entryLinks[0]?.getAttribute('href');
      const link = sanitizeHttpUrl(altHref, siteUrl || undefined) ?? siteUrl;

      const authorEl = getChildByLocalName(entry, 'author');
      const author =
        stripTags(authorEl ? getChildText(authorEl, ['name']) || authorEl.textContent || '' : '') ||
        title;

      const rawDate = getChildText(entry, ['published', 'updated']);
      const parsedDate = rawDate ? new Date(rawDate) : null;
      const publishedAt =
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toISOString()
          : new Date(Date.now() - idx * 3600_000).toISOString();

      const rawContent = getChildText(entry, ['content']);
      const rawSummary = getChildText(entry, ['summary']);
      const contentHtml = rawContent || rawSummary || '';
      const plainSummary = stripTags(rawSummary || rawContent);
      const excerpt =
        plainSummary.length > 210
          ? `${plainSummary.slice(0, 207).trimEnd()}…`
          : plainSummary;

      const enclosureHref = entryLinks
        .find(
          (l) =>
            l.getAttribute('rel') === 'enclosure' &&
            (l.getAttribute('type') ?? '').startsWith('image/')
        )
        ?.getAttribute('href');

      const imageUrl =
        extractMediaImage(entry, link || undefined) ??
        sanitizeImageUrl(enclosureHref, link || undefined) ??
        extractFirstImgFromHtml(rawContent, link || undefined) ??
        extractFirstImgFromHtml(rawSummary, link || undefined);

      const categories = getChildrenByLocalName(entry, 'category')
        .map((c) => stripTags(c.getAttribute('term') || c.textContent || ''))
        .filter(Boolean)
        .slice(0, 3);

      const entryId = getChildText(entry, ['id']) || link || `${fileName}-${idx}`;
      return {
        id: `xml-${hashId(`${fileName}:${entryId}`)}`,
        title: itemTitle,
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

    if (articles.length === 0) {
      throw new Error('This Atom XML file does not contain any entries.');
    }

    return {kind: 'feed', title, description, siteUrl, articles};
  }

  throw new Error('Unrecognized XML format. Please upload an RSS, Atom, or OPML file.');
}

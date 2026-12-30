import type {IncomingMessage, ServerResponse} from 'node:http';
import dns from 'node:dns/promises';
import net from 'node:net';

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

function isBlockedIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function isBlockedIPv6(ip: string): boolean {
  const n = ip.toLowerCase().trim();
  if (n === '::1' || n === '::' || n === '0:0:0:0:0:0:0:1') return true;
  if (n.startsWith('::ffff:')) {
    const v4 = n.slice(7);
    if (net.isIPv4(v4)) return isBlockedIPv4(v4);
  }
  return (
    n.startsWith('fc') ||
    n.startsWith('fd') ||
    n.startsWith('fe8') ||
    n.startsWith('fe9') ||
    n.startsWith('fea') ||
    n.startsWith('feb') ||
    n.startsWith('ff')
  );
}

function isBlockedIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) return isBlockedIPv4(ip);
  if (v === 6) return isBlockedIPv6(ip);
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Invalid protocol.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Blocked host.');
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw new Error('Blocked IP.');
    return parsed;
  }
  const resolved = await dns.lookup(host, {all: true, verbatim: true});
  if (!resolved.length || resolved.some((e) => isBlockedIp(e.address))) {
    throw new Error('Blocked IP.');
  }
  return parsed;
}

function sanitizeImageUrl(raw: string, baseUrl: string): string | null {
  const cleaned = raw.replace(/&amp;/gi, '&').trim();
  if (!cleaned || cleaned.startsWith('data:')) return null;
  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    if (/1x1|pixel|spacer|beacon|feedburner|doubleclick/i.test(resolved.href)) return null;
    return resolved.toString();
  } catch {
    return null;
  }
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
    sendJson(res, 400, {error: 'Missing url parameter.'});
    return;
  }

  try {
    let currentUrl = rawUrl;
    for (let hop = 0; hop < 4; hop++) {
      const safeUrl = await assertSafeExternalUrl(currentUrl);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7_000);
      try {
        const response = await fetch(safeUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'FolioRSSReader/1.0 (+editorial-reader)',
            Accept: 'text/html,application/xhtml+xml;q=0.9',
          },
        });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location');
          if (!location) break;
          currentUrl = new URL(location, safeUrl).toString();
          continue;
        }
        if (!response.ok) break;
        const text = (await response.text()).slice(0, 260_000);
        const patterns = [
          /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
          /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
          /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i,
          /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image(?::src)?["']/i,
        ];
        for (const pattern of patterns) {
          const match = text.match(pattern);
          if (match?.[1]) {
            const clean = sanitizeImageUrl(match[1], safeUrl.toString());
            if (clean) {
              res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
              sendJson(res, 200, {imageUrl: clean});
              return;
            }
          }
        }
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    sendJson(res, 200, {imageUrl: null});
  } catch {
    sendJson(res, 200, {imageUrl: null});
  }
}

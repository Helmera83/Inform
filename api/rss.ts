import type {IncomingMessage, ServerResponse} from 'node:http';
import {fetchAndParseRssFeed} from '../lib/rssCore';

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function getQueryParam(req: IncomingMessage & {query?: Record<string, unknown>}, key: string): string {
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
    const feed = await fetchAndParseRssFeed(rawUrl);
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    sendJson(res, 200, feed);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to fetch RSS feed.';
    sendJson(res, 502, {error: message});
  }
}

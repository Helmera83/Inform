import type {IncomingMessage, ServerResponse} from 'node:http';
import {lookupOgImage} from '../lib/rssCore';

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
    sendJson(res, 400, {error: 'Missing url parameter.'});
    return;
  }

  try {
    const imageUrl = await lookupOgImage(rawUrl);
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    sendJson(res, 200, {imageUrl});
  } catch {
    sendJson(res, 200, {imageUrl: null});
  }
}

import type {IncomingMessage, ServerResponse} from 'node:http';
import {generateCoverSpec} from '../lib/rssCore';

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(
  req: IncomingMessage & {body?: unknown}
): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > 1_000_000) {
      throw new Error('Request payload too large.');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export default async function handler(
  req: IncomingMessage & {body?: unknown},
  res: ServerResponse
) {
  if (req.method !== 'POST') {
    sendJson(res, 405, {error: 'Method not allowed.'});
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, {error: 'Invalid request body.'});
    return;
  }

  const title = typeof body.title === 'string' ? body.title : '';
  const excerpt = typeof body.excerpt === 'string' ? body.excerpt : '';
  const category = typeof body.category === 'string' ? body.category : 'Editorial';

  const result = await generateCoverSpec({title, excerpt, category});
  sendJson(res, result.status, result.body);
}

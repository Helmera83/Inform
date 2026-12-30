import type {IncomingMessage, ServerResponse} from 'node:http';
import {GoogleGenAI} from '@google/genai';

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
    if (total > 1_000_000) throw new Error('Request payload too large.');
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

const ALLOWED_MOTIFS = ['horizon', 'arch', 'orbit', 'monolith', 'grid', 'waves'] as const;
type CoverMotif = (typeof ALLOWED_MOTIFS)[number];

function isValidHex(color: unknown): color is string {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color);
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function validateCoverSpec(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const motif = ALLOWED_MOTIFS.includes(obj.motif as CoverMotif)
    ? (obj.motif as CoverMotif)
    : 'monolith';
  if (
    !isValidHex(obj.background) ||
    !isValidHex(obj.primary) ||
    !isValidHex(obj.secondary) ||
    !isValidHex(obj.accent)
  ) {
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

export default async function handler(
  req: IncomingMessage & {body?: unknown},
  res: ServerResponse
) {
  if (req.method !== 'POST') {
    sendJson(res, 405, {error: 'Method not allowed.'});
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    sendJson(res, 503, {
      error: 'AI art direction is unavailable because no server API key is configured.',
    });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, {error: 'Invalid request body.'});
    return;
  }

  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
  const excerpt = typeof body.excerpt === 'string' ? body.excerpt.trim().slice(0, 400) : '';
  const category =
    typeof body.category === 'string' ? body.category.trim().slice(0, 60) || 'Editorial' : 'Editorial';

  if (!title) {
    sendJson(res, 400, {error: 'Article title is required.'});
    return;
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {headers: {'User-Agent': 'aistudio-build'}},
    });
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
            background: {type: 'string'},
            primary: {type: 'string'},
            secondary: {type: 'string'},
            accent: {type: 'string'},
            motif: {type: 'string', enum: ['horizon', 'arch', 'orbit', 'monolith', 'grid', 'waves']},
            focalX: {type: 'number'},
            focalY: {type: 'number'},
            rotation: {type: 'number'},
            caption: {type: 'string'},
          },
          required: ['background', 'primary', 'secondary', 'accent', 'motif', 'focalX', 'focalY', 'rotation', 'caption'],
        },
      },
    });
    const jsonText = interaction.output_text?.trim();
    if (!jsonText) throw new Error('No art direction response returned.');
    const spec = validateCoverSpec(JSON.parse(jsonText));
    if (!spec) throw new Error('Received invalid cover specification.');
    sendJson(res, 200, {spec});
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Cover generation failed.';
    sendJson(res, 502, {error: message});
  }
}

import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const MAX_API_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

export class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 2 MB limit.');
    this.name = 'PayloadTooLargeError';
  }
}

export function isProductionRuntime(env: Record<string, string | undefined>): boolean {
  return (
    env.NODE_ENV === 'production' ||
    env.VERCEL === '1' ||
    env.VERCEL_ENV === 'production' ||
    env.VERCEL_ENV === 'preview'
  );
}

/**
 * Verifies Bearer auth against SYNC_AUTH_TOKEN using constant-time comparison.
 * - Always required when SYNC_AUTH_TOKEN is configured.
 * - Fails CLOSED in production/preview if SYNC_AUTH_TOKEN is missing.
 * - In local non-production dev without SYNC_AUTH_TOKEN configured, allows localhost requests.
 */
export function verifySyncAuth(
  req: IncomingMessage,
  env: Record<string, string | undefined>
): { ok: boolean; reason?: 'UNCONFIGURED_AUTH' | 'UNAUTHORIZED' } {
  const expected = (env.SYNC_AUTH_TOKEN ?? '').trim();

  if (!expected) {
    if (isProductionRuntime(env)) {
      return { ok: false, reason: 'UNCONFIGURED_AUTH' };
    }
    return { ok: true };
  }

  const header = req.headers.authorization;
  const authValue = Array.isArray(header) ? header[0] : (header ?? '');
  if (!authValue.startsWith('Bearer ')) {
    return { ok: false, reason: 'UNAUTHORIZED' };
  }

  const provided = authValue.slice('Bearer '.length).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: 'UNAUTHORIZED' };
  }

  return { ok: true };
}

export function verifySameOrigin(req: IncomingMessage): boolean {
  const originHeader = req.headers.origin;
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (!origin) {
    return true;
  }

  const hostHeader = req.headers['x-forwarded-host'] ?? req.headers.host;
  const rawHost = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  const host = rawHost?.split(',')[0]?.trim();
  if (!host) {
    return false;
  }

  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export function setApiSecurityHeaders(res: ServerResponse): void {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

export async function readBoundedJsonBody(
  req: IncomingMessage & { body?: unknown },
  maxBytes = MAX_API_BODY_BYTES
): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
        throw new PayloadTooLargeError();
      }
      return req.body ? JSON.parse(req.body) : {};
    }
    const serialized = JSON.stringify(req.body);
    if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
      throw new PayloadTooLargeError();
    }
    return req.body;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      if (typeof req.destroy === 'function') {
        req.destroy();
      }
      throw new PayloadTooLargeError();
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

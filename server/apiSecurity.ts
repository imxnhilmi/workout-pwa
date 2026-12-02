import type { IncomingMessage, ServerResponse } from 'node:http';

export const MAX_API_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
export const ACCESS_COOKIE_NAME = 'gymlog_at';
export const REFRESH_COOKIE_NAME = 'gymlog_rt';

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

export function isSecureRequest(
  req: IncomingMessage,
  env: Record<string, string | undefined>
): boolean {
  if (isProductionRuntime(env)) return true;
  const proto = req.headers['x-forwarded-proto'];
  const protoVal = Array.isArray(proto) ? proto[0] : proto;
  return protoVal?.split(',')[0]?.trim().toLowerCase() === 'https';
}

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie;
  const raw = Array.isArray(header) ? header.join('; ') : (header ?? '');
  const cookies: Record<string, string> = {};
  if (!raw) return cookies;

  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

export function getBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  const authValue = Array.isArray(header) ? header[0] : (header ?? '');
  if (!authValue.startsWith('Bearer ')) return null;
  const token = authValue.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function buildCookieString(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/api',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function setAuthCookies(
  res: ServerResponse,
  accessToken: string,
  refreshToken: string,
  secure: boolean
): void {
  res.setHeader('Set-Cookie', [
    buildCookieString(ACCESS_COOKIE_NAME, accessToken, 60 * 60, secure),
    buildCookieString(REFRESH_COOKIE_NAME, refreshToken, 60 * 60 * 24 * 30, secure),
  ]);
}

export function clearAuthCookies(res: ServerResponse, secure: boolean): void {
  res.setHeader('Set-Cookie', [
    buildCookieString(ACCESS_COOKIE_NAME, '', 0, secure),
    buildCookieString(REFRESH_COOKIE_NAME, '', 0, secure),
  ]);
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

import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  getSupabaseStatusFromEnv,
  pullSnapshotFromSupabase,
  pushSnapshotToSupabase,
} from '../../server/supabaseSync';

type VercelRequest = IncomingMessage & {
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

function respond(res: VercelResponse, statusCode: number, body: unknown): void {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

async function parseBody(req: VercelRequest): Promise<unknown> {
  if (req.body !== undefined) {
    return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  const actionParam = req.query?.action;
  const action = Array.isArray(actionParam) ? actionParam[0] : actionParam;

  if (req.method === 'GET' && action === 'status') {
    respond(res, 200, getSupabaseStatusFromEnv(process.env));
    return;
  }

  if (req.method === 'POST' && action === 'push') {
    try {
      const body = (await parseBody(req)) as { payload?: unknown };
      const result = await pushSnapshotToSupabase(process.env, body?.payload ?? body);
      respond(res, result.ok ? 200 : 400, result);
    } catch (err) {
      respond(res, 400, {
        ok: false,
        message: err instanceof Error ? err.message : 'Invalid JSON payload.',
      });
    }
    return;
  }

  if (req.method === 'POST' && action === 'pull') {
    const result = await pullSnapshotFromSupabase(process.env);
    respond(res, result.ok ? 200 : 400, result);
    return;
  }

  respond(res, 404, { ok: false, message: 'Unknown Supabase API route.' });
}

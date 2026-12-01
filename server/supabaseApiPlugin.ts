import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv, type Plugin } from 'vite';
import {
  getSupabaseStatusFromEnv,
  pullSnapshotFromSupabase,
  pushSnapshotToSupabase,
} from './supabaseSync';

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

async function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function supabaseApiVitePlugin(): Plugin {
  let serverEnv: Record<string, string> = {};

  return {
    name: 'supabase-api-plugin',
    configResolved(config) {
      // Load all .env vars strictly on the server (never exposed to client bundle)
      serverEnv = loadEnv(config.mode, config.root, '');
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlPath = (req.url ?? '').split('?')[0];
        if (!urlPath.startsWith('/api/supabase/')) {
          return next();
        }

        const mergedEnv: Record<string, string | undefined> = {
          ...serverEnv,
          ...process.env,
        };

        if (req.method === 'GET' && urlPath === '/api/supabase/status') {
          return sendJson(res, 200, getSupabaseStatusFromEnv(mergedEnv));
        }

        if (req.method === 'POST' && urlPath === '/api/supabase/push') {
          try {
            const raw = await readRequestBody(req);
            const parsed = raw ? (JSON.parse(raw) as { payload?: unknown }) : {};
            const result = await pushSnapshotToSupabase(mergedEnv, parsed.payload ?? parsed);
            return sendJson(res, result.ok ? 200 : 400, result);
          } catch (err) {
            return sendJson(res, 400, {
              ok: false,
              message: err instanceof Error ? err.message : 'Invalid JSON payload.',
            });
          }
        }

        if (req.method === 'POST' && urlPath === '/api/supabase/pull') {
          const result = await pullSnapshotFromSupabase(mergedEnv);
          return sendJson(res, result.ok ? 200 : 400, result);
        }

        return sendJson(res, 404, { ok: false, message: 'Unknown Supabase API route.' });
      });
    },
  };
}

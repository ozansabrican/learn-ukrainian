import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { DeckName } from './decks.js';
import { deckRoutes, type KeyedItem } from './routes/decks.js';
import { importAll } from './import.js';
import { listRoutes } from './routes/lists.js';
import type { KV } from './store/kv.js';
import { progressRoutes } from './routes/progress.js';
import { checkAdmin, wordRoutes } from './routes/words.js';
import type { ListStore } from './store/list-store.js';
import type { ProgressStore } from './store/progress-store.js';
import type { CustomWordsStore } from './words.js';

export interface AppOptions {
  /** Where data is kept, shown by /api/health */
  storage?: string;
  /** The store data is kept in (for the import) */
  kv?: KV;
  /** An old store to import from (/api/admin/import) */
  importSource?: KV;
  store: ProgressStore;
  /** Each profile's own word lists (removed / added words) */
  lists: ListStore;
  words: CustomWordsStore;
  decks: Record<DeckName, KeyedItem[]>;
  /** Enables /api/admin/* (adding words). Unset = admin disabled. */
  adminPassword?: string;
  /** The admin page's HTML, served at /admin */
  adminHtml?: string;
  /** Local dev: read the admin page from this file on every request instead */
  adminFile?: string;
  /** The app's HTML, served at / (bundled copy from `npm run gen`) */
  indexHtml?: string;
  /** Local dev: read index.html from this folder on every request instead */
  webRoot?: string;
  corsOrigin?: true | string[];
}

/** Options for the Fastify() constructor. */
export function serverOptions(logger: FastifyServerOptions['logger'] = false): FastifyServerOptions {
  return {
    logger,
    bodyLimit: 1024 * 1024,
    // Reject unknown fields instead of silently dropping them.
    ajv: { customOptions: { removeAdditional: false } },
  };
}

/** Builds a ready-to-use app (used by the tests). */
export async function buildApp(opts: AppOptions) {
  const app = Fastify(serverOptions());
  await configureApp(app, opts);
  return app;
}

/** Registers plugins and routes on an existing Fastify instance. */
export async function configureApp(
  app: FastifyInstance,
  { storage, kv, importSource, store, lists, words, decks, adminPassword, adminHtml, adminFile, indexHtml, webRoot, corsOrigin = true }: AppOptions,
) {
  await app.register(cors, { origin: corsOrigin, methods: ['GET', 'PATCH', 'PUT'] });

  app.get('/api/health', async () => ({ ok: true, storage: storage ?? 'unknown' }));
  deckRoutes(app, decks, words);
  progressRoutes(app, store);
  listRoutes(app, lists);
  if (kv && importSource) {
    const source = importSource, target = { kv, store, lists };
    app.post('/api/admin/import', async (req, reply) => {
      if (!adminPassword || !checkAdmin(req.headers.authorization, adminPassword)) {
        return reply.code(401).send({ error: 'Wrong admin password' });
      }
      try {
        return await importAll(source, target);
      } catch (err) {
        return reply.code(502).send({ error: `Old storage not readable: ${(err as Error).message}` });
      }
    });
  }
  wordRoutes(app, words, adminPassword);

  app.get('/admin', async (_req, reply) => {
    const html = adminFile ? await readFile(adminFile, 'utf8').catch(() => adminHtml) : adminHtml;
    if (!html) return reply.code(404).send({ error: 'admin page not available' });
    return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(html);
  });

  app.get('/', async (_req, reply) => {
    let html = indexHtml;
    if (webRoot) {
      // Local dev: read fresh so edits to index.html show up on reload.
      html = await readFile(join(webRoot, 'index.html'), 'utf8').catch(() => indexHtml);
    }
    if (!html) return reply.code(404).send({ error: 'index.html not available' });
    return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(html);
  });
}

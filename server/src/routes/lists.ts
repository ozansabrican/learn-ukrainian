import type { FastifyInstance } from 'fastify';
import { LIST_DECKS, type ListStore, type Lists } from '../store/list-store.js';
import { PROFILE_ID_PATTERN } from './progress.js';

const profileParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', pattern: PROFILE_ID_PATTERN } },
} as const;

/** Plain text only: no markup, sensible length. */
const text = { type: 'string', maxLength: 200, pattern: '^[^<>]*$' } as const;

const deckList = {
  type: 'object',
  additionalProperties: false,
  required: ['hidden', 'added'],
  properties: {
    hidden: { type: 'array', maxItems: 2000, items: text },
    added: {
      type: 'array',
      maxItems: 1000,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['tr', 'eng'],
        properties: { tr: { ...text, minLength: 1 }, eng: { ...text, minLength: 1 }, ex: text, exEng: text },
      },
    },
  },
} as const;

const listsBody = {
  type: 'object',
  additionalProperties: false,
  properties: Object.fromEntries(LIST_DECKS.map((d) => [d, deckList])),
} as const;

export function listRoutes(app: FastifyInstance, lists: ListStore): void {
  // Always 200: a profile without saved lists just has none ({}).
  app.get<{ Params: { id: string } }>(
    '/api/profiles/:id/lists',
    { schema: { params: profileParams } },
    async (req, reply) => {
      reply.header('cache-control', 'no-store');
      return lists.get(req.params.id);
    },
  );

  app.put<{ Params: { id: string }; Body: Lists }>(
    '/api/profiles/:id/lists',
    { schema: { params: profileParams, body: listsBody } },
    async (req) => lists.put(req.params.id, req.body),
  );
}

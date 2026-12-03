import type { KV } from './kv.js';

/**
 * A profile's own word lists (Turkish for now): words removed from the
 * built-in lists and words the learner added (e.g. from class).
 * Stored as lists/<profile>.json, replaced as a whole on every save.
 */
export const LIST_DECKS = ['tr_verbs', 'tr_nouns'] as const;
export type ListDeck = (typeof LIST_DECKS)[number];

export interface AddedWord {
  tr: string;
  eng: string;
  ex?: string;
  exEng?: string;
}
export interface DeckList {
  /** keys (the Turkish word) of words removed from the list */
  hidden: string[];
  added: AddedWord[];
}
export type Lists = Partial<Record<ListDeck, DeckList>>;

export interface ProfileLists {
  profileId: string;
  updatedAt: string | null;
  lists: Lists;
}

export class ListStore {
  constructor(private kv: KV) {}

  private key(profileId: string) {
    return `lists/${profileId}.json`;
  }

  async get(profileId: string): Promise<ProfileLists> {
    const cur = await this.kv.read(this.key(profileId));
    if (!cur) return { profileId, updatedAt: null, lists: {} };
    const doc = JSON.parse(cur.data) as { updatedAt: string; lists: Lists };
    return { profileId, updatedAt: doc.updatedAt, lists: doc.lists };
  }

  /** Replace the profile's lists (last write wins — it's one person's list). */
  async put(profileId: string, lists: Lists): Promise<ProfileLists> {
    const key = this.key(profileId);
    const updatedAt = new Date().toISOString();
    const data = JSON.stringify({ v: 1, updatedAt, lists });
    for (let attempt = 0; attempt < 5; attempt++) {
      const cur = await this.kv.read(key);
      if (await this.kv.write(key, data, cur?.version ?? null)) return { profileId, updatedAt, lists };
    }
    throw new Error(`Could not save "${key}"`);
  }
}

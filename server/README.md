# learn-ukrainian server

Small API for the app in `../index.html`: serves the word lists and syncs
learning progress across devices. Node + TypeScript + Fastify, deployed on
**Vercel**, with progress stored in **Upstash Redis** (one JSON document per
profile; Vercel Blob is still supported but its free plan allows only 2,000
writes a month, which a daily learner uses up). Locally it stores the same JSON files in `data/`, so you don't need
Vercel to develop.

## Local development

Requires Node 20.12+ (22 or 24 recommended).

```sh
cd server
npm install
npm run dev        # http://127.0.0.1:3000 — app at /, API at /api/*
```

`npm run dev` first runs `npm run gen`, which extracts the word lists from
`../index.html`. Edits to `index.html` show up on reload; re-run `gen` (or
restart dev) if you change the word lists themselves.

| Script              | What it does                                              |
| ------------------- | --------------------------------------------------------- |
| `npm run dev`       | Start with auto-reload, progress in `data/profiles/*.json` |
| `npm test`          | API + storage tests (incl. concurrent writes)             |
| `npm run typecheck` | Type-check                                                |
| `npm run gen`       | Regenerate `src/generated/` (word lists + bundled pages)  |

## Deploy to Vercel (one-time setup)

1. **Push** the repo to GitHub (`git push`).
2. **Import** it at <https://vercel.com/new>.
   - **Root Directory: `server`** (Edit → choose the `server` folder). Vercel
     detects Fastify automatically (entry: `src/index.ts`); leave build
     settings at their defaults.
   - Keep "Include files outside the root directory in the Build Step"
     enabled (the default) — the build reads `../index.html`.
3. **Add the database**: in the project → *Storage* → *Create Database* →
   **Upstash** (Redis), free plan, and connect it to the project (all
   environments). It sets `KV_REST_API_URL` / `KV_REST_API_TOKEN`; when those
   exist the server uses Redis (`/api/health` shows `"storage":"redis"`).
4. **Redeploy** (Deployments → ⋯ → Redeploy) so the function picks up the variables.
5. Open `https://<project>.vercel.app`, tap the profile button, enter your
   name. On the iPhone: open the same URL → Share → *Add to Home Screen*.

From then on every `git push` to `main` deploys automatically; pushes to other
branches get preview URLs.

**Using the real Blob store locally** (optional): `npx vercel link`, then
`npx vercel env pull .env`, and set `STORAGE=blob` and `BLOB_PREFIX=dev/` in
`.env` so local testing doesn't touch your real profiles.

## Admin page: browse and add words

Open **`/admin`** (e.g. `https://<your-app>.vercel.app/admin`, or the
"Browse or add words" link in the app's Progress tab).

- **Browsing** every deck (built-in + added words, with search) is open to
  anyone with the link.
- **Adding, editing and deleting** words needs the admin password: set an
  `ADMIN_PASSWORD` environment variable (Vercel → project → Settings →
  Environment Variables, then redeploy; locally in `server/.env`). Without it
  the page is read-only.
- Added words are saved in Blob (`words/custom.json`) and appear in the app
  the next time it opens: it fetches them on start and reloads once if they
  changed. No code change or deploy needed.
- The alphabet is complete, so letters can't be added.
- Built-in words (from `index.html`) can't be edited here; edit `index.html`
  for those.

In the app, **tap a tile in the Progress tab** to mark that letter/word
learned; tap again to undo (restores its previous points). It syncs like a
normal answer.

## How it works

- **Vercel**: `src/index.ts` runs as one Vercel Function. Vercel finds it
  because it imports `fastify` — don't add a `src/app.ts`, Vercel would pick
  that file instead. The build (`vercel-build` → `gen`) bundles the word lists
  and a copy of `index.html` into the function, which serves the app at `/`.
- **TypeScript**: Vercel compiles with the project's TypeScript 7, so
  `tsconfig.json` deliberately has no `"types"` entry (it breaks that build).
  To reproduce a Vercel build locally: `npx vercel build`.
- **Storage**: `profiles/<name>.json` in a private Blob store, holding
  `{ deck: { itemKey: points } }`. Writes are *read → merge → conditional
  write* (Blob's `ifMatch` ETag), retried on conflict, so two devices saving at
  the same moment never overwrite each other. Reads bypass the CDN cache
  (`useCache: false`) so you always get the latest copy.
- **Item keys** are the word itself (`"А а"`, `"мати"`, `"der Mann"`), not its
  position, so adding or reordering words doesn't scramble progress.

## API

| Method  | Path                         | Description                                                 |
| ------- | ---------------------------- | ----------------------------------------------------------- |
| `GET`   | `/api/health`                | `{ ok: true }`                                              |
| `GET`   | `/api/decks`                 | Decks with item counts                                      |
| `GET`   | `/api/decks/:deck/items`     | Built-in + added items of a deck, each with `key` and `custom` |
| `GET`   | `/api/words/custom`          | Only the added words (what the app loads on start)          |
| `GET`   | `/api/words/schema`          | Fields per deck (used by the admin page's forms)            |
| `GET`   | `/admin`                     | Admin page                                                  |
| `GET`   | `/api/admin/check`           | 🔒 Check the password                                        |
| `POST`  | `/api/admin/words/:deck`     | 🔒 Add a word                                                |
| `PUT`   | `/api/admin/words/:deck/:key`| 🔒 Edit an added word                                        |
| `DELETE`| `/api/admin/words/:deck/:key`| 🔒 Delete an added word                                      |
| `GET`   | `/api/profiles/:id/progress` | `{ profileId, updatedAt, progress }`, 404 if unused         |
| `PATCH` | `/api/profiles/:id/progress` | Merge `{ deck: { key: points } }`; creates the profile      |
| `GET`   | `/api/profiles/:id/lists`    | The profile's own Turkish lists (`{}` if none yet)          |
| `PUT`   | `/api/profiles/:id/lists`    | Replace them: `{ tr_verbs: { hidden: [keys], added: [{ tr, eng, ex?, exEng? }] }, tr_nouns: … }` |

Decks: `letters`, `vocab`, `nouns`, `de_verbs`, `de_nouns`. Points are clamped
to 0–10. 🔒 = needs `Authorization: Bearer <ADMIN_PASSWORD>`.

A profile id is a name you choose (3–40 chars, `a–z 0–9 - _`, lowercase).
There is no password: anyone who knows or guesses a name can read and change
that profile. Fine for personal use — pick a non-obvious name, and add real
accounts before opening it up to others.

## How the app syncs (SYNC section in `index.html`)

- localStorage stays the working copy, so the app works offline. Progress is
  stored per word key (`ua_learn_v13`); the old position-based format
  (`ua_learn_v12`) is migrated automatically on first load.
- After each answer it sends only the items that changed since the last
  successful sync (debounced), and flushes when the tab is hidden.
- On start it pushes unsent changes first, then loads the server copy.
- Switching to a name that already has data loads it; a brand-new name asks
  whether to copy this device's progress into it or start from zero.
- The Turkish word lists (words removed from the built-in lists, words added
  in Progress → Add word) are saved per profile with `PUT /lists` as a whole;
  this device's unsaved edits win, otherwise the server copy is taken.

## Layout

```
src/
  index.ts              entry point (Vercel + local): creates Fastify, listens
  create-app.ts         plugins + routes — used by index.ts and the tests
  config.ts             env vars / .env
  decks.ts              deck definitions and item key rules
  keyed.ts              adds keys to items
  words.ts              added words: fields per deck, validation, storage
  source.ts             extracts the word arrays from index.html
  store/
    progress-store.ts   per-profile merge with retry
    list-store.ts       per-profile Turkish word lists
    kv.ts               storage interface + in-memory version (tests)
    redis-kv.ts         Upstash Redis (REST, compare-and-set in Lua)
    blob-kv.ts          Vercel Blob
    file-kv.ts          local JSON files
admin/admin.html        the /admin page (bundled into the function by gen)
  routes/               HTTP routes
  generated/            (git-ignored) word lists, from `npm run gen`
scripts/gen.ts          build step
test/                   node:test tests
```

import { DurableObject } from 'cloudflare:workers';
import pkg from '../package.json';

export interface Env {
  ASSETS: Fetcher;
  STORE: DurableObjectNamespace<Store>;
  APP_TOKEN?: string;
}

const VERSION: string = pkg.version;

// A visit that starts more than this long after the previous one counts as a new check.
// Items first seen after the previous check are flagged NEW.
const VISIT_GAP_MS = 30 * 60 * 1000;

type Kind = 'marketplace' | 'events';
const KINDS: Kind[] = ['marketplace', 'events'];
const PLACE_KINDS = ['mp_location', 'ev_location', 'ev_category'] as const;
type PlaceKind = (typeof PLACE_KINDS)[number];

export interface SavedSearch {
  id: string;
  kind: Kind;
  name: string;
  params: Record<string, unknown>;
  created: number;
  updated: number;
  lastVisit: number | null;
  prevVisit: number | null;
  newCount: number;
  totalSeen: number;
}

export interface SeenItem {
  id: string;
  title: string;
  url: string;
  extra: string;
  firstSeen: number;
}

// ---------------------------------------------------------------------------
// Storage: one SQLite-backed Durable Object for the whole (single-user) app.
// ---------------------------------------------------------------------------
export class Store extends DurableObject<Env> {
  sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS searches (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        params TEXT NOT NULL,
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL,
        last_visit INTEGER,
        prev_visit INTEGER
      );
      CREATE TABLE IF NOT EXISTS seen (
        search_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL DEFAULT '',
        extra TEXT NOT NULL DEFAULT '',
        first_seen INTEGER NOT NULL,
        PRIMARY KEY (search_id, item_id)
      );
      CREATE TABLE IF NOT EXISTS places (
        kind TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        PRIMARY KEY (kind, id)
      );
    `);
  }

  private row(r: Record<string, SqlStorageValue>): SavedSearch {
    const prev = r.prev_visit as number | null;
    const id = r.id as string;
    const total = this.sql.exec('SELECT COUNT(*) AS n FROM seen WHERE search_id = ?', id).one().n as number;
    const fresh =
      prev == null
        ? 0
        : (this.sql.exec('SELECT COUNT(*) AS n FROM seen WHERE search_id = ? AND first_seen > ?', id, prev).one()
            .n as number);
    return {
      id,
      kind: r.kind as Kind,
      name: r.name as string,
      params: JSON.parse(r.params as string),
      created: r.created as number,
      updated: r.updated as number,
      lastVisit: r.last_visit as number | null,
      prevVisit: prev,
      newCount: fresh,
      totalSeen: total,
    };
  }

  async listSearches(): Promise<SavedSearch[]> {
    return this.sql.exec('SELECT * FROM searches ORDER BY updated DESC').toArray().map((r) => this.row(r));
  }

  async getSearch(id: string): Promise<SavedSearch | null> {
    const rows = this.sql.exec('SELECT * FROM searches WHERE id = ?', id).toArray();
    return rows.length ? this.row(rows[0]) : null;
  }

  async createSearch(kind: Kind, name: string, params: Record<string, unknown>): Promise<SavedSearch> {
    const id = crypto.randomUUID().slice(0, 8);
    const now = Date.now();
    this.sql.exec(
      'INSERT INTO searches (id, kind, name, params, created, updated) VALUES (?, ?, ?, ?, ?, ?)',
      id, kind, name, JSON.stringify(params), now, now,
    );
    return (await this.getSearch(id))!;
  }

  async updateSearch(id: string, name?: string, params?: Record<string, unknown>): Promise<SavedSearch | null> {
    const cur = await this.getSearch(id);
    if (!cur) return null;
    this.sql.exec(
      'UPDATE searches SET name = ?, params = ?, updated = ? WHERE id = ?',
      name ?? cur.name, JSON.stringify(params ?? cur.params), Date.now(), id,
    );
    return this.getSearch(id);
  }

  async deleteSearch(id: string): Promise<void> {
    this.sql.exec('DELETE FROM seen WHERE search_id = ?', id);
    this.sql.exec('DELETE FROM searches WHERE id = ?', id);
  }

  async resetSeen(id: string): Promise<void> {
    this.sql.exec('DELETE FROM seen WHERE search_id = ?', id);
    this.sql.exec('UPDATE searches SET last_visit = NULL, prev_visit = NULL WHERE id = ?', id);
  }

  /** Records items shown on a saved search's results page and says which are new since the previous check. */
  async recordSeen(
    id: string,
    items: { id: string; title?: string; url?: string; extra?: string }[],
  ): Promise<{ newIds: string[]; firstVisit: boolean; newCount: number; totalSeen: number } | null> {
    const s = this.sql.exec('SELECT last_visit, prev_visit FROM searches WHERE id = ?', id).toArray()[0];
    if (!s) return null;
    const now = Date.now();
    let last = s.last_visit as number | null;
    let prev = s.prev_visit as number | null;
    const firstVisit = last == null;
    if (last != null && now - last > VISIT_GAP_MS) prev = last;
    last = now;
    this.sql.exec('UPDATE searches SET last_visit = ?, prev_visit = ? WHERE id = ?', last, prev, id);

    for (const it of items.slice(0, 500)) {
      const itemId = String(it.id).slice(0, 64);
      if (!itemId) continue;
      this.sql.exec(
        `INSERT INTO seen (search_id, item_id, title, url, extra, first_seen) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (search_id, item_id) DO UPDATE SET
           title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE seen.title END,
           url = CASE WHEN excluded.url <> '' THEN excluded.url ELSE seen.url END,
           extra = CASE WHEN excluded.extra <> '' THEN excluded.extra ELSE seen.extra END`,
        id, itemId, String(it.title ?? '').slice(0, 300), String(it.url ?? '').slice(0, 500),
        String(it.extra ?? '').slice(0, 200), now,
      );
    }

    const newIds =
      prev == null
        ? []
        : this.sql
            .exec('SELECT item_id FROM seen WHERE search_id = ? AND first_seen > ?', id, prev)
            .toArray()
            .map((r) => r.item_id as string);
    const totalSeen = this.sql.exec('SELECT COUNT(*) AS n FROM seen WHERE search_id = ?', id).one().n as number;
    return { newIds, firstVisit, newCount: newIds.length, totalSeen };
  }

  async newItems(id: string): Promise<SeenItem[]> {
    const s = this.sql.exec('SELECT prev_visit FROM searches WHERE id = ?', id).toArray()[0];
    if (!s || s.prev_visit == null) return [];
    return this.sql
      .exec(
        'SELECT item_id, title, url, extra, first_seen FROM seen WHERE search_id = ? AND first_seen > ? ORDER BY first_seen DESC LIMIT 200',
        id, s.prev_visit,
      )
      .toArray()
      .map((r) => ({
        id: r.item_id as string,
        title: r.title as string,
        url: r.url as string,
        extra: r.extra as string,
        firstSeen: r.first_seen as number,
      }));
  }

  async listPlaces(kind: PlaceKind): Promise<{ id: string; name: string }[]> {
    return this.sql
      .exec('SELECT id, name FROM places WHERE kind = ? ORDER BY name', kind)
      .toArray()
      .map((r) => ({ id: r.id as string, name: r.name as string }));
  }

  async savePlace(kind: PlaceKind, id: string, name: string): Promise<void> {
    this.sql.exec(
      'INSERT INTO places (kind, id, name) VALUES (?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET name = excluded.name',
      kind, id, name,
    );
  }

  async deletePlace(kind: PlaceKind, id: string): Promise<void> {
    this.sql.exec('DELETE FROM places WHERE kind = ? AND id = ?', kind, id);
  }
}

// ---------------------------------------------------------------------------
// HTTP API
// ---------------------------------------------------------------------------
const FB_ORIGINS = new Set(['https://www.facebook.com', 'https://m.facebook.com', 'https://web.facebook.com']);

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  if (!FB_ORIGINS.has(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(req: Request, data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(req) },
  });
}

async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

async function isAuthed(req: Request, env: Env): Promise<boolean> {
  if (!env.APP_TOKEN) return false;
  const h = req.headers.get('Authorization') ?? '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  return token.length > 0 && sameSecret(token, env.APP_TOKEN);
}

function cleanName(v: unknown): string {
  return String(v ?? '').trim().slice(0, 120);
}

function cleanParams(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const s = JSON.stringify(v);
  if (s.length > 4000) throw new Error('params too large');
  return JSON.parse(s);
}

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

  const path = url.pathname.replace(/\/+$/, '');
  const authed = await isAuthed(req, env);

  if (path === '/api/config') {
    return json(req, { version: VERSION, tokenConfigured: Boolean(env.APP_TOKEN), authed });
  }
  if (!env.APP_TOKEN) return json(req, { error: 'APP_TOKEN secret is not set on the Worker yet.' }, 503);
  if (!authed) return json(req, { error: 'Wrong or missing token.' }, 401);

  const store = env.STORE.get(env.STORE.idFromName('main'));
  const body = async (): Promise<Record<string, unknown>> => {
    try {
      return (await req.json()) as Record<string, unknown>;
    } catch {
      return {};
    }
  };

  // Saved searches
  if (path === '/api/searches' && req.method === 'GET') return json(req, { searches: await store.listSearches() });
  if (path === '/api/searches' && req.method === 'POST') {
    const b = await body();
    const kind = b.kind as Kind;
    if (!KINDS.includes(kind)) return json(req, { error: 'kind must be marketplace or events' }, 400);
    const name = cleanName(b.name) || 'Saved search';
    return json(req, { search: await store.createSearch(kind, name, cleanParams(b.params)) }, 201);
  }
  let m = path.match(/^\/api\/searches\/([\w-]{1,40})$/);
  if (m) {
    const id = m[1];
    if (req.method === 'GET') {
      const s = await store.getSearch(id);
      return s ? json(req, { search: s, newItems: await store.newItems(id) }) : json(req, { error: 'Not found' }, 404);
    }
    if (req.method === 'PUT') {
      const b = await body();
      const s = await store.updateSearch(id, b.name == null ? undefined : cleanName(b.name), b.params == null ? undefined : cleanParams(b.params));
      return s ? json(req, { search: s }) : json(req, { error: 'Not found' }, 404);
    }
    if (req.method === 'DELETE') {
      await store.deleteSearch(id);
      return json(req, { ok: true });
    }
  }
  m = path.match(/^\/api\/searches\/([\w-]{1,40})\/reset$/);
  if (m && req.method === 'POST') {
    await store.resetSeen(m[1]);
    return json(req, { ok: true });
  }

  // Items the userscript saw on a saved search's results page
  if (path === '/api/seen' && req.method === 'POST') {
    const b = await body();
    const items = Array.isArray(b.items) ? (b.items as { id: string }[]) : [];
    const r = await store.recordSeen(String(b.searchId ?? ''), items);
    return r ? json(req, r) : json(req, { error: 'Saved search not found' }, 404);
  }

  // Saved cities and event categories (Facebook ids learned by the userscript)
  if (path === '/api/places' && req.method === 'GET') {
    const out: Record<string, unknown> = {};
    for (const k of PLACE_KINDS) out[k] = await store.listPlaces(k);
    return json(req, out);
  }
  if (path === '/api/places' && req.method === 'POST') {
    const b = await body();
    const kind = b.kind as PlaceKind;
    const id = String(b.id ?? '').trim().slice(0, 80);
    const name = cleanName(b.name);
    if (!PLACE_KINDS.includes(kind) || !id || !name) return json(req, { error: 'kind, id and name are required' }, 400);
    await store.savePlace(kind, id, name);
    return json(req, { ok: true }, 201);
  }
  m = path.match(/^\/api\/places\/(\w+)\/(.{1,80})$/);
  if (m && req.method === 'DELETE') {
    const kind = m[1] as PlaceKind;
    if (!PLACE_KINDS.includes(kind)) return json(req, { error: 'bad kind' }, 400);
    await store.deletePlace(kind, decodeURIComponent(m[2]));
    return json(req, { ok: true });
  }

  return json(req, { error: 'Not found' }, 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(req, env, url);
      } catch (e) {
        return json(req, { error: e instanceof Error ? e.message : 'Server error' }, 500);
      }
    }
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

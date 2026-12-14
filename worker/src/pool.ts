// The pool of tracks in KV.
//
// Keys:
//   pool:meta        summary: total, and per chunk the counts the random picker needs
//   pool:chunk:<n>   up to CHUNK_SIZE tracks (JSON array)
//   pool:index       id -> chunk number for every track (only the cron reads it, to find
//                    a track to update or remove). Replaces the old pool:ids list.
//
// Tracks are split into chunks so an app request reads one or a few small values
// instead of the whole pool (a free-plan Worker has little CPU per request).

import type { Track } from "./modarchive";

export const CHUNK_SIZE = 250;
const META_KEY = "pool:meta";
const INDEX_KEY = "pool:index";
const chunkKey = (n: number) => `pool:chunk:${n}`;

export interface ChunkInfo {
  size: number;
  formats: Record<string, number>;
  genres: Record<string, number>;
  /** Tracks with at least one comment or review rating. */
  rated: number;
  minChannels: number;
  maxChannels: number;
}

export interface Meta {
  version: 1;
  total: number;
  chunks: ChunkInfo[];
  formats: Record<string, number>;
  /** genre id -> name and count, for the app's filter screen. */
  genres: Record<string, { name: string; count: number }>;
  updated: string | null;
}

export function emptyMeta(): Meta {
  return { version: 1, total: 0, chunks: [], formats: {}, genres: {}, updated: null };
}

function isRated(t: Track): boolean {
  return t.rating.commentCount > 0 || t.rating.reviewCount > 0;
}

function summarize(tracks: Track[]): ChunkInfo {
  const info: ChunkInfo = {
    size: tracks.length,
    formats: {},
    genres: {},
    rated: 0,
    minChannels: Number.MAX_SAFE_INTEGER,
    maxChannels: 0,
  };
  for (const t of tracks) {
    info.formats[t.format] = (info.formats[t.format] ?? 0) + 1;
    if (t.genre) info.genres[t.genre.id] = (info.genres[t.genre.id] ?? 0) + 1;
    if (isRated(t)) info.rated++;
    info.minChannels = Math.min(info.minChannels, t.channels);
    info.maxChannels = Math.max(info.maxChannels, t.channels);
  }
  if (tracks.length === 0) info.minChannels = 0;
  return info;
}

export async function readMeta(kv: KVNamespace, cacheTtl?: number): Promise<Meta> {
  const m = await kv.get<Meta>(META_KEY, cacheTtl ? { type: "json", cacheTtl } : { type: "json" });
  return m && m.version === 1 ? m : emptyMeta();
}

type Index = Record<string, number>;

/** id -> chunk number. Built from the chunks once if the pool was made before the index existed. */
async function readIndex(kv: KVNamespace, meta: Meta): Promise<Index> {
  const idx = await kv.get<Index>(INDEX_KEY, "json");
  if (idx) return idx;
  const built: Index = {};
  for (let n = 0; n < meta.chunks.length; n++) {
    for (const t of (await kv.get<Track[]>(chunkKey(n), "json")) ?? []) built[t.id] = n;
  }
  return built;
}

/** Recounts the pool-wide totals from the chunk summaries, keeping genre names. */
function recount(meta: Meta, names: Record<string, string>): void {
  const formats: Record<string, number> = {};
  const genres: Meta["genres"] = {};
  let total = 0;
  for (const c of meta.chunks) {
    total += c.size;
    for (const [f, n] of Object.entries(c.formats)) formats[f] = (formats[f] ?? 0) + n;
    for (const [g, n] of Object.entries(c.genres)) {
      const name = names[g] || meta.genres[g]?.name || "";
      genres[g] = { name, count: (genres[g]?.count ?? 0) + n };
    }
  }
  meta.total = total;
  meta.formats = formats;
  meta.genres = genres;
}

export interface Changes {
  /** Tracks to add, or to update when the pool already has them. */
  upserts?: Track[];
  /** Ids to take out of the pool. */
  removals?: number[];
}

export interface ChangeResult {
  added: number;
  updated: number;
  removed: number;
}

/**
 * Adds new tracks (up to poolMax), updates the ones the pool already has with fresher
 * information (rating, genre, ...; the time it was first added is kept), and removes ids.
 * Only the cron calls this, once per run, so there is a single writer.
 */
export async function applyChanges(kv: KVNamespace, changes: Changes, poolMax: number, now: string): Promise<ChangeResult> {
  const result: ChangeResult = { added: 0, updated: 0, removed: 0 };
  const upserts = changes.upserts ?? [];
  const removals = new Set(changes.removals ?? []);
  if (upserts.length === 0 && removals.size === 0) return result;

  const meta = await readMeta(kv);
  const index = await readIndex(kv, meta);
  const chunks = new Map<number, Track[]>();
  const dirty = new Set<number>();
  const names: Record<string, string> = {};
  const load = async (n: number) => {
    let c = chunks.get(n);
    if (!c) {
      c = (await kv.get<Track[]>(chunkKey(n), "json")) ?? [];
      chunks.set(n, c);
    }
    return c;
  };

  for (const id of removals) {
    const n = index[id];
    if (n === undefined) continue;
    const c = await load(n);
    const i = c.findIndex((t) => t.id === id);
    if (i >= 0) {
      c.splice(i, 1);
      dirty.add(n);
      result.removed++;
    }
    delete index[id];
  }

  const fresh: Track[] = [];
  const seen = new Set<number>();
  let room = Math.max(0, poolMax - (meta.total - result.removed));
  for (const t of upserts) {
    if (removals.has(t.id) || seen.has(t.id)) continue;
    seen.add(t.id);
    if (t.genre?.name) names[t.genre.id] = t.genre.name;
    const n = index[t.id];
    if (n !== undefined) {
      const c = await load(n);
      const i = c.findIndex((x) => x.id === t.id);
      if (i >= 0) {
        c[i] = { ...t, added: c[i].added };
        dirty.add(n);
        result.updated++;
        continue;
      }
    }
    if (room <= 0) continue;
    room--;
    fresh.push(t);
  }

  // New tracks fill the last chunk first, then start new ones.
  if (fresh.length > 0) {
    let n = meta.chunks.length - 1;
    if (n < 0 || meta.chunks[n].size >= CHUNK_SIZE) n++;
    let current = n < meta.chunks.length ? await load(n) : [];
    chunks.set(n, current);
    for (const t of fresh) {
      if (current.length >= CHUNK_SIZE) {
        dirty.add(n);
        n++;
        current = [];
        chunks.set(n, current);
      }
      current.push(t);
      index[t.id] = n;
      result.added++;
    }
    dirty.add(n);
  }

  if (dirty.size === 0) return result;
  await Promise.all(
    [...dirty].map((n) => {
      const c = chunks.get(n)!;
      meta.chunks[n] = summarize(c);
      return kv.put(chunkKey(n), JSON.stringify(c));
    }),
  );
  for (const n of dirty) chunkCache.delete(n);
  recount(meta, names);
  meta.updated = now;

  // index before meta: if the meta write failed, the next run would update these tracks
  // rather than store them twice.
  await kv.put(INDEX_KEY, JSON.stringify(index));
  await kv.put(META_KEY, JSON.stringify(meta));
  return result;
}

/** Adds tracks (and updates the ones already there). Returns how many were added. */
export async function addTracks(kv: KVNamespace, incoming: Track[], poolMax: number, now: string): Promise<number> {
  return (await applyChanges(kv, { upserts: incoming }, poolMax, now)).added;
}

/** True when the pool has this id. Reads the whole index, so only the cron should call it. */
export async function hasTracks(kv: KVNamespace, ids: number[]): Promise<Set<number>> {
  const index = await readIndex(kv, await readMeta(kv));
  return new Set(ids.filter((id) => index[id] !== undefined));
}

export interface Filter {
  formats?: string[];
  genres?: number[];
  minChannels?: number;
  maxChannels?: number;
  /** 0 to 10. Uses the comment rating, or the review rating when there are no comment votes. */
  minRating?: number;
  /** Votes needed before a rating counts (default 1). */
  minVotes?: number;
  maxBytes?: number;
  exclude?: Set<number>;
}

/** The rating the filter uses, or null when the track has too few votes. */
export function scoreOf(t: Track, minVotes = 1): number | null {
  const need = Math.max(1, minVotes);
  if (t.rating.commentCount >= need) return t.rating.comment;
  if (t.rating.reviewCount >= need) return t.rating.review;
  return null;
}

export function matches(t: Track, f: Filter): boolean {
  if (f.formats?.length && !f.formats.includes(t.format)) return false;
  if (f.genres?.length && !(t.genre && f.genres.includes(t.genre.id))) return false;
  if (f.minChannels !== undefined && t.channels < f.minChannels) return false;
  if (f.maxChannels !== undefined && t.channels > f.maxChannels) return false;
  if (f.maxBytes !== undefined && t.bytes > f.maxBytes) return false;
  if (f.exclude?.has(t.id)) return false;
  if (f.minRating !== undefined && f.minRating > 0) {
    const s = scoreOf(t, f.minVotes);
    if (s === null || s < f.minRating) return false;
  }
  return true;
}

/** An upper bound on how many tracks in a chunk could match. 0 means skip the chunk. */
function estimate(c: ChunkInfo, f: Filter): number {
  let est = c.size;
  if (f.formats?.length) est = Math.min(est, f.formats.reduce((s, x) => s + (c.formats[x] ?? 0), 0));
  if (f.genres?.length) est = Math.min(est, f.genres.reduce((s, g) => s + (c.genres[g] ?? 0), 0));
  if (f.minRating !== undefined && f.minRating > 0) est = Math.min(est, c.rated);
  if (f.minChannels !== undefined && c.maxChannels < f.minChannels) return 0;
  if (f.maxChannels !== undefined && c.minChannels > f.maxChannels) return 0;
  return est;
}

// Chunks only ever grow, and only the last one changes, so a short cache in the
// isolate saves KV reads without serving anything much out of date.
const chunkCache = new Map<number, { at: number; tracks: Track[] }>();
const CHUNK_CACHE_MS = 5 * 60 * 1000;
const CHUNK_CACHE_MAX = 16;

async function readChunk(kv: KVNamespace, n: number, nowMs: number): Promise<Track[]> {
  const hit = chunkCache.get(n);
  if (hit && nowMs - hit.at < CHUNK_CACHE_MS) return hit.tracks;
  const tracks = (await kv.get<Track[]>(chunkKey(n), { type: "json", cacheTtl: 300 })) ?? [];
  if (chunkCache.size >= CHUNK_CACHE_MAX) chunkCache.delete(chunkCache.keys().next().value!);
  chunkCache.set(n, { at: nowMs, tracks });
  return tracks;
}

export function clearChunkCache(): void {
  chunkCache.clear();
}

/** Most chunks one request reads. Keeps a request cheap even with a narrow filter. */
export const MAX_CHUNK_READS = 4;

/**
 * Picks up to `count` different tracks at random among those that match the filter.
 * Chunks are chosen with weight by how many of their tracks could match, then tracks
 * are chosen evenly among the matches found. A very narrow filter may find fewer than
 * `count`, or none, even when the pool has some.
 */
export async function pickRandom(
  kv: KVNamespace,
  filter: Filter,
  count: number,
  rand: () => number = Math.random,
  nowMs: number = Date.now(),
): Promise<Track[]> {
  const meta = await readMeta(kv, 60);
  const weighted = meta.chunks
    .map((c, n) => ({ n, w: estimate(c, filter) }))
    .filter((x) => x.w > 0);

  const found: Track[] = [];
  const reads = Math.min(MAX_CHUNK_READS, weighted.length);
  for (let i = 0; i < reads && found.length < count * 4; i++) {
    // weighted pick without replacement
    const sum = weighted.reduce((s, x) => s + x.w, 0);
    let r = rand() * sum;
    let k = 0;
    while (k < weighted.length - 1 && r >= weighted[k].w) {
      r -= weighted[k].w;
      k++;
    }
    const [{ n }] = weighted.splice(k, 1);
    for (const t of await readChunk(kv, n, nowMs)) if (matches(t, filter)) found.push(t);
  }

  // Fisher-Yates on the matches, then take the first `count`.
  for (let i = found.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [found[i], found[j]] = [found[j], found[i]];
  }
  return found.slice(0, count);
}

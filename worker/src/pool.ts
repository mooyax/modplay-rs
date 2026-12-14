// The pool of tracks in KV.
//
// Keys:
//   pool:meta        summary: total, and per chunk the counts the random picker needs
//   pool:chunk:<n>   up to CHUNK_SIZE tracks (JSON array)
//   pool:ids         every id in the pool (only the cron reads it, to skip duplicates)
//
// Tracks are split into chunks so an app request reads one or a few small values
// instead of the whole pool (a free-plan Worker has little CPU per request).

import type { Track } from "./modarchive";

export const CHUNK_SIZE = 250;
const META_KEY = "pool:meta";
const IDS_KEY = "pool:ids";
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

/**
 * Adds tracks that aren't in the pool yet, up to poolMax. Returns how many were added.
 * Only the cron calls this, once per run, so there is a single writer.
 */
export async function addTracks(kv: KVNamespace, incoming: Track[], poolMax: number, now: string): Promise<number> {
  const meta = await readMeta(kv);
  const ids = new Set((await kv.get<number[]>(IDS_KEY, "json")) ?? []);

  const room = Math.max(0, poolMax - meta.total);
  const fresh: Track[] = [];
  for (const t of incoming) {
    if (fresh.length >= room) break;
    if (ids.has(t.id)) continue;
    ids.add(t.id);
    fresh.push(t);
  }
  if (fresh.length === 0) return 0;

  // Fill the last chunk first, then start new ones.
  const writes: Promise<void>[] = [];
  let n = meta.chunks.length - 1;
  let current: Track[] = [];
  if (n >= 0 && meta.chunks[n].size < CHUNK_SIZE) {
    current = (await kv.get<Track[]>(chunkKey(n), "json")) ?? [];
  } else {
    n++;
  }
  for (const t of fresh) {
    if (current.length >= CHUNK_SIZE) {
      writes.push(kv.put(chunkKey(n), JSON.stringify(current)));
      meta.chunks[n] = summarize(current);
      n++;
      current = [];
    }
    current.push(t);
  }
  writes.push(kv.put(chunkKey(n), JSON.stringify(current)));
  meta.chunks[n] = summarize(current);
  await Promise.all(writes);

  for (const t of fresh) {
    meta.formats[t.format] = (meta.formats[t.format] ?? 0) + 1;
    if (t.genre) {
      const g = (meta.genres[t.genre.id] ??= { name: t.genre.name, count: 0 });
      g.count++;
      if (!g.name && t.genre.name) g.name = t.genre.name;
    }
  }
  meta.total += fresh.length;
  meta.updated = now;

  // ids before meta: if the meta write failed, the next run would skip these ids
  // rather than store them twice.
  await kv.put(IDS_KEY, JSON.stringify([...ids]));
  await kv.put(META_KEY, JSON.stringify(meta));
  return fresh.length;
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

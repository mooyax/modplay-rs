import { beforeEach, describe, expect, it } from "vitest";
import { addTracks, CHUNK_SIZE, clearChunkCache, matches, pickRandom, readMeta, scoreOf } from "../src/pool";
import { MemoryKV, track } from "./helpers";

const NOW = "2026-12-14T00:00:00.000Z";
const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);

beforeEach(() => clearChunkCache());

describe("addTracks", () => {
  it("splits the pool into chunks and keeps counts", async () => {
    const kv = new MemoryKV();
    expect(await addTracks(kv.asKV(), range(1, 600).map((id) => track(id)), 20000, NOW)).toBe(600);
    let meta = await readMeta(kv.asKV());
    expect(meta.total).toBe(600);
    expect(meta.chunks.map((c) => c.size)).toEqual([CHUNK_SIZE, CHUNK_SIZE, 100]);

    // Fills the last chunk before starting a new one.
    expect(await addTracks(kv.asKV(), range(601, 200).map((id) => track(id, { format: "IT" })), 20000, NOW)).toBe(200);
    meta = await readMeta(kv.asKV());
    expect(meta.chunks.map((c) => c.size)).toEqual([250, 250, 250, 50]);
    expect(meta.formats).toEqual({ XM: 600, IT: 200 });
    expect(meta.chunks[2].formats).toEqual({ XM: 100, IT: 150 });
    const third = JSON.parse(kv.data.get("pool:chunk:2")!);
    expect(third).toHaveLength(250);
  });

  it("adds only tracks it doesn't have yet (repeats in one batch count once)", async () => {
    const kv = new MemoryKV();
    await addTracks(kv.asKV(), [track(1), track(2)], 20000, NOW);
    expect(await addTracks(kv.asKV(), [track(2), track(3), track(3)], 20000, NOW)).toBe(1);
    expect((await readMeta(kv.asKV())).total).toBe(3);
  });

  it("stops at the pool's maximum", async () => {
    const kv = new MemoryKV();
    expect(await addTracks(kv.asKV(), range(1, 10).map((id) => track(id)), 6, NOW)).toBe(6);
    expect(await addTracks(kv.asKV(), [track(99)], 6, NOW)).toBe(0);
  });

  it("counts genres with their names", async () => {
    const kv = new MemoryKV();
    const g = { id: 2, name: "Electronic - General" };
    await addTracks(kv.asKV(), [track(1, { genre: g }), track(2, { genre: g }), track(3)], 20000, NOW);
    expect((await readMeta(kv.asKV())).genres).toEqual({ "2": { name: "Electronic - General", count: 2 } });
  });
});

describe("filters", () => {
  const rated = track(1, { rating: { comment: 8, commentCount: 3, review: 0, reviewCount: 0 } });
  const reviewed = track(2, { rating: { comment: 0, commentCount: 0, review: 6, reviewCount: 1 } });

  it("uses the comment rating, then the review rating", () => {
    expect(scoreOf(rated)).toBe(8);
    expect(scoreOf(reviewed)).toBe(6);
    expect(scoreOf(track(3))).toBeNull();
    expect(scoreOf(rated, 5)).toBeNull();
  });

  it("matches every filter", () => {
    expect(matches(rated, { minRating: 7 })).toBe(true);
    expect(matches(reviewed, { minRating: 7 })).toBe(false);
    expect(matches(track(3), { minRating: 1 })).toBe(false);
    expect(matches(track(3), { formats: ["IT"] })).toBe(false);
    expect(matches(track(3), { minChannels: 4, maxChannels: 8 })).toBe(true);
    expect(matches(track(3), { minChannels: 16 })).toBe(false);
    expect(matches(track(3), { maxBytes: 50000 })).toBe(false);
    expect(matches(track(3), { exclude: new Set([3]) })).toBe(false);
    expect(matches(track(3, { genre: { id: 5, name: "x" } }), { genres: [5, 6] })).toBe(true);
  });
});

describe("pickRandom", () => {
  it("returns nothing from an empty pool", async () => {
    expect(await pickRandom(new MemoryKV().asKV(), {}, 3)).toEqual([]);
  });

  it("returns different tracks that match, reading few chunks", async () => {
    const kv = new MemoryKV();
    const tracks = range(1, 2000).map((id) => track(id, { format: id % 10 === 0 ? "IT" : "XM", channels: id % 10 === 0 ? 16 : 4 }));
    await addTracks(kv.asKV(), tracks, 20000, NOW);
    kv.reads = 0;
    const got = await pickRandom(kv.asKV(), { formats: ["IT"] }, 5);
    expect(got).toHaveLength(5);
    expect(new Set(got.map((t) => t.id)).size).toBe(5);
    expect(got.every((t) => t.format === "IT")).toBe(true);
    expect(kv.reads).toBeLessThanOrEqual(5); // meta + at most 4 chunks
  });

  it("skips chunks that can't match", async () => {
    const kv = new MemoryKV();
    // Only the last chunk holds 32-channel tracks.
    const tracks = range(1, 1000).map((id) => track(id, { channels: id > 750 ? 32 : 4 }));
    await addTracks(kv.asKV(), tracks, 20000, NOW);
    const got = await pickRandom(kv.asKV(), { minChannels: 32 }, 3);
    expect(got).toHaveLength(3);
    expect(got.every((t) => t.id > 750)).toBe(true);
  });

  it("finds rated tracks even when they are rare", async () => {
    const kv = new MemoryKV();
    const tracks = range(1, 1000).map((id) =>
      track(id, id === 900 ? { rating: { comment: 9, commentCount: 5, review: 0, reviewCount: 0 } } : {}),
    );
    await addTracks(kv.asKV(), tracks, 20000, NOW);
    const got = await pickRandom(kv.asKV(), { minRating: 8 }, 3);
    expect(got.map((t) => t.id)).toEqual([900]);
  });
});

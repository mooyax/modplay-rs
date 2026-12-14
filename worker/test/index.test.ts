import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS } from "../src/config";
import worker, { parseFilter } from "../src/index";
import { addTracks, clearChunkCache } from "../src/pool";
import { makeEnv, MemoryKV, track } from "./helpers";

const cfg = { ...DEFAULTS };
const q = (s: string) => new URLSearchParams(s);
const get = (env: ReturnType<typeof makeEnv>, path: string, init?: RequestInit) =>
  worker.fetch(new Request(`https://pool.example.workers.dev${path}`, init), env);

beforeEach(() => {
  clearChunkCache();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("parseFilter", () => {
  it("reads every filter", () => {
    expect(parseFilter(q("format=xm,IT&genre=2,48&channels=4-8&minRating=7&minVotes=3&maxBytes=500000&exclude=1,2&count=5"), cfg)).toEqual({
      count: 5,
      filter: {
        formats: ["XM", "IT"],
        genres: [2, 48],
        minChannels: 4,
        maxChannels: 8,
        minRating: 7,
        minVotes: 3,
        maxBytes: 500000,
        exclude: new Set([1, 2]),
      },
    });
  });
  it("understands channel ranges", () => {
    expect(parseFilter(q("channels=8"), cfg).filter).toMatchObject({ minChannels: 8, maxChannels: 8 });
    expect(parseFilter(q("channels=16-"), cfg).filter).toMatchObject({ minChannels: 16, maxChannels: undefined });
    expect(parseFilter(q("channels=-8"), cfg).filter).toMatchObject({ minChannels: undefined, maxChannels: 8 });
    expect(() => parseFilter(q("channels=abc"), cfg)).toThrow();
  });
  it("keeps count between 1 and 20 and rejects unknown formats", () => {
    expect(parseFilter(q(""), cfg).count).toBe(1);
    expect(parseFilter(q("count=500"), cfg).count).toBe(20);
    expect(() => parseFilter(q("format=AHX"), cfg)).toThrow(/format/);
  });
});

describe("routes", () => {
  it("serves random tracks, genres and status", async () => {
    const kv = new MemoryKV();
    const g = { id: 2, name: "Electronic - General" };
    await addTracks(kv.asKV(), [track(1, { genre: g }), track(2, { format: "IT" }), track(3)], 20000, "2026-12-14T00:00:00.000Z");
    const env = makeEnv(kv);

    const r = await get(env, "/v1/random?format=IT");
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    expect((await r.json<{ tracks: { id: number }[] }>()).tracks.map((t) => t.id)).toEqual([2]);

    const none = await get(env, "/v1/random?format=S3M");
    expect(none.status).toBe(200);
    expect(await none.json()).toEqual({ tracks: [] });

    expect((await get(env, "/v1/random?channels=x")).status).toBe(400);

    expect(await (await get(env, "/v1/genres")).json()).toEqual({
      genres: [{ id: 2, name: "Electronic - General", count: 1 }],
      formats: { XM: 2, IT: 1 },
      total: 3,
    });
    expect(await (await get(env, "/v1/status")).json()).toEqual({
      total: 3,
      updated: "2026-12-14T00:00:00.000Z",
      formats: { XM: 2, IT: 1 },
    });
    expect((await get(env, "/nope")).status).toBe(404);
    expect((await get(env, "/v1/random", { method: "POST" })).status).toBe(405);
  });

  it("guards /admin/run with ADMIN_TOKEN", async () => {
    const kv = new MemoryKV();
    expect((await get(makeEnv(kv), "/admin/run", { method: "POST" })).status).toBe(404);
    const env = makeEnv(kv, { ADMIN_TOKEN: "s3cret", MODARCHIVE_KEY: undefined });
    expect((await get(env, "/admin/run", { method: "POST", headers: { Authorization: "Bearer wrong" } })).status).toBe(401);
    expect((await get(env, "/admin/run", { headers: { Authorization: "Bearer s3cret" } })).status).toBe(405);
    const ok = await get(env, "/admin/run", { method: "POST", headers: { Authorization: "Bearer s3cret" } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ calls: 0, stopped: "MODARCHIVE_KEY is not set" });
  });
});

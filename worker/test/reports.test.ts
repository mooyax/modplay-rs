import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS } from "../src/config";
import { fill, MAX_STRIKES } from "../src/fill";
import worker from "../src/index";
import { parseById } from "../src/modarchive";
import { addTracks, applyChanges, clearChunkCache, readMeta } from "../src/pool";
import { enqueue, oldestFirst, readReports } from "../src/reports";
import { fakeApi, fixtures, makeEnv, MemoryKV, track } from "./helpers";

const NOW = new Date("2026-12-14T03:00:00Z");
const AT = NOW.toISOString();
const cfg = { ...DEFAULTS };
const F = DEFAULTS.formats;

// random.xml's module is 126239; a reply for any other id built from it.
const moduleReply = (id: number, extra = "") =>
  fixtures.randomXml.replaceAll("126239", String(id)).replace("</module>", `${extra}</module>`);

beforeEach(() => {
  clearChunkCache();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("parseById", () => {
  it("tells found, redirect and error apart", () => {
    const found = parseById(fixtures.randomXml, F, AT);
    expect(found.kind).toBe("found");
    expect(found.kind === "found" && found.track?.id).toBe(126239);
    expect(parseById("<modarchive><error>Module not found</error><redirect>42</redirect></modarchive>", F, AT)).toEqual({ kind: "redirect", to: 42 });
    expect(parseById(moduleReply(5, "<redirect>77</redirect>"), F, AT)).toEqual({ kind: "redirect", to: 77 });
    expect(parseById(fixtures.errorXml, F, AT)).toMatchObject({ kind: "error" });
    expect(parseById("<modarchive></modarchive>", F, AT)).toMatchObject({ kind: "error" });
    // A format the pool doesn't keep: found, but no track.
    expect(parseById(fixtures.randomXml.replace("<format>MOD</format>", "<format>AHX</format>"), F, AT)).toEqual({ kind: "found", track: null });
  });
});

describe("applyChanges", () => {
  it("updates a track in place, keeping when it was added, and recounts genres", async () => {
    const kv = new MemoryKV();
    const old = { added: "2026-12-01T00:00:00.000Z" };
    await addTracks(kv.asKV(), [track(1, old), track(2, old)], 20000, "2026-12-01T00:00:00.000Z");
    const g = { id: 48, name: "Chiptune" };
    const res = await applyChanges(
      kv.asKV(),
      { upserts: [track(2, { genre: g, rating: { comment: 9, commentCount: 4, review: 0, reviewCount: 0 }, added: AT })] },
      20000,
      AT,
    );
    expect(res).toEqual({ added: 0, updated: 1, removed: 0 });
    const chunk = JSON.parse(kv.data.get("pool:chunk:0")!);
    expect(chunk[1]).toMatchObject({ id: 2, genre: g, added: "2026-12-01T00:00:00.000Z" });
    expect(chunk[1].rating.commentCount).toBe(4);
    const meta = await readMeta(kv.asKV());
    expect(meta.total).toBe(2);
    expect(meta.genres).toEqual({ "48": { name: "Chiptune", count: 1 } });
    expect(meta.chunks[0].rated).toBe(1);
  });

  it("removes tracks and keeps the counts right", async () => {
    const kv = new MemoryKV();
    await addTracks(kv.asKV(), [track(1), track(2, { format: "IT" }), track(3)], 20000, AT);
    expect(await applyChanges(kv.asKV(), { removals: [2, 99] }, 20000, AT)).toEqual({ added: 0, updated: 0, removed: 1 });
    const meta = await readMeta(kv.asKV());
    expect(meta.total).toBe(2);
    expect(meta.formats).toEqual({ XM: 2 });
    // A removed id can come back later as a new track.
    expect(await addTracks(kv.asKV(), [track(2)], 20000, AT)).toBe(1);
  });

  it("builds the index from the chunks for a pool made before it existed", async () => {
    const kv = new MemoryKV();
    await addTracks(kv.asKV(), [track(1), track(2)], 20000, AT);
    kv.data.delete("pool:index");
    kv.data.set("pool:ids", "[1,2]");
    expect(await applyChanges(kv.asKV(), { upserts: [track(2), track(3)] }, 20000, AT)).toEqual({ added: 1, updated: 1, removed: 0 });
    expect((await readMeta(kv.asKV())).total).toBe(3);
    expect(JSON.parse(kv.data.get("pool:index")!)).toEqual({ "1": 0, "2": 0, "3": 0 });
  });
});

describe("enqueue", () => {
  it("writes once per id and stops at the queue's maximum", async () => {
    const kv = new MemoryKV();
    expect(await enqueue(kv.asKV(), 5, "missing", 2, AT)).toBe("queued");
    const writes = kv.writes;
    expect(await enqueue(kv.asKV(), 5, "hash", 2, AT)).toBe("already");
    expect(kv.writes).toBe(writes);
    expect(await enqueue(kv.asKV(), 6, "hash", 2, "2026-12-14T02:00:00.000Z")).toBe("queued");
    expect(await enqueue(kv.asKV(), 7, "hash", 2, AT)).toBe("full");
    expect(oldestFirst(await readReports(kv.asKV()))).toEqual([6, 5]);
  });
});

describe("POST /v1/report", () => {
  const post = (env: ReturnType<typeof makeEnv>, body: string) =>
    worker.fetch(new Request("https://pool.example.workers.dev/v1/report", { method: "POST", body }), env);

  it("queues an id and checks the input", async () => {
    const kv = new MemoryKV();
    const env = makeEnv(kv);
    const r = await post(env, JSON.stringify({ id: 126239, reason: "missing" }));
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ status: "queued" });
    expect((await readReports(kv.asKV()))["126239"]).toMatchObject({ n: 1, reasons: ["missing"] });
    expect(await (await post(env, JSON.stringify({ id: 126239 }))).json()).toEqual({ status: "already" });
    // An unknown reason is kept as "other".
    await post(env, JSON.stringify({ id: 7, reason: "<script>" }));
    expect((await readReports(kv.asKV()))["7"].reasons).toEqual(["other"]);
    expect((await post(env, "not json")).status).toBe(400);
    expect((await post(env, JSON.stringify({ id: "1" }))).status).toBe(400);
    expect((await post(env, JSON.stringify({ id: -1 }))).status).toBe(400);
    expect((await post(env, JSON.stringify({ id: 1.5 }))).status).toBe(400);
    const get = await worker.fetch(new Request("https://pool.example.workers.dev/v1/report"), env);
    expect(get.status).toBe(405);
  });
});

describe("fill with reports", () => {
  async function setup(ids: number[]) {
    const kv = new MemoryKV();
    await addTracks(kv.asKV(), ids.map((id) => track(id, { format: "MOD", added: "2026-12-01T00:00:00.000Z" })), 20000, "2026-12-01T00:00:00.000Z");
    return kv;
  }
  const byId = (answer: (id: number) => string | Response | undefined) =>
    fakeApi((u) => (u.searchParams.get("request") === "view_by_moduleid" ? answer(Number(u.searchParams.get("query"))) : undefined));

  it("checks reported tracks first, out of the same calls, and updates them", async () => {
    const kv = await setup([11, 12]);
    await enqueue(kv.asKV(), 11, "hash", 500, "2026-12-14T01:00:00.000Z");
    const api = byId((id) => moduleReply(id));
    const r = await fill(makeEnv(kv), cfg, NOW, api.fetch);
    const reqs = api.urls.map((u) => u.searchParams.get("request"));
    expect(reqs).toEqual(["view_requests", "view_by_moduleid", "view_by_rating_comments", "random", "random"]);
    expect(api.urls[1].searchParams.get("query")).toBe("11");
    expect(r).toMatchObject({ calls: 4, checked: 1, removed: 0 });
    expect(r.updated).toBeGreaterThanOrEqual(1);
    const t = JSON.parse(kv.data.get("pool:chunk:0")!).find((x: { id: number }) => x.id === 11);
    expect(t).toMatchObject({ checked: AT, added: "2026-12-01T00:00:00.000Z", bytes: 100352 });
    expect(await readReports(kv.asKV())).toEqual({});
  });

  it("removes a track that was merged into another id", async () => {
    const kv = await setup([11]);
    await enqueue(kv.asKV(), 11, "missing", 500, AT);
    const r = await fill(makeEnv(kv), cfg, NOW, byId(() => "<modarchive><redirect>99</redirect></modarchive>").fetch);
    expect(r.removed).toBe(1);
    expect(JSON.parse(kv.data.get("pool:index")!)["11"]).toBeUndefined();
    expect(await readReports(kv.asKV())).toEqual({});
  });

  it(`removes a track after ${MAX_STRIKES} error answers, but not after a network error`, async () => {
    const kv = await setup([11]);
    await enqueue(kv.asKV(), 11, "missing", 500, AT);
    await fill(makeEnv(kv), cfg, NOW, byId(() => new Response("", { status: 502 })).fetch);
    expect((await readReports(kv.asKV()))["11"].strikes).toBeUndefined();
    await fill(makeEnv(kv), cfg, NOW, byId(() => fixtures.errorXml).fetch);
    expect((await readReports(kv.asKV()))["11"].strikes).toBe(1);
    const r = await fill(makeEnv(kv), cfg, NOW, byId(() => fixtures.errorXml).fetch);
    expect(r.removed).toBe(1);
    expect(await readReports(kv.asKV())).toEqual({});
  });

  it("drops reports for ids the pool doesn't have without asking the API", async () => {
    const kv = await setup([11]);
    await enqueue(kv.asKV(), 555, "missing", 500, AT);
    const api = byId(() => moduleReply(555));
    const r = await fill(makeEnv(kv), cfg, NOW, api.fetch);
    expect(api.urls.some((u) => u.searchParams.get("request") === "view_by_moduleid")).toBe(false);
    expect(r.checked).toBe(0);
    expect(await readReports(kv.asKV())).toEqual({});
  });

  it("still checks reports when the pool is full, without looking for new tracks", async () => {
    const kv = await setup([11, 12]);
    await enqueue(kv.asKV(), 12, "format", 500, AT);
    const api = byId((id) => moduleReply(id));
    const r = await fill(makeEnv(kv), { ...cfg, poolMax: 2 }, NOW, api.fetch);
    expect(api.urls.map((u) => u.searchParams.get("request"))).toEqual(["view_requests", "view_by_moduleid"]);
    expect(r).toMatchObject({ calls: 1, checked: 1, updated: 1, added: 0 });
  });
});

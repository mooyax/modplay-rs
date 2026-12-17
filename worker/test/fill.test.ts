import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS, loadConfig } from "../src/config";
import { allowance, fill, MAX_LIST_FAILS, plan, usageKey, type State } from "../src/fill";
import { clearChunkCache, readMeta } from "../src/pool";
import { fakeApi, fixtures, makeEnv, MemoryKV, TEST_KEY } from "./helpers";

const NOW = new Date("2026-12-14T03:00:00Z");
const cfg = { ...DEFAULTS };
let logs: string[] = [];

beforeEach(() => {
  clearChunkCache();
  logs = [];
  vi.spyOn(console, "log").mockImplementation((...a) => void logs.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a) => void logs.push(a.join(" ")));
});
afterEach(() => vi.restoreAllMocks());

describe("allowance", () => {
  it("spreads the budget over the month", () => {
    // Dec 14 of 31 days: 3000 * 14 / 31 = 1354.8 -> 1355
    expect(allowance(cfg, 0, NOW)).toBe(1355);
    expect(allowance(cfg, 1353, NOW)).toBe(2);
    expect(allowance(cfg, 2000, NOW)).toBe(0);
    expect(allowance(cfg, 2999, new Date("2026-12-31T23:00:00Z"))).toBe(1);
    expect(allowance(cfg, 3000, new Date("2026-12-31T23:00:00Z"))).toBe(0);
  });
});

describe("plan", () => {
  const fresh: State = { lists: {}, turn: 0, lastRun: null };
  it("asks for one rating-list page and fills the rest with random", () => {
    expect(plan(cfg, fresh, 4)).toEqual([
      { request: "view_by_rating_comments", format: "MOD", rating: 10, page: 1 },
      { request: "random", format: "MOD" },
      { request: "random", format: "XM" },
      { request: "random", format: "S3M" },
    ]);
  });
  it("asks every format's top rating before the next rating", () => {
    const lists: State["lists"] = {};
    for (const r of ["view_by_rating_comments", "view_by_rating_reviews"])
      for (const f of cfg.formats) lists[`${r}:${f}:10`] = { page: 2, totalPages: 1, done: true };
    expect(plan(cfg, { lists, turn: 0, lastRun: null }, 1)).toEqual([
      { request: "view_by_rating_comments", format: "MOD", rating: 9, page: 1 },
    ]);
  });
  it("takes turns and skips finished lists", () => {
    const s: State = {
      lists: { "view_by_rating_comments:XM:10": { page: 9, totalPages: 8, done: true } },
      turn: 1,
      lastRun: null,
    };
    expect(plan(cfg, s, 2)).toEqual([
      { request: "view_by_rating_comments", format: "S3M", rating: 10, page: 1 },
      { request: "random", format: "XM" },
    ]);
  });
  it("uses only random once every list is done", () => {
    const lists: State["lists"] = {};
    for (const rating of cfg.listRatings)
      for (const r of ["view_by_rating_comments", "view_by_rating_reviews"])
        for (const f of cfg.formats) lists[`${r}:${f}:${rating}`] = { page: 2, totalPages: 1, done: true };
    expect(plan(cfg, { lists, turn: 0, lastRun: null }, 2).map((r) => r.request)).toEqual(["random", "random"]);
  });
});

describe("fill", () => {
  it("makes CALLS_PER_RUN counted calls and adds the new tracks", async () => {
    const kv = new MemoryKV();
    const api = fakeApi();
    const r = await fill(makeEnv(kv), cfg, NOW, api.fetch);
    expect(api.counted()).toBe(4);
    expect(api.urls[0].searchParams.get("request")).toBe("view_requests");
    // The rating list carries its required query.
    expect(api.urls[1].searchParams.get("request")).toBe("view_by_rating_comments");
    expect(api.urls[1].searchParams.get("query")).toBe("10");
    expect(r).toMatchObject({ calls: 4, added: 4, skipped: 1, poolTotal: 4, usedThisMonth: 4, stopped: null, error: null, failed: 0 });
    expect(r.keyUsage).toEqual({ current: 120, maximum: 5000 });
    expect(kv.data.get(usageKey(NOW))).toBe("4");
    expect(kv.data.get("usage:2026-12")).toBe("4");
    const state: State = JSON.parse(kv.data.get("state")!);
    expect(state.turn).toBe(1);
    expect(state.lists["view_by_rating_comments:MOD:10"]).toEqual({ page: 2, totalPages: 2, done: false });
    // The three random calls all answer the same module, so it is stored once.
    expect((await readMeta(kv.asKV())).total).toBe(4);
  });

  it("marks a list done after its last page", async () => {
    const kv = new MemoryKV();
    const s: State = { lists: { "view_by_rating_comments:MOD:10": { page: 2, totalPages: 2, done: false } }, turn: 0, lastRun: null };
    await kv.put("state", JSON.stringify(s));
    await fill(makeEnv(kv), cfg, NOW, fakeApi().fetch);
    expect(JSON.parse(kv.data.get("state")!).lists["view_by_rating_comments:MOD:10"].done).toBe(true);
  });

  it("keeps a count across runs and stops when the paced budget is used", async () => {
    const kv = new MemoryKV();
    await kv.put("usage:2026-12", "1353");
    const api = fakeApi();
    const r = await fill(makeEnv(kv), cfg, NOW, api.fetch);
    expect(api.counted()).toBe(2);
    expect(r.usedThisMonth).toBe(1355);

    const api2 = fakeApi();
    const r2 = await fill(makeEnv(kv), cfg, NOW, api2.fetch);
    expect(api2.urls).toHaveLength(0); // not even view_requests
    expect(r2.stopped).toMatch(/budget/);
  });

  it("starts a new count in a new month", async () => {
    const kv = new MemoryKV();
    await kv.put("usage:2026-12", "3000");
    const jan = new Date("2027-01-01T00:00:00Z");
    const api = fakeApi();
    await fill(makeEnv(kv), cfg, jan, api.fetch);
    expect(api.counted()).toBe(4);
    expect(kv.data.get("usage:2027-01")).toBe("4");
  });

  it("stops short of the key's own maximum", async () => {
    const kv = new MemoryKV();
    const api = fakeApi((u) =>
      u.searchParams.get("request") === "view_requests"
        ? "<modarchive><requests><current>4698</current><maximum>5000</maximum></requests></modarchive>"
        : undefined,
    );
    const r = await fill(makeEnv(kv), cfg, NOW, api.fetch);
    expect(api.counted()).toBe(2); // 5000 - 300 - 4698
    expect(r.stopped).toMatch(/near its monthly maximum/);
  });

  it("makes no counted call when the key check fails", async () => {
    const kv = new MemoryKV();
    const api = fakeApi(() => fixtures.errorXml);
    const r = await fill(makeEnv(kv), cfg, NOW, api.fetch);
    expect(api.counted()).toBe(0);
    expect(r.error).toMatch(/Invalid API key/);
    expect(kv.data.get("usage:2026-12")).toBe("0");
  });

  it("still runs on its own count when view_requests has no numbers", async () => {
    const api = fakeApi((u) => (u.searchParams.get("request") === "view_requests" ? "<modarchive></modarchive>" : undefined));
    const r = await fill(makeEnv(new MemoryKV()), cfg, NOW, api.fetch);
    expect(api.counted()).toBe(4);
    expect(r.keyUsage).toBeNull();
  });

  it("keeps going after a list answers with an error, and gives that list up after repeated errors", async () => {
    const kv = new MemoryKV();
    const api = () =>
      fakeApi((u) => (u.searchParams.get("request") === "view_by_rating_comments" ? fixtures.errorXml : undefined));
    let r = await fill(makeEnv(kv), cfg, NOW, api().fetch);
    // The list failed, but the three random calls after it still ran.
    expect(r).toMatchObject({ calls: 4, failed: 1, added: 1, stopped: null });
    expect(r.error).toMatch(/view_by_rating_comments format=MOD rating=10 page=1/);
    const k = "view_by_rating_comments:MOD:10";
    expect(JSON.parse(kv.data.get("state")!).lists[k]).toEqual({ page: 1, totalPages: null, done: false, fails: 1 });
    // Same list again until MAX_LIST_FAILS (turn moves on each run, so reset it).
    for (let i = 2; i <= MAX_LIST_FAILS; i++) {
      const st: State = JSON.parse(kv.data.get("state")!);
      st.turn = 0;
      await kv.put("state", JSON.stringify(st));
      r = await fill(makeEnv(kv), cfg, NOW, api().fetch);
    }
    expect(JSON.parse(kv.data.get("state")!).lists[k]).toMatchObject({ fails: MAX_LIST_FAILS, done: true });
  });

  it("stops on a rate limit and keeps what it got", async () => {
    const kv = new MemoryKV();
    let n = 0;
    const api = fakeApi((u) => {
      if (u.searchParams.get("request") === "random" && ++n === 2) return new Response("", { status: 429 });
      return undefined;
    });
    const r = await fill(makeEnv(kv), cfg, NOW, api.fetch);
    expect(api.counted()).toBe(3); // list, random, random(429)
    expect(r.calls).toBe(3);
    expect(r.error).toBe("random format=XM: HTTP 429");
    expect(r.stopped).toBe("the API answered HTTP 429");
    expect(r.added).toBe(4);
    expect(kv.data.get("usage:2026-12")).toBe("3");
  });

  it("does nothing without a key or with a full pool", async () => {
    const api = fakeApi();
    const r = await fill(makeEnv(new MemoryKV(), { MODARCHIVE_KEY: undefined }), cfg, NOW, api.fetch);
    expect(r.stopped).toMatch(/MODARCHIVE_KEY/);
    const kv = new MemoryKV();
    await fill(makeEnv(kv), { ...cfg, poolMax: 2 }, NOW, api.fetch);
    const before = api.urls.length;
    const r2 = await fill(makeEnv(kv), { ...cfg, poolMax: 2 }, NOW, api.fetch);
    expect(api.urls.length).toBe(before);
    expect(r2.stopped).toMatch(/full/);
  });

  it("never writes the key to logs or KV", async () => {
    const kv = new MemoryKV();
    let n = 0;
    const api = fakeApi((u) => (u.searchParams.get("request") === "random" && ++n === 1 ? new Response("", { status: 500 }) : undefined));
    await fill(makeEnv(kv), cfg, NOW, api.fetch);
    await fill(makeEnv(kv), cfg, NOW, fakeApi(() => fixtures.errorXml).fetch);
    expect(logs.length).toBeGreaterThan(0);
    for (const l of logs) expect(l).not.toContain(TEST_KEY);
    for (const v of kv.data.values()) expect(v).not.toContain(TEST_KEY);
  });
});

describe("loadConfig", () => {
  it("reads vars and falls back on bad values", () => {
    const kv = new MemoryKV();
    expect(loadConfig(makeEnv(kv))).toEqual(DEFAULTS);
    expect(
      loadConfig(makeEnv(kv, { MONTHLY_BUDGET: "1000", CALLS_PER_RUN: "999", POOL_MAX: "x", FORMATS: "xm, it ,bad!" })),
    ).toEqual({ ...DEFAULTS, monthlyBudget: 1000, callsPerRun: 40, formats: ["XM", "IT"] });
    expect(loadConfig(makeEnv(kv, { LIST_RATINGS: "9, 8,0,11,x,9" })).listRatings).toEqual([9, 8]);
  });
});

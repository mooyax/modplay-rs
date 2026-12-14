// The cron job: asks the Mod Archive for a few tracks and adds them to the pool,
// staying inside the monthly budget.

import type { Config, Env } from "./config";
import { ApiError, callApi, describe, parseById, parseModules, parseUsage, type Request, type Track } from "./modarchive";
import { applyChanges, hasTracks, readMeta } from "./pool";
import { oldestFirst, readReports, REPORTS_KEY, type Reports } from "./reports";

/** A reported track the API answered with an error this many times is removed. */
export const MAX_STRIKES = 2;

const STATE_KEY = "state";
const LIST_REQUESTS = ["view_by_rating_comments", "view_by_rating_reviews"] as const;

interface ListCursor {
  /** Next page to ask for. */
  page: number;
  totalPages: number | null;
  done: boolean;
  /** Failed calls in a row for this list. After MAX_LIST_FAILS it is marked done. */
  fails?: number;
}

/** A list that fails this many times in a row is given up, so it can't use a call every run. */
export const MAX_LIST_FAILS = 3;

/** HTTP answers that mean "stop calling for now" rather than "this one request was bad". */
const STOP_STATUSES = new Set([401, 403, 429]);

export interface State {
  /** Key: "<request>:<format>:<rating>", e.g. "view_by_rating_comments:XM:9". */
  lists: Record<string, ListCursor>;
  /** Moves on every run so formats and lists take turns. */
  turn: number;
  lastRun: RunReport | null;
}

export interface RunReport {
  at: string;
  /** Counted API calls made in this run. */
  calls: number;
  added: number;
  /** Tracks already in the pool that got fresher information. */
  updated: number;
  /** Tracks taken out (reported and gone, or merged into another id). */
  removed: number;
  /** Reported tracks asked about in this run. */
  checked: number;
  skipped: number;
  poolTotal: number;
  usedThisMonth: number;
  /** The key's own counter from view_requests, when it could be read. */
  keyUsage: { current: number; maximum: number } | null;
  /** Why the run made fewer calls than planned, if it did. */
  stopped: string | null;
  /** The first error in this run. */
  error: string | null;
  /** Counted calls that failed in this run. */
  failed: number;
}

export function listKey(request: string, format: string, rating: number): string {
  return `${request}:${format}:${rating}`;
}

export function usageKey(d: Date): string {
  return `usage:${d.toISOString().slice(0, 7)}`;
}

function daysInMonth(d: Date): number {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

/**
 * Counted calls the budget still allows now. The month's budget is spread over its days,
 * so a burst of manual runs early in the month can't use up what later days need.
 */
export function allowance(cfg: Config, usedThisMonth: number, now: Date): number {
  const paced = Math.ceil((cfg.monthlyBudget * now.getUTCDate()) / daysInMonth(now));
  return Math.max(0, Math.min(cfg.monthlyBudget, paced) - usedThisMonth);
}

async function readState(kv: KVNamespace): Promise<State> {
  const s = await kv.get<State>(STATE_KEY, "json");
  return s ?? { lists: {}, turn: 0, lastRun: null };
}

/** Plans this run's requests: one page of a rating list (while any is left), the rest random. */
export function plan(cfg: Config, state: State, calls: number): Request[] {
  const out: Request[] = [];
  if (calls <= 0) return out;

  // Highest rating first: every format's 10 list is asked for before any 9 list.
  const lists = cfg.listRatings.flatMap((rating) =>
    LIST_REQUESTS.flatMap((request) => cfg.formats.map((format) => ({ request, format, rating }))),
  );
  for (let i = 0; i < lists.length; i++) {
    const { request, format, rating } = lists[(state.turn + i) % lists.length];
    const cur = state.lists[listKey(request, format, rating)];
    if (cur?.done) continue;
    out.push({ request, format, rating, page: cur?.page ?? 1 });
    break;
  }
  for (let i = 0; out.length < calls; i++) {
    out.push({ request: "random", format: cfg.formats[(state.turn + i) % cfg.formats.length] });
  }
  return out.slice(0, calls);
}

export async function fill(env: Env, cfg: Config, now: Date = new Date(), fetcher: typeof fetch = fetch): Promise<RunReport> {
  const kv = env.POOL;
  const at = now.toISOString();
  const state = await readState(kv);
  const uKey = usageKey(now);
  let used = parseInt((await kv.get(uKey)) ?? "0", 10) || 0;

  const report: RunReport = {
    at,
    calls: 0,
    added: 0,
    updated: 0,
    removed: 0,
    checked: 0,
    skipped: 0,
    poolTotal: 0,
    usedThisMonth: used,
    keyUsage: null,
    stopped: null,
    error: null,
    failed: 0,
  };

  const finish = async () => {
    report.usedThisMonth = used;
    state.lastRun = report;
    state.turn++;
    await kv.put(uKey, String(used), { expirationTtl: 60 * 60 * 24 * 400 });
    await kv.put(STATE_KEY, JSON.stringify(state));
    console.log(JSON.stringify({ fill: report }));
    return report;
  };

  const meta = await readMeta(kv);
  report.poolTotal = meta.total;

  const key = env.MODARCHIVE_KEY;
  if (!key) {
    report.stopped = "MODARCHIVE_KEY is not set";
    return finish();
  }
  // A full pool still checks reported tracks; it just stops looking for new ones.
  const full = meta.total >= cfg.poolMax;
  if (full && Object.keys(await readReports(kv)).length === 0) {
    report.stopped = `the pool is full (${cfg.poolMax})`;
    return finish();
  }

  let calls = Math.min(cfg.callsPerRun, allowance(cfg, used, now));
  if (calls === 0) {
    report.stopped = "this month's budget is used up for now";
    return finish();
  }

  // view_requests isn't counted against the key, so check the key's own total first.
  // It also counts calls made from anywhere else with the same key.
  try {
    const usage = parseUsage(await callApi(key, { request: "view_requests" }, fetcher));
    if (usage) {
      report.keyUsage = usage;
      const left = usage.maximum - cfg.quotaReserve - usage.current;
      if (left < calls) {
        calls = Math.max(0, left);
        report.stopped = `the key is near its monthly maximum (${usage.current} of ${usage.maximum})`;
      }
    }
  } catch (e) {
    // An error answer here (for example a wrong key) would fail the counted calls too.
    report.error = e instanceof ApiError ? e.message : "view_requests failed";
    report.stopped = "could not check the key's usage";
    return finish();
  }

  // Reported tracks first: they are what players actually hit.
  const reports: Reports = await readReports(kv);
  let reportsChanged = false;
  const queued = oldestFirst(reports);
  const inPool = queued.length ? await hasTracks(kv, queued) : new Set<number>();
  const toCheck: number[] = [];
  for (const id of queued) {
    if (!inPool.has(id)) {
      // Not in the pool (already removed, or an id the pool never had): nothing to fix.
      delete reports[id];
      reportsChanged = true;
      continue;
    }
    if (toCheck.length < Math.min(cfg.reportChecksPerRun, calls)) toCheck.push(id);
  }

  const requests: Request[] = [
    ...toCheck.map((id): Request => ({ request: "view_by_moduleid", id })),
    ...(full ? [] : plan(cfg, state, calls - toCheck.length)),
  ];

  const incoming: Track[] = [];
  const removals: number[] = [];
  for (const req of requests) {
    used++;
    report.calls++;
    const isList = req.request === "view_by_rating_comments" || req.request === "view_by_rating_reviews";
    const k = isList ? listKey(req.request, req.format ?? "", req.rating) : "";
    try {
      const body = await callApi(key, req, fetcher);
      if (req.request === "view_by_moduleid") {
        report.checked++;
        const res = parseById(body, cfg.formats, at);
        if (res.kind === "found") {
          // A format the pool doesn't keep any more counts as gone.
          if (res.track) incoming.push({ ...res.track, checked: at });
          else removals.push(req.id);
          delete reports[req.id];
        } else if (res.kind === "redirect") {
          // Merged into another id: drop this one. The other comes in through random or a list.
          removals.push(req.id);
          delete reports[req.id];
        } else {
          const r = reports[req.id];
          r.strikes = (r.strikes ?? 0) + 1;
          if (r.strikes >= MAX_STRIKES) {
            removals.push(req.id);
            delete reports[req.id];
          }
        }
        reportsChanged = true;
        continue;
      }
      const res = parseModules(body, cfg.formats, at);
      incoming.push(...res.tracks);
      report.skipped += res.skipped;
      if (isList) {
        const totalPages = res.totalPages;
        const empty = res.tracks.length + res.skipped === 0;
        state.lists[k] = {
          page: req.page + 1,
          totalPages,
          done: empty || (totalPages !== null && req.page >= totalPages),
        };
      }
    } catch (e) {
      report.failed++;
      const what = describe(req);
      const msg = e instanceof ApiError ? e.message : "failed";
      report.error ??= msg.startsWith(what) ? msg : `${what}: ${msg}`;
      if (isList) {
        // Keep the page, count the failure; a list that keeps failing is given up.
        const cur = state.lists[k] ?? { page: req.page, totalPages: null, done: false };
        const fails = (cur.fails ?? 0) + 1;
        state.lists[k] = { ...cur, fails, done: fails >= MAX_LIST_FAILS };
      }
      // A reported track stays queued after a network or HTTP error: that says nothing about the track.
      // One bad answer shouldn't cost the rest of the run, but a rate limit or a
      // refused key would fail every call, so those stop it.
      if (e instanceof ApiError && e.status !== undefined && STOP_STATUSES.has(e.status)) {
        report.stopped = `the API answered HTTP ${e.status}`;
        break;
      }
    }
  }
  if (report.failed > 0 && report.failed === report.calls && !report.stopped) {
    report.stopped = "every API call failed";
  }

  try {
    const res = await applyChanges(kv, { upserts: incoming, removals }, cfg.poolMax, at);
    report.added = res.added;
    report.updated = res.updated;
    report.removed = res.removed;
    report.poolTotal = meta.total + res.added - res.removed;
    if (reportsChanged) await kv.put(REPORTS_KEY, JSON.stringify(reports));
  } finally {
    await finish();
  }
  return report;
}

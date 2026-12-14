// The cron job: asks the Mod Archive for a few tracks and adds them to the pool,
// staying inside the monthly budget.

import type { Config, Env } from "./config";
import { ApiError, callApi, describe, parseModules, parseUsage, type Request, type Track } from "./modarchive";
import { addTracks, readMeta } from "./pool";

const STATE_KEY = "state";
const LIST_REQUESTS = ["view_by_rating_comments", "view_by_rating_reviews"] as const;

interface ListCursor {
  /** Next page to ask for. */
  page: number;
  totalPages: number | null;
  done: boolean;
}

export interface State {
  /** Key: "<request>:<format>", e.g. "view_by_rating_comments:XM". */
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
  skipped: number;
  poolTotal: number;
  usedThisMonth: number;
  /** The key's own counter from view_requests, when it could be read. */
  keyUsage: { current: number; maximum: number } | null;
  /** Why the run made fewer calls than planned, if it did. */
  stopped: string | null;
  error: string | null;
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

  const lists = LIST_REQUESTS.flatMap((request) => cfg.formats.map((format) => ({ request, format })));
  for (let i = 0; i < lists.length; i++) {
    const { request, format } = lists[(state.turn + i) % lists.length];
    const cur = state.lists[`${request}:${format}`];
    if (cur?.done) continue;
    out.push({ request, format, page: cur?.page ?? 1 });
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
    skipped: 0,
    poolTotal: 0,
    usedThisMonth: used,
    keyUsage: null,
    stopped: null,
    error: null,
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
  if (meta.total >= cfg.poolMax) {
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

  const incoming: Track[] = [];
  for (const req of plan(cfg, state, calls)) {
    used++;
    report.calls++;
    try {
      const res = parseModules(await callApi(key, req, fetcher), cfg.formats, at);
      incoming.push(...res.tracks);
      report.skipped += res.skipped;
      if (req.request === "view_by_rating_comments" || req.request === "view_by_rating_reviews") {
        const k = `${req.request}:${req.format}`;
        const totalPages = res.totalPages;
        const empty = res.tracks.length + res.skipped === 0;
        state.lists[k] = {
          page: req.page + 1,
          totalPages,
          done: empty || (totalPages !== null && req.page >= totalPages),
        };
      }
    } catch (e) {
      report.error = e instanceof ApiError ? e.message : `${describe(req)}: failed`;
      report.stopped = "an API call failed";
      break;
    }
  }

  try {
    report.added = await addTracks(kv, incoming, cfg.poolMax, at);
    report.poolTotal = meta.total + report.added;
  } finally {
    await finish();
  }
  return report;
}

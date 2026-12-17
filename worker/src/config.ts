// Settings. Numbers come from wrangler.toml [vars] so they can be changed without
// touching the code; the defaults below are used when a var is missing or not a number.

export interface Env {
  /** KV namespace that holds the pool, the usage counters and the cron state. */
  POOL: KVNamespace;
  /** The Mod Archive API key (Level 3). Set with `wrangler secret put MODARCHIVE_KEY`. Never logged. */
  MODARCHIVE_KEY?: string;
  /** Optional. When set, POST /admin/run with `Authorization: Bearer <token>` runs one fill now. */
  ADMIN_TOKEN?: string;

  MONTHLY_BUDGET?: string;
  QUOTA_RESERVE?: string;
  CALLS_PER_RUN?: string;
  POOL_MAX?: string;
  FORMATS?: string;
  LIST_RATINGS?: string;
  REPORT_CHECKS_PER_RUN?: string;
  REPORT_QUEUE_MAX?: string;
}

export interface Config {
  /** Most counted API calls this Worker makes in one UTC month. */
  monthlyBudget: number;
  /** Stop when the key's own usage (view_requests) is this close to its maximum. */
  quotaReserve: number;
  /** Counted API calls per cron run. */
  callsPerRun: number;
  /** Stop fetching once the pool holds this many tracks. */
  poolMax: number;
  /** Formats kept in the pool (as the API spells them, upper case). */
  formats: string[];
  /** Ratings asked for with the rating lists (their required query), highest first. */
  listRatings: number[];
  /** Reported tracks checked with view_by_moduleid per run. Taken out of callsPerRun, not added to it. */
  reportChecksPerRun: number;
  /** Most reported ids waiting to be checked. Reports beyond this are dropped until there is room. */
  reportQueueMax: number;
}

export const DEFAULTS: Config = {
  // The key's real limit is 5,000 a month (view_requests, measured 2026-12-14).
  // 3,000 leaves room for manual calls and mistakes, as the design note asks.
  monthlyBudget: 3000,
  // view_requests is checked before every run; stop 300 short of the key's maximum
  // so manual testing from a PC never runs the key dry.
  quotaReserve: 300,
  // Hourly cron x 4 calls = 96 a day = 2,976 in a 31-day month (under 3,000).
  // Kept small because a free-plan Worker gets 50 subrequests and little CPU per run.
  callsPerRun: 4,
  // 250 tracks per KV chunk, 80 chunks. About 10 MB in KV, far below the free 1 GB.
  poolMax: 20000,
  formats: ["MOD", "XM", "S3M", "IT"],
  // The rating lists need query=<rating>. Well-rated tracks are what random alone
  // rarely finds (most tracks have no votes), so only the top of the scale is listed.
  listRatings: [10, 9, 8, 7],
  // Up to 2 of each run's 4 calls go to reported tracks (48 a day). They come out of the
  // same calls, so the monthly total doesn't change.
  reportChecksPerRun: 2,
  // 500 waiting ids is about 10 days of checks at 48 a day.
  reportQueueMax: 500,
};

function num(v: string | undefined, fallback: number, min: number): number {
  if (v === undefined || v.trim() === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
}

export function loadConfig(env: Env): Config {
  const formats = (env.FORMATS ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter((f) => /^[A-Z0-9]{1,5}$/.test(f));
  const ratings = (env.LIST_RATINGS ?? "")
    .split(",")
    .map((r) => Number(r.trim()))
    .filter((r) => Number.isInteger(r) && r >= 1 && r <= 10);
  return {
    monthlyBudget: num(env.MONTHLY_BUDGET, DEFAULTS.monthlyBudget, 0),
    quotaReserve: num(env.QUOTA_RESERVE, DEFAULTS.quotaReserve, 0),
    // 40 is a hard cap: the free plan allows 50 outgoing requests per run, and each
    // run also calls view_requests.
    callsPerRun: Math.min(num(env.CALLS_PER_RUN, DEFAULTS.callsPerRun, 0), 40),
    poolMax: num(env.POOL_MAX, DEFAULTS.poolMax, 1),
    formats: formats.length > 0 ? formats : DEFAULTS.formats,
    listRatings: ratings.length > 0 ? [...new Set(ratings)] : DEFAULTS.listRatings,
    reportChecksPerRun: num(env.REPORT_CHECKS_PER_RUN, DEFAULTS.reportChecksPerRun, 0),
    reportQueueMax: num(env.REPORT_QUEUE_MAX, DEFAULTS.reportQueueMax, 0),
  };
}

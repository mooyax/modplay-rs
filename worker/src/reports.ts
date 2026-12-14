// Reports from the app: "this track looked wrong when I downloaded it".
//
// The app only says which id looked wrong (the download failed, the MD5 didn't match,
// or the file's format/channels differ). It never sends values: anyone can call the
// Worker, so the Worker checks with the Mod Archive itself (view_by_moduleid) in the
// next cron runs and fixes or removes the track from what the API says.
//
// KV key "reports": { "<id>": { n, first, reasons, strikes? } }

export const REPORTS_KEY = "reports";
export const REASONS = ["missing", "hash", "format", "other"] as const;
export type Reason = (typeof REASONS)[number];

export interface Report {
  /** How many reports arrived while it waited (counted only when cheap; see enqueue). */
  n: number;
  /** When the first report arrived (ISO time). Older reports are checked first. */
  first: string;
  reasons: Reason[];
  /** The API answered with an error this many times when asked about it. */
  strikes?: number;
}

export type Reports = Record<string, Report>;

export async function readReports(kv: KVNamespace): Promise<Reports> {
  return (await kv.get<Reports>(REPORTS_KEY, "json")) ?? {};
}

export type EnqueueResult = "queued" | "already" | "full" | "busy";

/**
 * Adds a report to the queue. A report for an id that is already queued writes nothing,
 * so many players reporting the same track cost one KV write, not one each. A full queue
 * also writes nothing (the free plan allows 1,000 KV writes a day).
 */
export async function enqueue(kv: KVNamespace, id: number, reason: Reason, max: number, now: string): Promise<EnqueueResult> {
  const reports = await readReports(kv);
  if (reports[id]) return "already";
  if (Object.keys(reports).length >= max) return "full";
  reports[id] = { n: 1, first: now, reasons: [reason] };
  try {
    await kv.put(REPORTS_KEY, JSON.stringify(reports));
  } catch {
    // KV allows one write a second to a key. A report lost here comes back the next
    // time someone plays the track.
    return "busy";
  }
  return "queued";
}

/** Oldest first. */
export function oldestFirst(reports: Reports): number[] {
  return Object.entries(reports)
    .sort((a, b) => a[1].first.localeCompare(b[1].first) || Number(a[0]) - Number(b[0]))
    .map(([id]) => Number(id));
}

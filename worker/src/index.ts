// featherplay-pool: a Cloudflare Worker that keeps a pool of Mod Archive tracks for
// Featherplay's random play.
//
//   cron (hourly)          asks the Mod Archive for a few tracks and adds them to the pool
//   GET  /v1/random        random tracks from the pool, with optional filters (empty list if none match)
//   GET  /v1/genres        genres and formats in the pool, for the app's filter screen
//   GET  /v1/status        pool size and when it last grew
//   POST /v1/report        the app says a track looked wrong when it downloaded it (id only)
//   POST /admin/run        runs the cron job now (only when ADMIN_TOKEN is set)
//
// The Worker only hands out track information. The app downloads each file straight
// from the Mod Archive (track.url), so files are never copied or relayed here.

import { loadConfig, type Config, type Env } from "./config";
import { fill } from "./fill";
import { readMeta, pickRandom, type Filter } from "./pool";
import { enqueue, REASONS, type Reason } from "./reports";

const MAX_MODULE_ID = 10_000_000;

const MAX_COUNT = 20;
const MAX_EXCLUDE = 200;

function json(body: unknown, status = 200, cache = "no-store"): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache },
  });
}

function ints(v: string | null, max: number): number[] {
  if (!v) return [];
  return v
    .split(",")
    .slice(0, max)
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function optNum(v: string | null): number | undefined {
  if (v === null || v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export class BadRequest extends Error {}

/** Reads the filter from the query string. Unknown parameters are ignored. */
export function parseFilter(q: URLSearchParams, cfg: Config): { filter: Filter; count: number } {
  const filter: Filter = {};

  const formats = (q.get("format") ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter(Boolean);
  if (formats.length) {
    const known = formats.filter((f) => cfg.formats.includes(f));
    if (!known.length) throw new BadRequest(`format must be one of ${cfg.formats.join(", ")}`);
    filter.formats = known;
  }

  const genres = ints(q.get("genre"), 50);
  if (genres.length) filter.genres = genres;

  // channels=8 (exactly), channels=4-8, channels=16- (16 or more), channels=-8 (8 or fewer)
  const ch = q.get("channels");
  if (ch) {
    const m = /^(\d*)(-?)(\d*)$/.exec(ch.trim());
    if (!m || (!m[1] && !m[3])) throw new BadRequest("channels must look like 8, 4-8, 16- or -8");
    const lo = m[1] ? parseInt(m[1], 10) : undefined;
    const hi = m[3] ? parseInt(m[3], 10) : undefined;
    if (m[2]) {
      filter.minChannels = lo;
      filter.maxChannels = hi;
    } else {
      filter.minChannels = filter.maxChannels = lo;
    }
  }

  const minRating = optNum(q.get("minRating"));
  if (minRating !== undefined) filter.minRating = Math.min(minRating, 10);
  const minVotes = optNum(q.get("minVotes"));
  if (minVotes !== undefined) filter.minVotes = Math.max(1, Math.floor(minVotes));
  const maxBytes = optNum(q.get("maxBytes"));
  if (maxBytes !== undefined) filter.maxBytes = maxBytes;

  const exclude = ints(q.get("exclude"), MAX_EXCLUDE);
  if (exclude.length) filter.exclude = new Set(exclude);

  const c = optNum(q.get("count"));
  const count = c === undefined ? 1 : Math.max(1, Math.min(MAX_COUNT, Math.floor(c)));
  return { filter, count };
}

/** Compares two strings in time that doesn't depend on where they differ. */
function sameToken(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export async function handleFetch(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const cfg = loadConfig(env);

  if (url.pathname === "/admin/run") {
    // Without ADMIN_TOKEN this route doesn't exist.
    if (!env.ADMIN_TOKEN) return json({ error: "not found" }, 404);
    if (req.method !== "POST") return json({ error: "use POST" }, 405);
    const auth = req.headers.get("Authorization") ?? "";
    if (!sameToken(auth, `Bearer ${env.ADMIN_TOKEN}`)) return json({ error: "unauthorized" }, 401);
    return json(await fill(env, cfg));
  }

  if (url.pathname === "/v1/report") {
    if (req.method !== "POST") return json({ error: "use POST" }, 405);
    let body: { id?: unknown; reason?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ error: "send JSON like {\"id\": 126239, \"reason\": \"missing\"}" }, 400);
    }
    const id = typeof body?.id === "number" ? body.id : NaN;
    if (!Number.isInteger(id) || id <= 0 || id > MAX_MODULE_ID) return json({ error: "id must be a module id" }, 400);
    const reason: Reason = REASONS.includes(body.reason as Reason) ? (body.reason as Reason) : "other";
    const status = await enqueue(env.POOL, id, reason, cfg.reportQueueMax, new Date().toISOString());
    // 202 whatever happened: the app has nothing more to do either way.
    return json({ status }, 202);
  }

  if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "use GET" }, 405);

  switch (url.pathname) {
    case "/v1/random": {
      let parsed;
      try {
        parsed = parseFilter(url.searchParams, cfg);
      } catch (e) {
        if (e instanceof BadRequest) return json({ error: e.message }, 400);
        throw e;
      }
      const tracks = await pickRandom(env.POOL, parsed.filter, parsed.count);
      // An empty list means nothing in the pool matched (or the pool is still empty).
      return json({ tracks });
    }
    case "/v1/genres": {
      const meta = await readMeta(env.POOL, 300);
      const genres = Object.entries(meta.genres)
        .map(([id, g]) => ({ id: Number(id), name: g.name, count: g.count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      return json({ genres, formats: meta.formats, total: meta.total }, 200, "public, max-age=300");
    }
    case "/v1/status": {
      const meta = await readMeta(env.POOL, 60);
      return json({ total: meta.total, updated: meta.updated, formats: meta.formats }, 200, "public, max-age=60");
    }
    case "/":
      return new Response("featherplay-pool\n", { headers: { "Content-Type": "text/plain" } });
    default:
      return json({ error: "not found" }, 404);
  }
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handleFetch(req, env);
  },
  scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(fill(env, loadConfig(env)).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;

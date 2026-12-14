// The Mod Archive XML API: building requests and turning responses into tracks.
//
// Requests look like https://api.modarchive.org/xml-tools.php?key=<key>&request=...
// The key only ever goes into the request URL. Nothing here logs a URL or puts the key
// in an error message.

import { XMLParser } from "fast-xml-parser";

export const API_BASE = "https://api.modarchive.org/xml-tools.php";
const DOWNLOAD_BASE = "https://api.modarchive.org/downloads.php";

/** One track in the pool, as the app receives it. */
export interface Track {
  id: number;
  filename: string;
  format: string;
  /** Direct download from the Mod Archive (no key needed). The app downloads from here. */
  url: string;
  /** MD5 of the file, as the API gives it. */
  hash: string;
  bytes: number;
  title: string;
  channels: number;
  genre: { id: number; name: string } | null;
  rating: {
    comment: number;
    commentCount: number;
    review: number;
    reviewCount: number;
  };
  license: { id: string; title: string; url: string | null };
  /** Registered artists first (guessed: false), then guessed ones (guessed: true). */
  artists: { alias: string; guessed: boolean; id?: number; profile?: string }[];
  /** The module's page on modarchive.org. */
  infopage: string;
  /** When this Worker added the track (ISO time). */
  added: string;
  /** When this Worker last asked the Mod Archive about this track because an app reported it. */
  checked?: string;
}

export interface ListResult {
  tracks: Track[];
  /** Modules in the response that we could not use (wrong format, missing fields). */
  skipped: number;
  /** For paged lists: the number of pages the API reports, when it reports one. */
  totalPages: number | null;
}

export interface Usage {
  current: number;
  maximum: number;
}

export class ApiError extends Error {
  /** HTTP status when the API answered with one that isn't OK. */
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

const parser = new XMLParser({
  ignoreAttributes: true,
  // Keep everything as text and convert field by field, so a song title like "1999"
  // stays a string and a leading zero is never lost.
  parseTagValue: false,
  trimValues: true,
  processEntities: true,
  htmlEntities: true,
  isArray: (name) => ["module", "artist", "guessed_artist"].includes(name),
});

type Node = Record<string, unknown>;

function obj(v: unknown): Node | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Node) : null;
}

function text(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  // An element that holds only CDATA or text and also had attributes comes back as
  // { "#text": ... }; an empty element comes back as "".
  const o = obj(v);
  if (o && typeof o["#text"] === "string") return o["#text"];
  return "";
}

function int(v: unknown): number {
  const n = parseInt(text(v), 10);
  return Number.isFinite(n) ? n : 0;
}

function float(v: unknown): number {
  const n = parseFloat(text(v));
  return Number.isFinite(n) ? n : 0;
}

function list(v: unknown): Node[] {
  if (Array.isArray(v)) return v.map(obj).filter((x): x is Node => x !== null);
  const o = obj(v);
  return o ? [o] : [];
}

/**
 * Only links on modarchive.org (or its subdomains) are passed on to the app, always as https.
 * The API itself answers some links as http (infopage is http://modarchive.org/module.php?<id>),
 * so http on modarchive.org is upgraded rather than dropped.
 */
function safeModArchiveUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.hostname !== "modarchive.org" && !u.hostname.endsWith(".modarchive.org")) return null;
    u.protocol = "https:";
    return u.toString();
  } catch {
    return null;
  }
}

function safeHttpsUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The download link the app uses. Always rebuilt from the id, so a strange url field can't send the app elsewhere. */
export function downloadUrl(id: number, filename: string): string {
  return `${DOWNLOAD_BASE}?moduleid=${id}#${encodeURIComponent(filename)}`;
}

function artistsOf(m: Node): Track["artists"] {
  const info = obj(m["artist_info"]);
  if (!info) return [];
  const out: Track["artists"] = [];
  const seen = new Set<string>();
  for (const a of list(info["artist"])) {
    const alias = text(a["alias"]).trim();
    if (!alias || seen.has(alias.toLowerCase())) continue;
    seen.add(alias.toLowerCase());
    const entry: Track["artists"][number] = { alias, guessed: false };
    const id = int(a["id"]);
    if (id > 0) entry.id = id;
    const profile = safeModArchiveUrl(text(a["profile"]));
    if (profile) entry.profile = profile;
    out.push(entry);
  }
  for (const g of list(info["guessed_artist"])) {
    const alias = text(g["alias"]).trim();
    if (!alias || seen.has(alias.toLowerCase())) continue;
    seen.add(alias.toLowerCase());
    out.push({ alias, guessed: true });
  }
  return out;
}

/** Turns one <module> element into a track, or null when it can't be used. */
export function toTrack(m: Node, formats: string[], now: string): Track | null {
  const id = int(m["id"]);
  const filename = text(m["filename"]).trim();
  const format = text(m["format"]).trim().toUpperCase();
  if (id <= 0 || !filename || !formats.includes(format)) return null;

  const ratings = obj(m["overall_ratings"]) ?? {};
  const lic = obj(m["license"]) ?? {};
  const genreId = int(m["genreid"]);
  const genreName = text(m["genretext"]).trim();

  return {
    id,
    filename,
    format,
    url: downloadUrl(id, filename),
    hash: text(m["hash"]).trim().toLowerCase(),
    bytes: int(m["bytes"]),
    title: text(m["songtitle"]).trim(),
    channels: int(m["channels"]),
    genre: genreId > 0 ? { id: genreId, name: genreName } : null,
    rating: {
      comment: float(ratings["comment_rating"]),
      commentCount: int(ratings["comment_total"]),
      review: float(ratings["review_rating"]),
      reviewCount: int(ratings["review_total"]),
    },
    license: {
      id: text(lic["licenseid"]).trim(),
      title: text(lic["title"]).trim(),
      url: safeHttpsUrl(text(lic["deedurl"]).trim()),
    },
    artists: artistsOf(m),
    infopage:
      safeModArchiveUrl(text(m["infopage"]).trim()) ??
      `https://modarchive.org/index.php?request=view_by_moduleid&query=${id}`,
    added: now,
  };
}

function parseRoot(xml: string): Node {
  let doc: unknown;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new ApiError("the response is not XML");
  }
  const top = obj(doc)?.["modarchive"];
  // An empty <modarchive></modarchive> parses as "".
  const r = top === "" ? {} : obj(top);
  if (!r) throw new ApiError("the response has no <modarchive> element");
  return r;
}

function root(xml: string): Node {
  const r = parseRoot(xml);
  const err = text(r["error"]).trim();
  if (err) throw new ApiError(`the API answered with an error: ${err.slice(0, 200)}`);
  return r;
}

/** Parses the response of random, view_by_moduleid, the rating lists and search. */
export function parseModules(xml: string, formats: string[], now: string): ListResult {
  const r = root(xml);
  const modules = list(r["module"]);
  const tracks: Track[] = [];
  for (const m of modules) {
    const t = toTrack(m, formats, now);
    if (t) tracks.push(t);
  }
  const pages = int(r["totalpages"]);
  return { tracks, skipped: modules.length - tracks.length, totalPages: pages > 0 ? pages : null };
}

export type ByIdResult =
  /** The module exists. track is null when it is in a format the pool doesn't keep. */
  | { kind: "found"; track: Track | null }
  /** The module was merged into another id (a duplicate). */
  | { kind: "redirect"; to: number }
  /** The API answered with an error (for example, no such module). */
  | { kind: "error"; message: string };

/** Parses view_by_moduleid, which can also answer with <redirect> or <error>. */
export function parseById(xml: string, formats: string[], now: string): ByIdResult {
  const r = parseRoot(xml);
  const modules = list(r["module"]);
  const redirect = int(r["redirect"]) || int(modules[0]?.["redirect"]);
  if (redirect > 0) return { kind: "redirect", to: redirect };
  const err = text(r["error"]).trim();
  if (err) return { kind: "error", message: err.slice(0, 200) };
  if (modules.length === 0) return { kind: "error", message: "no module in the response" };
  return { kind: "found", track: toTrack(modules[0], formats, now) };
}

/** Parses view_requests. Returns null when the numbers aren't where we expect them. */
export function parseUsage(xml: string): Usage | null {
  const r = root(xml);
  // Look at the root and one level down, so <requests><current>.. and <current>.. both work.
  const candidates: Node[] = [r, ...Object.values(r).flatMap((v) => list(v))];
  for (const c of candidates) {
    if (c["current"] !== undefined && c["maximum"] !== undefined) {
      const current = int(c["current"]);
      const maximum = int(c["maximum"]);
      if (maximum > 0) return { current, maximum };
    }
  }
  return null;
}

export type Request =
  | { request: "random"; format?: string }
  // query is required by the API: the rating to list (view_by_rating_comments&query=9).
  | { request: "view_by_rating_comments" | "view_by_rating_reviews"; format?: string; rating: number; page: number }
  | { request: "view_by_moduleid"; id: number }
  | { request: "view_requests" };

/** A short description for logs. Never includes the key. */
export function describe(req: Request): string {
  const parts: string[] = [req.request];
  if ("format" in req && req.format) parts.push(`format=${req.format}`);
  if ("rating" in req) parts.push(`rating=${req.rating}`);
  if ("id" in req) parts.push(`id=${req.id}`);
  if ("page" in req) parts.push(`page=${req.page}`);
  return parts.join(" ");
}

export function requestUrl(key: string, req: Request): string {
  const p = new URLSearchParams();
  p.set("key", key);
  p.set("request", req.request);
  if ("rating" in req) p.set("query", String(req.rating));
  if ("id" in req) p.set("query", String(req.id));
  if ("format" in req && req.format) p.set("format", req.format);
  if ("page" in req) p.set("page", String(req.page));
  return `${API_BASE}?${p.toString()}`;
}

/** Calls the API and returns the body. Errors never carry the URL (it holds the key). */
export async function callApi(key: string, req: Request, fetcher: typeof fetch = fetch): Promise<string> {
  let res: Response;
  try {
    res = await fetcher(requestUrl(key, req), {
      headers: { "User-Agent": "featherplay-pool/0.1 (+https://github.com/mooyax/modplay-rs)" },
    });
  } catch {
    throw new ApiError(`${describe(req)}: network error`);
  }
  if (!res.ok) throw new ApiError(`${describe(req)}: HTTP ${res.status}`, res.status);
  return await res.text();
}

// Test doubles: an in-memory KV namespace and a fake Mod Archive API.

import randomXml from "./fixtures/random.xml?raw";
import listXml from "./fixtures/list.xml?raw";
import requestsXml from "./fixtures/requests.xml?raw";
import errorXml from "./fixtures/error.xml?raw";
import type { Env } from "../src/config";
import type { Track } from "../src/modarchive";

export const fixtures = { randomXml, listXml, requestsXml, errorXml };
export const TEST_KEY = "test-key-SHOULD-NEVER-LEAK-0123456789";

export class MemoryKV {
  data = new Map<string, string>();
  reads = 0;
  writes = 0;

  async get(key: string, opts?: unknown): Promise<unknown> {
    this.reads++;
    const v = this.data.get(key);
    if (v === undefined) return null;
    const type = typeof opts === "string" ? opts : (opts as { type?: string } | undefined)?.type;
    return type === "json" ? JSON.parse(v) : v;
  }

  async put(key: string, value: string): Promise<void> {
    this.writes++;
    this.data.set(key, value);
  }

  asKV(): KVNamespace {
    return this as unknown as KVNamespace;
  }
}

export function makeEnv(kv: MemoryKV, extra: Partial<Env> = {}): Env {
  return { POOL: kv.asKV(), MODARCHIVE_KEY: TEST_KEY, ...extra };
}

export interface FakeApi {
  fetch: typeof fetch;
  urls: URL[];
  counted(): number;
}

/**
 * A fake API. `answer` picks the body for a request; by default random answers the
 * random fixture, the rating lists answer the list fixture and view_requests the
 * requests fixture.
 */
export function fakeApi(answer?: (u: URL) => string | Response | undefined): FakeApi {
  const urls: URL[] = [];
  const fn = async (input: RequestInfo | URL): Promise<Response> => {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    urls.push(u);
    const custom = answer?.(u);
    if (custom instanceof Response) return custom;
    if (typeof custom === "string") return new Response(custom);
    const req = u.searchParams.get("request");
    if (req === "view_requests") return new Response(requestsXml);
    if (req === "random") return new Response(randomXml);
    return new Response(listXml);
  };
  return {
    fetch: fn as typeof fetch,
    urls,
    counted: () => urls.filter((u) => u.searchParams.get("request") !== "view_requests").length,
  };
}

/** A made-up track for pool tests. */
export function track(id: number, over: Partial<Track> = {}): Track {
  return {
    id,
    filename: `t${id}.xm`,
    format: "XM",
    url: `https://api.modarchive.org/downloads.php?moduleid=${id}#t${id}.xm`,
    hash: "",
    bytes: 100000,
    title: `Track ${id}`,
    channels: 8,
    genre: null,
    rating: { comment: 0, commentCount: 0, review: 0, reviewCount: 0 },
    license: { id: "default", title: "Mod Archive Distribution license", url: null },
    artists: [],
    infopage: `https://modarchive.org/index.php?request=view_by_moduleid&query=${id}`,
    added: "2026-12-14T00:00:00.000Z",
    ...over,
  };
}

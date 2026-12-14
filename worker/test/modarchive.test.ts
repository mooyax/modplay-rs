import { describe, expect, it } from "vitest";
import { ApiError, callApi, parseModules, parseUsage, requestUrl } from "../src/modarchive";
import { DEFAULTS } from "../src/config";
import { fakeApi, fixtures, TEST_KEY } from "./helpers";

const NOW = "2026-12-14T00:00:00.000Z";
const F = DEFAULTS.formats;

describe("parseModules", () => {
  it("reads a random reply and ignores the sponsor block", () => {
    const r = parseModules(fixtures.randomXml, F, NOW);
    expect(r.skipped).toBe(0);
    expect(r.totalPages).toBeNull();
    expect(r.tracks).toHaveLength(1);
    const t = r.tracks[0];
    expect(t).toMatchObject({
      id: 126239,
      filename: "1-oxygene(part i).mod",
      format: "MOD",
      hash: "0a1b2c3d4e5f60718293a4b5c6d7e8f9",
      bytes: 100352,
      title: "1-oxygene(part i) & more",
      channels: 4,
      genre: null,
      rating: { comment: 0, commentCount: 0, review: 0, reviewCount: 0 },
      license: { id: "default", title: "Mod Archive Distribution license", url: null },
      artists: [{ alias: "vinceblood", guessed: true }],
      infopage: "https://modarchive.org/index.php?request=view_by_moduleid&query=126239",
      added: NOW,
    });
    expect(t.url).toBe("https://api.modarchive.org/downloads.php?moduleid=126239#1-oxygene(part%20i).mod");
  });

  it("reads a rating list, skips other formats and keeps the page count", () => {
    const r = parseModules(fixtures.listXml, F, NOW);
    expect(r.totalPages).toBe(2);
    expect(r.tracks.map((t) => t.id)).toEqual([40475, 50001, 50002]);
    expect(r.skipped).toBe(1); // the AHX module
  });

  it("keeps registered and guessed artists, registered first, without duplicates", () => {
    const [debris, y1999] = parseModules(fixtures.listXml, F, NOW).tracks;
    expect(debris.artists).toEqual([
      {
        alias: "Captain",
        guessed: false,
        id: 69141,
        profile: "https://modarchive.org/index.php?request=view_profile&query=69141",
      },
    ]);
    // Alpha's http profile is dropped; "alpha" (guessed) repeats Alpha.
    expect(y1999.artists).toEqual([
      { alias: "Alpha", guessed: false, id: 1 },
      { alias: "Beta", guessed: false, id: 2 },
      { alias: "Gamma", guessed: true },
    ]);
  });

  it("keeps ratings, genre and license", () => {
    const [debris, y1999] = parseModules(fixtures.listXml, F, NOW).tracks;
    expect(debris.rating).toEqual({ comment: 9.4, commentCount: 52, review: 9, reviewCount: 3 });
    expect(debris.genre).toEqual({ id: 2, name: "Electronic - General" });
    expect(debris.license.url).toBe("https://creativecommons.org/licenses/by-nc-sa/3.0/");
    expect(y1999.title).toBe("1999"); // stays text
    expect(y1999.license.url).toBeNull(); // javascript: link dropped
  });

  it("never passes on links outside the Mod Archive", () => {
    const [debris] = parseModules(fixtures.listXml, F, NOW).tracks;
    expect(debris.url).toBe("https://api.modarchive.org/downloads.php?moduleid=40475#space_debris.xm");
    expect(debris.infopage).toBe("https://modarchive.org/index.php?request=view_by_moduleid&query=40475");
  });

  it("throws on an error reply or a reply that isn't the API's", () => {
    expect(() => parseModules(fixtures.errorXml, F, NOW)).toThrow(/Invalid API key/);
    expect(() => parseModules("<html>busy</html>", F, NOW)).toThrow(ApiError);
  });
});

describe("parseUsage", () => {
  it("reads current and maximum", () => {
    expect(parseUsage(fixtures.requestsXml)).toEqual({ current: 120, maximum: 5000 });
    expect(parseUsage("<modarchive><current>7</current><maximum>5000</maximum></modarchive>")).toEqual({
      current: 7,
      maximum: 5000,
    });
  });
  it("returns null when the numbers aren't there", () => {
    expect(parseUsage("<modarchive><foo>1</foo></modarchive>")).toBeNull();
  });
});

describe("callApi", () => {
  it("puts the key only in the request URL, never in an error", async () => {
    expect(requestUrl(TEST_KEY, { request: "random", format: "XM" })).toContain(`key=${TEST_KEY}`);
    const api = fakeApi(() => new Response("no", { status: 503 }));
    const err = await callApi(TEST_KEY, { request: "random", format: "XM" }, api.fetch).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe("random format=XM: HTTP 503");
    const thrower = (async () => {
      throw new Error(`failed https://api.modarchive.org/?key=${TEST_KEY}`);
    }) as typeof fetch;
    const err2 = await callApi(TEST_KEY, { request: "view_requests" }, thrower).catch((e) => e);
    expect(err2.message).not.toContain(TEST_KEY);
  });
});

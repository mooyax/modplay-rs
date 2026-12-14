# featherplay-pool (Mod Archive track pool)

[日本語](README.ja.md)

A Cloudflare Worker that keeps a pool of track information from [The Mod Archive](https://modarchive.org/) for Featherplay's random play.

- An hourly cron asks the Mod Archive API for a few tracks and adds them to a "pool" in KV.
- The app asks for random tracks from the pool, filtered by format, channels, genre and rating.
- Files never pass through here. The app downloads each track from its `url` (the Mod Archive's `downloads.php`, no key needed).
- The API key lives only in the Worker secret `MODARCHIVE_KEY`. It is not in the code, in `wrangler.toml` or in the logs.

## API call budget

This key allows 5,000 calls a month (seen with `view_requests` on 2026-12-14). The Worker holds its use down three ways:

| Mechanism | Default | Why |
|---|---|---|
| Calls per cron run, `CALLS_PER_RUN` | 4 | Hourly × 4 = 96 a day, 2,976 in a 31-day month, inside the design note's "about 3,000 a month". A free-plan Worker gets few outgoing requests (50) and little CPU per run, so the calls are spread over the day instead of made once a day. |
| Monthly budget, `MONTHLY_BUDGET` | 3,000 | The Worker counts its calls per (UTC) month in KV and stops at the budget. The budget is spread over the days of the month, so repeated manual runs can't use it up early. |
| Reserve on the key, `QUOTA_RESERVE` | 300 | Every run first reads the key's own usage with `view_requests` (not counted) and stops when fewer than 300 calls are left. Calls you make by hand with the same key count here too. |

Other settings:

| Setting | Default | Meaning |
|---|---|---|
| `POOL_MAX` | 20,000 | Most tracks in the pool. Once reached, the Worker stops calling the API (about 10 MB of KV; the free tier has 1 GB). Raise it and redeploy to grow the pool. |
| `FORMATS` | `MOD,XM,S3M,IT` | Formats kept. Tracks in other formats are dropped. |
| `LIST_RATINGS` | `10,9,8,7` | Ratings asked for with the rating lists (the API's required `query`). Highest first: every format's 10 list before any 9 list. |

Each run asks for one page of a rating-ordered list (`view_by_rating_comments` / `view_by_rating_reviews`, per format and rating) and uses the rest on `random`. Lists move on to the next format and page every run and are dropped after their last page (after that, only `random`).

A failed call doesn't stop the rest of the run. A list that fails 3 times in a row is dropped, so it can't waste a call every run. Only HTTP 401, 403 and 429 (key refused, access limited) stop the run.

All numbers can be changed in `[vars]` in `wrangler.toml` (`src/config.ts` explains them too).

## API for the app

### `GET /v1/random`

Random tracks from the pool.

| Parameter | Example | Meaning |
|---|---|---|
| `count` | `5` | Number of tracks (1–20, default 1) |
| `format` | `XM,IT` | Formats (comma-separated) |
| `channels` | `8`, `4-8`, `16-`, `-8` | Channels (exactly, range, at least, at most) |
| `genre` | `2,48` | Genre ids (the `id` in `/v1/genres`) |
| `minRating` | `7` | Lowest rating (0–10). Uses the comment rating, or the review rating when there are no comment votes. Unrated tracks don't match. |
| `minVotes` | `3` | Votes a rating needs to count (default 1) |
| `maxBytes` | `2000000` | Largest file size |
| `exclude` | `126239,40475` | Track ids to leave out (recently played, up to 200) |

When nothing matches, the answer is `{"tracks": []}`. With a narrow filter it can miss tracks the pool has, because one request reads only part of the pool. Each track has `id`, `filename`, `format`, `url`, `hash` (MD5 from the API), `bytes`, `title`, `channels`, `genre`, `rating`, `license`, `artists` (registered first with `guessed: false`, then guessed ones), `infopage` and `added`; see the example in [README.ja.md](README.ja.md#アプリ向けの-api). `url` is always rebuilt from the id and points at `api.modarchive.org/downloads.php`; `infopage` and `profile` are only passed on as https links on modarchive.org.

### `GET /v1/genres`

Genres and per-format counts in the pool, for a filter screen: `{"genres": [{"id", "name", "count"}], "formats": {...}, "total"}`.

### `GET /v1/status`

Pool size and when it last grew: `{"total", "updated", "formats"}`.

### `POST /admin/run` (optional)

Only when the secret `ADMIN_TOKEN` is set. Runs the cron job once now and returns its report (counted against the budget as usual).

```sh
curl -X POST https://featherplay-pool.<your-subdomain>.workers.dev/admin/run -H "Authorization: Bearer <ADMIN_TOKEN>"
```

## Setup and deploy

Needs a Cloudflare account and Node.js 20 or later.

```sh
cd worker
npm install
npx wrangler login

# 1. Create the KV namespace and put the id it prints in wrangler.toml (REPLACE_WITH_KV_NAMESPACE_ID)
npx wrangler kv namespace create POOL

# 2. Store the API key as a secret (paste it when asked; it isn't shown or written to a file)
npx wrangler secret put MODARCHIVE_KEY

# 3. (optional) A token for running it once on demand
npx wrangler secret put ADMIN_TOKEN

# 4. Deploy
npx wrangler deploy
```

It then runs every hour on the hour. Watch it with `npx wrangler tail` or in the dashboard (Workers → featherplay-pool → Logs): each run logs one `{"fill": {...}}` line with the calls made, tracks added, calls this month and why it stopped, if it did.

### Checking the first run

Most tests use hand-written XML. `random` and `view_requests` were also checked against real replies taken on a PC on 2026-12-14 (`test/fixtures/random-real.xml`). The rating lists and the element names for registered artists (`artist` inside `artist_info`) are still partly guessed. Before deploying, check one real reply locally:

```sh
cd worker
echo MODARCHIVE_KEY=<key> > .dev.vars     # .dev.vars is git-ignored
npm run dev                               # wrangler dev --test-scheduled
# in another terminal:
curl http://localhost:8787/__scheduled     # runs the cron once (4 counted calls)
curl "http://localhost:8787/v1/random?count=3"
```

In the `{"fill": ...}` line, `added` should be above 0 and `keyUsage` should hold numbers. If `keyUsage` is `null`, `view_requests` looks different from what the code expects, and the Worker falls back to its own count (`MONTHLY_BUDGET`). Local KV is separate from the deployed one.

## Tests

```sh
cd worker
npm test            # vitest (the API is mocked; no key is used)
npm run typecheck
```

## Before the app uses it

- `/v1/random` and the other routes are open to anyone. A free-plan KV allows 100,000 reads a day, so before release add a rate limiting rule for this Worker's route in the Cloudflare dashboard (for example, 60 requests a minute per IP).

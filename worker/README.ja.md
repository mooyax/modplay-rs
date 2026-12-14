# featherplay-pool（Mod Archive の曲プール）

[English](README.md)

Featherplay のランダム再生のために、[The Mod Archive](https://modarchive.org/) の曲の情報をためておく Cloudflare Worker です。

- 1 時間ごとに cron で動き、Mod Archive の API から曲の情報を数件もらって KV の「曲のプール」に足します。
- アプリはプールから、形式・チャンネル数・ジャンル・評価で絞ってランダムに曲をもらいます。
- 曲のファイルはここを通しません。アプリが各曲の `url`（Mod Archive の `downloads.php`、キー不要）から直接ダウンロードします。
- API キーは Worker の Secret（`MODARCHIVE_KEY`）にだけ置きます。コード・`wrangler.toml`・ログには出ません。

## API の呼び出し回数

このキーの上限は月 5,000 回です（2026-12-14 に `view_requests` で確認）。Worker は次の 3 つで回数を抑えます。

| しくみ | 既定値 | 理由 |
|---|---|---|
| 1 回の cron で呼ぶ回数 `CALLS_PER_RUN` | 4 | 1 時間ごと × 4 回 = 1 日 96 回、31 日の月で 2,976 回。設計メモの「月 3,000 回程度」に収まります。無料プランの Worker は 1 回の実行でできる外部への通信（50 件）と CPU 時間が少ないので、1 日 1 回まとめて呼ぶより小分けにしています。 |
| 月の予算 `MONTHLY_BUDGET` | 3,000 | Worker が KV に月ごと（UTC）の回数を数え、予算に達したら止めます。予算は月の日数で割って日割りにしているので、手動で何度も走らせても月の前半で使い切りません。 |
| キーの残りの余裕 `QUOTA_RESERVE` | 300 | 毎回の実行の最初に `view_requests`（回数に数えない）でキー自体の使用回数を見て、上限まで 300 回を切ったら止めます。PC から手動で API を試した分もここに含まれます。 |

そのほかの設定:

| 設定 | 既定値 | 内容 |
|---|---|---|
| `POOL_MAX` | 20,000 | プールの曲数の上限。届いたら API を呼ぶのをやめます（KV で約 10 MB。無料枠は 1 GB）。増やすときはこの値を上げてデプロイし直します。 |
| `FORMATS` | `MOD,XM,S3M,IT` | プールに入れる形式。ほかの形式の曲は捨てます。 |
| `LIST_RATINGS` | `10,9,8,7` | 評価順の一覧で取りに行く評価（API の必須の `query`）。高い順に、全形式の 10 を取り終えてから 9 へ進みます。 |

1 回の実行の中身は、評価順の一覧（`view_by_rating_comments` / `view_by_rating_reviews`、形式・評価ごと）を 1 ページと、`random` を残りの回数です。一覧は実行ごとに次の形式・次のページへ進み、最後のページまで行ったら使わなくなります（そのあとは `random` だけ）。

1 回の呼び出しが失敗しても、同じ実行の残りの呼び出しは続けます。一覧の呼び出しが 3 回続けて失敗したら、その一覧は使わなくなります（毎回 1 回分を無駄にしないため）。HTTP 401・403・429（キーの拒否やアクセスの制限）が返ったときだけ、その実行を止めます。

数値はすべて `wrangler.toml` の `[vars]` で変えられます（理由は `src/config.ts` のコメントにもあります）。

## アプリ向けの API

### `GET /v1/random`

プールからランダムに曲を返します。

| パラメータ | 例 | 内容 |
|---|---|---|
| `count` | `5` | 曲数（1〜20、既定 1） |
| `format` | `XM,IT` | 形式（カンマ区切り） |
| `channels` | `8`、`4-8`、`16-`、`-8` | チャンネル数（ちょうど・範囲・以上・以下） |
| `genre` | `2,48` | ジャンルの ID（`/v1/genres` の `id`） |
| `minRating` | `7` | 評価の下限（0〜10）。コメントの評価を使い、コメントの票がない曲はレビューの評価を使います。評価のない曲は外れます。 |
| `minVotes` | `3` | 評価を数えるのに必要な票の数（既定 1） |
| `maxBytes` | `2000000` | ファイルの大きさの上限 |
| `exclude` | `126239,40475` | 除く曲の ID（最近かけた曲など、200 件まで） |

条件に合う曲がないときは `{"tracks": []}` を返します。絞り込みが狭いと、プールに該当曲があっても見つからないことがあります（1 回の呼び出しで読むのはプールの一部だけのため）。

返事の例:

```json
{
  "tracks": [
    {
      "id": 40475,
      "filename": "space_debris.xm",
      "format": "XM",
      "url": "https://api.modarchive.org/downloads.php?moduleid=40475#space_debris.xm",
      "hash": "ffeeddccbbaa99887766554433221100",
      "bytes": 457216,
      "title": "Space Debris",
      "channels": 8,
      "genre": { "id": 2, "name": "Electronic - General" },
      "rating": { "comment": 9.4, "commentCount": 52, "review": 9, "reviewCount": 3 },
      "license": {
        "id": "by-nc-sa",
        "title": "Attribution Non-commercial Share Alike",
        "url": "https://creativecommons.org/licenses/by-nc-sa/3.0/"
      },
      "artists": [
        { "alias": "Captain", "guessed": false, "id": 69141, "profile": "https://modarchive.org/index.php?request=view_profile&query=69141" }
      ],
      "infopage": "https://modarchive.org/index.php?request=view_by_moduleid&query=40475",
      "added": "2026-12-14T03:00:00.000Z"
    }
  ]
}
```

- `artists` は登録済みの作者（`guessed: false`）が先、推定の作者（`guessed: true`）が後です。どちらもいない曲は空です。
- `url` は ID から作り直したもので、必ず `api.modarchive.org/downloads.php` を指します。`infopage`・`profile` は modarchive.org の https のリンクだけを通します。
- `hash` は API が返す MD5 です。ダウンロードしたファイルの確認に使えます。

### `GET /v1/genres`

プールにあるジャンルと形式ごとの曲数（絞り込み画面用）。`{"genres": [{"id", "name", "count"}], "formats": {"XM": 123}, "total": 456}`

### `GET /v1/status`

プールの曲数と最後に増えた時刻。`{"total", "updated", "formats"}`

### `POST /admin/run`（任意）

Secret `ADMIN_TOKEN` を登録したときだけ使えます。cron と同じ処理をすぐに 1 回走らせ、結果を返します（月の予算は同じように数えます）。

```sh
curl -X POST https://featherplay-pool.<あなたのサブドメイン>.workers.dev/admin/run -H "Authorization: Bearer <ADMIN_TOKEN>"
```

## セットアップとデプロイ

Cloudflare のアカウントと Node.js（20 以上）が必要です。

```sh
cd worker
npm install
npx wrangler login

# 1. KV を作り、表示された id を wrangler.toml の REPLACE_WITH_KV_NAMESPACE_ID と置き換える
npx wrangler kv namespace create POOL

# 2. API キーを Secret に登録する（入力を求められたらキーを貼る。画面にもファイルにも残りません）
npx wrangler secret put MODARCHIVE_KEY

# 3. （任意）すぐに 1 回走らせたいときのトークン
npx wrangler secret put ADMIN_TOKEN

# 4. デプロイ
npx wrangler deploy
```

デプロイすると、次の正時から 1 時間ごとに動きます。動いた記録は `npx wrangler tail` か Cloudflare のダッシュボード（Workers → featherplay-pool → Logs）で見られます。1 回ごとに `{"fill": {...}}` の 1 行が出ます（呼んだ回数、足した曲数、今月の回数、止まった理由）。

### 最初の 1 回の確認

テストの多くは手で書いた XML で行っています。`random` と `view_requests` は 2026-12-14 に PC で取った本物の返事でも確かめました（`test/fixtures/random-real.xml`）。評価順の一覧と、登録済みの作者（`artist_info` の中の `artist`）の要素名はまだ推測を含むので、デプロイ前に一度、手元で本物の返事を確かめてください。

```sh
cd worker
echo MODARCHIVE_KEY=<キー> > .dev.vars      # .dev.vars は git に入りません
npm run dev                                 # wrangler dev --test-scheduled
# 別の画面で:
curl http://localhost:8787/__scheduled       # cron を 1 回走らせる（数える呼び出しは 4 回）
curl "http://localhost:8787/v1/random?count=3"
```

`npm run dev` の画面の `{"fill": ...}` で、`added` が 0 より大きいこと、`keyUsage` に数字が入っていることを確かめます。`keyUsage` が `null` なら `view_requests` の形が想定と違うので、そのときは Worker 自身の回数（`MONTHLY_BUDGET`）だけで止まります。手元の KV はクラウドとは別なので、ここで足した曲は本番のプールには入りません。

## テスト

```sh
cd worker
npm test            # vitest（API はモック。キーは使いません）
npm run typecheck
```

## アプリに入れるときに

このフォルダの範囲外ですが、ランダム再生をアプリに入れる版では次も必要です（設計メモより）。

- 作者名（登録済み/推定）と元のページへのリンク、ライセンスの表示
- App Review Information に Mod Archive の運営からの許可の返信のスクリーンショットを添付（ガイドライン 5.2.3）。Google Play にも同じ書類
- `/v1/random` などは誰でも呼べます。無料プランの KV は読み出しが 1 日 10 万回までなので、公開前に Cloudflare のダッシュボードでこの Worker のルートにレート制限のルール（例：同じ IP から 1 分に 60 回まで）を入れておきます
- アプリがこの Worker と Mod Archive に通信するようになるので、プライバシーポリシー（`app/store/site/privacy.html`）の見直し。Worker は利用者の情報を保存しませんが、`wrangler.toml` の `[observability]` を有効にしているため、Cloudflare のログには呼び出しの記録（日時・パスなど）が数日残ります。cron の結果だけ見られればよいなら、`enabled = false` にして `wrangler tail` で見る形にもできます。

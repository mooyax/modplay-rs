# Featherplay ビジュアルモジュール

[English](visual-modules.md) | 日本語

> **お知らせ（2026年12月）：** 組み込みの演出は、すべて[ビジュアルプリセット](visual-presets.ja.md)（アプリが読む JSON ファイル。利用者も読み込み・書き出し・共有ができる）になりました。新しい演出は、まずプリセットで書くのがおすすめです。コードのビジュアルモジュールは、プリセットに新しい種類の「レイヤー」を足すときの書き方として残します（`preset/preset.ts` のレイヤーも、下と同じ決まりで書いています）。

再生画面の「ビジュアル」では、曲に合わせて動く演出（コッパーバー、MilkDrop 風、ベクターボブ、パターンの雨）が表示されます。演出の一つひとつが**ビジュアルモジュール**です。描くことだけをする小さな TypeScript のオブジェクトで、曲の情報はアプリが毎フレーム、プレイヤーから読んで渡します。

コードは [`app/src/visuals/`](../src/visuals/) にあります。

| ファイル | 中身 |
|---|---|
| `types.ts` | モジュールの決まり（`VisualModule`、`VisualFrame`）と楽器の色 |
| `index.ts` | モジュールの一覧（アプリに並ぶ順） |
| `VisualView.tsx` | 受け手側：プレイヤーを読んでフレームを作り、描いた絵を記録する |
| `copper.ts`、`milk.ts`、`bobs.ts`、`rain.ts` | 入っている演出 |

## 決まり（インターフェース）

```ts
type VisualModule = {
  id: string;                       // 重ならない名前。設定に保存される（"copper"）
  name: { ja: string; en: string }; // 演出を選ぶボタンに出る名前
  create(size: VisualSize): VisualState;
};

type VisualSize = { w: number; h: number; scale: number };

type VisualState = {
  draw(canvas: SkCanvas, f: VisualFrame): void;
};
```

- `create` は、曲が変わったときと、表示の大きさが変わったとき（縦の枠、横向き、全画面）に呼ばれます。演出がフレームをまたいで持つもの（ペイント、粒、画面外の描画面など）は、ここで作ります。2回の `create` の間で共有されるものはありません。
- `draw` は1秒に約60回呼ばれます。`canvas` は Skia（[React Native Skia](https://shopify.github.io/react-native-skia/)）のキャンバスで、大きさは `w` × `h`（**ポイント**）です。`scale` は画面のピクセル比で、自分でピクセルの描画面を持つ演出が使います（MilkDrop 風とパターンの雨）。
- 毎フレーム、最初にキャンバス全体を塗ってください（例：`canvas.drawColor(Skia.Color("#000000"))`）。前のフレームの絵は残りません。

## フレームの中身

```ts
type VisualFrame = {
  time: number;        // 表示を始めてからの秒数
  notes: Note[];       // 前のフレームから鳴り始めた音符
  vu: number[];        // チャンネルごとの音量 0..1（添字 = チャンネル）
  scopes: number[][];  // チャンネルごとの波形 40点 -1..1（無いこともある）
  instrument: number[];// チャンネルごとに最後に鳴った楽器
  rows: string[][];    // 前のフレームから進んだパターンの行
  energy: number;      // 曲全体の音量（なめらかにしたもの）0..1
  channels: number[];  // この曲で鳴るチャンネル（順番どおり）
  order: number;       // 曲の中の位置（オーダー）
  row: number;         // パターンの行
  title: string;
};

type Note = { ch: number; ins: number; pitch: number };
```

- **チャンネル：** `vu`、`scopes`、`instrument` はチャンネル番号で引きます。配列ではなく `f.channels` で回してください。曲によって 4〜64 チャンネルあり、使わないチャンネルは入っていません。
- **音符：** `pitch` は半音の番号です（C-0 が 0、C-4 が 48）。`ins` は楽器（セルに無ければ 0）。音符はその行に来たフレームで一度だけ届くので、何かを始めるきっかけ（光る、粒を出す、形を変える）に使います。
- **行：** 1行は、チャンネルごとに8文字のテキストです。音符・楽器・エフェクトの順で、例えば `"C-301A0F"`（音符 `C-3`、楽器 `01`、エフェクト `A0F`）。空の欄は `.` です。パターンの雨はこれを描いています。
- **energy** は全体の動き（拡大、速さ、明るさ）に、`vu` はチャンネルごとの動きに向いています。
- **色：** `types.ts` の `insColor(ins)` で楽器の色が取れます。「全体」の表示と同じ色なので、どの画面でも同じ楽器は同じ色に見えます。

## いちばん小さなモジュール

```ts
// app/src/visuals/pulse.ts — チャンネルごとに円。大きさは音量、音符ごとに輪が広がる
import { Skia, PaintStyle } from "@shopify/react-native-skia";
import { insColor, type VisualModule } from "./types";

export const pulse: VisualModule = {
  id: "pulse",
  name: { ja: "パルス", en: "Pulse" },
  create({ w, h }) {
    const fill = Skia.Paint();
    const ring = Skia.Paint();
    ring.setStyle(PaintStyle.Stroke);
    ring.setStrokeWidth(2);
    const hit: number[] = [];
    return {
      draw(c, f) {
        c.drawColor(Skia.Color("#000000"));
        f.notes.forEach((n) => (hit[n.ch] = 1));
        const n = Math.max(1, f.channels.length);
        f.channels.forEach((ch, i) => {
          const x = ((i + 0.5) / n) * w;
          const r = 6 + (f.vu[ch] ?? 0) * Math.min(w / n, h) * 0.4;
          const col = Skia.Color(insColor(f.instrument[ch] ?? 0));
          fill.setColor(col);
          c.drawCircle(x, h / 2, r, fill);
          const k = (hit[ch] = (hit[ch] ?? 0) * 0.92);
          if (k > 0.05) {
            ring.setColor(col);
            ring.setAlphaf(k);
            c.drawCircle(x, h / 2, r + (1 - k) * 40, ring);
          }
        });
      },
    };
  },
};
```

そして `index.ts` の一覧に足します。

```ts
import { pulse } from "./pulse";
export const VISUALS: VisualModule[] = [copper, milk, bobs, rain, pulse];
```

## モジュールを作るときのルール

- **描くだけにする。** 通信、ファイル、タイマー、React の state は使いません。必要なものはすべてフレームで届きます。
- **1フレームを軽く。** UI と同じ JavaScript のスレッドで 60fps で動きます。ペイントやシェーダーは `draw` ではなく `create` で作り、フレームごとに新しい配列やオブジェクトを作るのはなるべく避けます。
- **どの大きさでも描けるように。** 同じモジュールが、縦の小さな枠でも、タブレットの全画面でも描きます。決まった大きさではなく `w` と `h` を使ってください。
- **目にやさしく。** 画面全体が白く光る点滅を、1秒に何回もしないでください。
- **曲を使う。** 曲が違えば見え方も違うように、`time` だけでなく `notes`、`vu`、`energy` で動かします。

## モジュールを送るには

モジュールはアプリの一部なので、新しいモジュールは次のアプリの更新で利用者に届きます（TypeScript だけの変更なら OTA 更新で届きます）。提案するときは、[mooyax/modplay-rs](https://github.com/mooyax/modplay-rs) に、ファイルと `index.ts` の1行を足すプルリクエストを、短い画面の録画をつけて送ってください。演出はご自分で作ったものに限り、リポジトリのライセンスで公開されます。

先にブラウザで試すこともできます。[`app/viz/`](../viz/) には、同梱曲を鳴らしながら試作の演出を動かすページがあります（同じ再生エンジンを WebAssembly で動かしています）。

# モバイル（iOS・Android）で使う

[English](README.md) | 日本語

libopenmpt を使っているアプリで、libopenmpt の代わりに Rust 製のエンジン（[featheraudio](https://github.com/mooyax/featheraudio) のものを modplay-rs 経由で）を使うための一式です。

- `ahmod/` — Rust の静的ライブラリ。libopenmpt と**同じ名前の C 関数**（`openmpt_module_create_from_memory2`、`openmpt_module_read_float_stereo` など、よく使うもの）を出しています。そのため、libopenmpt を呼んでいる既存のコードはそのまま動きます。
  - IT と S3M は IT エンジン、XM は XM エンジン（ft2-clone の移植）、MOD は ProTracker エンジンで鳴らします。
  - 対応している関数は `ahmod/include/libopenmpt/libopenmpt.h` にあります。チャンネルのミュート用に `ahmod_set_channel_mute` も足してあります。
- `tracker/` — Expo のネイティブモジュールの例（モジュール名 `AHTracker`）。iOS は AVAudioEngine、Android は AudioTrack で、曲をループ再生します。
  - JS からは `play(path, volume)`・`stop()`・`setVolume(volume)`・`isPlaying()` が使えます。
  - libopenmpt で作ったモジュールを、ビルド設定（`AHTracker.podspec` と `android/src/main/cpp/CMakeLists.txt`）だけ ahmod 用に変えたものです。Swift・Objective-C++・Kotlin・JNI のコードは libopenmpt のときと同じ呼び方をしています。
- `build-mobile.ps1` — iOS 用と Android 用の静的ライブラリを作って `tracker/` に置くスクリプト（Windows の PowerShell）。

## 1. ライブラリを作る

rustup と cargo だけあれば動きます。静的ライブラリを作るだけなので Xcode や Android NDK は要らず、リンクはアプリのビルド（EAS など）の側で行われます。

```powershell
powershell -ExecutionPolicy Bypass -File mobile\build-mobile.ps1
```

IT・S3M・XM だけを鳴らすアプリなら、MOD 用の ProTracker エンジンを外して約 40 KB 小さくできます（MOD ファイルは読めなくなります）。

```powershell
powershell -ExecutionPolicy Bypass -File mobile\build-mobile.ps1 -NoMod
```

できあがるもの:

- `tracker\android\libs\{arm64-v8a,armeabi-v7a,x86_64,x86}\libahmod.a`
- `tracker\ios\AHMod.xcframework`（端末用 arm64 と、Apple Silicon Mac のシミュレータ用 arm64）

このスクリプトは Rust の標準ライブラリもソースから作り直します。バックトレースのコードを外し、パニックのメッセージを短くするので、アプリに入る ahmod は約半分の大きさになります。音、速さ、C の関数は変わりません。壊れた曲への守りも残ります。エンジンがパニックしても ahmod が受け止めて無音にするので、ゲームは動き続けます。安定版の Rust（1.92 以上）で、まだ正式ではないオプションを使っています。ふつうのビルドにするには `-PrebuiltStd` を付けます。

Rust の `cargo build --target ...` が使える環境なら、macOS や Linux でも作れます。`mobile/ahmod` で、ターゲットごとに次を実行して `.a` を置いてください（ただの `cargo build --release --target <ターゲット>` なら、ふつうのビルドになります）。

```sh
rustup component add rust-src
PT2_NO_OPENMPT=1 IPHONEOS_DEPLOYMENT_TARGET=15.1 RUSTC_BOOTSTRAP=1 \
  RUSTFLAGS="-Zfmt-debug=none -Zlocation-detail=none" \
  cargo build --release --target <ターゲット> -Zbuild-std=std,panic_unwind -Zbuild-std-features=panic-unwind
```

C API のテスト（IT・XM の読み込み、ループ、読み出し関数、壊れたデータ、エンジンのパニック）は PC で動きます。`-NoMod` のビルドでは MOD のエンジンが外れるので、両方で流してください:

```sh
cd mobile/ahmod
cargo test
cargo test --no-default-features
```

小さくした標準ライブラリでも試すには、次のようにします（Linux の例。ほかの環境では自分のターゲット名に変えてください）。

```sh
RUSTC_BOOTSTRAP=1 RUSTFLAGS="-Zfmt-debug=none -Zlocation-detail=none" \
  cargo test --release --target x86_64-unknown-linux-gnu \
  -Zbuild-std=std,panic_unwind,test -Zbuild-std-features=panic-unwind
```

## 2. アプリに入れる

1. `tracker/` を、Expo アプリの `modules/` の下にコピーします（例：`modules/tracker`）。Expo の autolinking が `expo-module.config.json` を見つけて組み込みます。
2. libopenmpt 版のモジュールがすでにあるなら、それは `modules/` の外へ退避してください。中に残すと二重に読み込まれます。
3. アプリをいつもどおりビルドして（`npx expo run:ios` / `npx eas build` など）、実機で音を確かめます。

## 3. libopenmpt との違い（トレードオフ）

modplay-rs は libopenmpt よりずっと機能が少なく、そのぶん小さく軽くなっています。たくさんの形式や最高の音質が必要なら、libopenmpt のほうが適しています。

- **形式**：MOD / IT / S3M / XM だけです（libopenmpt は数十種類を読めます）。それ以外を読ませると、create は NULL を返します。
- **音質**：補間は線形だけです。libopenmpt の既定は 8 タップの sinc なので、高音の質感がわずかに違います。
- **ループ**：`set_repeat_count` は受け付けますが、曲は常にループします。

機能を絞ったぶん、小さく軽くなっています。ゲームの BGM に使っている実曲 26 曲（IT 10 曲・XM 16 曲）で、既定設定の libopenmpt と比べた結果です（PC で計測）。

- 再生位置は全曲一致し、音量比は 0.96〜1.02 でした。
- CPU 時間は libopenmpt の 0.19〜0.55 倍でした（libopenmpt の既定の補間はずっと多くの計算をしているので、同じ条件の比較ではありません）。
- アプリに入る大きさは、Android（arm64）で約 0.21 MB、iOS で約 0.27 MB です（推定。`-PrebuiltStd` では 0.45〜0.48 MB）。全形式入りの libopenmpt は約 1.56 MB です。

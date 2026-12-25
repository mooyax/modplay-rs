# Using it on mobile (iOS, Android)

English | [日本語](README.ja.md)

Everything needed to use the Rust engines (from [featheraudio](https://github.com/mooyax/featheraudio), through modplay-rs) instead of libopenmpt in an app that uses libopenmpt.

- `ahmod/` — a Rust static library that exports **C functions with the same names as libopenmpt** (the commonly used ones, such as `openmpt_module_create_from_memory2` and `openmpt_module_read_float_stereo`). Existing code that calls libopenmpt works unchanged.
  - IT and S3M are played by the IT engine, XM by the XM engine (a port of ft2-clone), MOD by the ProTracker engine.
  - The supported functions are listed in `ahmod/include/libopenmpt/libopenmpt.h`. `ahmod_set_channel_mute` is added for muting channels.
- `tracker/` — an example Expo native module (module name `AHTracker`). It loops a module through AVAudioEngine on iOS and AudioTrack on Android.
  - From JavaScript: `play(path, volume)`, `stop()`, `setVolume(volume)`, `isPlaying()`.
  - It is a module originally written for libopenmpt, with only the build settings (`AHTracker.podspec` and `android/src/main/cpp/CMakeLists.txt`) changed to use ahmod. The Swift, Objective-C++, Kotlin and JNI code calls the same functions as with libopenmpt.
- `build-mobile.ps1` — a script (Windows PowerShell) that builds the static libraries for iOS and Android and puts them into `tracker/`.

## 1. Build the libraries

Only rustup and cargo are needed. It only builds static libraries, so Xcode and the Android NDK are not required; linking happens in the app build (EAS or similar).

```powershell
powershell -ExecutionPolicy Bypass -File mobile\build-mobile.ps1
```

For an app that plays only IT, S3M and XM, the ProTracker engine for MOD can be left out to save about 40 KB (MOD files can then not be loaded):

```powershell
powershell -ExecutionPolicy Bypass -File mobile\build-mobile.ps1 -NoMod
```

Output:

- `tracker\android\libs\{arm64-v8a,armeabi-v7a,x86_64,x86}\libahmod.a`
- `tracker\ios\AHMod.xcframework` (arm64 for devices, arm64 for the simulator on Apple Silicon Macs)

The script also builds the Rust standard library from source, without its backtrace code and with shorter panic messages, which makes ahmod in the app about half the size. The sound, the speed and the C functions stay the same, and so does the protection against broken songs: if an engine panics, ahmod catches it and gives silence, and the game keeps running. It uses unstable options of the stable toolchain (Rust 1.92 or newer); `-PrebuiltStd` gives the ordinary build.

On macOS or Linux, the same steps work wherever `cargo build --target ...` is available. Run this in `mobile/ahmod` for each target and place the `.a` files (a plain `cargo build --release --target <target>` is the ordinary build):

```sh
rustup component add rust-src
PT2_NO_OPENMPT=1 IPHONEOS_DEPLOYMENT_TARGET=15.1 RUSTC_BOOTSTRAP=1 \
  RUSTFLAGS="-Zfmt-debug=none -Zlocation-detail=none" \
  cargo build --release --target <target> -Zbuild-std=std,panic_unwind -Zbuild-std-features=panic-unwind
```

The tests of the C API (IT and XM loading, looping, the read functions, bad input, a panic in an engine) run on the PC. Run them both ways, since the `-NoMod` build leaves the MOD engine out:

```sh
cd mobile/ahmod
cargo test
cargo test --no-default-features
```

To test with the smaller standard library too (Linux; use your own target name elsewhere):

```sh
RUSTC_BOOTSTRAP=1 RUSTFLAGS="-Zfmt-debug=none -Zlocation-detail=none" \
  cargo test --release --target x86_64-unknown-linux-gnu \
  -Zbuild-std=std,panic_unwind,test -Zbuild-std-features=panic-unwind
```

## 2. Add it to the app

1. Copy `tracker/` under the Expo app's `modules/` folder (for example `modules/tracker`). Expo autolinking finds `expo-module.config.json` and includes it.
2. If a libopenmpt version of the module is already there, move it out of `modules/`; otherwise both are loaded.
3. Build the app as usual (`npx expo run:ios`, `npx eas build` and so on) and check the sound on a device.

## 3. Differences from libopenmpt (trade-offs)

modplay-rs does much less than libopenmpt. If you need more formats or the best sound quality, libopenmpt is the better choice.

- **Formats**: MOD / IT / S3M / XM only (libopenmpt reads dozens). For anything else, create returns NULL.
- **Sound quality**: linear interpolation only. libopenmpt defaults to an 8-tap sinc, so high frequencies sound slightly different.
- **Looping**: `set_repeat_count` is accepted, but songs always loop.

In return for doing less, it is small and light. Measured on a PC with 26 real songs used as game background music (10 IT, 16 XM), against libopenmpt with its default settings:

- Playback position matched on every song, and the loudness ratio was 0.96–1.02.
- CPU time was 0.19–0.55 times that of libopenmpt (the comparison is not like for like: libopenmpt's default interpolation does much more work).
- The library adds about 0.21 MB to an Android app (arm64) and about 0.27 MB to an iOS app (estimates; 0.45–0.48 MB with `-PrebuiltStd`), against about 1.56 MB for a libopenmpt build that includes all its formats.

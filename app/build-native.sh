#!/bin/sh
# Builds the player's C API (core/) as static libraries for iOS and Android and puts them
# into the Expo module (modules/modplay):
#   modules/modplay/ios/ModplayCore.xcframework        (iOS device arm64 + simulator arm64)
#   modules/modplay/android/libs/<ABI>/libmodplay_core.a
# and copies the header next to the native code.
#
#   app/build-native.sh                       both platforms
#   MP_TARGETS=android app/build-native.sh    (or ios): one platform only
#   MP_PREBUILT_STD=1 app/build-native.sh     the ordinary build: Rust's own prebuilt std
#
# Needs rustup / cargo only (no Xcode, no Android NDK): the app build links the libraries.
#
# The Rust standard library is built from source too (rust-src, added below), with
# panic=immediate-abort: a panic stops the app right away, without the message and the
# backtrace. The code for those is about half of the player's native code in the app; the
# player itself and its output stay the same. Both are unstable options, which
# RUSTC_BOOTSTRAP=1 allows on the stable toolchain (Rust 1.92 or newer). If a new Rust version
# breaks them, or to see a panic's message, use MP_PREBUILT_STD=1.
set -e
here=$(cd "$(dirname "$0")" && pwd)
crate="$here/core"
mod="$here/modules/modplay"
android="aarch64-linux-android:arm64-v8a armv7-linux-androideabi:armeabi-v7a x86_64-linux-android:x86_64 i686-linux-android:x86"
ios="aarch64-apple-ios:ios-arm64 aarch64-apple-ios-sim:ios-arm64-simulator"
case "${MP_TARGETS:-all}" in
  android) ios="" ;;
  ios) android="" ;;
esac
targets=""
for p in $android $ios; do targets="$targets ${p%%:*}"; done
rustup target add $targets
export IPHONEOS_DEPLOYMENT_TARGET=15.1
std=""
if [ "${MP_PREBUILT_STD:-0}" != 1 ]; then
  rustup component add rust-src
  export RUSTC_BOOTSTRAP=1
  export RUSTFLAGS="-Zunstable-options -Cpanic=immediate-abort"
  std="-Zbuild-std=std,panic_abort"
fi
for t in $targets; do
  echo "== cargo $t"
  cargo rustc --release --lib --crate-type staticlib $std --manifest-path "$crate/Cargo.toml" --target "$t"
done
cp "$crate/include/modplay_core.h" "$mod/ios/modplay_core.h"
cp "$crate/include/modplay_core.h" "$mod/android/src/main/cpp/modplay_core.h"
for p in $android; do
  mkdir -p "$mod/android/libs/${p#*:}"
  cp "$crate/target/${p%%:*}/release/libmodplay_core.a" "$mod/android/libs/${p#*:}/libmodplay_core.a"
done
if [ -n "$ios" ]; then
  xcf="$mod/ios/ModplayCore.xcframework"
  rm -rf "$xcf"
  for p in $ios; do
    mkdir -p "$xcf/${p#*:}"
    cp "$crate/target/${p%%:*}/release/libmodplay_core.a" "$xcf/${p#*:}/libmodplay_core.a"
  done
  cat > "$xcf/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AvailableLibraries</key>
	<array>
		<dict>
			<key>BinaryPath</key>
			<string>libmodplay_core.a</string>
			<key>LibraryIdentifier</key>
			<string>ios-arm64</string>
			<key>LibraryPath</key>
			<string>libmodplay_core.a</string>
			<key>SupportedArchitectures</key>
			<array>
				<string>arm64</string>
			</array>
			<key>SupportedPlatform</key>
			<string>ios</string>
		</dict>
		<dict>
			<key>BinaryPath</key>
			<string>libmodplay_core.a</string>
			<key>LibraryIdentifier</key>
			<string>ios-arm64-simulator</string>
			<key>LibraryPath</key>
			<string>libmodplay_core.a</string>
			<key>SupportedArchitectures</key>
			<array>
				<string>arm64</string>
			</array>
			<key>SupportedPlatform</key>
			<string>ios</string>
			<key>SupportedPlatformVariant</key>
			<string>simulator</string>
		</dict>
	</array>
	<key>CFBundlePackageType</key>
	<string>XFWK</string>
	<key>XCFrameworkFormatVersion</key>
	<string>1.0</string>
</dict>
</plist>
PLIST
fi
echo "== done"
find "$mod/android/libs" "$mod/ios" -name '*.a' -exec ls -l {} \; 2>/dev/null || true

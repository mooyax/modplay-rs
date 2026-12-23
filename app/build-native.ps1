# Builds the player's C API (core\) as static libraries for iOS and Android and puts them
# into the Expo module (modules\modplay):
#   modules\modplay\ios\ModplayCore.xcframework          (iOS device arm64 + simulator arm64)
#   modules\modplay\android\libs\<ABI>\libmodplay_core.a
# and copies the header next to the native code. (build-native.sh on macOS / Linux.)
#
#   powershell -ExecutionPolicy Bypass -File D:\develop\modplay-rs\app\build-native.ps1
#
#   -PrebuiltStd   the ordinary build: Rust's own prebuilt std
#
# Needs rustup / cargo only (no Xcode, no Android NDK): the app build links the libraries.
#
# The Rust standard library is built from source too (rust-src, added below), with
# panic=immediate-abort: a panic stops the app right away, without the message and the
# backtrace. The code for those is about half of the player's native code in the app; the
# player itself and its output stay the same. Both are unstable options, which
# RUSTC_BOOTSTRAP=1 allows on the stable toolchain (Rust 1.92 or newer). If a new Rust version
# breaks them, or to see a panic's message, use -PrebuiltStd.
param([switch]$PrebuiltStd)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$crate = Join-Path $here 'core'
$mod = Join-Path $here 'modules\modplay'
$targetDir = Join-Path $crate 'target'

$android = [ordered]@{
  'aarch64-linux-android'   = 'arm64-v8a'
  'armv7-linux-androideabi' = 'armeabi-v7a'
  'x86_64-linux-android'    = 'x86_64'
  'i686-linux-android'      = 'x86'
}
$ios = [ordered]@{
  'aarch64-apple-ios'     = 'ios-arm64'
  'aarch64-apple-ios-sim' = 'ios-arm64-simulator'
}

Write-Host '== rustup targets'
rustup target add @($android.Keys + $ios.Keys)
if ($LASTEXITCODE -ne 0) { throw 'rustup target add failed' }

$env:IPHONEOS_DEPLOYMENT_TARGET = '15.1'
$std = @()
$before = $env:RUSTC_BOOTSTRAP, $env:RUSTFLAGS
if (-not $PrebuiltStd) {
  rustup component add rust-src
  if ($LASTEXITCODE -ne 0) { throw 'rustup component add rust-src failed' }
  $env:RUSTC_BOOTSTRAP = '1'
  $env:RUSTFLAGS = '-Zunstable-options -Cpanic=immediate-abort'
  $std = @('-Zbuild-std=std,panic_abort')
}
try {
  foreach ($t in @($android.Keys + $ios.Keys)) {
    Write-Host "== cargo $t"
    cargo rustc --release --lib --crate-type staticlib @std --manifest-path (Join-Path $crate 'Cargo.toml') --target $t
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed for $t" }
  }
} finally {
  # (only for this build, not for other cargo commands in the same PowerShell window)
  $env:RUSTC_BOOTSTRAP, $env:RUSTFLAGS = $before
}

$h = Join-Path $crate 'include\modplay_core.h'
Copy-Item $h (Join-Path $mod 'ios\modplay_core.h') -Force
Copy-Item $h (Join-Path $mod 'android\src\main\cpp\modplay_core.h') -Force

foreach ($t in $android.Keys) {
  $dst = Join-Path $mod ("android\libs\" + $android[$t])
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Copy-Item (Join-Path $targetDir "$t\release\libmodplay_core.a") (Join-Path $dst 'libmodplay_core.a') -Force
}

# iOS: an XCFramework of two static libraries (written by hand, no xcodebuild needed)
$xcf = Join-Path $mod 'ios\ModplayCore.xcframework'
if (Test-Path $xcf) { Remove-Item -Recurse -Force $xcf }
foreach ($t in $ios.Keys) {
  $dst = Join-Path $xcf $ios[$t]
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Copy-Item (Join-Path $targetDir "$t\release\libmodplay_core.a") (Join-Path $dst 'libmodplay_core.a') -Force
}
$plist = @'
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
'@
# UTF-8 without BOM, LF line endings
[System.IO.File]::WriteAllText((Join-Path $xcf 'Info.plist'), $plist.Replace("`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))

Write-Host ''
Write-Host '== done'
Get-ChildItem -Recurse (Join-Path $mod 'android\libs'), $xcf -Filter *.a | ForEach-Object { '{0,10:N0}  {1}' -f $_.Length, $_.FullName }

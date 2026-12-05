# Builds the visualizer prototype into app\viz\dist: viz.wasm (the player), the page and
# the bundled songs. Needs rustup / cargo (adds the WebAssembly target the first time).
#
#   powershell -ExecutionPolicy Bypass -File D:\develop\modplay-rs\app\viz\build-viz.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here
rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown
$dist = Join-Path $here 'dist'
New-Item -ItemType Directory -Force -Path (Join-Path $dist 'songs') | Out-Null
Copy-Item 'target\wasm32-unknown-unknown\release\modplay_viz.wasm' (Join-Path $dist 'viz.wasm') -Force
Copy-Item 'index.html' $dist -Force
# the songs as base64 in JSON (the artifact host serves only web file types)
Get-ChildItem '..\songs' -Include *.mod,*.xm,*.it,*.s3m -Recurse | Where-Object { $_.Name -ne 'test-end.mod' } | ForEach-Object {
  $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($_.FullName))
  Set-Content -Path (Join-Path $dist "songs\$($_.Name).json") -Value ('{"file":"' + $_.Name + '","base64":"' + $b64 + '"}') -NoNewline -Encoding ascii
}
Get-ChildItem $dist -Recurse | Select-Object FullName, Length

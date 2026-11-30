# Builds the app with EAS (preview profile: internal distribution) after build-native.ps1.
# Uploads this folder as it is (EAS_NO_VCS): with git's rules, the static libraries in
# modules\modplay (git-ignored) would not be uploaded.
#
#   powershell -ExecutionPolicy Bypass -File .\eas-build.ps1            (iOS)
#   powershell -ExecutionPolicy Bypass -File .\eas-build.ps1 android
param([string]$Platform = 'ios')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here
$env:EAS_NO_VCS = '1'
npx.cmd eas-cli build -p $Platform --profile preview

# Builds the app with EAS after build-native.ps1: the preview profile (internal distribution,
# installed from the link) or, with "production" as the second argument, the store build
# (App Store / Google Play; the build number goes up by itself).
# Uploads this folder as it is (EAS_NO_VCS): with git's rules, the static libraries in
# modules\modplay (git-ignored) would not be uploaded.
#
#   powershell -ExecutionPolicy Bypass -File .\eas-build.ps1            (iOS)
#   powershell -ExecutionPolicy Bypass -File .\eas-build.ps1 android
#   powershell -ExecutionPolicy Bypass -File .\eas-build.ps1 ios production
param([string]$Platform = 'ios', [string]$Profile = 'preview')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here
$env:EAS_NO_VCS = '1'
npx.cmd eas-cli build -p $Platform --profile $Profile

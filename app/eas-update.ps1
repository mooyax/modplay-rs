# Sends the app's JavaScript (screens, texts, layout) to the installed preview builds as an
# over-the-air update: they get it the next time the app starts (then restart it once more).
# Changes to the Rust core (core\) or the native module (Swift / Kotlin) need a new build
# (build-native.ps1, then eas-build.ps1): the update is only sent to builds whose native part
# matches (runtimeVersion: fingerprint), so an old build does not get code it cannot run.
#
#   powershell -ExecutionPolicy Bypass -File .\eas-update.ps1 "what changed"
param([string]$Message = 'update')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here
$env:EAS_NO_VCS = '1'
npx.cmd eas-cli update --channel preview --message $Message

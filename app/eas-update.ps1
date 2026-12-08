# Sends the app's JavaScript (screens, texts, layout) to the installed preview builds as an
# over-the-air update: they get it the next time the app starts (then restart it once more).
# Changes to the Rust core (core\) or the native module (Swift / Kotlin) need a new build
# (build-native.ps1, then eas-build.ps1): the update is only sent to builds whose native part
# matches (runtimeVersion: fingerprint), so an old build does not get code it cannot run.
#
#   powershell -ExecutionPolicy Bypass -File .\eas-update.ps1 "what changed"              (preview builds)
#   powershell -ExecutionPolicy Bypass -File .\eas-update.ps1 "what changed" production   (store / TestFlight builds)
#   powershell -ExecutionPolicy Bypass -File .\eas-update.ps1 "what changed" production android   (one platform only:
#     android or ios; e.g. while the other one is in review)
param([string]$Message = 'update', [string]$Channel = 'preview', [ValidateSet('all', 'android', 'ios')][string]$Platform = 'all')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here
$env:EAS_NO_VCS = '1'
# (--environment: which EAS environment variables to use; this app has none, so it only
# matches the channel and stops the question)
npx.cmd eas-cli update --channel $Channel --environment $Channel --platform $Platform --message $Message

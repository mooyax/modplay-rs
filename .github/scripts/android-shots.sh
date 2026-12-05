#!/bin/bash
# Takes the store screenshots on the Android emulator (see ios-shots.sh). Run from the
# repository root, inside the emulator runner.
set -u
adb shell settings put global sysui_demo_allowed 1
adb shell am broadcast -a com.android.systemui.demo -e command enter
adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0941
adb shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false
adb shell am broadcast -a com.android.systemui.demo -e command network -e wifi show -e level 4
adb shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false
adb install -r app/android/app/build/outputs/apk/release/app-release.apk
adb logcat -c
adb shell am start -n com.mooyax.featherplay/.MainActivity
mkdir -p app/shots
taken=""
for i in $(seq 1 300); do
  for name in $(adb logcat -d | grep -o "MODPLAY_SHOT [A-Za-z0-9-]*" | awk '{print $2}'); do
    case " $taken " in *" $name "*) continue ;; esac
    taken="$taken $name"
    [ "$name" = done ] && break 2
    sleep 0.5
    adb exec-out screencap -p > "app/shots/android-$name.png" && echo "took $name"
  done
  sleep 1
done
ls -la app/shots
case " $taken " in *" done "*) ;; *) echo "the run did not finish"; adb logcat -d | grep -E "MODPLAY|FATAL|AndroidRuntime" | tail -40; exit 1 ;; esac

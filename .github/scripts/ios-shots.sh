#!/bin/bash
# Takes the store screenshots on an iPhone simulator: the app (a SHOTS build) shows each one
# and logs "MODPLAY_SHOT <name>"; this takes the picture then. Run in app/ios after the build.
set -u
dev=$(xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']
best=None
for k,v in d.items():
    if 'iOS' not in k: continue
    for x in v:
        if 'Pro Max' in x['name']: best=(k,x['udid'],x['name']) if best is None or k>best[0] else best
print(best[1]); print(best[2], file=sys.stderr)")
xcrun simctl boot "$dev"
xcrun simctl bootstatus "$dev" -b
xcrun simctl status_bar "$dev" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularMode active --cellularBars 4 --wifiBars 3 --dataNetwork wifi || true
app=$(ls -d build/Build/Products/Release-iphonesimulator/*.app | head -1)
xcrun simctl install "$dev" "$app"
sleep 5
xcrun simctl spawn "$dev" log stream --style compact --predicate 'process == "Featherplay"' > sim.log 2>&1 &
sleep 3
for i in 1 2 3; do xcrun simctl launch "$dev" com.mooyax.featherplay && break; sleep 10; done
mkdir -p ../shots
taken=""
for i in $(seq 1 300); do
  for name in $(grep -o "MODPLAY_SHOT [A-Za-z0-9-]*" sim.log | awk '{print $2}'); do
    case " $taken " in *" $name "*) continue ;; esac
    taken="$taken $name"
    [ "$name" = done ] && break 2
    sleep 0.5
    xcrun simctl io "$dev" screenshot "../shots/ios-$name.png" && echo "took $name"
  done
  sleep 1
done
ls -la ../shots
case " $taken " in *" done "*) ;; *) echo "the run did not finish"; tail -40 sim.log; exit 1 ;; esac

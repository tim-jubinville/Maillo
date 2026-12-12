#!/bin/bash
# Builds the iOS app with sample data (demo mode) for the iOS Simulator, opens it on an iPhone and an iPad,
# and takes screenshots in light and dark mode. Runs in CI (.github/workflows/ios.yml) and on any Mac with
# Xcode. Needs no Apple account: nothing is signed. Screenshots go to build/ios-screenshots.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=build/ios-screenshots
DERIVED=build/ios-derived
mkdir -p "$OUT"

# A demo copy of the app settings, unless config.native.js already exists (yours stays untouched).
# The copy is removed at the end, so a later npm run ios doesn't build the demo by surprise.
if [ ! -f config.native.js ]; then
  trap 'rm -f config.native.js' EXIT
  awk '{ print } /^  appName: /{ print "  demo: true,"; print "  nativeMenus: true," }' config.native.example.js > config.native.js
  grep -q "demo: true" config.native.js || { echo "Could not turn on demo mode in config.native.js"; exit 1; }
fi

npm run ios

xcodebuild -version
# With an Xcode older than the app's deployment target (GitHub's runners can lag behind), build for the newest
# iOS that Xcode's Simulator has, so the app still installs there. Release builds keep the project's target.
TARGET=$(grep -m1 -o 'IPHONEOS_DEPLOYMENT_TARGET = 2[0-9.]*' ios/App/App.xcodeproj/project.pbxproj | awk '{ print $3 }')
SDK=$(xcrun --sdk iphonesimulator --show-sdk-version)
EXTRA=()
if [ "$(printf '%s\n%s\n' "$SDK" "$TARGET" | sort -V | head -n 1)" != "$TARGET" ]; then
  echo "Xcode's Simulator has iOS $SDK, older than the app's target ($TARGET): building for $SDK."
  EXTRA=(IPHONEOS_DEPLOYMENT_TARGET="$SDK")
fi
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$DERIVED" \
  CODE_SIGNING_ALLOWED=NO ${EXTRA[@]+"${EXTRA[@]}"} build | tail -n 30

APP=$(find "$DERIVED/Build/Products" -maxdepth 2 -name 'App.app' -path '*iphonesimulator*' | head -n 1)
[ -n "$APP" ] || { echo "The build made no App.app"; exit 1; }
BUNDLE=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")

# The newest available iPhone and iPad simulators.
pick() {
  xcrun simctl list devices available -j | python3 -c "
import json, sys
kind = sys.argv[1]
runtimes = json.load(sys.stdin)['devices']
best = None
for rt, devs in runtimes.items():
    if 'iOS' not in rt:
        continue
    for d in devs:
        if d['name'].startswith(kind):
            best = d['udid']
print(best or '')
" "$1"
}

shoot() {
  local kind=$1 udid
  udid=$(pick "$kind")
  if [ -z "$udid" ]; then echo "No $kind simulator available"; return 1; fi
  xcrun simctl boot "$udid" 2>/dev/null || true
  xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl install "$udid" "$APP"
  for mode in light dark; do
    xcrun simctl ui "$udid" appearance "$mode"
    xcrun simctl terminate "$udid" "$BUNDLE" 2>/dev/null || true
    xcrun simctl launch "$udid" "$BUNDLE" >/dev/null
    sleep 8
    xcrun simctl io "$udid" screenshot "$OUT/$(echo "$kind" | tr '[:upper:]' '[:lower:]')-$mode.png" >/dev/null
  done
  xcrun simctl shutdown "$udid" || true
}

shoot iPhone
shoot iPad
ls -l "$OUT"

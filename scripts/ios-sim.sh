#!/bin/bash
# Builds the iOS app with sample data (demo mode) for the iOS Simulator, opens it on an iPhone and an iPad,
# and takes screenshots in light and dark mode. Runs in CI (.github/workflows/ios.yml) and on any Mac with
# Xcode. Needs no Apple account: nothing is signed. Screenshots go to build/ios-screenshots.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=build/ios-screenshots
DEMO=0
DERIVED=build/ios-derived
mkdir -p "$OUT"

# A demo copy of the app settings, unless config.native.js already exists (yours stays untouched).
# The copy is removed at the end, so a later npm run ios doesn't build the demo by surprise.
if [ ! -f config.native.js ]; then
  trap 'rm -f config.native.js' EXIT
  # Sample data, and the experimental native pieces turned on so they show up in the screenshots.
  awk '{ print } /^  appName: /{ print "  demo: true," }' config.native.example.js \
    | sed -e 's/^  nativeMenus: false/  nativeMenus: true/' -e 's/^  nativeBars: false/  nativeBars: true/' > config.native.js
  DEMO=1
  grep -q "demo: true" config.native.js || { echo "Could not turn on demo mode in config.native.js"; exit 1; }
fi

npm run ios
# The app's scheme: Xcode makes one named after the app's target (renamed from App to Maillo).
SCHEME=$(xcodebuild -list -json -project ios/App/App.xcodeproj | python3 -c "import json, sys; print(json.load(sys.stdin)['project']['targets'][0])")
echo "Scheme: $SCHEME"

xcodebuild -version
# The newest iOS the Simulator can run on this Mac, and its runtime.
read -r RUNTIME_VERSION RUNTIME_ID < <(xcrun simctl list runtimes available -j | python3 -c "
import json, sys
rts = [r for r in json.load(sys.stdin)['runtimes'] if r.get('platform') == 'iOS' and r.get('isAvailable', True)]
rts.sort(key=lambda r: [int(x) for x in r['version'].split('.')])
print(rts[-1]['version'], rts[-1]['identifier']) if rts else print('', '')
")
[ -n "$RUNTIME_ID" ] || { echo "No iOS Simulator runtime available"; exit 1; }
echo "Simulator runtime: iOS $RUNTIME_VERSION"

# With an Xcode or Simulator older than the app's deployment target (GitHub's runners can lag behind), build for
# the newest iOS both have, so the app still installs. Release builds keep the project's target.
TARGET=$(grep -m1 -o 'IPHONEOS_DEPLOYMENT_TARGET = 2[0-9.]*' ios/App/App.xcodeproj/project.pbxproj | awk '{ print $3 }')
SDK=$(xcrun --sdk iphonesimulator --show-sdk-version)
LOWEST=$(printf '%s\n%s\n%s\n' "$TARGET" "$SDK" "$RUNTIME_VERSION" | sort -V | head -n 1)
EXTRA=()
if [ "$LOWEST" != "$TARGET" ]; then
  echo "The Simulator here has iOS $LOWEST at most, older than the app's target ($TARGET): building for $LOWEST."
  EXTRA=(IPHONEOS_DEPLOYMENT_TARGET="$LOWEST")
fi
# xcodebuild with only the end of its output, and the compiler's errors when it fails (they come long before the end).
xcode() {
  local log=build/xcodebuild.log
  if xcodebuild "$@" > "$log" 2>&1; then tail -n 5 "$log"; return; fi
  tail -n 30 "$log"
  echo "Errors:"
  grep -E '(error|fatal error):' "$log" | sort -u || true
  return 1
}
build() {
  xcode -project ios/App/App.xcodeproj -scheme "$SCHEME" -configuration Debug \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$DERIVED" \
    CODE_SIGNING_ALLOWED=NO ${EXTRA[@]+"${EXTRA[@]}"} build
}
build

APP=$(find "$DERIVED/Build/Products" -maxdepth 2 -name '*.app' -path '*iphonesimulator*' | head -n 1)
[ -n "$APP" ] || { echo "The build made no app"; exit 1; }
BUNDLE=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")

# An iPhone and an iPad of that runtime (the last listed is usually the newest model).
pick() {
  xcrun simctl list devices available -j | python3 -c "
import json, sys
devs = json.load(sys.stdin)['devices'].get(sys.argv[2], [])
match = [d['udid'] for d in devs if d['name'].startswith(sys.argv[1])]
print(match[-1] if match else '')
" "$1" "$RUNTIME_ID"
}

shoot() {
  local kind=$1 screen=$2 udid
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
    xcrun simctl io "$udid" screenshot "$OUT/$(echo "$kind" | tr '[:upper:]' '[:lower:]')-$screen-$mode.png" >/dev/null
  done
  xcrun simctl shutdown "$udid" || true
}

shoot iPhone inbox
shoot iPad inbox

# With sample data, open a conversation too: the app starts on the address in its config file.
if [ "$DEMO" = 1 ]; then
  echo "location.hash = '#/inbox/t/t1';" >> ios/App/App/public/config.native.js
  build
  shoot iPhone reading
  shoot iPad reading
fi
# The Mac app (Mac Catalyst): built with the same web files, opened, and a screenshot of its window.
MAC_SDK=$(xcrun --sdk macosx --show-sdk-version)
echo "macOS SDK: $MAC_SDK"
MAC_EXTRA=()
# Mac Catalyst follows the iOS deployment target: no newer than the iOS SDK that comes with this Xcode.
if [ "$(printf '%s\n%s\n' "$TARGET" "$SDK" | sort -V | head -n 1)" != "$TARGET" ]; then MAC_EXTRA=(IPHONEOS_DEPLOYMENT_TARGET="$SDK"); fi
# Signed to run on this Mac only, without the push entitlement (it needs a real profile).
xcode -project ios/App/App.xcodeproj -scheme "$SCHEME" -configuration Debug \
  -destination 'generic/platform=macOS,variant=Mac Catalyst' -derivedDataPath "$DERIVED" \
  CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= \
  CODE_SIGN_ENTITLEMENTS= ${MAC_EXTRA[@]+"${MAC_EXTRA[@]}"} build
MAC_APP=$(find "$DERIVED/Build/Products" -maxdepth 2 -name '*.app' -path '*maccatalyst*' | head -n 1)
[ -n "$MAC_APP" ] || { echo "The Mac build made no app"; exit 1; }
for mode in light dark; do
  if [ "$mode" = dark ]; then defaults write -g AppleInterfaceStyle Dark; else defaults delete -g AppleInterfaceStyle 2>/dev/null || true; fi
  open -n "$MAC_APP"
  sleep 10
  screencapture -x "$OUT/mac-$mode.png" || echo "No screenshot (screen recording not allowed here)"
  osascript -e 'tell application id "'"$BUNDLE"'" to quit' 2>/dev/null || pkill -f "$MAC_APP/Contents/MacOS" || true
  sleep 2
done

ls -l "$OUT"

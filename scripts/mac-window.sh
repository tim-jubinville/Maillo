#!/bin/bash
# Builds the Mac app (Mac Catalyst) with sample data, opens it, and takes a screenshot of the screen, to see the real
# window (title bar, window buttons) on the macOS of the runner. Runs in CI (.github/workflows/mac-window.yml).
# The screenshot is also printed in the job's log as a small JPEG in base64 (between MAILLO-SHOT lines), so it can
# be seen where the run's artifacts can't be downloaded. Nothing is signed.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=build/mac-window
DERIVED=build/mac-derived
mkdir -p "$OUT"

if [ ! -f config.native.js ]; then
  trap 'rm -f config.native.js' EXIT
  awk '{ print } /^  appName: /{ print "  demo: true," }' config.native.example.js > config.native.js
fi
npm run ios
# The app's scheme: Xcode makes one named after the app's target (renamed from App to Maillo).
SCHEME=$(xcodebuild -list -json -project ios/App/App.xcodeproj | python3 -c "import json, sys; print(json.load(sys.stdin)['project']['targets'][0])")
echo "Scheme: $SCHEME"

xcodebuild -version
sw_vers
TARGET=$(grep -m1 -o 'IPHONEOS_DEPLOYMENT_TARGET = 2[0-9.]*' ios/App/App.xcodeproj/project.pbxproj | awk '{ print $3 }')
SDK=$(xcrun --sdk iphoneos --show-sdk-version)
EXTRA=()
# Mac Catalyst follows the iOS deployment target: no newer than the iOS SDK that comes with this Xcode.
if [ "$(printf '%s\n%s\n' "$TARGET" "$SDK" | sort -V | head -n 1)" != "$TARGET" ]; then EXTRA=(IPHONEOS_DEPLOYMENT_TARGET="$SDK"); fi
xcodebuild -project ios/App/App.xcodeproj -scheme "$SCHEME" -configuration Debug \
  -destination 'generic/platform=macOS,variant=Mac Catalyst' -derivedDataPath "$DERIVED" \
  CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= \
  CODE_SIGN_ENTITLEMENTS= ${EXTRA[@]+"${EXTRA[@]}"} build | tail -n 20
APP=$(find "$DERIVED/Build/Products" -maxdepth 2 -name '*.app' -path '*maccatalyst*' | head -n 1)
[ -n "$APP" ] || { echo "The Mac build made no app"; exit 1; }
echo "Built: $APP"
/usr/libexec/PlistBuddy -c 'Print :CFBundleName' "$APP/Contents/Info.plist" || true

for mode in light dark; do
  if [ "$mode" = dark ]; then defaults write -g AppleInterfaceStyle Dark; else defaults delete -g AppleInterfaceStyle 2>/dev/null || true; fi
  # Started directly (not with open), so its log (NSLog) lands in a file.
  BIN=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")
  "$APP/Contents/MacOS/$BIN" > "$OUT/app-$mode.log" 2>&1 &
  sleep 3
  osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is $!) to true" 2>/dev/null || true
  sleep 9
  screencapture -x "$OUT/mac-$mode.png" || { echo "No screenshot"; continue; }
  tail -n 20 "$OUT/app-$mode.log" || true
  sips -g pixelWidth -g pixelHeight "$OUT/mac-$mode.png" | tail -n 2
  # The whole screen, small; and its top part at full size, where the title bar is.
  sips -Z 1400 -s format jpeg -s formatOptions 55 "$OUT/mac-$mode.png" --out "$OUT/mac-$mode-small.jpg" >/dev/null
  H=$(sips -g pixelHeight "$OUT/mac-$mode.png" | awk '/pixelHeight/ { print $2 }')
  W=$(sips -g pixelWidth "$OUT/mac-$mode.png" | awk '/pixelWidth/ { print $2 }')
  echo "MAILLO-SHOT-BEGIN mac-$mode-small.jpg"
  base64 -i "$OUT/mac-$mode-small.jpg" | fold -w 120
  echo "MAILLO-SHOT-END"
  pkill -f "$APP/Contents/MacOS" || true
  sleep 2
done
ls -l "$OUT"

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

BIN=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")
BUNDLE=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist")
# Clicks at points on the screen (x,y …), to see which ones reach the page.
cat > "$OUT/clicks.swift" <<'SWIFT'
import CoreGraphics
import Foundation
let n = CommandLine.arguments.dropFirst().compactMap { Double($0) }
for i in stride(from: 0, to: n.count - 1, by: 2) {
  let p = CGPoint(x: n[i], y: n[i + 1])
  CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
  usleep(40000)
  CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
  usleep(250000)
}
SWIFT
swiftc -O "$OUT/clicks.swift" -o "$OUT/clicks" 2>&1 | tail -n 3 || true

shoot() { # name, optional script to run in the page (Debug builds only), optional click points
  local name=$1 js=${2:-} clicks=${3:-}
  # Started directly (not with open), so its log lands in a file.
  MAILLO_PROBE_JS="$js" "$APP/Contents/MacOS/$BIN" > "$OUT/app-$name.log" 2>&1 &
  sleep 10
  osascript -e "tell application id \"$BUNDLE\" to activate" 2>/dev/null || true
  sleep 2
  if [ -n "$clicks" ] && [ -x "$OUT/clicks" ]; then "$OUT/clicks" $clicks; sleep 6; fi
  screencapture -x "$OUT/$name.png" || { echo "No screenshot"; return; }
  tail -n 10 "$OUT/app-$name.log" || true
  # The whole screen, small; and the window's top left corner (window buttons, search) at 3x.
  sips -Z 1400 -s format jpeg -s formatOptions 55 "$OUT/$name.png" --out "$OUT/$name-small.jpg" >/dev/null
  sips -c 170 440 --cropOffset 20 0 "$OUT/$name.png" --out "$OUT/$name-corner.png" >/dev/null
  sips -z 510 1320 -s format jpeg -s formatOptions 70 "$OUT/$name-corner.png" --out "$OUT/$name-corner.jpg" >/dev/null
  for f in "$name-small.jpg" "$name-corner.jpg"; do
    echo "MAILLO-SHOT-BEGIN $f"
    base64 -i "$OUT/$f" | fold -w 120
    echo "MAILLO-SHOT-END"
  done
  pkill -f "$APP/Contents/MacOS" || true
  sleep 2
}
defaults delete -g AppleInterfaceStyle 2>/dev/null || true
shoot mac-light
# The search field focused (then the window made active), to see its text cursor.
shoot mac-search "document.getElementById('mm-search').focus()"
# A conversation open beside the list.
shoot mac-reading "document.querySelector('.row-main')?.click()"
# Clicks on the top edge of the panel's buttons (page y = screen y - 31): a red dot marks each click that reaches the page.
shoot mac-clicks "addEventListener('click',e=>{const d=document.createElement('div');d.style.cssText='position:fixed;z-index:99999;width:6px;height:6px;margin:-3px;border-radius:3px;background:red;pointer-events:none;left:'+e.clientX+'px;top:'+e.clientY+'px';document.body.appendChild(d)},true);const m=document.createElement('div');m.style.cssText='position:fixed;left:300px;top:300px;z-index:99999;font:16px monospace;background:#fff;padding:4px;padding-top:calc(4px + env(safe-area-inset-top))';document.body.appendChild(m);m.textContent='safe-top '+(parseFloat(getComputedStyle(m).paddingTop)-4)" "700 43 720 47 740 51 760 55 780 59 800 63 820 67 840 71 860 75 880 79 900 83 920 87"
defaults write -g AppleInterfaceStyle Dark
shoot mac-dark
ls -l "$OUT"

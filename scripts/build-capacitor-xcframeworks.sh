#!/bin/bash
# Builds Capacitor's iOS frameworks (Capacitor and Cordova) from source as xcframeworks with three slices: iPhone
# and iPad, the iOS Simulator, and Mac Catalyst. Capacitor's own prebuilt ones (capacitor-swift-pm) have no Mac
# Catalyst slice, which the Mac app needs. Same steps as capacitor-swift-pm's build-cap, plus the Mac.
# Runs in .github/workflows/capacitor-frameworks.yml, which publishes the zips as a release that
# ios/capacitor-swift-pm/Package.swift downloads. Usage: scripts/build-capacitor-xcframeworks.sh VERSION OUT_DIR
set -euo pipefail

VERSION=$1
OUT=$(mkdir -p "$2" && cd "$2" && pwd)
WORK=$(mktemp -d)

git clone --depth 1 --branch "$VERSION" https://github.com/ionic-team/capacitor "$WORK/capacitor"
cd "$WORK/capacitor/ios/Capacitor"

archive() {
  local scheme=$1 destination=$2 name=$3
  xcodebuild archive \
    -scheme "$scheme" \
    -workspace Capacitor.xcworkspace \
    -destination "$destination" \
    -configuration Release \
    -archivePath "./Build/$scheme-$name" \
    SKIP_INSTALL=NO \
    BUILD_LIBRARY_FOR_DISTRIBUTION=YES \
    SUPPORTS_MACCATALYST=YES \
    SWIFT_SERIALIZE_DEBUGGING_OPTIONS=NO \
    DEBUG_INFORMATION_FORMAT=dwarf-with-dsym \
    CODE_SIGNING_ALLOWED=NO | tail -n 20
}

for scheme in Capacitor Cordova; do
  archive "$scheme" "generic/platform=iOS" iOS
  archive "$scheme" "generic/platform=iOS Simulator" iOS-Simulator
  archive "$scheme" "generic/platform=macOS,variant=Mac Catalyst" MacCatalyst
done

# Capacitor's framework embeds a copy of Cordova's: the app links Cordova's own xcframework instead.
for name in iOS iOS-Simulator MacCatalyst; do
  fw="./Build/Capacitor-$name.xcarchive/Products/Library/Frameworks/Capacitor.framework"
  rm -rf "$fw/Frameworks" "$fw/Versions/A/Frameworks" "$fw/Versions/Current/Frameworks"
done

for scheme in Capacitor Cordova; do
  args=()
  for name in iOS iOS-Simulator MacCatalyst; do
    args+=(-framework "./Build/$scheme-$name.xcarchive/Products/Library/Frameworks/$scheme.framework")
    dsym="$PWD/Build/$scheme-$name.xcarchive/dSYMs/$scheme.framework.dSYM"
    [ -d "$dsym" ] && args+=(-debug-symbols "$dsym")
  done
  xcodebuild -create-xcframework "${args[@]}" -output "$OUT/$scheme.xcframework"
  (cd "$OUT" && zip -qry "$scheme.xcframework.zip" "$scheme.xcframework" && rm -rf "$scheme.xcframework")
  echo "$scheme.xcframework.zip $(shasum -a 256 "$OUT/$scheme.xcframework.zip" | cut -d' ' -f1)" | tee -a "$OUT/checksums.txt"
done

// swift-tools-version:5.3

import PackageDescription

// Capacitor's iOS frameworks with a Mac Catalyst slice, for the Mac app. A stand-in for Capacitor's own
// capacitor-swift-pm package (same name and products), whose prebuilt frameworks have no Mac slice.
// Built from Capacitor's source by .github/workflows/capacitor-frameworks.yml, which publishes them as a release.
// After updating @capacitor/ios: run that workflow, then put the new version and its checksums here.
// scripts/capacitor-mac.mjs points ios/App/CapApp-SPM at this package after each `cap sync`.
let version = "8.6.2"
let base = "https://github.com/tim-jubinville/Maillo/releases/download/capacitor-frameworks-\(version)"

let package = Package(
    name: "capacitor-swift-pm",
    products: [
        .library(name: "Capacitor", targets: ["Capacitor"]),
        .library(name: "Cordova", targets: ["Cordova"])
    ],
    dependencies: [],
    targets: [
        .binaryTarget(
            name: "Capacitor",
            url: "\(base)/Capacitor.xcframework.zip",
            checksum: "ae7cdc6d5cae02cd0e6f3f7af53e8f50f37cc678841410d6157741f41ca3c333"
        ),
        .binaryTarget(
            name: "Cordova",
            url: "\(base)/Cordova.xcframework.zip",
            checksum: "9b8b4bdfd9da9b13561aa4de2f1bb8e53cc2d40954205fca7f758020588e4e07"
        )
    ]
)

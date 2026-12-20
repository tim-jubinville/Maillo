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
            checksum: "8d66cad62d96145e4be49bc8eaefe03f8c2dbddce3686bc0c9b94bdb1275ad96"
        ),
        .binaryTarget(
            name: "Cordova",
            url: "\(base)/Cordova.xcframework.zip",
            checksum: "e4792259895bbb167125a22974f29635fbe78911f94784da9e8a1a65f04478c4"
        )
    ]
)

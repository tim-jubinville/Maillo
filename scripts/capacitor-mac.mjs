// After `cap sync ios`: points the app's Swift packages (ios/App/CapApp-SPM/Package.swift, which cap sync rewrites)
// at ios/capacitor-swift-pm, Capacitor's frameworks with a Mac Catalyst slice, instead of Capacitor's own
// prebuilt ones, which have no Mac slice. Stops if the versions differ: see ios/capacitor-swift-pm/Package.swift.
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'ios/App/CapApp-SPM/Package.swift';
const ours = readFileSync('ios/capacitor-swift-pm/Package.swift', 'utf8').match(/let version = "([^"]+)"/)?.[1];
let s = readFileSync(file, 'utf8');
const remote = /\.package\(url: "https:\/\/github\.com\/ionic-team\/capacitor-swift-pm\.git", exact: "([^"]+)"\)/;
const m = s.match(remote);
if (m) {
  if (m[1] !== ours) {
    console.error(`Capacitor is ${m[1]} but ios/capacitor-swift-pm has ${ours}: run the "Capacitor frameworks" workflow and update that Package.swift.`);
    process.exit(1);
  }
  s = s.replace(remote, '.package(path: "../../capacitor-swift-pm")');
  writeFileSync(file, s);
  console.log(`${file}: Capacitor ${ours} with the Mac slice (ios/capacitor-swift-pm)`);
} else if (!s.includes('path: "../../capacitor-swift-pm"')) {
  console.error(`${file}: no capacitor-swift-pm dependency found to replace`);
  process.exit(1);
}

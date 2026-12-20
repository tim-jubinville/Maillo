# Maillo on iPhone (experimental)

The iOS app is the same Maillo, wrapped with [Capacitor](https://capacitorjs.com) so it runs as a real app on your iPhone or iPad. It's built for one person to install on their own devices through TestFlight. It isn't on the App Store.

How it differs from the web version:

- **No server.** The app files ship inside the app and talk to Google directly. Settings come from `config.native.js` instead of `maillo-config.php`.
- **Stays signed in by itself.** Sign-in opens in the iOS sign-in sheet with an iOS OAuth client (PKCE, no client secret). The refresh token stays in the iOS Keychain, on this device only, and never reaches the web view.
- **Haptics.** Archiving, sending, moving a conversation in or out of a pile, pulling to refresh and swiping a row past its action point tap back through the Taptic Engine. They follow **Settings → Sounds & Haptics → System Haptics** on the iPhone.
- **AI through your web install.** The AI key (Claude or Gemini) stays on your server: the app asks your web install's `ai.php` (section 7). Without it, the app hides the AI buttons, Catch me up included.
- **Native menus (experimental).** With `nativeMenus: true` in `config.native.js`, pressing and holding a conversation opens the iPhone's or iPad's own context menu, with the row lifted: Select, Archive, Read or unread, Star, the piles, Move to (folders, labels, Inbox categories, Spam), Label as and Delete. Without it, pressing and holding selects the conversation, as on the web.
- **Fixed top bar.** With `nativeBars: true`, on an iPhone the bar under the header goes full width and stays put: Inbox, select and pages on the list, Back and newer/older in a conversation. The header no longer slides away while scrolling, and the toolbar below is one Liquid Glass bar.
- **Native toolbar (experimental).** With `nativeBars: true` in `config.native.js`, the buttons under an open conversation on an iPhone, and the actions for selected conversations, become a real iOS toolbar, in Liquid Glass: the four most used actions, then "…" with the others, Move to and Label as as submenus. It steps aside while typing, in compose and over the side apps. iPads keep the ribbon.
- **Drag and drop on iPad.** Press and hold a conversation, then drag it onto a category tab, a pile or the open conversation. To reach the folders and labels, hold the drag at the left edge of the screen: the mailbox drawer springs open, and closes again after the drop.
- **Attachments page.** Works as on the web (it only needs Gmail). On a phone, files show two per row with their actions always visible.
- **Not in the app:** the updater (TestFlight handles updates). Install app and Updates are hidden in Settings.

## What you need

- A Mac with Xcode 26 or later (the app icon is an Icon Composer file, `ios/App/App/AppIcon.icon`).
- An [Apple Developer Program](https://developer.apple.com/programs/) membership, needed for TestFlight.
- Node, and this repo.

## 1. Google Cloud: an iOS OAuth client

In the Google Cloud project you already use for Maillo:

1. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **iOS**.
2. Bundle ID: `app.maillo.ios` (or your own, see below).
3. Copy the client ID.

The scopes are the same as on the web. With a Google Workspace account and the consent screen's user type set to **Internal**, there's no verification, and sign-in doesn't expire after 7 days.

## 2. Settings

```sh
cp config.native.example.js config.native.js
```

Fill in `config.native.js` (gitignored): the iOS client ID, your account in `allowedAccounts`, and the features you use (`calendar`, `tasks`, `notes`, `stickies`, `snippets`, `contactPhotos`, `syncSettings`), the same as in your web install's `maillo-config.php`. Stickies, snippets, notes and synced settings live in Drive, so they're shared with the web. After turning on a feature that adds a Google permission, sign out and in again in the app.

## 3. Signing

```sh
cp ios/local.example.xcconfig ios/local.xcconfig
```

Put your team ID in `ios/local.xcconfig` (gitignored). You'll find it under **Membership details** on the Apple Developer site. This keeps your team ID out of the Xcode project. Don't pick the team in Xcode's Signing tab: that writes it into the project file.

To use another bundle ID, change `appId` in `capacitor.config.json` and `PRODUCT_BUNDLE_IDENTIFIER` in the Xcode project, and use that ID for the OAuth client.

## 4. Build and run

```sh
npm ci
npm run ios        # builds the app files into dist-native and copies them into ios/
npm run ios:open   # opens Xcode
```

To run it on your iPhone over a cable, pick your iPhone as the destination in Xcode and press Run. Run `npm run ios` again after every code change.

### Try it in the Simulator with sample data

`scripts/ios-sim.sh` builds the app with sample data (demo mode), opens it in the iOS Simulator on an iPhone and an iPad, and saves light and dark screenshots to `build/ios-screenshots`. It needs Xcode but no Apple account, since nothing is signed. If you already have a `config.native.js`, it uses yours; add `demo: true` to it for sample data. The **iOS app** check on GitHub runs the same script on every pull request and attaches the screenshots to the run.

## 5. TestFlight

1. In [App Store Connect](https://appstoreconnect.apple.com), **Apps → + → New App**: iOS, any name, bundle ID `app.maillo.ios`.
2. In Xcode, choose **Any iOS Device** as the destination, then **Product → Archive**, then **Distribute App → TestFlight Internal Only**.
3. In App Store Connect → TestFlight, add yourself as an internal tester. Install the **TestFlight** app on your iPhone and accept the invite.

Each upload needs a higher build number: raise **Build** (`CURRENT_PROJECT_VERSION`) in Xcode's General tab. Internal builds skip App Review and expire after 90 days.

## 6. Notifications (optional)

The app has no server of its own, so notifications go through your web install's `push.php`: Gmail tells it about new mail, as for web push, and it sends to your iPhone through Apple (APNs). Set up web push first (INSTALL.md, "Optional: new mail within seconds"), and stay signed in on the web (**Settings → Accounts → Stay signed in** in a browser): `push.php` reads new mail with that sign-in, because the app's own sign-in never leaves the iPhone.

Server side:

1. On the [Apple Developer site](https://developer.apple.com/account/resources), **Identifiers → app.maillo.ios**: tick **Push Notifications** and save.
2. **Keys → +**: name it, tick **Apple Push Notifications service (APNs)**, continue and download the `AuthKey_….p8` file (Apple lets you download it once). Note its **Key ID**.
3. Upload the file to your install as `.maillo-push/apns.p8` (the folder appears once web push has been turned on).
4. In `maillo-config.php`, add:

   ```php
   'apns' => ['keyId' => 'YOUR-KEY-ID', 'teamId' => 'YOUR-TEAM-ID', 'bundleId' => 'app.maillo.ios'],
   'nativeClientIds' => ['YOUR-IOS-CLIENT-ID.apps.googleusercontent.com'],
   ```

   The team ID is the one in `ios/local.xcconfig`; the client ID is the `googleClientId` from `config.native.js`.
5. **Settings → About → Copy diagnostics** on the web should then show `iOS push (APNs) set: yes, key uploaded: yes, curl HTTP/2: yes`. APNs only works over HTTP/2, so the host's PHP curl must support it.

App side:

1. With Cloudflare Access (or another login wall) in front of your install, add a bypass for the path `/push.php`, as for Pub/Sub: the app calls it directly.
2. In `config.native.js`, set `pushServer` to your web install's address, e.g. `'https://mail.example.com/'`.
3. `npm run ios` and build. The app already has the Push Notifications capability (`App/App.entitlements`, set in `ios/debug.xcconfig` and `ios/release.xcconfig`); Xcode's automatic signing adds push to the provisioning profile once the identifier has it.
4. In the app, **Settings → Notifications → When Maillo is closed → Turn on**, allow notifications, then **Send a test**. Builds run from Xcode use Apple's sandbox; TestFlight builds use production. Both work with the same key.

Notifications follow the rules in **Settings → Notifications**, and tapping one opens its conversation. **Unread count on the app icon** can count all, important or primary unread Inbox conversations; push.php keeps it current while the app is closed, including when you read mail elsewhere. Previews follow the preview setting; unlike web push, Apple can read what it carries.

## 7. AI and Catch me up (optional)

The app has no PHP of its own, so AI (Catch me up, summaries, proofreading and drafts) goes through your web install's `ai.php`, which keeps the AI key. The key is managed from the web version's **Settings → AI**, not from the app.

1. On the web install, AI must already work: `features.ai` on in `maillo-config.php` and a Claude or Gemini key set.
2. In `maillo-config.php`, list the app's OAuth client: `'nativeClientIds' => ['YOUR-IOS-CLIENT-ID.apps.googleusercontent.com'],` (already there if notifications are set up). `ai.php` then answers the app (origin `capacitor://localhost`) and accepts its sign-in.
3. With Cloudflare Access (or another login wall) in front of your install, add a bypass for the path `/ai.php`, as for `/push.php`. `ai.php` still checks the Google sign-in and the allowed accounts on every request.
4. In `config.native.js`, turn on `ai: true` in `features`. `aiServer` is the web install's address; leave it empty to use `pushServer`.
5. `npm run ios` and build. The build adds that address to the app's content security policy.

Catch me up's "since your last visit" and the AI's reading of each conversation are shared with your other devices through Drive's app folder when `syncSettings` or `stickies` is on (in both `maillo-config.php` and `config.native.js`), so reading something on the web isn't counted again on the iPhone, and the same conversation is never sent to Gemini twice.

## 8. On a Mac

The same app is also a Mac app (Mac Catalyst), with the same bundle ID and the same settings:

- **From Xcode:** pick **My Mac** as the run destination and press Run. Signing uses your team from `local.xcconfig`;
  the first time, Xcode may ask to register the Mac and to add Push Notifications for macOS to the App ID.
- **TestFlight / App Store:** archive with **Any Mac** as the destination and upload it like the iOS build.

On a Mac the app looks like the desktop web app (Workspace layout, ⌘K command palette, Maillo's icons and compose window),
with no title bar (the window moves by its top edge), the Mac's menu bar (File, Edit, View, Mailbox, Message, and
**Settings…** with ⌘,), several windows (**File > New Window** ⌥⌘N, **Message > Open in New Window** ⌥⌘O), the unread
count on the Dock icon, notifications, and Download opening the Save dialog. Files dragged from the Finder onto a message
being written are attached. Sign-in uses the same iOS OAuth client.

To have email links open Maillo, choose it in **Mail > Settings > General > Default email reader**.

Capacitor's own prebuilt frameworks have no Mac version, so the app uses ones built from Capacitor's source with one
(`ios/capacitor-swift-pm`, from the **Capacitor frameworks** workflow's release). `npm run ios` switches to them after
`cap sync` (`scripts/capacitor-mac.mjs`). After updating `@capacitor/ios`, run that workflow and put the new version and
checksums from its release in `ios/capacitor-swift-pm/Package.swift`; `npm run ios` stops until then.

## Troubleshooting

- **"Your Maillo server isn't set up to send to the iPhone app yet"**: diagnostics on the web must say `iOS push (APNs) set: yes, key uploaded: yes` (section 6).
- **"The server could not be reached"** when turning on notifications: `pushServer` is wrong, or a login wall in front of the install doesn't let `/push.php` through.
- **Turn on stays greyed out, or "iOS didn't send this iPhone's notification token back"**: iOS hands the token to `AppDelegate.swift`, which must pass it on to Capacitor (`didRegisterForRemoteNotificationsWithDeviceToken`); older builds didn’t. Pull, `npm run ios` and build again in Xcode. iOS also needs a network connection to get a token.
- **"iOS couldn't register this iPhone"**: the identifier on the Apple Developer site needs **Push Notifications** ticked; then build again so Xcode refreshes the provisioning profile.
- **The test arrives but new mail doesn't**: check web push on the web first (INSTALL.md); the app rides on it.
- **"Sign-in did not complete"**: check that the OAuth client is the iOS type and that its bundle ID matches the app's exactly.
- **Error 400 `redirect_uri_mismatch` or `invalid_request` from Google**: the client ID in `config.native.js` isn't an iOS client.
- **Blank screen**: run `npm run ios` before building in Xcode. The app files are copied into `ios/App/App/public`, which isn't committed.

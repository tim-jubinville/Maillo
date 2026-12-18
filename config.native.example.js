// Settings for the iOS app (npm run ios). Copy this file to config.native.js (gitignored) and fill it in.
// The app has no PHP server behind it, so this replaces config.php. It's bundled inside the app.
window.MAILLO_CONFIG = {
  appName: 'Maillo',
  // An OAuth client of type "iOS" in Google Cloud, with the same bundle ID as capacitor.config.json (see docs/IOS.md).
  googleClientId: 'YOUR-IOS-CLIENT-ID.apps.googleusercontent.com',
  // Who may sign in. Leave both empty to allow any account.
  allowedAccounts: ['you@example.com'],
  allowedDomains: [],
  language: 'auto',
  theme: 'sky',
  // The same optional features as maillo-config.php on the web; turn on the ones your web install uses.
  // The app always stays signed in, so staySignedIn is off in the app. ai works through aiServer (below).
  // Home's "since your last visit" is shared with your other devices when syncSettings or stickies is on.
  features: { calendar: false, tasks: false, notes: false, stickies: false, snippets: false, contactPhotos: false, syncSettings: false, ai: false },
  // Optional. Notifications while the app is closed go through your web install's push.php: its address,
  // e.g. 'https://mail.example.com/'. That install needs push and APNs set up (docs/IOS.md, section 6).
  pushServer: '',
  // Optional. AI (Home's catch-up, summaries, proofreading, drafts) goes through your web install's ai.php,
  // which keeps the AI key (Claude or Gemini). Leave empty to use pushServer. That install needs features.ai on and this
  // app's iOS client ID in nativeClientIds (docs/IOS.md, section 7).
  aiServer: '',
  // Experimental. Pressing and holding a conversation opens the iPhone's own menu (archive, read, star, piles,
  // Move to, Label as, delete) with the row lifted, instead of selecting it. "Select" is the menu's first item.
  nativeMenus: false,
  // Experimental. On iPhone, the buttons under an open conversation and the actions for selected conversations
  // become one real iOS toolbar (Liquid Glass): the most used actions (five in a conversation, star included), with the rest, Move to and Label as in "…".
  // The bar at the top (Inbox, or Back and newer/older) goes full width and stays put.
  nativeBars: false,
  // Experimental. On iPhone, the conversation list gets a large title (Inbox) like the Mail app, with a search field
  // under it; scrolling shrinks the title into the bar at the top. Selecting is a long press, refreshing a pull down.
  nativeHeader: false
};

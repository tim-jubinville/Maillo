<?php
/*
 * Maillo settings: the only file you need to fill in.
 *
 * 1. Fill in at least googleClientId and allowedAccounts (or allowedDomains) below.
 * 2. Upload Maillo's files, this one included, to your web server.
 * 3. Open Maillo in your browser. If something is still missing, it shows a checklist.
 *
 * Text goes between the quotes: 'like this'. Lists go between square brackets, one item
 * per quote pair, separated by commas: ['you@example.com', 'someone@example.com'].
 * true / false switch an option on or off. Every line ends with a comma.
 *
 * This file stays on your server. Browsers never see it: they only get the safe settings
 * (name, logo, client ID, language, theme, features, links) through config.php. Secrets in
 * this file (client secret, AI key) take priority over any saved from Maillo's Settings.
 * Updates never replace this file. See INSTALL.md for every option.
 */

// Leave this line as it is: it stops the file being opened from a browser.
if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) { http_response_code(404); exit; }

return [

    // Name shown in the header and the browser tab. With the default name the header
    // shows the Maillo icon and wordmark; any other name is shown as text.
    'appName' => 'Maillo',

    // Optional logo (web address or path), shown instead of the Maillo icon and name.
    // You can also upload one in Settings > Appearance.
    'logoUrl' => '',
    // Optional text shown after the logo, for example 'Mail'.
    'logoText' => '',
    // SVG logos take the theme colour on their own. For PNG, JPG or WebP logos, this turns
    // a dark single-colour logo white in dark mode.
    'logoInvertDark' => true,

    // Required. The OAuth 2.0 Client ID of type "Web application" from Google Cloud,
    // ending in .apps.googleusercontent.com.
    'googleClientId' => '',

    // Optional. The same client's secret. Only needed to stay signed in (features.staySignedIn),
    // which Gmail push (features.push) also uses.
    // You can also add it later in Settings > Account.
    'googleClientSecret' => '',

    // Optional. Keeps the key that encrypts sign-ins apart from them: 32 random bytes, base64
    // (php -r "echo base64_encode(random_bytes(32));"). A MAILLO_SESSION_KEY environment variable,
    // outside the web folder, is better still. Changing it signs every device out once.
    // 'sessionKey' => '',

    // Required. Who may use this install: full addresses, whole domains, or both.
    'allowedAccounts' => [],    // e.g. ['you@example.com']
    'allowedDomains' => [],     // e.g. ['example.com']

    // Optional. Who may install updates, change the logo and store the client secret or AI key.
    // Empty: the addresses in allowedAccounts (or, with only domains, everyone allowed).
    // 'adminAccounts' => [],

    // 'auto' follows the browser. Available: 'en', 'fr'.
    'language' => 'auto',

    // Default colour theme: sky, teal, pine, iris, plum, coral, tangerine, sunflower, cocoa or steel.
    // People can pick another in Settings > Appearance.
    'theme' => 'sky',

    // Optional colour that replaces the theme's accent, for example '#2B59E8'.
    'accentColor' => '',

    // Optional features. Each Google one adds a permission to the sign-in screen, so
    // everyone signs out and in again once after turning it on.
    'features' => [
        'calendar' => false,        // today's agenda in the side panel (read-only)
        'tasks' => false,           // Tasks side panel and "Add to Tasks"
        'notes' => false,           // private notes on conversations, kept in a hidden
                                    // app folder in Google Drive (needs the Drive API)
        'ai' => false,              // AI relay (ai.php), Claude or Gemini. Put the key below,
                                    // or add it in Settings > AI
        'contactPhotos' => false,   // photos and contact cards from Google Contacts and, on
                                    // Workspace, your organisation's directory (People API)
        'staySignedIn' => false,    // stay signed in on each device instead of signing in to
                                    // Google every hour (needs googleClientSecret)
        'syncSettings' => false,    // the same Maillo settings on all your devices, through a
                                    // hidden app folder in Google Drive (needs the Drive API)
        'stickies' => false,        // Stickies side panel: colourful Markdown notes, kept in a
                                    // hidden app folder in Google Drive (needs the Drive API)
        'snippets' => false,        // snippets: saved replies you insert by typing ; in a message,
                                    // kept in a hidden app folder in Google Drive (needs the Drive API)
        'push' => false,            // new mail within seconds, and notifications while Maillo is
                                    // closed (needs staySignedIn and pushTopic, see INSTALL.md)
        'betternote' => false,      // "Save to Betternote" in a message's ⋯ menu: the email becomes
                                    // a note on your Betternote server (fill in betternote below)
    ],

    // Google Cloud Pub/Sub topic that Gmail tells about new mail (features.push),
    // for example 'projects/my-project/topics/maillo'.
    'pushTopic' => '',

    // Optional. With authentication turned on in the Pub/Sub subscription, the service account it uses:
    // push.php then also checks Google's signature on every request (see INSTALL.md).
    // 'pushServiceAccount' => '',

    // Optional. Notifications in the iOS app (docs/IOS.md), sent through Apple (APNs) by push.php.
    // Needs features.push. keyId: your APNs key's ID; teamId: your Apple Developer team ID;
    // bundleId: the app's bundle ID. Upload the key itself (AuthKey_….p8) as .maillo-push/apns.p8.
    // 'apns' => ['keyId' => '', 'teamId' => '', 'bundleId' => 'app.maillo.ios'],

    // Optional. The iOS app's OAuth client ID (the googleClientId in its config.native.js), so the app
    // can turn notifications on through push.php and use AI through ai.php (docs/IOS.md).
    // 'nativeClientIds' => [],

    // Optional. API key for the AI features: Claude (anthropicApiKey, from the Claude Console)
    // or Gemini (geminiApiKey, from Google AI Studio). With both, Claude is used unless
    // aiProvider says 'gemini'. aiProvider ('anthropic' or 'gemini') also limits which key
    // Settings accepts. aiModel overrides the model; leave it empty for the defaults
    // ('claude-haiku-5-5' or 'gemini-flash-latest'). aiDailyLimit: AI requests per account
    // per day (0 = 300).
    'anthropicApiKey' => '',
    'geminiApiKey' => '',
    'aiProvider' => '',
    'aiModel' => '',
    'aiDailyLimit' => 0,

    // Optional. "Save to Betternote" (features.betternote): your Betternote address and a token made there
    // in Settings → API & apps, with "Read and change notes". The token stays on this server. With several
    // people allowed here, give each one their own in tokens: ['you@example.com' => 'bn_…'].
    // notebook: a notebook's name (empty: your default notebook). tags: added to every saved email.
    'betternote' => [
        'url' => '',                // e.g. 'https://app.betternote.site'
        'token' => '',
        // 'tokens' => [],
        'notebook' => '',
        'tags' => [],
    ],

    // Gmail labels used for the two piles at the bottom of the screen. Each is created the
    // first time you use it. Rename them here if you rename them in Gmail.
    'setAsideLabel' => 'Set aside',
    'actionLabel' => 'Action required',

    // Gmail label for the Reading feed (newsletters you chose). Maillo creates it, with one Gmail
    // filter per sender, the first time you add a newsletter. Rename it here if you rename it in Gmail.
    'readingLabel' => 'Reading',

    // Links used by the app switcher and side panels.
    'links' => [
        'chat' => 'https://mail.google.com/chat/',
        'meet' => 'https://meet.google.com/',
        'calendar' => 'https://calendar.google.com/',
        'contacts' => 'https://contacts.google.com/',
        'gmailSettings' => 'https://mail.google.com/mail/u/0/#settings/general',
    ],

    // Twice a day at most, the server asks GitHub whether a newer Maillo release is out, so
    // Settings can offer it as a one-click update. false turns the check off: GitHub then never
    // hears from this install, and updates are by uploading a release zip.
    'updateCheck' => true,

    // Which releases the check offers. 'stable' (the default) offers official releases only.
    // 'beta' also offers pre-releases, to try a version before it goes out to everyone.
    'updateChannel' => 'stable',

    // Set to true to try the interface with sample data and no Google sign-in.
    'demo' => false,

];

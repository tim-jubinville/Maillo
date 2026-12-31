# Maillo

A self-hosted web interface for Gmail. Your mail stays in your Google account; Maillo is a set of files you upload to your own web host, which needs to run PHP. It talks to Gmail directly from your browser through Google's official API.

- No database and no third-party service in between; one settings file (`maillo-config.php`) and a few small PHP files: settings for the browser (`config.php`), an updater (`update.php`), lasting sign-in (`session.php`) and a Gemini relay (`ai.php`)
- Sign in with Google; access tokens stay in the browser tab and are never stored on a server
- Runs on any web host with PHP 7.4 or later (8.1+ recommended) and HTTPS: shared hosting (Apache, cPanel) or Nginx with PHP-FPM. Static hosts without PHP (Cloudflare Pages, Netlify, GitHub Pages) aren't supported
- English and French interface

## Features

**Top of the Inbox**
- Verification codes that just came in (sign-in codes, one-time passcodes) are pinned at the top of the Inbox, large, with a one-tap Copy button. They're found on your device without AI, and go away after 20 minutes
- With AI on, **Catch me up** writes a short recap of what came in since your last visit, on any device, and lists what needs a reply, a decision, a review or has a deadline. Nothing loads until you press it (on desktop web it is the sparkle icon on the Inbox title line)
- Easy on the AI budget: one AI call per press, only for conversations from people (subject and Gmail's short preview, never whole messages), and each conversation is read once, with the result shared between devices through Drive's app folder

**Reading**
- A feed of only the newsletters you pick: choose **Add to Reading** in a message's ⋯ menu (or add an address in **Settings → Reading**)
- Unread issues first, then the ones you've read; a few at a time with **Load more**. Each issue shows its top part until you expand it, which marks it read
- Kept in Gmail as a "Reading" label plus one filter per sender, so it's the same on every device and new issues are labelled even while Maillo is closed. Issues still arrive in your inbox, and archived ones stay in the feed

**Attachments**
- One page (sidebar → **Attachments**, or `g` then `a`) with every file across your mail, newest first and grouped by month: search by file name, sender or subject, and filter by type (PDFs, documents, spreadsheets, presentations, images, archives, audio and video), sender (anyone, sent by me, or one person) and date; sort by newest or largest
- Image previews load as you scroll (a few at a time, images up to 6 MB); open, download or jump to the conversation from each file
- Uses Gmail's own search, and reads only each message's list of parts, never its content; works the same in the iOS app

**Mail**
- Inbox with categories (Primary, Promotions, Social, Updates, Forums)
- Starred, Snoozed, Important, Sent, Scheduled, Drafts, All mail, Spam, Trash
- Labels, including nested labels and label colours
- Full Gmail search syntax (`from:`, `has:attachment`, `newer_than:7d`, and so on) with quick filter chips
- Threaded conversations with collapsed earlier messages and hidden quoted text
- The list's top bar is a frosted ribbon (select all, refresh, paging); selecting conversations swaps in the bulk actions in place: archive, delete, spam, piles, read/unread, star, important, move, label (extra actions fold into "…"). Ribbons move like liquid glass: they flow out when they appear, stretch and settle when they resize, and new buttons swell in with a glint. Beside an open conversation, it joins the reading pane's ribbon into one
- Move to and Label as open with a search field ready to type in; Enter picks the first match
- Quoted earlier messages (Gmail, Outlook, Apple Mail, plain-text "> " replies…) are folded behind a ··· button in every message; forwards stay visible
- Search suggestions as you type: folders and labels, people (recent correspondents, plus your Google Contacts and Workspace directory with `features.contactPhotos`), matching conversations, and your recent searches
- The message list only renders the rows on screen, so long pages scroll smoothly; keyboard navigation, selection, drag and drop and screen readers (position and count of each row) work as before
- Resizable columns (folder list, message list, side panel); widths, the open side panel and a hidden folder list are remembered in this browser. Double-click a divider to reset it
- Hover actions on each row: archive, delete, mark read/unread, set aside, Action required
- Drag and drop: drag conversations (or the whole selection) onto a label, Inbox, Starred, Important, All mail, Spam, Trash, a pile or another Inbox category tab (Primary, Promotions, Social, Updates, Forums); drag a label from the sidebar onto a conversation to apply it. Where the mailboxes are in a drawer (iPad, narrow windows), hold a drag at the left edge to open it. On touch screens, "Move to" also lists the Inbox categories for Inbox conversations
- Undo for archive, delete, spam, move and label changes
- Reminders for important messages you have not answered ("Received 3 days ago. Reply?"). Dismiss one with its ✕ (or the row's bell button on hover, or the iOS app's menu); it stays hidden on every device that shares Drive's app folder, and comes back only if a new message arrives and goes unanswered
- **Set aside**: pin conversations out of the inbox into a small stack of cards at the bottom of the screen. Click the stack to fan the cards out and pick one, or "Go through all" to open the first and step through the rest with the ribbon's arrows. Escape folds the cards back into the stack. Stored as a regular Gmail label, so it syncs everywhere.
- **Action required**: a second pile that works exactly like Set aside, for mail you need to act on. It sits next to the Set aside stack. Both stacks show over the Inbox only. A conversation lives in one pile at a time. Take one out with the ✕ on its card, or by un-pressing its pile button (shown pressed in on the row, the ribbon and the selection actions); it goes back to the Inbox.
- **Private notes**: stick a note on any conversation (for example "Paid on Nov 14"). Only you see it, it is never sent, and it syncs between devices through a hidden app folder in your Google Drive (optional, see `features.notes`).
- **Contact photos**: people's photos instead of initials, from your Google Contacts, "Other contacts" and, on Google Workspace, your organisation's directory (optional, see `features.contactPhotos`).
- **Contacts panel**: browse and search your Google Contacts beside your mail, see the people in the open conversation, and open a card with their emails, phones, address, birthday and links. You can email someone, find all mail with them, copy details, or open them in Google Contacts to edit (uses the same optional `features.contactPhotos` permissions; read-only).

**Reading**
- Email content rendered in a sandboxed frame with scripts disabled
- Remote images blocked until you allow them, per message or per sender
- Attachments: preview images and PDFs, download anything
- Calendar invitations shown as a card
- One-click unsubscribe when the sender provides a link
- Show original, print

**Writing**
- Quick reply box at the bottom of every conversation, with a button to open the full reply
- Optional: Stickies side panel: colourful Markdown notes with tickable to-dos, synced through a hidden file in Google Drive
- Optional: snippets (saved replies): type `;` in a message to pick one from a filterable list; create, edit and delete them in Settings → Snippets or save the message you're writing as one. Synced through Google Drive like Stickies
- Friendly empty states in the Calendar, Tasks, Stickies and Contacts panels
- Optional: **Save to Betternote**: a message's ⋯ menu sends the email to your [Betternote](https://app.betternote.site) notes server as a note (text, attachments, inline pictures, a link back to the conversation), through `betternote.php` so the token stays on your server (see `features.betternote` in INSTALL.md)
- Optional: stay signed in on each device (refresh token kept encrypted on your server by `session.php`) instead of a new Google sign-in every hour
- Optional: the same settings on all your devices, synced through a hidden file in Google Drive
- Light on Google's API quota: checks for changes with Gmail's history (2 units) before reloading anything, fetches conversation headers in batches, remembers them on the device between visits, and slows down instead of failing when Google rate-limits. Lists read a screenful at a time, opening a message always goes first, and labels you haven't opened yet are read little by little while Maillo is open and idle
- Instant start: the inbox (with labels, counts and piles) appears at once from what this device kept, then refreshes quietly in the background
- Recently opened conversations are kept on the device (IndexedDB), so they reopen at once and can be read offline; the conversations either side of the open one are fetched ahead, so the ribbon arrows and j/k feel instant (turn it off per device in Settings → General on a shared computer)
- Compose in its own browser window: the pop-out button in the compose header, or Shift + click on Compose; the draft keeps saving and can come back into Maillo
- Compose, reply, reply all, forward (with the original attachments)
- Rich text formatting, links, signatures, attachments (drag and drop works)
- Send from any of your Gmail "Send mail as" addresses
- Recipient suggestions from your recent conversations
- Drafts save automatically and sync with Gmail
- Undo send (0 to 30 seconds)

**Settings**
- Labels: create, rename, delete
- Filters: list, create, delete
- Signatures for each sending address, edited as rich text or HTML, with or without the `--` line
- Vacation responder
- Read-only status for forwarding, IMAP and POP
- Display options: density, reading pane (none by default, like Gmail: a one-line list that opens conversations in its place; or beside the list), inbox categories, default reply (sender or everyone), images, page size, language, keyboard shortcuts
- Appearance: light, dark or system mode, five colour themes on the web (Sky, Daybreak, Aurora, Dusk: a soft colour mesh behind frosted glass; and Dynamic, which drifts through them over the day: Daybreak in the morning, Sky at midday, Aurora in the afternoon, Dusk in the evening; the iOS app keeps its ten), interface text size, colour or outline icons in the iOS app (the web uses Phosphor two-tone icons), hover tooltips on icon buttons, and a custom logo upload
- On a desktop, the web app uses the Workspace layout: search, mailboxes, Views (Newsletters, Attachments), labels and the side apps in one sidebar; the list in a glass panel; conversations in a panel that floats over the list
- Updates: notices when a new release is out and one-click install from GitHub, or upload a release zip; automatic backup and one-click restore (PHP hosts)

**App and notifications**
- Install Maillo as an app (Chrome, Edge, Safari on Mac, and Add to Home Screen on iPhone and Android) for its own window, a dock or taskbar icon, a "Compose" shortcut and an unread count on the icon
- Desktop notifications for new mail, with rules: all inbox mail, Primary only, Important only, or none, plus people, domains and labels that always notify
- A choice of four calm chimes (Mellow, Droplet, Breeze, Glass) made in the browser, with volume, quiet hours, a preview on/off switch and what to do while Maillo is in front
- Click a notification to open the conversation
- Optional Gmail push (`push.php`): new mail within seconds, and notifications even when Maillo is closed, following each device's rules. Needs a Google Cloud Pub/Sub topic; see INSTALL.md

**Extras**
- Optional AI with Claude (Anthropic API) or Gemini, only when you ask for it: **Summarize** a conversation, **Proofread** a message (accept or skip each fix) and **Draft** a reply or new message from a short request. Nothing runs in the background and nothing is sent without you. The API key stays on your server (`ai.php`), with a daily limit per account. Set it up in Settings → AI
- Keyboard shortcuts (press `?`, or open them from the account menu), including `p` to set aside, `t` for Action required, `n` to add a note, and `v` / `l` to open Move to / Label as. On a desktop, `⌘K` / `Ctrl+K` opens a command palette (actions on the open conversation, folders, Views, labels, side apps, themes, or a mail search) and `⌥⌘F` / `Ctrl+Alt+F` (or `/`) goes to search
- Optional side panels: today's Calendar agenda as a list or a day view (in your Google Calendar colours, with a Join button for Meet, Zoom, Teams and Webex calls) and Google Tasks
- Responsive layout for phones and tablets: a compose button at the bottom right, conversation actions at the bottom within thumb reach, swipe between conversations, swipe actions on the list (set in Settings → General), press and hold to select, pull to refresh, a header that slides away while scrolling, and wide emails scaled to fit the screen
- Demo mode with sample data

## Limits

Some Gmail features are not available to third-party apps through the Gmail API:

- **Snooze and schedule send** cannot be created. Maillo shows the Snoozed and Scheduled folders that Gmail keeps, but new snoozes and scheduled sends have to be set in Gmail itself.
- **Confidential mode**, **Smart Compose**, Gmail's own **Gemini side panel** and **mute** are not available (Maillo has its own AI summaries and drafts, see above).
- **Delete forever** and **empty trash** need a broader permission than Maillo asks for. Gmail empties Trash automatically after 30 days.
- **Forwarding, IMAP and POP** settings are shown but must be changed in Gmail.
- **Google Chat and Meet** open in their own apps.
- **Notifications while Maillo is closed** need the optional Gmail push (`features.push`): a PHP host, staying signed in, and a Google Cloud Pub/Sub topic. Without it, notifications only arrive while Maillo is open (in a tab or as an installed app, even in the background).
- **iPhone and iPad** only allow notifications from apps added to the Home Screen, through web push: they need `features.push`.

## Install

See [docs/INSTALL.md](docs/INSTALL.md). In short:

1. Upload the files from the release zip to your web server and open the address.
2. Click **Set up here**. Maillo walks you through creating an OAuth Client ID in Google Cloud, with a link to each page, then fills in `maillo-config.php` for you and removes the setup files.
3. Sign in with Google.

Prefer doing it by hand? Fill in `maillo-config.php` yourself (your Client ID and who may sign in) before uploading. If anything is missing, Maillo shows a checklist.

Installs made before 0.6.9 use `config.js`, which Maillo no longer reads: move your settings to `maillo-config.php` before updating (see INSTALL.md).

### iPhone app (experimental)

An iOS build wrapped with Capacitor, for installing on your own iPhone through TestFlight. It signs in through the iOS sign-in sheet and keeps the refresh token in the Keychain. Pinned verification codes, haptics, Stickies, snippets, AI through your install's `ai.php`, and notifications with an unread badge through your install's `push.php` and Apple (APNs). See [docs/IOS.md](docs/IOS.md).

## Try it without Google

Open the app with `?demo` at the end of the address (for example `https://mail.example.com/?demo`), or set `demo` to true in `maillo-config.php`. Demo mode uses sample data and never contacts Google.

## Develop

Requires Node.js 20 or later.

```sh
npm install
npm run dev        # local server at http://localhost:5173
npm run build      # production files in dist/
npm test           # the mail and sending code, run against a fake Gmail
npm run package    # dist/ plus docs zipped into release/
```

### Releasing

The release's tag is its version: whatever is on `main` gets built and packaged under that number. There's no version to bump in pull requests (`version` in `package.json` only labels local builds).

1. Push a tag on `main` with the next version (`git tag v0.5.0 && git push origin v0.5.0`), or create a release on GitHub with a new tag like `v0.5.0` on `main`. Use a higher number than the last release, or installs won't see it as an update. The release starts as a **pre-release**: only installs with `'updateChannel' => 'beta'` are offered it.
2. When it's ready for everyone, edit the release on GitHub, untick **Set as a pre-release** and tick **Set as the latest release**. Same tag, same zip: every install's update check now offers it.

A release created by hand on GitHub goes to everyone unless you tick **Set as a pre-release**. Either way, the Release workflow builds the install zip and attaches it to the release as `maillo-<version>.zip` and `maillo.zip`. The latest one is always at `https://github.com/<owner>/<repo>/releases/latest/download/maillo.zip`. Use that zip to install, not GitHub's "Source code" zip, which is the unbuilt repo.

The dev server can't run PHP. Open it with `?demo` for sample data, or, to sign in with Google, put your settings in a `config.local.js` at the repo root (gitignored), as `window.MAILLO_CONFIG = { googleClientId: "…" };`: the dev server serves it in place of `config.php`. Signing in locally also needs `http://localhost:5173` listed as an authorised JavaScript origin on your OAuth client.

### Website

The landing page lives in `site/` (plain HTML, no build). On every push to `main`, the Website workflow publishes it to GitHub Pages, with a demo build of the app at `/demo/` (`MAILLO_DEMO=1 npm run build`: sample data only, no PHP). To turn it on: Settings → Pages → Source: **GitHub Actions**. For a custom domain, add it in the same screen.

### Project layout

```
public/maillo-config.php  the one settings file (never served; config.php hands the browser its safe part)
public/config.php     gives the browser its settings as window.MAILLO_CONFIG, or the setup checklist
public/.htaccess      headers for Apache hosts
public/manifest.webmanifest  web app manifest (installable app)
sw/sw.js              service worker template; the build fills in the version and file list
public/update.php     optional in-browser updater for PHP hosts
public/ai.php         optional AI relay for PHP hosts, Claude or Gemini (key stays server-side)
public/push.php       optional Gmail push and web push (VAPID, encrypted payloads) for PHP hosts
public/maillo-common.php  settings reader and sign-in check shared by the PHP files
src/ai.ts             client for ai.php
src/auth.ts           Google sign-in (token flow, no server)
src/gmail/api.ts      Gmail, Calendar and Tasks API calls
src/gmail/demo.ts     sample data for demo mode
src/gmail/mime.ts     message parsing and MIME building
src/store.ts          app state and actions
src/reading.ts        Reading: the senders (Gmail filters adding the Reading label) and the feed's pages
src/catchup.ts        Last visit (synced), Catch me up and its per-conversation cache, pinned codes, reply reminders
src/attachments.ts    Attachments page: Gmail query for the filters, files of each message, image previews
src/remoteImages.ts   email images asked for over https (http ones fail in the iOS and Mac apps)
src/ui/               interface components
src/i18n.ts           English and French strings
```

To add a language, copy the `fr` dictionary in `src/i18n.ts`, translate it and add it to `dictionaries`.

## License

MIT, see [LICENSE](LICENSE).

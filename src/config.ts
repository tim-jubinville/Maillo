export interface AppConfig {
  appName: string;
  logoUrl: string;
  logoText: string;
  logoInvertDark: boolean;
  theme: string;
  googleClientId: string;
  allowedAccounts: string[];
  allowedDomains: string[];
  language: 'auto' | 'en' | 'fr';
  accentColor: string;
  setAsideLabel: string;
  actionLabel: string;
  /** Gmail label for the Reading feed: newsletters you chose, one Gmail filter per sender. */
  readingLabel: string;
  features: { calendar: boolean; tasks: boolean; notes: boolean; ai: boolean; contactPhotos: boolean; staySignedIn: boolean; syncSettings: boolean; stickies: boolean; snippets: boolean; push: boolean; betternote: boolean };
  links: {
    chat: string;
    meet: string;
    calendar: string;
    contacts: string;
    gmailSettings: string;
  };
  /** iOS app only: the web install that sends its notifications (its push.php), e.g. https://mail.example.com/. */
  pushServer: string;
  /** iOS app only: the web install whose ai.php the app's AI features use. Defaults to pushServer. */
  aiServer: string;
  /** iOS app only: long press on a conversation opens the system's context menu instead of selecting it. */
  nativeMenus: boolean;
  /** iOS app only: on phones, the reading ribbon is a native iOS toolbar (Liquid Glass). */
  nativeBars: boolean;
  /** iOS app only: on phones, the list gets a large title that shrinks into the top bar on scroll, with a search field under it. */
  nativeHeader: boolean;
  demo: boolean;
  /** Settings come from maillo-config.php, which keeps the allowed accounts on the server: ask it after signing in. */
  accountCheck: boolean;
}

/** config.php's setup checklist (yes/no answers), present while required settings are missing. */
export interface SetupState {
  ready: boolean;
  required: string[];
  checks: Record<string, boolean>;
  line?: number;
}

declare global {
  interface Window {
    MAILLO_CONFIG?: Partial<AppConfig>;
    MAILLO_SETUP?: SetupState;
    /** Set by the app (MailloViewController.swift) before the page runs when it's running on a Mac. */
    MAILLO_MAC?: boolean;
    /** Set with MAILLO_MAC when the Mac app's window has no title bar (Mac Catalyst build). */
    MAILLO_MAC_TITLEBAR?: boolean;
  }
}

/** True in the demo build published with the website (MAILLO_DEMO=1 npm run build). */
declare const __DEMO_BUILD__: boolean;
/** True in the iOS app build (MAILLO_NATIVE=1, Capacitor). */
declare const __NATIVE_BUILD__: boolean;
export const isNative = __NATIVE_BUILD__;
/**
 * The Mac app (the iOS app built for Mac Catalyst). It looks and works like the desktop web app (Workspace layout,
 * the web's themes and labels, command palette, Maillo's own icons and compose window), with the Mac's menu bar,
 * Dock badge, notifications, Save dialog and windows from the native side. The iPhone/iPad-only pieces are off.
 * A check for the app build (__NATIVE_BUILD__, isNative) that changes how things look should leave the Mac out.
 */
export const isMac = __NATIVE_BUILD__ && typeof window !== 'undefined' && window.MAILLO_MAC === true;
/** The Mac app's window has no title bar: the page goes under the window buttons and leaves them room. */
export const macNoTitlebar = isMac && window.MAILLO_MAC_TITLEBAR === true;

export const defaultAppName = 'Maillo';

const defaults: AppConfig = {
  appName: defaultAppName,
  logoUrl: '',
  logoText: '',
  logoInvertDark: true,
  theme: 'sky',
  googleClientId: '',
  allowedAccounts: [],
  allowedDomains: [],
  language: 'auto',
  accentColor: '',
  setAsideLabel: 'Set aside',
  actionLabel: 'Action required',
  readingLabel: 'Reading',
  features: { calendar: false, tasks: false, notes: false, ai: false, contactPhotos: false, staySignedIn: false, syncSettings: false, stickies: false, snippets: false, push: false, betternote: false },
  links: {
    chat: 'https://mail.google.com/chat/',
    meet: 'https://meet.google.com/',
    calendar: 'https://calendar.google.com/',
    contacts: 'https://contacts.google.com/',
    gmailSettings: 'https://mail.google.com/mail/u/0/#settings/general'
  },
  pushServer: '',
  aiServer: '',
  nativeMenus: false,
  nativeBars: false,
  nativeHeader: false,
  demo: false,
  accountCheck: false
};

/** An https address ending in /, or '' when it isn't one. */
function serverUrl(v: unknown): string {
  if (typeof v !== 'string' || !/^https:\/\/[^\s/?#]+/i.test(v.trim())) return '';
  return v.trim().replace(/\/*$/, '/');
}

function list(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x).trim().toLowerCase()).filter(Boolean) : [];
}

function color(v: unknown, fallback: string): string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v.trim()) ? v.trim() : fallback;
}

export interface Branding {
  logoUrl?: string;
  logoText?: string;
  logoInvertDark?: boolean;
}

export function applyBranding(b: Branding | null | undefined) {
  if (!b) return;
  if (typeof b.logoUrl === 'string') config.logoUrl = b.logoUrl;
  if (typeof b.logoText === 'string') config.logoText = b.logoText;
  if (typeof b.logoInvertDark === 'boolean') config.logoInvertDark = b.logoInvertDark;
}

/** True when config.php gave no settings and no checklist: the host didn't run it (no PHP) or it's missing. */
export const configMissing = !window.MAILLO_CONFIG && !window.MAILLO_SETUP;

/** The setup checklist from config.php, while maillo-config.php isn't filled in or the server isn't ready. */
export const setup: SetupState | undefined = window.MAILLO_SETUP && typeof window.MAILLO_SETUP === 'object' ? window.MAILLO_SETUP : undefined;

/** The settings file, for messages that say where to change something. */
export const configFile = 'maillo-config.php';

function load(): AppConfig {
  const raw = (window.MAILLO_CONFIG ?? {}) as Partial<AppConfig>;
  const pushServer = isNative ? serverUrl(raw.pushServer) : '';
  // The app has no PHP of its own: AI goes through the web install's ai.php, which holds the AI key.
  const aiServer = isNative ? serverUrl(raw.aiServer) || pushServer : '';
  const params = new URLSearchParams(location.search);
  return {
    appName: (raw.appName ?? '').trim() || defaults.appName,
    logoUrl: (raw.logoUrl ?? '').trim(),
    logoText: typeof raw.logoText === 'string' ? raw.logoText.trim() : defaults.logoText,
    logoInvertDark: raw.logoInvertDark !== false,
    theme: typeof raw.theme === 'string' && raw.theme.trim() ? raw.theme.trim().toLowerCase() : defaults.theme,
    googleClientId: (raw.googleClientId ?? '').trim(),
    allowedAccounts: list(raw.allowedAccounts),
    allowedDomains: list(raw.allowedDomains).map((d) => d.replace(/^@/, '')),
    language: raw.language === 'en' || raw.language === 'fr' ? raw.language : 'auto',
    accentColor: color(raw.accentColor, defaults.accentColor),
    setAsideLabel: typeof raw.setAsideLabel === 'string' && raw.setAsideLabel.trim() ? raw.setAsideLabel.trim() : defaults.setAsideLabel,
    actionLabel: typeof raw.actionLabel === 'string' && raw.actionLabel.trim() ? raw.actionLabel.trim() : defaults.actionLabel,
    readingLabel: typeof raw.readingLabel === 'string' && raw.readingLabel.trim() ? raw.readingLabel.trim() : defaults.readingLabel,
    features: {
      calendar: !!raw.features?.calendar,
      tasks: !!raw.features?.tasks,
      notes: !!raw.features?.notes,
      ai: !!raw.features?.ai && (!isNative || !!aiServer),
      contactPhotos: !!raw.features?.contactPhotos,
      // The iOS app has no server behind it: it stays signed in on its own, and these need one.
      staySignedIn: !isNative && !!raw.features?.staySignedIn,
      syncSettings: !!raw.features?.syncSettings,
      stickies: !!raw.features?.stickies,
      snippets: !!raw.features?.snippets,
      // The app's notifications go through the web install's push.php (pushServer).
      push: isNative ? !!pushServer : !!raw.features?.push,
      // Save to Betternote goes through betternote.php, which holds the token: the app asks its web install's.
      betternote: !!raw.features?.betternote && (!isNative || !!aiServer)
    },
    links: { ...defaults.links, ...(raw.links ?? {}) },
    pushServer,
    aiServer,
    nativeMenus: isNative && !isMac && raw.nativeMenus === true,
    nativeBars: isNative && !isMac && raw.nativeBars === true,
    nativeHeader: isNative && !isMac && raw.nativeHeader === true,
    demo: __DEMO_BUILD__ || !!raw.demo || params.has('demo'),
    accountCheck: !isNative && raw.accountCheck === true
  };
}

export const config = load();

export function isAllowedAccount(email: string): boolean {
  const e = email.trim().toLowerCase();
  const { allowedAccounts, allowedDomains } = config;
  if (!allowedAccounts.length && !allowedDomains.length) return true;
  if (allowedAccounts.includes(e)) return true;
  const domain = e.split('@')[1] ?? '';
  return allowedDomains.includes(domain);
}

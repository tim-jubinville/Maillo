import { config, isMac } from './config';
import { getPrefs, onPrefs, setPrefs } from './prefs';
import { ipadNative } from './mobile';

declare const __NATIVE_BUILD__: boolean;

/*
 * The iOS app reads text like the system's own apps: in SF Pro (styles.css, :root.native-font), and at the size
 * chosen under Settings > Display & Brightness > Text Size (Dynamic Type). WebKit sizes the -apple-system-body
 * font from that setting (17px at the default size), so a hidden probe tells how far from the default it is; the
 * app's own Text size setting then scales on top of it.
 */
let probe: HTMLElement | undefined;
function systemTextScale(): number {
  // The Mac app reads like the web app: Maillo's fonts at their own size.
  if (!__NATIVE_BUILD__ || isMac || typeof document === 'undefined' || !CSS.supports?.('font', '-apple-system-body')) return 1;
  if (!probe) {
    probe = document.createElement('span');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;font:-apple-system-body;';
    document.documentElement.appendChild(probe);
  }
  const px = parseFloat(getComputedStyle(probe).fontSize);
  // The largest accessibility sizes would break the layout; past about 1.6x the app stops growing.
  return px > 0 ? Math.min(1.6, Math.max(0.8, px / 17)) : 1;
}

/** The text size in use: the app's setting, times the system's in the iOS app. Message bodies follow it too. */
export function textScale(): number {
  return Math.round((getPrefs().textScale || 1) * systemTextScale() * 1000) / 1000;
}

export interface Theme {
  id: string;
  accent: string;
  top: string;
  bottom: string;
  /** Web themes: the colour mesh behind the glass panels, light then dark. */
  mesh?: [string, string];
  /** The accent in dark mode, when it differs. */
  accentDark?: string;
  /** Web: drifts through the other themes over the day (see drift below). */
  dynamic?: boolean;
  /** The settings swatch, when it isn't the light mesh. */
  swatch?: string;
}

/** Three soft glows on a tinted base: top left, bottom left, and a third corner. */
const mesh = (a: string, b: string, c: string, cAt: string, base: string) =>
  `radial-gradient(60% 55% at 0% 0%, ${a} 0%, transparent 70%), radial-gradient(50% 60% at 8% 100%, ${b} 0%, transparent 70%), radial-gradient(48% 55% at ${cAt}, ${c} 0%, transparent 70%), ${base}`;

/** The web app's themes ("moods"): Sky, Aurora and Dusk. */
const WEB_THEMES: Theme[] = [
  {
    id: 'sky', accent: '#2B59E8', accentDark: '#5B82FF', top: '#9DBBFF', bottom: '#E8EEFB',
    mesh: [mesh('#9DBBFF', '#C7D7FF', '#D9CCFF', '100% 100%', '#E8EEFB'), mesh('#22356F', '#1B2550', '#2C1F55', '100% 100%', '#0D1120')]
  },
  {
    // Sky with a touch of morning sun in the top corner.
    id: 'daybreak', accent: '#2F62E0', accentDark: '#6A8EFF', top: '#A9C8FF', bottom: '#FAF3E1',
    // A morning sky: airy blue overhead fading to a pale, warm horizon, so the yellow belongs to the gradient.
    mesh: [
      'radial-gradient(70% 60% at 0% 0%, #A9C8FF 0%, transparent 70%), radial-gradient(60% 55% at 100% 0%, #C8DCFF 0%, transparent 70%), radial-gradient(85% 55% at 65% 100%, #FFEBB5 0%, transparent 72%), linear-gradient(180deg, #E0EBFF 0%, #EDF1F6 55%, #FAF3E1 100%)',
      'radial-gradient(70% 60% at 0% 0%, #233A72 0%, transparent 70%), radial-gradient(60% 55% at 100% 0%, #1D2D5A 0%, transparent 70%), radial-gradient(85% 55% at 65% 100%, #45381B 0%, transparent 72%), linear-gradient(180deg, #0E1426 0%, #11141C 60%, #19150F 100%)'
    ]
  },
  {
    id: 'aurora', accent: '#16797A', accentDark: '#3FB8B0', top: '#8FE3D6', bottom: '#EAF1F7',
    mesh: [mesh('#8FE3D6', '#A9B8FF', '#F3C6F0', '100% 0%', '#EAF1F7'), mesh('#0F4B4A', '#1E2A66', '#4A1F4F', '100% 0%', '#0B1118')]
  },
  {
    id: 'dusk', accent: '#8A3FB0', accentDark: '#B57BE0', top: '#FFC4A8', bottom: '#F6EEF3',
    mesh: [mesh('#FFC4A8', '#C9B5FF', '#FFD9E4', '100% 100%', '#F6EEF3'), mesh('#5A2B2A', '#2D2160', '#4D1E3A', '100% 100%', '#120D16')]
  }
];

/*
 * Dynamic: the sky of the hour. Through the day it drifts from one theme to the next, Daybreak in the morning, Sky at
 * midday, Aurora in the afternoon, Dusk in the evening, then slowly back to Daybreak overnight. Each change takes hours
 * and moves in steps too small to see (every two minutes, no animation, so the glass isn't redrawn all the time).
 */
const DRIFT: [hour: number, id: string][] = [[7, 'daybreak'], [12, 'sky'], [16, 'aurora'], [20, 'dusk']];
const DRIFT_EVERY = 120_000;

WEB_THEMES.push({
  ...WEB_THEMES[0],
  id: 'dynamic',
  dynamic: true,
  swatch: `linear-gradient(90deg, ${DRIFT.map(([, id], i) => `${WEB_THEMES.find((x) => x.id === id)!.top} ${Math.round((i / (DRIFT.length - 1)) * 100)}%`).join(', ')})`
});

/** The two themes either side of now, and how far along from the first to the second (0 to 1). */
function driftNow(d = new Date()): { from: Theme; to: Theme; f: number } {
  const h = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  const i = DRIFT.findIndex(([at], k) => {
    const next = DRIFT[(k + 1) % DRIFT.length][0] + (k === DRIFT.length - 1 ? 24 : 0);
    const hh = k === DRIFT.length - 1 && h < at ? h + 24 : h;
    return hh >= at && hh < next;
  });
  const k = i < 0 ? DRIFT.length - 1 : i;
  const at = DRIFT[k][0];
  const next = DRIFT[(k + 1) % DRIFT.length][0] + (k === DRIFT.length - 1 ? 24 : 0);
  const hh = k === DRIFT.length - 1 && h < at ? h + 24 : h;
  // Eased, so each theme lingers around its hour and the change is slowest at both ends.
  const x = (hh - at) / (next - at);
  const f = x * x * (3 - 2 * x);
  const byId = (id: string) => WEB_THEMES.find((t) => t.id === id)!;
  return { from: byId(DRIFT[k][1]), to: byId(DRIFT[(k + 1) % DRIFT.length][1]), f };
}

/** Between two accents, mixed in OKLCH so teal to purple stays vivid instead of passing through grey. */
const mix = (a: string, b: string, f: number) => `color-mix(in oklch, ${a}, ${b} ${(f * 100).toFixed(1)}%)`;

let driftLayer: HTMLElement | undefined;
let driftTimer: number | undefined;

/** Paints the dynamic theme: the earlier theme's mesh as the page, the next one over it at the hour's opacity. */
function applyDrift(dark: boolean) {
  const { from, to, f } = driftNow();
  const root = document.documentElement;
  const accent = (t: Theme) => (dark && t.accentDark ? t.accentDark : t.accent);
  root.style.setProperty('--accent', mix(accent(from), accent(to), f));
  root.style.setProperty('--bg', from.mesh![dark ? 1 : 0]);
  if (!driftLayer) {
    driftLayer = document.createElement('div');
    driftLayer.className = 'bg-drift';
    driftLayer.setAttribute('aria-hidden', 'true');
    document.body.prepend(driftLayer);
  }
  driftLayer.style.background = to.mesh![dark ? 1 : 0];
  driftLayer.style.opacity = f.toFixed(3);
  if (driftTimer === undefined) {
    driftTimer = window.setInterval(() => document.visibilityState === 'visible' && applyDrift(isDark()), DRIFT_EVERY);
    document.addEventListener('visibilitychange', onVisible);
  }
}

const onVisible = () => document.visibilityState === 'visible' && currentTheme().dynamic && applyDrift(isDark());

function stopDrift() {
  driftLayer?.remove();
  driftLayer = undefined;
  if (driftTimer !== undefined) clearInterval(driftTimer);
  driftTimer = undefined;
  document.removeEventListener('visibilitychange', onVisible);
}

/** The iOS app's themes. */
const APP_THEMES: Theme[] = [
  { id: 'sky', accent: '#2B59E8', top: '#BCD6F8', bottom: '#F2F7FF' },
  { id: 'teal', accent: '#1F7F82', top: '#BDE2E2', bottom: '#F1FAFA' },
  { id: 'pine', accent: '#2F7A5E', top: '#C4E7D7', bottom: '#F2FBF6' },
  { id: 'iris', accent: '#5B46B8', top: '#D5CDF3', bottom: '#F6F4FE' },
  { id: 'plum', accent: '#7D4795', top: '#E2CEEB', bottom: '#FAF5FC' },
  { id: 'coral', accent: '#C0533B', top: '#F6CFC5', bottom: '#FFF6F3' },
  { id: 'tangerine', accent: '#B85A1A', top: '#FBDBBC', bottom: '#FFF8F1' },
  { id: 'sunflower', accent: '#946B00', top: '#F9E39A', bottom: '#FFFBEB' },
  { id: 'cocoa', accent: '#8A5A3A', top: '#E8D9C7', bottom: '#FBF7F2' },
  { id: 'steel', accent: '#3F587E', top: '#CAD5E3', bottom: '#F4F7FA' }
];

/**
 * The web app and the Mac app have the mesh themes (Dynamic included); the iPhone and iPad app keeps its own. A theme
 * saved from elsewhere falls back to the first.
 */
export const THEMES: Theme[] = __NATIVE_BUILD__ && !isMac ? APP_THEMES : WEB_THEMES;

export function currentTheme(): Theme {
  const id = getPrefs().theme || config.theme;
  const base = THEMES.find((t) => t.id === id) ?? THEMES[0];
  if (!getPrefs().theme && config.accentColor) return { ...base, accent: config.accentColor };
  return base;
}

const media = window.matchMedia?.('(prefers-color-scheme: dark)');

export function isDark(): boolean {
  const m = getPrefs().mode;
  return m === 'dark' || (m === 'system' && !!media?.matches);
}

export function applyTheme() {
  const th = currentTheme();
  const root = document.documentElement;
  const dark = isDark();
  root.dataset.mode = dark ? 'dark' : 'light';
  // The iOS app on an iPad uses plain system-style glyphs, like Mail. The web always draws Phosphor's two-tone icons.
  root.dataset.icons = ipadNative() ? 'outline' : __NATIVE_BUILD__ && !isMac ? getPrefs().icons : 'color';
  root.style.setProperty('--ts', String(textScale()));
  root.style.setProperty('--accent', dark && th.accentDark ? th.accentDark : th.accent);
  root.style.setProperty('--bg-top', th.top);
  root.style.setProperty('--bg-bottom', th.bottom);
  if (th.mesh) root.style.setProperty('--bg', th.mesh[dark ? 1 : 0]);
  else root.style.removeProperty('--bg');
  if (th.dynamic) applyDrift(dark);
  else stopDrift();
  root.style.colorScheme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#111827' : th.top);
  setFavicon(dark);
}

// Tab icon follows the app's own light/dark mode, not only the system's.
function setFavicon(dark: boolean) {
  document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]').forEach((link) => {
    const href = link.getAttribute('href') ?? '';
    const next = dark ? href.replace(/favicon(-dark)?/, 'favicon-dark') : href.replace('favicon-dark', 'favicon');
    if (next !== href) link.setAttribute('href', next);
  });
}

export function initTheme() {
  applyTheme();
  onPrefs(applyTheme);
  media?.addEventListener?.('change', () => setPrefs({}));
  if (__NATIVE_BUILD__ && !isMac) {
    document.documentElement.classList.add('native-font');
    // The system's text size can change while the app is in the background: check again on the way back.
    let last = textScale();
    const recheck = () => {
      const now = textScale();
      if (now !== last) {
        last = now;
        setPrefs({});
      }
    };
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && recheck());
    window.addEventListener('focus', recheck);
    window.addEventListener('resize', recheck);
  }
}

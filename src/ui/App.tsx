import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { config, configMissing, isNative, setup } from '../config';
import { t, type StringKey } from '../i18n';
import { labelColor, labelDisplayName } from '../model';
import { getPrefs, setPrefs } from '../prefs';
import { go, listHash, SMART_VIEWS, type Folder, type MailRoute, type SmartView } from '../route';
import { actions, dismissToast, getState, openCompose, pileLabelIds, setState, signInClick, signOutClick, toggleSidebar, useApp, type AppState } from '../store';
import { Brand, Menu, Photo, Seg } from './common';
import { drawerEdge, dropZone, endDrag, startLabelDrag } from '../dnd';
import { Compose } from './Compose';
import { composeInWindow, PopoutWindow } from './Popout';
import { SearchBox } from './SearchBox';
import { lazy, preloadLazy } from './lazy';
import { layoutVars, Splitter } from './Splitter';
import { CIcon, ColorSprite, type ColorIconName } from './ColorIcons';
import { Icon } from './Icon';
import { CallBadge } from './CallBadge';
import { DiagnosticsButton } from './Diagnostics';
import { KeyHelp, useShortcuts } from './Keys';
import { ReadingPane } from './ReadingPane';
import { inInbox, PileBar } from './Piles';
import { bindMailboxReveal, ipadNative, layout, ownsEdge, paneMode, sidebarDocked, useLayout, wsMode } from '../mobile';

declare const __NATIVE_BUILD__: boolean;

const SetupWizard = lazy(() => import('./SetupWizard').then((m) => m.SetupWizard));
const Settings = lazy(() => import('./Settings').then((m) => m.Settings));
import { PanelBody, SidePanel } from './SidePanel';
import { listTitle, ThreadList } from './ThreadList';
import { useLargeTitle } from './LargeTitle';
import { syncNativeBar } from '../nativeBar';
import { around, Glass, glassOn } from '../nativeGlass';
import { ReadingFeed } from './Reading';
import { readingLabelId } from '../reading';
import { Attachments } from './Attachments';
import { startVisits } from '../catchup';

export function App() {
  const s = useApp();
  useShortcuts(s);
  // Re-render when the window crosses a layout boundary: the desktop web app has its own shell (wsMode).
  useLayout();
  const ws = wsMode();
  const unread = s.phase === 'ready' ? s.counts.INBOX ?? 0 : 0;
  const ready = s.phase === 'ready';
  useEffect(() => {
    if (!ready) return;
    preloadLazy();
    startVisits();
  }, [ready]);
  // iOS app with nativeHeader, phones: a swipe from the left edge of a list shows the Mailboxes page under it.
  const mbxPage = useLargeTitle();
  useEffect(() => {
    if (!mbxPage) return;
    return bindMailboxReveal(() => {
      const st = getState();
      return st.route.view === 'mail' && !st.route.thread && !st.sidebarOpen && !st.compose && !st.sheet && !st.selected.size && !st.searching;
    }, () => setState({ sidebarOpen: true }));
  }, [mbxPage]);
  // The list's slide (styles.css, --mbx-p) uses transforms, which would also pin fixed things inside (the piles' fan,
  // menus, the search page) to the sliding box. So they only apply while the page is open or on its way.
  const [mbxAnim, setMbxAnim] = useState(false);
  useEffect(() => {
    if (!mbxPage) return;
    setMbxAnim(true);
    const id = window.setTimeout(() => setMbxAnim(false), 480);
    return () => clearTimeout(id);
  }, [s.sidebarOpen, mbxPage]);
  useEffect(() => {
    document.title = unread ? `(${unread > 999 ? '999+' : unread}) ${config.appName}` : config.appName;
  }, [unread]);
  if (s.phase === 'boot') return <div class="center"><p>{t('app.loading')}</p></div>;
  if (s.phase === 'signin' || s.phase === 'denied') return <SignIn s={s} />;
  return (
    <div style={ipadNative() ? layoutVars() : undefined} class={`app ${inInbox(s) && (s.piles.aside.rows.length || s.piles.action.rows.length) ? 'has-pile' : ''} ${s.sidebarOpen ? 'mbx-open' : ''} ${mbxAnim ? 'mbx-anim' : ''}`}>
      <ColorSprite />
      {!ws && <Header s={s} />}
      {s.sessionExpired && (
        <div class="banner" role="alert">
          <Icon name="info" />
          <span style={{ flex: 1 }}>{t('auth.expired')}</span>
          <button class="btn sm primary" onClick={() => signInClick()}>{t('auth.button')}</button>
        </div>
      )}
      <div class="main">
        {!ws && <Rail s={s} />}
        <div class={`overlay-sidebar ${s.sidebarOpen ? 'open' : ''}`} onClick={() => setState({ sidebarOpen: false })} />
        {s.dragging === 'threads' && !s.sidebarOpen && layout() !== 'desktop' && !(sidebarDocked() && !getPrefs().sidebarCollapsed) && <div class="drag-edge" aria-hidden="true" {...drawerEdge()} />}
        {s.route.view === 'settings' ? (
          ws ? (
            <div class="card ws-card" style={layoutVars()}>
              <Sidebar s={s} />
              <div class="ws-main glass settings-card">
                <Settings s={s} section={s.route.section} index={!!s.route.index} />
              </div>
            </div>
          ) : (
            <div class="card glass settings-card">
              <Settings s={s} section={s.route.section} index={!!s.route.index} />
            </div>
          )
        ) : s.route.view === 'reading' ? (
          <PageCard s={s} page="reading" />
        ) : s.route.view === 'attachments' ? (
          <PageCard s={s} page="attachments" />
        ) : (
          <MailCard s={s} route={s.route} />
        )}
      </div>
      <PileBar s={s} />
      {/* Phones: compose floats at the bottom right, within thumb reach. */}
      <button class="compose-fab" aria-label={t('nav.compose')} title={t('nav.compose')} onClick={() => openCompose()}>
        <Icon name="pencil" />
      </button>
      {s.compose && !s.compose.popout && <Compose key={s.compose.key} s={s} c={s.compose} />}
      {s.compose?.popout && (
        <PopoutWindow title={s.compose.subject || t('compose.new')}>
          <Compose key={`pop-${s.compose.key}`} s={s} c={s.compose} />
        </PopoutWindow>
      )}
      {s.sheet && <SidePanel s={s} p={s.sheet} sheet />}
      <Toasts s={s} />
      {s.showKeys && <KeyHelp />}
    </div>
  );
}

const SETUP_ITEMS = ['configFile', 'configValid', 'clientId', 'allowed', 'php', 'htaccess', 'writable', 'openssl', 'curl'] as const;

/** First run: what's still missing in maillo-config.php or on the server, as plain yes/no items. */
function SetupChecklist() {
  const st = setup!;
  const [wizard, setWizard] = useState(false);
  // The guided setup can fill in the Client ID and accounts, when that's what's missing and the file can be written.
  const guided = (!st.checks.clientId || !st.checks.allowed) && (!st.checks.configFile || st.checks.configValid) && st.checks.writable !== false;
  if (wizard) return <SetupWizard onCancel={() => setWizard(false)} />;
  // Nothing else matters until the file exists and can be read.
  const items = SETUP_ITEMS.filter((k) => (k === 'configFile' ? true : st.checks.configFile && (k === 'configValid' || st.checks.configValid)));
  return (
    <div class="center">
      <div class="glass signin setup">
        <Brand />
        <h1>{t('setup.title')}</h1>
        <p>{t('setup.body')}</p>
        {guided && (
          <div class="setup-guided">
            <p>{t('setup.wizardHelp')}</p>
            <button class="btn primary" onClick={() => setWizard(true)}>{t('setup.wizard')}</button>
          </div>
        )}
        <ul class="setup-list">
          {items.map((k) => {
            const ok = !!st.checks[k];
            const needed = st.required.includes(k);
            const fix = k === 'configValid' && st.line ? t('setup.configValid.line', { line: st.line }) : t(`setup.${k}.fix` as StringKey);
            return (
              <li class={`${ok ? 'ok' : 'no'} ${needed ? '' : 'soft'}`}>
                <span class="mark" aria-hidden="true"><Icon name={ok ? 'tick' : needed ? 'x' : 'info'} size={15} /></span>
                <div>
                  <b>{t(`setup.${k}` as StringKey)}<span class="sr-only">: {ok ? t('setup.ok') : t('setup.missing')}</span></b>
                  {!ok && <span>{fix}</span>}
                  {!ok && <span class="tagline">{needed ? t('setup.needed') : t('setup.forFeatures')}</span>}
                </div>
              </li>
            );
          })}
        </ul>
        <DiagnosticsButton />
        <p class="setup-note">{t('setup.private')}</p>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button class={`btn ${guided ? '' : 'primary'}`} onClick={() => location.reload()}>{t('setup.again')}</button>
          <a class="btn" href="?demo">{t('auth.demo')}</a>
        </div>
      </div>
    </div>
  );
}

function SignIn({ s }: { s: AppState }) {
  if (setup && !setup.ready && !config.demo) return <SetupChecklist />;
  return (
    <div class="center">
      <div class="glass signin">
        <Brand />
        <h1>{t('auth.title')}</h1>
        {s.phase === 'denied' ? (
          <p class="err">{t('auth.notAllowed', { email: s.deniedEmail ?? '' })}</p>
        ) : configMissing && !config.demo ? (
          <p class="err" role="alert">{t('auth.configError')}</p>
        ) : !config.googleClientId && !config.demo ? (
          <p>{t('auth.missingClient')}</p>
        ) : (
          <p>{t('auth.body')}</p>
        )}
        {s.authError && <p class="err" role="alert">{s.authError}</p>}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {config.googleClientId && (
            <button class="btn primary" onClick={() => signInClick(s.phase === 'denied')}>
              {s.phase === 'denied' ? t('auth.switch') : t('auth.button')}
            </button>
          )}
          {!config.googleClientId && (
            <a class="btn" href="?demo">{t('auth.demo')}</a>
          )}
        </div>
      </div>
    </div>
  );
}

function Header({ s }: { s: AppState }) {
  // iOS app with nativeHeader, phones (LargeTitle.tsx): on the list, the bar is the list's own, as in Mail: a back
  // chevron to the mailboxes, the list's name in large type, and the account button. In a conversation the bar
  // goes, and the conversation's own (Back, newer, older) takes its place.
  const r = s.route;
  const native = useLargeTitle() && r.view === 'mail';
  const title = r.view === 'mail' && !r.thread ? listTitle(s, r) : undefined;
  const large = native && title !== undefined;
  // iOS app with nativeHeader on an iPad: a plain bar like an iPadOS navigation bar in place of the web header: the
  // sidebar button, the name of what's showing, a search field and the account button. No logo, no gradient.
  const lay = useLayout();
  const ipad = lay !== 'phone' && ipadNative();
  const ipadTitle = !ipad
    ? undefined
    : r.view === 'mail'
      ? listTitle(s, r)
      : r.view === 'settings'
        ? t('header.settings')
        : t(`nav.${r.view}` as StringKey);
  const ref = useRef<HTMLElement>(null);
  // Its height, for sliding it away while scrolling on phones.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--hh', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <>
    {/* iOS app on an iPad: the sidebar button and Compose as Liquid Glass buttons (src/nativeGlass.ts). */}
    <Glass id="side" align="center" measure={() => around(ref.current?.querySelector('.brandbox > .ib'))} items={ipad && glassOn() && !s.compose && !s.sheet && !s.sidebarOpen ? [{ id: 'side', title: t('nav.menu'), symbol: 'sidebar.left', run: toggleSidebar }] : null} />
    <Glass id="compose" align="center" measure={() => around(ref.current?.querySelector('.ipad-compose'))} items={ipad && glassOn() && !s.compose && !s.sheet && !s.sidebarOpen ? [{ id: 'compose', title: t('nav.compose'), symbol: 'square.and.pencil', run: () => openCompose() }] : null} />
    <header class={`header ${large ? 'has-lt' : ''} ${native && !large ? 'no-bar' : ''} ${ipad ? 'ipad-bar' : ''}`} ref={ref}>
      <div class="brandbox">
        <button
          class={`ib ${large ? 'nav-back' : ''}`}
          aria-label={large ? t('nav.mailboxes') : t('nav.menu')}
          title={large ? t('nav.mailboxes') : undefined}
          // Phones and narrower tablets slide the sidebar over the content; desktops and wide tablets hide or show it, and remember.
          onClick={toggleSidebar}
        >
          <Icon name={large ? 'chevLeft' : ipad ? 'sidebar' : 'menu'} size={large ? 26 : ipad ? 24 : undefined} />
        </button>
        <Brand />
        {large && <h1 class="nav-title ell">{title}</h1>}
        {ipad && <h1 class="ipad-title ell">{ipadTitle}</h1>}
      </div>
      <SearchBox s={s} />
      <div class="header-right">
        <CallBadge />
        {ipad && (
          <button class="ib ipad-compose" aria-label={t('nav.compose')} title={t('nav.compose')} onClick={() => openCompose()}>
            <Icon name="compose" size={24} />
          </button>
        )}
        <AccountMenu s={s} align="right" />
      </div>
    </header>
    </>
  );
}

/** The account button and its menu: in the header, or at the end of the desktop web sidebar's app bar. */
function AccountMenu({ s, align }: { s: AppState; align: 'left' | 'right' }) {
  const online = navigator.onLine;
  return (
    <Menu
      label={t('header.account', { email: s.me })}
      class={`avatar-btn ${online || config.demo ? '' : 'offline'} ${s.update ? 'has-update' : ''}`}
      align={align}
      hover
      button={<span aria-hidden="true"><Photo src={s.mePhoto} fallback={(s.me[0] || '?').toUpperCase()} /></span>}
    >
      {(close) => (
        <>
          <div class="pop-h acct-h">
            <span class="ell">{s.me}</span>
            <span class="acct-status">
              <span class={`glowdot ${online ? '' : 'off'}`} aria-hidden="true" />
              {config.demo ? t('header.demo') : online ? t('header.synced') : t('header.offline')}
            </span>
          </div>
          <PhoneHub close={close} />
          {s.update && (
            <a class="mi mi-update" href="#/settings/updates" onClick={close}><Icon name="download" />{t('header.update', { v: s.update.version })}<span class="update-dot" aria-hidden="true" /></a>
          )}
          <a class="mi" href="#/settings" onClick={close}><Icon name="gear" />{t('header.settings')}</a>
          <button class="mi desk-only" onClick={() => { close(); setState({ showKeys: true }); }}><Icon name="keyboard" />{t('header.help')}<span class="kbd mi-kbd" aria-hidden="true">?</span></button>
          {!config.demo && (
            <button class="mi" onClick={() => { close(); signInClick(true); }}><Icon name="user" />{t('auth.switch')}</button>
          )}
          {!config.demo && (
            <button class="mi" onClick={() => signOutClick()}><Icon name="logout" />{t('auth.signOut')}</button>
          )}
        </>
      )}
    </Menu>
  );
}

/**
 * Phones and tablets (the account menu): the side apps, Chat and Meet as large tiles, one tap from anywhere,
 * since the rail (and on phones the right-hand icons) doesn't fit; and a quick light/dark switch.
 */
function PhoneHub({ close }: { close: () => void }) {
  const [mode, setMode] = useState(getPrefs().mode);
  return (
    <div class="phone-hub">
      <div class="hub-apps" role="group" aria-label={t('nav.apps')}>
        {panelApps().map((i) => (
          <button
            class="hub-app"
            onClick={() => {
              close();
              // Phones open the app as a full-screen sheet; tablets in the side panel, over the reading pane.
              setState(layout() === 'phone' ? { sidebarOpen: false, sheet: i.id } : { sidebarOpen: false, panel: i.id });
            }}
          >
            <CIcon name={i.icon} size={28} />
            <span>{i.label}</span>
          </button>
        ))}
        <a class="hub-app" href={config.links.chat} target="_blank" rel="noopener noreferrer" onClick={close}>
          <CIcon name="chat" size={28} />
          <span>{t('nav.chat')}</span>
        </a>
        <a class="hub-app" href={config.links.meet} target="_blank" rel="noopener noreferrer" onClick={close}>
          <CIcon name="meet" size={28} />
          <span>{t('nav.meet')}</span>
        </a>
      </div>
      <div class="hub-mode">
        <Seg
          label={t('app.mode')}
          value={mode}
          onChange={(v) => { setMode(v); setPrefs({ mode: v }); }}
          options={[{ value: 'system', label: t('app.system') }, { value: 'light', label: t('app.light') }, { value: 'dark', label: t('app.dark') }]}
        />
      </div>
      <hr />
    </div>
  );
}

function Rail({ s }: { s: AppState }) {
  return (
    <nav class="rail" aria-label={t('nav.apps')}>
      <a class={`rl ${s.route.view !== 'settings' ? 'on' : ''}`} href="#/inbox" aria-current={s.route.view === 'mail' ? 'page' : undefined}>
        <span class="rl-i">
          <CIcon name="mail" size={26} />
          {(s.counts.INBOX ?? 0) > 0 && <span class="badge">{s.counts.INBOX > 99 ? '99+' : s.counts.INBOX}</span>}
        </span>
        {t('nav.mail')}
      </a>
      <a class="rl" href={config.links.chat} target="_blank" rel="noopener noreferrer">
        <span class="rl-i"><CIcon name="chat" size={26} /></span>
        {t('nav.chat')}
      </a>
      <a class="rl" href={config.links.meet} target="_blank" rel="noopener noreferrer">
        <span class="rl-i"><CIcon name="meet" size={26} /></span>
        {t('nav.meet')}
      </a>
    </nav>
  );
}

/** The Views' glyphs, white on a coloured square (workspace.css, .vbadge). */
const SMART_ICON: Record<SmartView, string> = { reply: 'reply', waiting: 'clock', people: 'user' };

const FOLDER_ICON: Record<Folder, ColorIconName> = {
  inbox: 'inbox',
  starred: 'starred',
  snoozed: 'snoozed',
  important: 'important',
  sent: 'sent',
  scheduled: 'scheduled',
  drafts: 'drafts',
  all: 'all',
  spam: 'spam',
  trash: 'trash'
};

/**
 * The mailboxes. Desktops and wide tablets: a column beside the list; phones and other tablets: a drawer.
 * iOS app with nativeHeader, on phones: a page of its own under the list, like Mail's Mailboxes (styles.css, .mbx):
 * the list's back chevron (or a swipe from the left edge) slides the list away to show it, and tapping a mailbox
 * slides that list back over it. On an iPad in the app the same sidebar takes the look of an iPadOS sidebar.
 */
function Sidebar({ s }: { s: AppState }) {
  const [more, setMore] = useState(false);
  const page = useLargeTitle();
  // The iOS app on an iPad: an iPadOS sidebar, titled Mailboxes like Mail's (styles.css).
  const lay = useLayout();
  const titled = page || (lay !== 'phone' && ipadNative());
  const ws = wsMode();
  const r = s.route;
  const active = (f: Folder) => r.view === 'mail' && r.q === undefined && !r.label && !r.smart && (r.folder ?? 'inbox') === f;
  const primary: Folder[] = ['inbox', 'starred', 'snoozed', 'important', 'sent', 'scheduled', 'drafts'];
  const secondary: Folder[] = ['all', 'spam', 'trash'];
  // The page lists every mailbox, as Mail does; the drawer and the column keep the rarer ones behind More.
  const showAll = more || page;
  // The piles' and Reading's labels have their own places, so they aren't listed with the other labels.
  const readingId = readingLabelId(s.labels);
  const pileIds = [...pileLabelIds(), ...(readingId ? [readingId] : [])];
  const readingN = readingId ? s.counts[readingId] ?? 0 : 0;
  const userLabels = s.labels
    .filter((l) => l.type === 'user' && l.labelListVisibility !== 'labelHide' && !pileIds.includes(l.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const count = (f: Folder) => (f === 'inbox' ? s.counts.INBOX : f === 'drafts' ? s.counts.DRAFT : f === 'spam' ? s.counts.SPAM : 0) ?? 0;
  // The page's own bar: Compose at the trailing end, as on Mail's Mailboxes.
  const pageOpen = page && s.sidebarOpen;
  useEffect(() => () => syncNativeBar('mailboxes', null), []);
  syncNativeBar(
    'mailboxes',
    pageOpen && !s.compose && !s.sheet ? [{ id: 'compose', title: t('nav.compose'), symbol: 'square.and.pencil', run: () => openCompose() }] : null,
    'trailing'
  );
  // Folders that conversations can be dragged onto, and what dropping there does.
  const folderDrop: Partial<Record<Folder, (ids: string[]) => void>> = {
    inbox: actions.moveToInbox,
    starred: (ids) => actions.star(ids, true),
    important: (ids) => actions.important(ids, true),
    all: actions.archive,
    spam: actions.spam,
    trash: actions.trash
  };
  const item = (f: Folder) => {
    const icon = FOLDER_ICON[f];
    const n = count(f);
    const onDrop = !active(f) ? folderDrop[f] : undefined;
    return (
      <a
        class={`nav ${active(f) ? 'on' : ''} ${onDrop && s.dragging === 'threads' ? 'drop-ok' : ''}`}
        data-ic={f}
        href={`#/${f}`}
        aria-current={active(f) ? 'page' : undefined}
        draggable={false}
        {...(onDrop ? dropZone('threads', onDrop) : {})}
      >
        <CIcon name={icon} size={24} />
        <span class="nav-t">{t(`nav.${f}`)}</span>
        {n > 0 && <span class={`nav-c ${f === 'inbox' ? '' : 'quiet'}`}>{n}</span>}
      </a>
    );
  };
  // Tapping the mailbox already shown changes no address, so the drawer (or the page) closes here.
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a.nav');
    if (a && s.sidebarOpen && a.getAttribute('href') === location.hash) setState({ sidebarOpen: false });
  };
  const compose = (e: MouseEvent) => (e.shiftKey && !isNative ? composeInWindow() : openCompose());
  const body = (
    <>
      <div class="nav-group">
        {primary.map(item)}
        {showAll ? secondary.map(item) : secondary.filter(active).map(item)}
        {!page && (
          <button class="nav" onClick={() => setMore(!more)} aria-expanded={more}>
            <Icon name={more ? 'chevUp' : 'chevDown'} />
            <span class="nav-t">{more ? t('nav.less') : t('nav.more')}</span>
          </button>
        )}
      </div>
      {/* The web app calls these Views: the Newsletters feed (Reading) and Attachments. */}
      <div class="nav-head solo">
        <span class="caps">{t(__NATIVE_BUILD__ ? 'nav.tools' : 'nav.views')}</span>
      </div>
      <div class="nav-group">
        {ws &&
          SMART_VIEWS.map((v) => {
            const on = r.view === 'mail' && r.smart === v;
            return (
              <a class={`nav ${on ? 'on' : ''}`} data-ic={`view-${v}`} href={`#/view/${v}`} aria-current={on ? 'page' : undefined} draggable={false}>
                <span class="vbadge" aria-hidden="true"><Icon name={SMART_ICON[v]} size={12} /></span>
                <span class="nav-t">{t(`view.${v}`)}</span>
              </a>
            );
          })}
        <a class={`nav ${r.view === 'reading' ? 'on' : ''}`} data-ic="reading" href="#/reading" aria-current={r.view === 'reading' ? 'page' : undefined} draggable={false}>
          {ws ? <span class="vbadge" aria-hidden="true"><Icon name="notebook" size={12} /></span> : <CIcon name="reading" size={24} />}
          <span class="nav-t">{t(__NATIVE_BUILD__ ? 'nav.reading' : 'nav.newsletters')}</span>
          {readingN > 0 && <span class="nav-c quiet">{readingN}</span>}
        </a>
        <a class={`nav ${r.view === 'attachments' ? 'on' : ''}`} data-ic="attachments" href="#/attachments" aria-current={r.view === 'attachments' ? 'page' : undefined} draggable={false}>
          {ws ? <span class="vbadge" aria-hidden="true"><Icon name="clip" size={12} /></span> : <CIcon name="attachments" size={24} />}
          <span class="nav-t">{t('nav.attachments')}</span>
        </a>
      </div>
      <div class="nav-head">
        <span class="caps">{t('nav.labels')}</span>
        <a class="ib sm" href="#/settings/labels" aria-label={t('nav.newLabel')} title={t('nav.newLabel')}>
          <Icon name="plus" />
        </a>
      </div>
      {userLabels.length > 0 && (
        <div class="nav-group">
          {userLabels.map((l) => {
            const on = r.view === 'mail' && r.label === l.id;
            const depth = l.name.split('/').length - 1;
            const n = s.counts[l.id] ?? 0;
            return (
              <a
                class={`nav ${on ? 'on' : ''} ${!on && s.dragging === 'threads' ? 'drop-ok' : ''}`}
                href={`#/label/${encodeURIComponent(l.id)}`}
                style={{ '--depth': depth }}
                aria-current={on ? 'page' : undefined}
                draggable
                onDragStart={(e) => startLabelDrag(e, l.id, labelDisplayName(l))}
                onDragEnd={endDrag}
                {...(!on ? dropZone('threads', (ids) => actions.moveTo(ids, l.id)) : {})}
              >
                <svg class="ldot" viewBox="0 0 24 24" aria-hidden="true" style={{ color: labelColor(l) }}>
                  <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h7.4a2 2 0 0 1 1.4.6l7.1 7.1a2 2 0 0 1 0 2.8l-6.6 6.6a2 2 0 0 1-2.8 0L3.6 12.9A2 2 0 0 1 3 11.5z" fill="currentColor" />
                  <circle cx="8" cy="8" r="1.7" fill="var(--surface)" />
                </svg>
                <span class="nav-t">{labelDisplayName(l)}</span>
                {n > 0 && <span class="nav-c quiet">{n}</span>}
              </a>
            );
          })}
        </div>
      )}
    </>
  );
  // Desktop web: the logo and Write, search, the mailboxes (scrolling), then the side apps and the account.
  if (ws) {
    return (
      <nav class="sidebar ws-side" aria-label={t('nav.mailboxes')}>
        <div class="ws-top">
          <Brand />
          <button class="ws-compose" aria-label={t('nav.compose')} title={`${t('nav.compose')} · ${t('compose.shiftHint')}`} onClick={compose}>
            <Icon name="pencil" size={16} />
          </button>
        </div>
        <SearchBox s={s} />
        <div class="ws-scroll" onClick={onClick}>{body}</div>
        <AppBar s={s} />
      </nav>
    );
  }
  return (
    <nav class={`sidebar ${s.sidebarOpen ? 'open' : ''} ${page ? 'mbx' : ''}`} aria-label={t('nav.mailboxes')} onClick={onClick}>
      {titled && <MailboxesTitle />}
      <button class="compose-btn" title={t('compose.shiftHint')} onClick={compose}>
        <Icon name="pencil" />
        {t('nav.compose')}
      </button>
      {body}
    </nav>
  );
}

/** Desktop web: the side apps, Chat and Meet in one glass bar at the foot of the sidebar, with the account button. */
function AppBar({ s }: { s: AppState }) {
  return (
    <div class="ws-apps glass" role="group" aria-label={t('nav.apps')}>
      {panelApps().map((i) => (
        <button
          class={`ws-app ${s.panel === i.id ? 'on' : ''}`}
          aria-label={i.label}
          title={i.label}
          aria-pressed={s.panel === i.id}
          onClick={() => setState({ panel: s.panel === i.id ? undefined : i.id })}
        >
          <CIcon name={i.icon} size={18} />
        </button>
      ))}
      <a class="ws-app" href={config.links.chat} target="_blank" rel="noopener noreferrer" aria-label={t('nav.chat')} title={t('nav.chat')}>
        <CIcon name="chat" size={18} />
      </a>
      <a class="ws-app" href={config.links.meet} target="_blank" rel="noopener noreferrer" aria-label={t('nav.meet')} title={t('nav.meet')}>
        <CIcon name="meet" size={18} />
      </a>
      <span class="ws-gap" />
      <CallBadge />
      <AccountMenu s={s} align="left" />
    </div>
  );
}

/** The Mailboxes page's title: large at the top, then small in a bar once it has scrolled away, as in iOS. */
function MailboxesTitle() {
  const ref = useRef<HTMLDivElement>(null);
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const box = ref.current?.closest<HTMLElement>('.sidebar');
    const el = ref.current?.querySelector<HTMLElement>('.mbx-large');
    if (!box || !el) return;
    const on = () => setSmall(box.scrollTop > el.offsetTop + el.offsetHeight - 8);
    on();
    box.addEventListener('scroll', on, { passive: true });
    return () => box.removeEventListener('scroll', on);
  }, []);
  return (
    <div class={`mbx-head ${small ? 'small' : ''}`} ref={ref}>
      <div class="mbx-bar" aria-hidden="true">{t('nav.mailboxes')}</div>
      <h1 class="mbx-large">{t('nav.mailboxes')}</h1>
    </div>
  );
}

function MailCard({ s, route }: { s: AppState; route: MailRoute }) {
  const prefs = getPrefs();
  const lay = useLayout();
  const pane = paneMode();
  const reading = !!route.thread;
  const showList = pane === 'right' || !reading;
  const showRead = pane === 'right' || reading;
  // Phones where the app owns the back swipe: the list stays mounted under the conversation, hidden, so the swipe
  // reveals it (mobile.ts, edgeDrag) and it comes back where it was scrolled to.
  const under = !showList && lay === 'phone' && ownsEdge();
  // Desktop web: the list always fills the glass panel; a conversation opens in a floating panel over it.
  if (wsMode()) {
    return (
      <div class={`card ws-card ${reading ? 'reading' : ''}`} style={layoutVars()}>
        <Sidebar s={s} />
        <div class={`ws-main glass ${reading ? 'peeking' : ''}`}>
          <ThreadList s={s} route={route} split={false} />
          {reading && <ReadingPane s={s} route={route} showBack />}
        </div>
        {s.panel && <Splitter col="panel" side="left" />}
        {s.panel && <SidePanel s={s} />}
      </div>
    );
  }
  return (
    <div class={`card glass ${reading ? 'reading' : ''} ${prefs.sidebarCollapsed ? 'no-sidebar' : ''}`} style={layoutVars()}>
      <Sidebar s={s} />
      {!prefs.sidebarCollapsed && lay === 'desktop' && !ipadNative() && <Splitter col="sidebar" />}
      {(showList || under) && <ThreadList s={s} route={route} split={pane === 'right'} under={!showList} />}
      {showList && showRead && pane === 'right' && <Splitter col="list" />}
      {showRead && <ReadingPane s={s} route={route} showBack={pane === 'off' || lay === 'phone'} />}
      {s.panel && lay === 'desktop' && <Splitter col="panel" side="left" />}
      {s.panel && <SidePanel s={s} />}
      <SideIcons s={s} />
    </div>
  );
}

/** Attachments or the Reading feed in place of the list and reading pane, with the same sidebar and side apps. */
function PageCard({ s, page }: { s: AppState; page: 'attachments' | 'reading' }) {
  const prefs = getPrefs();
  const lay = useLayout();
  const content = page === 'reading' ? <ReadingFeed s={s} /> : <Attachments s={s} />;
  if (wsMode()) {
    return (
      <div class="card ws-card page-card" style={layoutVars()}>
        <Sidebar s={s} />
        <div class="ws-main glass">{content}</div>
        {s.panel && <Splitter col="panel" side="left" />}
        {s.panel && <SidePanel s={s} />}
      </div>
    );
  }
  return (
    <div class={`card glass page-card ${prefs.sidebarCollapsed ? 'no-sidebar' : ''}`} style={layoutVars()}>
      <Sidebar s={s} />
      {!prefs.sidebarCollapsed && lay === 'desktop' && !ipadNative() && <Splitter col="sidebar" />}
      {content}
      {s.panel && lay === 'desktop' && <Splitter col="panel" side="left" />}
      {s.panel && <SidePanel s={s} />}
      <SideIcons s={s} />
    </div>
  );
}

type PanelId = NonNullable<AppState['panel']>;

/** The apps of the right-hand icon column (and of the phone drawer's app row). */
function panelApps(): { id: PanelId; icon: ColorIconName; label: string }[] {
  return [
    { id: 'calendar', icon: 'calendar', label: t('panel.calendar') },
    ...(config.features.stickies || config.demo ? [{ id: 'stickies' as const, icon: 'stickies' as const, label: t('panel.stickies') }] : []),
    { id: 'tasks', icon: 'tasks', label: t('panel.tasks') },
    { id: 'contacts', icon: 'contacts', label: t('panel.contacts') }
  ];
}

function SideIcons({ s }: { s: AppState }) {
  const items = panelApps();
  // Hover previews: resting on an icon while the side panel is closed shows that app in a popover.
  const [peek, setPeek] = useState<{ id: PanelId; top: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const enabled = getPrefs().sidePeek && !s.panel;
  const show = (id: PanelId, el: HTMLElement) => {
    clearTimeout(timer.current);
    if (!enabled) return;
    const top = el.getBoundingClientRect().top;
    timer.current = window.setTimeout(() => setPeek({ id, top }), peek ? 120 : 450);
  };
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeek(null), 220);
  };
  const stay = () => clearTimeout(timer.current);
  useEffect(() => {
    if (!enabled) setPeek(null);
  }, [enabled]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!peek) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setPeek(null);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [!!peek]);
  const name = peek ? items.find((i) => i.id === peek.id)?.label ?? '' : '';
  return (
    <div class="side-icons">
      {items.map((i) => (
        <button
          class={`sp ${s.panel === i.id ? 'on' : ''} ${peek?.id === i.id ? 'peeking' : ''}`}
          aria-label={i.label}
          title={enabled ? undefined : i.label}
          aria-pressed={s.panel === i.id}
          // A mouse, trackpad or pen only: a finger's tap on a touch screen also "enters" the button.
          onPointerEnter={(e) => e.pointerType !== 'touch' && show(i.id, e.currentTarget)}
          onPointerLeave={(e) => e.pointerType !== 'touch' && hide()}
          onClick={() => {
            clearTimeout(timer.current);
            setPeek(null);
            setState({ panel: s.panel === i.id ? undefined : i.id });
          }}
        >
          <CIcon name={i.icon} size={20} />
        </button>
      ))}
      {peek && (
        <div
          class="peek"
          key={peek.id}
          role="dialog"
          aria-label={name}
          style={{ '--peek-top': `${peek.top}px` }}
          onMouseEnter={stay}
          onMouseLeave={hide}
        >
          <div class="peek-head">
            <span>{name}</span>
            <button
              class="ib sm"
              aria-label={t('panel.pin', { name })}
              title={t('panel.pin', { name })}
              onClick={() => {
                setPeek(null);
                setState({ panel: peek.id });
              }}
            >
              <Icon name="pin" size={16} />
            </button>
          </div>
          <div class="panel-body peek-body">
            <PanelBody s={s} p={peek.id} />
          </div>
        </div>
      )}
    </div>
  );
}

function Toasts({ s }: { s: AppState }) {
  return (
    <div class="toasts" role="status" aria-live="polite">
      {s.toasts.map((x) => (
        <div class="toast" key={x.id}>
          <span>{x.text}</span>
          {x.action && (
            <button class="act" onClick={() => { dismissToast(x.id); x.action!.run(); }}>
              {x.action.label}
            </button>
          )}
          <button class="x" aria-label={t('toast.dismiss')} onClick={() => dismissToast(x.id)}>
            <Icon name="x" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function backToList(route: MailRoute) {
  go(listHash(route));
}

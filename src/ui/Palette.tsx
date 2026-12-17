import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import './palette.css';
import { aiActionsOn } from '../ai';
import { t, type StringKey } from '../i18n';
import { labelDisplayName } from '../model';
import { setPrefs } from '../prefs';
import { FOLDERS, go, SMART_VIEWS } from '../route';
import { actions, defaultReplyMode, openCompose, PILES, pileOf, setState, targetIds, type AppState } from '../store';
import { THEMES } from '../theme';
import { panelApps } from './AppButtons';
import { requestSummary } from './AiSummary';
import { openBarMenu } from './BarItems';
import { CIcon, type ColorIconName } from './ColorIcons';
import { Icon } from './Icon';
import { archiveNow, FIND_KEY, focusSearch, lastMessage, toggleStar } from './Keys';

// Desktop web: ⌘K (Ctrl+K) opens this palette. Type to find any action, place, label, side app or setting; Enter runs
// it. With no match, Enter searches the mail for what was typed. Opened and closed with s.showPalette.

type Group = 'conversation' | 'create' | 'goto' | 'views' | 'labels' | 'apps' | 'settings' | 'search';

interface Command {
  id: string;
  label: string;
  group: Group;
  /** A coloured icon (ColorIcons.tsx), or an outline one (Icon.tsx) when it starts with "i:". */
  icon: ColorIconName | `i:${string}`;
  key?: string;
  /** Other words it answers to. */
  also?: string;
  run: () => void;
}

const SMART_ICON = { reply: 'i:reply', waiting: 'i:clock', people: 'i:user' } as const;

/** Lower case, without accents, so "repondre" finds "Répondre". */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function commands(s: AppState): Command[] {
  const out: Command[] = [];
  const open = s.route.view === 'mail' ? s.open : undefined;
  const ids = s.route.view === 'mail' ? targetIds() : [];
  const last = lastMessage(s);

  // The open (or selected) conversation first: that's what you most likely came for.
  if (ids.length) {
    const pile = open && !s.selected.size ? pileOf(open.labelIds) : undefined;
    out.push(
      { id: 'archive', group: 'conversation', icon: 'archive', label: t('act.archive'), key: 'E', run: archiveNow },
      ...(last
        ? ([
            { id: 'reply', group: 'conversation', icon: 'reply', label: t('act.reply'), key: 'R', run: () => openCompose(defaultReplyMode(last), last) },
            { id: 'replyAll', group: 'conversation', icon: 'replyAll', label: t('act.replyAll'), key: 'A', run: () => openCompose('replyAll', last) },
            { id: 'forward', group: 'conversation', icon: 'forward', label: t('act.forward'), key: 'F', run: () => openCompose('forward', last) }
          ] as Command[])
        : []),
      ...PILES.map(
        (p): Command =>
          pile === p
            ? { id: `unpin-${p}`, group: 'conversation', icon: p, label: t(`act.unpin.${p}` as StringKey), key: p === 'aside' ? 'P' : 'T', run: () => actions.unpin(ids, true) }
            : { id: `pin-${p}`, group: 'conversation', icon: p, label: t(`act.pin.${p}` as StringKey), key: p === 'aside' ? 'P' : 'T', run: () => actions.pin(p, ids) }
      ),
      { id: 'star', group: 'conversation', icon: 'starred', label: t('keys.star'), key: 'S', run: toggleStar },
      { id: 'unread', group: 'conversation', icon: 'unread', label: t('act.markUnread'), key: '⇧ U', run: () => actions.read(ids, false) },
      { id: 'move', group: 'conversation', icon: 'move', label: t('act.moveTo'), key: 'V', run: () => later(() => openBarMenu(open ? 'thread' : 'bulk', t('act.moveTo'))) },
      { id: 'label', group: 'conversation', icon: 'label', label: t('act.labelAs'), key: 'L', run: () => later(() => openBarMenu(open ? 'thread' : 'bulk', t('act.labelAs'))) },
      { id: 'trash', group: 'conversation', icon: 'trash', label: t('act.delete'), key: '#', run: () => actions.trash(ids) },
      { id: 'spam', group: 'conversation', icon: 'spam', label: t('act.spam'), key: '!', run: () => actions.spam(ids) }
    );
    if (open && aiActionsOn() && !open.loading && !open.error) {
      const msgs = open.messages.filter((m) => !m.labelIds.includes('DRAFT'));
      const me = s.sendAs.find((x) => x.isDefault) ?? s.sendAs.find((x) => x.sendAsEmail === s.me);
      if (msgs.length)
        out.splice(1, 0, { id: 'summarize', group: 'conversation', icon: 'ai-summarize', label: t('palette.summarize'), run: () => requestSummary(open.id, msgs, { name: me?.displayName ?? '', email: s.me }) });
    }
  }

  out.push({ id: 'compose', group: 'create', icon: 'i:compose', label: t('palette.compose'), key: 'C', run: () => openCompose() });

  const G: Partial<Record<string, string>> = { inbox: 'G I', starred: 'G S', sent: 'G T', drafts: 'G D' };
  for (const f of FOLDERS) out.push({ id: `go-${f}`, group: 'goto', icon: f, label: t(`nav.${f}` as StringKey), key: G[f], run: () => go(`#/${f}`) });
  for (const p of PILES) {
    const labelId = s.piles[p].labelId;
    if (labelId) out.push({ id: `go-pile-${p}`, group: 'goto', icon: p, label: t(`pile.${p}.viewAll` as StringKey), also: t(`pile.${p}.title` as StringKey), run: () => go(`#/label/${encodeURIComponent(labelId)}`) });
  }

  for (const v of SMART_VIEWS) out.push({ id: `view-${v}`, group: 'views', icon: SMART_ICON[v], label: t(`view.${v}` as StringKey), run: () => go(`#/view/${v}`) });
  out.push(
    { id: 'view-newsletters', group: 'views', icon: 'reading', label: t('nav.newsletters'), also: t('nav.reading'), run: () => go('#/reading') },
    { id: 'view-attachments', group: 'views', icon: 'attachments', label: t('nav.attachments'), key: 'G A', run: () => go('#/attachments') }
  );

  const pileIds = PILES.map((p) => s.piles[p].labelId);
  for (const l of s.labels) {
    if (l.type !== 'user' || pileIds.includes(l.id)) continue;
    out.push({ id: `label-${l.id}`, group: 'labels', icon: 'i:tag', label: labelDisplayName(l), run: () => go(`#/label/${encodeURIComponent(l.id)}`) });
  }

  for (const a of panelApps()) {
    const on = s.panel === a.id;
    out.push({ id: `app-${a.id}`, group: 'apps', icon: a.icon, label: t(on ? 'panel.close' : 'panel.open', { name: a.label }), run: () => setState({ panel: on ? undefined : a.id }) });
  }

  out.push({ id: 'settings', group: 'settings', icon: 'settings', label: t('palette.settings'), run: () => go('#/settings') });
  for (const th of THEMES)
    out.push({ id: `theme-${th.id}`, group: 'settings', icon: 'i:sun', label: t('palette.theme', { name: t(`theme.${th.id}` as StringKey) }), run: () => setPrefs({ theme: th.id }) });
  for (const m of ['light', 'dark', 'system'] as const)
    out.push({ id: `mode-${m}`, group: 'settings', icon: 'i:sun', label: t('palette.mode', { name: t(`app.${m}` as StringKey) }), run: () => setPrefs({ mode: m }) });
  out.push({ id: 'keys', group: 'settings', icon: 'i:keyboard', label: t('header.help'), key: '?', run: () => setState({ showKeys: true }) });
  return out;
}

/** Menus that open from the toolbar need the palette gone first, or its closing click would shut them. */
const later = (f: () => void) => requestAnimationFrame(() => requestAnimationFrame(f));

function matches(c: Command, words: string[]): boolean {
  const hay = fold(`${c.label} ${c.also ?? ''}`);
  return words.every((w) => hay.includes(w));
}

/** Better first: the label starts with the query, then a word of it does, then anything else. */
function rank(c: Command, q: string): number {
  const l = fold(c.label);
  return l.startsWith(q) ? 0 : l.includes(` ${q}`) ? 1 : 2;
}

export function Palette({ s }: { s: AppState }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const all = useMemo(() => commands(s), [s.open, s.selected, s.labels, s.panel, s.piles, s.route]);

  const query = fold(q.trim());
  const words = query.split(/\s+/).filter(Boolean);
  const found = words.length ? all.filter((c) => matches(c, words)).sort((a, b) => rank(a, query) - rank(b, query)) : all;
  const items: Command[] = q.trim()
    ? [...found.slice(0, 40), { id: 'search', group: 'search', icon: 'i:search', label: t('palette.searchFor', { q: q.trim() }), run: () => go(`#/search/${encodeURIComponent(q.trim())}`) }]
    : found;

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    list.current?.querySelector('.pal-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [at, q]);

  const close = () => setState({ showPalette: false });
  const pick = (c: Command | undefined) => {
    if (!c) return;
    close();
    c.run();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) {
      e.preventDefault();
      setAt((i) => (i + 1) % items.length);
    } else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) {
      e.preventDefault();
      setAt((i) => (i - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(items[at]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  let prev: Group | undefined;
  return (
    <div class="pal-scrim" onClick={close}>
      <div class="pal" role="dialog" aria-modal="true" aria-label={t('palette.label')} onClick={(e) => e.stopPropagation()}>
        <div class="pal-in">
          <Icon name="search" size={18} />
          <input
            ref={input}
            value={q}
            onInput={(e) => setQ((e.target as HTMLInputElement).value)}
            onKeyDown={onKey}
            placeholder={t('palette.placeholder')}
            aria-label={t('palette.placeholder')}
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-list"
            aria-activedescendant={items[at] ? `pal-${items[at].id}` : undefined}
            spellcheck={false}
            autocomplete="off"
          />
          <span class="kbd">Esc</span>
        </div>
        <div class="pal-list" id="pal-list" role="listbox" ref={list}>
          {items.map((c, i) => {
            const head = !words.length && c.group !== prev;
            prev = c.group;
            return (
              <>
                {head && <div class="pal-group" role="presentation">{t(`palette.group.${c.group}` as StringKey)}</div>}
                <div
                  id={`pal-${c.id}`}
                  role="option"
                  aria-selected={i === at}
                  class={`pal-item ${i === at ? 'on' : ''}`}
                  onMouseMove={() => i !== at && setAt(i)}
                  onClick={() => pick(c)}
                >
                  <span class="pal-ic">{c.icon.startsWith('i:') ? <Icon name={c.icon.slice(2)} size={17} /> : <CIcon name={c.icon as ColorIconName} size={18} />}</span>
                  <span class="pal-name">{c.label}</span>
                  {words.length > 0 && c.group !== 'search' && <span class="pal-g">{t(`palette.group.${c.group}` as StringKey)}</span>}
                  {c.key && <span class="kbd">{c.key}</span>}
                </div>
              </>
            );
          })}
        </div>
        <div class="pal-foot">
          <span><span class="kbd">↑</span><span class="kbd">↓</span> {t('palette.hint.move')}</span>
          <span><span class="kbd">↵</span> {t('palette.hint.run')}</span>
          <button class="pal-link" onClick={() => { close(); focusSearch(); }}>{t('palette.hint.search')} <span class="kbd">{FIND_KEY}</span></button>
        </div>
      </div>
    </div>
  );
}

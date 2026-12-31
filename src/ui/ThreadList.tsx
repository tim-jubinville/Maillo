import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useNarrow, wsMode } from '../mobile';
import { LargeTitle, openSearch, useLargeTitle } from './LargeTitle';
import type { ListFilter } from '../model';
import { t, type StringKey } from '../i18n';
import { dayGroup, labelColor, labelDisplayName, listDate, SYSTEM_LABELS, type ThreadRow } from '../model';
import { dismissNudgeUndo, onVisits, rowNudge } from '../catchup';
import { getPrefs, type Prefs } from '../prefs';
import { dropZone, endDrag, startThreadDrag } from '../dnd';
import { CATEGORIES, go, listHash, type MailRoute } from '../route';
import { setState, actions, closeThread, fillList, getState, inTrash, loadList, openCompose, setListFilter, pileOf, PILES, nextPage, openRow, prevPage, refresh, selectAll, clickSelect, type AppState } from '../store';
import { Avatar, Ribbon } from './common';
import { BarButtons, fitItems, MoreMenu, useWidth, type BarItem } from './BarItems';
import { InboxZero, type EmptyArt } from './InboxZero';
import { CatchUpIcon, InboxTop } from './InboxTop';
import { ActIcon, CIcon, type ColorIconName } from './ColorIcons';
import { Icon } from './Icon';
import { AppButtons } from './AppButtons';
import { CAT_ICON, LabelList, LabelMenu, MoveList, MoveMenu } from './Menus';
import { nativeBarItems, nativeBarsOn, syncNativeBar } from '../nativeBar';
import { Glass, glassOn } from '../nativeGlass';
import type { Item } from '../nativeMenu';
import { PILE_ICON } from './Piles';
import { useVirtualRows } from './virtual';
import { useListTouch } from './listTouch';

/** Scrolls the list so a conversation is visible, even when its row isn't rendered (the list only renders rows on screen). */
let revealer: ((id: string) => void) | null = null;

export function revealRow(id: string) {
  if (revealer) revealer(id);
  else document.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

// First guesses at row heights (line or card layout, by density), corrected as rows are measured.
const ROW_ESTIMATE = { line: { compact: 33, normal: 45 }, card: { compact: 39, normal: 92 } };

/** A date heading in the list ("Today", "Yesterday"…), and how many conversations sit under it. */
interface DaySep { sep: string; label: string; n: number }

/**
 * Desktop web: the list's rows with a date heading before each day group, as long as the rows are newest first
 * (a list in another order would repeat headings).
 */
function withDaySeps(rows: ThreadRow[]): (ThreadRow | DaySep)[] {
  if (!wsMode() || rows.length < 2) return rows;
  for (let i = 1; i < rows.length; i++) if (rows[i].date.getTime() > rows[i - 1].date.getTime() + 60_000) return rows;
  const now = new Date();
  const out: (ThreadRow | DaySep)[] = [];
  let head: DaySep | undefined;
  for (const r of rows) {
    const g = dayGroup(r.date, now);
    if (!head || head.sep !== `sep:${g.key}`) out.push((head = { sep: `sep:${g.key}`, label: g.label, n: 0 }));
    head.n++;
    out.push(r);
  }
  return out;
}

/** The list's name: the folder, the label or "Search results". */
export function listTitle(s: AppState, route: MailRoute): string {
  return route.q !== undefined
    ? t('search.results')
    : route.label
      ? s.labels.find((l) => l.id === route.label)?.name ?? ''
      : route.smart
        ? t(`view.${route.smart}` as StringKey)
        : t(`nav.${route.folder ?? 'inbox'}` as StringKey);
}

const FILTER_SYMBOL: Record<ListFilter, string> = { all: 'tray', unread: 'envelope.badge', starred: 'star' };

export function ThreadList({ s, route, split, under }: { s: AppState; route: MailRoute; split: boolean; under?: boolean }) {
  const prefs = getPrefs();
  const rows = s.list.rows;
  const ids = rows.map((r) => r.id);
  const sel = [...s.selected];
  const all = ids.length > 0 && sel.length === ids.length;
  const folder = route.folder;
  const title = listTitle(s, route);
  const showTabs = folder === 'inbox' && route.q === undefined && !route.label && prefs.tabs;
  const start = s.list.page * prefs.pageSize;
  const compact = prefs.density === 'compact';
  const addChip = (token: string) => {
    const q = route.q ?? '';
    const next = q.includes(token) ? q.replace(token, '').replace(/\s+/g, ' ').trim() : `${q} ${token}`.trim();
    go(`#/search/${encodeURIComponent(next)}`);
  };
  // Slide the list in from the side of the category tab that was picked.
  const catIndex = showTabs ? CATEGORIES.indexOf(route.category) : -1;
  const lastCat = useRef(catIndex);
  const slide = useRef('');
  if (catIndex !== lastCat.current) {
    slide.current = catIndex >= 0 && lastCat.current >= 0 ? (catIndex > lastCat.current ? 'from-right' : 'from-left') : '';
    lastCat.current = catIndex;
  }
  // Reminders dismissed here or on another device.
  const [nudges, bumpNudges] = useState(0);
  useEffect(() => onVisits((why) => why !== 'ai' && bumpNudges((n) => n + 1)), []);
  const rowsKey = `${s.list.key}|${s.list.loading && !rows.length ? 'loading' : 'ready'}`;
  const scroller = useRef<HTMLDivElement>(null);
  // Rows that stay rendered even off screen: keyboard focus, the open one, and the one being dragged.
  const focusWithin = useRef<string | undefined>(undefined);
  const dragFrom = useRef<string | undefined>(undefined);
  const keep = new Set([s.focusId, s.open?.id, focusWithin.current, s.dragging ? dragFrom.current : undefined].filter((x): x is string => !!x));
  const ptr = useRef<HTMLDivElement>(null);
  useListTouch(scroller, ptr, rowsKey);
  // What the list shows, in order: the rows, with date headings between them on desktop web.
  const items = withDaySeps(rows);
  const itemIds = items.map((x) => ('sep' in x ? x.sep : x.id));
  const posOf = new Map(ids.map((id, i) => [id, i + 1]));
  const today = new Date().toDateString();
  const v = useVirtualRows(itemIds, ROW_ESTIMATE[split ? 'card' : 'line'][compact ? 'compact' : 'normal'], scroller, keep);
  useEffect(() => {
    revealer = (id) => {
      const i = itemIds.indexOf(id);
      // The first conversation of a day: bring its heading into view with it.
      v.reveal(i);
      if (i > 0 && 'sep' in items[i - 1]) v.reveal(i - 1);
    };
    return () => {
      revealer = null;
    };
  });

  // Scrolled down to where the list isn't read yet.
  const more = !!s.list.rest && v.last >= items.length - 2;
  useEffect(() => {
    if (more) fillList();
  }, [more, rows.length, s.list.rest, s.list.key, s.list.loading]);

  const extras = (
    <>
      {showTabs && (
        <div class="tabs" role="tablist" aria-label={t('cat.label')}>
          {CATEGORIES.map((c) => {
            const on = route.category === c;
            const n = s.catNew[c] ?? 0;
            const name = t(`cat.${c}` as StringKey);
            const fresh = c !== 'primary' && n > 0;
            const label = fresh ? `${name}, ${t('cat.new', { n })}` : name;
            return (
              <button
                role="tab"
                aria-selected={on}
                aria-label={label}
                title={on ? undefined : label}
                class={`tab tab-${c} ${on ? "on" : ""} ${s.dragging === 'threads' && !on ? 'drop-ok' : ''}`}
                onClick={() => go(listHash({ ...route, category: c, thread: undefined }))}
                {...(!on ? dropZone('threads', (ids) => actions.moveCategory(ids, c)) : {})}
              >
                <span class="tab-ic">
                  <CIcon name={CAT_ICON[c]} size={20} />
                </span>
                {on && <span aria-hidden="true">{name}</span>}
                {fresh && !on && <span class="tab-n" aria-hidden="true">{n > 99 ? '99+' : n}</span>}
              </button>
            );
          })}
        </div>
      )}

      {folder === 'inbox' && route.q === undefined && !route.label && (!showTabs || route.category === 'primary') && <InboxTop s={s} />}

      {route.q !== undefined && (
        <div class="chips">
          {[
            ['has:attachment', t('search.hasAttachment'), 'clip'],
            ['is:unread', t('search.unread'), ''],
            ['newer_than:7d', t('search.lastWeek'), ''],
            ['from:me', t('search.fromMe'), ''],
            ['-filename:ics', t('search.excludeCalendar'), '']
          ].map(([token, label, icon]) => (
            <button class={`chip ${route.q!.includes(token) ? 'on' : ''}`} aria-pressed={route.q!.includes(token)} onClick={() => addChip(token)}>
              {icon && <Icon name={icon} size={14} />}
              {label}
            </button>
          ))}
        </div>
      )}
    </>
  );
  // iOS app with nativeHeader, phones: the title, a search field and the tabs scroll with the conversations (LargeTitle.tsx).
  const large = useLargeTitle();
  // iOS app with nativeBars, phones: Compose is a button in a native toolbar at the bottom right, as under Mail's list
  // (in place of the floating button). It steps aside for the selection's bar and for an open conversation's.
  const narrow = useNarrow();
  useEffect(() => () => syncNativeBar('list', null), []);
  // Like the bar under Mail's list: the filter (all, unread, starred) on the left, a search field, and Compose.
  const filter = s.listFilter;
  const filterItem = (f: ListFilter) => ({ id: `filter:${f}`, title: t(`filter.${f}`), symbol: FILTER_SYMBOL[f], checked: filter === f, run: () => setListFilter(f) });
  syncNativeBar(
    'list',
    nativeBarsOn() && narrow && !sel.length && !route.thread && !s.compose && !s.sheet && !s.searching
      ? [
          {
            id: 'filter',
            title: t('filter.label'),
            symbol: filter === 'all' ? 'line.3.horizontal.decrease' : 'line.3.horizontal.decrease.circle.fill',
            checked: filter !== 'all',
            children: [{ id: 'filters', title: '', inline: true, children: (['all', 'unread', 'starred'] as const).map(filterItem) }]
          },
          { id: 'search', title: t('search.placeholder'), symbol: 'magnifyingglass', kind: 'search', run: openSearch },
          { id: 'compose', title: t('nav.compose'), symbol: 'square.and.pencil', run: () => openCompose() }
        ]
      : null,
    'spread'
  );
  const range = rows.length ? t('list.range', { from: start + 1, to: start + rows.length + (s.list.rest ?? 0) }) : '';

  return (
    <section inert={under} aria-hidden={under} class={`listcol ${under ? 'under' : ''} ${split ? 'split' : 'full'} ${s.selected.size ? 'selecting' : ''}`} aria-label={t('list.label')}>
      <div class="listhead">
      <ListRibbon s={s} route={route} sel={sel} all={all} title={title} joined={split && !!s.open && !!route.thread} range={range} />

      {!large && extras}
      </div>

      <div class="ptr" ref={ptr} aria-hidden="true"><span><Icon name="refresh" size={18} /></span></div>
      <div
        class={`rows ${showTabs ? `in ${slide.current}` : ''}`}
        role="list"
        aria-label={title}
        key={rowsKey}
        ref={scroller}
        // Beside an open conversation, clicking the list's empty space closes it.
        onClick={(e) => {
          if (split && route.thread && !(e.target as Element).closest('.row, button, a, input, .chip')) closeThread();
        }}
        onFocusIn={(e) => (focusWithin.current = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id)}
        onFocusOut={() => (focusWithin.current = undefined)}
      >
        {large && (
          <LargeTitle
            scroller={scroller}
            // With nativeBars the search field is in the bar at the bottom, as in Mail (and the filter beside it).
            search={!nativeBarsOn()}
            aside={
              // Pages, only when there's more than one.
              (s.list.page > 0 || !!s.list.next) && <span class="lt-pager">
                <span class="range">{range}</span>
                <button class="ib" aria-label={t('list.newer')} title={t('list.newer')} disabled={s.list.page === 0} onClick={prevPage}><Icon name="chevLeft" /></button>
                <button class="ib" aria-label={t('list.older')} title={t('list.older')} disabled={!s.list.next} onClick={nextPage}><Icon name="chevRight" /></button>
              </span>
            }
          >
            {s.listFilter !== 'all' && (
              <div class="lt-filter">
                <span>{t('filter.on', { name: t(`filter.${s.listFilter}`) })}</span>
                <button type="button" class="chip" onClick={() => setListFilter('all')}>{t('filter.clear')}</button>
              </div>
            )}
            {extras}
          </LargeTitle>
        )}
        {s.list.loading && !rows.length && Array.from({ length: 6 }, () => <div class="skeleton" />)}
        {s.list.error && !rows.length && (
          <div class="empty">
            <b>{t('list.loadError')}</b>
            <span>{s.list.error}</span>
            <button class="btn sm" onClick={() => loadList(true)}>{t('list.retry')}</button>
          </div>
        )}
        {!s.list.loading && !s.list.error && !rows.length && <EmptyList s={s} route={route} title={title} showTabs={showTabs} />}
        {rows.length > 0 && (
          <div class="vspace" role="none" style={{ height: `${v.total}px` }}>
            {v.indexes.map((i) => {
              const x = items[i];
              if ('sep' in x)
                return (
                  <div key={x.sep} class="day-sep" role="presentation" data-id={x.sep} ref={v.measure} style={{ transform: `translateY(${v.top(i)}px)` }}>
                    <span>{x.label}</span>
                    <span class="day-sep-n">{x.n}</span>
                  </div>
                );
              return (
              <Row
                key={x.id}
                s={s}
                r={x}
                route={route}
                compact={compact}
                split={split}
                pos={posOf.get(x.id)!}
                size={rows.length}
                top={v.top(i)}
                prefs={prefs}
                nudges={nudges}
                today={today}
                floating={wsMode()}
                measure={v.measure}
                onDragFrom={(id) => (dragFrom.current = id)}
              />
              );
            })}
          </div>
        )}
        {rows.length > 0 && !!s.list.rest && Array.from({ length: Math.min(3, s.list.rest) }, () => <div class="skeleton" />)}
      </div>
      {wsMode() && <KeyHints />}
    </section>
  );
}

/**
 * An empty list, said for what it is: the Inbox emptied, nothing unread or starred (a filter, or the Starred folder),
 * no search results, or an empty folder, each with its own picture. A filter that hides everything offers Show all.
 */
function EmptyList({ s, route, title, showTabs }: { s: AppState; route: MailRoute; title: string; showTabs: boolean }) {
  const filter = s.listFilter;
  const search = route.q !== undefined;
  const inbox = route.folder === 'inbox' && !search && !route.label && !route.smart;
  const cat = inbox && showTabs && route.category !== 'primary' ? t(`cat.${route.category}` as StringKey) : '';
  // Where the list is, for "Nothing unread in Updates": the category tab or the folder or label (the Inbox needs no name).
  const where = cat || (inbox ? '' : title);
  const starred = filter === 'starred' || (route.folder === 'starred' && !search && !route.label && !route.smart);
  let art: EmptyArt;
  let head: string;
  let sub: string;
  if (search) {
    art = 'search';
    head = t('list.emptySearchTitle');
    sub = t('list.emptySearch');
  } else if (filter === 'unread') {
    art = 'unread';
    head = where ? t('empty.unreadIn', { name: where }) : t('empty.unread');
    sub = where ? t('empty.unreadSubIn', { name: where }) : t('empty.unreadSub');
  } else if (starred) {
    art = 'starred';
    head = where && route.folder !== 'starred' ? t('empty.starredIn', { name: where }) : t('empty.starred');
    sub = t('empty.starredSub');
  } else if (inbox) {
    art = 'inbox';
    head = cat ? t('zero.cat', { name: cat }) : t('zero.title');
    sub = t('zero.sub');
  } else {
    art = 'folder';
    head = t('list.empty');
    sub = t('list.emptyFolder', { name: title });
  }
  return (
    <InboxZero
      art={art}
      title={head}
      sub={sub}
      // Confetti only for the Inbox itself emptied by the user's own action.
      celebrate={art === 'inbox' && s.celebrate === s.list.key}
      action={filter !== 'all' ? { label: t('filter.clear'), run: () => setListFilter('all') } : undefined}
    />
  );
}

/**
 * Desktop web: the Inbox's ways of looking at it, on the title line as one segmented control: everything,
 * unread, Needs reply, From people, then Gmail's categories when they're on.
 */
function TitleTabs({ s, route }: { s: AppState; route: MailRoute }) {
  const inbox = route.q === undefined && !route.label && !route.smart && route.folder === 'inbox';
  if (!inbox && route.smart !== 'reply' && route.smart !== 'people') return null;
  const filter = s.listFilter;
  const toInbox = (category: MailRoute['category'], f: ListFilter) => {
    if (inbox && route.category === category) return setListFilter(f);
    setState({ listFilter: f });
    go(listHash({ view: 'mail', folder: 'inbox', category }));
  };
  const toView = (v: 'reply' | 'people') => {
    if (filter !== 'all') setState({ listFilter: 'all' });
    go(`#/view/${v}`);
  };
  const items: { id: string; label: string; on: boolean; n?: number; run: () => void }[] = [
    { id: 'all', label: t('seg.all'), on: inbox && route.category === 'primary' && filter === 'all', run: () => toInbox('primary', 'all') },
    { id: 'unread', label: t('seg.unread'), on: inbox && route.category === 'primary' && filter === 'unread', run: () => toInbox('primary', 'unread') },
    { id: 'reply', label: t('view.reply'), on: route.smart === 'reply', run: () => toView('reply') },
    { id: 'people', label: t('view.people'), on: route.smart === 'people', run: () => toView('people') },
    ...(getPrefs().tabs
      ? CATEGORIES.filter((c) => c !== 'primary').map((c) => ({
          id: c,
          label: t(`cat.${c}` as StringKey),
          on: inbox && route.category === c,
          n: s.catNew[c] ?? 0,
          run: () => toInbox(c, 'all')
        }))
      : [])
  ];
  return (
    <div class="title-tabs" role="tablist" aria-label={t('seg.label')}>
      {items.map((i) => (
        <button role="tab" aria-selected={i.on} class={`tt ${i.on ? 'on' : ''}`} onClick={i.run}>
          {i.label}
          {!!i.n && !i.on && <span class="tt-n">{i.n > 99 ? '99+' : i.n}</span>}
        </button>
      ))}
    </div>
  );
}

/** Desktop web: the main shortcuts, quietly along the foot of the list. */
function KeyHints() {
  const hints: [string[], StringKey][] = [
    [['J', 'K'], 'hint.move'],
    [['E'], 'hint.archive'],
    [['R'], 'hint.reply'],
    [['T'], 'hint.action'],
    [['P'], 'hint.aside'],
    [['?'], 'hint.all']
  ];
  return (
    <div class="key-hints" aria-hidden="true">
      {hints.map(([keys, label]) => (
        <span>
          {keys.map((k) => <span class="kbd">{k}</span>)} {t(label)}
        </span>
      ))}
    </div>
  );
}

interface RowProps {
  s: AppState;
  r: ThreadRow;
  route: MailRoute;
  compact: boolean;
  split: boolean;
  pos: number;
  size: number;
  top: number;
  prefs: Prefs;
  /** Goes up when a reply reminder is dismissed or brought back. */
  nudges: number;
  /** Dates are written differently once the day has changed. */
  today: string;
  /** Desktop web: the open conversation floats over the list. */
  floating: boolean;
  measure: (el: HTMLElement | null) => void;
  onDragFrom: (id: string) => void;
}

/** What a row shows of the app's state, besides its own conversation. */
const ROW_STATE = ['labels', 'notes', 'dragging', 'contactPhotos', 'mePhoto', 'me', 'meName', 'sendAs'] as const;
const ROW_PROPS = ['r', 'compact', 'split', 'pos', 'size', 'top', 'prefs', 'nudges', 'today', 'floating'] as const;

/**
 * Whether a row would come out the same. The app draws again on every change (each key typed in a message, each
 * step down the list), and most of those concern one row or none.
 */
function sameRow(a: RowProps, b: RowProps): boolean {
  const id = b.r.id;
  return (
    ROW_PROPS.every((k) => a[k] === b[k]) &&
    ROW_STATE.every((k) => a.s[k] === b.s[k]) &&
    a.route.folder === b.route.folder &&
    a.route.label === b.route.label &&
    a.s.selected.has(id) === b.s.selected.has(id) &&
    (a.s.focusId === id) === (b.s.focusId === id) &&
    (a.s.open?.id === id) === (b.s.open?.id === id)
  );
}

// Anything read from `s` or `route` here must be compared in sameRow; what's needed on a click comes from getState().
const Row = memo(function Row({ s, r, route, compact, split, pos, size, top, floating, measure, onDragFrom }: RowProps) {
  const checked = s.selected.has(r.id);
  // The open conversation stays marked: beside the list, or (desktop web) in the panel floating over it.
  const open = s.open?.id === r.id && (split || floating);
  const focus = s.focusId === r.id;
  const labels = s.labels.filter((l) => r.labelIds.includes(l.id) && !SYSTEM_LABELS.has(l.id) && l.id !== route.label && l.type === 'user');
  const sentView = route.folder === 'sent' || route.folder === 'scheduled' || (route.folder === 'drafts' && r.count <= 1);
  const who = sentView && r.lastFromMe
    ? `${t('compose.to')}: ${r.recipients.map((a) => a.name || a.email).join(', ')}`
    : r.senders.slice(-3).map((x) => x.name).join(', ');
  const nudge = rowNudge(r, route.folder);
  const hasNote = !!s.notes[r.id];
  const pile = pileOf(r.labelIds);
  const trashed = inTrash(r.labelIds);
  const canAside = !r.labelIds.includes('SPAM') && !trashed && !(r.hasDraft && r.count <= 1 && !r.labelIds.includes('INBOX'));
  const line = !split;
  const cls = ['row', line ? 'line' : '', compact ? 'compact' : '', r.unread ? 'unread' : '', checked ? 'chk' : open ? 'sel' : '', focus ? 'focus' : '', line && nudge > 0 ? 'nudged' : ''].join(' ');
  return (
    <div
      class={`${cls} ${s.dragging === 'label' ? 'drop-ok' : ''}`}
      role="listitem"
      aria-posinset={pos}
      aria-setsize={size}
      data-id={r.id}
      ref={measure}
      style={{ transform: `translateY(${top}px)` }}
      onClick={() => openRow(r.id)}
      onMouseEnter={line && nudge > 0 ? placeActs : undefined}
      onFocusCapture={line && nudge > 0 ? placeActs : undefined}
      draggable
      onDragStart={(e) => {
        onDragFrom(r.id);
        startThreadDrag(e, checked ? [...getState().selected] : [r.id]);
      }}
      onDragEnd={endDrag}
      {...dropZone('label', ([labelId]) => actions.label(checked ? [...getState().selected] : [r.id], [labelId], []))}
    >
      {compact ? (
        <input
          type="checkbox"
          class="cb"
          checked={checked}
          aria-label={t('list.select', { subject: r.subject || t('list.noSubject') })}
          // Shift would also select the page's text between the two clicks.
          onMouseDown={(e) => e.shiftKey && e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            clickSelect(r.id, e.shiftKey);
          }}
        />
      ) : (
        // The avatar is the checkbox: hovering it shows an empty ring, clicking it checks the row.
        <button
          type="button"
          role="checkbox"
          class={`avc ${checked ? 'on' : ''}`}
          aria-checked={checked}
          aria-label={t('list.select', { subject: r.subject || t('list.noSubject') })}
          onMouseDown={(e) => e.shiftKey && e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            clickSelect(r.id, e.shiftKey);
          }}
        >
          <Avatar a={sentView && r.recipients[0] ? r.recipients[0] : r.lastFrom} />
          <span class="avc-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          </span>
        </button>
      )}
      <button
        class={`star ${r.starred ? 'on' : ''}`}
        aria-label={r.starred ? t('list.unstar') : t('list.star')}
        aria-pressed={r.starred}
        onClick={(e) => {
          e.stopPropagation();
          actions.star([r.id], !r.starred);
        }}
      >
        <Icon name="star" fill={r.starred ? '#FFD84D' : undefined} />
      </button>
      <button class="row-main" onClick={(e) => { e.stopPropagation(); openRow(r.id); }}>
        {line ? (
          <span class="row-line">
            <span class="row-who">
              <span class="row-from ell">
                {r.hasDraft && route.folder !== 'drafts' ? <><span class="draft-tag">{t('list.draft')}</span>{who ? `, ${who}` : ''}</> : who || r.lastFrom.email}
              </span>
              {r.count > 1 && <span class="row-count">{r.count}</span>}
            </span>
            <span class="row-imp">{r.important && <Icon name="important" size={14} style={{ color: 'var(--c-trash)' }} fill="#FFD84D" />}</span>
            <span class="row-text">
              {labels.slice(0, 3).map((l) => (
                <span class="tag lbl" style={{ '--lc': labelColor(l) }}><span class="dot" /><span class="ell">{labelDisplayName(l)}</span></span>
              ))}
              <span class="row-subject">{r.subject || t('list.noSubject')}</span>
              {/* Phones: the subject on its own line, the snippet on two lines under it (styles.css), without the dash. */}
              {r.snippet && <span class="row-snippet"><span class="row-dash"> — </span>{r.snippet}</span>}
            </span>
            {nudge > 0 && <Nudge r={r} days={nudge} />}
            {hasNote && (
              <span class="row-note" role="img" aria-label={t('note.has')} title={s.notes[r.id].text}><CIcon name="note" size={15} /></span>
            )}
            {r.attachment && <span class="row-att" role="img" aria-label={t('read.attachments', { n: 1 })}><Icon name="clip" size={14} /></span>}
            {/* Phones: a small star by the time in place of the star button (starring is in the open conversation's bar). */}
            {r.starred && <span class="row-starred" role="img" aria-label={t('nav.starred')}><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 2.8l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.3l-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z" fill="#FFD84D" stroke="#E0A800" stroke-width="1.2" stroke-linejoin="round" /></svg></span>}
            <span class="row-time">{listDate(r.date)}</span>
          </span>
        ) : (<>
        <span class="row-body">
          <span class="row-top">
            <span class="row-from ell">
              {r.hasDraft && route.folder !== 'drafts' ? <><span class="draft-tag">{t('list.draft')}</span>{who ? `, ${who}` : ''}</> : who || r.lastFrom.email}
            </span>
            {r.count > 1 && <span class="row-count">{r.count}</span>}
            {hasNote && (
              <span class="row-note" role="img" aria-label={t('note.has')} title={s.notes[r.id].text}><CIcon name="note" size={15} /></span>
            )}
            {r.important && <Icon name="important" size={14} style={{ color: 'var(--c-trash)' }} fill="#FFD84D" />}
            {!compact && <span class="row-time">{listDate(r.date)}</span>}
          </span>
          <span class="row-subject ell">
            {r.subject || t('list.noSubject')}
            {compact && <span class="row-snippet"> — {r.snippet}</span>}
          </span>
          {!compact && r.snippet && <span class="row-snippet ell">{r.snippet}</span>}
          {compact && <span class="row-time">{listDate(r.date)}</span>}
          {!compact && (labels.length > 0 || r.attachment || nudge > 0) && (
            <span class="row-meta">
              {labels.slice(0, 3).map((l) => (
                <span class="tag lbl" style={{ '--lc': labelColor(l) }}><span class="dot" /><span class="ell">{labelDisplayName(l)}</span></span>
              ))}
              {r.attachment && (
                <span class="att" role="img" aria-label={t('read.attachments', { n: 1 })}><Icon name="clip" size={12} /></span>
              )}
              {nudge > 0 && <Nudge r={r} days={nudge} />}
            </span>
          )}
        </span>
        </>)}
      </button>
      <span class="row-acts">
        {nudge > 0 && <RowAct label={t('list.nudgeDismiss')} glyph="bellOff" run={() => dismissNudgeUndo(r)} />}
        {r.labelIds.includes('INBOX') && <RowAct label={t('act.archive')} icon="archive" run={() => actions.archive([r.id])} />}
        {!trashed && <RowAct label={t('act.delete')} icon="trash" run={() => actions.trash([r.id])} />}
        <RowAct label={r.unread ? t('act.markRead') : t('act.markUnread')} icon={r.unread ? 'read' : 'unread'} run={() => actions.read([r.id], r.unread)} />
        {canAside && <span class="row-sep" aria-hidden="true" />}
        {canAside && PILES.map((p) => {
          const here = pile === p;
          return (
            <RowAct
              label={here ? t(p === 'aside' ? 'act.unpin.aside' : 'act.unpin.action') : t(p === 'aside' ? 'act.pin.aside' : 'act.pin.action')}
              icon={PILE_ICON[p]}
              pressed={here}
              run={() => (here ? actions.unpin([r.id], true) : actions.pin(p, [r.id]))}
            />
          );
        })}
      </span>
    </div>
  );
}, sameRow);

function bulkItems(s: AppState, route: MailRoute, sel: string[]): BarItem[] {
  const folder = route.folder;
  const selRows = s.list.rows.filter((r) => s.selected.has(r.id));
  const anyUnread = selRows.some((r) => r.unread);
  return [
    ...(folder === 'spam'
      ? [{ id: 'notspam', group: 1, prio: 10, w: 104, label: t('act.notSpam'), icon: 'spam' as const, text: true, run: () => actions.notSpam(sel) }]
      : folder === 'trash'
        ? [{ id: 'restore', group: 1, prio: 10, w: 96, label: t('act.restore'), icon: 'inbox' as const, text: true, run: () => actions.restore(sel) }]
        : [
            { id: 'archive', group: 1, prio: 10, w: 38, label: t('act.archive'), icon: 'archive' as const, key: 'e', run: () => actions.archive(sel) },
            { id: 'spam', group: 1, prio: 6, w: 38, label: t('act.spam'), icon: 'spam' as const, key: '!', run: () => actions.spam(sel) },
            { id: 'trash', group: 1, prio: 9, w: 38, label: t('act.delete'), icon: 'trash' as const, key: '#', run: () => actions.trash(sel) },
            ...PILES.map((p, i) => {
              const inPile = selRows.length > 0 && selRows.every((r) => pileOf(r.labelIds) === p);
              return inPile
                ? { id: `pile-${p}`, group: 2, prio: 8.5 - i * 0.2, w: 38, label: t(p === 'aside' ? 'act.unpin.aside' : 'act.unpin.action'), icon: PILE_ICON[p], key: (p === 'aside' ? 'p' : 't'), pressed: true, run: () => actions.unpin(sel, true) }
                : { id: `pile-${p}`, group: 2, prio: 8.5 - i * 0.2, w: 38, label: t(p === 'aside' ? 'act.pin.aside' : 'act.pin.action'), icon: PILE_ICON[p], key: (p === 'aside' ? 'p' : 't'), pressed: false, run: () => actions.pin(p, sel) };
            })
          ]),
    { id: 'read', group: 2, prio: 7, w: 38, label: anyUnread ? t('act.markRead') : t('act.markUnread'), icon: anyUnread ? 'read' : 'unread', key: anyUnread ? 'Shift + i' : 'Shift + u', run: () => actions.read(sel, anyUnread) },
    { id: 'star', group: 2, prio: 5.5, w: 38, label: t('list.star'), icon: 'starred', key: 's', run: () => actions.star(sel, true) },
    { id: 'important', group: 2, prio: 3, w: 38, label: t('act.markImportant'), icon: 'important', run: () => actions.important(sel, true) },
    { id: 'move', group: 3, prio: 5, w: 38, label: t('act.moveTo'), icon: 'move', menu: <MoveMenu s={s} ids={sel} />, sub: (close) => <MoveList s={s} ids={sel} onDone={close} /> },
    { id: 'labels', group: 3, prio: 4, w: 38, label: t('act.labelAs'), icon: 'label', menu: <LabelMenu s={s} ids={sel} />, sub: (close) => <LabelList s={s} ids={sel} onDone={close} /> }
  ];
}

/**
 * The list's ribbon: select all, refresh, title and paging. Selecting conversations swaps the
 * title for the count and the actions, in place. Beside an open conversation it joins that ribbon.
 */
function ListRibbon({ s, route, sel, all, title, range, joined }: { s: AppState; route: MailRoute; sel: string[]; all: boolean; title: string; range: string; joined: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLSpanElement>(null);
  const width = useWidth(bar);
  const countW = useWidth(count);
  const narrow = useNarrow();
  useEffect(() => () => syncNativeBar('bulk', null), []);
  const selecting = sel.length > 0;
  // Phones keep only the number and drop the paging arrows while selecting, leaving room for actions.
  const compact = narrow && selecting;
  const allItems = selecting ? bulkItems(s, route, sel) : [];
  // iOS app with nativeBars, phones: the selection's actions go in a native toolbar (src/nativeBar.ts), and the
  // ribbon keeps the count and the way out of selecting.
  const nativeBulk = nativeBarsOn() && narrow && selecting && !route.thread && !s.compose && !s.sheet;
  const selRows = s.list.rows.filter((r) => s.selected.has(r.id));
  const common = selRows.length ? selRows[0].labelIds.filter((l) => selRows.every((r) => r.labelIds.includes(l))) : [];
  syncNativeBar('bulk', nativeBulk ? nativeBarItems(allItems, sel, common, []) : null);
  const items = nativeBulk ? [] : allItems;
  // Padding, checkbox, count, clear, "…", paging arrows.
  const fixed = 16 + 34 + (countW > 1000 ? 110 : countW + 8) + 38 + 38 + (compact ? 0 : 76);
  const { shown, room } = fitItems(items, width - fixed);
  const hidden = items.filter((i) => !shown.has(i.id));
  const showRange = !!range && (!selecting || (hidden.length === 0 && room >= 64));
  const checkbox = (
    <input type="checkbox" class="cb" aria-label={t('list.selectAll')} checked={all} indeterminate={selecting && !all} onChange={() => selectAll(!all)} />
  );
  // iOS app on an iPad: the ribbon becomes Liquid Glass buttons laid over it (src/nativeGlass.ts).
  const glass: Item[] | null =
    glassOn() && !s.compose && !s.sheet && !s.showKeys && !s.sidebarOpen
      ? selecting
        ? [
            { id: 'all', title: t('list.selectAll'), symbol: all ? 'checkmark.circle.fill' : 'checkmark.circle', run: () => selectAll(!all) },
            { id: 'clear', title: t('list.clearSelection'), symbol: 'xmark', run: () => selectAll(false) },
            { id: 'n', title: String(sel.length), symbol: '', disabled: true },
            { id: 'sp', title: '', kind: 'space' },
            ...nativeBarItems(allItems, sel, common, [], 4)
          ]
        : [
            { id: 'all', title: t('list.selectAll'), symbol: 'checkmark.circle', run: () => selectAll(true) },
            { id: 'refresh', title: t('list.refresh'), symbol: 'arrow.clockwise', run: () => refresh() },
            { id: 'sp', title: '', kind: 'space' },
            { id: 'newer', title: t('list.newer'), symbol: 'chevron.left', disabled: s.list.page === 0, run: prevPage },
            { id: 'older', title: t('list.older'), symbol: 'chevron.right', disabled: !s.list.next, run: nextPage }
          ]
      : null;
  return (
    <Ribbon label={selecting ? t('list.selected', { n: sel.length }) : title} inline class={`list-ribbon ${joined ? 'joined' : ''}`}>
      <Glass id="list" measure={() => bar.current?.closest('.ribbon')?.getBoundingClientRect() ?? null} items={glass} />
      <div class="toolbar nowrap" data-bar={selecting ? 'bulk' : 'list'} ref={bar}>
        {checkbox}
        {selecting ? (
          <>
            <span class="sel-n" ref={count}>{compact ? sel.length : t('list.selected', { n: sel.length })}</span>
            <button class="ib clear-sel" aria-label={t('list.clearSelection')} title={t('list.clearSelection')} onClick={() => selectAll(false)}><Icon name="x" /></button>
            {!nativeBulk && <span class="sep" />}
            <BarButtons items={items} shown={shown} />
            {hidden.length > 0 && <MoreMenu hidden={hidden} align="right" />}
          </>
        ) : (
          <>
            <button class="ib" style={{ color: 'var(--c-scheduled)' }} aria-label={t('list.refresh')} title={t('list.refresh')} onClick={() => refresh()}><Icon name="refresh" /></button>
            {/* Desktop web: Needs reply and From people are Inbox tabs there, so the title stays Inbox. */}
            <h1 class="ell">{wsMode() && (route.smart === 'reply' || route.smart === 'people') ? t('nav.inbox') : title}</h1>
            {wsMode() && <TitleTabs s={s} route={route} />}
          </>
        )}
        <span class="range">{showRange && !compact ? range : ''}</span>
        {!compact && (
          <>
            <button class="ib" aria-label={t('list.newer')} title={t('list.newer')} disabled={s.list.page === 0} onClick={prevPage}><Icon name="chevLeft" /></button>
            <button class="ib" aria-label={t('list.older')} title={t('list.older')} disabled={!s.list.next} onClick={nextPage}><Icon name="chevRight" /></button>
          </>
        )}
        {wsMode() && !selecting && route.folder === 'inbox' && route.q === undefined && !route.label && !route.smart && <CatchUpIcon />}
        {wsMode() && !selecting && <AppButtons s={s} />}
      </div>
    </Ribbon>
  );
}

/** Puts the row's hover actions to the left of its reminder, so they never cover the ✕ that dismisses it. */
function placeActs(e: Event) {
  const row = e.currentTarget as HTMLElement;
  const nudge = row.querySelector('.nudge');
  if (nudge) row.style.setProperty('--acts-right', `${Math.round(row.getBoundingClientRect().right - nudge.getBoundingClientRect().left + 8)}px`);
}

/**
 * "Received 3 days ago. Reply?", with a ✕ that dismisses it. It sits inside the row's button, so the ✕ can't be
 * a button of its own: keyboards and screen readers dismiss it from the row's actions (and the iOS app's menu).
 */
function Nudge({ r, days }: { r: ThreadRow; days: number }) {
  const label = t('list.nudgeDismiss');
  return (
    <span class="nudge">
      {t('list.nudge', { n: days })}
      <span
        class="nudge-x"
        title={label}
        aria-hidden="true"
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          dismissNudgeUndo(r);
        }}
      >
        <Icon name="x" size={12} />
      </span>
    </span>
  );
}

function RowAct({ label, icon, glyph, run, pressed }: { label: string; icon?: ColorIconName; glyph?: string; run: () => void; pressed?: boolean }) {
  return (
    <button
      class={`row-act ${pressed ? 'pressed' : ''}`}
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      draggable={false}
      onClick={(e) => {
        e.stopPropagation();
        run();
      }}
    >
      {icon ? <ActIcon name={icon} size={17} /> : <Icon name={glyph ?? ''} size={17} />}
    </button>
  );
}

import { useEffect, useRef, useState } from 'preact/hooks';
import { config } from '../config';
import type { CalendarEvent, HomeTriage, TaskItem } from '../gmail/types';
import {
  catchUpState,
  CODE_FRESH,
  currentRecap,
  dismissWaiting,
  hideCode,
  homeAiOn,
  homeSince,
  loadHomeData,
  onHome,
  plainRecap,
  runCatchUp,
  SKIM_KINDS,
  triageOf,
  unreadByAi,
  type HomeCode,
  type HomeData,
  type SkimKind
} from '../home';
import { locale, t, type StringKey } from '../i18n';
import type { ThreadRow } from '../model';
import { getPrefs, setPrefs } from '../prefs';
import { haptic } from '../haptics';
import { go } from '../route';
import { actions, api, composeReplyTo, pollChanges, personName, toast, type AppState } from '../store';
import { AiButton, AiIcon } from './AiButton';
import { CIcon, type ColorIconName } from './ColorIcons';
import { Avatar } from './common';
import { Icon } from './Icon';
import { EventCard, PanelEmpty } from './SidePanel';

// Home: one page with what came in since the last visit. See home.ts for what is (and isn't) sent to AI.

const DAY = 86_400_000;

/** The longest Home waits for its first result before offering to try again. */
const LOAD_TIMEOUT = 40_000;

/** Kept between visits to Home, so coming back shows the last result at once while it refreshes. */
let last: HomeData | null = null;

const KIND_ORDER: HomeTriage['kind'][] = ['deadline', 'decide', 'reply', 'review'];

function when(ms: number): string {
  const d = new Date(ms);
  const loc = locale();
  const time = d.toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' });
  const today = new Date();
  const yest = new Date(today.getTime() - DAY);
  if (d.toDateString() === today.toDateString()) return t('home.when.today', { time });
  if (d.toDateString() === yest.toDateString()) return t('home.when.yesterday', { time });
  if (today.getTime() - ms < 6 * DAY) return t('home.when.day', { day: d.toLocaleDateString(loc, { weekday: 'long' }), time });
  return t('home.when.date', { date: d.toLocaleDateString(loc, { month: 'long', day: 'numeric' }) });
}

/** A message's time today, else its short date. */
function stamp(d: Date): string {
  const loc = locale();
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(loc, { month: 'short', day: 'numeric' });
}

function greeting(name?: string): string {
  const h = new Date().getHours();
  const key = h < 5 ? 'home.hi.evening' : h < 12 ? 'home.hi.morning' : h < 18 ? 'home.hi.afternoon' : 'home.hi.evening';
  const first = (name || '').trim().split(/\s+/)[0];
  return first ? t(`${key}Name` as StringKey, { name: first }) : t(key as StringKey);
}

function useHomeData() {
  const [data, setData] = useState<HomeData | null>(last);
  const [error, setError] = useState('');
  const [, bump] = useState(0);
  const version = useRef(-1);
  const busy = useRef(false);
  const queued = useRef(false);
  const reload = async () => {
    // A reload asked for while one runs (a new visit moved "since") runs right after it, instead of being lost.
    if (busy.current) {
      queued.current = true;
      return;
    }
    busy.current = true;
    let timer = 0;
    try {
      // Never wait forever: a request that stalls (Safari can leave one pending) ends in an error with a retry.
      const d = await Promise.race([
        loadHomeData(),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('timeout')), LOAD_TIMEOUT);
        })
      ]);
      last = d;
      setData(d);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      clearTimeout(timer);
      busy.current = false;
    }
    if (queued.current) {
      queued.current = false;
      reload();
    }
  };
  useEffect(() => {
    reload();
    // Nothing shown yet (it failed or stalled): try again when Maillo comes back to the front or online.
    const wake = () => {
      if (!last && document.visibilityState === 'visible') reload();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    const off = onHome((why) => {
      bump((n) => n + 1);
      // A new visit (back after a while) moves "since": count again.
      if (why === 'visit' && last && last.since !== homeSince()) reload();
    });
    // New mail while Home is open: Gmail's history check (2 quota units), shared with the rest of the app.
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const v = await pollChanges();
      if (version.current >= 0 && v !== version.current) reload();
      version.current = v;
    }, 30_000);
    // Undoing a dismissal brings the conversation back: count again.
    const again = () => reload();
    window.addEventListener('maillo-home-reload', again);
    return () => {
      off();
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      clearInterval(timer);
      window.removeEventListener('maillo-home-reload', again);
    };
  }, []);
  /** Takes conversations off Home at once after an action; the next count brings it up to date. */
  const drop = (ids: string[]) => {
    if (!last) return;
    const gone = new Set(ids);
    const keep = (rows: ThreadRow[]) => rows.filter((r) => !gone.has(r.id));
    const skim = Object.fromEntries(SKIM_KINDS.map((k) => [k, keep(last!.skim[k])])) as HomeData['skim'];
    last = { ...last, fresh: keep(last.fresh), people: keep(last.people), waiting: keep(last.waiting), skim };
    setData(last);
  };
  return { data, error, reload, drop };
}

export function Home({ s }: { s: AppState }) {
  const { data, error, reload, drop } = useHomeData();
  const auto = useRef(false);
  const ai = homeAiOn();
  // Choosing "write it automatically" is the request: once per visit, and only for what's new.
  useEffect(() => {
    if (!data || auto.current || !ai || !getPrefs().homeAuto) return;
    auto.current = true;
    runCatchUp(data);
  }, [data]);

  return (
    <main class="homecol" aria-labelledby="home-title">
      <div class="home-scroll">
        <div class="home">
          <header class="home-hero">
            <div class="home-head">
            <div class="home-hello">
              <span class="caps">{new Date().toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' })}</span>
              <h1 id="home-title">{greeting(s.meName)}</h1>
              {data && (
                <p class="home-since">
                  {data.fresh.length
                    ? t('home.since', { when: when(data.since), n: data.fresh.length, p: data.people.length })
                    : t('home.sinceNothing', { when: when(data.since) })}
                </p>
              )}
            </div>
            <a class="btn" href="#/inbox">
              {t('home.openInbox')}
              <Icon name="arrowRight" size={16} />
            </a>
            </div>
            {data && <Tiles d={data} />}
          </header>
          {!data && !error && <Loading />}
          {error && !data && (
            <div class="home-error" role="alert">
              <span>{t('home.error')}</span>
              <button class="btn sm" onClick={reload}>{t('home.retry')}</button>
            </div>
          )}
          {data && <Body s={s} d={data} drop={drop} />}
        </div>
      </div>
    </main>
  );
}

function Loading() {
  return (
    <div class="home-loading" aria-busy="true" aria-label={t('home.loading')}>
      <div class="skeleton" />
      <div class="skeleton" />
      <div class="skeleton" />
    </div>
  );
}

/** People's conversations: those that need you (once the AI has read them, the FYIs move to "Also"). */
function sortPeople(d: HomeData) {
  const tri = d.people.map((r) => ({ r, k: triageOf(r) }));
  const read = tri.some((x) => x.k);
  const needs = tri
    .filter((x) => (read ? x.k && x.k.kind !== 'fyi' : true))
    .sort((a, b) => (a.k && b.k ? KIND_ORDER.indexOf(a.k.kind) - KIND_ORDER.indexOf(b.k.kind) : 0) || b.r.date.getTime() - a.r.date.getTime());
  const also = read ? tri.filter((x) => !x.k || x.k.kind === 'fyi').map((x) => x.r) : [];
  return { read, needs, also };
}

const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

/** The numbers at a glance; each one jumps to its section. */
function Tiles({ d }: { d: HomeData }) {
  const { read, needs } = sortPeople(d);
  const skimN = SKIM_KINDS.reduce((n, k) => n + d.skim[k].length, 0);
  const tiles: { icon: ColorIconName; n: number; label: string; target?: string; href?: string }[] = [
    { icon: 'inbox', n: d.fresh.length, label: t('home.tile.new'), href: '#/inbox' },
    { icon: 'action', n: needs.length, label: read ? t('home.tile.needs') : t('home.tile.people'), target: 'h-needs' },
    { icon: 'sent', n: d.waiting.length, label: t('home.tile.waiting'), target: 'h-wait' },
    { icon: 'cat-updates', n: skimN, label: t('home.tile.skim'), target: 'h-skim' }
  ];
  return (
    <ul class="htiles" aria-label={t('home.summary')}>
      {tiles.map((x) => {
        const inner = (
          <>
            <span class="htile-ic" aria-hidden="true"><CIcon name={x.icon} size={22} /></span>
            <b>{x.n}</b>
            <span>{x.label}</span>
          </>
        );
        return (
          <li>
            {x.href ? (
              <a class="htile" href={x.href}>{inner}</a>
            ) : x.n && x.target ? (
              <button class="htile" onClick={() => scrollTo(x.target!)}>{inner}</button>
            ) : (
              <div class="htile quiet">{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function SecHead({ id, icon, title, n }: { id: string; icon: ColorIconName; title: string; n?: number }) {
  return (
    <div class="hsec-head">
      <span class="hsec-ic" aria-hidden="true"><CIcon name={icon} size={18} /></span>
      <h2 id={id}>{title}</h2>
      {!!n && <span class="hsec-n">{n}</span>}
    </div>
  );
}

function Body({ s, d, drop }: { s: AppState; d: HomeData; drop: (ids: string[]) => void }) {
  const { read, needs, also } = sortPeople(d);
  return (
    <>
      <Codes codes={d.codes} />
      <CatchUpCard d={d} />
      {!d.fresh.length && !d.waiting.length && (
        <PanelEmpty icon="home" title={t('home.zeroTitle')} sub={t('home.zero')} />
      )}
      <div class="home-cols">
        <div class="home-main">
          {!!needs.length && (
            <section class="hsec" aria-labelledby="h-needs">
              <SecHead id="h-needs" icon="action" title={read ? t('home.needs') : t('home.fromPeople')} n={needs.length} />
              <ul class="hcards">
                {needs.map(({ r, k }) => <NeedCard r={r} k={k} drop={drop} />)}
              </ul>
            </section>
          )}
          {!!also.length && (
            <section class="hsec" aria-labelledby="h-also">
              <SecHead id="h-also" icon="inbox" title={t('home.also')} n={also.length} />
              <ul class="hlist">
                {also.map((r) => (
                  <li>
                    <a class="hline" href={`#/inbox/t/${encodeURIComponent(r.id)}`}>
                      <b>{personName(r.lastFrom)}</b>
                      <span>{r.subject || t('list.noSubject')}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div class="home-side">
          <Today />
          <Waiting rows={d.waiting} drop={drop} />
          <Spotted rows={d.people} />
          <Skim d={d} drop={drop} />
        </div>
      </div>
      {s.phase === 'ready' && <span class="sr-only" aria-live="polite">{catchUpState().status === 'loading' ? t('home.writing') : ''}</span>}
    </>
  );
}

function CatchUpCard({ d }: { d: HomeData }) {
  const ai = homeAiOn();
  const st = catchUpState();
  const recap = ai ? currentRecap(d) : null;
  const pending = ai ? unreadByAi(d) : 0;
  const loading = st.status === 'loading';
  // Nothing from people: counting is enough, there's nothing to ask the AI about.
  if (!ai || !d.people.length) {
    if (!d.fresh.length) return null;
    return (
      <section class="home-recap plain" aria-label={t('home.recapPlain')}>
        <p>{plainRecap(d)}</p>
      </section>
    );
  }
  const stale = !!recap && pending > 0;
  return (
    <section class="ai-card home-recap" aria-label={t('home.recap')} aria-busy={loading}>
      <div class="ai-card-head">
        <AiIcon action="summarize" size={18} />
        <span class="ai-card-title">{t('home.recap')}</span>
        {recap && !loading && (
          <span class="ai-card-meta">
            {t('home.recapMeta', { time: new Date(recap.at).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }) })}
          </span>
        )}
        {recap && !loading && (
          <span style={{ marginLeft: 'auto' }}>
            <AiButton action="summarize" sm label={stale ? t('home.update', { n: pending }) : t('ai.refresh')} onClick={() => runCatchUp(d, true)} />
          </span>
        )}
      </div>
      {loading && (
        <div class="ai-loading">
          <div class="skeleton" />
          <div class="skeleton" style={{ width: '82%' }} />
        </div>
      )}
      {!loading && recap && (
        <div class="ai-card-body">
          <p>{recap.text}</p>
        </div>
      )}
      {!loading && !recap && (
        <div class="ai-card-body">
          <p>{plainRecap(d)}</p>
          <div class="ai-row">
            <AiButton action="summarize" sm label={t('home.catchUp')} onClick={() => runCatchUp(d)} />
            {!getPrefs().homeAuto && (
              <button class="btn sm ghost" onClick={() => { setPrefs({ homeAuto: true }); runCatchUp(d); }}>{t('home.alwaysCatchUp')}</button>
            )}
          </div>
        </div>
      )}
      {st.status === 'error' && !loading && (
        <div class="ai-error" role="alert">
          <span>{st.error}</span>
          <AiButton action="summarize" sm label={t('ai.retry')} onClick={() => runCatchUp(d, true)} />
        </div>
      )}
    </section>
  );
}

/** Shows a code in two halves when that makes it easier to read back: 123 456. */
function CodeDigits({ code }: { code: string }) {
  const split = /^\d+$/.test(code) && code.length >= 6 ? Math.ceil(code.length / 2) : 0;
  return split ? (
    <>
      <span>{code.slice(0, split)}</span>
      <span>{code.slice(split)}</span>
    </>
  ) : (
    <span>{code}</span>
  );
}

/** Verification codes that just came in, ready to copy. They leave Home once they're too old to work. */
function Codes({ codes }: { codes: HomeCode[] }) {
  const [, tick] = useState(0);
  const [hidden, setHidden] = useState<string[]>([]);
  const [copied, setCopied] = useState('');
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  const list = codes.filter((c) => !hidden.includes(c.row.id) && Date.now() - c.row.date.getTime() < CODE_FRESH);
  if (!list.length) return null;
  const copy = (c: HomeCode) =>
    navigator.clipboard?.writeText(c.code).then(
      () => {
        setCopied(c.row.id);
        haptic('success', 15);
        toast(t('home.code.copied'));
      },
      () => toast(t('home.code.copyFailed'))
    );
  const hide = (c: HomeCode) => {
    hideCode(c);
    setHidden((h) => [...h, c.row.id]);
  };
  return (
    <section class="hcodes" aria-label={t('home.code.title')}>
      {list.map((c) => {
        const from = personName(c.row.lastFrom);
        const done = copied === c.row.id;
        return (
          <div class="hcode" key={c.row.id}>
            <div class="hcode-info">
              <span class="caps">{t('home.code.title')}</span>
              <a class="hcode-from" href={`#/inbox/t/${encodeURIComponent(c.row.id)}`}>
                <b>{from}</b>
                <span>{stamp(c.row.date)}</span>
              </a>
            </div>
            <button class="hcode-num" onClick={() => copy(c)} aria-label={t('home.code.copyNamed', { code: c.code.split('').join(' ') })}>
              <CodeDigits code={c.code} />
            </button>
            <div class="hcode-acts">
              <button class={`btn primary sm ${done ? 'done' : ''}`} onClick={() => copy(c)}>
                <Icon name={done ? 'tick' : 'copy'} size={16} />
                {done ? t('home.code.copiedShort') : t('home.code.copy')}
              </button>
              <button class="ib sm" aria-label={t('home.code.hideNamed', { name: from })} title={t('home.code.hide')} onClick={() => hide(c)}>
                <Icon name="x" />
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function NeedCard({ r, k, drop }: { r: ThreadRow; k?: HomeTriage; drop: (ids: string[]) => void }) {
  const ai = homeAiOn();
  return (
    <li class={`hcard ${r.unread ? 'unread' : ''}`}>
      <Avatar a={r.lastFrom} />
      <div class="hcard-body">
        <a class="hcard-open" href={`#/inbox/t/${encodeURIComponent(r.id)}`}>
          <span class="hcard-top">
            <b>{personName(r.lastFrom)}</b>
            {k && k.kind !== 'fyi' && <span class={`htag ${k.kind}`}>{t(`home.kind.${k.kind}` as StringKey)}</span>}
            {k?.due ? <span class="hdue">{k.due}</span> : <span class="htime">{stamp(r.date)}</span>}
          </span>
          <span class="hcard-subj">{r.subject || t('list.noSubject')}</span>
          {k?.ask ? (
            <span class="hcard-ask"><span class="ai-lab">{t('home.asks')}</span> {k.ask}</span>
          ) : (
            <span class="hcard-ask">{r.snippet}</span>
          )}
        </a>
        <div class="hcard-acts">
          <button class="btn sm" onClick={() => composeReplyTo(r.id)}>
            <Icon name="reply" size={16} />
            {t('act.reply')}
          </button>
          {ai && <AiButton action="draft" sm label={t('home.draftReply')} onClick={() => composeReplyTo(r.id, { ask: '', run: true })} />}
          <button class="ib sm" aria-label={t('act.archive')} title={t('act.archive')} onClick={() => { drop([r.id]); actions.archive([r.id]); }}>
            <Icon name="archive" />
          </button>
          <button class="ib sm" aria-label={t('act.pin.action')} title={t('act.pin.action')} onClick={() => { drop([r.id]); actions.pin('action', [r.id]); }}>
            <CIcon name="action" size={20} />
          </button>
        </div>
      </div>
    </li>
  );
}

function Today() {
  const cal = config.features.calendar || config.demo;
  const tasksOn = config.features.tasks || config.demo;
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const [tasks, setTasks] = useState<TaskItem[] | null>(null);
  useEffect(() => {
    if (cal) api.todayEvents().then(setEvents).catch(() => setEvents([]));
    if (tasksOn) api.listTasks().then(setTasks).catch(() => setTasks([]));
  }, []);
  if (!cal && !tasksOn) return null;
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);
  const upcoming = (events ?? []).filter((e) => !e.end?.dateTime || new Date(e.end.dateTime).getTime() > Date.now());
  const due = (tasks ?? []).filter((x) => x.status !== 'completed' && x.due && new Date(x.due).getTime() <= endOfDay.getTime()).slice(0, 4);
  if (events && tasks !== null && !upcoming.length && !due.length) return null;
  const done = async (x: TaskItem) => {
    setTasks((list) => (list ?? []).map((y) => (y.id === x.id ? { ...y, status: 'completed' } : y)));
    try {
      await api.completeTask(x.id, true);
    } catch (e) {
      toast(t('toast.error', { msg: e instanceof Error ? e.message : String(e) }));
    }
  };
  return (
    <section class="hsec box" aria-labelledby="h-today">
      <SecHead id="h-today" icon="calendar" title={t('panel.today')} />
      {events === null && cal && <div class="skeleton" />}
      {upcoming.map((e) => <EventCard e={e} />)}
      {!!due.length && (
        <ul class="hlist">
          {due.map((x) => (
            <li class="htask">
              <button class="htask-check" aria-label={t('home.taskDone', { name: x.title || '' })} onClick={() => done(x)} />
              <span>{x.title}</span>
              {x.due && new Date(x.due).getTime() < Date.now() - DAY && <span class="hdue">{t('home.overdue')}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Waiting({ rows, drop }: { rows: ThreadRow[]; drop: (ids: string[]) => void }) {
  if (!rows.length) return null;
  const dismiss = (r: ThreadRow) => {
    const undo = dismissWaiting(r);
    drop([r.id]);
    toast(t('home.dismissed'), { action: { label: t('toast.undo'), run: () => { undo(); window.dispatchEvent(new Event('maillo-home-reload')); } } });
  };
  const ai = homeAiOn();
  return (
    <section class="hsec box" aria-labelledby="h-wait">
      <SecHead id="h-wait" icon="sent" title={t('home.waiting')} n={rows.length} />
      <ul class="hlist">
        {rows.map((r) => {
          const to = r.recipients[0];
          const days = Math.max(1, Math.round((Date.now() - r.date.getTime()) / DAY));
          return (
            <li class="hrow">
              {to && <Avatar a={to} size="sm" />}
              <a class="hline" href={`#/sent/t/${encodeURIComponent(r.id)}`}>
                <b>{r.subject || t('list.noSubject')}</b>
                <span>{to ? `${personName(to)} · ` : ''}{t('home.askedAgo', { n: days })}</span>
              </a>
              {ai ? (
                <AiButton action="draft" sm label={t('home.nudge')} onClick={() => composeReplyTo(r.id, { ask: t('home.nudgeAsk'), run: true })} />
              ) : (
                <button class="btn sm" onClick={() => composeReplyTo(r.id)}>{t('home.followUp')}</button>
              )}
              <button class="ib sm" aria-label={t('home.dismissNamed', { name: r.subject || (to ? personName(to) : '') })} title={t('home.dismiss')} onClick={() => dismiss(r)}>
                <Icon name="x" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Google Calendar's "new event" page, filled in. Needs no extra permission. */
function calendarLink(ev: NonNullable<HomeTriage['event']>, r: ThreadRow): string {
  const d = ev.date.replace(/-/g, '');
  let dates: string;
  if (ev.time) {
    const start = new Date(`${ev.date}T${ev.time}:00`);
    const end = new Date(start.getTime() + 60 * 60_000);
    const f = (x: Date) =>
      `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}T${String(x.getHours()).padStart(2, '0')}${String(x.getMinutes()).padStart(2, '0')}00`;
    dates = `${f(start)}/${f(end)}`;
  } else {
    const next = new Date(`${ev.date}T12:00:00`);
    next.setDate(next.getDate() + 1);
    dates = `${d}/${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, '0')}${String(next.getDate()).padStart(2, '0')}`;
  }
  const q = new URLSearchParams({ action: 'TEMPLATE', text: ev.title, dates, details: `${r.subject} — ${personName(r.lastFrom)}` });
  return `https://calendar.google.com/calendar/render?${q}`;
}

function Spotted({ rows }: { rows: ThreadRow[] }) {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const seen = new Set<string>();
  const items = rows
    .map((r) => ({ r, ev: triageOf(r)?.event }))
    .filter((x): x is { r: ThreadRow; ev: NonNullable<HomeTriage['event']> } => !!x.ev && x.ev.date >= todayKey)
    .filter((x) => {
      const key = `${x.ev.date}|${x.ev.title.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (a.ev.date + (a.ev.time ?? '')).localeCompare(b.ev.date + (b.ev.time ?? '')))
    .slice(0, 5);
  if (!items.length) return null;
  const loc = locale();
  return (
    <section class="hsec box" aria-labelledby="h-spot">
      <SecHead id="h-spot" icon="scheduled" title={t('home.spotted')} />
      <ul class="hlist">
        {items.map(({ r, ev }) => {
          const date = new Date(`${ev.date}T${ev.time ?? '12:00'}:00`);
          return (
            <li class="hrow">
              <span class="hdate" aria-hidden="true">
                <span>{date.toLocaleDateString(loc, { weekday: 'short' })}</span>
                <b>{date.getDate()}</b>
              </span>
              <span class="hline static">
                <b>{ev.title}</b>
                <span>
                  {date.toLocaleDateString(loc, { month: 'long', day: 'numeric' })}
                  {ev.time ? ` · ${date.toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' })}` : ''}
                </span>
              </span>
              <a class="btn sm" href={calendarLink(ev, r)} target="_blank" rel="noopener noreferrer" aria-label={t('home.addToCalendarNamed', { name: ev.title })}>
                {t('home.addToCalendar')}
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const SKIM_ICON: Record<SkimKind, 'cat-updates' | 'cat-promo' | 'cat-social' | 'cat-forums' | 'all'> = {
  updates: 'cat-updates',
  promotions: 'cat-promo',
  social: 'cat-social',
  forums: 'cat-forums',
  other: 'all'
};

function Skim({ d, drop }: { d: HomeData; drop: (ids: string[]) => void }) {
  const groups = SKIM_KINDS.filter((k) => d.skim[k].length);
  if (!groups.length) return null;
  return (
    <section class="hsec box" aria-labelledby="h-skim">
      <SecHead id="h-skim" icon="cat-updates" title={t('home.skim')} />
      <ul class="hlist">
        {groups.map((k) => {
          const rows = d.skim[k];
          const ids = rows.map((r) => r.id);
          const unread = rows.filter((r) => r.unread).map((r) => r.id);
          const href = k === 'other' ? '#/inbox' : `#/inbox/${k}`;
          const name = t(`home.skim.${k}` as StringKey, { n: rows.length });
          const senders = [...new Set(rows.map((r) => personName(r.lastFrom)))].slice(0, 3).join(', ');
          return (
            <li class="hrow">
              <span class="hico" aria-hidden="true"><CIcon name={SKIM_ICON[k]} size={20} /></span>
              <a class="hline" href={href}>
                <b>{name}</b>
                <span>{senders}</span>
              </a>
              {unread.length > 0 && (
                <button class="btn sm" onClick={() => actions.read(unread, true)} aria-label={t('home.markReadNamed', { name })}>{t('home.markRead')}</button>
              )}
              <button class="ib sm" aria-label={t('home.archiveAllNamed', { name })} title={t('home.archiveAll')} onClick={() => { drop(ids); actions.archive(ids); }}>
                <Icon name="archive" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The one-time offer to start on Home, shown at the top of the Inbox. */
export function HomeOffer() {
  const [auto, setAuto] = useState(true);
  const [gone, setGone] = useState(false);
  const ai = homeAiOn();
  if (gone) return null;
  const answer = (home: boolean) => {
    setGone(true);
    setPrefs({ homeOffered: true, ...(home ? { startOn: 'home' as const, homeAuto: ai && auto } : {}) });
    if (home) go('#/home');
  };
  return (
    <section class="home-offer" aria-labelledby="home-offer-title">
      <span class="caps">{t('home.offerNew')}</span>
      <b id="home-offer-title">{t('home.offerTitle')}</b>
      <p>{t('home.offerBody')}</p>
      {ai && (
        <label class="home-offer-ai">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto((e.target as HTMLInputElement).checked)} />
          <span>
            <span class="ai-lab">{t('home.autoLabel')}</span>
            <small>{t('home.autoHelp')}</small>
          </span>
        </label>
      )}
      <div class="home-offer-acts">
        <button class="btn primary sm" onClick={() => answer(true)}>{t('home.offerYes')}</button>
        <button class="btn sm" onClick={() => answer(false)}>{t('home.offerNo')}</button>
      </div>
    </section>
  );
}

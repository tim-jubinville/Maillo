import { isMac } from '../config';
import { useEffect, useRef, useState } from 'preact/hooks';
import { locale, t } from '../i18n';
import { listDate } from '../model';
import { getPrefs } from '../prefs';
import { threadHash } from '../route';
import { FEED_START, feedPage, readingLabelId, readMinutes, removeFromReading, useReading, type FeedCursor, type Issue } from '../reading';
import { actions, personName, type AppState } from '../store';
import { isDark } from '../theme';
import { Avatar, Menu } from './common';
import { Icon } from './Icon';
import { MessageBody } from './MessageBody';
import { PanelEmpty } from './SidePanel';

/** Issues fetched at a time ("Load more" asks for the next few). */
const PAGE = 4;

interface Feed {
  issues: Issue[];
  next: FeedCursor;
  loading: boolean;
  error?: string;
}

/** Kept between visits for the same filter, so coming back shows the feed at once. */
let kept: { from: string; feed: Feed } | null = null;

declare const __NATIVE_BUILD__: boolean;

/** The Reading feed: issues from the newsletters you chose, unread first, each shown as its top part until expanded. */
export function ReadingFeed({ s }: { s: AppState }) {
  const { loaded, senders } = useReading();
  const [from, setFrom] = useState(kept?.from ?? '');
  const [feed, setFeed] = useState<Feed>(kept && kept.from === from ? kept.feed : { issues: [], next: FEED_START, loading: true });
  const seq = useRef(0);
  const labelId = readingLabelId(s.labels);
  // Names as the newsletters sign their mail, for the sender chips.
  const names = useRef(new Map<string, string>());
  feed.issues.forEach((i) => i.m.from.name && names.current.set(i.m.from.email.toLowerCase(), i.m.from.name));

  const load = async (base: Feed, sender: string) => {
    const mine = ++seq.current;
    setFeed({ ...base, loading: true, error: undefined });
    try {
      const { issues, next } = await feedPage(base.next, PAGE, sender || undefined);
      if (mine !== seq.current) return;
      const seen = new Set(base.issues.map((i) => i.threadId));
      const f = { issues: [...base.issues, ...issues.filter((i) => !seen.has(i.threadId))], next, loading: false };
      setFeed(f);
      kept = { from: sender, feed: f };
    } catch (e) {
      if (mine !== seq.current) return;
      setFeed({ ...base, loading: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  // A fresh start when the label first shows up, or the filter changes. A kept feed refreshes quietly.
  useEffect(() => {
    if (!labelId) return setFeed({ issues: [], next: { stage: 'done' }, loading: false });
    const fresh = { issues: [], next: FEED_START, loading: true };
    if (kept && kept.from === from && kept.feed.issues.length) {
      // Refresh as many as were showing, so the page doesn't shrink under the reader.
      const mine = ++seq.current;
      feedPage(FEED_START, Math.max(PAGE, kept.feed.issues.length), from || undefined)
        .then(({ issues, next }) => {
          if (mine !== seq.current) return;
          const f = { issues, next, loading: false };
          setFeed(f);
          kept = { from, feed: f };
        })
        .catch(() => undefined);
      return;
    }
    load(fresh, from);
  }, [labelId, from]);

  const patch = (id: string, p: Partial<Issue>) => {
    setFeed((f) => {
      const n = { ...f, issues: f.issues.map((i) => (i.threadId === id ? { ...i, ...p } : i)) };
      kept = { from, feed: n };
      return n;
    });
  };

  // A sender just removed leaves the feed at once.
  const issues = loaded ? feed.issues.filter((i) => senders.some((e) => i.m.from.email.toLowerCase().includes(e))) : feed.issues;
  const unread = issues.filter((i) => i.isNew).length;
  const firstRead = issues.findIndex((i) => !i.isNew);
  const none = loaded && !senders.length;

  return (
    <main class="pagecol" aria-labelledby="reading-title">
      <div class="page-scroll">
        <div class="reading-feed">
          <header class="reading-head">
            <div style={{ flex: 1, minWidth: 0 }}>
              <h1 id="reading-title">{t(__NATIVE_BUILD__ && !isMac ? 'nav.reading' : 'nav.newsletters')}</h1>
              <p class="page-sub">{t('reading.sub')}</p>
            </div>
            <a class="btn sm" href="#/settings/reading">
              <Icon name="sliders" size={16} />
              {t('reading.manage')}
            </a>
          </header>
          {senders.length > 1 && (
            <div class="reading-chips" role="group" aria-label={t('reading.senders')}>
              <button class={`chip ${from === '' ? 'on' : ''}`} aria-pressed={from === ''} onClick={() => setFrom('')}>{t('reading.all')}</button>
              {senders.map((e) => (
                <button class={`chip ${from === e ? 'on' : ''}`} aria-pressed={from === e} onClick={() => setFrom(e)}>
                  {names.current.get(e) ?? e}
                </button>
              ))}
            </div>
          )}
          {none ? (
            <PanelEmpty icon="reading" title={t('reading.emptyTitle')} sub={t('reading.emptyBody')} />
          ) : (
            <>
              {!issues.length && !feed.loading && !feed.error && (
                <PanelEmpty icon="reading" title={t('reading.noIssues')} sub={t('reading.noIssuesBody')} />
              )}
              {issues.map((i, n) => (
                <>
                  {n === firstRead && (unread > 0 || n > 0) && <h2 class="caps reading-sep">{t('reading.alreadyRead')}</h2>}
                  {n === 0 && unread > 0 && <h2 class="caps reading-sep">{t('reading.newIssues', { n: unread })}</h2>}
                  <IssueCard key={i.threadId} i={i} labelId={labelId} patch={patch} />
                </>
              ))}
              {feed.loading && (
                <div class="page-loading" aria-busy="true" aria-label={t('page.loading')}>
                  <div class="skeleton issue-skel" />
                  {!issues.length && <div class="skeleton issue-skel" />}
                </div>
              )}
              {feed.error && (
                <div class="page-error" role="alert">
                  <span>{t('page.error')}</span>
                  <button class="btn sm" onClick={() => load(feed, from)}>{t('page.retry')}</button>
                </div>
              )}
              {!feed.loading && !feed.error && feed.next.stage !== 'done' && (
                <button class="btn reading-more" onClick={() => load(feed, from)}>
                  <Icon name="chevDown" size={16} />
                  {t('reading.more')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}

function IssueCard({ i, labelId, patch }: { i: Issue; labelId?: string; patch: (id: string, p: Partial<Issue>) => void }) {
  const [open, setOpen] = useState(false);
  // Short issues fit in the preview whole: no fade, nothing to expand.
  const [fits, setFits] = useState(false);
  const card = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    const inner = el?.firstElementChild;
    if (!el || !inner) return;
    const ro = new ResizeObserver(() => setFits(inner.getBoundingClientRect().height <= el.clientHeight + 2));
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);
  const m = i.m;
  const mins = readMinutes(m);
  const expand = () => {
    setOpen(true);
    // Opening an issue is reading it. It stays where it is in the feed until the next visit.
    if (i.unread) {
      actions.read([i.threadId], true);
      patch(i.threadId, { unread: false });
    }
  };
  const collapse = () => {
    setOpen(false);
    // Back to the top of the issue, not somewhere in the middle of the next one.
    const el = card.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  };
  const href = labelId ? threadHash({ view: 'mail', label: labelId, category: 'primary' }, i.threadId) : undefined;
  return (
    <article ref={card} class={`issue ${i.unread ? 'unread' : ''}`} aria-labelledby={`is-${i.threadId}`}>
      <div class="issue-head">
        <Avatar a={m.from} />
        <div class="issue-who">
          <span class="issue-from">
            {i.unread && <span class="glowdot" aria-hidden="true" />}
            <b class="ell">{personName(m.from)}</b>
            <span class="issue-meta" title={m.date.toLocaleString(locale())}>{listDate(m.date)} · {t('reading.minutes', { n: mins })}</span>
          </span>
          <h3 id={`is-${i.threadId}`} class="issue-subject">{m.subject || t('list.noSubject')}</h3>
        </div>
      </div>
      <div ref={body} class={`msg-body issue-body ${open ? 'open' : ''}`}>
        <MessageBody m={m} showQuotedDefault={false} prefs={getPrefs()} dark={isDark()} />
        {!open && !fits && (
          <button class="issue-fade" onClick={expand} aria-label={t('reading.expandLabel', { subject: m.subject })}>
            <span class="btn sm"><Icon name="chevDown" size={16} />{t('reading.expand')}</span>
          </button>
        )}
      </div>
      <div class="issue-acts">
        {open && (
          <button class="btn sm" onClick={collapse}><Icon name="chevUp" size={16} />{t('reading.collapse')}</button>
        )}
        <span style={{ flex: 1 }} />
        <button
          class="ib"
          aria-label={i.unread ? t('act.markRead') : t('act.markUnread')}
          title={i.unread ? t('act.markRead') : t('act.markUnread')}
          onClick={() => {
            actions.read([i.threadId], i.unread);
            patch(i.threadId, { unread: !i.unread });
          }}
        >
          <Icon name={i.unread ? 'mailOpen' : 'mail'} />
        </button>
        {i.inInbox && (
          <button
            class="ib"
            aria-label={t('act.archive')}
            title={t('act.archive')}
            onClick={() => {
              actions.archive([i.threadId]);
              patch(i.threadId, { inInbox: false });
            }}
          >
            <Icon name="archive" />
          </button>
        )}
        {href && (
          <a class="ib" href={href} aria-label={t('reading.openThread')} title={t('reading.openThread')}>
            <Icon name="arrowUpRight" />
          </a>
        )}
        <Menu label={t('act.more')} align="right" button={<Icon name="more" />}>
          {(close) => (
            <button class="mi" onClick={() => { close(); removeFromReading(m.from.email, personName(m.from)); }}>
              <Icon name="x" size={16} />
              {t('reading.remove', { name: personName(m.from) })}
            </button>
          )}
        </Menu>
      </div>
    </article>
  );
}


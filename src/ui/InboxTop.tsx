import { useEffect, useRef, useState } from 'preact/hooks';
import {
  catchUpAiOn,
  catchUpState,
  CODE_FRESH,
  currentRecap,
  hideCode,
  loadCatchUpData,
  loadCodes,
  onVisits,
  plainRecap,
  runCatchUp,
  triageOf,
  unreadByAi,
  type CatchUpData,
  type PinnedCode
} from '../catchup';
import type { HomeTriage } from '../gmail/types';
import { haptic } from '../haptics';
import { wsMode } from '../mobile';
import { locale, t, type StringKey } from '../i18n';
import type { ThreadRow } from '../model';
import { personName, toast, type AppState } from '../store';
import { AiButton, AiIcon } from './AiButton';
import { Icon } from './Icon';

// The top of the Inbox: verification codes that just came in, pinned until they're too old to work, and
// Catch me up, which counts what came in since the last visit (and asks the AI about it) only when pressed.
// Both took over from the Home page, which loaded all of this on every visit.

/** How often codes are looked for while the Inbox is open, on top of each time a new conversation shows up. */
const CODE_EVERY = 60_000;

export function InboxTop({ s }: { s: AppState }) {
  return (
    <div class="inbox-top">
      <PinnedCodes s={s} />
      <CatchUp />
    </div>
  );
}

function stamp(d: Date): string {
  return d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
}

/** Kept while Maillo is open, so going back to the Inbox shows them at once. */
let lastCodes: PinnedCode[] = [];

function PinnedCodes({ s }: { s: AppState }) {
  const [codes, setCodes] = useState(lastCodes);
  const [copied, setCopied] = useState('');
  const busy = useRef(false);
  // A new conversation at the top of the Inbox may be a code: look again (one small search, bodies read once).
  const newest = s.list.rows[0] ? `${s.list.rows[0].id}:${s.list.rows[0].count}` : '';
  const look = async () => {
    if (busy.current || document.visibilityState !== 'visible') return;
    busy.current = true;
    try {
      lastCodes = await loadCodes();
      setCodes(lastCodes);
    } catch {
      /* offline or no access: keep what's shown until it expires */
    } finally {
      busy.current = false;
    }
  };
  useEffect(() => {
    if (s.phase === 'ready') look();
  }, [newest, s.phase]);
  useEffect(() => {
    // Also drops codes once they're too old, without a search when none are showing.
    const timer = window.setInterval(() => (lastCodes.length ? setCodes(lastCodes.slice()) : undefined), 30_000);
    const poll = window.setInterval(look, CODE_EVERY);
    return () => {
      clearInterval(timer);
      clearInterval(poll);
    };
  }, []);
  const list = codes.filter((c) => Date.now() - c.row.date.getTime() < CODE_FRESH);
  if (!list.length) return null;
  const copy = (c: PinnedCode) =>
    navigator.clipboard?.writeText(c.code).then(
      () => {
        setCopied(c.row.id);
        haptic('success', 15);
        toast(t('code.copied'));
      },
      () => toast(t('code.copyFailed'))
    );
  const hide = (c: PinnedCode) => {
    hideCode(c);
    lastCodes = lastCodes.filter((x) => x.row.id !== c.row.id);
    setCodes(lastCodes);
  };
  return (
    <>
      {list.map((c) => {
        const from = personName(c.row.lastFrom);
        const done = copied === c.row.id;
        return (
          <section class="pcode" key={c.row.id} aria-label={t('code.title')}>
            <div class="pcode-info">
              <span class="caps">{t('code.title')}</span>
              <a class="pcode-from" href={`#/inbox/t/${encodeURIComponent(c.row.id)}`}>
                <b>{from}</b>
                <span>{stamp(c.row.date)}</span>
              </a>
            </div>
            <button class="pcode-num" onClick={() => copy(c)} aria-label={t('code.copyNamed', { code: c.code.split('').join(' ') })}>
              <CodeDigits code={c.code} />
            </button>
            <div class="pcode-acts">
              <button class={`btn primary sm ${done ? 'done' : ''}`} onClick={() => copy(c)}>
                <Icon name={done ? 'tick' : 'copy'} size={16} />
                {done ? t('code.copiedShort') : t('code.copy')}
              </button>
              <button class="ib sm" aria-label={t('code.hideNamed', { name: from })} title={t('code.hide')} onClick={() => hide(c)}>
                <Icon name="x" />
              </button>
            </div>
          </section>
        );
      })}
    </>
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

const KIND_ORDER: HomeTriage['kind'][] = ['deadline', 'decide', 'reply', 'review'];

/** Open (pressed) for as long as Maillo stays open, until it's closed. */
let open = false;
let lastData: CatchUpData | null = null;
let loading = false;
let error = '';
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/** Re-renders the caller whenever Catch me up opens, closes, loads or a new visit begins. */
function useCatchUp() {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    const off = onVisits((why) => {
      // Back after a while: what's new has changed, so the next press counts again.
      if (why === 'visit') {
        lastData = null;
        open = false;
      }
      f();
    });
    return () => {
      listeners.delete(f);
      off();
    };
  }, []);
}

/** Opens Catch me up and writes it (force: again, even if nothing new came in). */
export async function pressCatchUp(force = false) {
  open = true;
  loading = true;
  error = '';
  changed();
  try {
    const d = await loadCatchUpData();
    lastData = d;
    loading = false;
    changed();
    await runCatchUp(d, force);
  } catch (e) {
    loading = false;
    error = e instanceof Error ? e.message : String(e);
  }
  changed();
}

function closeCatchUp() {
  open = false;
  changed();
}

/** Desktop web: Catch me up is a small icon on the list's title line instead of a row above the mail. */
export function CatchUpIcon() {
  useCatchUp();
  if (!catchUpAiOn()) return null;
  return (
    <button
      type="button"
      class={`ib catchup-ib ${open ? 'on' : ''}`}
      aria-label={t('catchup.button')}
      aria-pressed={open}
      title={t('catchup.button')}
      onClick={() => (open ? closeCatchUp() : pressCatchUp())}
    >
      <AiIcon action="summarize" size={18} />
    </button>
  );
}

function CatchUp() {
  useCatchUp();
  const data = lastData;
  const ai = catchUpAiOn();
  const press = pressCatchUp;
  const close = closeCatchUp;

  // Without AI there's nothing to write: the button goes, like every AI button.
  if (!ai) return null;
  if (!open) {
    if (wsMode()) return null;
    return (
      <div class="catchup-row">
        <AiButton action="summarize" sm label={t('catchup.button')} onClick={() => press()} />
      </div>
    );
  }

  const st = catchUpState();
  const writing = loading || st.status === 'loading';
  const recap = ai && data ? currentRecap(data) : null;
  const pending = ai && data ? unreadByAi(data) : 0;
  const flagged = data ? flaggedRows(data) : [];
  return (
    <section class="ai-card catchup" aria-label={t('catchup.title')} aria-busy={writing}>
      <div class="ai-card-head">
        <AiIcon action="summarize" size={18} />
        <span class="ai-card-title">{t('catchup.title')}</span>
        {recap && !writing && <span class="ai-card-meta">{t('catchup.meta', { time: stamp(new Date(recap.at)) })}</span>}
        {recap && !writing && pending > 0 && <AiButton action="summarize" sm label={t('catchup.update', { n: pending })} onClick={() => press(true)} />}
        <button class="ib sm" aria-label={t('catchup.close')} title={t('catchup.close')} onClick={close}>
          <Icon name="x" />
        </button>
      </div>
      {writing && (
        <div class="ai-loading">
          <div class="skeleton" />
          <div class="skeleton" style={{ width: '82%' }} />
        </div>
      )}
      {!writing && data && (
        <div class="ai-card-body">
          <p>{recap ? recap.text : plainRecap(data)}</p>
          {!!flagged.length && (
            <ul class="catchup-list">
              {flagged.map(({ r, k }) => (
                <li>
                  <a class="catchup-item" href={`#/inbox/t/${encodeURIComponent(r.id)}`}>
                    <span class={`htag ${k.kind}`}>{t(`catchup.kind.${k.kind}` as StringKey)}</span>
                    <b>{personName(r.lastFrom)}</b>
                    <span>{k.ask || r.subject || t('list.noSubject')}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!writing && (error || st.status === 'error') && (
        <div class="ai-error" role="alert">
          <span>{error || st.error}</span>
          <AiButton action="summarize" sm label={t('ai.retry')} onClick={() => press(true)} />
        </div>
      )}
      <span class="sr-only" aria-live="polite">{writing ? t('catchup.writing') : ''}</span>
    </section>
  );
}

/** What the AI said needs you (a reply, a decision, a review, a deadline), most pressing first. */
function flaggedRows(d: CatchUpData): { r: ThreadRow; k: HomeTriage }[] {
  return d.people
    .map((r) => ({ r, k: triageOf(r) }))
    .filter((x): x is { r: ThreadRow; k: HomeTriage } => !!x.k && x.k.kind !== 'fyi')
    .sort((a, b) => KIND_ORDER.indexOf(a.k.kind) - KIND_ORDER.indexOf(b.k.kind) || b.r.date.getTime() - a.r.date.getTime())
    .slice(0, 6);
}

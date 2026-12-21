import { useEffect, useRef, useState } from 'preact/hooks';
import {
  cachedFiles,
  canPreview,
  clearFiles,
  FILE_KINDS,
  FILE_WHENS,
  loadFiles,
  NO_FILTERS,
  previewOf,
  topSenders,
  type FileFilters,
  type FileItem,
  type FileResults,
  type FileSort
} from '../attachments';
import { locale, t, type StringKey } from '../i18n';
import { listDate, sizeLabel } from '../model';
import { go, threadHash } from '../route';
import { personName, type AppState } from '../store';
import { Menu } from './common';
import { PanelEmpty } from './SidePanel';
import { Icon } from './Icon';
import { ext, fileDragProps, openAttachment, saveAction, tint } from './files';

// Kept between visits, so coming back to the page shows the same search.
let lastFilters: FileFilters = NO_FILTERS;
let lastSort: FileSort = 'newest';

/** First pages often hold few files once filtered: fill the page a little before waiting for "Load more". */
const FILL = 18;

function useFiles(f: FileFilters) {
  const [res, setRes] = useState<FileResults | undefined>(() => cachedFiles(f));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const run = useRef(0);
  const load = async (more: boolean, fill = 0) => {
    const id = ++run.current;
    setLoading(true);
    setError(false);
    try {
      let r = await loadFiles(f, more);
      for (let i = 0; i < fill && !r.done && r.items.length < FILL && id === run.current; i++) {
        if (id === run.current) setRes(r);
        r = await loadFiles(f, true);
      }
      if (id === run.current) setRes(r);
    } catch {
      if (id === run.current) setError(true);
    } finally {
      if (id === run.current) setLoading(false);
    }
  };
  useEffect(() => {
    const hit = cachedFiles(f);
    setRes(hit);
    if (!hit) load(false, 2);
    else run.current++;
  }, [f]);
  return {
    res,
    loading,
    error,
    more: () => load(true),
    refresh: () => {
      clearFiles();
      setRes(undefined);
      load(false, 2);
    }
  };
}

export function Attachments(_: { s: AppState }) {
  const [filters, setFiltersState] = useState(lastFilters);
  const [sort, setSortState] = useState(lastSort);
  const [text, setText] = useState(filters.text);
  const { res, loading, error, more, refresh } = useFiles(filters);
  const setFilters = (patch: Partial<FileFilters>) => {
    lastFilters = { ...filters, ...patch };
    setFiltersState(lastFilters);
  };
  const setSort = (v: FileSort) => {
    lastSort = v;
    setSortState(v);
  };
  // Typing waits for a pause before asking Gmail.
  useEffect(() => {
    if (text === filters.text) return;
    const id = window.setTimeout(() => setFilters({ text }), 400);
    return () => clearTimeout(id);
  }, [text]);

  const items = res?.items ?? [];
  const filtered = filters.kind !== 'all' || !!filters.from || filters.when !== 'any' || !!filters.text.trim();
  const groups = sort === 'largest' ? [{ title: '', items: [...items].sort((a, b) => b.size - a.size) }] : byMonth(items);
  const senders = topSenders();
  const fromLabel = filters.from === '' ? t('files.from.any') : filters.from === 'me' ? t('files.from.me') : nameFor(filters.from, senders);

  return (
    <main class="pagecol" aria-labelledby="files-title">
      <div class="page-scroll">
        <div class="files">
          <header class="files-hero">
            <div class="files-head">
              <div class="files-hello">
                <span class="caps" aria-live="polite">
                  {res ? t(res.done ? 'files.count' : 'files.countMore', { n: items.length }) : ' '}
                </span>
                <h1 id="files-title">{t('nav.attachments')}</h1>
                <p>{t('files.sub')}</p>
              </div>
              <button class="ib" aria-label={t('list.refresh')} title={t('list.refresh')} onClick={refresh} disabled={loading}>
                <Icon name="refresh" />
              </button>
            </div>
            <form class="files-search" role="search" onSubmit={(e) => { e.preventDefault(); setFilters({ text }); }}>
              <Icon name="search" />
              <input
                type="search"
                value={text}
                placeholder={t('files.search')}
                aria-label={t('files.search')}
                enterKeyHint="search"
                onInput={(e) => setText((e.target as HTMLInputElement).value)}
              />
              {text && (
                <button type="button" class="ib sm" aria-label={t('files.clear')} title={t('files.clear')} onClick={() => { setText(''); setFilters({ text: '' }); }}>
                  <Icon name="x" />
                </button>
              )}
            </form>
            <div class="files-kinds" role="group" aria-label={t('files.types')}>
              {(['all', ...FILE_KINDS] as const).map((k) => (
                <button class={`chip ${filters.kind === k ? 'on' : ''}`} aria-pressed={filters.kind === k} onClick={() => setFilters({ kind: k })}>
                  {k !== 'all' && <span class="fdot" style={{ background: kindTint(k) }} aria-hidden="true" />}
                  {t(`files.kind.${k}` as StringKey)}
                </button>
              ))}
            </div>
            <div class="files-opts">
              <Menu class={`chip ${filters.from ? 'on' : ''}`} label={t('files.from')} button={<>{t('files.from')}: {fromLabel}<Icon name="chevDown" size={14} /></>}>
                {(close) => (
                  <>
                    <Pick on={filters.from === ''} onClick={() => { setFilters({ from: '' }); close(); }}>{t('files.from.any')}</Pick>
                    <Pick on={filters.from === 'me'} onClick={() => { setFilters({ from: 'me' }); close(); }}>{t('files.from.me')}</Pick>
                    {senders.length > 0 && <hr />}
                    {senders.map((a) => (
                      <Pick on={filters.from.toLowerCase() === a.email.toLowerCase()} onClick={() => { setFilters({ from: a.email }); close(); }}>
                        <span class="ell">{personName(a)}</span>
                      </Pick>
                    ))}
                  </>
                )}
              </Menu>
              <Menu class={`chip ${filters.when !== 'any' ? 'on' : ''}`} label={t('files.when')} button={<>{t(`files.when.${filters.when}`)}<Icon name="chevDown" size={14} /></>}>
                {(close) =>
                  FILE_WHENS.map((w) => (
                    <Pick on={filters.when === w} onClick={() => { setFilters({ when: w }); close(); }}>{t(`files.when.${w}`)}</Pick>
                  ))
                }
              </Menu>
              <Menu class="chip" label={t('files.sort')} align="right" button={<>{t(`files.sort.${sort}`)}<Icon name="chevDown" size={14} /></>}>
                {(close) =>
                  (['newest', 'largest'] as const).map((v) => (
                    <Pick on={sort === v} onClick={() => { setSort(v); close(); }}>{t(`files.sort.${v}`)}</Pick>
                  ))
                }
              </Menu>
              {filtered && (
                <button class="chip ghost" onClick={() => { setText(''); setFilters(NO_FILTERS); }}>
                  <Icon name="x" size={14} />
                  {t('files.reset')}
                </button>
              )}
            </div>
          </header>

          {error && !items.length && (
            <div class="page-error" role="alert">
              <span>{t('files.error')}</span>
              <button class="btn sm" onClick={refresh}>{t('files.retry')}</button>
            </div>
          )}
          {!res && loading && <Loading />}
          {res && !items.length && !loading && !error && (
            <PanelEmpty
              icon="attachments"
              title={t(filtered ? 'files.emptyFiltered' : 'files.empty')}
              sub={t(filtered ? 'files.emptyFilteredSub' : 'files.emptySub')}
            >
              {filtered && <button class="btn sm" onClick={() => { setText(''); setFilters(NO_FILTERS); }}>{t('files.reset')}</button>}
            </PanelEmpty>
          )}
          {groups.map((g) =>
            g.items.length ? (
              <section class="fgroup" aria-label={g.title || undefined}>
                {g.title && <h2 class="caps">{g.title}</h2>}
                <ul class="fgrid">
                  {g.items.map((x) => (
                    <FileCard key={x.key} x={x} />
                  ))}
                </ul>
              </section>
            ) : null
          )}
          {res && !res.done && items.length > 0 && (
            <div class="files-more">
              <button class="btn" onClick={more} disabled={loading} aria-busy={loading}>
                {loading ? t('files.loading') : t('files.more')}
              </button>
            </div>
          )}
          {res && !res.done && !items.length && !loading && !error && (
            <div class="files-more">
              <button class="btn" onClick={more}>{t('files.more')}</button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: preact.ComponentChildren }) {
  return (
    <button class="mi" role="menuitemradio" aria-checked={on} onClick={onClick}>
      <span class="mi-check" aria-hidden="true">{on && <Icon name="tick" size={15} />}</span>
      {children}
    </button>
  );
}

function FileCard({ x }: { x: FileItem }) {
  const ref = useRef<HTMLLIElement>(null);
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    if (!canPreview(x) || !ref.current) return;
    let live = true;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      previewOf(x).then((u) => live && u && setSrc(u));
    }, { rootMargin: '200px' });
    io.observe(ref.current);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [x.key]);
  const who = x.mine ? t('files.you') : personName(x.from);
  return (
    <li class="fcard" ref={ref} {...fileDragProps(x)}>
      <button class="fcard-main" onClick={() => openAttachment(x, false)} aria-label={t('files.open', { name: x.filename })} title={x.subject || x.filename}>
        <span class={`fthumb ${src ? 'has-img' : ''}`} style={{ '--ft': tint(x.mimeType) }} aria-hidden="true">
          {src ? <img src={src} alt="" loading="lazy" /> : <span class="fthumb-ext">{ext(x.filename) || 'file'}</span>}
          <span class="fsize">{sizeLabel(x.size)}</span>
        </span>
        <span class="fcard-name ell">{x.filename}</span>
        <span class="fcard-sub ell">{x.subject || ' '}</span>
      </button>
      <div class="fcard-foot">
        <span class="fcard-meta ell">
          {who} · {listDate(x.date)}
        </span>
        <button class="ib sm" aria-label={t('files.conversation')} title={t('files.conversation')} onClick={() => go(threadHash({ view: 'mail', folder: 'all', category: 'primary' }, x.threadId))}>
          <Icon name="mail" />
        </button>
        <button class="ib sm" aria-label={`${t(saveAction.label)} ${x.filename}`} title={t(saveAction.label)} onClick={() => openAttachment(x, true)}>
          <Icon name={saveAction.icon} />
        </button>
      </div>
    </li>
  );
}

function Loading() {
  return (
    <div class="fgrid files-loading" aria-busy="true" aria-label={t('files.loading')}>
      {Array.from({ length: 8 }, () => <div class="skeleton" />)}
    </div>
  );
}

const KIND_MIME: Record<string, string> = { pdf: 'pdf', doc: 'word', sheet: 'sheet', slides: 'presentation', image: 'image', archive: 'zip', media: 'media' };

function kindTint(k: string) {
  return tint(KIND_MIME[k] ?? '');
}

function nameFor(email: string, known: { name: string; email: string }[]) {
  const a = known.find((x) => x.email.toLowerCase() === email.toLowerCase());
  return a ? personName(a) : email;
}

/** Newest first, under a heading per month ("December 2026"). */
function byMonth(items: FileItem[]): { title: string; items: FileItem[] }[] {
  const out: { title: string; items: FileItem[] }[] = [];
  const loc = locale();
  for (const x of items) {
    const title = x.date.toLocaleDateString(loc, { month: 'long', year: 'numeric' });
    const cap = title.charAt(0).toLocaleUpperCase(loc) + title.slice(1);
    const g = out.at(-1);
    if (g && g.title === cap) g.items.push(x);
    else out.push({ title: cap, items: [x] });
  }
  return out;
}

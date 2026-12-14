import { useEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { htmlToText } from '../gmail/mime';
import type { Snippet } from '../gmail/types';
import { t } from '../i18n';
import { addSnippet, matchSnippets, onSnippets, pullSnippets, snippetHtml, snippetsState } from '../snippets';
import { closeCompose, toast } from '../store';
import { Icon } from './Icon';

/** ";" at the start of a line or after a space, then the name typed so far (no spaces). */
const TRIGGER = /(?:^|[\s ([{"'«])(;([^\s;]{0,40}))$/;
const PHONE = '(max-width: 900px)';

type Open = {
  /** Where the ";" was typed; none when opened from the button. */
  node?: Text;
  start?: number;
  query: string;
  pos?: { left: number; top?: number; bottom?: number };
};

function useSnippets() {
  const [st, setSt] = useState(snippetsState());
  useEffect(() => {
    const off = onSnippets(() => setSt(snippetsState()));
    pullSnippets();
    return off;
  }, []);
  return st;
}

/**
 * The ";" picker for the compose body: call the handlers from the editor's events, and render
 * `picker` next to it. `onChange` runs after a snippet goes in, so the draft saves.
 */
export function useSnippetPicker(editor: RefObject<HTMLDivElement | null>, onChange: () => void) {
  const [open, setOpen] = useState<Open | null>(null);
  const [active, setActive] = useState(0);
  const [mode, setMode] = useState<'list' | 'new'>('list');
  const [draft, setDraft] = useState({ name: '', text: '' });
  const lastRange = useRef<Range | null>(null);
  const st = useSnippets();
  const all = st.items ?? [];
  const matches = open ? matchSnippets(all, open.query) : [];

  const doc = () => editor.current?.ownerDocument ?? document;
  const isPhone = () => !!doc().defaultView?.matchMedia(PHONE).matches;

  const close = () => {
    setOpen(null);
    setMode('list');
  };

  /** Places the floating list under (or above) the ";" on wider screens; phones show it docked above the toolbar. */
  const place = (node: Text, start: number): Open['pos'] => {
    const ed = editor.current;
    const box = ed?.closest('.compose');
    if (!ed || !box || isPhone()) return undefined;
    const r = doc().createRange();
    r.setStart(node, start);
    r.setEnd(node, Math.min(start + 1, node.length));
    const at = r.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const left = Math.max(12, Math.min(at.left - b.left, b.width - 332));
    return b.bottom - at.bottom > 260 ? { left, top: at.bottom - b.top + 6 } : { left, bottom: b.bottom - at.top + 6 };
  };

  const remember = () => {
    const sel = doc().getSelection();
    if (sel?.rangeCount && editor.current?.contains(sel.anchorNode)) lastRange.current = sel.getRangeAt(0).cloneRange();
  };

  const onInput = () => {
    remember();
    const sel = doc().getSelection();
    const n = sel?.anchorNode;
    if (!sel || !sel.isCollapsed || !n || n.nodeType !== Node.TEXT_NODE) {
      if (open?.node) close();
      return;
    }
    const text = n as Text;
    const m = TRIGGER.exec(text.data.slice(0, sel.anchorOffset));
    if (!m) {
      if (open?.node) close();
      return;
    }
    const start = sel.anchorOffset - m[1].length;
    if (!open || open.query !== m[2]) setActive(0);
    setMode('list');
    setOpen({ node: text, start, query: m[2], pos: place(text, start) });
  };

  const insert = (s: Snippet) => {
    const ed = editor.current;
    if (!ed) return;
    ed.focus();
    const d = doc();
    const sel = d.getSelection();
    const r = d.createRange();
    if (open?.node && open.start !== undefined && open.node.isConnected) {
      // Replace the ";name" that was typed.
      const caret = sel?.anchorNode === open.node ? sel.anchorOffset : open.start + 1 + open.query.length;
      r.setStart(open.node, open.start);
      r.setEnd(open.node, Math.min(Math.max(caret, open.start + 1), open.node.length));
    } else if (lastRange.current && ed.contains(lastRange.current.startContainer)) {
      r.setStart(lastRange.current.startContainer, lastRange.current.startOffset);
      r.setEnd(lastRange.current.endContainer, lastRange.current.endOffset);
    } else {
      r.setStart(ed, 0);
      r.collapse(true);
    }
    sel?.removeAllRanges();
    sel?.addRange(r);
    d.execCommand('insertHTML', false, snippetHtml(s.text));
    close();
    onChange();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open || mode !== 'list') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    } else if (matches.length && (e.key === 'Enter' || e.key === 'Tab')) {
      e.preventDefault();
      e.stopPropagation();
      insert(matches[Math.min(active, matches.length - 1)]);
    }
  };

  /** Text for a new snippet: the selection in the message, or the message without its signature and quote. */
  const messageText = () => {
    const ed = editor.current;
    if (!ed) return '';
    const r = lastRange.current;
    const div = doc().createElement('div');
    if (r && !r.collapsed && ed.contains(r.commonAncestorContainer)) div.append(r.cloneContents());
    else {
      div.innerHTML = ed.innerHTML;
      div.querySelectorAll('.mm-signature, .gmail_quote, blockquote[type="cite"]').forEach((x) => x.remove());
    }
    return htmlToText(div.innerHTML);
  };

  const startNew = () => {
    const text = messageText();
    setDraft({ name: text.split('\n')[0].slice(0, 40).trim(), text });
    setMode('new');
    if (!open) setOpen({ query: '' });
  };

  const toggle = () => {
    if (open) return close();
    remember();
    setActive(0);
    setMode('list');
    setOpen({ query: '' });
  };

  /** Typing elsewhere closes a list opened by ";". */
  const onBlur = () => {
    remember();
    setTimeout(() => {
      const a = doc().activeElement;
      if (a === editor.current || a?.closest('.snip-pick')) return;
      setOpen((o) => (o?.node ? null : o));
    }, 150);
  };

  const manage = () => {
    close();
    // On phones the message covers Settings: keep it as a draft and close it.
    if (isPhone()) closeCompose();
    location.hash = '#/settings/snippets';
  };

  const picker = open && (
    <SnippetPanel
      open={open}
      mode={mode}
      loading={!st.items && !st.error}
      failed={st.error}
      matches={matches}
      active={active}
      draft={draft}
      setDraft={setDraft}
      setQuery={(query) => {
        setActive(0);
        setOpen({ ...open, query });
      }}
      setActive={setActive}
      onPick={insert}
      onClose={() => {
        close();
        editor.current?.focus();
      }}
      onNew={startNew}
      onManage={manage}
      onSave={() => {
        const name = draft.name.trim();
        if (!name || !draft.text.trim()) return;
        addSnippet(name, draft.text);
        toast(t('snippets.saved', { name }));
        setMode('list');
        setOpen({ query: '' });
      }}
      onRetry={() => pullSnippets(true)}
    />
  );

  return { onInput, onKeyDown, onBlur, remember, toggle, picker, isOpen: !!open };
}

function SnippetPanel(p: {
  open: Open;
  mode: 'list' | 'new';
  loading: boolean;
  failed: boolean;
  matches: Snippet[];
  active: number;
  draft: { name: string; text: string };
  setDraft: (d: { name: string; text: string }) => void;
  setQuery: (q: string) => void;
  setActive: (i: number) => void;
  onPick: (s: Snippet) => void;
  onClose: () => void;
  onNew: () => void;
  onManage: () => void;
  onSave: () => void;
  onRetry: () => void;
}) {
  const { open, matches } = p;
  const fromButton = !open.node;
  const listRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const style = open.pos ? { left: `${open.pos.left}px`, top: open.pos.top !== undefined ? `${open.pos.top}px` : 'auto', bottom: open.pos.bottom !== undefined ? `${open.pos.bottom}px` : 'auto' } : undefined;

  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [p.active, matches.length]);
  useEffect(() => {
    if (p.mode === 'new') nameRef.current?.focus();
    // From the button on a wider screen, the search takes the keys; phones keep the keyboard closed until it's tapped.
    else if (fromButton && !(searchRef.current?.ownerDocument.defaultView?.matchMedia(PHONE).matches ?? false)) searchRef.current?.focus();
  }, [p.mode]);

  if (p.mode === 'new') {
    return (
      <form
        class={`snip-pick ${open.pos ? 'float' : ''}`}
        style={style}
        onSubmit={(e) => {
          e.preventDefault();
          p.onSave();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            p.onClose();
          }
        }}
      >
        <div class="snip-head">
          <b>{t('snippets.new')}</b>
          <button type="button" class="ib sm" aria-label={t('misc.close')} title={t('misc.close')} onClick={p.onClose}><Icon name="x" size={16} /></button>
        </div>
        <div class="snip-form">
          <label class="sr-only" for="snip-new-name">{t('snippets.name')}</label>
          <input id="snip-new-name" ref={nameRef} class="input" placeholder={t('snippets.name')} value={p.draft.name} maxLength={80} onInput={(e) => p.setDraft({ ...p.draft, name: (e.target as HTMLInputElement).value })} />
          <label class="sr-only" for="snip-new-text">{t('snippets.text')}</label>
          <textarea id="snip-new-text" class="input textarea" rows={4} placeholder={t('snippets.textPlaceholder')} value={p.draft.text} onInput={(e) => p.setDraft({ ...p.draft, text: (e.target as HTMLTextAreaElement).value })} />
          <div class="snip-form-acts">
            <button type="button" class="btn sm" onClick={p.onClose}>{t('settings.cancel')}</button>
            <button type="submit" class="btn primary sm" disabled={!p.draft.name.trim() || !p.draft.text.trim()}>{t('snippets.save')}</button>
          </div>
        </div>
      </form>
    );
  }

  return (
    <div class={`snip-pick ${open.pos ? 'float' : ''}`} style={style} role="dialog" aria-label={t('snippets.title')}>
      <div class="snip-head">
        {fromButton ? (
          <>
            <label class="sr-only" for="snip-search">{t('snippets.search')}</label>
            <input
              id="snip-search"
              ref={searchRef}
              class="snip-search"
              placeholder={t('snippets.search')}
              value={open.query}
              autoComplete="off"
              onInput={(e) => p.setQuery((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  p.onClose();
                } else if (matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                  e.preventDefault();
                  p.setActive((p.active + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
                } else if (e.key === 'Enter' && matches.length) {
                  e.preventDefault();
                  p.onPick(matches[Math.min(p.active, matches.length - 1)]);
                }
              }}
            />
          </>
        ) : (
          <span class="snip-q">{open.query ? `;${open.query}` : t('snippets.typeToFilter')}</span>
        )}
        <button type="button" class="ib sm" aria-label={t('misc.close')} title={t('misc.close')} onMouseDown={(e) => e.preventDefault()} onClick={p.onClose}><Icon name="x" size={16} /></button>
      </div>
      <div class="snip-list" role="listbox" ref={listRef} aria-label={t('snippets.title')}>
        {p.loading ? (
          <p class="snip-empty">{t('misc.loading')}</p>
        ) : p.failed ? (
          <p class="snip-empty">
            {t('snippets.failed')} <button type="button" class="btn sm" onClick={p.onRetry}>{t('list.retry')}</button>
          </p>
        ) : !matches.length ? (
          <p class="snip-empty">{open.query ? t('snippets.noMatch', { q: open.query }) : t('snippets.none')}</p>
        ) : (
          matches.map((s, i) => (
            <button
              type="button"
              role="option"
              aria-selected={i === p.active}
              class={`snip-item ${i === p.active ? 'active' : ''}`}
              // Keep the caret in the message on desktop, so the snippet goes where it was.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => p.setActive(i)}
              onClick={() => p.onPick(s)}
            >
              <b class="ell">{s.name}</b>
              <span class="snip-prev">{s.text.replace(/\s*\n\s*/g, ' ')}</span>
            </button>
          ))
        )}
      </div>
      <div class="snip-foot">
        <button type="button" class="btn sm" onMouseDown={(e) => e.preventDefault()} onClick={p.onNew}><Icon name="plus" size={16} />{t('snippets.saveMessage')}</button>
        <button type="button" class="btn sm" onClick={p.onManage}>{t('snippets.manage')}</button>
      </div>
    </div>
  );
}

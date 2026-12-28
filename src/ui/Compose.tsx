import DOMPurify from 'dompurify';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { holdQuotedImages, htmlToText, parseAddressList, type Address } from '../gmail/mime';
import { SEND_COMMAND_EVENT } from '../commands';
import { config, isMac, isNative } from '../config';
import { getPrefs } from '../prefs';
import { t, type StringKey } from '../i18n';
import { sizeLabel } from '../model';
import { addComposeFiles, closeCompose, discardCompose, getState, onComposeFlush, saveDraft, sendCompose, signatureBlock, signatureHtml, toast, updateCompose, type AppState, type ComposeState } from '../store';
import { aiActionsOn } from '../ai';
import { AiButton } from './AiButton';
import type { AiPanel } from './ComposeAi';
import { lazy } from './lazy';
import { popInCompose, popOutCompose } from './Popout';
import { composeWindow, macComposeWindows, popOutToMacWindow } from '../macWindows';
import { Avatar } from './common';
import { Icon } from './Icon';
import { useSnippetPicker } from './SnippetPicker';

const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/;

const ProofreadPanel = lazy(() => import('./ComposeAi').then((m) => m.ProofreadPanel));
const DraftPanel = lazy(() => import('./ComposeAi').then((m) => m.DraftPanel));

export function Compose({ s, c }: { s: AppState; c: ComposeState }) {
  const editor = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [fmt, setFmt] = useState(true);
  const [showQuoted, setShowQuoted] = useState(false);
  const [ai, setAi] = useState<AiPanel>(c.ai && aiActionsOn() ? 'draft' : null);
  // Bumped so asking to proofread again starts a fresh check.
  const [aiRun, setAiRun] = useState(0);
  const saveTimer = useRef<number | undefined>(undefined);
  const htmlTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (editor.current) {
      // A reopened draft can hold another sender's mail: its style sheets would restyle Maillo itself.
      const html = DOMPurify.sanitize(c.html, { FORBID_TAGS: ['style', 'link', 'meta'] });
      editor.current.innerHTML = getPrefs().images === 'always' ? html : holdQuotedImages(html);
      const target = c.to.length ? editor.current : editor.current.ownerDocument.getElementById(`to-${c.key}`);
      (target as HTMLElement | null)?.focus();
    }
    return () => {
      clearTimeout(saveTimer.current);
      clearTimeout(htmlTimer.current);
    };
  }, []);

  const scheduleSave = () => {
    clearTimeout(saveTimer.current);
    // Each save uploads the whole message: with large files attached, save less often.
    const heavy = (getState().compose?.attachments ?? []).reduce((n, a) => n + a.size, 0) > 2 * 1024 * 1024;
    saveTimer.current = window.setTimeout(() => saveDraft(), heavy ? 15_000 : 2500);
  };

  const patch = (p: Partial<ComposeState>) => {
    updateCompose(p);
    scheduleSave();
  };

  const syncHtml = () => {
    clearTimeout(htmlTimer.current);
    htmlTimer.current = window.setTimeout(takeHtml, 300);
    scheduleSave();
  };
  const takeHtml = () => {
    clearTimeout(htmlTimer.current);
    htmlTimer.current = undefined;
    if (editor.current) updateCompose({ html: editor.current.innerHTML });
  };

  // Whatever takes the message off the screen first asks for the last words typed, in the text and in the
  // recipient fields (typed there and not confirmed yet, an address would be left out).
  const fields = useRef(new Map<string, () => void>());
  useLayoutEffect(
    () =>
      onComposeFlush(c.key, () => {
        fields.current.forEach((commit) => commit());
        if (htmlTimer.current) takeHtml();
      }),
    []
  );

  // Switching the From address swaps in that address's signature (or removes it when it has none).
  const changeFrom = (from: string) => {
    const ed = editor.current;
    if (ed) {
      const inner = DOMPurify.sanitize(signatureHtml(from));
      const block = ed.querySelector<HTMLElement>('.mm-signature');
      if (block) {
        if (inner) block.innerHTML = inner;
        else {
          const prev = block.previousElementSibling;
          if (prev?.tagName === 'BR') prev.remove();
          block.remove();
        }
      } else if (inner) {
        const div = ed.ownerDocument.createElement('div');
        div.className = 'mm-signature';
        div.innerHTML = inner;
        ed.append(ed.ownerDocument.createElement('br'), div);
      }
    }
    patch({ from, ...(ed ? { html: ed.innerHTML } : {}) });
  };

  const exec = (cmd: string, value?: string) => {
    editor.current?.focus();
    // The editor may live in the pop-out window, which has its own document.
    (editor.current?.ownerDocument ?? document).execCommand(cmd, false, value);
    syncHtml();
  };

  const addFiles = (files: FileList | File[]) => {
    addComposeFiles(c.key, Array.from(files));
    scheduleSave();
  };

  const send = () => {
    clearTimeout(saveTimer.current);
    sendCompose();
  };

  // ⌘↩ in the iOS app's menu bar or keyboard commands (src/ui/Keys.tsx).
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    const on = () => sendRef.current();
    window.addEventListener(SEND_COMMAND_EVENT, on);
    return () => window.removeEventListener(SEND_COMMAND_EVENT, on);
  }, []);

  const snippetsOn = config.features.snippets || config.demo;
  const snip = useSnippetPicker(editor, () => syncHtml());

  const onKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      send();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCompose();
    }
  };

  const title = c.subject || t((c.mode === 'forward' ? 'compose.forward' : c.mode === 'reply' || c.mode === 'replyAll' ? 'compose.reply' : 'compose.new') as StringKey);
  const status = c.status === 'saving' ? t('compose.saving') : c.status === 'saved' ? t('compose.saved') : '';
  const fromOptions = s.sendAs.filter((x) => !x.verificationStatus || x.verificationStatus === 'accepted');

  // The iOS app (iPhone and iPad): a sheet like Mail's, sliding up over the app, with Cancel and Send in its own
  // bar; swiping its bar down puts it away (keeping the draft). No minimize, maximize or pop-out there.
  // The Mac app keeps the web's compose window.
  const sheet = isNative && !isMac && !c.popout;
  const min = c.minimized && !c.popout && !sheet;
  const close = () => closeCompose();
  const drag = useSheetDrag(close);

  return (
    <>
    {sheet && <div class="sheet-scrim" aria-hidden="true" />}
    <div
      ref={drag.ref}
      class={`compose ${sheet ? 'sheet' : ''} ${c.popout ? 'popped' : ''} ${c.maximized && !c.popout && !sheet ? 'max' : ''} ${min ? 'min' : ''}`}
      role="dialog"
      aria-label={title}
      onKeyDown={onKey}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
      }}
    >
      {sheet && (
        <div class="sheet-head" {...drag.handle}>
          <span class="sheet-grab" aria-hidden="true" />
          <button class="sheet-btn sheet-cancel" aria-label={t('compose.close')} title={t('compose.close')} onClick={close}><Icon name="x" size={20} /></button>
          <div class="sheet-title">
            <b class="ell">{title}</b>
            <span class="st" aria-live="polite">{status}</span>
          </div>
          <button class="sheet-btn sheet-send" aria-label={t('compose.send')} title={t('compose.send')} onClick={send}><Icon name="arrowUp" size={20} /></button>
        </div>
      )}
      {!sheet && <div class="compose-head" onDblClick={() => !c.popout && updateCompose({ minimized: !c.minimized })}>
        <b class="ell">{title}</b>
        {(!c.minimized || c.popout) && <span class="st" aria-live="polite">{status}</span>}
        {c.popout ? (
          <button class="ib sm" aria-label={t('compose.popIn')} title={t('compose.popIn')} onClick={() => { takeHtml(); popInCompose(); }}>
            <Icon name="popIn" />
          </button>
        ) : (
          <>
            {/* A Mac compose window shows only the message: nothing to minimize, expand or pop out. */}
            {!composeWindow && <button class="ib sm" aria-label={t('compose.minimize')} title={t('compose.minimize')} onClick={() => updateCompose({ minimized: !c.minimized, maximized: false })}>
              <Icon name={c.minimized ? 'chevUp' : 'minimize'} />
            </button>}
            {/* The iPhone and iPad app's web view can't open windows; the Mac app opens one of its own. */}
            {(!isNative || (macComposeWindows && !composeWindow)) && <button class="ib sm desk-only" aria-label={t('compose.popOut')} title={t('compose.popOut')} onClick={() => { takeHtml(); if (macComposeWindows) void popOutToMacWindow(); else if (!popOutCompose()) toast(t('compose.popupBlocked')); }}>
              <Icon name="external" />
            </button>}
            {!composeWindow && <button class="ib sm desk-only" aria-label={t('compose.expand')} title={t('compose.expand')} onClick={() => updateCompose({ maximized: !c.maximized, minimized: false })}>
              <Icon name="maximize" />
            </button>}
          </>
        )}
        <button class="ib sm" aria-label={t('compose.close')} title={t('compose.close')} onClick={close}>
          <Icon name="x" />
        </button>
      </div>}

      <div class="compose-body" style={{ display: min ? 'none' : 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        {fromOptions.length > 1 && (
          <div class="field">
            <label for={`from-${c.key}`}>{t('compose.from')}</label>
            <select id={`from-${c.key}`} class="bare" value={c.from} onChange={(e) => changeFrom((e.target as HTMLSelectElement).value)}>
              {fromOptions.map((x) => (
                <option value={x.sendAsEmail}>{x.displayName ? `${x.displayName} <${x.sendAsEmail}>` : x.sendAsEmail}</option>
              ))}
            </select>
          </div>
        )}
        <RecipientField id={`to-${c.key}`} fields={fields.current} label={t('compose.to')} value={c.to} recent={s.recent} onChange={(to) => patch({ to })}>
          {!c.showCc && (
            <span style={{ marginLeft: 'auto', display: 'flex', gap: '10px', fontSize: 'calc(13px * var(--ts, 1))' }}>
              <button onClick={() => updateCompose({ showCc: true })}>{t('compose.cc')}</button>
              <button onClick={() => updateCompose({ showCc: true })}>{t('compose.bcc')}</button>
            </span>
          )}
        </RecipientField>
        {c.showCc && <RecipientField id={`cc-${c.key}`} fields={fields.current} label={t('compose.cc')} value={c.cc} recent={s.recent} onChange={(cc) => patch({ cc })} />}
        {c.showCc && <RecipientField id={`bcc-${c.key}`} fields={fields.current} label={t('compose.bcc')} value={c.bcc} recent={s.recent} onChange={(bcc) => patch({ bcc })} />}
        <div class="field">
          <label for={`subj-${c.key}`}>{t('compose.subject')}</label>
          <input id={`subj-${c.key}`} class="bare" value={c.subject} onInput={(e) => patch({ subject: (e.target as HTMLInputElement).value })} />
        </div>

        <div
          ref={editor}
          class="editor"
          contentEditable
          role="textbox"
          aria-multiline="true"
          aria-label={t('compose.body')}
          spellcheck
          onInput={() => {
            syncHtml();
            if (snippetsOn) snip.onInput();
          }}
          onKeyDown={snippetsOn ? snip.onKeyDown : undefined}
          onKeyUp={snippetsOn ? snip.remember : undefined}
          onMouseUp={snippetsOn ? snip.remember : undefined}
          onBlur={snippetsOn ? snip.onBlur : undefined}
          onPaste={(e) => {
            const html = e.clipboardData?.getData('text/html');
            if (!html) return;
            e.preventDefault();
            (editor.current?.ownerDocument ?? document).execCommand('insertHTML', false, DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'meta', 'link'] }));
            syncHtml();
          }}
        />

        {c.quoted && (
          <div class="quoted">
            <button class="trim-btn" aria-label={t('compose.showQuoted')} title={t('compose.showQuoted')} aria-expanded={showQuoted} onClick={() => setShowQuoted(!showQuoted)}>···</button>
            {showQuoted && <div class="quoted-body" style={{ whiteSpace: 'pre-wrap', marginTop: '8px' }}>{htmlToText(c.quoted)}</div>}
          </div>
        )}

        {c.attachments.some((a) => !a.contentId) && (
          <div class="c-atts">
            {c.attachments.filter((a) => !a.contentId).map((a) => (
              <span class="c-att">
                <Icon name="clip" size={14} />
                <span class="ell">{a.filename}</span>
                <span style={{ color: 'var(--muted)', fontSize: 'calc(12px * var(--ts, 1))', flex: 'none' }}>{a.loading ? '…' : sizeLabel(a.size)}</span>
                <button class="ib sm" aria-label={t('compose.removeAttachment', { name: a.filename })} onClick={() => patch({ attachments: c.attachments.filter((x) => x.id !== a.id) })}>
                  <Icon name="x" size={14} />
                </button>
              </span>
            ))}
          </div>
        )}

        {ai === 'proof' && <ProofreadPanel key={aiRun} editor={editor} onChange={() => syncHtml()} onClose={() => setAi(null)} />}
        {ai === 'draft' && (
          <DraftPanel
            c={c}
            start={c.ai}
            editor={editor}
            onInsert={(subject) => {
              if (subject && !getState().compose?.subject) patch({ subject });
              takeHtml();
              scheduleSave();
              setAi(null);
            }}
            onClose={() => setAi(null)}
          />
        )}

        {snippetsOn && snip.picker}

        {fmt && (
          <div class="fmtbar" role="toolbar" aria-label="Formatting">
            <button class="ib" aria-label={t('compose.undo')} title={t('compose.undo')} onClick={() => exec('undo')}><Icon name="undo" /></button>
            <button class="ib" aria-label={t('compose.redo')} title={t('compose.redo')} onClick={() => exec('redo')}><Icon name="redo" /></button>
            <span class="sep" />
            <button class="ib" aria-label={t('compose.bold')} title={t('compose.bold')} onClick={() => exec('bold')}><Icon name="bold" /></button>
            <button class="ib" aria-label={t('compose.italic')} title={t('compose.italic')} onClick={() => exec('italic')}><Icon name="italic" /></button>
            <button class="ib" aria-label={t('compose.underline')} title={t('compose.underline')} onClick={() => exec('underline')}><Icon name="underline" /></button>
            <button class="ib" aria-label={t('compose.strike')} title={t('compose.strike')} onClick={() => exec('strikeThrough')}><Icon name="strike" /></button>
            <span class="sep" />
            <button class="ib" aria-label={t('compose.numbers')} title={t('compose.numbers')} onClick={() => exec('insertOrderedList')}><Icon name="listNum" /></button>
            <button class="ib" aria-label={t('compose.bullets')} title={t('compose.bullets')} onClick={() => exec('insertUnorderedList')}><Icon name="list" /></button>
            <button class="ib" aria-label={t('compose.quote')} title={t('compose.quote')} onClick={() => exec('formatBlock', 'blockquote')}><Icon name="quote" /></button>
            <button class="ib" aria-label={t('compose.clear')} title={t('compose.clear')} onClick={() => exec('removeFormat')}><Icon name="clearFormat" /></button>
          </div>
        )}

        <div class="compose-foot">
          <button class="sendbtn" onClick={send} title="Ctrl/⌘ + Enter">{t('compose.send')}</button>
          <button class="ib" aria-pressed={fmt} aria-label="Formatting" title="Formatting" onClick={() => setFmt(!fmt)} style={fmt ? { background: 'var(--hover)', color: 'var(--ink)' } : undefined}>
            {/* "Aa", like Mail's format button: an italic I read as a second italic button. */}
            <Icon name="textFormat" />
          </button>
          <button class="ib" style={{ color: 'var(--c-scheduled)' }} aria-label={t('compose.attach')} title={t('compose.attach')} onClick={() => fileInput.current?.click()}>
            <Icon name="clip" />
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const el = e.target as HTMLInputElement;
              if (el.files?.length) addFiles(el.files);
              el.value = '';
            }}
          />
          <button
            class="ib"
            style={{ color: 'var(--c-sent)' }}
            aria-label={t('compose.link')}
            title={t('compose.link')}
            onClick={() => {
              const url = prompt(t('compose.linkPrompt'), 'https://');
              if (url && /^(https?:|mailto:)/i.test(url)) exec('createLink', url);
            }}
          >
            <Icon name="link" />
          </button>
          {s.sendAs.find((x) => x.sendAsEmail === c.from)?.signature && (
            <button
              class="ib"
              style={{ color: 'var(--c-drafts)' }}
              aria-label={t('compose.signature')}
              title={t('compose.signature')}
              onClick={() => exec('insertHTML', `<div class="mm-signature">${signatureBlock(DOMPurify.sanitize(s.sendAs.find((x) => x.sendAsEmail === c.from)!.signature!))}</div>`)}
            >
              <Icon name="signature" />
            </button>
          )}
          {snippetsOn && (
            <button
              class="ib"
              style={{ color: 'var(--c-snooze)' }}
              aria-label={t('snippets.insert')}
              title={t('snippets.insertHint')}
              aria-expanded={snip.isOpen}
              onMouseDown={(e) => e.preventDefault()}
              onClick={snip.toggle}
            >
              <Icon name="snippet" />
            </button>
          )}
          {aiActionsOn() && (
            <span class="ai-acts">
              <AiButton action="proofread" sm label={t('ai.proofread')} onClick={() => { setAi('proof'); setAiRun((n) => n + 1); }} />
              <AiButton action="draft" sm label={t('ai.draft')} onClick={() => setAi(ai === 'draft' ? null : 'draft')} />
            </span>
          )}
          <button class="ib" style={{ marginLeft: 'auto', color: 'var(--c-trash)' }} aria-label={t('compose.discard')} title={t('compose.discard')} onClick={discardCompose}>
            <Icon name="trash" />
          </button>
        </div>
      </div>
    </div>
    </>
  );
}

/**
 * The compose sheet's bar can be dragged down, like an iOS sheet: it follows the finger, and let go far enough (or
 * flicked) it slides away and `close` runs; otherwise it springs back.
 */
function useSheetDrag(close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const st = useRef<{ y: number; t: number; dy: number } | null>(null);
  const set = (dy: number, anim: boolean) => {
    const el = ref.current;
    if (!el) return;
    el.style.transition = anim ? 'transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none';
    el.style.transform = dy ? `translateY(${dy}px)` : '';
    el.previousElementSibling?.setAttribute('style', `opacity: ${Math.max(0, 1 - dy / 500)}`);
  };
  const handle = {
    onPointerDown: (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      st.current = { y: e.clientY, t: e.timeStamp, dy: 0 };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent) => {
      const g = st.current;
      if (!g) return;
      g.dy = Math.max(0, e.clientY - g.y);
      set(g.dy, false);
    },
    onPointerUp: (e: PointerEvent) => {
      const g = st.current;
      st.current = null;
      if (!g) return;
      const speed = g.dy / Math.max(1, e.timeStamp - g.t);
      if (g.dy > 140 || (g.dy > 30 && speed > 0.6)) {
        set(window.innerHeight, true);
        window.setTimeout(close, 220);
      } else set(0, true);
    },
    onPointerCancel: () => {
      st.current = null;
      set(0, true);
    }
  };
  return { ref, handle };
}

function RecipientField({
  id,
  label,
  value,
  recent,
  fields,
  onChange,
  children
}: {
  id: string;
  label: string;
  value: Address[];
  recent: Address[];
  /** Where the field leaves the way to confirm what's typed in it, for when the message is sent or closed. */
  fields: Map<string, () => void>;
  onChange: (v: Address[]) => void;
  children?: ComponentChildren;
}) {
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const q = text.trim().toLowerCase();
  const taken = new Set(value.map((a) => a.email.toLowerCase()));
  const suggestions = q
    ? recent.filter((a) => !taken.has(a.email.toLowerCase()) && (a.email.toLowerCase().includes(q) || a.name.toLowerCase().includes(q))).slice(0, 6)
    : [];

  const commit = (raw = text) => {
    const parsed = parseAddressList(raw).filter((a) => a.email);
    if (parsed.length) onChange([...value, ...parsed.filter((a) => !taken.has(a.email.toLowerCase()))]);
    setText('');
    setActive(0);
  };
  const input = useRef<HTMLInputElement>(null);
  const commitTyped = () => {
    // Read from the field itself: the last key may not have been drawn yet.
    const typed = input.current?.value ?? '';
    if (!typed.trim()) return;
    input.current!.value = '';
    commit(typed);
  };
  fields.set(id, commitTyped);
  useEffect(() => () => void fields.delete(id), []);

  return (
    <div class="field">
      <label for={id}>{label}</label>
      {value.map((a) => (
        <span class={`rchip ${EMAIL.test(a.email) ? '' : 'bad'}`} title={a.email}>
          <Avatar a={a} size="sm" />
          <span class="ell">{a.name || a.email}</span>
          <button aria-label={t('compose.removeRecipient', { name: a.name || a.email })} onClick={() => onChange(value.filter((x) => x !== a))}>
            <Icon name="x" size={12} />
          </button>
        </span>
      ))}
      <input
        ref={input}
        id={id}
        class="bare"
        value={text}
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={suggestions.length > 0}
        onInput={(e) => {
          const v = (e.target as HTMLInputElement).value;
          if (/[,;]\s*$/.test(v)) commit(v);
          else setText(v);
        }}
        onKeyDown={(e) => {
          if (suggestions.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length);
          } else if ((e.key === 'Enter' || e.key === 'Tab') && text.trim()) {
            if (e.key === 'Enter') e.preventDefault();
            const pick = suggestions[active];
            if (pick) {
              e.preventDefault();
              onChange([...value, pick]);
              setText('');
            } else commit();
          } else if (e.key === 'Backspace' && !text && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => setTimeout(() => fields.get(id)?.(), 120)}
        onPaste={(e) => {
          const v = e.clipboardData?.getData('text') ?? '';
          if (/[,;\n]/.test(v)) {
            e.preventDefault();
            commit(v.replace(/\n/g, ','));
          }
        }}
      />
      {children}
      {suggestions.length > 0 && (
        <div class="suggest" role="listbox">
          {suggestions.map((a, i) => (
            <button
              role="option"
              aria-selected={i === active}
              class={`mi ${i === active ? 'active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                onChange([...value, a]);
                setText('');
              }}
            >
              <Avatar a={a} size="sm" />
              <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span class="ell">{a.name || a.email}</span>
                {a.name && <span class="ell" style={{ fontSize: 'calc(12px * var(--ts, 1))', color: 'var(--muted)' }}>{a.email}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

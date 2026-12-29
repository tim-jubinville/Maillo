import DOMPurify from 'dompurify';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { b64urlToBase64, htmlToText, textToHtml, type ParsedMessage } from '../gmail/mime';
import { t } from '../i18n';
import { memo } from 'preact/compat';
import { setPrefs, type Prefs } from '../prefs';
import { api } from '../store';
import { pool } from '../gmail/api';
import { bindSwipe } from '../mobile';
import { Icon } from './Icon';
import { textScale } from '../theme';
import { secureImages } from '../remoteImages';

const safeLinks = (node: Element) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
};
DOMPurify.addHook('afterSanitizeAttributes', safeLinks);

/** Its own sanitizer, so mail being written isn't touched by secureImages. */
const mailPurify = DOMPurify(window);
mailPurify.addHook('afterSanitizeAttributes', safeLinks);
mailPurify.addHook('afterSanitizeAttributes', secureImages);

/** Inline (cid:) images already fetched, as data URLs, by message and content id. */
const inlineImages = new Map<string, string>();

async function inlineImage(a: ParsedMessage['attachments'][number]): Promise<string> {
  const data = a.inlineData ?? (a.attachmentId ? await api.getAttachment(a.messageId, a.attachmentId) : '');
  return data ? `data:${a.mimeType};base64,${b64urlToBase64(data)}` : '';
}

const REMOTE = /<img[^>]+src\s*=\s*["']?\s*(https?:)?\/\/|url\(\s*["']?\s*(https?:)?\/\//i;

// Quoted earlier messages: Gmail, Apple Mail, Yahoo, Thunderbird, Proton, and Outlook's reply header (which starts a tail).
const QUOTE_BLOCKS = '.mm-textquote, .gmail_quote, blockquote[type=cite], .yahoo_quoted, .protonmail_quote, div[name="messageReplySection"], div[id^="mail-editor-reference-message-container"]';
const QUOTE_TAILS = '#divRplyFwdMsg, #appendonsend, .moz-cite-prefix';
const FORWARD = /^\s*(-{3,}\s*forwarded message|begin forwarded message|-{3,}\s*message transf[ée]r[ée]|d[ée]but du message r[ée]exp[ée]di[ée])/i;
const TEXT_QUOTE_START = /^(on .{3,200} wrote:|le .{3,200} a [ée]crit\s?:|-{2,}\s*original message\s*-{2,}|-{2,}\s*message d'origine\s*-{2,}|from: .+|de\s?: .+)\s*$/i;

/**
 * Marks quoted earlier messages with data-mq so they can be hidden. Forwarded messages, and
 * messages that are nothing but a quote, are left alone.
 */
function markQuotes(bodyHtml: string): { html: string; found: boolean } {
  const doc = new DOMParser().parseFromString(`<body>${bodyHtml}</body>`, 'text/html');
  const marked: Element[] = [];
  doc.body.querySelectorAll(QUOTE_BLOCKS).forEach((el) => {
    if (!marked.some((m) => m.contains(el)) && !FORWARD.test(el.textContent ?? '')) marked.push(el);
  });
  const tail = doc.body.querySelector(QUOTE_TAILS);
  if (tail && !marked.some((m) => m.contains(tail))) {
    // Outlook: the header block and everything after it at the same level (plus a separator line just before it).
    const prev = tail.previousElementSibling;
    if (prev?.tagName === 'HR') marked.push(prev);
    for (let el: Element | null = tail; el; el = el.nextElementSibling) marked.push(el);
  }
  if (!marked.length) return { html: bodyHtml, found: false };
  marked.forEach((el) => el.setAttribute('data-mq', ''));
  const clone = doc.body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-mq]').forEach((el) => el.remove());
  if (!(clone.textContent ?? '').trim() && !clone.querySelector('img')) return { html: bodyHtml, found: false };
  return { html: doc.body.innerHTML, found: true };
}

/** Plain-text emails: split off the quoted tail ("On … wrote:" followed by "> " lines, or an original-message header). */
function splitTextQuote(text: string): { main: string; quoted: string } {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    const next = lines.slice(i + 1).find((x) => x.trim());
    const startsQuote = (TEXT_QUOTE_START.test(l) && (/^(-|from|de)/i.test(l) || next?.trim().startsWith('>'))) || (l.startsWith('>') && lines.slice(i).every((x) => !x.trim() || x.trim().startsWith('>')));
    if (startsQuote && lines.slice(0, i).join('\n').trim() && !FORWARD.test(lines.slice(i).join('\n'))) {
      return { main: lines.slice(0, i).join('\n').replace(/\s+$/, ''), quoted: lines.slice(i).join('\n') };
    }
  }
  return { main: text, quoted: '' };
}

/** A message's own words as plain text, without the quoted earlier messages (for AI summaries and drafts). */

/** A key pressed inside an email's frame, passed on to the page's shortcuts (Keys.tsx). */
function forwardKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
  const copy = new KeyboardEvent('keydown', {
    key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey,
    repeat: e.repeat, bubbles: true, cancelable: true
  });
  if (!document.dispatchEvent(copy)) e.preventDefault();
}

export function messageMainText(m: ParsedMessage): string {
  if (m.html) {
    const { html, found } = markQuotes(m.html);
    if (!found) return htmlToText(html);
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    doc.body.querySelectorAll('[data-mq]').forEach((el) => el.remove());
    return htmlToText(doc.body.innerHTML);
  }
  return splitTextQuote(m.text).main;
}

const BASE_CSS = `
html,body{margin:0;padding:0;background:transparent;height:auto!important;min-height:0!important}
html{overflow-y:hidden;overflow-x:auto}
#mm-root{display:flow-root}
body{font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.6;color:#1b2945;overflow-wrap:anywhere;word-break:break-word}
img{max-width:100%;height:auto}
table{max-width:100%}
pre{white-space:pre-wrap}
a{color:#14213d;text-decoration-color:#7ba3d0;text-underline-offset:3px}
blockquote{margin:0 0 0 .8ex;border-left:2px solid #d5dae5;padding-left:1ex;color:#55607a}
`;

/**
 * Each email's frame. Memoised: it only renders again when its message, the preferences or the light/dark mode
 * change, not on every change elsewhere in the app (typing in compose, toasts, counts).
 */
export const MessageBody = memo(MessageFrame);

function MessageFrame({ m, showQuotedDefault, prefs, dark }: { m: ParsedMessage; showQuotedDefault: boolean; prefs: Prefs; dark: boolean }) {
  const [cids, setCids] = useState<Record<string, string>>({});
  const [showQuoted, setShowQuoted] = useState(showQuotedDefault);
  const [allowOnce, setAllowOnce] = useState(false);
  const [height, setHeight] = useState(60);
  // The frame stays hidden until the email has loaded, then fades in: an empty white card popping up
  // on a dark page reads as a flash.
  const [shown, setShown] = useState(false);
  const [fitted, setFitted] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const quoteFound = useRef(false);
  const sender = m.from.email.toLowerCase();
  const imagesAllowed = prefs.images === 'always' || allowOnce || prefs.imageSenders.includes(sender);
  const scale = textScale();

  useEffect(() => {
    let cancelled = false;
    const inline = m.attachments.filter((a) => a.contentId);
    if (!inline.length) return;
    (async () => {
      const out: Record<string, string> = {};
      // Several at a time, and kept for this visit: reopening a conversation shouldn't fetch them again.
      await pool(inline, 4, async (a) => {
        const key = `${a.messageId}:${a.contentId}`;
        try {
          const url = inlineImages.get(key) ?? (await inlineImage(a));
          if (!url) return;
          out[a.contentId!] = url;
          inlineImages.delete(key);
          inlineImages.set(key, url);
          while (inlineImages.size > 80) inlineImages.delete(inlineImages.keys().next().value!);
        } catch {
          /* empty */
        }
      });
      if (!cancelled) setCids(out);
    })();
    return () => {
      cancelled = true;
    };
  }, [m.id]);

  const source = useMemo(() => {
    if (m.html) return m.html;
    const { main, quoted } = splitTextQuote(m.text || m.snippet);
    return quoted ? `${textToHtml(main)}<div class="mm-textquote">${textToHtml(quoted)}</div>` : textToHtml(main);
  }, [m.id]);
  const hasRemote = REMOTE.test(source);
  const [hasQuote, setHasQuote] = useState(false);

  const doc = useMemo(() => {
    let html = source.replace(/(["'(])cid:([^"')\s]+)/gi, (all, q: string, id: string) => (cids[id] ? `${q}${cids[id]}` : all));
    html = mailPurify.sanitize(html, {
      WHOLE_DOCUMENT: true,
      FORCE_BODY: true,
      ADD_TAGS: ['style'],
      ADD_ATTR: ['target'],
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'meta', 'link', 'base', 'frame', 'frameset'],
      ALLOW_DATA_ATTR: false
    }) as unknown as string;
    const img = imagesAllowed ? "data: blob: https: http:" : 'data: blob:';
    const style = imagesAllowed ? "'unsafe-inline' https:" : "'unsafe-inline'";
    const csp = `default-src 'none'; img-src ${img}; style-src ${style}; font-src data: ${imagesAllowed ? 'https:' : ''}; script-src 'none'; frame-src 'none'; form-action 'none'`;
    const hideQuote = showQuoted ? '' : '[data-mq]{display:none!important}';
    // The frame's colour scheme must match the page's, or the browser paints it with an opaque white backdrop.
    const scheme = `:root{color-scheme:${dark && !m.html ? 'dark' : 'light'}}`;
    const darkText = dark && !m.html ? 'body{color:#e7ecf6}a{color:#c9d8ff;text-decoration-color:#5e7db4}blockquote{border-left-color:#2f3b58;color:#9aa6bd}' : '';
    const rawBody = html.replace(/^[\s\S]*?<body[^>]*>/i, '').replace(/<\/body>[\s\S]*$/i, '');
    const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? '';
    const { html: body, found } = markQuotes(rawBody);
    quoteFound.current = found;
    const textSize = scale === 1 ? '' : `body{font-size:${+(15 * scale).toFixed(2)}px}`;
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>${BASE_CSS}${textSize}${scheme}${hideQuote}${darkText}</style>${head}</head><body><div id="mm-root">${body}</div></body></html>`;
  }, [source, cids, imagesAllowed, showQuoted, dark, scale]);

  useEffect(() => setHasQuote(quoteFound.current), [doc]);

  // Size the frame to its content. Measure the wrapper, not the page: many emails set html/body to 100%
  // height, which would only ever report the frame's own height. Re-measure as images, fonts and width change.
  useEffect(() => {
    const f = frame.current;
    if (!f) return;
    let ro: ResizeObserver | undefined;
    let unswipe: (() => void) | undefined;
    const timers: number[] = [];
    // Emails built for a fixed width (often 600 px newsletters) are scaled down to fit the column, as phone mail apps do,
    // instead of being cut off. Past the smallest legible scale they scroll sideways.
    const fit = (d: Document, root: HTMLElement) => {
      if (!m.html) return;
      root.style.zoom = '';
      const avail = d.documentElement.clientWidth;
      const natural = d.documentElement.scrollWidth;
      const wide = avail > 0 && natural > avail + 1;
      if (wide) root.style.zoom = String(Math.max(0.4, Math.floor((avail / natural) * 1000) / 1000));
      setFitted(wide);
    };
    const measure = () => {
      const d = f.contentDocument;
      const root = d?.getElementById('mm-root');
      if (!root) return;
      fit(d!, root);
      // Scaled heights land on fractions; round down so no sliver of the card shows below the email.
      const rh = root.getBoundingClientRect().height;
      const h = root.style.zoom ? Math.floor(rh) : Math.ceil(rh);
      const scrollbar = d!.documentElement.scrollWidth > d!.documentElement.clientWidth ? 16 : 0;
      // Scaled emails end flush with their own background; others get a little breathing room below.
      setHeight(Math.max(40, h + scrollbar + (root.style.zoom ? 0 : 8)));
    };
    const onLoad = () => {
      measure();
      setShown(true);
      const d = f.contentDocument;
      const root = d?.getElementById('mm-root');
      if (!d || !root) return;
      // Touches inside the frame never reach the page, so the frame listens for swipes itself.
      unswipe?.();
      unswipe = bindSwipe(d);
      // Keys pressed after clicking in an email go to the frame, so shortcuts (v, e, j…) would stop working there:
      // the frame hands them to the page, unless the email itself has a field being typed in.
      d.removeEventListener('keydown', forwardKey);
      d.addEventListener('keydown', forwardKey);
      ro = new ResizeObserver(measure);
      ro.observe(root);
      ro.observe(f);
      d.querySelectorAll('img').forEach((i) => {
        i.addEventListener('load', measure);
        i.addEventListener('error', measure);
      });
      d.fonts?.ready.then(measure).catch(() => undefined);
      for (const ms of [150, 600, 1500]) timers.push(window.setTimeout(measure, ms));
    };
    // The load event waits for the email's images, so it arrives whole. Past 1.5 s, show it anyway.
    timers.push(window.setTimeout(() => setShown(true), 1500));
    f.addEventListener('load', onLoad);
    if (f.contentDocument?.readyState === 'complete' && f.contentDocument.getElementById('mm-root')) onLoad();
    return () => {
      f.removeEventListener('load', onLoad);
      ro?.disconnect();
      unswipe?.();
      timers.forEach(clearTimeout);
    };
  }, [doc]);

  return (
    <div>
      {hasRemote && !imagesAllowed && (
        <div class="notice info" style={{ marginBottom: '12px' }}>
          <Icon name="image" />
          <span style={{ flex: 1 }}>{t('read.imagesHidden')}</span>
          <button class="btn sm" onClick={() => setAllowOnce(true)}>{t('read.showImages')}</button>
          <button class="btn sm" onClick={() => setPrefs({ imageSenders: [...prefs.imageSenders, sender] })}>
            {t('read.alwaysShow', { email: m.from.email })}
          </button>
        </div>
      )}
      <div class={`frame-wrap${m.html ? ' paper' : ''}${fitted ? ' fit' : ''}${shown ? ' shown' : ''}`}>
      <iframe
        ref={frame}
        title={m.subject || t('compose.body')}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={doc}
        style={{ height: `${height}px` }}
      />
      </div>
      {hasQuote && (
        <button
          class="trim-btn"
          aria-label={showQuoted ? t('read.hideTrimmed') : t('read.trimmed')}
          title={showQuoted ? t('read.hideTrimmed') : t('read.trimmed')}
          aria-expanded={showQuoted}
          onClick={() => setShowQuoted(!showQuoted)}
        >
          <Icon name="dots" size={16} />
        </button>
      )}
    </div>
  );
}

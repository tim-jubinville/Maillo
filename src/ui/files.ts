import { isMac } from '../config';
import { b64urlToBase64, type Attachment } from '../gmail/mime';
import { t, type StringKey } from '../i18n';
import { api, toast } from '../store';
import { downloadBase64 } from './common';

// Shared by a conversation's attachment cards and the Attachments page.

const TINTS: [RegExp, string][] = [
  [/pdf/, '#EE8F78'],
  [/sheet|excel|csv/, '#93DCC2'],
  [/word|document|text/, '#9CC4EC'],
  [/image/, '#AE9FE6'],
  [/zip|compressed/, '#93A6C0'],
  [/presentation|powerpoint/, '#FFBE7A'],
  [/calendar/, '#F1B3C2']
];

export function tint(mime: string) {
  return TINTS.find(([re]) => re.test(mime))?.[1] ?? '#CBC2F0';
}

export function ext(name: string) {
  const e = name.split('.').pop() ?? '';
  return e.length <= 4 ? e : 'file';
}

export async function fetchAttachment(a: Attachment): Promise<string> {
  const data = a.inlineData ?? (a.attachmentId ? await api.getAttachment(a.messageId, a.attachmentId) : '');
  return b64urlToBase64(data);
}

declare const __NATIVE_BUILD__: boolean;

/** Where the last tap or click landed, to anchor the iPad's share sheet next to the button that opened it. */
let lastPoint: { x: number; y: number } | undefined;
if (__NATIVE_BUILD__ && typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => (lastPoint = { x: e.clientX, y: e.clientY }), { capture: true, passive: true });
}

/** The attachment's second button: Download on the web and the Mac app, Share in the iPhone and iPad app (the share sheet has Save to Files). */
export const saveAction: { label: StringKey; icon: string } = __NATIVE_BUILD__ && !isMac ? { label: 'act.share', icon: 'share' } : { label: 'act.download', icon: 'download' };

export async function openAttachment(a: Attachment, download: boolean) {
  try {
    const b64 = await fetchAttachment(a);
    // The iOS app: opening shows the file in Quick Look; downloading opens the share sheet (Save to Files, AirDrop…).
    if (__NATIVE_BUILD__) {
      const { nativeOpenFile } = await import('../native');
      const p = lastPoint;
      // On a Mac, Download opens the Save dialog instead.
      await nativeOpenFile(a.filename, b64, download ? (isMac ? 'save' : 'share') : 'preview', p ? { x: p.x - 10, y: p.y - 10, width: 20, height: 20 } : undefined);
      return;
    }
    // Only types that can't carry scripts open in a tab (as this site's own page). SVG and the rest download.
    if (download || !/^(image\/(png|jpe?g|gif|webp|avif|bmp)|application\/pdf|text\/plain)$/i.test(a.mimeType.split(';')[0].trim())) {
      downloadBase64(b64, a.filename, a.mimeType);
      return;
    }
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: a.mimeType }));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    toast(t('toast.error', { msg: e instanceof Error ? e.message : String(e) }));
  }
}

/*
 * The Mac app: an attachment card can be dragged out to the Finder (or onto another app) as the file itself. When
 * the pointer comes over a card, the page tells the app where it is (armFileDrag); if a drag starts there, the app
 * asks for the file's bytes only then (fileDragData) and the page sends them (provideFileDrag).
 */
const dragFiles = new Map<string, Attachment>();
let dragSeq = 0;
let dragListening = false;

function listenForDrags(m: typeof import('../native')) {
  if (dragListening) return;
  dragListening = true;
  m.onFileDragData(async (id) => {
    const a = dragFiles.get(id);
    try {
      if (!a) throw new Error('gone');
      m.nativeProvideFileDrag(id, await fetchAttachment(a));
    } catch {
      m.nativeProvideFileDrag(id, '');
    }
  });
  // Scrolling moves the card from under the place the app knows.
  document.addEventListener('scroll', () => m.nativeDisarmFileDrag(), { capture: true, passive: true });
}

/** Props for an attachment card: on a Mac, dragging it out gives the file. Nothing elsewhere. */
export function fileDragProps(a: Attachment): { onPointerEnter?: (e: PointerEvent) => void; onPointerLeave?: () => void } {
  if (!isMac) return {};
  return {
    onPointerEnter: (e) => {
      const el = e.currentTarget as HTMLElement;
      const r = el.getBoundingClientRect();
      const id = `f${++dragSeq}`;
      dragFiles.clear();
      dragFiles.set(id, a);
      import('../native')
        .then((m) => {
          listenForDrags(m);
          m.nativeArmFileDrag(id, { x: r.left, y: r.top, width: r.width, height: r.height }, a.filename, a.mimeType);
        })
        .catch(() => undefined);
    },
    onPointerLeave: () => {
      import('../native').then((m) => m.nativeDisarmFileDrag()).catch(() => undefined);
    }
  };
}

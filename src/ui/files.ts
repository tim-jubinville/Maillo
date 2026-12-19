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

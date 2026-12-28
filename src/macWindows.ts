// The Mac app's compose windows: a message being written can have a window of its own, as on the web (Shift + click on
// Compose, or the pop-out button), but as a real Mac window. Each window is its own copy of the page, so the message
// is handed over as a Gmail draft: this window saves it, closes its own copy, and the new one opens the draft
// (#/compose/DRAFT_ID; #/compose for a new message). The compose window shows only the message
// (styles.css, :root.compose-window) and closes itself once it's sent or closed.
import { isMac } from './config';
import { busyMessages, getState, onState, openCompose, openDraftById, saveDraft, setState, toast } from './store';
import { t } from './i18n';

const opened = typeof location !== 'undefined' ? location.hash.match(/^#\/compose(?:\/([A-Za-z0-9_-]{1,128}))?$/) : null;

/** This window was opened for one message. */
export const composeWindow = isMac && !!opened;

/** Whether messages can move into windows of their own here. */
export const macComposeWindows = isMac;

async function openWindow(hash: string): Promise<boolean> {
  try {
    const { nativeOpenWindow } = await import('./native');
    await nativeOpenWindow(hash, true);
    return true;
  } catch {
    toast(t('compose.popupBlocked'));
    return false;
  }
}

/** A new message in its own window. */
export function composeInMacWindow(): void {
  void openWindow('/compose');
}

/** Moves the message being written into its own window. */
export async function popOutToMacWindow(): Promise<void> {
  const c = getState().compose;
  if (!c) return;
  await saveDraft(true);
  const now = getState().compose;
  if (!now || now.key !== c.key) return;
  if (now.status === 'error') return;
  // Saved as a draft (an empty message isn't): the new window opens it. Otherwise it starts a new message.
  const hash = now.draftId ? `/compose/${now.draftId}` : '/compose';
  if (await openWindow(hash)) setState({ compose: undefined });
}

if (composeWindow) {
  document.documentElement.classList.add('compose-window');
  let started = false;
  let hadCompose = false;
  onState(() => {
    const st = getState();
    if (st.phase !== 'ready') return;
    if (!started) {
      started = true;
      const id = opened?.[1];
      if (id) void openDraftById(id);
      else openCompose();
      return;
    }
    if (st.compose) hadCompose = true;
    else if (hadCompose) {
      hadCompose = false;
      closeWhenDone();
    }
  });
}

/**
 * Sent, closed or discarded: the window closes, but only once the message has really gone. Sending waits out the
 * Undo delay and then uploads, with a "Sending…" toast (progress) all along; Undo brings the message back.
 */
function closeWhenDone() {
  const check = () => {
    const st = getState();
    if (st.compose) return;
    if (busyMessages() || st.toasts.some((x) => x.progress)) return void setTimeout(check, 300);
    // Long enough to see "Sent".
    setTimeout(() => {
      if (!getState().compose) import('./native').then((m) => m.nativeCloseWindow()).catch(() => undefined);
    }, 1200);
  };
  setTimeout(check, 300);
}

import { currentToken } from './auth';
import { config, isNative } from './config';
import { t, type StringKey } from './i18n';
import { api, dismissToast, toast } from './store';

// "Save to Betternote" (features.betternote): the message, as Gmail's format=raw gives it, goes to public/betternote.php,
// which holds the Betternote token and sends it on to Betternote's POST /api/v1/notes/email. Betternote makes the note
// (HTML sanitized there, files attached, inline pictures kept, a From line linking back to the conversation).

export const betternoteOn = () => config.features.betternote && !config.demo;

interface SaveResult {
  ok: boolean;
  error?: string;
  detail?: string;
  note?: { id: string; title: string; url: string };
}

const saving = new Set<string>();

/** Saves one message; a toast says how it went and offers to open the note. */
export async function saveToBetternote(messageId: string, threadId: string): Promise<void> {
  if (saving.has(messageId)) return;
  saving.add(messageId);
  const progress = toast(t('bn.saving'), { timeout: 0, progress: true });
  try {
    const raw = await api.getRawMessage(messageId);
    const r = await call({ action: 'save', raw, link: `https://mail.google.com/mail/u/0/#all/${threadId}` });
    if (!r.ok || !r.note) throw new SaveError(r.error || 'unavailable', r.detail);
    const url = r.note.url;
    toast(t('bn.saved'), { action: { label: t('bn.open'), run: () => window.open(url, '_blank', 'noopener') } });
  } catch (e) {
    toast(e instanceof SaveError ? errorText(e.message, e.detail) : t('toast.error', { msg: e instanceof Error ? e.message : String(e) }), { timeout: 9000 });
  } finally {
    saving.delete(messageId);
    dismissToast(progress);
  }
}

class SaveError extends Error {
  detail?: string;
  constructor(code: string, detail?: string) {
    super(code);
    this.detail = detail;
  }
}

function errorText(code: string, detail?: string): string {
  const key = `bn.err.${code.split(':')[0]}` as StringKey;
  const known = t(key);
  const text = known === key ? t('bn.err.generic', { code }) : known;
  return detail ? `${text} (${detail})` : text;
}

async function call(fields: Record<string, string>): Promise<SaveResult> {
  const token = currentToken();
  if (!token) return { ok: false, error: 'no_token' };
  const form = new FormData();
  form.append('token', token);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  let res: Response;
  try {
    // The iOS app asks its web install's betternote.php (aiServer), like the AI features.
    res = isNative
      ? await fetch(`${config.aiServer}betternote.php`, { method: 'POST', body: form, credentials: 'omit' })
      : await fetch('./betternote.php', { method: 'POST', body: form });
  } catch {
    return { ok: false, error: 'network' };
  }
  const body = await res.text().catch(() => '');
  try {
    return JSON.parse(body) as SaveResult;
  } catch {
    // Not Maillo's answer: the host's error page (a request over post_max_size, a firewall) or a missing file.
    return { ok: false, error: res.status === 413 ? 'too_large' : res.status === 404 ? 'unavailable' : `server_error:${res.status}` };
  }
}

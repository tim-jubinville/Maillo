import { useEffect, useState } from 'preact/hooks';
import { locale, t } from '../i18n';
import { lastChecked, type AppState } from '../store';

/**
 * The Mac app: how the Inbox stands ("5 unread – updated just now"), at the right end of the window buttons' row.
 * Only words: macOS takes the clicks along the top of the window, which still moves it from there.
 */
export function MacStatus({ s }: { s: AppState }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const parts: string[] = [];
  const unread = s.counts.INBOX;
  if (typeof unread === 'number') parts.push(unread ? t('mac.unread', { n: unread }) : t('mac.noUnread'));
  const checked = lastChecked();
  if (checked) {
    const mins = Math.max(0, Math.floor((now - checked) / 60_000));
    parts.push(
      mins < 1 ? t('mac.updatedNow')
        : mins < 60 ? t('mac.updatedAgo', { n: mins })
          : t('mac.updatedAt', { time: new Date(checked).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }) }),
    );
  }
  if (!parts.length) return null;
  return <div class="mac-status" aria-hidden="true">{parts.join(' – ')}</div>;
}

import { useEffect, useState } from 'preact/hooks';
import { locale, t } from '../i18n';
import { lastChecked, type AppState } from '../store';

/**
 * The Mac app: a quiet line in the strip at the top of the mail panel, which sits under the title bar (where macOS
 * takes the clicks, so it holds no buttons): a greeting with how the Inbox stands on the left, the date on the right.
 */
export function MacStrip({ s }: { s: AppState }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const hour = now.getHours();
  const first = s.meName?.split(/\s+/)[0];
  const greet = t(hour < 12 ? 'mac.morning' : hour < 18 ? 'mac.afternoon' : 'mac.evening', { name: first ? `, ${first}` : '' });

  const unread = s.counts.INBOX;
  const status: string[] = [];
  if (typeof unread === 'number') status.push(unread ? t('mac.unread', { n: unread }) : t('mac.noUnread'));
  const checked = lastChecked();
  if (checked) {
    const mins = Math.floor((now.getTime() - checked) / 60_000);
    status.push(
      mins < 1 ? t('mac.updatedNow')
        : mins < 60 ? t('mac.updatedAgo', { n: mins })
          : t('mac.updatedAt', { time: new Date(checked).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }) }),
    );
  }

  return (
    <div class="mac-strip" aria-hidden="true">
      <span class="mac-strip-l">
        <b>{greet}</b>
        {status.map((x) => <span key={x}> · {x}</span>)}
      </span>
      <span class="mac-strip-r">
        <b>{now.toLocaleDateString(locale(), { weekday: 'long' })}</b>{' '}
        {now.toLocaleDateString(locale(), { month: 'long', day: 'numeric' })}
      </span>
    </div>
  );
}

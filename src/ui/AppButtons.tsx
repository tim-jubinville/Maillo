import { config } from '../config';
import { t } from '../i18n';
import { setState, type AppState } from '../store';
import { CIcon, type ColorIconName } from './ColorIcons';

type PanelId = NonNullable<AppState['panel']>;

/** The side apps: the right-hand icon column, the phone drawer's app row, and the desktop web title line. */
export function panelApps(): { id: PanelId; icon: ColorIconName; label: string }[] {
  return [
    { id: 'calendar', icon: 'calendar', label: t('panel.calendar') },
    ...(config.features.stickies || config.demo ? [{ id: 'stickies' as const, icon: 'stickies' as const, label: t('panel.stickies') }] : []),
    { id: 'tasks', icon: 'tasks', label: t('panel.tasks') },
    { id: 'contacts', icon: 'contacts', label: t('panel.contacts') }
  ];
}

/** Desktop web: the side apps as small buttons at the end of the title line; each opens its panel on the right. */
export function AppButtons({ s }: { s: AppState }) {
  return (
    <span class="ws-appbtns" role="group" aria-label={t('nav.apps')}>
      {panelApps().map((i) => (
        <button
          class={`ib ws-appbtn ${s.panel === i.id ? 'on' : ''}`}
          aria-label={i.label}
          title={i.label}
          aria-pressed={s.panel === i.id}
          onClick={() => setState({ panel: s.panel === i.id ? undefined : i.id })}
        >
          <CIcon name={i.icon} size={17} />
        </button>
      ))}
    </span>
  );
}

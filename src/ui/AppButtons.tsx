import { config } from '../config';
import { t } from '../i18n';
import { setState, type AppState } from '../store';
import { AppPeekPopover, useAppPeek } from './AppPeek';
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
  const items = panelApps();
  // Hover previews (Settings, "App previews on hover"): the app drops down under its button.
  const { peek, enabled, buttonProps, stay, hide, close } = useAppPeek(s);
  const name = peek ? items.find((i) => i.id === peek.id)?.label ?? '' : '';
  return (
    <span class="ws-appbtns" role="group" aria-label={t('nav.apps')}>
      {items.map((i) => (
        <button
          class={`ib ws-appbtn ${s.panel === i.id ? 'on' : ''} ${peek?.id === i.id ? 'peeking' : ''}`}
          aria-label={i.label}
          title={enabled ? undefined : i.label}
          data-no-tip={enabled ? '' : undefined}
          aria-pressed={s.panel === i.id}
          {...buttonProps(i.id)}
          onClick={() => {
            close();
            setState({ panel: s.panel === i.id ? undefined : i.id });
          }}
        >
          <CIcon name={i.icon} size={17} />
        </button>
      ))}
      {peek && <AppPeekPopover s={s} p={peek} name={name} place="below" stay={stay} hide={hide} close={close} />}
    </span>
  );
}

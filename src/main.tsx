import './migrate';
import { render } from 'preact';
import { applyBranding, config, type Branding } from './config';
import { unlockAudioOnGesture } from './chime';
import { handleNewMailPush, handleOpenFromNotification, initNotifier } from './notify';
import { initPushSync } from './push';
import { initMobile } from './mobile';
import { initPwa } from './pwa';
import { boot, getState, openCompose, setState } from './store';
import { initTheme } from './theme';
import { initTooltips } from './tooltip';
import { App } from './ui/App';
import './fonts.css';
import './styles.css';
import './workspace.css';

document.title = config.appName;
initTheme();
initTooltips();
initMobile();
initPwa(handleOpenFromNotification, handleNewMailPush);
initPushSync();
initNotifier();
unlockAudioOnGesture();

// The installed app's "Compose" shortcut opens #/compose.
const wantsCompose = location.hash === '#/compose';
if (wantsCompose) history.replaceState(null, '', '#/inbox');

// The logo as it was last time, right away; the server's copy follows and replaces it if it changed.
try {
  const local = localStorage.getItem('maillo.branding');
  if (local) applyBranding(JSON.parse(local) as Branding);
} catch {
  /* empty */
}

render(<App />, document.getElementById('app')!);
boot().then(() => {
  if (wantsCompose && getState().phase === 'ready') openCompose();
});

fetch('./branding.json', { cache: 'no-store' })
  .then(async (r) => {
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return;
    const text = await r.text();
    if (text === localStorage.getItem('maillo.branding')) return;
    applyBranding(JSON.parse(text) as Branding);
    localStorage.setItem('maillo.branding', text);
    setState({});
  })
  .catch(() => undefined);

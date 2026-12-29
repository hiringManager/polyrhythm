/*
 * Single-page mode boot for Polyrhythm.
 * `/` (default) shows Splice Lab; `/?mode=studio` shows the full studio.
 * Both views live in this one HTML document and switch via the header links.
 */

import './styles.css';
import './splice.css';
import spliceView from './splice-view.html?raw';
import studioView from './studio-view.html?raw';

type AppMode = 'splice' | 'studio';

interface ModeInfo {
  view: string;
  title: string;
  description: string;
}

const MODES: Record<AppMode, ModeInfo> = {
  splice: {
    view: spliceView,
    title: 'Polyrhythm — Splice Lab',
    description:
      'Splice Lab on the main page: cut solid sampled drum grooves into slices, reseed and rebuild them into new beats. Switch to the full studio for the grid, groove library, polyrhythm and drone.',
  },
  studio: {
    view: studioView,
    title: 'Polyrhythm — Drum Pattern Generator',
    description:
      'Offline drum pattern generator: 27 multi-bar grooves across 24 time signatures, a five-layer sampled acoustic drum kit, global tempo and swing, an optional polyrhythm builder and practice drone.',
  },
};

function requestedMode(): AppMode {
  const mode = new URLSearchParams(window.location.search).get('mode');
  return mode === 'studio' ? 'studio' : 'splice';
}

async function bootMode(): Promise<void> {
  const mode = requestedMode();
  const info = MODES[mode];
  const root = document.getElementById('app-root');
  if (!root) throw new Error('Missing #app-root');
  document.documentElement.dataset.mode = mode;
  document.title = info.title;
  const description = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (description) description.content = info.description;
  root.innerHTML = info.view;
  if (mode === 'studio') await import('./main');
  else await import('./splice-page');
}

bootMode().catch((error: unknown) => {
  console.error('[polyrhythm] could not boot mode', error);
  const root = document.getElementById('app-root');
  if (root) {
    root.innerHTML = '<div class="noscript">Polyrhythm could not load this view. Refresh the page to try again.</div>';
  }
});

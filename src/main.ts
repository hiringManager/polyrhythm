/* Polyrhythm — Prog & Fusion Drum Studio: DOM wiring, rendering and interaction. */

import './styles.css';
import { JamEngine } from './audio/engine';
import {
  ACCENT_LABELS,
  ARTICULATIONS,
  BUILTIN_GROOVES,
  BUILTIN_METERS,
  LANE_INFO,
  PPQN,
  RATIO_OPTIONS,
  clampBpmToGroove,
  cloneGroove,
  cloneMeter,
  createBasicGroove,
  cycleDurationSeconds,
  cycleQuarterBeats,
  deepClone,
  effectiveSwingTicks,
  getBuiltinGroove,
  getBuiltinGroovesForMeter,
  getBuiltinMeter,
  isGrooveEdited,
  isRatioAllowed,
  lcm,
  makePolyrhythmGroove,
  makePolyrhythmMeter,
  meterToDraft,
  nextCellAccent,
  parseMeterDraft,
  resolveHitsForStep,
  stepTicks,
  wasMeterCustomised,
} from './audio/presets';
import {
  buildMidiFile,
  createDefaultStudioState,
  parseProjectFile,
  parseStoredStudio,
  serializeProject,
} from './io';
import { DEFAULT_KIT_ID, SAMPLE_KITS } from './audio/sampleManifest';
import {
  ACCENTS,
  type AccentMode,
  type BeatUnit,
  type EnginePattern,
  type EngineStatus,
  type Groove,
  type GrooveHit,
  type ImportedProject,
  type LaneId,
  type Meter,
  type PersistedStudioState,
} from './types';

/* ------------------------------------------------------------------ */
/* Constants and DOM references                                       */
/* ------------------------------------------------------------------ */

const STUDIO_KEY = 'polyrhythm.studio.v3';
/** Retired storage keys from older builds are removed on boot. */
const LEGACY_STORAGE_KEYS = ['polyrhythm.studio.v1', 'polyrhythm.studio.v2', 'polyrhythm.practice.v1'];

const MODE_LABELS: Record<AccentMode, string> = { authentic: 'Full', flat: 'Flat', apex: 'Apex only' };
const MODE_HINTS: Record<AccentMode, string> = {
  authentic: 'Stored accents drive timbre, layer and dynamics.',
  flat: 'Every hit gets neutral articulation — same groove, no dynamic accents.',
  apex: 'Only downbeat / apex hits keep full articulation; all other hits play soft and tight.',
};
const LANE_SUBTITLES: Record<LaneId, string> = {
  kick: 'bass drum',
  snare: 'center · cross-stick',
  hat: 'closed · open · pedal',
  toms: 'high · low',
  perc: 'shaker · cowbell · claves',
  cymbal: 'choke · crash · ride bell',
};
const LANE_ORDER: readonly LaneId[] = ['kick', 'snare', 'hat', 'toms', 'perc', 'cymbal'];
const SUBDIVISION_OPTIONS: Record<BeatUnit, number[]> = {
  4: [1, 2, 3, 4, 6, 8, 12, 24],
  8: [1, 2, 3, 4, 6, 12],
  16: [1, 2, 3, 6],
};
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const ROOT_NOTES: Array<{ name: string; hz: number }> = NOTE_NAMES.map((name, index) => {
  const midi = 48 + index;
  return { name: `${name}3`, hz: 440 * Math.pow(2, (midi - 69) / 12) };
});
function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

const offlineStatusEl = byId<HTMLSpanElement>('offline-status');
const offlineStatusTextEl = byId<HTMLSpanElement>('offline-status-text');
const audioStatusEl = byId<HTMLSpanElement>('audio-status');
const audioStatusTextEl = byId<HTMLSpanElement>('audio-status-text');

const playBtn = byId<HTMLButtonElement>('play-btn');
const playBtnLabel = byId<HTMLSpanElement>('play-btn-label');
const stopBtn = byId<HTMLButtonElement>('stop-btn');
const bpmNumber = byId<HTMLInputElement>('bpm-number');
const bpmDown = byId<HTMLButtonElement>('bpm-down');
const bpmUp = byId<HTMLButtonElement>('bpm-up');
const bpmTap = byId<HTMLButtonElement>('bpm-tap');
const bpmSlider = byId<HTMLInputElement>('bpm-slider');
const bpmHint = byId<HTMLSpanElement>('bpm-hint');
const masterVolume = byId<HTMLInputElement>('master-volume');
const masterOutput = byId<HTMLOutputElement>('master-output');
const transportReadout = byId<HTMLElement>('transport-readout');
const transportSubreadout = byId<HTMLSpanElement>('transport-subreadout');
const cycleProgressFill = byId<HTMLDivElement>('cycle-progress-fill');

const presetSelect = byId<HTMLSelectElement>('preset-select');
const grooveSelect = byId<HTMLSelectElement>('groove-select');
const kitSelect = byId<HTMLSelectElement>('kit-select');
const kitHint = byId<HTMLSpanElement>('kit-hint');
const ratioSelect = byId<HTMLSelectElement>('ratio-select');
const ratioBuild = byId<HTMLButtonElement>('ratio-build');
const ratioHint = byId<HTMLSpanElement>('ratio-hint');
const customRatio = byId<HTMLDivElement>('custom-ratio');
const ratioA = byId<HTMLInputElement>('ratio-a');
const ratioB = byId<HTMLInputElement>('ratio-b');
const ratioCustomBuild = byId<HTMLButtonElement>('ratio-custom-build');

const grooveInfo = byId<HTMLDivElement>('groove-info');
const accentModeEl = byId<HTMLDivElement>('accent-mode');
const accentModeHint = byId<HTMLSpanElement>('accent-mode-hint');
const densitySlider = byId<HTMLInputElement>('density-slider');
const densityOutput = byId<HTMLOutputElement>('density-output');
const densityHint = byId<HTMLSpanElement>('density-hint');
const swingSlider = byId<HTMLInputElement>('swing-slider');
const swingOutput = byId<HTMLOutputElement>('swing-output');
const swingHint = byId<HTMLSpanElement>('swing-hint');

const accentLegend = byId<HTMLDivElement>('accent-legend');
const addLaneSelect = byId<HTMLSelectElement>('add-lane-select');
const addLaneBtn = byId<HTMLButtonElement>('add-lane-btn');
const resetGrooveBtn = byId<HTMLButtonElement>('reset-groove-btn');
const laneGrid = byId<HTMLDivElement>('lane-grid');

const meterEditor = byId<HTMLDetailsElement>('meter-editor');
const meterForm = byId<HTMLFormElement>('meter-form');
const editorName = byId<HTMLInputElement>('editor-name');
const editorBeatUnit = byId<HTMLSelectElement>('editor-beat-unit');
const editorSubdivision = byId<HTMLSelectElement>('editor-subdivision');
const editorGroups = byId<HTMLInputElement>('editor-groups');
const editorPreview = byId<HTMLDivElement>('editor-preview');
const editorApply = byId<HTMLButtonElement>('editor-apply');
const editorClose = byId<HTMLButtonElement>('editor-close');

const droneEnabled = byId<HTMLInputElement>('drone-enabled');
const droneEnabledLabel = byId<HTMLSpanElement>('drone-enabled-label');
const droneRoot = byId<HTMLSelectElement>('drone-root');
const droneLevel = byId<HTMLInputElement>('drone-level');
const droneLevelOutput = byId<HTMLOutputElement>('drone-level-output');
const droneBrightness = byId<HTMLInputElement>('drone-brightness');
const droneBrightnessOutput = byId<HTMLOutputElement>('drone-brightness-output');
const droneLfo = byId<HTMLInputElement>('drone-lfo');
const droneLfoOutput = byId<HTMLOutputElement>('drone-lfo-output');
const droneDuck = byId<HTMLInputElement>('drone-duck');
const droneDuckOutput = byId<HTMLOutputElement>('drone-duck-output');
const droneReadout = byId<HTMLParagraphElement>('drone-readout');

const exportJsonBtn = byId<HTMLButtonElement>('export-json-btn');
const importJsonBtn = byId<HTMLButtonElement>('import-json-btn');
const exportMidiBtn = byId<HTMLButtonElement>('export-midi-btn');
const importFile = byId<HTMLInputElement>('import-file');

const toastEl = byId<HTMLDivElement>('toast');

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatNumber(value: number, digits = 2): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

function formatHz(value: number): string {
  return `${value.toFixed(1)} Hz`;
}

function populateSelect(
  select: HTMLSelectElement,
  options: Array<{ value: string; label: string; disabled?: boolean }>,
): void {
  const fragment = document.createDocumentFragment();
  for (const option of options) {
    const node = document.createElement('option');
    node.value = option.value;
    node.textContent = option.label;
    if (option.disabled) node.disabled = true;
    fragment.appendChild(node);
  }
  select.replaceChildren(fragment);
}

function showToast(message: string, kind: 'info' | 'success' | 'error' = 'info'): void {
  toastEl.textContent = message;
  toastEl.classList.remove('is-error', 'is-success', 'is-visible');
  if (kind === 'error') toastEl.classList.add('is-error');
  if (kind === 'success') toastEl.classList.add('is-success');
  // reflow so repeated messages retrigger the transition
  void toastEl.offsetWidth;
  toastEl.classList.add('is-visible');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible');
    toastTimer = null;
  }, kind === 'error' ? 5200 : 3600);
}

/* ------------------------------------------------------------------ */
/* Persistent state                                                   */
/* ------------------------------------------------------------------ */

function loadInitialStudio(): PersistedStudioState {
  try {
    const saved = parseStoredStudio(window.localStorage.getItem(STUDIO_KEY));
    if (saved) return saved;
  } catch {
    // localStorage can be unavailable in private or hardened contexts
  }
  return createDefaultStudioState();
}

let studio: PersistedStudioState = loadInitialStudio();

let saveTimer: number | null = null;
let toastTimer: number | null = null;

function saveStateNow(): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    window.localStorage.setItem(STUDIO_KEY, JSON.stringify(studio));
  } catch {
    showToast('Local storage is unavailable; changes last only for this open tab.', 'error');
  }
}

function scheduleSave(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    try {
      window.localStorage.setItem(STUDIO_KEY, JSON.stringify(studio));
    } catch {
      showToast('Local storage is unavailable; changes last only for this open tab.', 'error');
    }
  }, 160);
}

/* ------------------------------------------------------------------ */
/* Engine status, offline status, and engine creation                 */
/* ------------------------------------------------------------------ */

let audioStatus: EngineStatus = 'locked';
let audioStatusDetail = '';
let lastAudioErrorAt = 0;

const AUDIO_STATUS_LABELS: Record<EngineStatus, string> = {
  locked: 'Audio locked — tap once',
  loading: 'Loading local sample kit…',
  ready: 'Audio ready',
  suspended: 'Audio suspended — tap to resume',
  error: 'Audio unavailable',
};

function renderAudioStatus(): void {
  audioStatusEl.classList.remove('is-ready', 'is-loading', 'is-locked', 'is-error');
  const tone =
    audioStatus === 'ready'
      ? 'is-ready'
      : audioStatus === 'error'
        ? 'is-error'
        : audioStatus === 'loading'
          ? 'is-loading'
          : 'is-locked';
  audioStatusEl.classList.add(tone);
  audioStatusTextEl.textContent =
    audioStatus === 'error'
      ? audioStatusDetail || AUDIO_STATUS_LABELS.error
      : audioStatus === 'loading'
        ? audioStatusDetail || AUDIO_STATUS_LABELS.loading
        : AUDIO_STATUS_LABELS[audioStatus];
}

function onEngineStatus(status: EngineStatus, detail?: string): void {
  audioStatus = status;
  audioStatusDetail = detail ?? '';
  renderAudioStatus();
  if (engine.transportState !== 'playing') renderIdleTransportReadout();
}

let swReady = false;
let swFailed = false;

function renderOfflineStatus(): void {
  offlineStatusEl.classList.remove('is-ready', 'is-loading', 'is-error');
  let text = 'Offline ready in production build';
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    if (swFailed) {
      text = 'Offline cache unavailable';
      offlineStatusEl.classList.add('is-error');
    } else if (swReady) {
      text = navigator.onLine ? 'Offline ready' : 'Offline · cached';
      offlineStatusEl.classList.add('is-ready');
    } else {
      text = 'Offline cache installing';
      offlineStatusEl.classList.add('is-loading');
    }
  }
  offlineStatusTextEl.textContent = text;
}

function registerServiceWorker(): void {
  renderOfflineStatus();
  window.addEventListener('online', renderOfflineStatus);
  window.addEventListener('offline', renderOfflineStatus);
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const register = (): void => {
    navigator.serviceWorker
      .register(new URL('./sw.js', document.baseURI).href)
      .then(() => navigator.serviceWorker.ready)
      .then(() => {
        swReady = true;
        swFailed = false;
        renderOfflineStatus();
      })
      .catch((error: unknown) => {
        swFailed = true;
        renderOfflineStatus();
        console.warn('[polyrhythm] service worker registration failed', error);
      });
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    swReady = true;
    renderOfflineStatus();
  });
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

function enginePattern(): EnginePattern {
  return {
    meter: studio.meter,
    groove: studio.groove,
    bpm: studio.bpm,
    accentMode: studio.accentMode,
    density: studio.density,
    masterVolume: studio.masterVolume,
    kitId: studio.kitId,
  };
}

let engine: JamEngine = new JamEngine(enginePattern(), studio.drone, { onStatus: onEngineStatus });

function syncEnginePattern(): void {
  engine.setPattern(enginePattern());
}

function syncEngineDrone(): void {
  engine.setDrone({ ...studio.drone });
}

function notifyAudioError(error: unknown): void {
  const now = Date.now();
  if (now - lastAudioErrorAt < 900) return;
  lastAudioErrorAt = now;
  const message = error instanceof Error ? error.message : String(error);
  showToast(`Audio could not start: ${message}`, 'error');
}

function requestUnlock(): Promise<void> {
  renderAudioStatus();
  return engine.unlock();
}

/* ------------------------------------------------------------------ */
/* Selectors, groove info, and shape controls                         */
/* ------------------------------------------------------------------ */

/** Last non-polyrhythm meter + groove, restored when "No polyrhythm" is chosen. */
let lastStraightSelection: { meter: Meter; groove: Groove } | null = null;

function rememberStraightSelection(): void {
  if (!studio.meter.polyrhythm) {
    lastStraightSelection = { meter: cloneMeter(studio.meter), groove: cloneGroove(studio.groove) };
  }
}

/** Built-in meters offered in the meter picker (polyrhythm meters are handled by the Polyrhythm control). */
function selectableBuiltinMeters(): Meter[] {
  return BUILTIN_METERS.filter((item) => !item.polyrhythm);
}

function builtinMeterForCurrent(): Meter | null {
  const candidate = getBuiltinMeter(studio.meter.id);
  if (!candidate || candidate.polyrhythm) return null;
  return !wasMeterCustomised(studio.meter) ? candidate : null;
}

const METER_FAMILIES = ['Common time', 'Odd & compound', '16th-note riffs'] as const;
type MeterFamily = (typeof METER_FAMILIES)[number];

function meterFamily(meter: Meter): MeterFamily {
  if (meter.beatUnit === 16) return '16th-note riffs';
  const signature = `${meter.stepsPerCycle / meter.subdivision}/${meter.beatUnit}`;
  if (signature === '4/4' || signature === '3/4' || signature === '2/4') return 'Common time';
  return 'Odd & compound';
}

function populateGroupedSelect(
  select: HTMLSelectElement,
  groups: Array<{ label: string; options: Array<{ value: string; label: string; disabled?: boolean }> }>,
): void {
  const fragment = document.createDocumentFragment();
  for (const group of groups) {
    if (group.options.length === 0) continue;
    const optgroup = document.createElement('optgroup');
    optgroup.label = group.label;
    for (const option of group.options) {
      const node = document.createElement('option');
      node.value = option.value;
      node.textContent = option.label;
      if (option.disabled) node.disabled = true;
      optgroup.appendChild(node);
    }
    fragment.appendChild(optgroup);
  }
  select.replaceChildren(fragment);
}

/** Enable/disable the ratio builder and explain the current Polyrhythm setting. */
function syncRatioControls(): void {
  const value = ratioSelect.value;
  const isNone = value === 'none';
  ratioBuild.disabled = isNone;
  ratioBuild.setAttribute('aria-disabled', isNone ? 'true' : 'false');
  customRatio.classList.toggle('is-muted', isNone);
  if (isNone) {
    ratioHint.textContent = 'No polyrhythm — straight meter and groove. Pick a ratio and press Build to switch.';
    return;
  }
  const [a, b] = value.split(':').map(Number);
  if (Number.isFinite(a) && Number.isFinite(b)) {
    ratioA.value = String(a);
    ratioB.value = String(b);
  }
  const active = studio.meter.polyrhythm;
  const isActive = Boolean(active && `${active.a}:${active.b}` === value);
  ratioHint.textContent = isActive
    ? `${value} polyrhythm active — ${lcm(a, b)} pulses per cycle. Choose “No polyrhythm” to turn it off.`
    : `${value} selected — press Build to load this cross-rhythm etude.`;
}

function syncPatternSelectors(): void {
  const meter = studio.meter;
  const builtinMeter = builtinMeterForCurrent();
  const workingId = builtinMeter && BUILTIN_METERS.some((item) => item.id === builtinMeter.id) ? builtinMeter.id : '__working__';

  const selectable = selectableBuiltinMeters();
  const presetGroups: Array<{ label: string; options: Array<{ value: string; label: string }> }> = METER_FAMILIES.map((family) => ({
    label: family,
    options: selectable.filter((item) => meterFamily(item) === family).map((item) => ({
      value: item.id,
      label: item.name,
    })),
  }));
  if (workingId === '__working__') {
    presetGroups.push({ label: 'Current / custom', options: [{ value: '__working__', label: `Working meter · ${meter.name}` }] });
  }
  populateGroupedSelect(presetSelect, presetGroups);
  presetSelect.value = workingId;

  const builtinGrooves = builtinMeter ? getBuiltinGroovesForMeter(builtinMeter.id) : [];
  const currentGroove = studio.groove;
  const grooveIsBuiltinId = builtinGrooves.some((item) => item.id === currentGroove.id);
  const grooveOptions: Array<{ value: string; label: string }> = [];
  if (!grooveIsBuiltinId) {
    grooveOptions.push({
      value: '__working__',
      label: `${currentGroove.name}${isGrooveEdited(currentGroove) ? ' · edited' : ''}`,
    });
  }
  for (const item of builtinGrooves) {
    const isCurrent = item.id === currentGroove.id;
    const edited = isCurrent && isGrooveEdited(currentGroove);
    grooveOptions.push({
      value: item.id,
      label: `${isCurrent ? currentGroove.name : item.name}${edited ? ' · edited' : ''}`,
    });
  }
  populateSelect(grooveSelect, grooveOptions);
  grooveSelect.value = grooveIsBuiltinId ? currentGroove.id : '__working__';

  // Drum kit (sample set) selector.
  const activeKit = SAMPLE_KITS[studio.kitId] ?? SAMPLE_KITS[DEFAULT_KIT_ID];
  populateSelect(
    kitSelect,
    Object.values(SAMPLE_KITS).map((kit) => ({ value: kit.id, label: kit.name })),
  );
  kitSelect.value = activeKit.id;
  kitHint.textContent = activeKit.description;

  // Polyrhythm: explicit "No polyrhythm" setting (default) plus curated ratios + any custom ratio.
  const ratioOptions: Array<{ value: string; label: string }> = [
    { value: 'none', label: 'No polyrhythm' },
    ...RATIO_OPTIONS.map((option) => ({ value: `${option.a}:${option.b}`, label: option.label })),
  ];
  if (meter.polyrhythm) {
    const key = `${meter.polyrhythm.a}:${meter.polyrhythm.b}`;
    if (!RATIO_OPTIONS.some((option) => `${option.a}:${option.b}` === key)) {
      ratioOptions.push({
        value: key,
        label: `${key} · custom · ${lcm(meter.polyrhythm.a, meter.polyrhythm.b)} pulses`,
      });
    }
    populateSelect(ratioSelect, ratioOptions);
    ratioSelect.value = key;
    ratioA.value = String(meter.polyrhythm.a);
    ratioB.value = String(meter.polyrhythm.b);
  } else {
    populateSelect(ratioSelect, ratioOptions);
    ratioSelect.value = 'none';
  }
  syncRatioControls();
}

function pulseNoteName(beatUnit: BeatUnit): string {
  return beatUnit === 4 ? 'quarter' : beatUnit === 8 ? 'eighth' : 'sixteenth';
}

function describeGrouping(meter: Meter): string {
  if (meter.polyrhythm) {
    return `${meter.stepsPerCycle} sixteenth cells = ${meter.polyrhythm.a} pulses against ${meter.polyrhythm.b}`;
  }
  const pulseCounts = meter.groups.map((group) => group / meter.subdivision);
  const pulseWords = pulseCounts.every((count) => Number.isInteger(count))
    ? ` = ${pulseCounts.join(' + ')} ${pulseNoteName(meter.beatUnit)}-note pulse${pulseCounts.reduce((sum, count) => sum + count, 0) === 1 ? '' : 's'}`
    : '';
  return `${meter.groups.join(' + ')} sixteenth cells${pulseWords}`;
}

function renderGrooveInfo(): void {
  const meter = studio.meter;
  const groove = studio.groove;
  const tick = stepTicks(meter);
  const beats = cycleQuarterBeats(meter);
  const seconds = cycleDurationSeconds(meter, studio.bpm);
  const ghostCount = groove.hitsByStep.reduce(
    (total, hits) => total + hits.filter((hit) => hit.accent === 'ghost').length,
    0,
  );
  const edited = isGrooveEdited(groove);
  const badges: string[] = [];
  badges.push(`<span class="badge">${escapeHtml(groove.style || 'Groove')}</span>`);
  badges.push(`<span class="badge">${groove.bpmRange[0]}–${groove.bpmRange[1]} BPM</span>`);
  badges.push(`<span class="badge badge-teal">${escapeHtml(meter.metricLabel)}</span>`);
  badges.push(`<span class="badge">${tick} ticks/step · ${PPQN} PPQN</span>`);
  if (edited) badges.push('<span class="badge badge-edited">edited</span>');

  const groupingLine = describeGrouping(meter);
  const layerLine = meter.polyrhythm ? '' : `<li><span>Pulse grouping</span> <strong>${escapeHtml(meter.metricLabel)}</strong> · ${escapeHtml(groupingLine)}</li>`;

  grooveInfo.innerHTML = `
    <div>
      <div class="groove-badges">${badges.join('')}</div>
      <h3>${escapeHtml(groove.name)}</h3>
      <p>${escapeHtml(groove.description)}</p>
      <p class="groove-counting"><strong>Counting</strong>${escapeHtml(groove.counting)}</p>
    </div>
    <ul class="groove-meta-list">
      <li><span>Grid</span> <strong>${meter.stepsPerCycle} steps</strong> · ${meter.subdivision} cell${meter.subdivision === 1 ? '' : 's'}/pulse · ${meter.beatUnit === 4 ? 'quarter' : meter.beatUnit === 8 ? 'eighth' : 'sixteenth'}-note pulse</li>
      ${layerLine}
      <li><span>Cycle</span> <strong>${meter.stepsPerCycle} × ${tick} = ${meter.stepsPerCycle * tick} ticks</strong> · ${formatNumber(beats)} quarter beats · ${seconds.toFixed(2)} s at ${studio.bpm} BPM</li>
      <li><span>Lanes</span> <strong>${escapeHtml(groove.lanes.map((lane) => LANE_INFO[lane].label).join(' + '))}</strong></li>
      <li><span>Ghost / fill cells</span> <strong>${ghostCount === 0 ? 'none' : `${ghostCount} · ${studio.density}% lets about ${Math.round((ghostCount * studio.density) / 100)} through`}</strong></li>
      <li><span>Timing</span> <strong>${effectiveSwingTicks(meter, groove) === 0 ? 'straight' : `${effectiveSwingTicks(meter, groove)}-tick 16th swing`}</strong> · one cycle per bar</li>
    </ul>
  `;
}

function renderShapeControls(): void {
  const meter = studio.meter;
  const groove = studio.groove;
  const ghostCount = groove.hitsByStep.reduce(
    (total, hits) => total + hits.filter((hit) => hit.accent === 'ghost').length,
    0,
  );
  const activeGhosts = (() => {
    let total = 0;
    for (let step = 0; step < meter.stepsPerCycle; step += 1) {
      const hits = resolveHitsForStep(meter, groove, step, studio.accentMode, studio.density);
      total += hits.filter((hit) => hit.isFill && hit.included).length;
    }
    return total;
  })();

  accentModeEl.querySelectorAll<HTMLButtonElement>('button[data-mode]').forEach((button) => {
    const isActive = button.dataset.mode === studio.accentMode;
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
  accentModeHint.textContent = MODE_HINTS[studio.accentMode];

  densitySlider.disabled = ghostCount === 0;
  densitySlider.value = String(clamp(studio.density, 0, 100));
  densityOutput.textContent = `${Math.round(studio.density)}%`;
  densityHint.textContent =
    ghostCount === 0
      ? 'No ghost/fill cells in this groove — add a ghost cell to use density.'
      : `${ghostCount} ghost cell${ghostCount === 1 ? '' : 's'} authored · ${activeGhosts} playing at ${Math.round(studio.density)}%. Core groove hits never drop.`;

  const tp = stepTicks(meter);
  if (tp === 6) {
    const ticks = effectiveSwingTicks(meter, groove);
    const percent = 50 + (ticks / (2 * tp)) * 100;
    swingSlider.disabled = false;
    swingSlider.value = String(ticks);
    swingOutput.textContent = `${percent.toFixed(1)}%`;
    swingHint.textContent =
      ticks === 0
        ? 'Straight 16ths. 1 tick = 58.3%, 2 ticks = 66.7% swing on odd 16th steps.'
        : `Odd 16th steps delayed by ${ticks} tick${ticks === 1 ? '' : 's'} → ${percent.toFixed(1)}% swing. Applies to audio and MIDI.`;
  } else {
    swingSlider.disabled = true;
    swingSlider.value = '0';
    swingOutput.textContent = 'n/a';
    swingHint.textContent = `Swing needs a 6-tick (16th) grid; this meter has ${tp} ticks per step.`;
  }

  // Reset is useful only when the working groove differs from its authored/starting pattern.
  resetGrooveBtn.disabled = !isGrooveEdited(groove) && Boolean(getBuiltinGroove(groove.id));
  renderDroneReadout();
}

function renderDroneReadout(): void {
  const root = studio.drone.rootHz;
  const fifth = root * 1.5;
  const cycle = cycleDurationSeconds(studio.meter, studio.bpm);
  const lfo = 1 / Math.max(0.25, cycle);
  const state = studio.drone.enabled ? 'on' : 'off';
  droneReadout.textContent = `Drone ${state} · Root ${root.toFixed(1)} Hz · Fifth ${fifth.toFixed(1)} Hz · LFO ${lfo.toFixed(2)} Hz (${cycle.toFixed(2)} s cycle) · HPF 120 Hz`;
}

function renderLegend(): void {
  const fragment = document.createDocumentFragment();
  for (const accent of ACCENTS) {
    const spec = ARTICULATIONS[accent];
    const chip = document.createElement('span');
    chip.className = 'legend-chip';
    chip.dataset.accent = accent;
    chip.title = `${spec.label}: ${spec.description}`;
    const glyph = document.createElement('span');
    glyph.className = 'legend-glyph';
    glyph.textContent = spec.glyph;
    glyph.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = spec.label;
    chip.append(glyph, text);
    fragment.appendChild(chip);
  }
  accentLegend.replaceChildren(fragment);
}

function renderAddLaneOptions(): void {
  const missing = LANE_ORDER.filter((lane) => !studio.groove.lanes.includes(lane));
  const previous = addLaneSelect.value;
  if (missing.length === 0) {
    populateSelect(addLaneSelect, [{ value: '', label: 'All lanes shown' }]);
    addLaneSelect.disabled = true;
    addLaneBtn.disabled = true;
    return;
  }
  addLaneSelect.disabled = false;
  addLaneBtn.disabled = false;
  populateSelect(
    addLaneSelect,
    missing.map((lane) => ({
      value: lane,
      label: `${LANE_INFO[lane].label} · ${LANE_INFO[lane].defaultVariant}`,
    })),
  );
  if (missing.includes(previous as LaneId)) addLaneSelect.value = previous;
}

/* ------------------------------------------------------------------ */
/* Grid rendering and cell editing                                    */
/* ------------------------------------------------------------------ */

let currentPlayheadStep = -1;
let highlightedEls: HTMLElement[] = [];
let stepElements: HTMLElement[][] = [];

function cellSizeForSteps(steps: number): number {
  if (steps <= 12) return 52;
  if (steps <= 14) return 46;
  if (steps <= 16) return 42;
  if (steps <= 20) return 34;
  if (steps <= 28) return 26;
  return 22;
}

function renderGrid(): void {
  const meter = studio.meter;
  const groove = studio.groove;
  const steps = meter.stepsPerCycle;
  laneGrid.replaceChildren();
  stepElements = Array.from({ length: steps }, () => []);

  const register = (step: number, element: HTMLElement): void => {
    element.dataset.step = String(step);
    stepElements[step]?.push(element);
    laneGrid.appendChild(element);
  };
  const addRowLabel = (text: string, options: { head?: boolean; metric?: boolean } = {}): void => {
    const label = document.createElement('div');
    label.className = `lane-label${options.head ? ' is-row-head' : ''}${options.metric ? ' is-metric' : ''}`;
    label.textContent = text;
    laneGrid.appendChild(label);
  };

  const markers = groove.markersByStep;
  const hasMarkers = Array.isArray(markers) && markers.some((marker) => marker !== null && marker !== '');
  if (hasMarkers) {
    addRowLabel('Markers', { head: true });
    for (let step = 0; step < steps; step += 1) {
      const marker = markers?.[step] ?? null;
      const cell = document.createElement('div');
      cell.className = `marker-cell${marker ? ' is-marked' : ''}`;
      cell.textContent = marker ?? '';
      if (marker) cell.title = marker;
      register(step, cell);
    }
  }

  const labels = groove.labelsByStep;
  const hasLabels = Array.isArray(labels) && labels.some((label) => label !== null && label !== '');
  if (hasLabels) {
    addRowLabel('Labels', { head: true });
    for (let step = 0; step < steps; step += 1) {
      const label = labels?.[step] ?? null;
      const cell = document.createElement('div');
      cell.className = `label-cell${label ? '' : ' is-empty'}`;
      cell.textContent = label ?? '·';
      if (label) cell.title = label;
      register(step, cell);
    }
  }

  addRowLabel('Grouping', { head: true });
  meter.groups.forEach((group, index) => {
    const block = document.createElement('div');
    block.className = 'group-block';
    block.style.gridColumn = `span ${group}`;
    const pulses = group / meter.subdivision;
    const label = meter.groupLabels?.[index] ?? (Number.isInteger(pulses) ? String(pulses) : `${group}st`);
    block.textContent = label;
    block.title = `Group ${index + 1}: ${group} step${group === 1 ? '' : 's'}${Number.isInteger(pulses) ? ` = ${pulses} pulse${pulses === 1 ? '' : 's'}` : ''}`;
    laneGrid.appendChild(block);
  });

  addRowLabel('Steps', { head: true });
  const poly = meter.polyrhythm;
  for (let step = 0; step < steps; step += 1) {
    const head = document.createElement('div');
    head.className = 'step-head';
    const isPulseStart = step % meter.subdivision === 0;
    if (isPulseStart) head.classList.add('is-pulse-start');
    const isApex = meter.accentsByStep[step] === 'apex' || Boolean(poly && poly.apexSteps.includes(step));
    if (isApex) head.classList.add('is-apex');
    const number = document.createElement('span');
    number.textContent = String(step + 1);
    head.appendChild(number);
    const pulseNumber = Math.floor(step / meter.subdivision) + 1;
    if (isPulseStart) {
      const small = document.createElement('small');
      small.textContent = `p${pulseNumber}`;
      head.appendChild(small);
    }
    head.title = `Step ${step + 1}${isPulseStart ? ` · pulse ${pulseNumber}` : ''}${isApex ? ' · apex' : ''}`;
    register(step, head);
  }

  // Accent lanes (one row per instrument lane)
  for (const lane of groove.lanes) {
    const label = document.createElement('div');
    label.className = 'lane-label';
    const laneName = document.createElement('span');
    laneName.textContent = LANE_INFO[lane].label;
    const small = document.createElement('small');
    small.textContent = LANE_SUBTITLES[lane];
    label.append(laneName, small);
    laneGrid.appendChild(label);

    for (let step = 0; step < steps; step += 1) {
      const hits = groove.hitsByStep[step] ?? [];
      const hit = hits.find((candidate) => candidate.lane === lane) ?? null;
      const resolved = hit
        ? resolveHitsForStep(meter, groove, step, studio.accentMode, studio.density).find(
            (candidate) => candidate.lane === lane,
          ) ?? null
        : null;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cell';
      button.dataset.step = String(step);
      button.dataset.lane = lane;

      const glyph = document.createElement('span');
      glyph.className = 'cell-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = hit ? ARTICULATIONS[hit.accent].glyph : '+';
      button.appendChild(glyph);

      const laneLabel = LANE_INFO[lane].label;
      const accentText = hit ? `${ACCENT_LABELS[hit.accent]} accent` : 'empty';
      button.setAttribute(
        'aria-label',
        `Step ${step + 1}, ${laneLabel}: ${accentText}. Click to cycle accent, Shift-click to clear.`,
      );

      if (!hit) {
        button.classList.add('is-empty');
        button.title = `Step ${step + 1} · ${laneLabel} · empty. Click to add a downbeat hit.`;
      } else if (resolved) {
        button.dataset.accent = hit.accent;
        const gated = resolved.isFill && !resolved.included;
        if (gated) button.classList.add('is-gated');
        const detail: string[] = [
          `Step ${step + 1} · ${laneLabel}`,
          `Stored accent: ${ACCENT_LABELS[hit.accent]} (${ARTICULATIONS[hit.accent].soundLabel})`,
          `Sounds as: ${resolved.articulation === 'neutral' ? 'neutral (flat)' : ACCENT_LABELS[resolved.articulation]} in ${MODE_LABELS[studio.accentMode]} mode`,
        ];
        if (hit.label) detail.push(`Label: ${hit.label}`);
        const kitName = SAMPLE_KITS[studio.kitId]?.name ?? SAMPLE_KITS[DEFAULT_KIT_ID].name;
        detail.push(`Voice: ${SAMPLE_LABEL(hit.variant)} · ${kitName} kit`);
        if (gated) detail.push(`Gated by density until ${resolved.fillRank}%`);
        detail.push('Click: next accent · Shift-click: clear');
        button.title = detail.join('\n');
      }

      button.addEventListener('click', (event) => {
        handleCellEdit(step, lane, event.shiftKey || event.altKey);
      });
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        handleCellEdit(step, lane, true);
      });
      button.addEventListener('keydown', (event) => {
        if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          handleCellEdit(step, lane, true);
        }
      });
      register(step, button);
    }
  }

  // Read-only metric accent strip, driven by meter.accentsByStep
  addRowLabel('Metric accents', { head: true, metric: true });
  for (let step = 0; step < steps; step += 1) {
    const accent = meter.accentsByStep[step] ?? 'ghost';
    const cell = document.createElement('div');
    cell.className = 'metric-cell';
    cell.dataset.accent = accent;
    cell.textContent = ARTICULATIONS[accent].glyph;
    cell.title = `Metric accent map (read-only): ${ACCENT_LABELS[accent]} — ${ARTICULATIONS[accent].description}`;
    register(step, cell);
  }

  const cellSize = cellSizeForSteps(steps);
  laneGrid.style.setProperty('--steps', String(steps));
  laneGrid.style.setProperty('--cell-size', `${cellSize}px`);
  laneGrid.style.setProperty('--cell-h', steps > 20 ? '34px' : '38px');

  highlightedEls = [];
  if (engine.transportState === 'playing' && currentPlayheadStep >= 0 && currentPlayheadStep < steps) {
    highlightedEls = [...(stepElements[currentPlayheadStep] ?? [])];
    for (const element of highlightedEls) element.classList.add('is-playing');
  }
}

function SAMPLE_LABEL(variantId: string): string {
  return variantId.replace(/([a-z])([A-Z])/g, '$1 $2');
}

function handleCellEdit(step: number, lane: LaneId, clear: boolean): void {
  const groove = studio.groove;
  const hits = groove.hitsByStep[step];
  if (!hits) return;
  const index = hits.findIndex((hit) => hit.lane === lane);
  if (clear) {
    if (index < 0) return;
    hits.splice(index, 1);
  } else if (index >= 0) {
    const next = nextCellAccent(hits[index].accent);
    if (next === null) hits.splice(index, 1);
    else hits[index].accent = next;
  } else {
    if (!groove.lanes.includes(lane)) {
      groove.lanes = [...groove.lanes, lane].sort((left, right) => LANE_ORDER.indexOf(left) - LANE_ORDER.indexOf(right));
    }
    const added: GrooveHit = { lane, accent: 'downbeat', variant: LANE_INFO[lane].defaultVariant };
    hits.push(added);
  }
  hits.sort((left, right) => LANE_ORDER.indexOf(left.lane) - LANE_ORDER.indexOf(right.lane));
  if (groove.labelsByStep && groove.labelsByStep[step]) groove.labelsByStep[step] = null;
  syncEnginePattern();
  refreshPatternVisuals({ selects: true, syncEditor: false });
  scheduleSave();
  window.requestAnimationFrame(() => {
    const nextCell = laneGrid.querySelector<HTMLButtonElement>(
      `button.cell[data-step="${step}"][data-lane="${lane}"]`,
    );
    nextCell?.focus({ preventScroll: true });
  });
}

function clearPlayheadHighlight(): void {
  for (const element of highlightedEls) element.classList.remove('is-playing');
  highlightedEls = [];
  currentPlayheadStep = -1;
}

function resetPlayheadTracking(): void {
  clearPlayheadHighlight();
  lastStepEventTime = 0;
  if (engine.transportState !== 'playing') {
    cycleProgressFill.style.transform = 'scaleX(0)';
  }
}

function applyPlayheadHighlight(step: number): void {
  for (const element of highlightedEls) element.classList.remove('is-playing');
  highlightedEls = stepElements[step] ? [...stepElements[step]] : [];
  for (const element of highlightedEls) element.classList.add('is-playing');
}

/* ------------------------------------------------------------------ */
/* Pattern refresh helpers                                            */
/* ------------------------------------------------------------------ */

function refreshPatternVisuals(options: { selects: boolean; syncEditor: boolean }): void {
  if (options.selects) syncPatternSelectors();
  renderGrooveInfo();
  renderShapeControls();
  renderAddLaneOptions();
  renderGrid();
  if (options.syncEditor) syncMeterEditorFromMeter();
}

function syncAllFromState(): void {
  refreshPatternVisuals({ selects: true, syncEditor: true });
  renderLegend();
  syncDroneControls();
  syncTransportControls();
  renderIdleTransportReadout();
}

/** Used after meter / ratio / preset changes that can alter the grid shape. */
function applyStructuralStudioChange(options: { syncEditor: boolean }): void {
  syncEnginePattern();
  resetPlayheadTracking();
  refreshPatternVisuals({ selects: true, syncEditor: options.syncEditor });
  syncTransportControls();
  if (engine.transportState !== 'playing') renderIdleTransportReadout();
  scheduleSave();
}

/* ------------------------------------------------------------------ */
/* Presets, grooves, ratios                                           */
/* ------------------------------------------------------------------ */

/**
 * Load a meter + groove pair. `nominal` uses the groove's authored tempo (meter
 * changes and polyrhythm builds); `preserve` keeps the current tempo when it
 * fits the new groove's regulated range, otherwise clamps it into range.
 */
function loadMeterAndGroove(meter: Meter, groove: Groove, tempoMode: 'nominal' | 'preserve'): void {
  studio.meter = meter;
  studio.groove = groove;
  studio.bpm = clampBpmToGroove(tempoMode === 'nominal' ? groove.bpm : studio.bpm, groove);
  studio.density = groove.density;
  applyStructuralStudioChange({ syncEditor: true });
  rememberStraightSelection();
}

/** The "No polyrhythm" setting: leave a polyrhythm etude and restore the last straight groove. */
function turnOffPolyrhythm(): void {
  if (!studio.meter.polyrhythm) {
    syncRatioControls();
    return;
  }
  const meter = cloneMeter(lastStraightSelection?.meter ?? getBuiltinMeter('meter-44') ?? BUILTIN_METERS[0]);
  const groove = cloneGroove(lastStraightSelection?.groove ?? getBuiltinGroove('fusion-44-pocket') ?? BUILTIN_GROOVES[0]);
  loadMeterAndGroove(meter, groove, 'preserve');
  showToast(`No polyrhythm — back to ${meter.name} · ${groove.name}.`, 'success');
}

function buildRatio(a: number, b: number): void {
  if (!isRatioAllowed(a, b)) {
    showToast('Ratios need whole A and B between 2 and 8 with lcm(A, B) ≤ 30.', 'error');
    return;
  }
  if (a === 3 && b === 4) {
    const meter = getBuiltinMeter('meter-poly-34');
    const groove = getBuiltinGroove('poly-34-pocket');
    if (meter && groove) {
      loadMeterAndGroove(cloneMeter(meter), cloneGroove(groove), 'nominal');
      showToast('Built 3:4 polyrhythm — 12 pulses per cycle, apex at step 1.', 'success');
      return;
    }
  }
  try {
    const meter = makePolyrhythmMeter(a, b);
    const groove = makePolyrhythmGroove(meter);
    loadMeterAndGroove(meter, groove, 'nominal');
    showToast(`Built ${a}:${b} polyrhythm — ${lcm(a, b)} pulses per cycle, ${meter.polyrhythm?.apexSteps.length ?? 1} apex point${(meter.polyrhythm?.apexSteps.length ?? 1) === 1 ? '' : 's'}.`, 'success');
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Could not build that ratio.', 'error');
  }
}

function resetCurrentGroove(): void {
  const groove = studio.groove;
  let fresh: Groove | undefined = getBuiltinGroove(groove.id);
  if (!fresh) {
    if (studio.meter.polyrhythm && groove.id.endsWith('-groove')) {
      try {
        fresh = makePolyrhythmGroove(studio.meter);
      } catch {
        fresh = undefined;
      }
    } else {
      fresh = createBasicGroove(studio.meter);
    }
  }
  if (!fresh) return;
  studio.groove = cloneGroove(fresh);
  studio.bpm = clampBpmToGroove(studio.bpm, studio.groove);
  studio.density = studio.groove.density;
  syncEnginePattern();
  refreshPatternVisuals({ selects: true, syncEditor: false });
  syncTransportControls();
  renderShapeControls();
  rememberStraightSelection();
  scheduleSave();
  showToast('Groove reset to its authored pattern.', 'success');
}

/* ------------------------------------------------------------------ */
/* Meter & group editor                                               */
/* ------------------------------------------------------------------ */

function setSubdivisionOptions(beatUnit: BeatUnit, desired: number | null): void {
  const options = SUBDIVISION_OPTIONS[beatUnit] ?? SUBDIVISION_OPTIONS[4];
  const fallback = beatUnit === 4 ? 4 : beatUnit === 8 ? 2 : 1;
  const selected = desired !== null && options.includes(desired) ? desired : options.includes(fallback) ? fallback : options[0];
  populateSelect(
    editorSubdivision,
    options.map((value) => ({ value: String(value), label: String(value) })),
  );
  editorSubdivision.value = String(selected);
}

function updateEditorPreview(): void {
  const beatUnitValue = Number(editorBeatUnit.value);
  const beatUnit = ([4, 8, 16] as number[]).includes(beatUnitValue) ? (beatUnitValue as BeatUnit) : 4;
  const subdivisionValue = Number(editorSubdivision.value);
  const division = Number.isFinite(subdivisionValue) && subdivisionValue > 0 ? subdivisionValue : 1;
  const result = parseMeterDraft({
    name: editorName.value,
    beatUnit,
    subdivision: division,
    groupsText: editorGroups.value,
  });
  if (result.errors.length > 0 || !result.meter) {
    editorPreview.classList.remove('is-ok');
    editorPreview.classList.add('is-error');
    editorPreview.textContent = `Not ready: ${result.errors.join(' ')}`;
    editorApply.disabled = true;
    return;
  }
  const meter = result.meter;
  const ticks = stepTicks(meter);
  const beats = cycleQuarterBeats(meter);
  const pulses = meter.groups.map((group) => group / meter.subdivision);
  editorPreview.classList.remove('is-error');
  editorPreview.classList.add('is-ok');
  editorPreview.textContent = `Ready · stepsPerCycle = ${meter.stepsPerCycle} · groups = [${meter.groups.join(', ')}] (sum ${meter.stepsPerCycle}) · pulse grouping ${pulses.join('+')} · ${meter.beatUnit}-note pulse · ${ticks} ticks/step · cycle ${meter.stepsPerCycle * ticks} ticks = ${formatNumber(beats)} quarter beats.`;
  editorApply.disabled = false;
}

function syncMeterEditorFromMeter(): void {
  const draft = meterToDraft(studio.meter);
  editorName.value = draft.name;
  editorBeatUnit.value = String(draft.beatUnit);
  setSubdivisionOptions(draft.beatUnit, draft.subdivision);
  editorGroups.value = draft.groupsText;
  updateEditorPreview();
}

/* ------------------------------------------------------------------ */
/* Drone & transport controls                                         */
/* ------------------------------------------------------------------ */

function syncDroneControls(): void {
  const drone = studio.drone;
  const options: Array<{ value: string; label: string }> = ROOT_NOTES.map((note) => ({
    value: note.name,
    label: `${note.name.replace('#', '♯')} · ${formatHz(note.hz)}`,
  }));
  const known = ROOT_NOTES.find((note) => note.name === drone.rootName);
  if (!known) {
    options.unshift({ value: '__custom__', label: `${drone.rootName} · ${formatHz(drone.rootHz)} (custom)` });
  }
  populateSelect(droneRoot, options);
  droneRoot.value = known ? known.name : '__custom__';
  droneEnabled.checked = drone.enabled;
  droneLevel.value = String(clamp(drone.level, 0, 1));
  droneBrightness.value = String(clamp(drone.brightness, 0, 1));
  droneLfo.value = String(clamp(drone.lfoDepth, 0, 1));
  droneDuck.value = String(clamp(drone.duckDepth, 0, 0.6));
  renderDroneLabels();
}

function renderDroneLabels(): void {
  const drone = studio.drone;
  droneLevelOutput.textContent = `${Math.round(drone.level * 100)}%`;
  droneBrightnessOutput.textContent = `${Math.round(drone.brightness * 100)}%`;
  droneLfoOutput.textContent = `${Math.round(drone.lfoDepth * 100)}%`;
  droneDuckOutput.textContent = `${Math.round(drone.duckDepth * 100)}%`;
  droneEnabledLabel.textContent = drone.enabled ? 'On' : 'Off';
  document.body.classList.toggle('is-drone-off', !drone.enabled);
  renderDroneReadout();
}

function updateBpmHint(): void {
  const [min, max] = studio.groove.bpmRange;
  bpmHint.textContent = `Regulated to ${min}–${max} BPM for this groove · quarter-note BPM`;
}

function syncTransportControls(): void {
  const [min, max] = studio.groove.bpmRange;
  bpmNumber.min = String(min);
  bpmNumber.max = String(max);
  bpmSlider.min = String(min);
  bpmSlider.max = String(max);
  bpmNumber.value = String(studio.bpm);
  bpmSlider.value = String(studio.bpm);
  masterVolume.value = String(studio.masterVolume);
  masterOutput.textContent = `${Math.round(studio.masterVolume * 100)}%`;
  updateBpmHint();
  syncPlayButton();
}

function syncPlayButton(): void {
  const transport = engine.transportState;
  const playing = transport === 'playing';
  playBtn.classList.toggle('is-playing', playing);
  playBtn.setAttribute('aria-pressed', playing ? 'true' : 'false');
  playBtnLabel.textContent = playing ? 'Pause' : transport === 'paused' ? 'Resume' : 'Play';
}

function renderIdleTransportReadout(): void {
  if (engine.transportState === 'playing') return;
  if (engine.transportState === 'paused') {
    const steps = studio.meter.stepsPerCycle;
    const nextStep = currentPlayheadStep >= 0 ? (currentPlayheadStep + 1) % steps : 0;
    transportReadout.textContent = `Paused · next step ${nextStep + 1} / ${steps}`;
    transportSubreadout.textContent = `${studio.groove.name} · ${studio.bpm} BPM · press Resume to continue from there.`;
  } else {
    transportReadout.textContent = 'Ready when you are';
    transportSubreadout.textContent =
      audioStatus === 'ready'
        ? `${studio.groove.name} · ${studio.bpm} BPM · press Play.`
        : 'Tap Play once to unlock audio and load the local sample kit.';
  }
  cycleProgressFill.style.transform = 'scaleX(0)';
}

function updatePlayingReadout(step: number, cycle: number): void {
  const meter = studio.meter;
  const steps = meter.stepsPerCycle;
  const pulseNumber = Math.floor(step / meter.subdivision) + 1;
  const pulseTotal = steps / meter.subdivision;
  transportReadout.textContent = `Cycle ${cycle + 1} · Step ${step + 1} / ${steps}`;
  transportSubreadout.textContent = `Pulse ${pulseNumber}${Number.isInteger(pulseTotal) && pulseTotal > 1 ? ` of ${pulseTotal}` : ''} · ${meter.metricLabel} · ${studio.groove.name} · ${studio.bpm} BPM`;
}

/* ------------------------------------------------------------------ */
/* Downloads & import                                                 */
/* ------------------------------------------------------------------ */

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'polyrhythm';
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function studioSnapshot(): PersistedStudioState {
  return deepClone(studio);
}

function exportProjectJson(): void {
  saveStateNow();
  const json = serializeProject(studioSnapshot());
  const filename = `polyrhythm-${slugify(`${studio.meter.metricLabel}-${studio.groove.name}`)}-${studio.bpm}bpm.json`;
  downloadBlob(new Blob([json], { type: 'application/json' }), filename);
  showToast('Project JSON exported.', 'success');
}

function exportMidi(): void {
  try {
    const bytes = buildMidiFile(studio.meter, studio.groove, {
      bpm: studio.bpm,
      accentMode: studio.accentMode,
      density: studio.density,
    });
    const filename = `polyrhythm-${slugify(`${studio.meter.metricLabel}-${studio.groove.name}`)}-${studio.bpm}bpm.mid`;
    downloadBlob(new Blob([bytes as BlobPart], { type: 'audio/midi' }), filename);
    const swing = effectiveSwingTicks(studio.meter, studio.groove);
    showToast(
      `MIDI exported: one ${studio.meter.stepsPerCycle * stepTicks(studio.meter)}-tick cycle at ${PPQN} PPQN${swing ? `, ${swing}-tick swing included` : ''}.`,
      'success',
    );
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Could not export MIDI.', 'error');
  }
}

function applyImportedProject(imported: ImportedProject): void {
  studio = imported.studio;
  studio.bpm = clampBpmToGroove(studio.bpm, studio.groove);
  saveStateNow();
  rememberStraightSelection();
  syncEngineDrone();
  syncEnginePattern();
  resetPlayheadTracking();
  syncAllFromState();
  syncPlayButton();
  if (engine.transportState === 'paused') {
    cycleProgressFill.style.transform = 'scaleX(0)';
  }
  showToast(`Imported “${studio.groove.name}” on ${studio.meter.name}.`, 'success');
}

async function handleImportFile(file: File): Promise<void> {
  if (file.size > 4 * 1024 * 1024) {
    showToast('That JSON file is larger than 4 MB; refusing to import it.', 'error');
    return;
  }
  try {
    const text = await file.text();
    const imported = parseProjectFile(text);
    applyImportedProject(imported);
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Could not import that JSON file.', 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Transport                                                          */
/* ------------------------------------------------------------------ */

let lastStepEventTime = 0;
let playBusy = false;
let tapTimes: number[] = [];

async function handlePlayPause(): Promise<void> {
  if (playBusy) return;
  if (engine.transportState === 'playing' && engine.status === 'ready') {
    engine.pause();
    const pausedAt = currentPlayheadStep;
    syncPlayButton();
    clearPlayheadHighlight();
    const steps = studio.meter.stepsPerCycle;
    const nextStep = pausedAt >= 0 ? (pausedAt + 1) % steps : 0;
    transportReadout.textContent = `Paused · next step ${nextStep + 1} / ${steps}`;
    transportSubreadout.textContent = `${studio.groove.name} · ${studio.bpm} BPM · press Resume to continue from there.`;
    cycleProgressFill.style.transform = 'scaleX(0)';
    return;
  }

  // Keep the button focusable (never disable a focused control) and guard re-entry with a flag.
  playBusy = true;
  playBtn.classList.add('is-busy');
  playBtn.setAttribute('aria-busy', 'true');
  try {
    await requestUnlock();
    if (engine.transportState === 'playing') {
      syncPlayButton();
      return;
    }
    engine.start();
    clearPlayheadHighlight();
    lastStepEventTime = 0;
    transportReadout.textContent = 'Starting…';
    transportSubreadout.textContent = `${studio.groove.name} · ${studio.bpm} BPM · ${studio.meter.metricLabel}`;
    cycleProgressFill.style.transform = 'scaleX(0)';
    syncPlayButton();
  } catch (error) {
    notifyAudioError(error);
  } finally {
    playBusy = false;
    playBtn.classList.remove('is-busy');
    playBtn.removeAttribute('aria-busy');
  }
}

function handleStop(): void {
  engine.stop();
  clearPlayheadHighlight();
  lastStepEventTime = 0;
  syncPlayButton();
  renderIdleTransportReadout();
}

function setBpm(next: number): void {
  if (!Number.isFinite(next)) return;
  // Tempo is regulated to the current groove's authored window and whole BPM.
  const bpm = clampBpmToGroove(next, studio.groove);
  if (bpm === studio.bpm) {
    bpmNumber.value = String(studio.bpm);
    bpmSlider.value = String(studio.bpm);
    return;
  }
  studio.bpm = bpm;
  bpmNumber.value = String(bpm);
  bpmSlider.value = String(bpm);
  syncEnginePattern();
  renderGrooveInfo();
  renderShapeControls();
  updateBpmHint();
  if (engine.transportState !== 'playing') renderIdleTransportReadout();
  scheduleSave();
}

/* ------------------------------------------------------------------ */
/* Animation loop                                                     */
/* ------------------------------------------------------------------ */

function animationFrame(): void {
  if (engine.transportState === 'playing') {
    const due = engine.pollDueSteps();
    if (due.length > 0) {
      const event = due[due.length - 1];
      currentPlayheadStep = event.step;
      lastStepEventTime = event.time;
      applyPlayheadHighlight(event.step);
      updatePlayingReadout(event.step, event.cycle);
    }
    if (currentPlayheadStep >= 0) {
      const stepDur = cycleDurationSeconds(studio.meter, studio.bpm) / studio.meter.stepsPerCycle;
      const elapsed = Math.max(0, engine.currentGridTime - lastStepEventTime);
      const fraction = stepDur > 0.001 ? Math.min(1, elapsed / stepDur) : 0;
      const progress = clamp((currentPlayheadStep + fraction) / studio.meter.stepsPerCycle, 0, 1);
      cycleProgressFill.style.transform = `scaleX(${progress.toFixed(4)})`;
    }
  }
  window.requestAnimationFrame(animationFrame);
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                       */
/* ------------------------------------------------------------------ */

function wireEvents(): void {
  // First-gesture unlock: pointerdown and keydown both count as user activation.
  window.addEventListener(
    'pointerdown',
    () => {
      void requestUnlock().catch((error: unknown) => notifyAudioError(error));
    },
    { capture: true, once: true, passive: true },
  );
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.repeat || ['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'Escape'].includes(event.key)) return;
      void requestUnlock().catch((error: unknown) => notifyAudioError(error));
    },
    { capture: true, once: true },
  );

  playBtn.addEventListener('click', () => {
    void handlePlayPause();
  });
  stopBtn.addEventListener('click', handleStop);

  bpmNumber.addEventListener('change', () => {
    const value = Number(bpmNumber.value);
    if (!Number.isFinite(value)) {
      bpmNumber.value = String(studio.bpm);
      return;
    }
    setBpm(value);
  });
  bpmNumber.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      bpmNumber.blur();
    }
  });
  bpmDown.addEventListener('click', () => setBpm(studio.bpm - 1));
  bpmUp.addEventListener('click', () => setBpm(studio.bpm + 1));
  bpmSlider.addEventListener('input', () => setBpm(Number(bpmSlider.value)));
  bpmTap.addEventListener('click', () => {
    const now = performance.now();
    tapTimes = tapTimes.filter((time) => now - time < 2500);
    if (tapTimes.length > 0 && now - tapTimes[tapTimes.length - 1] > 2000) tapTimes = [];
    tapTimes.push(now);
    if (tapTimes.length > 6) tapTimes.shift();
    if (tapTimes.length >= 2) {
      const intervals: number[] = [];
      for (let index = 1; index < tapTimes.length; index += 1) intervals.push(tapTimes[index] - tapTimes[index - 1]);
      const recent = intervals.slice(-4);
      const average = recent.reduce((sum, value) => sum + value, 0) / recent.length;
      if (average > 0) setBpm(60000 / average);
    }
  });

  masterVolume.addEventListener('input', () => {
    const value = clamp(Number(masterVolume.value), 0, 1);
    studio.masterVolume = value;
    masterOutput.textContent = `${Math.round(value * 100)}%`;
    syncEnginePattern();
    scheduleSave();
  });

  presetSelect.addEventListener('change', () => {
    const id = presetSelect.value;
    if (id === '__working__') return;
    const meter = getBuiltinMeter(id);
    if (!meter) return;
    const grooves = getBuiltinGroovesForMeter(id);
    const groove = grooves[0] ?? {
      ...createBasicGroove(meter),
      id: `${id}-basic`,
      meterId: id,
      name: 'Basic editable groove',
    };
    loadMeterAndGroove(cloneMeter(meter), cloneGroove(groove), 'nominal');
    resetPlayheadTracking();
    if (engine.transportState !== 'playing') renderIdleTransportReadout();
  });

  grooveSelect.addEventListener('change', () => {
    const id = grooveSelect.value;
    if (id === '__working__') return;
    const meter = studio.meter;
    const original =
      getBuiltinGroovesForMeter(meter.id).find((item) => item.id === id) ?? getBuiltinGroove(id);
    if (!original) return;
    const fresh = cloneGroove(original);
    studio.groove = fresh;
    // Regulated tempo: keep the current BPM when it fits the new groove, otherwise clamp into its range.
    studio.bpm = clampBpmToGroove(studio.bpm, fresh);
    studio.density = fresh.density;
    syncEnginePattern();
    refreshPatternVisuals({ selects: true, syncEditor: false });
    syncTransportControls();
    rememberStraightSelection();
    scheduleSave();
    if (engine.transportState !== 'playing') renderIdleTransportReadout();
  });

  kitSelect.addEventListener('change', () => {
    const kit = SAMPLE_KITS[kitSelect.value];
    if (!kit) return;
    studio.kitId = kit.id;
    kitHint.textContent = kit.description;
    syncEnginePattern();
    scheduleSave();
    showToast(`Drum kit: ${kit.name}.`, 'success');
  });

  ratioSelect.addEventListener('change', () => {
    if (ratioSelect.value === 'none') {
      turnOffPolyrhythm();
      return;
    }
    syncRatioControls();
  });

  ratioBuild.addEventListener('click', () => {
    const value = ratioSelect.value;
    if (!value || value === 'none') {
      showToast('No polyrhythm selected. Pick a ratio from the list (or use “Build A:B”) to add one.', 'info');
      return;
    }
    const [a, b] = value.split(':').map(Number);
    buildRatio(a, b);
  });

  ratioCustomBuild.addEventListener('click', () => {
    const a = Number(ratioA.value);
    const b = Number(ratioB.value);
    if (!Number.isInteger(a) || !Number.isInteger(b)) {
      showToast('Ratio A and B must be whole numbers.', 'error');
      return;
    }
    buildRatio(a, b);
  });

  accentModeEl.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest<HTMLButtonElement>('button[data-mode]');
    if (!button) return;
    const mode = button.dataset.mode;
    if (mode !== 'authentic' && mode !== 'flat' && mode !== 'apex') return;
    if (studio.accentMode === mode) return;
    studio.accentMode = mode;
    syncEnginePattern();
    renderShapeControls();
    renderGrooveInfo();
    renderGrid();
    scheduleSave();
  });

  densitySlider.addEventListener('input', () => {
    if (densitySlider.disabled) return;
    studio.density = clamp(Math.round(Number(densitySlider.value)), 0, 100);
    syncEnginePattern();
    renderShapeControls();
    renderGrid();
    scheduleSave();
  });

  swingSlider.addEventListener('input', () => {
    if (swingSlider.disabled) return;
    studio.groove.swingTicks = clamp(Math.round(Number(swingSlider.value)), 0, 2);
    syncEnginePattern();
    renderShapeControls();
    renderGrooveInfo();
    syncPatternSelectors();
    scheduleSave();
  });

  addLaneBtn.addEventListener('click', () => {
    const lane = addLaneSelect.value as LaneId;
    if (!lane || studio.groove.lanes.includes(lane)) return;
    studio.groove.lanes = [...studio.groove.lanes, lane].sort(
      (left, right) => LANE_ORDER.indexOf(left) - LANE_ORDER.indexOf(right),
    );
    syncEnginePattern();
    refreshPatternVisuals({ selects: true, syncEditor: false });
    scheduleSave();
    showToast(`Added ${LANE_INFO[lane].label} lane. Click its cells to place hits.`, 'success');
  });

  resetGrooveBtn.addEventListener('click', resetCurrentGroove);

  // Meter editor
  meterEditor.addEventListener('toggle', () => {
    if (meterEditor.open) syncMeterEditorFromMeter();
  });
  editorName.addEventListener('input', updateEditorPreview);
  editorGroups.addEventListener('input', updateEditorPreview);
  editorSubdivision.addEventListener('change', updateEditorPreview);
  editorBeatUnit.addEventListener('change', () => {
    const beatUnitValue = Number(editorBeatUnit.value);
    const beatUnit = ([4, 8, 16] as number[]).includes(beatUnitValue) ? (beatUnitValue as BeatUnit) : 4;
    const previous = Number(editorSubdivision.value);
    setSubdivisionOptions(beatUnit, Number.isFinite(previous) ? previous : null);
    updateEditorPreview();
  });
  editorClose.addEventListener('click', () => {
    meterEditor.open = false;
  });
  meterForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const beatUnitValue = Number(editorBeatUnit.value);
    const beatUnit = ([4, 8, 16] as number[]).includes(beatUnitValue) ? (beatUnitValue as BeatUnit) : 4;
    const result = parseMeterDraft({
      name: editorName.value,
      beatUnit,
      subdivision: Number(editorSubdivision.value) || 1,
      groupsText: editorGroups.value,
    });
    if (result.errors.length > 0 || !result.meter) {
      updateEditorPreview();
      showToast(result.errors[0] ?? 'Check the meter fields.', 'error');
      return;
    }
    const confirmed = window.confirm(
      'Apply this meter? The working groove will be rebuilt as an editable starter pattern on the new grid.',
    );
    if (!confirmed) return;
    const newMeter = result.meter;
    const newGroove = createBasicGroove(newMeter);
    studio.meter = newMeter;
    studio.groove = newGroove;
    studio.bpm = clampBpmToGroove(studio.bpm, newGroove);
    studio.density = newGroove.density;
    applyStructuralStudioChange({ syncEditor: true });
    syncTransportControls();
    rememberStraightSelection();
    if (engine.transportState !== 'playing') renderIdleTransportReadout();
    showToast('Meter applied — starter groove generated. Click cells to make it yours.', 'success');
  });

  // Drone
  droneEnabled.addEventListener('change', () => {
    studio.drone.enabled = droneEnabled.checked;
    renderDroneLabels();
    syncEngineDrone();
    scheduleSave();
  });
  droneRoot.addEventListener('change', () => {
    if (droneRoot.value === '__custom__') return;
    const note = ROOT_NOTES.find((item) => item.name === droneRoot.value);
    if (!note) return;
    studio.drone.rootName = note.name;
    studio.drone.rootHz = note.hz;
    renderDroneLabels();
    syncEngineDrone();
    scheduleSave();
  });
  const bindDroneSlider = (
    input: HTMLInputElement,
    key: 'level' | 'brightness' | 'lfoDepth' | 'duckDepth',
    max: number,
  ): void => {
    input.addEventListener('input', () => {
      studio.drone[key] = clamp(Number(input.value), 0, max);
      renderDroneLabels();
      syncEngineDrone();
      scheduleSave();
    });
  };
  bindDroneSlider(droneLevel, 'level', 1);
  bindDroneSlider(droneBrightness, 'brightness', 1);
  bindDroneSlider(droneLfo, 'lfoDepth', 1);
  bindDroneSlider(droneDuck, 'duckDepth', 0.6);

  // Export / import
  exportJsonBtn.addEventListener('click', exportProjectJson);
  exportMidiBtn.addEventListener('click', exportMidi);
  importJsonBtn.addEventListener('click', () => {
    importFile.value = '';
    importFile.click();
  });
  importFile.addEventListener('change', () => {
    const file = importFile.files?.[0];
    if (file) void handleImportFile(file);
    importFile.value = '';
  });

  // Space toggles transport when focus is not inside a control that uses Space itself.
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' && event.key !== ' ') return;
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, select, textarea, button, summary, a, [contenteditable="true"]')) return;
    event.preventDefault();
    void handlePlayPause();
  });

  window.addEventListener('pagehide', () => {
    if (saveTimer !== null) saveStateNow();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && saveTimer !== null) saveStateNow();
  });
}

/* ------------------------------------------------------------------ */
/* Boot                                                               */
/* ------------------------------------------------------------------ */

function boot(): void {
  // Remove retired storage keys from older builds.
  try {
    for (const key of LEGACY_STORAGE_KEYS) window.localStorage.removeItem(key);
  } catch {
    // storage unavailable; nothing to clean up
  }

  renderLegend();
  registerServiceWorker();
  wireEvents();

  // Push the restored state into the engine (no AudioContext exists until the first gesture).
  engine.setPattern(enginePattern());
  engine.setDrone({ ...studio.drone });

  syncAllFromState();
  renderAudioStatus();

  // Lightweight, non-enumerable debug handle for browser verification and offline diagnostics.
  Object.defineProperty(window, '__polyrhythm', {
    value: {
      engine,
      getStudio: () => deepClone(studio),
    },
    configurable: true,
  });

  window.requestAnimationFrame(animationFrame);
}

boot();

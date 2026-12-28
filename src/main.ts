/* Polyrhythm — Prog & Fusion Drum Studio: DOM wiring, rendering and interaction. */

import './styles.css';
import { JamEngine } from './audio/engine';
import {
  BUILTIN_GROOVES,
  BUILTIN_METERS,
  DEFAULT_BPM,
  LANE_INFO,
  MAX_BPM,
  MAX_PHRASE_BARS,
  MIN_BPM,
  PPQN,
  RATIO_OPTIONS,
  VELOCITY,
  VOICE_INFO,
  barGroupLayout,
  clampBpm,
  clampSwing,
  cloneGroove,
  cloneMeter,
  createBasicGroove,
  cycleDurationSeconds,
  deepClone,
  formatNumber,
  getBuiltinGroove,
  getBuiltinGroovesForMeter,
  getBuiltinMeter,
  grooveLength,
  isGrooveEdited,
  isRatioAllowed,
  lcm,
  makePolyrhythmGroove,
  makePolyrhythmMeter,
  meterToDraft,
  parseMeterDraft,
  stepTicks,
  swingGapSeconds,
  wasMeterCustomised,
} from './audio/presets';
import {
  buildMidiFile,
  createDefaultStudioState,
  parseProjectFile,
  parseStoredStudio,
  serializeProject,
} from './io';
import { renderDrumSheetHtml } from './sheet';
import {
  LANE_IDS,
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

const STUDIO_KEY = 'polyrhythm.studio.v4';
const THEME_KEY = 'polyrhythm.theme';
const LEGACY_STORAGE_KEYS = ['polyrhythm.studio.v1', 'polyrhythm.studio.v2', 'polyrhythm.studio.v3', 'polyrhythm.practice.v1'];
const LANE_ORDER = LANE_IDS;
const SUBDIVISION_OPTIONS: Record<BeatUnit, number[]> = { 4: [1, 2, 3, 4, 6, 8, 12, 24], 8: [1, 2, 3, 4, 6, 12], 16: [1, 2, 3, 6] };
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

const themeToggle = byId<HTMLButtonElement>('theme-toggle');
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
const swingSlider = byId<HTMLInputElement>('swing-slider');
const swingOutput = byId<HTMLOutputElement>('swing-output');
const swingHint = byId<HTMLSpanElement>('swing-hint');
const masterVolume = byId<HTMLInputElement>('master-volume');
const masterOutput = byId<HTMLOutputElement>('master-output');
const transportReadout = byId<HTMLElement>('transport-readout');
const transportSubreadout = byId<HTMLSpanElement>('transport-subreadout');
const cycleProgressFill = byId<HTMLDivElement>('cycle-progress-fill');

let lastProgressValue = '';
/** Write the progress bar only when its value actually changes (avoids per-frame style churn). */
function setProgressScale(scale: number): void {
  const next = clamp(scale, 0, 1).toFixed(4);
  if (next === lastProgressValue) return;
  lastProgressValue = next;
  cycleProgressFill.style.transform = `scaleX(${next})`;
}

const presetSelect = byId<HTMLSelectElement>('preset-select');
const grooveInfo = byId<HTMLDivElement>('groove-info');
const resetGrooveBtn = byId<HTMLButtonElement>('reset-groove-btn');
const gridHelp = byId<HTMLParagraphElement>('grid-help');
const gridScroll = byId<HTMLDivElement>('grid-scroll');
const sheetView = byId<HTMLDivElement>('sheet-view');
const viewSequencerBtn = byId<HTMLButtonElement>('view-sequencer-btn');
const viewSheetBtn = byId<HTMLButtonElement>('view-sheet-btn');
const laneGrid = byId<HTMLDivElement>('lane-grid');

const editPattern = byId<HTMLDetailsElement>('edit-pattern');
const addLaneSelect = byId<HTMLSelectElement>('add-lane-select');
const addLaneBtn = byId<HTMLButtonElement>('add-lane-btn');
const addLaneHint = byId<HTMLParagraphElement>('add-lane-hint');
const meterForm = byId<HTMLFormElement>('meter-form');
const editorBeatUnit = byId<HTMLSelectElement>('editor-beat-unit');
const editorSubdivision = byId<HTMLSelectElement>('editor-subdivision');
const editorGroups = byId<HTMLInputElement>('editor-groups');
const editorPreview = byId<HTMLDivElement>('editor-preview');
const editorApply = byId<HTMLButtonElement>('editor-apply');

const polyBadge = byId<HTMLSpanElement>('poly-badge');
const ratioSelect = byId<HTMLSelectElement>('ratio-select');
const ratioBuild = byId<HTMLButtonElement>('ratio-build');
const ratioHint = byId<HTMLSpanElement>('ratio-hint');
const customRatio = byId<HTMLDivElement>('custom-ratio');
const ratioA = byId<HTMLInputElement>('ratio-a');
const ratioB = byId<HTMLInputElement>('ratio-b');
const ratioCustomBuild = byId<HTMLButtonElement>('ratio-custom-build');

const droneBadge = byId<HTMLSpanElement>('drone-badge');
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
/* Small helpers                                                      */
/* ------------------------------------------------------------------ */

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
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

function populateGroupedSelect(
  select: HTMLSelectElement,
  groups: Array<{ label: string; options: Array<{ value: string; label: string }> }>,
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
      optgroup.appendChild(node);
    }
    fragment.appendChild(optgroup);
  }
  select.replaceChildren(fragment);
}

function showToast(message: string, kind: 'info' | 'success' | 'error' = 'info'): void {
  toastEl.textContent = message;
  toastEl.classList.remove('is-error', 'is-success', 'is-visible');
  if (kind === 'error') toastEl.classList.add('is-error');
  if (kind === 'success') toastEl.classList.add('is-success');
  void toastEl.offsetWidth;
  toastEl.classList.add('is-visible');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible');
    toastTimer = null;
  }, kind === 'error' ? 5200 : 3200);
}

function slugify(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return slug || 'polyrhythm';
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
let lastStraightSelection: { meter: Meter; groove: Groove } | null = null;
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
    showToast('Could not save to this browser — the session still works in memory.', 'error');
  }
}

function scheduleSave(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    try {
      window.localStorage.setItem(STUDIO_KEY, JSON.stringify(studio));
    } catch {
      showToast('Could not save to this browser — the session still works in memory.', 'error');
    }
  }, 300);
}

/* ------------------------------------------------------------------ */
/* Theme (dark by default, light optional)                            */
/* ------------------------------------------------------------------ */

type ThemeName = 'dark' | 'light';

function readStoredTheme(): ThemeName {
  try {
    return window.localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function applyTheme(theme: ThemeName, persist: boolean): void {
  document.documentElement.dataset.theme = theme;
  themeToggle.setAttribute('aria-pressed', String(theme === 'dark'));
  themeToggle.title = theme === 'dark' ? 'Dark mode is on — switch to light' : 'Light mode is on — switch to dark';
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'dark' ? '#12110f' : '#ebe7de';
  if (persist) {
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // localStorage can be unavailable in private or hardened contexts
    }
  }
}

/* ------------------------------------------------------------------ */
/* Audio status and offline status                                    */
/* ------------------------------------------------------------------ */

let audioStatus: EngineStatus = 'locked';
let audioStatusDetail = '';
let lastAudioErrorAt = 0;

const AUDIO_STATUS_LABELS: Record<EngineStatus, string> = {
  locked: 'Audio locked — press Play',
  loading: 'Loading drum kit…',
  ready: 'Audio ready',
  suspended: 'Audio suspended — press Play',
  error: 'Audio unavailable',
};

function renderAudioStatus(): void {
  audioStatusEl.classList.remove('is-ready', 'is-locked', 'is-loading', 'is-error', 'is-suspended');
  const tone =
    audioStatus === 'ready'
      ? 'is-ready'
      : audioStatus === 'error'
        ? 'is-error'
        : audioStatus === 'loading'
          ? 'is-loading'
          : audioStatus === 'suspended'
            ? 'is-suspended'
            : 'is-locked';
  audioStatusEl.classList.add(tone);
  audioStatusTextEl.textContent =
    (audioStatus === 'loading' || audioStatus === 'error') && audioStatusDetail
      ? audioStatusDetail
      : AUDIO_STATUS_LABELS[audioStatus];
}

function onEngineStatus(status: EngineStatus, detail?: string): void {
  audioStatus = status;
  audioStatusDetail = detail ?? '';
  renderAudioStatus();
  if (engine.transportState !== 'playing') renderIdleTransportReadout();
}

function notifyAudioError(error: unknown): void {
  const now = Date.now();
  if (now - lastAudioErrorAt < 900) return;
  lastAudioErrorAt = now;
  const message = error instanceof Error ? error.message : String(error);
  showToast(`Audio could not start: ${message}`, 'error');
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

/* ------------------------------------------------------------------ */
/* Engine wiring                                                      */
/* ------------------------------------------------------------------ */

function enginePattern(): EnginePattern {
  return {
    meter: studio.meter,
    groove: studio.groove,
    bpm: studio.bpm,
    swing: studio.swing,
    masterVolume: studio.masterVolume,
  };
}

const engine: JamEngine = new JamEngine(enginePattern(), studio.drone, {
  onStatus: onEngineStatus,
  onTick: tickTransportVisuals,
});

function syncEnginePattern(): void {
  engine.setPattern(enginePattern());
}

function syncEngineDrone(): void {
  engine.setDrone({ ...studio.drone });
}

function requestUnlock(): Promise<void> {
  renderAudioStatus();
  return engine.unlock();
}

/* ------------------------------------------------------------------ */
/* Selectors and groove info                                          */
/* ------------------------------------------------------------------ */

function rememberStraightSelection(): void {
  if (!studio.meter.polyrhythm) {
    lastStraightSelection = { meter: cloneMeter(studio.meter), groove: cloneGroove(studio.groove) };
  }
}

/** Built-in meters offered as straight time signatures (polyrhythm meters live in the Polyrhythm panel). */
function selectableBuiltinMeters(): Meter[] {
  return BUILTIN_METERS.filter((meter) => !meter.polyrhythm);
}

function builtinMeterForCurrent(): Meter | null {
  const candidate = getBuiltinMeter(studio.meter.id);
  if (!candidate || candidate.polyrhythm) return null;
  return !wasMeterCustomised(studio.meter) ? candidate : null;
}

function meterSignature(meter: Meter): string {
  return `${meter.stepsPerCycle / meter.subdivision}/${meter.beatUnit}`;
}

const METER_FAMILIES = ['Common time', 'Odd & compound', '16th-note riffs'] as const;
type MeterFamily = (typeof METER_FAMILIES)[number];

function meterFamily(meter: Meter): MeterFamily {
  if (meter.beatUnit === 16) return '16th-note riffs';
  const signature = meterSignature(meter);
  if (signature === '4/4' || signature === '3/4' || signature === '2/4') return 'Common time';
  return 'Odd & compound';
}

function syncPatternSelectors(): void {
  const meter = studio.meter;
  const builtinMeter = builtinMeterForCurrent();
  const currentGroove = studio.groove;
  const selectable = selectableBuiltinMeters();
  // One picker for time signature and phrase: each built-in groove appears under its meter family.
  // Only 4/4 has more than one phrase, so a separate groove dropdown was redundant for the rest.
  const presetGroups: Array<{ label: string; options: Array<{ value: string; label: string }> }> = METER_FAMILIES.map((family) => ({
    label: family,
    options: selectable
      .filter((item) => meterFamily(item) === family)
      .flatMap((item) =>
        getBuiltinGroovesForMeter(item.id).map((itemGroove) => {
          const edited = itemGroove.id === currentGroove.id && isGrooveEdited(currentGroove);
          const label = itemGroove.id === currentGroove.id ? currentGroove.name : itemGroove.name;
          return { value: itemGroove.id, label: `${label}${edited ? ' · edited' : ''}` };
        }),
      ),
  }));
  const builtinGrooveIds = builtinMeter ? getBuiltinGroovesForMeter(builtinMeter.id).map((item) => item.id) : [];
  const grooveIsBuiltinId = builtinGrooveIds.includes(currentGroove.id);
  if (!grooveIsBuiltinId) {
    presetGroups.push({
      label: 'Current',
      options: [
        {
          value: '__working__',
          label: `Working · ${meter.name} · ${currentGroove.name}${isGrooveEdited(currentGroove) ? ' · edited' : ''}`,
        },
      ],
    });
  }
  populateGroupedSelect(presetSelect, presetGroups);
  presetSelect.value = grooveIsBuiltinId ? currentGroove.id : '__working__';

  // Polyrhythm setting: explicit "No polyrhythm" default plus curated ratios and the active custom ratio.
  const ratioOptions: Array<{ value: string; label: string }> = [
    { value: 'none', label: 'No polyrhythm' },
    ...RATIO_OPTIONS.map((option) => ({ value: `${option.a}:${option.b}`, label: option.label })),
  ];
  if (meter.polyrhythm) {
    const key = `${meter.polyrhythm.a}:${meter.polyrhythm.b}`;
    if (!RATIO_OPTIONS.some((option) => `${option.a}:${option.b}` === key)) {
      ratioOptions.push({ value: key, label: `${key} · ${lcm(meter.polyrhythm.a, meter.polyrhythm.b)} steps` });
    }
    ratioA.value = String(meter.polyrhythm.a);
    ratioB.value = String(meter.polyrhythm.b);
  }
  populateSelect(ratioSelect, ratioOptions);
  ratioSelect.value = meter.polyrhythm ? `${meter.polyrhythm.a}:${meter.polyrhythm.b}` : 'none';
  syncPolyControls();
}

function syncPolyControls(): void {
  const value = ratioSelect.value;
  const isNone = value === 'none';
  const active = studio.meter.polyrhythm;
  ratioBuild.disabled = isNone;
  customRatio.classList.toggle('is-muted', isNone);
  polyBadge.textContent = active ? `${active.a}:${active.b}` : 'Off';
  polyBadge.classList.toggle('is-on', Boolean(active));
  if (isNone) {
    ratioHint.textContent = 'No polyrhythm — straight time signatures only. Pick a ratio and press Build to switch.';
    return;
  }
  const [a, b] = value.split(':').map(Number);
  if (Number.isFinite(a) && Number.isFinite(b)) {
    ratioA.value = String(a);
    ratioB.value = String(b);
  }
  const isActive = Boolean(active && `${active.a}:${active.b}` === value);
  ratioHint.textContent = isActive
    ? `${value} polyrhythm active — ${lcm(a, b)} steps per cycle. Pick “No polyrhythm” to turn it off.`
    : `${value} selected — press Build to load this polyrhythm.`;
}

function describeGrouping(meter: Meter): string {
  if (meter.polyrhythm) {
    return `${meter.stepsPerCycle} steps = ${meter.polyrhythm.a} pulses against ${meter.polyrhythm.b} (coincidences on steps ${meter.polyrhythm.apexSteps.map((step) => step + 1).join(', ')})`;
  }
  const pulseCounts = meter.groups.map((group) => group / meter.subdivision);
  const note = meter.beatUnit === 4 ? 'quarter' : meter.beatUnit === 8 ? 'eighth' : 'sixteenth';
  return `${meter.groups.join(' + ')} sixteenth cells = ${pulseCounts.join(' + ')} ${note}-note pulses`;
}

function renderGrooveInfo(): void {
  const meter = studio.meter;
  const groove = studio.groove;
  const totalSteps = grooveLength(groove);
  const tick = stepTicks(meter);
  const edited = isGrooveEdited(groove);
  grooveInfo.innerHTML = `
    <ul class="groove-meta-list">
      <li><span>Grouping</span> <strong>${escapeHtml(meter.metricLabel)}</strong> · ${escapeHtml(describeGrouping(meter))}</li>
      <li><span>Steps</span> <strong>${totalSteps}</strong> · ${groove.bars} bar${groove.bars === 1 ? '' : 's'} × ${meter.stepsPerCycle} · ${meter.subdivision} cell${meter.subdivision === 1 ? '' : 's'}/pulse · ${tick} ticks/step${edited ? ' · edited' : ''}</li>
    </ul>
  `;
  resetGrooveBtn.disabled = Boolean(getBuiltinGroove(groove.id)) && !edited;
  renderSheetIfVisible();
}

/* ------------------------------------------------------------------ */
/* Grid rendering and editing                                         */
/* ------------------------------------------------------------------ */

let currentPlayheadStep = -1;
let highlightedEls: HTMLElement[] = [];
let stepElements: HTMLElement[][] = [];
let sheetStepElements: SVGElement[][] = [];
let sheetHighlightEls: SVGElement[] = [];
let patternView: 'sequencer' | 'sheet' = 'sequencer';
const DEFAULT_GRID_HELP = 'Each column is one grid step. Dim cells are ghost notes.';
const SHEET_GRID_HELP = 'Sheet view (test): read-only staff notation. Switch back to Sequencer to edit hits.';
/** Never squeeze a step column below this width: long phrases scroll instead of letting numbers collide. */
const MIN_CELL_SIZE = 24;
const MAX_CELL_SIZE = 54;
const FALLBACK_GRID_WIDTH = 1080;
let renderedGridSteps = 0;

function gridLabelWidth(): number {
  const parsed = Number.parseFloat(getComputedStyle(laneGrid).getPropertyValue('--label-w'));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 104;
}

/** Fit columns to the available sequencer width (24–54 px); wider phrases keep 24 px and scroll. */
function cellSizeForGrid(steps: number): number {
  const width = gridScroll.clientWidth > 0 ? gridScroll.clientWidth : FALLBACK_GRID_WIDTH;
  const available = width - gridLabelWidth() - 6;
  const fit = Math.floor(available / Math.max(1, steps));
  return Math.max(MIN_CELL_SIZE, Math.min(MAX_CELL_SIZE, fit));
}

function applyGridSizing(): void {
  if (renderedGridSteps <= 0) return;
  const cellSize = cellSizeForGrid(renderedGridSteps);
  laneGrid.style.setProperty('--cell-size', `${cellSize}px`);
}

function levelFor(velocity: number): 'ghost' | 'soft' | 'normal' | 'accent' {
  if (velocity < 0.5) return 'ghost';
  if (velocity < 0.7) return 'soft';
  if (velocity < 0.9) return 'normal';
  return 'accent';
}

function stepTitle(barLen: number, step: number): string {
  return `Bar ${Math.floor(step / barLen) + 1} · Step ${(step % barLen) + 1}`;
}

function renderGrid(): void {
  const meter = studio.meter;
  const groove = studio.groove;
  const steps = grooveLength(groove);
  const barLen = meter.stepsPerCycle;
  const bars = groove.bars;
  laneGrid.replaceChildren();
  stepElements = Array.from({ length: steps }, () => []);

  const register = (step: number, element: HTMLElement): void => {
    element.dataset.step = String(step);
    stepElements[step]?.push(element);
    laneGrid.appendChild(element);
  };
  const rowLabel = (text: string): void => {
    const label = document.createElement('div');
    label.className = 'lane-label is-row-head';
    label.textContent = text;
    laneGrid.appendChild(label);
  };

  // Bars
  rowLabel('Bars');
  for (let bar = 0; bar < bars; bar += 1) {
    const block = document.createElement('div');
    block.className = 'bar-block';
    block.style.gridColumn = `span ${barLen}`;
    block.textContent = bars > 1 ? `Bar ${bar + 1}` : 'Bar 1';
    laneGrid.appendChild(block);
  }

  // Grouping blocks repeated for every bar
  rowLabel('Grouping');
  for (const layout of barGroupLayout(meter, bars)) {
    layout.groups.forEach((group, index) => {
      const block = document.createElement('div');
      block.className = `group-block${index === 0 ? ' is-group-start' : ''}`;
      block.style.gridColumn = `span ${group}`;
      block.textContent = layout.labels[index];
      const pulses = group / meter.subdivision;
      block.title = `Bar ${layout.bar} · group ${index + 1}: ${group} steps${Number.isInteger(pulses) ? ` (${pulses} pulse${pulses === 1 ? '' : 's'})` : ''}`;
      laneGrid.appendChild(block);
    });
  }

  // Steps
  rowLabel('Steps');
  for (let step = 0; step < steps; step += 1) {
    const local = step % barLen;
    const head = document.createElement('div');
    head.className = 'step-head';
    if (local === 0) head.classList.add('is-bar-start');
    const isPulseStart = local % meter.subdivision === 0;
    if (isPulseStart) head.classList.add('is-pulse-start');
    const number = document.createElement('span');
    number.textContent = String(local + 1);
    head.appendChild(number);
    const pulseNumber = Math.floor(local / meter.subdivision) + 1;
    if (isPulseStart) {
      const small = document.createElement('small');
      small.textContent = `p${pulseNumber}`;
      head.appendChild(small);
    }
    head.title = `${stepTitle(barLen, step)}${isPulseStart ? ` · pulse ${pulseNumber}` : ''}`;
    register(step, head);
  }

  // Instrument lanes
  for (const lane of groove.lanes) {
    const label = document.createElement('div');
    label.className = 'lane-label';
    const laneName = document.createElement('span');
    laneName.textContent = LANE_INFO[lane].label;
    const small = document.createElement('small');
    small.textContent = LANE_INFO[lane].hint;
    label.append(laneName, small);
    laneGrid.appendChild(label);

    for (let step = 0; step < steps; step += 1) {
      const local = step % barLen;
      const hit = groove.hitsByStep[step].find((candidate) => candidate.lane === lane) ?? null;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cell';
      button.dataset.step = String(step);
      button.dataset.lane = lane;
      if (local === 0) button.classList.add('is-bar-start');

      const glyph = document.createElement('span');
      glyph.className = 'cell-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      if (hit) {
        const labelText = VOICE_INFO[hit.voice].label;
        button.classList.add('is-hit');
        button.dataset.level = levelFor(hit.velocity);
        glyph.textContent = VOICE_INFO[hit.voice].glyph;
        button.setAttribute('aria-label', `${stepTitle(barLen, step)}, ${LANE_INFO[lane].label}: ${labelText}, velocity ${hit.velocity.toFixed(2)}. Click to remove.`);
        button.title = `${stepTitle(barLen, step)} · ${labelText} · velocity ${hit.velocity.toFixed(2)} · click to remove`;
      } else {
        const defaultVoice = VOICE_INFO[LANE_INFO[lane].defaultVoice].label;
        button.classList.add('is-empty');
        glyph.textContent = '+';
        button.setAttribute('aria-label', `${stepTitle(barLen, step)}, ${LANE_INFO[lane].label}: empty. Click to add ${defaultVoice}.`);
        button.title = `${stepTitle(barLen, step)} · ${LANE_INFO[lane].label}: empty · click to add ${defaultVoice}`;
      }
      button.appendChild(glyph);
      button.addEventListener('click', (event) => toggleCell(step, lane, event.shiftKey || event.altKey));
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        toggleCell(step, lane, true);
      });
      button.addEventListener('keydown', (event) => {
        if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          toggleCell(step, lane, true);
        }
      });
      register(step, button);
    }
  }

  renderedGridSteps = steps;
  laneGrid.style.setProperty('--steps', String(steps));
  applyGridSizing();

  reapplyPlayheadHighlight();
}

function toggleCell(step: number, lane: LaneId, clearOnly: boolean): void {
  const groove = studio.groove;
  const hits = groove.hitsByStep[step];
  if (!hits) return;
  const index = hits.findIndex((hit) => hit.lane === lane);
  if (index >= 0) {
    hits.splice(index, 1);
  } else if (!clearOnly) {
    if (!groove.lanes.includes(lane)) {
      groove.lanes = [...groove.lanes, lane].sort((left, right) => LANE_ORDER.indexOf(left) - LANE_ORDER.indexOf(right));
    }
    const added: GrooveHit = { lane, voice: LANE_INFO[lane].defaultVoice, velocity: VELOCITY.normal };
    hits.push(added);
    hits.sort((left, right) => LANE_ORDER.indexOf(left.lane) - LANE_ORDER.indexOf(right.lane));
  } else {
    return;
  }
  syncEnginePattern();
  refreshPatternVisuals({ selects: true, syncEditor: false });
  scheduleSave();
  window.requestAnimationFrame(() => {
    laneGrid.querySelector<HTMLButtonElement>(`button.cell[data-step="${step}"][data-lane="${lane}"]`)?.focus({ preventScroll: true });
  });
}

function renderAddLaneOptions(): void {
  const missing = LANE_ORDER.filter((lane) => !studio.groove.lanes.includes(lane));
  if (missing.length === 0) {
    populateSelect(addLaneSelect, [{ value: '', label: 'All six lanes are shown' }]);
    addLaneSelect.disabled = true;
    addLaneBtn.disabled = true;
    addLaneHint.textContent = 'Every instrument lane is already on the grid.';
    return;
  }
  addLaneSelect.disabled = false;
  addLaneBtn.disabled = false;
  addLaneHint.textContent = 'Adds an empty row to the grid; click its cells to place hits.';
  const previous = addLaneSelect.value;
  populateSelect(
    addLaneSelect,
    missing.map((lane) => ({ value: lane, label: `${LANE_INFO[lane].label} — ${VOICE_INFO[LANE_INFO[lane].defaultVoice].label} by default` })),
  );
  if (missing.includes(previous as LaneId)) addLaneSelect.value = previous;
}

function clearPlayheadHighlight(): void {
  for (const element of highlightedEls) element.classList.remove('is-playing');
  for (const element of sheetHighlightEls) element.classList.remove('is-playing');
  highlightedEls = [];
  sheetHighlightEls = [];
  currentPlayheadStep = -1;
}

function resetPlayheadTracking(): void {
  clearPlayheadHighlight();
  lastStepEventTime = 0;
  setProgressScale(0);
}

/** Move the playhead highlight to one step in both the sequencer grid and the sheet view. */
function applyPlayheadHighlight(step: number): void {
  for (const element of highlightedEls) element.classList.remove('is-playing');
  for (const element of sheetHighlightEls) element.classList.remove('is-playing');
  highlightedEls = stepElements[step] ? [...stepElements[step]] : [];
  for (const element of highlightedEls) element.classList.add('is-playing');
  sheetHighlightEls = sheetStepElements[step] ? [...sheetStepElements[step]] : [];
  for (const element of sheetHighlightEls) element.classList.add('is-playing');
}

/** Re-apply the current playhead after either view has been re-rendered. */
function reapplyPlayheadHighlight(): void {
  for (const element of highlightedEls) element.classList.remove('is-playing');
  for (const element of sheetHighlightEls) element.classList.remove('is-playing');
  highlightedEls = [];
  sheetHighlightEls = [];
  if (engine.transportState === 'playing' && currentPlayheadStep >= 0) {
    highlightedEls = stepElements[currentPlayheadStep] ? [...stepElements[currentPlayheadStep]] : [];
    for (const element of highlightedEls) element.classList.add('is-playing');
    sheetHighlightEls = sheetStepElements[currentPlayheadStep] ? [...sheetStepElements[currentPlayheadStep]] : [];
    for (const element of sheetHighlightEls) element.classList.add('is-playing');
  }
}

/** Render the read-only sheet view (test feature) for the current phrase. */
function renderSheet(): void {
  sheetView.innerHTML = renderDrumSheetHtml(studio.meter, studio.groove, studio.bpm);
  const totalSteps = grooveLength(studio.groove);
  sheetStepElements = Array.from({ length: totalSteps }, () => []);
  sheetView.querySelectorAll<SVGElement>('[data-sheet-step]').forEach((element) => {
    const step = Number(element.dataset.sheetStep);
    if (Number.isInteger(step) && step >= 0 && step < totalSteps) sheetStepElements[step].push(element);
  });
  reapplyPlayheadHighlight();
}

function renderSheetIfVisible(): void {
  if (patternView === 'sheet') renderSheet();
}

function setPatternView(view: 'sequencer' | 'sheet'): void {
  if (patternView === view) return;
  patternView = view;
  const sheet = view === 'sheet';
  gridScroll.hidden = sheet;
  sheetView.hidden = !sheet;
  viewSequencerBtn.classList.toggle('is-active', !sheet);
  viewSequencerBtn.setAttribute('aria-pressed', String(!sheet));
  viewSheetBtn.classList.toggle('is-active', sheet);
  viewSheetBtn.setAttribute('aria-pressed', String(sheet));
  gridHelp.textContent = sheet ? SHEET_GRID_HELP : DEFAULT_GRID_HELP;
  if (sheet) renderSheet();
  else applyGridSizing();
  reapplyPlayheadHighlight();
}

/* ------------------------------------------------------------------ */
/* Pattern refresh helpers                                            */
/* ------------------------------------------------------------------ */

function refreshPatternVisuals(options: { selects: boolean; syncEditor: boolean }): void {
  if (options.selects) syncPatternSelectors();
  renderGrooveInfo();
  renderGrid();
  renderAddLaneOptions();
  if (options.syncEditor) syncMeterEditorFromMeter();
}

function syncAllFromState(): void {
  refreshPatternVisuals({ selects: true, syncEditor: true });
  syncDroneControls();
  syncTransportControls();
  renderIdleTransportReadout();
}

/** Used after meter / groove / polyrhythm changes that can alter the grid shape or length. */
function applyStructuralStudioChange(options: { syncEditor: boolean }): void {
  syncEnginePattern();
  resetPlayheadTracking();
  refreshPatternVisuals({ selects: true, syncEditor: options.syncEditor });
  syncTransportControls();
  if (engine.transportState !== 'playing') renderIdleTransportReadout();
  scheduleSave();
}

/* ------------------------------------------------------------------ */
/* Presets, grooves, polyrhythm                                       */
/* ------------------------------------------------------------------ */

/** Load a meter + groove pair. Tempo is global and is never touched here. */
function loadMeterAndGroove(meter: Meter, groove: Groove): void {
  studio.meter = meter;
  studio.groove = groove;
  applyStructuralStudioChange({ syncEditor: true });
  rememberStraightSelection();
}

/** The "No polyrhythm" setting: leave a polyrhythm etude and restore the last straight groove. */
function turnOffPolyrhythm(): void {
  if (!studio.meter.polyrhythm) {
    syncPolyControls();
    return;
  }
  const fallbackMeter = getBuiltinMeter('meter-44') ?? BUILTIN_METERS[0];
  const fallbackGroove = getBuiltinGroove('fusion-44-pocket') ?? BUILTIN_GROOVES[0];
  const meter = cloneMeter(lastStraightSelection?.meter ?? fallbackMeter);
  const groove = cloneGroove(lastStraightSelection?.groove ?? fallbackGroove);
  loadMeterAndGroove(meter, groove);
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
      loadMeterAndGroove(cloneMeter(meter), cloneGroove(groove));
      showToast('Built 3:4 polyrhythm — 12 steps per bar, two-bar phrase.', 'success');
      return;
    }
  }
  try {
    const meter = makePolyrhythmMeter(a, b);
    const groove = makePolyrhythmGroove(meter);
    loadMeterAndGroove(meter, groove);
    showToast(`Built ${a}:${b} polyrhythm — ${lcm(a, b)} steps per cycle.`, 'success');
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
  syncEnginePattern();
  refreshPatternVisuals({ selects: true, syncEditor: false });
  renderIdleTransportReadout();
  rememberStraightSelection();
  scheduleSave();
  showToast('Groove reset to its authored pattern.', 'success');
}

/* ------------------------------------------------------------------ */
/* Meter & group editor                                               */
/* ------------------------------------------------------------------ */

function cellNoteName(ticks: number): string {
  switch (ticks) {
    case 24: return 'Quarter notes';
    case 12: return '8th notes';
    case 8: return '8th-note triplets';
    case 6: return '16th notes';
    case 4: return '16th-note triplets';
    case 3: return '32nd notes';
    case 2: return '32nd-note triplets';
    case 1: return '64th notes';
    default: return `${ticks}-tick grid`;
  }
}

function setSubdivisionOptions(beatUnit: BeatUnit, desired: number | null): void {
  const options = SUBDIVISION_OPTIONS[beatUnit] ?? SUBDIVISION_OPTIONS[4];
  const fallback = beatUnit === 4 ? 4 : beatUnit === 8 ? 2 : 1;
  const selected = desired !== null && options.includes(desired) ? desired : options.includes(fallback) ? fallback : options[0];
  populateSelect(
    editorSubdivision,
    options.map((value) => {
      const ticks = (PPQN * 4) / (beatUnit * value);
      return { value: String(value), label: `${cellNoteName(ticks)} · ${value} per pulse` };
    }),
  );
  editorSubdivision.value = String(selected);
}

/** Groups are typed in pulses (for example 3+2) — much easier than raw grid cells. */
function parsePulseGroupsInput(text: string): number[] | null {
  const parts = text.split('+').map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => !/^\d+$/.test(part))) return null;
  const pulses = parts.map(Number);
  if (pulses.some((value) => !Number.isInteger(value) || value < 1)) return null;
  return pulses;
}

function editorBeatUnitValue(): BeatUnit {
  const value = Number(editorBeatUnit.value);
  return ([4, 8, 16] as number[]).includes(value) ? (value as BeatUnit) : 4;
}

function editorMeterDraft(): { beatUnit: BeatUnit; division: number; pulses: number[]; name: string; groupsText: string } | null {
  const beatUnit = editorBeatUnitValue();
  const divisionValue = Number(editorSubdivision.value);
  const division = Number.isFinite(divisionValue) && divisionValue > 0 ? divisionValue : 1;
  const pulses = parsePulseGroupsInput(editorGroups.value);
  if (!pulses) return null;
  const totalPulses = pulses.reduce((sum, value) => sum + value, 0);
  const name = `${totalPulses}/${beatUnit} — ${pulses.join('+')}`;
  return { beatUnit, division, pulses, name, groupsText: pulses.map((value) => value * division).join('+') };
}

function updateEditorPreview(): void {
  const draft = editorMeterDraft();
  if (!draft) {
    editorPreview.classList.remove('is-ok');
    editorPreview.classList.add('is-error');
    editorPreview.textContent = 'Not ready: enter pulse counts separated by +, for example 3+2.';
    editorApply.disabled = true;
    return;
  }
  const result = parseMeterDraft({
    name: draft.name,
    beatUnit: draft.beatUnit,
    subdivision: draft.division,
    groupsText: draft.groupsText,
  });
  if (result.errors.length > 0 || !result.meter) {
    editorPreview.classList.remove('is-ok');
    editorPreview.classList.add('is-error');
    editorPreview.textContent = `Not ready: ${result.errors.join(' ')}`;
    editorApply.disabled = true;
    return;
  }
  const meter = result.meter;
  editorPreview.classList.remove('is-error');
  editorPreview.classList.add('is-ok');
  editorPreview.textContent = `Ready · ${draft.name} · ${meter.stepsPerCycle} steps per bar · ${meter.subdivision} cell${meter.subdivision === 1 ? '' : 's'} per pulse.`;
  editorApply.disabled = false;
}

function syncMeterEditorFromMeter(): void {
  const draft = meterToDraft(studio.meter);
  editorBeatUnit.value = String(draft.beatUnit);
  setSubdivisionOptions(draft.beatUnit, draft.subdivision);
  const pulses = draft.groupsText
    .split(/[+,]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => Number(part) / draft.subdivision);
  editorGroups.value = pulses.map((value) => formatNumber(value)).join('+');
  updateEditorPreview();
}

/* ------------------------------------------------------------------ */
/* Drone & transport controls                                         */
/* ------------------------------------------------------------------ */

function renderDroneReadout(): void {
  const root = studio.drone.rootHz;
  const fifth = root * 1.5;
  const totalSteps = grooveLength(studio.groove);
  const cycle = cycleDurationSeconds(studio.meter, studio.bpm, totalSteps);
  const lfo = 2 / Math.max(0.25, cycle);
  droneReadout.textContent = `Drone ${studio.drone.enabled ? 'on' : 'off'} · Root ${studio.drone.rootName} (${root.toFixed(1)} Hz) · Fifth ${fifth.toFixed(1)} Hz · LFO ${lfo.toFixed(2)} Hz (2 swells per ${cycle.toFixed(2)} s phrase)`;
}

function syncDroneControls(): void {
  const drone = studio.drone;
  const options: Array<{ value: string; label: string }> = ROOT_NOTES.map((note) => ({
    value: note.name,
    label: `${note.name.replace('#', '♯')} · ${formatHz(note.hz)}`,
  }));
  const known = ROOT_NOTES.find((note) => note.name === drone.rootName);
  if (!known) options.unshift({ value: '__custom__', label: `${drone.rootName} · ${formatHz(drone.rootHz)} (custom)` });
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
  droneBadge.textContent = drone.enabled ? 'On' : 'Off';
  droneBadge.classList.toggle('is-on', drone.enabled);
  document.body.classList.toggle('is-drone-off', !drone.enabled);
  renderDroneReadout();
}

function swingFeelLabel(swing: number): string {
  if (swing <= 50) return 'No swing';
  if (swing >= 70) return 'Heavy swing';
  if (swing >= 62) return 'Triplet swing';
  return 'Light swing';
}

function syncSwingControls(): void {
  swingSlider.value = String(studio.swing);
  // 50% is straight time: show it as Off so it is obvious no swing is applied by default.
  swingOutput.textContent = studio.swing <= 50 ? 'Off' : `${studio.swing}%`;
  swingHint.textContent = swingFeelLabel(studio.swing);
}

function syncTransportControls(): void {
  bpmNumber.value = String(studio.bpm);
  bpmSlider.value = String(studio.bpm);
  syncSwingControls();
  masterVolume.value = String(studio.masterVolume);
  masterOutput.textContent = `${Math.round(studio.masterVolume * 100)}%`;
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
  const totalSteps = grooveLength(studio.groove);
  if (engine.transportState === 'paused') {
    const nextStep = currentPlayheadStep >= 0 ? (currentPlayheadStep + 1) % totalSteps : 0;
    const barLen = studio.meter.stepsPerCycle;
    transportReadout.textContent = `Paused · Bar ${Math.floor(nextStep / barLen) + 1} · Step ${(nextStep % barLen) + 1}`;
    transportSubreadout.textContent = `${studio.groove.name} · ${studio.bpm} BPM · press Resume to continue.`;
  } else {
    transportReadout.textContent = 'Ready when you are';
    transportSubreadout.textContent =
      audioStatus === 'ready' ? `${studio.groove.name} · ${studio.bpm} BPM · press Play.` : 'Press Play to start the groove.';
  }
  setProgressScale(0);
  lastStepEventTime = 0;
}

function updatePlayingReadout(step: number, cycle: number): void {
  const meter = studio.meter;
  const barLen = meter.stepsPerCycle;
  const bar = Math.floor(step / barLen) + 1;
  const local = step % barLen;
  const pulseNumber = Math.floor(local / meter.subdivision) + 1;
  const pulseTotal = barLen / meter.subdivision;
  transportReadout.textContent = `Cycle ${cycle + 1} · Bar ${bar} · Step ${local + 1} / ${barLen}`;
  transportSubreadout.textContent = `Pulse ${pulseNumber}${Number.isInteger(pulseTotal) && pulseTotal > 1 ? ` of ${pulseTotal}` : ''} · ${meter.metricLabel} · ${studio.groove.name} · ${studio.bpm} BPM`;
}

/* ------------------------------------------------------------------ */
/* Downloads & import                                                 */
/* ------------------------------------------------------------------ */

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
    const bytes = buildMidiFile(studio.meter, studio.groove, { bpm: studio.bpm, swing: studio.swing });
    const filename = `polyrhythm-${slugify(`${studio.meter.metricLabel}-${studio.groove.name}`)}-${studio.bpm}bpm.mid`;
    downloadBlob(new Blob([bytes as BlobPart], { type: 'audio/midi' }), filename);
    showToast(`MIDI exported: ${studio.groove.bars}-bar phrase, ${grooveLength(studio.groove) * stepTicks(studio.meter)} ticks at ${PPQN} PPQN.`, 'success');
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Could not export MIDI.', 'error');
  }
}

function applyImportedProject(imported: ImportedProject): void {
  studio = imported.studio;
  saveStateNow();
  rememberStraightSelection();
  syncEngineDrone();
  syncEnginePattern();
  resetPlayheadTracking();
  syncAllFromState();
  syncPlayButton();
  if (engine.transportState === 'paused') setProgressScale(0);
  showToast(`Imported “${studio.groove.name}” on ${studio.meter.name} at ${studio.bpm} BPM.`, 'success');
}

async function handleImportFile(file: File): Promise<void> {
  if (file.size > 4 * 1024 * 1024) {
    showToast('That JSON file is larger than 4 MB; refusing to import it.', 'error');
    return;
  }
  try {
    const imported = parseProjectFile(await file.text());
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
    const totalSteps = grooveLength(studio.groove);
    const barLen = studio.meter.stepsPerCycle;
    const nextStep = pausedAt >= 0 ? (pausedAt + 1) % totalSteps : 0;
    transportReadout.textContent = `Paused · Bar ${Math.floor(nextStep / barLen) + 1} · Step ${(nextStep % barLen) + 1}`;
    transportSubreadout.textContent = `${studio.groove.name} · ${studio.bpm} BPM · press Resume to continue.`;
    setProgressScale(0);
    return;
  }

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
    setProgressScale(0);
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
  // Stop is a full stop: silence the optional drone too and reflect it in the drone controls.
  if (studio.drone.enabled) {
    studio.drone.enabled = false;
    droneEnabled.checked = false;
    renderDroneLabels();
    syncEngineDrone();
    scheduleSave();
  }
  clearPlayheadHighlight();
  lastStepEventTime = 0;
  syncPlayButton();
  renderIdleTransportReadout();
}

/** Change the one global tempo. Nothing else in the app ever calls this. */
function setBpm(next: number): void {
  if (!Number.isFinite(next)) {
    bpmNumber.value = String(studio.bpm);
    bpmSlider.value = String(studio.bpm);
    return;
  }
  const bpm = clampBpm(next);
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
  renderDroneReadout();
  if (engine.transportState !== 'playing') renderIdleTransportReadout();
  scheduleSave();
}

/** Change the one global swing setting. Nothing else in the app ever calls this. */
function setSwing(next: number): void {
  const swing = clampSwing(next);
  if (swing === studio.swing) {
    swingSlider.value = String(studio.swing);
    return;
  }
  studio.swing = swing;
  syncSwingControls();
  syncEnginePattern();
  scheduleSave();
}

/* ------------------------------------------------------------------ */
/* Animation loop                                                     */
/* ------------------------------------------------------------------ */

/**
 * Push audio-clock state into the position readout, playhead and progress bar.
 * Runs on every animation frame AND on each scheduler wake-up (25 ms), so the
 * counter keeps advancing when requestAnimationFrame is paused or throttled
 * (for example while the window is occluded) even though audio keeps playing.
 */
function updateTransportVisuals(): void {
  if (engine.transportState !== 'playing') return;
  const due = engine.pollDueSteps();
  if (due.length > 0) {
    const event = due[due.length - 1];
    currentPlayheadStep = event.step;
    lastStepEventTime = event.time;
    applyPlayheadHighlight(event.step);
    updatePlayingReadout(event.step, event.cycle);
  }
  if (currentPlayheadStep >= 0) {
    const totalSteps = grooveLength(studio.groove);
    const stepGap = swingGapSeconds(studio.meter, studio.bpm, studio.swing, currentPlayheadStep);
    const elapsed = Math.max(0, engine.currentGridTime - lastStepEventTime);
    const fraction = stepGap > 0.001 ? Math.min(1, elapsed / stepGap) : 0;
    const progress = clamp((currentPlayheadStep + fraction) / totalSteps, 0, 1);
    setProgressScale(progress);
  }
}

/** Exception-safe wrapper shared by the scheduler tick and the animation loop. */
function tickTransportVisuals(): void {
  try {
    updateTransportVisuals();
  } catch (error) {
    console.error('[polyrhythm] transport visual update failed', error);
  }
}

function animationFrame(): void {
  tickTransportVisuals();
  // Request the next frame even if an update failed, so the loop can never die silently.
  window.requestAnimationFrame(animationFrame);
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                       */
/* ------------------------------------------------------------------ */

function wireEvents(): void {
  // First-gesture unlock: pointerdown and keydown both count as user activation.
  window.addEventListener('pointerdown', () => { void requestUnlock().catch((error: unknown) => notifyAudioError(error)); }, { capture: true, once: true, passive: true });
  window.addEventListener('keydown', (event) => {
    if (event.repeat || ['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'Escape'].includes(event.key)) return;
    void requestUnlock().catch((error: unknown) => notifyAudioError(error));
  }, { capture: true, once: true });

  themeToggle.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light', true);
  });

  // Keep sequencer columns fitted to the available width (numbers never squeeze into each other).
  if (typeof ResizeObserver !== 'undefined') {
    const gridObserver = new ResizeObserver(() => applyGridSizing());
    gridObserver.observe(gridScroll);
  } else {
    window.addEventListener('resize', applyGridSizing);
  }

  playBtn.addEventListener('click', () => { void handlePlayPause(); });
  stopBtn.addEventListener('click', handleStop);

  bpmNumber.addEventListener('change', () => setBpm(Number(bpmNumber.value)));
  bpmNumber.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      bpmNumber.blur();
    }
  });
  bpmDown.addEventListener('click', () => setBpm(studio.bpm - 1));
  bpmUp.addEventListener('click', () => setBpm(studio.bpm + 1));
  bpmSlider.addEventListener('input', () => setBpm(Number(bpmSlider.value)));
  swingSlider.addEventListener('input', () => setSwing(Number(swingSlider.value)));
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
    const groove = getBuiltinGroove(id);
    if (!groove) return;
    const meter = getBuiltinMeter(groove.meterId);
    if (!meter) return;
    loadMeterAndGroove(cloneMeter(meter), cloneGroove(groove));
    resetPlayheadTracking();
    if (engine.transportState !== 'playing') renderIdleTransportReadout();
  });

  resetGrooveBtn.addEventListener('click', resetCurrentGroove);

  // Pattern view (test feature): switch between the sequencer grid and the read-only sheet.
  viewSequencerBtn.addEventListener('click', () => setPatternView('sequencer'));
  viewSheetBtn.addEventListener('click', () => setPatternView('sheet'));

  addLaneBtn.addEventListener('click', () => {
    const lane = addLaneSelect.value as LaneId;
    if (!lane || studio.groove.lanes.includes(lane)) return;
    studio.groove.lanes = [...studio.groove.lanes, lane].sort((left, right) => LANE_ORDER.indexOf(left) - LANE_ORDER.indexOf(right));
    syncEnginePattern();
    refreshPatternVisuals({ selects: true, syncEditor: false });
    scheduleSave();
    showToast(`Added ${LANE_INFO[lane].label} lane. Click its cells to place hits.`, 'success');
  });

  // Polyrhythm panel
  ratioSelect.addEventListener('change', () => {
    if (ratioSelect.value === 'none') {
      turnOffPolyrhythm();
      return;
    }
    syncPolyControls();
  });
  ratioBuild.addEventListener('click', () => {
    const value = ratioSelect.value;
    if (!value || value === 'none') {
      showToast('No polyrhythm selected. Pick a ratio (or use Build A:B) to add one.', 'info');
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

  // Edit pattern panel: meter editor
  editPattern.addEventListener('toggle', () => {
    if (editPattern.open) syncMeterEditorFromMeter();
  });
  editorGroups.addEventListener('input', updateEditorPreview);
  editorSubdivision.addEventListener('change', updateEditorPreview);
  editorBeatUnit.addEventListener('change', () => {
    // Changing the pulse note keeps the same pulse groups and picks the standard 16th-note grid for the new pulse.
    setSubdivisionOptions(editorBeatUnitValue(), null);
    updateEditorPreview();
  });
  meterForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const draft = editorMeterDraft();
    const result = draft
      ? parseMeterDraft({ name: draft.name, beatUnit: draft.beatUnit, subdivision: draft.division, groupsText: draft.groupsText })
      : { errors: ['Enter pulse counts separated by +, for example 3+2.'] };
    if (result.errors.length > 0 || !result.meter || !draft) {
      updateEditorPreview();
      showToast(result.errors[0] ?? 'Check the meter fields.', 'error');
      return;
    }
    const confirmed = window.confirm(`Apply ${draft.name}? The current pattern will be replaced by a one-bar starter pattern. Tempo and swing stay as they are.`);
    if (!confirmed) return;
    const newMeter = result.meter;
    const newGroove = createBasicGroove(newMeter);
    studio.meter = newMeter;
    studio.groove = newGroove;
    editPattern.open = false;
    applyStructuralStudioChange({ syncEditor: true });
    rememberStraightSelection();
    showToast(`Meter ${draft.name} applied — starter pattern ready.`, 'success');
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
  const bindDroneSlider = (input: HTMLInputElement, key: 'level' | 'brightness' | 'lfoDepth' | 'duckDepth', max: number): void => {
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
    // Resync the position readout immediately when the page becomes visible again.
    if (document.visibilityState === 'visible') tickTransportVisuals();
  });
  window.addEventListener('focus', tickTransportVisuals);
  window.addEventListener('pageshow', tickTransportVisuals);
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

  applyTheme(readStoredTheme(), false);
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
      getBpm: () => studio.bpm,
      limits: { minBpm: MIN_BPM, maxBpm: MAX_BPM, defaultBpm: DEFAULT_BPM, maxBars: MAX_PHRASE_BARS },
    },
    configurable: true,
  });

  window.requestAnimationFrame(animationFrame);
}

boot();

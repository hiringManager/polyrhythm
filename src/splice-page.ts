/*
 * Splice Lab — a completely separate test page (splice.html).
 * Cuts solid studio drum patterns into slices and re-splices them, using the
 * same sampled kit and JamEngine as the main studio. It shares no studio state
 * or patterns with the main app.
 */

import './styles.css';
import './splice.css';
import { JamEngine } from './audio/engine';
import {
  BUILTIN_GROOVES,
  BUILTIN_METERS,
  LANE_INFO,
  VOICE_INFO,
  clampBpm,
  cloneGroove,
  getBuiltinGroove,
  getBuiltinMeter,
  grooveLength,
} from './audio/presets';
import {
  buildSplicedGroove,
  commitSpliceHistory,
  createSpliceHistory,
  defaultSliceSize,
  generateSplicePlan,
  identitySplicePlan,
  parseSpliceLabSession,
  redoSpliceHistory,
  reversePlan,
  rotatePlan,
  serializeSpliceLabSession,
  shufflePlan,
  sliceGrooveHits,
  sliceSizeLabel,
  sliceSizeOptions,
  SPLICE_LAB_STORAGE_KEY,
  stutterPlanStep,
  swapPlanSteps,
  togglePlanMute,
  undoSpliceHistory,
  type SliceBlock,
  type SpliceHistory,
  type SpliceLabSnapshot,
  type SpliceStep,
} from './splice-core';
import { createScreenWakeLock } from './wake-lock';
import type { DroneSettings, EnginePattern, EngineStatus, Groove, Meter, TransportStateName } from './types';

const THEME_KEY = 'polyrhythm.theme';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

const themeToggle = byId<HTMLButtonElement>('theme-toggle');
const audioStatusEl = byId<HTMLSpanElement>('audio-status');
const audioStatusTextEl = byId<HTMLSpanElement>('audio-status-text');
const playBtn = byId<HTMLButtonElement>('play-btn');
const playBtnLabel = byId<HTMLSpanElement>('play-btn-label');
const stopBtn = byId<HTMLButtonElement>('stop-btn');
const bpmNumber = byId<HTMLInputElement>('bpm-number');
const bpmDown = byId<HTMLButtonElement>('bpm-down');
const bpmUp = byId<HTMLButtonElement>('bpm-up');
const monitorSpliceBtn = byId<HTMLButtonElement>('monitor-splice-btn');
const monitorSourceBtn = byId<HTMLButtonElement>('monitor-source-btn');
const monitorHint = byId<HTMLSpanElement>('monitor-hint');
const transportReadout = byId<HTMLElement>('transport-readout');
const transportSubreadout = byId<HTMLSpanElement>('transport-subreadout');

const sourceSelect = byId<HTMLSelectElement>('splice-source');
const sliceSizeSelect = byId<HTMLSelectElement>('slice-size');
const seedInput = byId<HTMLInputElement>('splice-seed');
const intensityInput = byId<HTMLInputElement>('splice-intensity');
const intensityOutput = byId<HTMLOutputElement>('splice-intensity-output');
const generateBtn = byId<HTMLButtonElement>('generate-btn');
const rollSeedBtn = byId<HTMLButtonElement>('roll-seed-btn');
const sourceSummary = byId<HTMLParagraphElement>('source-summary');

const undoBtn = byId<HTMLButtonElement>('undo-btn');
const redoBtn = byId<HTMLButtonElement>('redo-btn');
const rotateLeftBtn = byId<HTMLButtonElement>('rotate-left-btn');
const rotateRightBtn = byId<HTMLButtonElement>('rotate-right-btn');
const reverseBtn = byId<HTMLButtonElement>('reverse-btn');
const shuffleBtn = byId<HTMLButtonElement>('shuffle-btn');
const cutToggleBtn = byId<HTMLButtonElement>('cut-toggle-btn');
const stutterBtn = byId<HTMLButtonElement>('stutter-btn');
const resetPlanBtn = byId<HTMLButtonElement>('reset-plan-btn');
const slicePlanEl = byId<HTMLDivElement>('slice-plan');
const planStatusEl = byId<HTMLParagraphElement>('plan-status');

const previewEl = byId<HTMLDivElement>('splice-preview');
const resultSummary = byId<HTMLParagraphElement>('result-summary');
const toastEl = byId<HTMLDivElement>('toast');

const DRONE_OFF: DroneSettings = {
  enabled: false,
  rootName: 'C3',
  rootHz: 130.81,
  level: 0.45,
  brightness: 0.55,
  lfoDepth: 0.4,
  duckDepth: 0.22,
};

/* ------------------------------------------------------------------ */
/* State                                                              */
/* ------------------------------------------------------------------ */

let sourceGroove: Groove = cloneGroove(BUILTIN_GROOVES[0]);
let meter: Meter = BUILTIN_METERS[0];
let sliceSize = 4;
let sourceSlices: SliceBlock[] = [];
let plan: SpliceStep[] = [];
let selectedIndex = -1;
let splicedGroove: Groove = sourceGroove;
let monitorOriginal = false;
let bpm = 100;
let seedValue = 4821;
let intensityValue = 45;
let audioStatus: EngineStatus = 'locked';
let audioStatusDetail = '';
let engine: JamEngine | null = null;
let toastTimer: number | null = null;
let playBusy = false;
let previewStepEls: HTMLElement[][] = [];
let activePreviewStep = -1;
let activePadSlot = -1;
let history: SpliceHistory = createSpliceHistory(seedValue, intensityValue, plan);
const screenWakeLock = createScreenWakeLock();
let saveTimer: number | null = null;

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

function populateSelect(select: HTMLSelectElement, options: Array<{ value: string; label: string }>): void {
  const fragment = document.createDocumentFragment();
  for (const option of options) {
    const node = document.createElement('option');
    node.value = option.value;
    node.textContent = option.label;
    fragment.appendChild(node);
  }
  select.replaceChildren(fragment);
}

function showToast(message: string, kind: 'info' | 'error' = 'info'): void {
  toastEl.textContent = message;
  toastEl.classList.remove('is-error', 'is-success', 'is-visible');
  if (kind === 'error') toastEl.classList.add('is-error');
  void toastEl.offsetWidth;
  toastEl.classList.add('is-visible');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible');
    toastTimer = null;
  }, kind === 'error' ? 5200 : 2600);
}

function normalizeSeed(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const rounded = Math.round(value);
  if (rounded < 1) return 1;
  if (rounded > 999999) return 999999;
  return rounded;
}

function levelFor(velocity: number): 'ghost' | 'soft' | 'normal' | 'accent' {
  if (velocity < 0.5) return 'ghost';
  if (velocity < 0.7) return 'soft';
  if (velocity < 0.9) return 'normal';
  return 'accent';
}

/* ------------------------------------------------------------------ */
/* Separate Splice Lab session persistence                            */
/* ------------------------------------------------------------------ */

function persistLabSession(): void {
  try {
    window.localStorage.setItem(
      SPLICE_LAB_STORAGE_KEY,
      serializeSpliceLabSession({
        version: 1,
        sourceId: sourceGroove.id,
        sliceSize,
        plan,
        seed: seedValue,
        intensity: intensityValue,
        bpm,
        monitorOriginal,
      }),
    );
  } catch {
    // Private mode or full storage: the lab still works in memory.
  }
}

function scheduleLabSave(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    persistLabSession();
  }, 180);
}

function flushLabSave(): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  persistLabSession();
}

function readStoredLabSession() {
  try {
    return parseSpliceLabSession(window.localStorage.getItem(SPLICE_LAB_STORAGE_KEY));
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Theme (shared with the studio)                                     */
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
      // localStorage can be unavailable in private contexts
    }
  }
}

/* ------------------------------------------------------------------ */
/* Audio status and transport                                         */
/* ------------------------------------------------------------------ */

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
  const fallback: Record<EngineStatus, string> = {
    locked: 'Audio locked — press Play',
    loading: 'Loading drums…',
    ready: 'Audio ready',
    suspended: 'Audio suspended — press Play',
    error: 'Audio unavailable',
  };
  audioStatusTextEl.textContent = (audioStatus === 'loading' || audioStatus === 'error') && audioStatusDetail ? audioStatusDetail : fallback[audioStatus];
}

function onEngineStatus(status: EngineStatus, detail?: string): void {
  audioStatus = status;
  audioStatusDetail = detail ?? '';
  renderAudioStatus();
  if (engine && engine.transportState !== 'playing') renderIdleReadout();
}

function makeEnginePattern(): EnginePattern {
  return {
    meter,
    groove: monitorOriginal ? sourceGroove : splicedGroove,
    bpm,
    swing: 50,
    masterVolume: 0.82,
  };
}

function syncEngine(): void {
  if (engine) engine.setPattern(makeEnginePattern());
}

function renderIdleReadout(): void {
  const state: TransportStateName = engine ? engine.transportState : 'stopped';
  if (state === 'paused') {
    transportReadout.textContent = 'Paused';
    transportSubreadout.textContent = `${monitorOriginal ? 'Original' : 'Spliced'} · ${bpm} BPM · press Play to resume`;
    return;
  }
  transportReadout.textContent = 'Ready';
  transportSubreadout.textContent = `${sourceGroove.name} · ${bpm} BPM · press Play.`;
}

function updatePlayingReadout(step: number, cycle: number): void {
  const barLen = meter.stepsPerCycle;
  const bar = Math.floor(step / barLen) + 1;
  const local = step % barLen;
  transportReadout.textContent = `Cycle ${cycle + 1} · Bar ${bar} · Step ${local + 1} / ${barLen}`;
  transportSubreadout.textContent = `${monitorOriginal ? 'Original' : 'Spliced'} · ${meter.metricLabel} · ${bpm} BPM`;
}

function syncTransportButtons(): void {
  const state: TransportStateName = engine ? engine.transportState : 'stopped';
  const playing = state === 'playing';
  playBtn.classList.toggle('is-playing', playing);
  playBtn.setAttribute('aria-pressed', String(playing));
  playBtnLabel.textContent = playing ? 'Pause' : state === 'paused' ? 'Resume' : 'Play';
  bpmNumber.value = String(bpm);
}

function setPreviewHighlight(step: number): void {
  if (activePreviewStep >= 0) {
    for (const element of previewStepEls[activePreviewStep] ?? []) element.classList.remove('is-playing');
  }
  activePreviewStep = step;
  if (step >= 0) {
    for (const element of previewStepEls[step] ?? []) element.classList.add('is-playing');
  }
}

function reapplyPreviewHighlight(): void {
  if (activePreviewStep < 0 || activePreviewStep >= previewStepEls.length) {
    activePreviewStep = -1;
    return;
  }
  for (const element of previewStepEls[activePreviewStep] ?? []) element.classList.add('is-playing');
}

/** Scroll only the preview box so the playing step stays clear of the sticky lane labels. */
function keepPreviewStepVisible(step: number): void {
  const head = previewStepEls[step]?.[0];
  if (!head || previewEl.clientWidth <= 0) return;
  const view = previewEl.getBoundingClientRect();
  const rect = head.getBoundingClientRect();
  const stickyLabelWidth = Math.min(104, Math.max(0, view.width - 44));
  const leftLimit = view.left + stickyLabelWidth + 12;
  const rightLimit = view.right - 12;
  let delta = 0;
  if (rect.left < leftLimit) delta = rect.left - leftLimit;
  else if (rect.right > rightLimit) delta = rect.right - rightLimit;
  if (delta !== 0) previewEl.scrollLeft += delta;
}

/** Highlight the slice-plan slot whose audio is playing (Spliced monitor only). */
function setActivePadSlot(slot: number): void {
  if (activePadSlot >= 0) {
    for (const pad of slicePlanEl.querySelectorAll<HTMLElement>('.slice-pad.is-playing')) pad.classList.remove('is-playing');
  }
  activePadSlot = slot;
  if (slot >= 0) {
    slicePlanEl.querySelector<HTMLElement>(`.slice-pad[data-index="${slot}"]`)?.classList.add('is-playing');
  }
}

async function togglePlayPause(): Promise<void> {
  if (!engine || playBusy) return;
  if (engine.transportState === 'playing' && engine.status === 'ready') {
    engine.pause();
    setPreviewHighlight(-1);
    setActivePadSlot(-1);
    void screenWakeLock?.setActive(false);
    syncTransportButtons();
    renderIdleReadout();
    return;
  }
  playBusy = true;
  playBtn.classList.add('is-busy');
  playBtn.setAttribute('aria-busy', 'true');
  try {
    await engine.unlock();
    engine.start();
    if (engine.transportState === 'playing') void screenWakeLock?.setActive(true);
    setPreviewHighlight(-1);
    setActivePadSlot(-1);
    previewEl.scrollLeft = 0;
    syncTransportButtons();
    transportReadout.textContent = 'Starting…';
    transportSubreadout.textContent = `${sourceGroove.name} · ${bpm} BPM`;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    showToast(`Audio could not start: ${message}`, 'error');
  } finally {
    playBusy = false;
    playBtn.classList.remove('is-busy');
    playBtn.removeAttribute('aria-busy');
  }
}

function stopPlayback(): void {
  if (engine) engine.stop();
  setPreviewHighlight(-1);
  setActivePadSlot(-1);
  previewEl.scrollLeft = 0;
  void screenWakeLock?.setActive(false);
  syncTransportButtons();
  renderIdleReadout();
}

function setBpm(next: number): void {
  if (!Number.isFinite(next)) {
    bpmNumber.value = String(bpm);
    return;
  }
  const clamped = clampBpm(next);
  if (clamped === bpm) {
    bpmNumber.value = String(bpm);
    return;
  }
  bpm = clamped;
  bpmNumber.value = String(bpm);
  syncEngine();
  scheduleLabSave();
  if (!engine || engine.transportState !== 'playing') renderIdleReadout();
}

/* ------------------------------------------------------------------ */
/* Source, slicing and splicing                                       */
/* ------------------------------------------------------------------ */

function grooveOptionLabel(groove: Groove, grooveMeter: Meter): string {
  const shortName = groove.name.startsWith(grooveMeter.metricLabel)
    ? groove.name.slice(grooveMeter.metricLabel.length).trim()
    : groove.name;
  return `${grooveMeter.metricLabel} · ${shortName || groove.name}`;
}

function populateSourceOptions(): void {
  populateSelect(
    sourceSelect,
    BUILTIN_GROOVES.map((groove) => {
      const grooveMeter = getBuiltinMeter(groove.meterId);
      return { value: groove.id, label: grooveMeter ? grooveOptionLabel(groove, grooveMeter) : groove.name };
    }),
  );
}

function populateSliceSizeOptions(): void {
  const total = grooveLength(sourceGroove);
  const previous = sliceSize;
  const options = sliceSizeOptions(meter, sourceGroove);
  if (!options.includes(sliceSize)) sliceSize = defaultSliceSize(meter, sourceGroove);
  populateSelect(
    sliceSizeSelect,
    options.map((size) => ({ value: String(size), label: `${sliceSizeLabel(size, meter, sourceGroove)} · ${total / size} slice${total / size === 1 ? '' : 's'}` })),
  );
  sliceSizeSelect.value = String(options.includes(previous) && options.includes(sliceSize) ? sliceSize : defaultSliceSize(meter, sourceGroove));
  sliceSize = Number(sliceSizeSelect.value);
}

function syncHistoryButtons(): void {
  undoBtn.disabled = history.past.length === 0;
  redoBtn.disabled = history.future.length === 0;
}

function resetHistory(): void {
  history = createSpliceHistory(seedValue, intensityValue, plan);
  syncHistoryButtons();
}

function commitPlanChange(): void {
  recomputeSpliced();
  syncEngine();
  renderPlan();
  renderPreview();
  renderResultSummary();
  scheduleLabSave();
}

/** Apply a new plan/seed/intensity as one undoable history step. */
function applyPlanChange(nextPlan: SpliceStep[], nextSeed: number, nextIntensity: number): void {
  history = commitSpliceHistory(history, nextPlan, nextSeed, nextIntensity);
  plan = history.present.plan.map((step) => ({ ...step }));
  seedValue = history.present.seed;
  intensityValue = history.present.intensity;
  seedInput.value = String(seedValue);
  intensityInput.value = String(intensityValue);
  intensityOutput.textContent = `${intensityValue}%`;
  commitPlanChange();
}

function applyHistorySnapshot(snapshot: SpliceLabSnapshot, nextHistory: SpliceHistory): void {
  history = nextHistory;
  plan = snapshot.plan.map((step) => ({ ...step }));
  seedValue = snapshot.seed;
  intensityValue = snapshot.intensity;
  seedInput.value = String(seedValue);
  intensityInput.value = String(intensityValue);
  intensityOutput.textContent = `${intensityValue}%`;
  selectedIndex = -1;
  commitPlanChange();
}

function undoLab(): void {
  const next = undoSpliceHistory(history);
  if (next === history) return;
  applyHistorySnapshot(next.present, next);
}

function redoLab(): void {
  const next = redoSpliceHistory(history);
  if (next === history) return;
  applyHistorySnapshot(next.present, next);
}

function rebuildFromSource(resetPlan: boolean): void {
  sourceSlices = sliceGrooveHits(sourceGroove.hitsByStep, sliceSize);
  if (resetPlan || plan.length !== sourceSlices.length) {
    plan = identitySplicePlan(sourceSlices.length);
    selectedIndex = -1;
    resetHistory();
  }
  recomputeSpliced();
  renderSourceSummary();
  renderPlan();
  renderPreview();
  renderResultSummary();
  syncEngine();
}

function recomputeSpliced(): void {
  splicedGroove = buildSplicedGroove(meter, sourceGroove, sliceSize, plan);
}

function setSource(grooveId: string): void {
  const next = getBuiltinGroove(grooveId);
  if (!next) return;
  sourceGroove = cloneGroove(next);
  meter = getBuiltinMeter(sourceGroove.meterId) ?? BUILTIN_METERS[0];
  sliceSize = defaultSliceSize(meter, sourceGroove);
  populateSliceSizeOptions();
  sliceSizeSelect.value = String(sliceSize);
  setPreviewHighlight(-1);
  setActivePadSlot(-1);
  previewEl.scrollLeft = 0;
  rebuildFromSource(true);
  scheduleLabSave();
  if (!engine || engine.transportState !== 'playing') renderIdleReadout();
}

function setSliceSize(size: number): void {
  const options = sliceSizeOptions(meter, sourceGroove);
  if (!options.includes(size)) return;
  sliceSize = size;
  setPreviewHighlight(-1);
  setActivePadSlot(-1);
  previewEl.scrollLeft = 0;
  rebuildFromSource(true);
  scheduleLabSave();
}

function readSeedInput(): number {
  seedValue = normalizeSeed(Number(seedInput.value));
  seedInput.value = String(seedValue);
  return seedValue;
}

function readIntensityInput(): number {
  const value = Number(intensityInput.value);
  intensityValue = clamp(Number.isFinite(value) ? Math.round(value) : 45, 0, 100);
  intensityInput.value = String(intensityValue);
  intensityOutput.textContent = `${intensityValue}%`;
  return intensityValue;
}

function generateFromSeed(): void {
  readSeedInput();
  readIntensityInput();
  selectedIndex = -1;
  applyPlanChange(generateSplicePlan(sourceSlices.length, seedValue, intensityValue / 100), seedValue, intensityValue);
}

function sliceGlyphs(block: SliceBlock): string {
  const seen: string[] = [];
  for (const stepHits of block.steps) {
    for (const hit of stepHits) {
      const glyph = VOICE_INFO[hit.voice].glyph;
      if (!seen.includes(glyph)) seen.push(glyph);
    }
  }
  return seen.length > 0 ? seen.join(' ') : '·';
}

function describeSlice(block: SliceBlock): string {
  const counts = new Map<string, number>();
  for (const stepHits of block.steps) {
    for (const hit of stepHits) {
      const label = VOICE_INFO[hit.voice].label;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return 'silence';
  return Array.from(counts.entries())
    .map(([label, count]) => `${label} ×${count}`)
    .join(', ');
}

function renderSourceSummary(): void {
  const total = grooveLength(sourceGroove);
  const count = sourceSlices.length;
  sourceSummary.textContent = `${sourceGroove.name} · ${meter.metricLabel} · ${sourceGroove.bars} bar${sourceGroove.bars === 1 ? '' : 's'} · ${total} steps · ${count} slice${count === 1 ? '' : 's'} of ${sliceSizeLabel(sliceSize, meter, sourceGroove).toLowerCase()}.`;
}

function renderPlan(): void {
  slicePlanEl.replaceChildren();
  if (plan.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'slice-plan-empty';
    empty.textContent = 'No slices.';
    slicePlanEl.appendChild(empty);
    updatePlanControls();
    return;
  }
  plan.forEach((step, index) => {
    const block = sourceSlices[step.slice];
    const pad = document.createElement('button');
    pad.type = 'button';
    pad.className = `slice-pad${selectedIndex === index ? ' is-selected' : ''}${activePadSlot === index ? ' is-playing' : ''}${step.muted ? ' is-muted' : ''}`;
    pad.dataset.index = String(index);
    pad.setAttribute('aria-pressed', String(selectedIndex === index));
    pad.title = `Slot ${index + 1} · source slice ${step.slice + 1}${step.muted ? ' (cut)' : ''} — ${block ? describeSlice(block) : 'silence'}`;
    pad.setAttribute(
      'aria-label',
      `Slot ${index + 1}, source slice ${step.slice + 1}${step.muted ? ', cut' : ''}. ${block ? describeSlice(block) : 'silence'}.`,
    );
    pad.innerHTML = `
      <span class="slice-pad-top"><span>Slot ${index + 1}</span><span>${step.muted ? 'cut' : `S${String(step.slice + 1).padStart(2, '0')}`}</span></span>
      <span class="slice-pad-src">${escapeHtml(step.muted ? '—' : block ? sliceGlyphs(block) : '·')}</span>
    `;
    pad.addEventListener('click', () => onClickPad(index));
    slicePlanEl.appendChild(pad);
  });
  updatePlanControls();
}

function updatePlanControls(): void {
  const selected = selectedIndex >= 0 && selectedIndex < plan.length ? plan[selectedIndex] : null;
  cutToggleBtn.disabled = !selected;
  cutToggleBtn.textContent = selected?.muted ? 'Restore selected' : 'Cut selected';
  stutterBtn.disabled = !selected || selectedIndex >= plan.length - 1;
  const cuts = plan.filter((step) => step.muted).length;
  if (selected && selectedIndex >= 0) {
    planStatusEl.textContent = `Selected slot ${selectedIndex + 1}: source slice ${selected.slice + 1}${selected.muted ? ' (cut)' : ''}. Click another pad to swap, or use Cut / Stutter. ${cuts} cut slot${cuts === 1 ? '' : 's'} total.`;
  } else {
    planStatusEl.textContent = plan.length > 1
      ? `Click one pad then another to swap their slices. ${cuts} cut slot${cuts === 1 ? '' : 's'} total.`
      : 'Select the pad to cut it.';
  }
  syncHistoryButtons();
}

function onClickPad(index: number): void {
  if (selectedIndex === -1) {
    selectedIndex = index;
    renderPlan();
    return;
  }
  if (selectedIndex === index) {
    selectedIndex = -1;
    renderPlan();
    return;
  }
  const nextPlan = swapPlanSteps(plan, selectedIndex, index);
  selectedIndex = -1;
  applyPlanChange(nextPlan, seedValue, intensityValue);
}

function toggleSelectedCut(): void {
  if (selectedIndex < 0 || selectedIndex >= plan.length) return;
  applyPlanChange(togglePlanMute(plan, selectedIndex), seedValue, intensityValue);
}

function stutterSelected(): void {
  if (selectedIndex < 0 || selectedIndex >= plan.length - 1) return;
  const nextPlan = stutterPlanStep(plan, selectedIndex);
  selectedIndex += 1;
  applyPlanChange(nextPlan, seedValue, intensityValue);
}

function previewCellSize(steps: number): number {
  if (steps <= 12) return 38;
  if (steps <= 16) return 34;
  if (steps <= 20) return 30;
  if (steps <= 24) return 27;
  if (steps <= 32) return 24;
  if (steps <= 40) return 21;
  return 18;
}

function renderPreview(): void {
  const groove = monitorOriginal ? sourceGroove : splicedGroove;
  const steps = grooveLength(groove);
  const barLen = meter.stepsPerCycle;
  const cellSize = previewCellSize(steps);
  previewEl.replaceChildren();
  previewStepEls = Array.from({ length: steps }, () => []);

  const grid = document.createElement('div');
  grid.className = 'splice-preview-grid';
  grid.style.gridTemplateColumns = `104px repeat(${steps}, ${cellSize}px)`;

  const corner = document.createElement('div');
  corner.className = 'splice-lane-label';
  corner.innerHTML = 'Steps<small>played beat</small>';
  grid.appendChild(corner);

  for (let step = 0; step < steps; step += 1) {
    const local = step % barLen;
    const head = document.createElement('div');
    head.className = `splice-step-head${local === 0 ? ' is-bar-start' : ''}`;
    head.textContent = String(local + 1);
    head.title = `Bar ${Math.floor(step / barLen) + 1} · Step ${local + 1}`;
    previewStepEls[step].push(head);
    grid.appendChild(head);
  }

  for (const lane of groove.lanes) {
    const label = document.createElement('div');
    label.className = 'splice-lane-label';
    label.innerHTML = `${escapeHtml(LANE_INFO[lane].label)}<small>${escapeHtml(LANE_INFO[lane].hint)}</small>`;
    grid.appendChild(label);

    for (let step = 0; step < steps; step += 1) {
      const local = step % barLen;
      const hit = groove.hitsByStep[step].find((candidate) => candidate.lane === lane) ?? null;
      const cell = document.createElement('div');
      cell.className = `cell splice-cell${hit ? ' is-hit' : ' is-empty'}${local === 0 ? ' is-bar-start' : ''}`;
      if (hit) {
        cell.dataset.level = levelFor(hit.velocity);
        cell.title = `Bar ${Math.floor(step / barLen) + 1} · Step ${local + 1} · ${VOICE_INFO[hit.voice].label} · velocity ${hit.velocity.toFixed(2)}`;
      }
      const glyph = document.createElement('span');
      glyph.className = 'cell-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = hit ? VOICE_INFO[hit.voice].glyph : '+';
      cell.appendChild(glyph);
      previewStepEls[step].push(cell);
      grid.appendChild(cell);
    }
  }

  previewEl.appendChild(grid);
  reapplyPreviewHighlight();
  if (activePreviewStep >= 0) keepPreviewStepVisible(activePreviewStep);
}

function renderResultSummary(): void {
  const cuts = plan.filter((step) => step.muted).length;
  const total = grooveLength(monitorOriginal ? sourceGroove : splicedGroove);
  resultSummary.textContent = `Monitoring ${monitorOriginal ? 'original source' : 'spliced beat'} · ${total} steps · ${meter.metricLabel} · ${cuts} of ${plan.length} slots cut · seed ${seedValue} · intensity ${intensityValue}%.`;
}

function setMonitor(original: boolean): void {
  monitorOriginal = original;
  monitorSpliceBtn.classList.toggle('is-active', !original);
  monitorSpliceBtn.setAttribute('aria-pressed', String(!original));
  monitorSourceBtn.classList.toggle('is-active', original);
  monitorSourceBtn.setAttribute('aria-pressed', String(original));
  monitorHint.textContent = original ? 'Hear the untouched source beat' : 'Hear the cut-and-spliced result';
  if (original) {
    setActivePadSlot(-1);
  } else if (engine && engine.transportState === 'playing' && activePreviewStep >= 0) {
    setActivePadSlot(Math.floor(activePreviewStep / sliceSize));
  }
  syncEngine();
  renderPreview();
  renderResultSummary();
  scheduleLabSave();
  if (!engine || engine.transportState !== 'playing') renderIdleReadout();
}

/* ------------------------------------------------------------------ */
/* Event wiring and boot                                              */
/* ------------------------------------------------------------------ */

function wireEvents(): void {
  // First-gesture preload: click fires after mobile browsers grant user activation,
  // unlike pointerdown/touchstart, so the first Play tap starts reliably.
  window.addEventListener('click', () => {
    if (!engine) return;
    void engine.unlock().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      showToast(`Audio could not start: ${message}`, 'error');
    });
  }, { capture: true, once: true });

  window.addEventListener('pagehide', flushLabSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushLabSave();
  });

  themeToggle.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light', true);
  });

  playBtn.addEventListener('click', () => { void togglePlayPause(); });
  stopBtn.addEventListener('click', stopPlayback);

  bpmNumber.addEventListener('change', () => setBpm(Number(bpmNumber.value)));
  bpmNumber.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      bpmNumber.blur();
    }
  });
  bpmDown.addEventListener('click', () => setBpm(bpm - 1));
  bpmUp.addEventListener('click', () => setBpm(bpm + 1));

  monitorSpliceBtn.addEventListener('click', () => setMonitor(false));
  monitorSourceBtn.addEventListener('click', () => setMonitor(true));

  sourceSelect.addEventListener('change', () => setSource(sourceSelect.value));
  sliceSizeSelect.addEventListener('change', () => setSliceSize(Number(sliceSizeSelect.value)));
  seedInput.addEventListener('change', () => {
    readSeedInput();
    renderResultSummary();
    scheduleLabSave();
  });
  intensityInput.addEventListener('input', () => {
    readIntensityInput();
    generateFromSeed();
  });
  generateBtn.addEventListener('click', generateFromSeed);
  rollSeedBtn.addEventListener('click', () => {
    seedValue = normalizeSeed(readSeedInput() + 1);
    seedInput.value = String(seedValue);
    generateFromSeed();
  });

  undoBtn.addEventListener('click', undoLab);
  redoBtn.addEventListener('click', redoLab);
  rotateLeftBtn.addEventListener('click', () => {
    selectedIndex = -1;
    applyPlanChange(rotatePlan(plan, 'left'), seedValue, intensityValue);
  });
  rotateRightBtn.addEventListener('click', () => {
    selectedIndex = -1;
    applyPlanChange(rotatePlan(plan, 'right'), seedValue, intensityValue);
  });
  reverseBtn.addEventListener('click', () => {
    selectedIndex = -1;
    applyPlanChange(reversePlan(plan), seedValue, intensityValue);
  });
  shuffleBtn.addEventListener('click', () => {
    selectedIndex = -1;
    applyPlanChange(shufflePlan(plan, Date.now() % 1000000), seedValue, intensityValue);
  });
  cutToggleBtn.addEventListener('click', toggleSelectedCut);
  stutterBtn.addEventListener('click', stutterSelected);
  resetPlanBtn.addEventListener('click', () => {
    selectedIndex = -1;
    applyPlanChange(identitySplicePlan(sourceSlices.length), seedValue, intensityValue);
  });

  window.addEventListener('keydown', (event) => {
    const target = event.target;
    const inTextControl = target instanceof Element && Boolean(target.closest('input, select, textarea, [contenteditable="true"]'));
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !inTextControl) {
      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redoLab();
        else undoLab();
        return;
      }
      if (key === 'y' && !event.shiftKey) {
        event.preventDefault();
        redoLab();
        return;
      }
    }
    if (event.code !== 'Space' && event.key !== ' ') return;
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (target instanceof Element && target.closest('input, select, textarea, button, summary, a, [contenteditable="true"]')) return;
    event.preventDefault();
    void togglePlayPause();
  });
}

function animationFrame(): void {
  if (engine && engine.transportState === 'playing') {
    const due = engine.pollDueSteps();
    if (due.length > 0) {
      const event = due[due.length - 1];
      setPreviewHighlight(event.step);
      keepPreviewStepVisible(event.step);
      setActivePadSlot(monitorOriginal ? -1 : Math.floor(event.step / sliceSize));
      updatePlayingReadout(event.step, event.cycle);
    }
  }
  window.requestAnimationFrame(animationFrame);
}

function boot(): void {
  applyTheme(readStoredTheme(), false);
  const saved = readStoredLabSession();

  populateSourceOptions();
  const initialId = saved?.sourceId ?? (getBuiltinGroove('fusion-44-pocket') ? 'fusion-44-pocket' : BUILTIN_GROOVES[0].id);
  sourceSelect.value = initialId;
  sourceGroove = cloneGroove(getBuiltinGroove(initialId) ?? BUILTIN_GROOVES[0]);
  meter = getBuiltinMeter(sourceGroove.meterId) ?? BUILTIN_METERS[0];
  if (saved) {
    sliceSize = saved.sliceSize;
    seedValue = saved.seed;
    intensityValue = saved.intensity;
    bpm = saved.bpm;
    monitorOriginal = saved.monitorOriginal;
  } else {
    sliceSize = defaultSliceSize(meter, sourceGroove);
  }
  populateSliceSizeOptions();
  sliceSizeSelect.value = String(sliceSize);
  seedInput.value = String(seedValue);
  intensityInput.value = String(intensityValue);
  intensityOutput.textContent = `${intensityValue}%`;
  rebuildFromSource(true);
  if (saved) {
    // Restore the saved plan as the base state (undo history starts fresh).
    plan = saved.plan.map((step) => ({ ...step }));
    selectedIndex = -1;
    resetHistory();
    commitPlanChange();
  }
  // Saved or not, mirror the active monitor mode in the toggle/hint before the engine starts.
  setMonitor(monitorOriginal);

  engine = new JamEngine(makeEnginePattern(), DRONE_OFF, { onStatus: onEngineStatus });
  wireEvents();
  syncTransportButtons();
  renderAudioStatus();
  renderIdleReadout();
  window.requestAnimationFrame(animationFrame);

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register(new URL('./sw.js', document.baseURI).href).catch(() => undefined);
  }
  Object.defineProperty(window, '__spliceLab', {
    value: {
      getState: () => ({
        sourceId: sourceGroove.id,
        meterId: meter.id,
        sliceSize,
        sliceCount: sourceSlices.length,
        plan: plan.map((step) => ({ ...step })),
        seed: seedValue,
        intensity: intensityValue,
        monitorOriginal,
        bpm,
        activePadSlot,
        canUndo: history.past.length > 0,
        canRedo: history.future.length > 0,
        historyDepth: history.past.length,
        wakeLock: screenWakeLock ? { supported: screenWakeLock.supported, held: screenWakeLock.held, desired: screenWakeLock.desired } : null,
      }),
      getEngine: () => engine,
    },
    configurable: true,
  });
}

boot();

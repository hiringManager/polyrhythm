/*
 * Cut & splice panel for the unified single-page app.
 * The pattern in the studio above is the source; this panel cuts it into slices,
 * reseeds and reorders them, and exposes the resulting Groove for the shared engine.
 * No engine, transport, theme or wake-lock code lives here.
 */

import { LANE_INFO, VOICE_INFO } from './audio/presets';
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
import type { Groove, Meter } from './types';

export interface SplicePanelOptions {
  getSource: () => { groove: Groove; meter: Meter };
  getBpm: () => number;
  /** Called whenever the groove the engine should play (Spliced or Original) may have changed. */
  onPlaybackChange: () => void;
}

export interface SplicePanelState {
  sourceId: string;
  meterId: string;
  sliceSize: number;
  sliceCount: number;
  sourceSteps: number;
  plan: SpliceStep[];
  seed: number;
  intensity: number;
  monitorOriginal: boolean;
  bpm: number;
  activePadSlot: number;
  previewStep: number;
  previewScrollLeft: number;
  canUndo: boolean;
  canRedo: boolean;
  historyDepth: number;
}

export interface SplicePanelApi {
  playbackGroove(): Groove;
  isMonitorOriginal(): boolean;
  /** Re-read the studio source (after preset/meter/polyrhythm/grid/lane/reset changes). */
  syncSource(): void;
  /** Clear both preview highlights and scroll the preview back to the left (pause/stop/restart). */
  clearPlayhead(): void;
  /** Advance highlights when the shared engine reports a due step. */
  handleStep(step: number): void;
  getState(): SplicePanelState;
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeSeed(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const rounded = Math.round(value);
  if (rounded < 1) return 1;
  if (rounded > 999999) return 999999;
  return rounded;
}

export function initSplicePanel(options: SplicePanelOptions): SplicePanelApi {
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
  const monitorSpliceBtn = byId<HTMLButtonElement>('monitor-splice-btn');
  const monitorSourceBtn = byId<HTMLButtonElement>('monitor-source-btn');

  let sourceGroove: Groove;
  let meter: Meter;
  let sourceSignature = '';
  let sourceSlices: SliceBlock[] = [];
  let splicedGroove: Groove;
  let plan: SpliceStep[] = [];
  let sliceSize = 4;
  let selectedIndex = -1;
  let monitorOriginal = false;
  let seedValue = 4821;
  let intensityValue = 45;
  let history: SpliceHistory = createSpliceHistory(seedValue, intensityValue, plan);
  let previewStepEls: HTMLElement[][] = [];
  let activePreviewStep = -1;
  let activePadSlot = -1;
  let saveTimer: number | null = null;

  const signatureOf = (groove: Groove, currentMeter: Meter): string =>
    `${groove.id}|${currentMeter.id}|${currentMeter.stepsPerCycle}|${groove.hitsByStep.length}`;

  function populateSliceSizeOptions(): void {
    const total = sourceGroove.hitsByStep.length;
    const previous = sliceSize;
    const available = sliceSizeOptions(meter, sourceGroove);
    if (!available.includes(sliceSize)) sliceSize = defaultSliceSize(meter, sourceGroove);
    const select = document.createDocumentFragment();
    for (const size of available) {
      const option = document.createElement('option');
      option.value = String(size);
      option.textContent = `${sliceSizeLabel(size, meter, sourceGroove)} · ${total / size} slice${total / size === 1 ? '' : 's'}`;
      select.appendChild(option);
    }
    sliceSizeSelect.replaceChildren(select);
    sliceSizeSelect.value = String(available.includes(previous) && available.includes(sliceSize) ? sliceSize : defaultSliceSize(meter, sourceGroove));
    sliceSize = Number(sliceSizeSelect.value);
  }

  /* ---------------- persistence (own key, never the studio key) ---------------- */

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
          bpm: clamp(Math.round(options.getBpm()), 40, 220),
          monitorOriginal,
        }),
      );
    } catch {
      // Private mode or full storage: splicing still works in memory.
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

  /* ---------------- preview + plan rendering ---------------- */

  function recomputeSpliced(): void {
    splicedGroove = buildSplicedGroove(meter, sourceGroove, sliceSize, plan);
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

  function syncHistoryButtons(): void {
    undoBtn.disabled = history.past.length === 0;
    redoBtn.disabled = history.future.length === 0;
  }

  function resetHistory(): void {
    history = createSpliceHistory(seedValue, intensityValue, plan);
    syncHistoryButtons();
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
    const steps = groove.hitsByStep.length;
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
      label.innerHTML = `${escapeHtml(laneLabel(lane))}<small>${escapeHtml(laneHint(lane))}</small>`;
      grid.appendChild(label);

      for (let step = 0; step < steps; step += 1) {
        const local = step % barLen;
        const hit = groove.hitsByStep[step].find((candidate) => candidate.lane === lane) ?? null;
        const cell = document.createElement('div');
        cell.className = `cell splice-cell${hit ? ' is-hit' : ' is-empty'}${local === 0 ? ' is-bar-start' : ''}`;
        if (hit) {
          cell.dataset.level = levelFor(hit.velocity);
          cell.title = `Bar ${Math.floor(step / barLen) + 1} · Step ${local + 1} · ${voiceLabel(hit.voice)} · velocity ${hit.velocity.toFixed(2)}`;
        }
        const glyph = document.createElement('span');
        glyph.className = 'cell-glyph';
        glyph.setAttribute('aria-hidden', 'true');
        glyph.textContent = hit ? voiceGlyph(hit.voice) : '+';
        cell.appendChild(glyph);
        previewStepEls[step].push(cell);
        grid.appendChild(cell);
      }
    }

    previewEl.appendChild(grid);
    reapplyPreviewHighlight();
    if (activePreviewStep >= 0) keepPreviewStepVisible(activePreviewStep);
  }

  function renderSourceSummary(): void {
    const total = sourceGroove.hitsByStep.length;
    const count = sourceSlices.length;
    sourceSummary.textContent = `${sourceGroove.bars} bar${sourceGroove.bars === 1 ? '' : 's'} · ${total} steps · ${count} slice${count === 1 ? '' : 's'} × ${sliceSize} step${sliceSize === 1 ? '' : 's'}`;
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
    const cutLabel = `${cuts} cut slot${cuts === 1 ? '' : 's'}`;
    if (selected && selectedIndex >= 0) {
      planStatusEl.textContent = `Slot ${selectedIndex + 1} selected: source slice ${selected.slice + 1}${selected.muted ? ', cut' : ''}. ${cutLabel}.`;
    } else {
      planStatusEl.textContent = `${cutLabel}.`;
    }
    syncHistoryButtons();
  }

  function renderResultSummary(): void {
    const cuts = plan.filter((step) => step.muted).length;
    resultSummary.textContent = `${monitorOriginal ? 'Original' : 'Spliced'} · ${cuts}/${plan.length} cut · seed ${seedValue} · ${intensityValue}%`;
  }

  function commitPlanChange(): void {
    recomputeSpliced();
    renderPlan();
    renderPreview();
    renderResultSummary();
    scheduleLabSave();
    options.onPlaybackChange();
  }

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

  function generateFromSeed(): void {
    readSeedInput();
    readIntensityInput();
    selectedIndex = -1;
    applyPlanChange(generateSplicePlan(sourceSlices.length, seedValue, intensityValue / 100), seedValue, intensityValue);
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

  function setSliceSize(size: number): void {
    const available = sliceSizeOptions(meter, sourceGroove);
    if (!available.includes(size)) return;
    sliceSize = size;
    sourceSlices = sliceGrooveHits(sourceGroove.hitsByStep, sliceSize);
    plan = identitySplicePlan(sourceSlices.length);
    selectedIndex = -1;
    activePreviewStep = -1;
    activePadSlot = -1;
    previewEl.scrollLeft = 0;
    resetHistory();
    recomputeSpliced();
    renderSourceSummary();
    renderPlan();
    renderPreview();
    renderResultSummary();
    scheduleLabSave();
    options.onPlaybackChange();
  }

  function syncMonitorButtons(): void {
    monitorSpliceBtn.classList.toggle('is-active', !monitorOriginal);
    monitorSpliceBtn.setAttribute('aria-pressed', String(!monitorOriginal));
    monitorSourceBtn.classList.toggle('is-active', monitorOriginal);
    monitorSourceBtn.setAttribute('aria-pressed', String(monitorOriginal));
  }

  function setMonitor(original: boolean): void {
    monitorOriginal = original;
    syncMonitorButtons();
    if (original) setActivePadSlot(-1);
    renderPreview();
    renderResultSummary();
    scheduleLabSave();
    options.onPlaybackChange();
  }

  /* ---------------- source synchronization ---------------- */

  function applySource(nextGroove: Groove, nextMeter: Meter, resetPlan: boolean): void {
    const signature = signatureOf(nextGroove, nextMeter);
    const structural = resetPlan || signature !== sourceSignature;
    sourceGroove = nextGroove;
    meter = nextMeter;
    sourceSignature = signature;

    if (structural) {
      sliceSize = defaultSliceSize(meter, sourceGroove);
      populateSliceSizeOptions();
      sliceSizeSelect.value = String(sliceSize);
      sourceSlices = sliceGrooveHits(sourceGroove.hitsByStep, sliceSize);
      plan = identitySplicePlan(sourceSlices.length);
      selectedIndex = -1;
      activePreviewStep = -1;
      activePadSlot = -1;
      previewEl.scrollLeft = 0;
      resetHistory();
    } else {
      sourceSlices = sliceGrooveHits(sourceGroove.hitsByStep, sliceSize);
      if (plan.length !== sourceSlices.length) {
        plan = identitySplicePlan(sourceSlices.length);
        selectedIndex = -1;
        resetHistory();
      }
    }
    recomputeSpliced();
    renderSourceSummary();
    renderPlan();
    renderPreview();
    renderResultSummary();
    scheduleLabSave();
  }

  /* ---------------- init ---------------- */

  const initial = options.getSource();
  sourceGroove = initial.groove;
  meter = initial.meter;
  sourceSignature = signatureOf(sourceGroove, meter);

  const saved = readStoredLabSession();
  const savedMatchesSource = Boolean(
    saved &&
      saved.sourceId === sourceGroove.id &&
      sliceSizeOptions(meter, sourceGroove).includes(saved.sliceSize) &&
      sourceGroove.hitsByStep.length % saved.sliceSize === 0 &&
      saved.plan.length === sourceGroove.hitsByStep.length / saved.sliceSize,
  );
  if (saved && savedMatchesSource) {
    sliceSize = saved.sliceSize;
    seedValue = saved.seed;
    intensityValue = saved.intensity;
    monitorOriginal = saved.monitorOriginal;
    plan = saved.plan.map((step) => ({ ...step }));
  } else {
    sliceSize = defaultSliceSize(meter, sourceGroove);
    seedValue = 4821;
    intensityValue = 45;
    monitorOriginal = false;
  }
  sourceSlices = sliceGrooveHits(sourceGroove.hitsByStep, sliceSize);
  if (!savedMatchesSource) plan = identitySplicePlan(sourceSlices.length);
  populateSliceSizeOptions();
  sliceSize = Number(sliceSizeSelect.value);
  if (!savedMatchesSource) {
    sourceSlices = sliceGrooveHits(sourceGroove.hitsByStep, sliceSize);
    plan = identitySplicePlan(sourceSlices.length);
  }
  sliceSizeSelect.value = String(sliceSize);
  seedInput.value = String(seedValue);
  intensityInput.value = String(intensityValue);
  intensityOutput.textContent = `${intensityValue}%`;
  resetHistory();
  recomputeSpliced();
  syncMonitorButtons();
  renderSourceSummary();
  renderPlan();
  renderPreview();
  renderResultSummary();

  /* ---------------- events ---------------- */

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
  monitorSpliceBtn.addEventListener('click', () => setMonitor(false));
  monitorSourceBtn.addEventListener('click', () => setMonitor(true));

  window.addEventListener('keydown', (event) => {
    const target = event.target;
    const inTextControl = target instanceof Element && Boolean(target.closest('input, select, textarea, [contenteditable="true"]'));
    if (!(event.ctrlKey || event.metaKey) || event.altKey || inTextControl) return;
    const key = event.key.toLowerCase();
    if (key === 'z') {
      event.preventDefault();
      if (event.shiftKey) redoLab();
      else undoLab();
    } else if (key === 'y' && !event.shiftKey) {
      event.preventDefault();
      redoLab();
    }
  });

  window.addEventListener('pagehide', flushLabSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushLabSave();
  });

  return {
    playbackGroove: () => (monitorOriginal ? sourceGroove : splicedGroove),
    isMonitorOriginal: () => monitorOriginal,
    syncSource: () => {
      const next = options.getSource();
      applySource(next.groove, next.meter, false);
      options.onPlaybackChange();
    },
    clearPlayhead: () => {
      setPreviewHighlight(-1);
      setActivePadSlot(-1);
      previewEl.scrollLeft = 0;
    },
    handleStep: (step: number) => {
      setPreviewHighlight(step);
      keepPreviewStepVisible(step);
      setActivePadSlot(monitorOriginal ? -1 : Math.floor(step / sliceSize));
    },
    getState: () => ({
      sourceId: sourceGroove.id,
      meterId: meter.id,
      sliceSize,
      sliceCount: sourceSlices.length,
      sourceSteps: sourceGroove.hitsByStep.length,
      plan: plan.map((step) => ({ ...step })),
      seed: seedValue,
      intensity: intensityValue,
      monitorOriginal,
      bpm: options.getBpm(),
      activePadSlot,
      previewStep: activePreviewStep,
      previewScrollLeft: Math.round(previewEl.scrollLeft),
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      historyDepth: history.past.length,
    }),
  };
}

/* ---------------- small formatting helpers ---------------- */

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

function levelFor(velocity: number): 'ghost' | 'soft' | 'normal' | 'accent' {
  if (velocity < 0.5) return 'ghost';
  if (velocity < 0.7) return 'soft';
  if (velocity < 0.9) return 'normal';
  return 'accent';
}

function laneLabel(lane: keyof typeof LANE_INFO): string {
  return LANE_INFO[lane].label;
}

function laneHint(lane: keyof typeof LANE_INFO): string {
  return LANE_INFO[lane].hint;
}

function voiceGlyph(voice: keyof typeof VOICE_INFO): string {
  return VOICE_INFO[voice].glyph;
}

function voiceLabel(voice: keyof typeof VOICE_INFO): string {
  return VOICE_INFO[voice].label;
}

function sliceGlyphs(block: SliceBlock): string {
  const seen: string[] = [];
  for (const stepHits of block.steps) {
    for (const hit of stepHits) {
      const glyph = voiceGlyph(hit.voice);
      if (!seen.includes(glyph)) seen.push(glyph);
    }
  }
  return seen.length > 0 ? seen.join(' ') : '·';
}

function describeSlice(block: SliceBlock): string {
  const counts = new Map<string, number>();
  for (const stepHits of block.steps) {
    for (const hit of stepHits) {
      const label = voiceLabel(hit.voice);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return 'silence';
  return Array.from(counts.entries())
    .map(([label, count]) => `${label} ×${count}`)
    .join(', ');
}

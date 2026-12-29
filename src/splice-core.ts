/*
 * Pure slice / splice logic for the separate Splice Lab test field.
 * No DOM or Web Audio here: slices are cut at grid-step boundaries and re-spliced
 * into a normal Groove so the existing sampled engine plays the solid hits.
 */

import { cloneGroove, getBuiltinGroove, getBuiltinMeter, validateGroove } from './audio/presets';
import type { Groove, GrooveHit, Meter } from './types';

export interface SpliceStep {
  /** Source slice index (0-based). */
  slice: number;
  /** True = cut this slot out (silence for the slice duration). */
  muted: boolean;
}

export interface SliceBlock {
  index: number;
  startStep: number;
  steps: GrooveHit[][];
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

/** Small deterministic PRNG so a seed always produces the same splice plan. */
export function mulberry32(seed: number): () => number {
  let state = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Slice sizes that divide the whole phrase evenly (always includes 1, bar length and the full loop where valid). */
export function sliceSizeOptions(meter: Meter, groove: Groove): number[] {
  const total = groove.hitsByStep.length;
  const barLen = Math.max(1, meter.stepsPerCycle);
  const candidates = new Set<number>([1, 2, 4, total]);
  if (barLen <= total) candidates.add(barLen);
  const half = Math.floor(barLen / 2);
  if (half >= 1 && barLen % 2 === 0) candidates.add(half);
  return Array.from(candidates)
    .filter((size) => Number.isInteger(size) && size >= 1 && size <= total && total % size === 0)
    .sort((left, right) => left - right);
}

/** Default slice size: one beat in x/4, one eighth-pulse in x/8, one 16th cell in x/16 riffs. */
export function defaultSliceSize(meter: Meter, groove: Groove): number {
  const total = groove.hitsByStep.length;
  const barLen = Math.max(1, meter.stepsPerCycle);
  if (meter.beatUnit === 4 && barLen % 4 === 0 && total % 4 === 0) return 4;
  if (meter.beatUnit === 8 && barLen % 2 === 0 && total % 2 === 0) return 2;
  return 1;
}

export function sliceSizeLabel(size: number, meter: Meter, groove: Groove): string {
  const total = groove.hitsByStep.length;
  const barLen = Math.max(1, meter.stepsPerCycle);
  if (size === total) return 'Full loop';
  if (size === barLen && barLen !== total) return '1 bar';
  if (barLen % 2 === 0 && size === barLen / 2 && size !== barLen) return 'Half bar';
  return size === 1 ? '1 step' : `${size} steps`;
}

/** Cut the source grid into consecutive slice blocks. */
export function sliceGrooveHits(hitsByStep: GrooveHit[][], sliceSize: number): SliceBlock[] {
  const total = hitsByStep.length;
  if (!Number.isInteger(sliceSize) || sliceSize < 1 || total % sliceSize !== 0) {
    throw new Error('Slice size must divide the phrase length evenly.');
  }
  const blocks: SliceBlock[] = [];
  const count = total / sliceSize;
  for (let index = 0; index < count; index += 1) {
    const startStep = index * sliceSize;
    blocks.push({
      index,
      startStep,
      steps: hitsByStep.slice(startStep, startStep + sliceSize).map((stepHits) => stepHits.map((hit) => ({ ...hit }))),
    });
  }
  return blocks;
}

/** Original order, nothing cut. */
export function identitySplicePlan(sliceCount: number): SpliceStep[] {
  return Array.from({ length: Math.max(0, sliceCount) }, (_, index) => ({ slice: index, muted: false }));
}

/** Reassemble the sliced source grid according to the splice plan. */
export function buildSplicedHits(sourceHits: GrooveHit[][], sliceSize: number, plan: SpliceStep[]): GrooveHit[][] {
  const total = sourceHits.length;
  if (!Number.isInteger(sliceSize) || sliceSize < 1 || total % sliceSize !== 0) {
    throw new Error('Slice size must divide the phrase length evenly.');
  }
  const sliceCount = total / sliceSize;
  const out: GrooveHit[][] = [];
  for (const step of plan) {
    const sourceSlice = step.muted ? -1 : step.slice;
    if (!Number.isInteger(sourceSlice) || sourceSlice < -1 || sourceSlice >= sliceCount) {
      throw new Error(`Splice step refers to missing slice ${String(step.slice)}.`);
    }
    for (let local = 0; local < sliceSize; local += 1) {
      if (sourceSlice < 0) {
        out.push([]);
      } else {
        const sourceStep = sourceSlice * sliceSize + local;
        out.push((sourceHits[sourceStep] ?? []).map((hit) => ({ ...hit })));
      }
    }
  }
  return out;
}

/** Build a normal Groove from the spliced grid so the standard engine, grid and sheet logic can consume it. */
export function buildSplicedGroove(meter: Meter, source: Groove, sliceSize: number, plan: SpliceStep[]): Groove {
  const hitsByStep = buildSplicedHits(source.hitsByStep, sliceSize, plan);
  if (hitsByStep.length !== source.hitsByStep.length) {
    throw new Error('Splice plan changed the phrase length.');
  }
  const groove: Groove = {
    ...cloneGroove(source),
    id: `splice-${source.id}`,
    name: `${source.name} · splice`,
    style: 'Splice Lab · Test',
    description: 'Cut-and-spliced test pattern from the separate Splice Lab. Slices are cut at grid steps and re-sequenced; full drum samples stay intact.',
    counting: source.counting,
    builtin: false,
    hitsByStep,
    lanes: [...source.lanes],
  };
  const errors = validateGroove(groove, meter);
  if (errors.length > 0) throw new Error(errors[0]);
  return groove;
}

export function rotatePlan(steps: SpliceStep[], direction: 'left' | 'right'): SpliceStep[] {
  if (steps.length <= 1) return steps.map((step) => ({ ...step }));
  const copy = steps.map((step) => ({ ...step }));
  if (direction === 'left') copy.push(copy.shift() as SpliceStep);
  else copy.unshift(copy.pop() as SpliceStep);
  return copy;
}

export function reversePlan(steps: SpliceStep[]): SpliceStep[] {
  return steps.map((step) => ({ ...step })).reverse();
}

export function swapPlanSteps(steps: SpliceStep[], left: number, right: number): SpliceStep[] {
  const copy = steps.map((step) => ({ ...step }));
  if (left < 0 || right < 0 || left >= copy.length || right >= copy.length || left === right) return copy;
  [copy[left], copy[right]] = [copy[right], copy[left]];
  return copy;
}

export function togglePlanMute(steps: SpliceStep[], index: number): SpliceStep[] {
  return steps.map((step, stepIndex) => (stepIndex === index ? { ...step, muted: !step.muted } : { ...step }));
}

/** Copy the selected slice into the next slot (stutter / repeat). Last slot is unchanged. */
export function stutterPlanStep(steps: SpliceStep[], index: number): SpliceStep[] {
  const copy = steps.map((step) => ({ ...step }));
  if (index < 0 || index >= copy.length - 1) return copy;
  copy[index + 1] = { slice: copy[index].slice, muted: false };
  return copy;
}

export function shufflePlan(steps: SpliceStep[], seed: number): SpliceStep[] {
  const copy = steps.map((step) => ({ ...step }));
  const rng = mulberry32(seed);
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/**
 * Slots the seeded generator never moves or cuts: the downbeat anchor, the
 * turnaround/cadence, and — for even phrases with at least three slices per
 * half — the second bar's downbeat (the middle slice).
 */
export function splicePlanAnchors(sliceCount: number): number[] {
  if (!Number.isInteger(sliceCount) || sliceCount <= 0) return [];
  const anchors = new Set<number>([0, sliceCount - 1]);
  const half = sliceCount / 2;
  if (sliceCount % 2 === 0 && half >= 3 && half <= sliceCount - 2) anchors.add(half);
  return Array.from(anchors).sort((left, right) => left - right);
}

/**
 * Deterministic, rhythm-aware cut-and-splice generator.
 *
 * The source order stays the skeleton: downbeat/cadence anchors never move or
 * get cut, edits happen inside bars or as parallel bar-to-bar motif exchanges,
 * cuts never sit next to each other and stay within a quarter of the slots,
 * stutters never make a three-in-a-row run, and medium/high intensity always
 * produces at least one cut. The same seed + intensity always gives the same plan.
 */
export function generateSplicePlan(sliceCount: number, seed: number, intensity: number): SpliceStep[] {
  const steps = identitySplicePlan(sliceCount);
  if (sliceCount <= 2) return steps;
  const amount = clamp01(intensity);
  if (amount <= 0) return steps;

  const anchors = splicePlanAnchors(sliceCount);
  const locked = steps.map((_, index) => anchors.includes(index));
  const regions: number[][] = [];
  for (let index = 0; index < sliceCount; ) {
    if (locked[index]) {
      index += 1;
      continue;
    }
    const start = index;
    while (index < sliceCount && !locked[index]) index += 1;
    const region: number[] = [];
    for (let slot = start; slot < index; slot += 1) region.push(slot);
    regions.push(region);
  }
  const mutableSlots = regions.flat();
  if (mutableSlots.length === 0) return steps;

  const rng = mulberry32(seed);
  const randInt = (maxExclusive: number): number => Math.floor(rng() * maxExclusive);
  const pick = <T>(list: readonly T[]): T | undefined => (list.length > 0 ? list[randInt(list.length)] : undefined);
  const cutCap = Math.max(1, Math.floor(sliceCount / 4));
  const stutterCap = Math.max(1, Math.floor(sliceCount / 8));
  const snapshot = (): SpliceStep[] => steps.map((step) => ({ ...step }));
  const restore = (copy: SpliceStep[]): void => {
    for (let index = 0; index < steps.length; index += 1) steps[index] = { ...copy[index] };
  };
  const countCuts = (): number => steps.reduce((total, step) => total + (step.muted ? 1 : 0), 0);
  const isLegal = (): boolean => {
    for (const anchor of anchors) {
      if (steps[anchor].slice !== anchor || steps[anchor].muted) return false;
    }
    if (countCuts() > cutCap) return false;
    let run = 1;
    for (let index = 1; index < sliceCount; index += 1) {
      const previous = steps[index - 1];
      const current = steps[index];
      if (previous.muted && current.muted) return false;
      if (!previous.muted && !current.muted && previous.slice === current.slice) {
        run += 1;
        if (run >= 3) return false;
      } else {
        run = 1;
      }
    }
    return true;
  };

  // Edits operate inside the mutable regions left between anchors.
  const opLocalSwap = (): boolean => {
    const region = pick(regions.filter((candidate) => candidate.length >= 2));
    if (!region) return false;
    const start = randInt(region.length - 1);
    const left = region[start];
    const right = region[start + 1];
    [steps[left], steps[right]] = [steps[right], steps[left]];
    return true;
  };

  const opMotifExchange = (): boolean => {
    if (regions.length < 2) return false;
    const firstRegionIndex = randInt(regions.length);
    let secondRegionIndex = randInt(regions.length - 1);
    if (secondRegionIndex >= firstRegionIndex) secondRegionIndex += 1;
    const first = regions[firstRegionIndex];
    const second = regions[secondRegionIndex];
    const block = Math.min(first.length, second.length) >= 2 && rng() < 0.78 ? 2 : 1;
    const firstOffset = randInt(first.length - block + 1);
    const secondOffset = randInt(second.length - block + 1);
    for (let offset = 0; offset < block; offset += 1) {
      const left = first[firstOffset + offset];
      const right = second[secondOffset + offset];
      [steps[left], steps[right]] = [steps[right], steps[left]];
    }
    return true;
  };

  const opLocalShift = (): boolean => {
    const region = pick(regions.filter((candidate) => candidate.length >= 3));
    if (!region) return false;
    const span = region.length >= 4 && rng() < 0.4 ? 4 : 3;
    const start = randInt(region.length - span + 1);
    const window = region.slice(start, start + span);
    const first = steps[window[0]];
    for (let index = 0; index < window.length - 1; index += 1) steps[window[index]] = steps[window[index + 1]];
    steps[window[window.length - 1]] = first;
    return true;
  };

  const opLocalReverse = (): boolean => {
    const tripleRegion = pick(regions.filter((candidate) => candidate.length >= 3));
    const region = tripleRegion ?? pick(regions.filter((candidate) => candidate.length >= 2));
    if (!region) return false;
    const span = tripleRegion ? 3 : 2;
    const start = randInt(region.length - span + 1);
    const window = region.slice(start, start + span);
    const values = window.map((slot) => ({ ...steps[slot] })).reverse();
    window.forEach((slot, index) => {
      steps[slot] = values[index];
    });
    return true;
  };

  const opRepeat = (): boolean => {
    const region = pick(regions.filter((candidate) => candidate.length >= 2));
    if (!region) return false;
    const donorPosition = randInt(region.length);
    const donor = region[donorPosition];
    if (steps[donor].muted) return false;
    const neighbours: number[] = [];
    if (donorPosition > 0) neighbours.push(region[donorPosition - 1]);
    if (donorPosition < region.length - 1) neighbours.push(region[donorPosition + 1]);
    const target = pick(neighbours);
    if (target === undefined) return false;
    steps[target] = { slice: steps[donor].slice, muted: false };
    return true;
  };

  const opCut = (): boolean => {
    if (countCuts() >= cutCap) return false;
    const candidates = mutableSlots.filter((slot) => {
      if (steps[slot].muted) return false;
      const previousMuted = slot > 0 && steps[slot - 1].muted;
      const nextMuted = slot < sliceCount - 1 && steps[slot + 1].muted;
      return !previousMuted && !nextMuted;
    });
    const target = pick(candidates);
    if (target === undefined) return false;
    steps[target] = { ...steps[target], muted: true };
    return true;
  };

  type GeneratorOp = { name: 'swap' | 'motif' | 'shift' | 'reverse' | 'repeat' | 'cut'; weight: number; run: () => boolean };
  const ops: GeneratorOp[] = [
    { name: 'swap', weight: 0.24, run: opLocalSwap },
    { name: 'motif', weight: 0.2, run: opMotifExchange },
    { name: 'repeat', weight: 0.17, run: opRepeat },
    { name: 'shift', weight: 0.11, run: opLocalShift },
    { name: 'reverse', weight: 0.1, run: opLocalReverse },
    { name: 'cut', weight: 0.18 + amount * 0.14, run: opCut },
  ];
  const totalWeight = ops.reduce((total, op) => total + op.weight, 0);

  const tryOp = (op: GeneratorOp): boolean => {
    const before = snapshot();
    if (!op.run()) {
      restore(before);
      return false;
    }
    if (!isLegal()) {
      restore(before);
      return false;
    }
    for (let index = 0; index < steps.length; index += 1) {
      if (steps[index].slice !== before[index].slice || steps[index].muted !== before[index].muted) return true;
    }
    restore(before);
    return false;
  };

  const chooseOp = (): GeneratorOp => {
    let roll = rng() * totalWeight;
    for (const op of ops) {
      roll -= op.weight;
      if (roll <= 0) return op;
    }
    return ops[0];
  };

  // Sparse, motif-level edits; scale with the slice count but stay bounded.
  const maxEdits = Math.min(8, Math.max(1, Math.round((0.2 + amount * 1.1) * Math.sqrt(mutableSlots.length))));
  const maxAttempts = maxEdits * 14;
  let edits = 0;
  let stutters = 0;
  let attempts = 0;
  while (edits < maxEdits && attempts < maxAttempts) {
    attempts += 1;
    const op = chooseOp();
    if (op.name === 'repeat' && stutters >= stutterCap) continue;
    if (!tryOp(op)) continue;
    edits += 1;
    if (op.name === 'repeat') stutters += 1;
  }

  // Medium intensity always cuts at least one slot; high intensity cuts two.
  const minimumCuts = amount < 0.4 ? 0 : amount < 0.8 ? 1 : Math.min(2, cutCap);
  const cutOp = ops.find((op) => op.name === 'cut');
  let cutGuard = 0;
  while (cutOp && countCuts() < minimumCuts && cutGuard < 12) {
    cutGuard += 1;
    if (tryOp(cutOp)) edits += 1;
    else break;
  }

  // Never hand back the unchanged source for a non-zero intensity (sliceCount >= 3).
  const unchanged = steps.every((step, index) => step.slice === index && !step.muted);
  if (unchanged) {
    const pairRegion = regions.find((region) => region.length >= 2);
    if (pairRegion) {
      const left = pairRegion[0];
      const right = pairRegion[1];
      [steps[left], steps[right]] = [steps[right], steps[left]];
    } else if (regions.length >= 2) {
      const left = regions[0][0];
      const right = regions[1][0];
      [steps[left], steps[right]] = [steps[right], steps[left]];
    } else {
      const only = mutableSlots[0];
      steps[only] = { ...steps[only], muted: true };
    }
  }
  return steps;
}

/* ------------------------------------------------------------------ */
/* Undo / redo history for the Splice Lab plan                        */
/* ------------------------------------------------------------------ */

export const SPLICE_HISTORY_LIMIT = 50;

export interface SpliceLabSnapshot {
  plan: SpliceStep[];
  seed: number;
  intensity: number;
}

export interface SpliceHistory {
  past: SpliceLabSnapshot[];
  present: SpliceLabSnapshot;
  future: SpliceLabSnapshot[];
}

function cloneSnapshot(snapshot: SpliceLabSnapshot): SpliceLabSnapshot {
  return {
    plan: snapshot.plan.map((step) => ({ ...step })),
    seed: snapshot.seed,
    intensity: snapshot.intensity,
  };
}

export function createSpliceHistory(seed: number, intensity: number, plan: SpliceStep[]): SpliceHistory {
  return {
    past: [],
    present: cloneSnapshot({ plan, seed, intensity }),
    future: [],
  };
}

export function snapshotsEqual(left: SpliceLabSnapshot, right: SpliceLabSnapshot): boolean {
  if (left.seed !== right.seed || left.intensity !== right.intensity) return false;
  if (left.plan.length !== right.plan.length) return false;
  return left.plan.every((step, index) => step.slice === right.plan[index].slice && step.muted === right.plan[index].muted);
}

/** Record a new plan/seed/intensity snapshot. Identical edits never create a history entry. */
export function commitSpliceHistory(
  history: SpliceHistory,
  plan: SpliceStep[],
  seed: number,
  intensity: number,
  limit = SPLICE_HISTORY_LIMIT,
): SpliceHistory {
  const next = cloneSnapshot({ plan, seed, intensity });
  if (snapshotsEqual(history.present, next)) return history;
  const past = [...history.past, cloneSnapshot(history.present)];
  return {
    past: past.slice(-Math.max(1, limit)),
    present: next,
    future: [],
  };
}

export function undoSpliceHistory(history: SpliceHistory, limit = SPLICE_HISTORY_LIMIT): SpliceHistory {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: cloneSnapshot(previous),
    future: [cloneSnapshot(history.present), ...history.future].slice(0, Math.max(1, limit)),
  };
}

export function redoSpliceHistory(history: SpliceHistory, limit = SPLICE_HISTORY_LIMIT): SpliceHistory {
  if (history.future.length === 0) return history;
  const next = history.future[0];
  const past = [...history.past, cloneSnapshot(history.present)];
  return {
    past: past.slice(-Math.max(1, limit)),
    present: cloneSnapshot(next),
    future: history.future.slice(1),
  };
}

/* ------------------------------------------------------------------ */
/* Separate Splice Lab session persistence                            */
/* ------------------------------------------------------------------ */

/** Its own key, separate from the studio's `polyrhythm.studio.v4`. */
export const SPLICE_LAB_STORAGE_KEY = 'polyrhythm.spliceLab.v1';

export interface SpliceLabSession {
  version: 1;
  sourceId: string;
  sliceSize: number;
  plan: SpliceStep[];
  seed: number;
  intensity: number;
  bpm: number;
  monitorOriginal: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function serializeSpliceLabSession(session: SpliceLabSession): string {
  return JSON.stringify({
    version: 1,
    sourceId: session.sourceId,
    sliceSize: session.sliceSize,
    plan: session.plan.map((step) => ({ slice: step.slice, muted: step.muted })),
    seed: session.seed,
    intensity: session.intensity,
    bpm: session.bpm,
    monitorOriginal: session.monitorOriginal,
  });
}

/**
 * Validate a stored Splice Lab session. Anything malformed, out of range, from
 * an unknown version or pointing at a missing built-in groove/slice size is
 * rejected as a whole, so the lab simply starts clean instead of half-restoring.
 */
export function parseSpliceLabSession(raw: string | null): SpliceLabSession | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainRecord(data) || data.version !== 1) return null;
  if (typeof data.sourceId !== 'string') return null;
  const groove = getBuiltinGroove(data.sourceId);
  const meter = groove ? getBuiltinMeter(groove.meterId) : undefined;
  if (!groove || !meter) return null;
  const options = sliceSizeOptions(meter, groove);
  if (!isIntegerInRange(data.sliceSize, 1, groove.hitsByStep.length) || !options.includes(data.sliceSize)) return null;
  const total = groove.hitsByStep.length;
  if (total % data.sliceSize !== 0) return null;
  const sliceCount = total / data.sliceSize;
  if (!Array.isArray(data.plan) || data.plan.length !== sliceCount) return null;
  const plan: SpliceStep[] = [];
  for (const entry of data.plan) {
    if (!isPlainRecord(entry)) return null;
    if (!isIntegerInRange(entry.slice, 0, sliceCount - 1) || typeof entry.muted !== 'boolean') return null;
    plan.push({ slice: entry.slice, muted: entry.muted });
  }
  if (!isIntegerInRange(data.seed, 1, 999999)) return null;
  if (!isIntegerInRange(data.intensity, 0, 100)) return null;
  if (!isIntegerInRange(data.bpm, 40, 220)) return null;
  if (typeof data.monitorOriginal !== 'boolean') return null;
  return {
    version: 1,
    sourceId: data.sourceId,
    sliceSize: data.sliceSize,
    plan,
    seed: data.seed,
    intensity: data.intensity,
    bpm: data.bpm,
    monitorOriginal: data.monitorOriginal,
  };
}

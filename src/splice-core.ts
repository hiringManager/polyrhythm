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
 * Deterministic cut-and-splice generator: starts from the plain slice order and
 * applies seeded swaps, duplicates, cuts, local reversals and rotations.
 * The first slice stays as the unmuted anchor and at least 60% of slots stay audible.
 */
export function generateSplicePlan(sliceCount: number, seed: number, intensity: number): SpliceStep[] {
  const steps = identitySplicePlan(sliceCount);
  if (sliceCount <= 1) return steps;
  const amount = clamp01(intensity);
  if (amount <= 0) return steps;
  const rng = mulberry32(seed);
  const maxOps = Math.max(1, Math.round(sliceCount * (0.4 + amount * 1.25)));
  const minUnmuted = Math.max(1, Math.ceil(sliceCount * 0.6));
  const nonAnchorIndex = (): number => 1 + Math.floor(rng() * (sliceCount - 1));
  let operations = 0;
  let guard = 0;
  while (operations < maxOps && guard < maxOps * 8) {
    guard += 1;
    const roll = rng();
    if (roll < 0.3) {
      // Swap two non-anchor slots.
      const left = nonAnchorIndex();
      const right = nonAnchorIndex();
      [steps[left], steps[right]] = [steps[right], steps[left]];
      operations += 1;
    } else if (roll < 0.54) {
      // Copy an existing slice (duplicate / splice a piece elsewhere).
      const target = nonAnchorIndex();
      const donor = Math.floor(rng() * sliceCount);
      steps[target] = { slice: steps[donor].slice, muted: false };
      operations += 1;
    } else if (roll < 0.74) {
      // Cut or restore a slot, keeping the anchor and 60% floor intact.
      const target = nonAnchorIndex();
      const audible = steps.filter((step) => !step.muted).length;
      if (!steps[target].muted && audible > minUnmuted) steps[target] = { ...steps[target], muted: true };
      else if (steps[target].muted) steps[target] = { ...steps[target], muted: false };
      operations += 1;
    } else if (roll < 0.9) {
      // Reverse a short region inside the non-anchor part.
      const start = nonAnchorIndex();
      const end = Math.min(sliceCount, start + 2 + Math.floor(rng() * Math.max(1, sliceCount - start)));
      const segment = steps.slice(start, end).reverse();
      steps.splice(start, segment.length, ...segment);
      operations += 1;
    } else {
      // Rotate the non-anchor region by one slot.
      const region = steps.slice(1);
      if (rng() < 0.5) region.push(region.shift() as SpliceStep);
      else region.unshift(region.pop() as SpliceStep);
      steps.splice(1, region.length, ...region);
      operations += 1;
    }
  }
  steps[0] = { slice: 0, muted: false };
  for (let index = 1; index < steps.length && steps.filter((step) => !step.muted).length < minUnmuted; index += 1) {
    if (steps[index].muted) steps[index] = { ...steps[index], muted: false };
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

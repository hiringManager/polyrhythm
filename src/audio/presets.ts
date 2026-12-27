/* Meters, multi-bar groove library, timing helpers and validators. */

import {
  LANE_IDS,
  VOICES,
  type BeatUnit,
  type Groove,
  type GrooveHit,
  type LaneId,
  type Meter,
  type MeterDraft,
  type PolyrhythmSpec,
  type VoiceId,
} from '../types';

export const PPQN = 24;
export const LOOKAHEAD_MS = 100;
export const SCHEDULER_INTERVAL_MS = 25;
/** Maximum length of one meter bar, in 16th-note cells. */
export const MAX_METER_STEPS = 48;
/** Maximum phrase length in bars. */
export const MAX_PHRASE_BARS = 4;
export const MIN_BPM = 40;
export const MAX_BPM = 220;
/** The one default tempo. Tempo is global and only ever changed by the user. */
export const DEFAULT_BPM = 100;
/** Swing range: 50% straight, 66% triplet swing, 75% hard 16th swing. */
export const MIN_SWING = 50;
export const MAX_SWING = 75;
export const DEFAULT_SWING = 50;

/** Authored dynamics levels. Velocity only scales level/brightness — never pitch, filters or decay. */
export const VELOCITY = {
  ghost: 0.35,
  soft: 0.55,
  normal: 0.8,
  strong: 0.92,
  accent: 1,
} as const;

export const VOICE_INFO: Record<VoiceId, { label: string; lane: LaneId; glyph: string }> = {
  kick: { label: 'Kick', lane: 'kick', glyph: 'K' },
  snare: { label: 'Snare', lane: 'snare', glyph: 'S' },
  crossStick: { label: 'Cross-stick', lane: 'snare', glyph: 'X' },
  hatClosed: { label: 'Closed hi-hat', lane: 'hat', glyph: '·' },
  hatOpen: { label: 'Open hi-hat', lane: 'hat', glyph: 'O' },
  hatPedal: { label: 'Pedal hi-hat', lane: 'hat', glyph: 'p' },
  crash: { label: 'Crash', lane: 'cymbal', glyph: 'C' },
  ride: { label: 'Ride cymbal', lane: 'cymbal', glyph: 'R' },
  rideBell: { label: 'Ride bell', lane: 'cymbal', glyph: 'B' },
  highTom: { label: 'High tom', lane: 'toms', glyph: 'H' },
  lowTom: { label: 'Low tom', lane: 'toms', glyph: 'L' },
  tambourine: { label: 'Tambourine', lane: 'perc', glyph: 'T' },
  cowbell: { label: 'Cowbell', lane: 'perc', glyph: 'b' },
  clap: { label: 'Hand clap', lane: 'perc', glyph: 'c' },
};

export const LANE_INFO: Record<LaneId, { label: string; short: string; defaultVoice: VoiceId; hint: string }> = {
  kick: { label: 'Kick', short: 'Kick', defaultVoice: 'kick', hint: 'bass drum' },
  snare: { label: 'Snare', short: 'Snare', defaultVoice: 'snare', hint: 'snare · cross-stick' },
  hat: { label: 'Hi-hat', short: 'Hat', defaultVoice: 'hatClosed', hint: 'closed · open · pedal' },
  toms: { label: 'Toms', short: 'Toms', defaultVoice: 'highTom', hint: 'high · low' },
  perc: { label: 'Percussion', short: 'Perc', defaultVoice: 'tambourine', hint: 'tambourine · cowbell · clap' },
  cymbal: { label: 'Cymbal', short: 'Cymbal', defaultVoice: 'ride', hint: 'ride · bell · crash' },
};

export function isLaneId(value: unknown): value is LaneId {
  return typeof value === 'string' && (LANE_IDS as readonly string[]).includes(value);
}

export function isVoiceId(value: unknown): value is VoiceId {
  return typeof value === 'string' && (VOICES as readonly string[]).includes(value);
}

/* ------------------------------------------------------------------ */
/* Timing helpers                                                     */
/* ------------------------------------------------------------------ */

export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    [x, y] = [y, x % y];
  }
  return x || 1;
}

export function lcm(a: number, b: number): number {
  return Math.abs(Math.trunc(a) * Math.trunc(b)) / gcd(a, b);
}

/** 24-PPQN ticks per grid step. Validated meters always yield a positive integer (6 for all built-ins). */
export function stepTicks(meter: Meter): number {
  return (PPQN * 4) / (meter.beatUnit * meter.subdivision);
}

export function secondsPerTick(bpm: number): number {
  return 60 / (bpm * PPQN);
}

export function stepDurationSeconds(meter: Meter, bpm: number): number {
  return stepTicks(meter) * secondsPerTick(bpm);
}

/** Duration of a phrase of `steps` cells at the given BPM. */
export function cycleDurationSeconds(meter: Meter, bpm: number, steps: number = meter.stepsPerCycle): number {
  return steps * stepDurationSeconds(meter, bpm);
}

export function cycleQuarterBeats(meter: Meter, steps: number = meter.stepsPerCycle): number {
  return (steps * 4) / (meter.beatUnit * meter.subdivision);
}

/** Round and clamp a tempo to the single global range. */
export function clampBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) return DEFAULT_BPM;
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm)));
}

/** Round and clamp swing to the single global 50–75% range. */
export function clampSwing(swing: number): number {
  if (!Number.isFinite(swing)) return DEFAULT_SWING;
  return Math.max(MIN_SWING, Math.min(MAX_SWING, Math.round(swing)));
}

/**
 * Duration from one grid step to the next with global swing applied.
 * Steps are paired within each bar (0–1, 2–3, …): the first of the pair owns
 * `2 × step × ratio` of the pair and the second owns the rest, so every
 * two-step pair keeps its exact straight duration. Odd-length bars leave their
 * last step unswung so bar downbeats never move.
 */
export function swingGapSeconds(meter: Meter, bpm: number, swing: number, step: number): number {
  const straight = stepDurationSeconds(meter, bpm);
  const ratio = clampSwing(swing) / 100;
  const barLen = meter.stepsPerCycle;
  if (ratio <= 0.5001 || barLen <= 1) return straight;
  const local = ((step % barLen) + barLen) % barLen;
  if (local % 2 === 0) return local + 1 < barLen ? straight * 2 * ratio : straight;
  return straight * 2 * (1 - ratio);
}

/** MIDI velocity (1..127) from an authored dynamic level. */
export function midiVelocity(velocity: number): number {
  return Math.max(1, Math.min(127, Math.round(velocity * 127)));
}

export function formatNumber(value: number, digits = 2): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

/** Total cells in a groove phrase. */
export function grooveLength(groove: Pick<Groove, 'hitsByStep'>): number {
  return groove.hitsByStep.length;
}

/** Human-readable bar + group layout for the grid header. */
export function barGroupLayout(meter: Meter, bars: number): Array<{ bar: number; start: number; groups: number[]; labels: string[] }> {
  const layout: Array<{ bar: number; start: number; groups: number[]; labels: string[] }> = [];
  for (let bar = 0; bar < bars; bar += 1) {
    layout.push({
      bar: bar + 1,
      start: bar * meter.stepsPerCycle,
      groups: [...meter.groups],
      labels: meter.groups.map((group, index) => meter.groupLabels?.[index] ?? String(group / meter.subdivision)),
    });
  }
  return layout;
}

/* ------------------------------------------------------------------ */
/* Validators                                                         */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function pulseSteps(layerCount: number, totalSteps: number): number[] {
  return Array.from({ length: layerCount }, (_, index) => (index * totalSteps) / layerCount);
}

function sameNumberArray(a: unknown, b: number[]): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((value, index) => value === b[index]);
}

function validatePolyrhythm(meter: Meter): string[] {
  const poly = meter.polyrhythm;
  if (!poly) return [];
  const errors: string[] = [];
  const { a, b, lcm: L, aPulseSteps, bPulseSteps, apexSteps } = poly;
  if (!isPositiveInt(a) || !isPositiveInt(b) || a < 2 || b < 2) {
    errors.push('meter.polyrhythm.a and b must be integers of at least 2.');
    return errors;
  }
  if (L !== lcm(a, b)) errors.push('meter.polyrhythm.lcm must equal lcm(a, b).');
  if (meter.stepsPerCycle !== L) errors.push('Polyrhythm meters need stepsPerCycle === lcm(a, b).');
  if (!sameNumberArray(aPulseSteps, pulseSteps(a, L))) errors.push('meter.polyrhythm.aPulseSteps is inconsistent.');
  if (!sameNumberArray(bPulseSteps, pulseSteps(b, L))) errors.push('meter.polyrhythm.bPulseSteps is inconsistent.');
  const expectedApex = aPulseSteps.filter((step) => bPulseSteps.includes(step));
  if (!sameNumberArray(apexSteps, expectedApex)) errors.push('meter.polyrhythm.apexSteps must list every coincidence.');
  return errors;
}

export function validateMeter(meter: Meter): string[] {
  const errors: string[] = [];
  if (!isRecord(meter)) return ['meter must be an object.'];
  if (typeof meter.id !== 'string' || meter.id.trim() === '') errors.push('meter.id cannot be empty.');
  if (typeof meter.name !== 'string' || meter.name.trim() === '') errors.push('meter.name cannot be empty.');
  if (![4, 8, 16].includes(meter.beatUnit)) errors.push('meter.beatUnit must be 4, 8 or 16.');
  if (!isPositiveInt(meter.subdivision)) errors.push('meter.subdivision must be a positive integer.');
  if (!Array.isArray(meter.groups) || meter.groups.length === 0 || meter.groups.some((group) => !isPositiveInt(group))) {
    errors.push('meter.groups must be a non-empty array of positive integers.');
  }
  if (!isPositiveInt(meter.stepsPerCycle)) errors.push('meter.stepsPerCycle must be a positive integer.');
  if (Array.isArray(meter.groups)) {
    const sum = meter.groups.reduce((total, group) => total + (Number.isFinite(group) ? group : 0), 0);
    if (sum !== meter.stepsPerCycle) errors.push('sum(groups) must equal stepsPerCycle.');
    if (meter.stepsPerCycle > MAX_METER_STEPS) errors.push(`stepsPerCycle must be ${MAX_METER_STEPS} or fewer.`);
    if ([4, 8, 16].includes(meter.beatUnit) && isPositiveInt(meter.subdivision)) {
      const ticks = (PPQN * 4) / (meter.beatUnit * meter.subdivision);
      if (!Number.isInteger(ticks) || ticks <= 0) errors.push('meter must yield a whole positive number of 24-PPQN ticks per step.');
      // Polyrhythm meters use A-layer pulse spacing as their groups, which need not align to the grid subdivision.
      if (!meter.polyrhythm && meter.groups.some((group) => Number.isInteger(group) && group > 0 && group % meter.subdivision !== 0)) {
        errors.push('every group must contain a whole number of pulses.');
      }
    }
  }
  errors.push(...validatePolyrhythm(meter));
  return errors;
}

export function validateGroove(groove: Groove, meter: Meter): string[] {
  const errors: string[] = [];
  if (!isRecord(groove)) return ['groove must be an object.'];
  if (typeof groove.id !== 'string' || groove.id.trim() === '') errors.push('groove.id cannot be empty.');
  if (typeof groove.name !== 'string' || groove.name.trim() === '') errors.push('groove.name cannot be empty.');
  if (groove.meterId !== meter.id) errors.push('groove.meterId must match the meter id.');
  if (!isPositiveInt(groove.bars) || groove.bars > MAX_PHRASE_BARS) errors.push(`groove.bars must be an integer between 1 and ${MAX_PHRASE_BARS}.`);
  const expectedSteps = meter.stepsPerCycle * (isPositiveInt(groove.bars) ? groove.bars : 1);
  if (!Array.isArray(groove.hitsByStep) || groove.hitsByStep.length !== expectedSteps) {
    errors.push(`groove.hitsByStep must contain ${expectedSteps} steps (${meter.stepsPerCycle} per bar × ${groove.bars} bars).`);
    return errors;
  }
  groove.hitsByStep.forEach((hits, step) => {
    if (!Array.isArray(hits)) {
      errors.push(`hitsByStep[${step}] must be an array.`);
      return;
    }
    const lanesUsed = new Set<LaneId>();
    hits.forEach((hit, index) => {
      if (!isRecord(hit)) {
        errors.push(`Hit ${index + 1} at step ${step + 1} is not an object.`);
        return;
      }
      if (!isLaneId(hit.lane)) errors.push(`Step ${step + 1} hit ${index + 1} has an invalid lane.`);
      if (!isVoiceId(hit.voice)) {
        errors.push(`Step ${step + 1} hit ${index + 1} has an invalid voice.`);
      } else if (isLaneId(hit.lane) && VOICE_INFO[hit.voice].lane !== hit.lane) {
        errors.push(`Step ${step + 1}: voice "${hit.voice}" belongs to lane "${VOICE_INFO[hit.voice].lane}", not "${hit.lane}".`);
      }
      if (typeof hit.velocity !== 'number' || !Number.isFinite(hit.velocity) || hit.velocity < 0.05 || hit.velocity > 1) {
        errors.push(`Step ${step + 1} hit ${index + 1} has a velocity outside 0.05..1.`);
      }
      if (isLaneId(hit.lane)) {
        if (lanesUsed.has(hit.lane)) errors.push(`Step ${step + 1} has more than one "${hit.lane}" hit.`);
        lanesUsed.add(hit.lane);
      }
    });
  });
  if (!Array.isArray(groove.lanes) || groove.lanes.length === 0) {
    errors.push('groove.lanes must be a non-empty array.');
  } else {
    if (groove.lanes.some((lane) => !isLaneId(lane))) errors.push('groove.lanes contains an invalid lane.');
    if (new Set(groove.lanes).size !== groove.lanes.length) errors.push('groove.lanes contains duplicates.');
    const ordered = [...groove.lanes].sort((left, right) => LANE_IDS.indexOf(left) - LANE_IDS.indexOf(right));
    if (ordered.some((lane, index) => lane !== groove.lanes[index])) errors.push('groove.lanes is not in display order.');
    for (const hits of groove.hitsByStep) {
      if (!Array.isArray(hits)) continue;
      for (const hit of hits) {
        if (isRecord(hit) && isLaneId(hit.lane) && !groove.lanes.includes(hit.lane)) {
          errors.push(`Lane "${hit.lane}" has hits but is missing from groove.lanes.`);
        }
      }
    }
  }
  return errors;
}

export function validatePattern(meter: Meter, groove: Groove): string[] {
  return [...validateMeter(meter), ...validateGroove(groove, meter)];
}

/* ------------------------------------------------------------------ */
/* Polyrhythm construction                                            */
/* ------------------------------------------------------------------ */

const POLY_SUBDIVISION_PREFERENCE = [4, 6, 3, 2, 1] as const;

export function choosePolySubdivision(totalSteps: number): number {
  for (const candidate of POLY_SUBDIVISION_PREFERENCE) {
    if (totalSteps % candidate === 0) return candidate;
  }
  return 1;
}

export function isRatioAllowed(a: number, b: number): boolean {
  return Number.isInteger(a) && Number.isInteger(b) && a >= 2 && a <= 8 && b >= 2 && b <= 8 && lcm(a, b) <= 30;
}

export const RATIO_OPTIONS: Array<{ a: number; b: number; lcm: number; label: string }> = [
  [2, 3], [3, 2], [3, 4], [4, 3], [2, 5], [5, 2], [3, 5], [5, 3],
  [4, 5], [5, 4], [2, 7], [7, 2], [3, 7], [7, 3], [4, 7], [7, 4], [5, 6], [6, 5],
].map(([a, b]) => {
  const l = lcm(a, b);
  return { a, b, lcm: l, label: `${a}:${b} · ${l} steps` };
});

export function makePolyrhythmMeter(a: number, b: number): Meter {
  const A = Math.trunc(a);
  const B = Math.trunc(b);
  if (!isRatioAllowed(A, B)) {
    throw new Error('Polyrhythm ratios need whole A and B between 2 and 8 with lcm(A, B) ≤ 30.');
  }
  const L = lcm(A, B);
  const aPulseSteps = pulseSteps(A, L);
  const bPulseSteps = pulseSteps(B, L);
  const apexSteps = aPulseSteps.filter((step) => bPulseSteps.includes(step));
  const subdivision = choosePolySubdivision(L);
  const poly: PolyrhythmSpec = { a: A, b: B, lcm: L, aPulseSteps, bPulseSteps, apexSteps };
  return {
    id: `poly-${A}-${B}`,
    name: `Polyrhythm ${A}:${B}`,
    stepsPerCycle: L,
    subdivision,
    beatUnit: 4,
    groups: Array.from({ length: A }, () => L / A),
    polyrhythm: poly,
    metricLabel: `${A}:${B}`,
    groupLabels: Array.from({ length: A }, (_, index) => `A${index + 1}`),
    description: `${A} evenly spaced pulses against ${B} over the least common multiple of ${L} steps. Coincidences: ${apexSteps.map((step) => step + 1).join(', ')}.`,
    builtin: false,
  };
}

export function makePolyrhythmGroove(meter: Meter): Groove {
  if (!meter.polyrhythm) throw new Error('A polyrhythm meter is required to generate a polyrhythm groove.');
  const { a, b, aPulseSteps, bPulseSteps, apexSteps } = meter.polyrhythm;
  const grid = emptyGrid(meter.stepsPerCycle);
  const kickSteps = new Set(aPulseSteps);
  const snareSteps = bPulseSteps.filter((step) => !kickSteps.has(step));
  for (const step of aPulseSteps) {
    addHit(grid, step, 'kick', 'kick', apexSteps.includes(step) ? 1 : 0.86);
  }
  for (const step of snareSteps) addHit(grid, step, 'snare', 'snare', 0.9);
  for (const step of apexSteps) addHit(grid, step, 'cymbal', 'rideBell', 0.62);
  const subdivision = meter.subdivision;
  const apexSet = new Set(apexSteps);
  for (let step = 0; step < meter.stepsPerCycle; step += 1) {
    // The ride bell replaces the closed hat on coincidences so the two cymbals never double.
    if (apexSet.has(step)) continue;
    if (step % subdivision === 0) addHit(grid, step, 'hat', 'hatClosed', step === 0 ? 0.62 : 0.52);
    else if (subdivision >= 2 && step % subdivision === Math.floor(subdivision / 2)) {
      addHit(grid, step, 'hat', 'hatClosed', VELOCITY.ghost);
    }
  }
  return {
    id: `poly-${a}-${b}-groove`,
    meterId: meter.id,
    name: `${a}:${b} Polyrhythm`,
    style: 'Polyrhythm etude',
    description: `Kick plays the ${a}-pulse layer, snare answers with the ${b}-pulse layer, and the ride bell marks each coincidence. Ghost hats fill the gaps.`,
    counting: `Kick on A pulses ${aPulseSteps.map((step) => step + 1).join(', ')} · Snare on B pulses ${bPulseSteps.filter((step) => !kickSteps.has(step)).map((step) => step + 1).join(', ')} · Ride bell on ${apexSteps.map((step) => step + 1).join(', ')}.`,
    bars: 1,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
    builtin: false,
  };
}

/* ------------------------------------------------------------------ */
/* Groove construction helpers                                        */
/* ------------------------------------------------------------------ */

type Grid = GrooveHit[][];

function emptyGrid(steps: number): Grid {
  return Array.from({ length: steps }, () => []);
}

function addHit(grid: Grid, step: number, lane: LaneId, voice: VoiceId, velocity: number): void {
  if (!grid[step]) throw new Error(`Step ${step} is outside the groove grid.`);
  grid[step].push({ lane, voice, velocity });
}

function put(grid: Grid, step: number, lane: LaneId, voice: VoiceId, velocity: number): void {
  // Replace an existing hit in the same lane so authoring helpers can never create duplicates.
  const existing = grid[step]?.findIndex((hit) => hit.lane === lane) ?? -1;
  if (existing >= 0) grid[step].splice(existing, 1);
  addHit(grid, step, lane, voice, velocity);
}

function k(grid: Grid, step: number, velocity: number = VELOCITY.normal + 0.05): void {
  put(grid, step, 'kick', 'kick', velocity);
}

function sn(grid: Grid, step: number, velocity: number = 0.9): void {
  put(grid, step, 'snare', 'snare', velocity);
}

function gsn(grid: Grid, ...steps: number[]): void {
  for (const step of steps) put(grid, step, 'snare', 'snare', VELOCITY.ghost);
}

/** Ride-bell accent replacing the closed hat at that step (callers pass skipClosed for the hat slice). */
function bell(grid: Grid, ...steps: number[]): void {
  for (const step of steps) put(grid, step, 'cymbal', 'rideBell', 0.64);
}

function tomH(grid: Grid, step: number, velocity = 0.82): void {
  put(grid, step, 'toms', 'highTom', velocity);
}

function tomL(grid: Grid, step: number, velocity = 0.86): void {
  put(grid, step, 'toms', 'lowTom', velocity);
}

/**
 * Eighth-note hats across a slice of a bar: closed hats on every even cell
 * (beats slightly louder than off-beats), ghost 16ths on odd cells, optional
 * open hats that replace the closed hat and suppress the ghost right after them.
 * `open`, `ghost` and `skipClosed` use positions local to the slice.
 */
function driveHats(
  grid: Grid,
  start: number,
  len: number,
  options: { open?: number[]; ghost?: number[]; skipClosed?: number[] } = {},
): void {
  const open = new Set(options.open ?? []);
  const skipClosed = new Set(options.skipClosed ?? []);
  const ghost = options.ghost ?? Array.from({ length: Math.floor(len / 2) }, (_, index) => index * 2 + 1);
  for (let local = 0; local < len; local += 2) {
    if (skipClosed.has(local)) continue;
    if (open.has(local)) put(grid, start + local, 'hat', 'hatOpen', 0.68);
    else put(grid, start + local, 'hat', 'hatClosed', local % 4 === 0 ? 0.66 : 0.5);
  }
  for (const local of ghost) {
    if (local >= len || skipClosed.has(local)) continue;
    if ([...open].some((openAt) => local === openAt + 1)) continue;
    put(grid, start + local, 'hat', 'hatClosed', VELOCITY.ghost - 0.03);
  }
}

interface GrooveSpec {
  id: string;
  meterId: string;
  name: string;
  style: string;
  description: string;
  counting: string;
  bars: number;
  lanes: LaneId[];
}

function defineGroove(grid: Grid, spec: GrooveSpec): Groove {
  return {
    id: spec.id,
    meterId: spec.meterId,
    name: spec.name,
    style: spec.style,
    description: spec.description,
    counting: spec.counting,
    bars: spec.bars,
    hitsByStep: grid,
    lanes: [...spec.lanes],
    builtin: true,
  };
}

/* ------------------------------------------------------------------ */
/* Built-in meters                                                    */
/* ------------------------------------------------------------------ */

function defineMeter(spec: {
  id: string;
  name: string;
  beatUnit: BeatUnit;
  subdivision: number;
  groups: number[];
  metricLabel: string;
  groupLabels?: string[];
  description: string;
}): Meter {
  return {
    id: spec.id,
    name: spec.name,
    stepsPerCycle: spec.groups.reduce((total, group) => total + group, 0),
    subdivision: spec.subdivision,
    beatUnit: spec.beatUnit,
    groups: [...spec.groups],
    metricLabel: spec.metricLabel,
    groupLabels: spec.groupLabels ?? spec.groups.map((group) => String(group / spec.subdivision)),
    description: spec.description,
    builtin: true,
  };
}

const Q = 4; // 16th-note cells per quarter-note pulse
const E = 2; // 16th-note cells per eighth-note pulse

export const BUILTIN_METERS: Meter[] = [
  defineMeter({
    id: 'meter-44', name: '4/4 — Common time', beatUnit: 4, subdivision: Q, groups: [4, 4, 4, 4],
    metricLabel: '4/4', groupLabels: ['1', '2', '3', '4'],
    description: 'Four quarter-note beats of four 16th cells each. Home base for rock, fusion and prog grooves.',
  }),
  defineMeter({
    id: 'meter-34', name: '3/4 — Waltz & prog', beatUnit: 4, subdivision: Q, groups: [4, 4, 4],
    metricLabel: '3/4', groupLabels: ['1', '2', '3'],
    description: 'Three quarter-note beats of four 16th cells each.',
  }),
  defineMeter({
    id: 'meter-24', name: '2/4 — Compact drive', beatUnit: 4, subdivision: Q, groups: [4, 4],
    metricLabel: '2/4', groupLabels: ['1', '2'],
    description: 'Two quarter-note beats of four 16th cells each. A short, punchy cycle.',
  }),
  defineMeter({
    id: 'meter-54', name: '5/4 — 3+2', beatUnit: 4, subdivision: Q, groups: [12, 8],
    metricLabel: '3+2', groupLabels: ['3', '2'],
    description: 'Five quarter-note pulses grouped 3+2 (12 + 8 sixteenth cells).',
  }),
  defineMeter({
    id: 'meter-54-23', name: '5/4 — 2+3', beatUnit: 4, subdivision: Q, groups: [8, 12],
    metricLabel: '2+3', groupLabels: ['2', '3'],
    description: 'Five quarter-note pulses grouped 2+3 (8 + 12 sixteenth cells).',
  }),
  defineMeter({
    id: 'meter-64', name: '6/4 — 3+3', beatUnit: 4, subdivision: Q, groups: [12, 12],
    metricLabel: '3+3', groupLabels: ['3', '3'],
    description: 'Six quarter-note pulses grouped 3+3 (two three-beat arcs).',
  }),
  defineMeter({
    id: 'meter-74', name: '7/4 — 4+3', beatUnit: 4, subdivision: Q, groups: [16, 12],
    metricLabel: '4+3', groupLabels: ['4', '3'],
    description: 'Seven quarter-note pulses grouped 4+3. A broad, rolling prog canvas.',
  }),
  defineMeter({
    id: 'meter-94', name: '9/4 — 3+3+3', beatUnit: 4, subdivision: Q, groups: [12, 12, 12],
    metricLabel: '3+3+3', groupLabels: ['3', '3', '3'],
    description: 'Nine quarter-note pulses grouped 3+3+3. Slow, cinematic and heavy.',
  }),
  defineMeter({
    id: 'meter-58', name: '5/8 — 2+3', beatUnit: 8, subdivision: E, groups: [4, 6],
    metricLabel: '2+3', groupLabels: ['2', '3'],
    description: 'Five eighth-note pulses grouped 2+3.',
  }),
  defineMeter({
    id: 'meter-68', name: '6/8 — 3+3', beatUnit: 8, subdivision: E, groups: [6, 6],
    metricLabel: '3+3', groupLabels: ['3', '3'],
    description: 'Six eighth-note pulses grouped 3+3: two dotted-quarter beats.',
  }),
  defineMeter({
    id: 'meter-78', name: '7/8 — 2+2+3', beatUnit: 8, subdivision: E, groups: [4, 4, 6],
    metricLabel: '2+2+3', groupLabels: ['2', '2', '3'],
    description: 'Seven eighth-note pulses grouped 2+2+3. The classic odd-meter prog grouping.',
  }),
  defineMeter({
    id: 'meter-78-322', name: '7/8 — 3+2+2', beatUnit: 8, subdivision: E, groups: [6, 4, 4],
    metricLabel: '3+2+2', groupLabels: ['3', '2', '2'],
    description: 'Seven eighth-note pulses grouped 3+2+2. A limping, off-kilter 7.',
  }),
  defineMeter({
    id: 'meter-98', name: '9/8 — 3+3+3', beatUnit: 8, subdivision: E, groups: [6, 6, 6],
    metricLabel: '3+3+3', groupLabels: ['3', '3', '3'],
    description: 'Nine eighth-note pulses grouped 3+3+3: three dotted-quarter beats.',
  }),
  defineMeter({
    id: 'meter-118', name: '11/8 — 3+3+3+2', beatUnit: 8, subdivision: E, groups: [6, 6, 6, 4],
    metricLabel: '3+3+3+2', groupLabels: ['3', '3', '3', '2'],
    description: 'Eleven eighth-note pulses grouped 3+3+3+2. A prog favourite.',
  }),
  defineMeter({
    id: 'meter-128', name: '12/8 — 3+3+3+3', beatUnit: 8, subdivision: E, groups: [6, 6, 6, 6],
    metricLabel: '3+3+3+3', groupLabels: ['3', '3', '3', '3'],
    description: 'Twelve eighth-note pulses grouped 3+3+3+3: four dotted-quarter beats.',
  }),
  defineMeter({
    id: 'meter-138', name: '13/8 — 3+3+3+4', beatUnit: 8, subdivision: E, groups: [6, 6, 6, 8],
    metricLabel: '3+3+3+4', groupLabels: ['3', '3', '3', '4'],
    description: 'Thirteen eighth-note pulses grouped 3+3+3+4.',
  }),
  defineMeter({
    id: 'meter-158', name: '15/8 — 3+3+3+3+3', beatUnit: 8, subdivision: E, groups: [6, 6, 6, 6, 6],
    metricLabel: '3+3+3+3+3', groupLabels: ['3', '3', '3', '3', '3'],
    description: 'Fifteen eighth-note pulses grouped into five dotted-quarter beats.',
  }),
  defineMeter({
    id: 'meter-516', name: '5/16 — 2+3', beatUnit: 16, subdivision: 1, groups: [2, 3],
    metricLabel: '2+3', groupLabels: ['2', '3'],
    description: 'Five sixteenth-note pulses grouped 2+3. A quick riff cell.',
  }),
  defineMeter({
    id: 'meter-716', name: '7/16 — 2+2+3', beatUnit: 16, subdivision: 1, groups: [2, 2, 3],
    metricLabel: '2+2+3', groupLabels: ['2', '2', '3'],
    description: 'Seven sixteenth-note pulses grouped 2+2+3.',
  }),
  defineMeter({
    id: 'meter-916', name: '9/16 — 3+3+3', beatUnit: 16, subdivision: 1, groups: [3, 3, 3],
    metricLabel: '3+3+3', groupLabels: ['3', '3', '3'],
    description: 'Nine sixteenth-note pulses grouped 3+3+3.',
  }),
  defineMeter({
    id: 'meter-1116', name: '11/16 — 3+3+3+2', beatUnit: 16, subdivision: 1, groups: [3, 3, 3, 2],
    metricLabel: '3+3+3+2', groupLabels: ['3', '3', '3', '2'],
    description: 'Eleven sixteenth-note pulses grouped 3+3+3+2.',
  }),
  defineMeter({
    id: 'meter-1316', name: '13/16 — 3+3+3+4', beatUnit: 16, subdivision: 1, groups: [3, 3, 3, 4],
    metricLabel: '3+3+3+4', groupLabels: ['3', '3', '3', '4'],
    description: 'Thirteen sixteenth-note pulses grouped 3+3+3+4.',
  }),
  defineMeter({
    id: 'meter-1516', name: '15/16 — 4+4+4+3', beatUnit: 16, subdivision: 1, groups: [4, 4, 4, 3],
    metricLabel: '4+4+4+3', groupLabels: ['4', '4', '4', '3'],
    description: 'Fifteen sixteenth-note pulses grouped 4+4+4+3.',
  }),
  defineMeter({
    id: 'meter-1716', name: '17/16 — 4+4+4+5', beatUnit: 16, subdivision: 1, groups: [4, 4, 4, 5],
    metricLabel: '4+4+4+5', groupLabels: ['4', '4', '4', '5'],
    description: 'Seventeen sixteenth-note pulses grouped 4+4+4+5.',
  }),
  {
    id: 'meter-poly-34',
    name: '3:4 — Polyrhythm',
    stepsPerCycle: 12,
    subdivision: 4,
    beatUnit: 4,
    groups: [4, 4, 4],
    polyrhythm: { a: 3, b: 4, lcm: 12, aPulseSteps: [0, 4, 8], bPulseSteps: [0, 3, 6, 9], apexSteps: [0] },
    metricLabel: '3:4',
    groupLabels: ['A1', 'A2', 'A3'],
    description: 'Three evenly spaced pulses (steps 1, 5, 9) against four (steps 1, 4, 7, 10) over 12 cells.',
    builtin: true,
  },
];

/* ------------------------------------------------------------------ */
/* Built-in grooves: two-bar fusion & prog phrases with fills         */
/* ------------------------------------------------------------------ */

function makeFusion44Pocket(): Groove {
  const grid = emptyGrid(32);
  // Bar 1: 1, 2&, 3& kick with the 2-and-4 backbeat; 8th hats with ghost 16ths; bell on 3 replaces the hat.
  k(grid, 0, 1); k(grid, 6, 0.85); k(grid, 10, 0.85);
  sn(grid, 4, 0.9); sn(grid, 12, 0.95); gsn(grid, 7, 9, 15);
  driveHats(grid, 0, 16, { skipClosed: [8] }); bell(grid, 8);
  // Bar 2: same pocket with a 4e snare, 4& high tom, 4a low tom fill.
  k(grid, 16, 1); k(grid, 22, 0.85); k(grid, 26, 0.85);
  sn(grid, 20, 0.9); sn(grid, 28, 0.95); gsn(grid, 23, 25);
  driveHats(grid, 16, 16, { ghost: [1, 3, 5, 7, 9, 11, 13], skipClosed: [8, 14] });
  sn(grid, 29, VELOCITY.soft); tomH(grid, 30, 0.8); tomL(grid, 31, 0.86);
  bell(grid, 24);
  return defineGroove(grid, {
    id: 'fusion-44-pocket', meterId: 'meter-44', name: '4/4 Fusion Pocket', style: 'Fusion · Funk', bars: 2,
    description: 'A busy two-bar fusion pocket: syncopated kick, backbeat on 2 and 4, ghost-note snares and 8th-note hats with ghost 16ths. Bar 2 ends with a snare–tom fill.',
    counting: 'Bar 1: Kick 1, 2&, 3& · Snare 2, 4 · Ghost snares 2a, 3e, 4a · Ride bell on 3. Bar 2: same pocket with ghost snares 2a, 3e, then 4e soft snare, 4& high tom, 4a low tom as the fill · Ride bell on 3.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg44Drive(): Groove {
  const grid = emptyGrid(32);
  // 3+3+2 kick hemiola (1, 2&, 4) against the 2-and-4 backbeat; bell on 3 replaces the closed hat there.
  k(grid, 0, 1); k(grid, 6, 0.9); k(grid, 12, 0.9);
  sn(grid, 4, 0.9); sn(grid, 12, 0.95);
  driveHats(grid, 0, 16, { skipClosed: [8] }); bell(grid, 8);
  k(grid, 16, 1); k(grid, 22, 0.9); k(grid, 28, 0.9);
  sn(grid, 20, 0.9); sn(grid, 28, 0.95); gsn(grid, 17, 19);
  driveHats(grid, 16, 16, { ghost: [1, 3, 5, 7, 9, 11, 13], skipClosed: [8, 14] });
  sn(grid, 29, VELOCITY.soft); tomH(grid, 30, 0.82); tomL(grid, 31, 0.88);
  bell(grid, 24);
  return defineGroove(grid, {
    id: 'prog-44-drive', meterId: 'meter-44', name: '4/4 Prog Rock Drive', style: 'Prog rock · Hemiola', bars: 2,
    description: 'A driving prog groove built on a 3+3+2 kick hemiola (1, 2&, 4) against the 2-and-4 backbeat, with 8th hats, ghost 16ths and ride-bell punctuation on 3. Bar 2 closes with a snare and tom fill.',
    counting: 'Bar 1: Kick 1, 2&, 4 · Snare 2, 4 · 8th hats with 16th ghost hats · Ride bell on 3. Bar 2: same drive with ghost-snare pickups on 1e and 1a, then 4e soft snare, 4& high tom, 4a low tom as the fill · Ride bell on 3.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg44HalfTime(): Groove {
  const grid = emptyGrid(32);
  // Half-time: snare backbeat on 3 with the kick churning through 1, 2& and 3&.
  k(grid, 0, 1); k(grid, 6, 0.85); k(grid, 10, 0.85);
  sn(grid, 8, 0.95); gsn(grid, 3, 11, 15);
  driveHats(grid, 0, 16, { skipClosed: [8] }); bell(grid, 8);
  k(grid, 16, 1); k(grid, 22, 0.85); k(grid, 26, 0.85);
  sn(grid, 24, 0.95); gsn(grid, 19, 27, 29);
  driveHats(grid, 16, 16, { ghost: [1, 3, 5, 7, 9, 11], skipClosed: [8, 14] });
  tomH(grid, 30, 0.82); tomL(grid, 31, 0.88);
  bell(grid, 24);
  return defineGroove(grid, {
    id: 'prog-44-half-time', meterId: 'meter-44', name: '4/4 Prog Half-Time', style: 'Prog rock · Half-time', bars: 2,
    description: 'A roomy half-time prog groove: the snare backbeat lands on beat 3 while the kick churns through 1, 2& and 3&, with 8th hats, ghost 16ths and a ride bell on 3. Bar 2 ends with a high/low tom pickup.',
    counting: 'Bar 1: Kick 1, 2&, 3& · Snare 3 · Ghost snares 1a, 3a, 4a · 8th hats with 16th ghost hats · Ride bell on 3. Bar 2: same feel with ghost snares 1a, 3a, 4e, then 4& high tom and 4a low tom lead back to bar 1 · Ride bell on 3.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg34Waltz(): Groove {
  const grid = emptyGrid(24);
  k(grid, 0, 1); k(grid, 8, 0.85); k(grid, 10, 0.8);
  sn(grid, 4, 0.9); gsn(grid, 7, 11);
  driveHats(grid, 0, 12, { skipClosed: [4] }); bell(grid, 4);
  k(grid, 12, 1); k(grid, 20, 0.85);
  sn(grid, 16, 0.9); gsn(grid, 19, 21);
  driveHats(grid, 12, 12, { ghost: [1, 3, 5, 7], skipClosed: [4, 8, 10] });
  tomH(grid, 22, 0.82); tomL(grid, 23, 0.88);
  bell(grid, 16);
  return defineGroove(grid, {
    id: 'prog-34-waltz', meterId: 'meter-34', name: '3/4 Prog Waltz Drive', style: 'Prog rock · 3/4', bars: 2,
    description: 'A waltz with a rock engine: kick on 1 and 3 with a push on 3&, backbeat snare on 2, 8th-note hats with ghost 16ths and a ride bell on 2. Bar 2 leaves the last beat to a snare–tom fill.',
    counting: 'Bar 1: Kick 1, 3, 3& · Snare 2 · Ghost snares 2a, 3a · Ride bell on 2. Bar 2: Kick 1, 3 · Snare 2 · Ghost snares 2a, 3e · Fill 3& high tom, 3a low tom · Ride bell on 2.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeFusion24Drive(): Groove {
  const grid = emptyGrid(16);
  k(grid, 0, 1); k(grid, 3, 0.8); k(grid, 6, 0.85);
  sn(grid, 4, 0.9); gsn(grid, 7);
  driveHats(grid, 0, 8, { skipClosed: [0] }); bell(grid, 0);
  k(grid, 8, 1); k(grid, 11, 0.8); k(grid, 14, 0.85);
  sn(grid, 12, 0.9); gsn(grid, 13);
  driveHats(grid, 8, 8, { ghost: [1, 3, 5], skipClosed: [0, 6] }); bell(grid, 8);
  tomL(grid, 15, 0.86);
  return defineGroove(grid, {
    id: 'fusion-24-drive', meterId: 'meter-24', name: '2/4 Fusion Drive', style: 'Fusion · 2/4', bars: 2,
    description: 'A short, punchy two-bar fusion cell: syncopated kick, backbeat on 2, ghost-snare pickups, a ride bell on 1 and a low-tom push at the end of bar 2.',
    counting: 'Both bars: Kick 1, 1a, 2& · Snare 2 · Ride bell on 1 · 8th hats with 16th ghost hats. Bar 1 adds a ghost snare on 2a; bar 2 adds a ghost snare on 2e and a low tom on 2a.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg54Drive32(): Groove {
  const grid = emptyGrid(40);
  // 3+2: kick-snare-kick over the 3-group, kick-snare over the 2-group; bell on pulse 4.
  k(grid, 0, 1); k(grid, 8, 0.85); k(grid, 12, 0.9);
  sn(grid, 4, 0.9); sn(grid, 16, 0.95); gsn(grid, 11);
  driveHats(grid, 0, 20, { open: [14], skipClosed: [12] }); bell(grid, 12);
  k(grid, 20, 1); k(grid, 28, 0.85); k(grid, 32, 0.9);
  sn(grid, 24, 0.9); sn(grid, 36, 0.95); gsn(grid, 31);
  driveHats(grid, 20, 20, { open: [10], ghost: [1, 3, 5, 7, 9, 11, 13, 15], skipClosed: [12, 18] }); bell(grid, 32);
  sn(grid, 37, VELOCITY.soft); tomH(grid, 38, 0.82); tomL(grid, 39, 0.88);
  return defineGroove(grid, {
    id: 'prog-54-drive-32', meterId: 'meter-54', name: '5/4 Prog Drive (3+2)', style: 'Prog rock · 5/4', bars: 2,
    description: 'A 3+2 prog groove: the 3-group moves kick–snare–kick and the 2-group answers kick–snare. The ride bell marks pulse 4, open hats lift the last 16th before the next group (4& in bar 1, 3& in bar 2), and bar 2 ends with a 16th-note fill across pulse 5.',
    counting: 'Bar 1: Kick 1, 3, 4 · Snare 2, 5 · Ghost snare 3a · Ride bell on 4 · Open hat 4&. Bar 2: Kick 1, 3, 4 · Snare 2, 5 · Ghost snare 3a · Ride bell on 4 · Open hat 3& · Fill 5e soft snare, 5& high tom, 5a low tom.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeFusion54Turn23(): Groove {
  const grid = emptyGrid(40);
  // 2+3: kick on both group starts plus a 4& push; bell marks the 3-group start on pulse 3.
  k(grid, 0, 1); k(grid, 8, 0.85); k(grid, 14, 0.85);
  sn(grid, 4, 0.9); sn(grid, 16, 0.95); gsn(grid, 7, 11, 19);
  driveHats(grid, 0, 20, { open: [18], skipClosed: [8] }); bell(grid, 8);
  k(grid, 20, 1); k(grid, 28, 0.85); k(grid, 34, 0.85);
  sn(grid, 24, 0.9); sn(grid, 36, 0.95); gsn(grid, 27, 31);
  driveHats(grid, 20, 20, { ghost: [1, 3, 5, 7, 9, 11, 13, 15], skipClosed: [8, 18] }); bell(grid, 28);
  sn(grid, 37, VELOCITY.soft); tomH(grid, 38, 0.82); tomL(grid, 39, 0.88);
  return defineGroove(grid, {
    id: 'fusion-54-turn-23', meterId: 'meter-54-23', name: '5/4 Fusion Turnaround (2+3)', style: 'Fusion · 5/4', bars: 2,
    description: 'The 2+3 side of 5/4: kick hits both group starts (1 and 3) and pushes on 4&, snare answers on 2 and 5, ghost snares tuck into 2a, 3a and 5a, and a ride bell marks the 3-group start. Bar 2 ends with a 5e–5a fill.',
    counting: 'Bar 1: Kick 1, 3, 4& · Snare 2, 5 · Ghost snares 2a, 3a, 5a · Ride bell on 3 · Open hat 5&. Bar 2: Kick 1, 3, 4& · Snare 2, 5 · Ghost snares 2a, 3a · Ride bell on 3 · Fill 5e soft snare, 5& high tom, 5a low tom.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg64Gallop(): Groove {
  const grid = emptyGrid(48);
  k(grid, 0, 1); k(grid, 8, 0.85); k(grid, 12, 0.9); k(grid, 20, 0.85);
  sn(grid, 4, 0.9); sn(grid, 16, 0.95); gsn(grid, 7, 11, 19, 23);
  driveHats(grid, 0, 24, { skipClosed: [12] }); bell(grid, 12);
  k(grid, 24, 1); k(grid, 32, 0.85); k(grid, 36, 0.9);
  sn(grid, 28, 0.9); sn(grid, 40, 0.95); gsn(grid, 31, 35, 39);
  driveHats(grid, 24, 24, { ghost: [1, 3, 5, 7, 9, 11, 13, 15, 17], skipClosed: [12, 18, 20, 22] });
  tomH(grid, 42, 0.82); tomH(grid, 43, 0.8); tomL(grid, 44, 0.85); tomL(grid, 45, 0.86); sn(grid, 46, 0.86); sn(grid, 47, 0.95);
  bell(grid, 36);
  return defineGroove(grid, {
    id: 'prog-64-gallop', meterId: 'meter-64', name: '6/4 Prog Gallop (3+3)', style: 'Prog rock · 6/4', bars: 2,
    description: 'Two three-beat arcs per bar with a galloping kick and a ride bell on beat 4. Bar 2 gives the last three 8th-note pulses to a tom and snare fill.',
    counting: 'Bar 1: Kick 1, 3, 4, 6 · Snare 2, 5 · Ghost snares 2a, 3a, 5a, 6a · Ride bell on 4. Bar 2: Kick 1, 3, 4 · Snare 2, 5 · Ghost snares 2a, 3a, 4a · Ride bell on 4 · Fill 5&–6a with high toms, low toms and two snares.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg74Drive(): Groove {
  const grid = emptyGrid(56);
  k(grid, 0, 1); k(grid, 8, 0.85); k(grid, 16, 0.9); k(grid, 22, 0.85);
  sn(grid, 4, 0.9); sn(grid, 20, 0.95); gsn(grid, 15, 27);
  driveHats(grid, 0, 28, { open: [26], skipClosed: [16] }); bell(grid, 16);
  k(grid, 28, 1); k(grid, 36, 0.85); k(grid, 44, 0.9); k(grid, 50, 0.85);
  sn(grid, 32, 0.9); sn(grid, 48, 0.95); gsn(grid, 43);
  driveHats(grid, 28, 28, { open: [24], ghost: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23], skipClosed: [16, 26] });
  bell(grid, 44); tomH(grid, 54, 0.82); tomL(grid, 55, 0.88);
  return defineGroove(grid, {
    id: 'prog-74-drive', meterId: 'meter-74', name: '7/4 Prog Drive (4+3)', style: 'Prog rock · 7/4', bars: 2,
    description: 'A rolling 4+3 prog groove: kick locks the group starts with extra pushes, snare lands on 2 and 6, 8th hats carry the long bars, and a ride bell marks beat 5. Bar 2 ends with a high/low tom fill.',
    counting: 'Bar 1: Kick 1, 3, 5, 6& · Snare 2, 6 · Ghost snares 4a, 7a · Ride bell on 5 · Open hat 7&. Bar 2: Kick 1, 3, 5, 6& · Snare 2, 6 · Ghost snare 4a · Ride bell on 5 · Open hat 7, then 7& high tom and 7a low tom.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg94Cinematic(): Groove {
  const grid = emptyGrid(36);
  // Three 3-beat arcs: kick on arc beats 1 and 3, snare on arc beat 2, ghost pickup after the snare.
  k(grid, 0, 1); k(grid, 8, 0.85); k(grid, 12, 0.9); k(grid, 20, 0.85); k(grid, 24, 0.9); k(grid, 32, 0.85);
  sn(grid, 4, 0.9); sn(grid, 16, 0.95); sn(grid, 28, 0.95); gsn(grid, 11, 23);
  driveHats(grid, 0, 36, { open: [34], skipClosed: [12, 24] });
  bell(grid, 12, 24);
  return defineGroove(grid, {
    id: 'prog-94-cinematic', meterId: 'meter-94', name: '9/4 Prog Cinematic (3+3+3)', style: 'Prog rock · 9/4', bars: 1,
    description: 'A slow, cinematic 9/4 built from three 3-beat arcs: each arc puts kick on its first and third beats, snare on its second, and a ghost-note pickup after the snare. Ride bells mark beats 4 and 7, and an open hat on 9& lifts into the next cycle.',
    counting: 'Kick 1, 3, 4, 6, 7, 9 · Snare 2, 5, 8 · Ghost snares 3a, 6a · Ride bells on 4 and 7 · Open hat 9&.',
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg58Rush23(): Groove {
  const grid = emptyGrid(20);
  k(grid, 0, 1); k(grid, 4, 0.85); k(grid, 7, 0.85);
  sn(grid, 2, 0.9); sn(grid, 6, 0.95); gsn(grid, 9);
  driveHats(grid, 0, 10, { skipClosed: [4] }); bell(grid, 4);
  k(grid, 10, 1); k(grid, 14, 0.85); k(grid, 17, 0.85);
  sn(grid, 12, 0.9); sn(grid, 16, 0.95);
  driveHats(grid, 10, 10, { ghost: [1, 3, 5, 7], skipClosed: [4, 8] }); bell(grid, 14);
  tomH(grid, 18, 0.82); tomL(grid, 19, 0.88);
  return defineGroove(grid, {
    id: 'prog-58-rush-23', meterId: 'meter-58', name: '5/8 Prog Rush (2+3)', style: 'Prog rock · 5/8', bars: 2,
    description: 'A brisk 5/8 (2+3) rush: kick on pulses 1 and 3 with a push on 4&, backbeats on pulses 2 and 4, a ride bell on pulse 3, and a tom turnaround at the end of bar 2.',
    counting: 'Bar 1: Kick 1, 3, 4& · Snare 2, 4 · Ghost snare 5& · Ride bell on 3 · 8th hats with ghost 16ths. Bar 2: Kick 1, 3, 4& · Snare 2, 4 · Ride bell on 3 · High tom on 5, low tom on 5&.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg68Drive(): Groove {
  const grid = emptyGrid(24);
  k(grid, 0, 1); k(grid, 4, 0.85); k(grid, 6, 0.9); k(grid, 10, 0.85);
  sn(grid, 6, 0.95); gsn(grid, 3, 9, 11);
  driveHats(grid, 0, 12, { open: [10], skipClosed: [6] }); bell(grid, 6);
  k(grid, 12, 1); k(grid, 16, 0.85); k(grid, 18, 0.9);
  sn(grid, 18, 0.95); gsn(grid, 15, 21);
  driveHats(grid, 12, 12, { ghost: [1, 3, 5, 7, 9], skipClosed: [6, 10] }); bell(grid, 18);
  tomH(grid, 22, 0.82); tomL(grid, 23, 0.88);
  return defineGroove(grid, {
    id: 'prog-68-drive', meterId: 'meter-68', name: '6/8 Prog Drive (3+3)', style: 'Prog rock · 6/8', bars: 2,
    description: 'A driving 6/8 built on two dotted-quarter beats: kick on pulses 1, 3, 4 and 6, snare on pulse 4 with a ride bell, ghost snares and an open hat on pulse 6. Bar 2 ends with a tom fill.',
    counting: 'Bar 1: Kick 1, 3, 4, 6 · Snare 4 · Ghost snares 2&, 5&, 6& · Ride bell on 4 · Open hat 6. Bar 2: Kick 1, 3, 4 · Snare 4 · Ghost snares 2&, 5& · Ride bell on 4 · High tom on 6, low tom on 6&.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg78Drive(): Groove {
  const grid = emptyGrid(28);
  k(grid, 0, 1); k(grid, 6, 0.85); k(grid, 8, 0.9);
  sn(grid, 4, 0.9); sn(grid, 12, 0.95);
  driveHats(grid, 0, 14, { open: [10], skipClosed: [8] }); bell(grid, 8);
  k(grid, 14, 1); k(grid, 19, 0.85); k(grid, 22, 0.9);
  sn(grid, 18, 0.9); sn(grid, 26, 0.95); gsn(grid, 17, 23);
  driveHats(grid, 14, 14, { open: [10], ghost: [1, 3, 5, 7, 9], skipClosed: [8, 12] }); bell(grid, 22);
  tomL(grid, 27, 0.88);
  return defineGroove(grid, {
    id: 'prog-78-drive', meterId: 'meter-78', name: '7/8 Prog Drive (2+2+3)', style: 'Prog rock · 7/8', bars: 2,
    description: 'A driving 2+2+3 prog groove: kick on pulses 1, 4 and 5 with a ride bell on 5 and an open hat lifting into pulse 7; bar 2 adds a 3& kick and closes with a low tom on 7&.',
    counting: 'Bar 1: Kick 1, 4, 5 · Snare 3, 7 · Ride bell on 5 · Open hat 6 · Ghost 16th hats. Bar 2: Kick 1, 3&, 5 · Snare 3, 7 · Ghost snares 2&, 5& · Ride bell on 5 · Open hat 6 · Low tom on 7&.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg78Limp322(): Groove {
  const grid = emptyGrid(28);
  k(grid, 0, 1); k(grid, 6, 0.9); k(grid, 10, 0.85);
  sn(grid, 4, 0.9); sn(grid, 12, 0.95); gsn(grid, 3, 9, 13);
  driveHats(grid, 0, 14, { open: [12], skipClosed: [6] }); bell(grid, 6);
  k(grid, 14, 1); k(grid, 20, 0.9); k(grid, 24, 0.85);
  sn(grid, 18, 0.9); sn(grid, 26, 0.95); gsn(grid, 17, 23);
  driveHats(grid, 14, 14, { ghost: [1, 3, 5, 7, 9, 11], skipClosed: [6, 12] }); bell(grid, 20);
  tomL(grid, 27, 0.88);
  return defineGroove(grid, {
    id: 'prog-78-limp-322', meterId: 'meter-78-322', name: '7/8 Prog Limp (3+2+2)', style: 'Prog rock · 7/8', bars: 2,
    description: 'A limping 3+2+2 take on 7/8: kick marks every group start (pulses 1, 4 and 6) with a ride bell on 4, snare answers on pulses 3 and 7, and ghost snares flicker on 2&, 5& and 7&.',
    counting: 'Bar 1: Kick 1, 4, 6 · Snare 3, 7 · Ghost snares 2&, 5&, 7& · Ride bell on 4 · Open hat 7. Bar 2: Kick 1, 4, 6 · Snare 3, 7 · Ghost snares 2&, 5& · Ride bell on 4 · Low tom on 7& (open hat dropped).',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg98Drive(): Groove {
  const grid = emptyGrid(36);
  k(grid, 0, 1); k(grid, 6, 0.9); k(grid, 12, 0.85); k(grid, 14, 0.85);
  sn(grid, 4, 0.9); sn(grid, 10, 0.95); sn(grid, 16, 0.95); gsn(grid, 11, 17);
  driveHats(grid, 0, 18, { open: [16], skipClosed: [6, 12] }); bell(grid, 6, 12);
  k(grid, 18, 1); k(grid, 24, 0.9); k(grid, 30, 0.85);
  sn(grid, 22, 0.9); sn(grid, 28, 0.95); gsn(grid, 29, 31);
  driveHats(grid, 18, 18, { ghost: [1, 3, 5, 7, 9, 11, 13], skipClosed: [6, 12, 14, 16] }); bell(grid, 24, 30);
  tomH(grid, 32, 0.82); tomH(grid, 33, 0.8); tomL(grid, 34, 0.86); tomL(grid, 35, 0.9);
  return defineGroove(grid, {
    id: 'prog-98-drive', meterId: 'meter-98', name: '9/8 Prog Drive (3+3+3)', style: 'Prog rock · 9/8', bars: 2,
    description: 'A fast, purposeful 9/8 in three dotted-quarter beats: each group starts with a kick and closes with a snare, with ride bells on pulses 4 and 7. Bar 2 gives the final four 16ths to a high/high/low/low tom fill.',
    counting: 'Bar 1: Kick 1, 4, 7, 8 · Snare 3, 6, 9 · Ghost snares 6&, 9& · Ride bells on 4, 7 · Open hat 9. Bar 2: Kick 1, 4, 7 · Snare 3, 6 · Ghost snares 6&, 7& · Ride bells on 4, 7 · Fill pulses 8–9 (8, 8&, 9, 9&) with high/high/low/low toms.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg118Drive(): Groove {
  const grid = emptyGrid(44);
  k(grid, 0, 1); k(grid, 6, 0.9); k(grid, 12, 0.9); k(grid, 18, 0.9);
  sn(grid, 4, 0.9); sn(grid, 10, 0.95); sn(grid, 16, 0.95); sn(grid, 20, 0.95);
  driveHats(grid, 0, 22, { open: [20], skipClosed: [6, 12, 18] }); bell(grid, 6, 12, 18);
  k(grid, 22, 1); k(grid, 28, 0.9); k(grid, 34, 0.9);
  sn(grid, 26, 0.9); sn(grid, 32, 0.95); sn(grid, 38, 0.95); gsn(grid, 39);
  driveHats(grid, 22, 18, { ghost: [1, 3, 5, 7, 9, 11, 13, 15, 17], skipClosed: [6, 12] }); bell(grid, 28, 34);
  tomH(grid, 40, 0.82); tomH(grid, 41, 0.8); tomL(grid, 42, 0.86); tomL(grid, 43, 0.9);
  return defineGroove(grid, {
    id: 'prog-118-drive', meterId: 'meter-118', name: '11/8 Prog Drive (3+3+3+2)', style: 'Prog rock · 11/8', bars: 2,
    description: 'The classic prog 11/8 (3+3+3+2): the three 3-pulse groups run kick–snare and the final 2-group lands kick–snare, with ride bells outlining the 3-pulse group starts. Bar 2 closes with a high/low tom fill.',
    counting: 'Bar 1: Kick 1, 4, 7, 10 · Snare 3, 6, 9, 11 · Ride bells on 4, 7, 10 · Open hat 11. Bar 2: Kick 1, 4, 7 · Snare 3, 6, 9 · Ghost snare 9& · Ride bells on 4, 7 · Fill pulses 10–11 (10, 10&, 11, 11&) with high/high/low/low toms.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg128SlowBurn(): Groove {
  const grid = emptyGrid(48);
  k(grid, 0, 1); k(grid, 10, 0.8); k(grid, 12, 0.9); k(grid, 22, 0.8);
  sn(grid, 6, 0.9); sn(grid, 18, 0.95); gsn(grid, 7, 15, 23);
  driveHats(grid, 0, 24, { open: [22], skipClosed: [12] }); bell(grid, 12);
  k(grid, 24, 1); k(grid, 34, 0.8); k(grid, 36, 0.9);
  sn(grid, 30, 0.9); sn(grid, 42, 0.95); gsn(grid, 31, 39);
  driveHats(grid, 24, 24, { ghost: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19], skipClosed: [12, 20, 22] }); bell(grid, 36);
  tomH(grid, 44, 0.8); tomH(grid, 45, 0.82); tomL(grid, 46, 0.86); tomL(grid, 47, 0.9);
  return defineGroove(grid, {
    id: 'prog-128-slow-burn', meterId: 'meter-128', name: '12/8 Slow-Burn Prog (3+3+3+3)', style: 'Prog rock · 12/8', bars: 2,
    description: 'A slow-burn 12/8 in four dotted-quarter beats per bar: kick on beat 1, the last eighth of beat 2, beat 3 and the last eighth of beat 4; snare backbeats on beats 2 and 4, with a ride bell on beat 3. Bar 2 ends with a 16th-note tom fill across the last two eighths.',
    counting: 'Bar 1: Kick pulses 1, 6, 7, 12 · Snare 4, 10 · Ghost snares 4&, 8&, 12& · Ride bell on 7 · Open hat 12. Bar 2: Kick pulses 1, 6, 7 · Snare 4, 10 · Ghost snares 4&, 8& · Ride bell on 7 · 16th-note tom fill across pulses 11–12 (11, 11&, 12, 12&).',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg138Drive(): Groove {
  const grid = emptyGrid(52);
  k(grid, 0, 1); k(grid, 6, 0.9); k(grid, 12, 0.9); k(grid, 18, 0.9); k(grid, 24, 0.9);
  sn(grid, 4, 0.9); sn(grid, 10, 0.95); sn(grid, 16, 0.95); sn(grid, 22, 0.95); gsn(grid, 21, 25);
  driveHats(grid, 0, 26, { open: [24], skipClosed: [6, 12, 18] }); bell(grid, 6, 12, 18);
  k(grid, 26, 1); k(grid, 32, 0.9); k(grid, 38, 0.9); k(grid, 44, 0.9);
  sn(grid, 30, 0.9); sn(grid, 36, 0.95); sn(grid, 42, 0.95); gsn(grid, 37, 43);
  driveHats(grid, 26, 20, { ghost: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19], skipClosed: [6, 12, 18] }); bell(grid, 32, 38, 44);
  tomH(grid, 46, 0.82); tomH(grid, 47, 0.8); tomL(grid, 48, 0.86); tomL(grid, 49, 0.86); sn(grid, 50, 0.86); sn(grid, 51, 0.95);
  return defineGroove(grid, {
    id: 'prog-138-drive', meterId: 'meter-138', name: '13/8 Prog Drive (3+3+3+4)', style: 'Prog rock · 13/8', bars: 2,
    description: 'A driving 13/8 (3+3+3+4): the three 3-pulse groups each run kick–snare with ride-bell accents, and the 4-pulse group lands kick–snare with a ghost pickup. Bar 2 finishes with a six-cell tom and snare fill.',
    counting: 'Bar 1: Kick 1, 4, 7, 10, 13 · Snare 3, 6, 9, 12 · Ghost snares 11&, 13& · Ride bells on 4, 7, 10 · Open hat 13. Bar 2: Kick 1, 4, 7, 10 · Snare 3, 6, 9 · Ghost snares 6&, 9& · Ride bells on 4, 7, 10 · Fill 11, 11& high toms, 12, 12& low toms, 13, 13& snares.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg158Cascade(): Groove {
  const grid = emptyGrid(30);
  // Five dotted-quarter beats: kick 1, 3, 4, 5; snare backbeats on 2 and 4; bells on 3 and 5.
  k(grid, 0, 1); k(grid, 12, 0.9); k(grid, 18, 0.9); k(grid, 24, 0.85);
  sn(grid, 6, 0.9); sn(grid, 18, 0.95); gsn(grid, 11, 17, 23);
  driveHats(grid, 0, 26, { ghost: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23], skipClosed: [12, 24] });
  bell(grid, 12, 24);
  tomH(grid, 26, 0.82); tomH(grid, 27, 0.82); tomL(grid, 28, 0.86); tomL(grid, 29, 0.9);
  return defineGroove(grid, {
    id: 'prog-158-cascade', meterId: 'meter-158', name: '15/8 Prog Cascade (3+3+3+3+3)', style: 'Prog rock · 15/8', bars: 1,
    description: 'Fifteen eighths as five dotted-quarter beats, shaped like a 5-beat prog groove: kick on beats 1, 3, 4 and 5 with snare backbeats on beats 2 and 4, ghost-note pickups at 6&, 9& and 12&, and ride bells on beats 3 and 5. The final two eighths are a high/low tom fill.',
    counting: 'Kick pulses 1, 7, 10, 13 · Snare pulses 4, 10 · Ghost snares 6&, 9&, 12& · Ride bells pulses 7, 13 · Fill pulses 14–15 (14, 14&, 15, 15&) with high/high/low/low toms.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg516Burst(): Groove {
  const grid = emptyGrid(10);
  k(grid, 0, 1); k(grid, 2, 0.8); k(grid, 4, 0.85); sn(grid, 3, 0.9); gsn(grid, 1);
  put(grid, 0, 'hat', 'hatClosed', 0.62); put(grid, 2, 'hat', 'hatClosed', 0.52); put(grid, 1, 'hat', 'hatClosed', 0.32);
  k(grid, 5, 1); k(grid, 7, 0.8); sn(grid, 8, 0.9); gsn(grid, 6);
  put(grid, 5, 'hat', 'hatClosed', 0.62); put(grid, 7, 'hat', 'hatClosed', 0.52); put(grid, 6, 'hat', 'hatClosed', 0.32);
  tomH(grid, 9, 0.86);
  return defineGroove(grid, {
    id: 'prog-516-burst', meterId: 'meter-516', name: '5/16 Prog Burst (2+3)', style: 'Prog rock · 5/16', bars: 2,
    description: 'A two-bar five-16th burst grouped 2+3: kick on 16ths 1, 3 and 5 with snare on 4 in bar 1; bar 2 keeps kick on 1 and 3 and hands 16th 5 to a high tom.',
    counting: 'Bar 1: Kick 1, 3, 5 · Snare 4 · Ghost snare 2 · Hats on 1, 3 with a ghost hat on 2. Bar 2: Kick 1, 3 · Snare 4 · Ghost snare 2 · Hats on 1, 3 with a ghost hat on 2 · High tom 5.',
    lanes: ['kick', 'snare', 'hat', 'toms'],
  });
}

function makeProg716Riff(): Groove {
  const grid = emptyGrid(14);
  k(grid, 0, 1); k(grid, 2, 0.85); k(grid, 4, 0.85); sn(grid, 6, 0.92); gsn(grid, 3);
  put(grid, 0, 'hat', 'hatClosed', 0.62); put(grid, 2, 'hat', 'hatClosed', 0.52); put(grid, 4, 'hat', 'hatClosed', 0.55);
  put(grid, 1, 'hat', 'hatClosed', 0.32); put(grid, 5, 'hat', 'hatClosed', 0.32);
  k(grid, 7, 1); k(grid, 9, 0.85); k(grid, 11, 0.85); sn(grid, 13, 0.92); gsn(grid, 10);
  put(grid, 7, 'hat', 'hatClosed', 0.62); put(grid, 9, 'hat', 'hatClosed', 0.52); put(grid, 11, 'hat', 'hatClosed', 0.55);
  put(grid, 8, 'hat', 'hatClosed', 0.32);
  tomH(grid, 12, 0.86);
  return defineGroove(grid, {
    id: 'prog-716-riff', meterId: 'meter-716', name: '7/16 Prog Riff (2+2+3)', style: 'Prog rock · 7/16', bars: 2,
    description: 'A compact two-bar seven-16th riff grouped 2+2+3: kick on 16ths 1, 3 and 5, ghost snare on 4, snare on 7, and a high-tom pickup on 16th 6 of bar 2.',
    counting: 'Bar 1: Kick 1, 3, 5 · Snare 7 · Ghost snare 4 · Hats on 1, 3, 5 with ghost hats on 2, 6. Bar 2: Kick 1, 3, 5 · Snare 7 · Ghost snare 4 · Hats on 1, 3, 5 with a ghost hat on 2 · High tom 6.',
    lanes: ['kick', 'snare', 'hat', 'toms'],
  });
}

function makeProg916Odd(): Groove {
  const grid = emptyGrid(18);
  k(grid, 0, 1); k(grid, 3, 0.85); k(grid, 6, 0.85); sn(grid, 2, 0.9); sn(grid, 5, 0.92); sn(grid, 8, 0.94); gsn(grid, 4, 7);
  for (const step of [0, 3, 6]) put(grid, step, 'hat', 'hatClosed', 0.62);
  for (const step of [1, 4, 7]) put(grid, step, 'hat', 'hatClosed', 0.32);
  k(grid, 9, 1); k(grid, 12, 0.85); k(grid, 15, 0.85); sn(grid, 11, 0.9); sn(grid, 14, 0.92); gsn(grid, 13);
  for (const step of [9, 12, 15]) put(grid, step, 'hat', 'hatClosed', 0.6);
  for (const step of [10, 13]) put(grid, step, 'hat', 'hatClosed', 0.32);
  tomH(grid, 16, 0.85); tomL(grid, 17, 0.9);
  return defineGroove(grid, {
    id: 'prog-916-odd', meterId: 'meter-916', name: '9/16 Prog Odd (3+3+3)', style: 'Prog rock · 9/16', bars: 2,
    description: 'Three dotted-eighth beats of 16ths (3+3+3) per bar. Each 3-group runs kick–ghost snare–snare; bar 2 hands the last two 16ths to a high/low tom pair.',
    counting: 'Bar 1: Kick 1, 4, 7 · Snare 3, 6, 9 · Ghost snares 5, 8 · Hats on 1, 4, 7 with ghost hats on 2, 5, 8. Bar 2: Kick 1, 4, 7 · Snare 3, 6 · Ghost snare 5 · Hats on 1, 4, 7 with ghost hats on 2, 5 · High tom 8, low tom 9.',
    lanes: ['kick', 'snare', 'hat', 'toms'],
  });
}

function makeProg1116Riff(): Groove {
  const grid = emptyGrid(22);
  k(grid, 0, 1); k(grid, 3, 0.85); k(grid, 6, 0.85); k(grid, 8, 0.8); k(grid, 9, 0.85);
  sn(grid, 2, 0.9); sn(grid, 5, 0.92); sn(grid, 10, 0.94); gsn(grid, 4, 7);
  for (const step of [0, 3, 6, 9]) put(grid, step, 'hat', 'hatClosed', 0.62);
  for (const step of [1, 4, 7]) put(grid, step, 'hat', 'hatClosed', 0.32);
  k(grid, 11, 1); k(grid, 14, 0.85); k(grid, 17, 0.85); sn(grid, 13, 0.9); sn(grid, 16, 0.92); gsn(grid, 15, 18);
  for (const step of [11, 14, 17]) put(grid, step, 'hat', 'hatClosed', 0.6);
  for (const step of [12, 15]) put(grid, step, 'hat', 'hatClosed', 0.32);
  tomH(grid, 19, 0.84); tomH(grid, 20, 0.82); tomL(grid, 21, 0.9);
  return defineGroove(grid, {
    id: 'prog-1116-riff', meterId: 'meter-1116', name: '11/16 Prog Riff (3+3+3+2)', style: 'Prog rock · 11/16', bars: 2,
    description: 'An eleven-16th riff grouped 3+3+3+2: kick follows the 3+3+3 spine, adds a push on 9, and lands on 10. Bar 2 ends with high toms and a low tom.',
    counting: 'Bar 1: Kick 1, 4, 7, 9, 10 · Snare 3, 6, 11 · Ghost snares 5, 8 · Hats on 1, 4, 7, 10 with ghost hats on 2, 5, 8. Bar 2: Kick 1, 4, 7 · Snare 3, 6 · Ghost snares 5, 8 · Hats on 1, 4, 7 with ghost hats on 2, 5 · Fill 9–11 with high toms and low tom.',
    lanes: ['kick', 'snare', 'hat', 'toms'],
  });
}

function makeProg1316Riff(): Groove {
  const grid = emptyGrid(26);
  k(grid, 0, 1); k(grid, 3, 0.85); k(grid, 6, 0.85); k(grid, 9, 0.85); k(grid, 12, 0.85);
  sn(grid, 2, 0.9); sn(grid, 5, 0.92); sn(grid, 8, 0.94); sn(grid, 11, 0.94); gsn(grid, 10);
  for (const step of [0, 3, 6, 9, 12]) put(grid, step, 'hat', 'hatClosed', 0.62);
  for (const step of [1, 4, 7, 10]) put(grid, step, 'hat', 'hatClosed', 0.32);
  k(grid, 13, 1); k(grid, 16, 0.85); k(grid, 19, 0.85); k(grid, 22, 0.85);
  sn(grid, 15, 0.9); sn(grid, 18, 0.92); sn(grid, 21, 0.94); gsn(grid, 20);
  for (const step of [13, 16, 19, 22]) put(grid, step, 'hat', 'hatClosed', 0.6);
  for (const step of [14, 17, 20]) put(grid, step, 'hat', 'hatClosed', 0.32);
  tomH(grid, 23, 0.84); tomH(grid, 24, 0.84); tomL(grid, 25, 0.92);
  return defineGroove(grid, {
    id: 'prog-1316-riff', meterId: 'meter-1316', name: '13/16 Prog Riff (3+3+3+4)', style: 'Prog rock · 13/16', bars: 2,
    description: 'A thirteen-16th riff grouped 3+3+3+4: three quick kick–snare waves lead into a four-16th group. Bar 2 turns the final three 16ths into a high/high/low tom fill.',
    counting: 'Bar 1: Kick 1, 4, 7, 10, 13 · Snare 3, 6, 9, 12 · Ghost snare 11 · Hats on 1, 4, 7, 10, 13 with ghost hats on 2, 5, 8, 11. Bar 2: Kick 1, 4, 7, 10 · Snare 3, 6, 9 · Ghost snare 8 · Hats on 1, 4, 7, 10 with ghost hats on 2, 5, 8 · Fill 11–13 with high/high/low toms.',
    lanes: ['kick', 'snare', 'hat', 'toms'],
  });
}

function makeProg1516Drive(): Groove {
  const grid = emptyGrid(30);
  k(grid, 0, 1); k(grid, 4, 0.85); k(grid, 8, 0.85); k(grid, 12, 0.85); k(grid, 14, 0.8);
  sn(grid, 2, 0.9); sn(grid, 10, 0.94); sn(grid, 14, 0.94); gsn(grid, 6);
  driveHats(grid, 0, 14, { ghost: [1, 3, 5, 7, 9, 11, 13] }); put(grid, 14, 'hat', 'hatClosed', 0.62);
  k(grid, 15, 1); k(grid, 19, 0.85); k(grid, 23, 0.85);
  sn(grid, 17, 0.9); sn(grid, 25, 0.94); gsn(grid, 21);
  driveHats(grid, 15, 12, { ghost: [1, 3, 5, 7, 9, 11] });
  tomH(grid, 27, 0.84); tomH(grid, 28, 0.84); tomL(grid, 29, 0.92);
  return defineGroove(grid, {
    id: 'prog-1516-drive', meterId: 'meter-1516', name: '15/16 Prog Drive (4+4+4+3)', style: 'Prog rock · 15/16', bars: 2,
    description: 'Three straight groups of four 16ths clipped by a final group of three (4+4+4+3), with 8th hats and ghost 16ths. Bar 2 turns the final three 16ths into a high/high/low tom fill.',
    counting: 'Bar 1: Kick 1, 5, 9, 13, 15 · Snare 3, 11, 15 · Ghost snare 7 · 8th hats with ghost 16ths. Bar 2: Kick 1, 5, 9 · Snare 3, 11 · Ghost snare 7 · 8th hats with ghost 16ths · Fill 13–15 with high/high/low toms.',
    lanes: ['kick', 'snare', 'hat', 'toms'],
  });
}

function makeProg1716Riff(): Groove {
  const grid = emptyGrid(34);
  k(grid, 0, 1); k(grid, 4, 0.85); k(grid, 8, 0.85); k(grid, 12, 0.85); k(grid, 16, 0.85);
  sn(grid, 2, 0.9); sn(grid, 6, 0.92); sn(grid, 10, 0.94); sn(grid, 14, 0.94); gsn(grid, 15);
  for (const step of [0, 2, 4, 6, 8, 10, 12, 14, 16]) put(grid, step, 'hat', 'hatClosed', step % 4 === 0 ? 0.64 : 0.52);
  for (const step of [1, 3, 5, 7, 9, 11, 13, 15]) put(grid, step, 'hat', 'hatClosed', 0.32);
  k(grid, 17, 1); k(grid, 21, 0.85); k(grid, 25, 0.85); k(grid, 29, 0.85);
  sn(grid, 19, 0.9); sn(grid, 23, 0.92); sn(grid, 27, 0.94); gsn(grid, 30);
  for (const step of [17, 19, 21, 23, 25, 27, 29]) put(grid, step, 'hat', 'hatClosed', step % 4 === 0 ? 0.6 : 0.52);
  for (const step of [18, 20, 22, 24, 26, 28]) put(grid, step, 'hat', 'hatClosed', 0.32);
  tomH(grid, 31, 0.84); tomH(grid, 32, 0.84); tomL(grid, 33, 0.92);
  return defineGroove(grid, {
    id: 'prog-1716-riff', meterId: 'meter-1716', name: '17/16 Prog Riff (4+4+4+5)', style: 'Prog rock · 17/16', bars: 2,
    description: 'A seventeen-16th showpiece grouped 4+4+4+5: kick lands on every group start plus the final 16th, while snare answers on 3, 7, 11 and 15, over 8th hats with ghost 16ths. Bar 2 repeats the first three groups and closes with a three-16th tom fill (15–17) inside the final five-16th group.',
    counting: 'Bar 1: Kick 1, 5, 9, 13, 17 · Snare 3, 7, 11, 15 · Ghost snare 16 · 8th hats with ghost 16ths. Bar 2: Kick 1, 5, 9, 13 · Snare 3, 7, 11 · Ghost snare 14 · 8th hats with ghost 16ths · Fill 15–17 with high/high/low toms.',
    lanes: ['kick', 'snare', 'hat', 'toms'],
  });
}

function makePoly34Pocket(): Groove {
  const grid = emptyGrid(24);
  // Kick carries the 3-pulse layer, snare carries the 4-pulse layer; bar 2 adds a tom turnaround.
  for (const step of [0, 4, 8]) k(grid, step, step === 0 ? 1 : 0.86);
  for (const step of [3, 6, 9]) sn(grid, step, 0.9);
  driveHats(grid, 0, 12, { skipClosed: [0] }); bell(grid, 0);
  for (const step of [12, 16, 20]) k(grid, step, step === 12 ? 1 : 0.86);
  for (const step of [15, 18, 21]) sn(grid, step, 0.9);
  driveHats(grid, 12, 12, { ghost: [1, 3, 5, 7], skipClosed: [0, 10] }); bell(grid, 12);
  tomH(grid, 22, 0.84); tomL(grid, 23, 0.9);
  return defineGroove(grid, {
    id: 'poly-34-pocket', meterId: 'meter-poly-34', name: '3:4 Polyrhythm Groove', style: 'Prog · Polyrhythm', bars: 2,
    description: 'Kick plays the 3-pulse layer (quarter notes on 1, 2, 3) against the snare’s 4-pulse layer (1a, 2&, 3e) in each 3-beat bar. A ride bell marks the downbeat and bar 2 adds a high/low tom turnaround.',
    counting: 'Each bar: 3-layer kick on 1, 2, 3 · 4-layer snare on 1a, 2&, 3e (its 4th pulse lands with the kick on 1) · Ride bell on 1 · Ghost 16th hats. Bar 2 adds high tom on 3& and low tom on 3a.',
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

export const BUILTIN_GROOVES: Groove[] = [
  makeFusion44Pocket(),
  makeProg44Drive(),
  makeProg44HalfTime(),
  makeProg34Waltz(),
  makeFusion24Drive(),
  makeProg54Drive32(),
  makeFusion54Turn23(),
  makeProg64Gallop(),
  makeProg74Drive(),
  makeProg94Cinematic(),
  makeProg58Rush23(),
  makeProg68Drive(),
  makeProg78Drive(),
  makeProg78Limp322(),
  makeProg98Drive(),
  makeProg118Drive(),
  makeProg128SlowBurn(),
  makeProg138Drive(),
  makeProg158Cascade(),
  makeProg516Burst(),
  makeProg716Riff(),
  makeProg916Odd(),
  makeProg1116Riff(),
  makeProg1316Riff(),
  makeProg1516Drive(),
  makeProg1716Riff(),
  makePoly34Pocket(),
];

/* ------------------------------------------------------------------ */
/* Lookup / cloning / construction                                    */
/* ------------------------------------------------------------------ */

export function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function getBuiltinMeter(id: string): Meter | undefined {
  return BUILTIN_METERS.find((meter) => meter.id === id);
}

export function getBuiltinGroove(id: string): Groove | undefined {
  return BUILTIN_GROOVES.find((groove) => groove.id === id);
}

export function getBuiltinGroovesForMeter(meterId: string): Groove[] {
  return BUILTIN_GROOVES.filter((groove) => groove.meterId === meterId);
}

export function getDefaultGrooveForMeter(meter: Meter): Groove {
  const builtins = getBuiltinGroovesForMeter(meter.id);
  if (builtins.length > 0) return deepClone(builtins[0]);
  if (meter.polyrhythm) return makePolyrhythmGroove(meter);
  return createBasicGroove(meter);
}

export function cloneMeter(meter: Meter): Meter {
  return deepClone(meter);
}

export function cloneGroove(groove: Groove): Groove {
  return deepClone(groove);
}

/** Simple editable one-bar starter groove for a custom meter. */
export function createBasicGroove(meter: Meter): Groove {
  const steps = meter.stepsPerCycle;
  const s = meter.subdivision;
  const grid = emptyGrid(steps);
  const groupStarts: number[] = [];
  let cursor = 0;
  for (const group of meter.groups) {
    groupStarts.push(cursor);
    cursor += group;
  }
  const beatSet = new Set<number>();
  for (const start of groupStarts) {
    const groupLen = meter.groups[groupStarts.indexOf(start)];
    for (let cell = start; cell < start + groupLen; cell += s) beatSet.add(cell);
  }
  let snarePlaced = false;
  groupStarts.forEach((start, groupIndex) => {
    k(grid, start, start === 0 ? 1 : 0.86);
    const pulsesInGroup = Math.floor(meter.groups[groupIndex] / s);
    if (pulsesInGroup >= 2 && start + s < steps) {
      sn(grid, start + s, 0.9);
      snarePlaced = true;
    }
  });
  if (!snarePlaced) {
    // Single-pulse groups (for example 4/4 written as 4+4+4+4): classic backbeat on pulses 2 and 4.
    groupStarts.forEach((start, groupIndex) => {
      if (groupIndex % 2 === 1) sn(grid, start, 0.9);
    });
  }
  for (let step = 0; step < steps; step += 1) {
    if (beatSet.has(step)) put(grid, step, 'hat', 'hatClosed', groupStarts.includes(step) ? 0.64 : 0.5);
    else if (step % s !== 0) put(grid, step, 'hat', 'hatClosed', VELOCITY.ghost);
  }
  return {
    id: `basic-${meter.id}`,
    meterId: meter.id,
    name: 'Basic editable groove',
    style: 'Custom · Starter pattern',
    description: 'A starter pattern for your custom meter: kick on group starts, snare on the second pulse of each group (or a 2-and-4 backbeat when groups are one pulse long), hats on pulse cells and soft ghost 16ths between. Click cells to shape it.',
    counting: `Group starts at steps ${groupStarts.map((step) => step + 1).join(', ')} · pulse cells every ${s} step${s === 1 ? '' : 's'}.`,
    bars: 1,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat'],
    builtin: false,
  };
}

/** Parse and validate the meter editor's "12+8" grouping field. */
export function parseMeterDraft(draft: MeterDraft): { meter?: Meter; errors: string[] } {
  const errors: string[] = [];
  const name = draft.name.trim();
  if (!name) errors.push('Give the meter a name.');
  if (![4, 8, 16].includes(draft.beatUnit)) errors.push('Pulse value must be 4, 8 or 16.');
  if (!isPositiveInt(draft.subdivision)) errors.push('Cells per pulse must be a positive integer.');
  const rawParts = draft.groupsText.split(/[+,]/).map((part) => part.trim()).filter((part) => part.length > 0);
  const groups = rawParts.map((part) => Number(part));
  if (groups.length === 0) errors.push('Enter group lengths in steps, for example 12+8.');
  if (groups.some((value) => !Number.isInteger(value) || value <= 0)) errors.push('Every group length must be a positive whole number of steps.');
  if (isPositiveInt(draft.subdivision) && groups.length > 0) {
    if (groups.some((value) => Number.isInteger(value) && value > 0 && value % draft.subdivision !== 0)) {
      errors.push(`Each group must be a multiple of ${draft.subdivision} so it contains whole pulses.`);
    }
  }
  const steps = groups.reduce((total, value) => total + (Number.isFinite(value) ? value : 0), 0);
  if (steps <= 0) errors.push('The meter needs at least one step.');
  if (steps > MAX_METER_STEPS) errors.push(`Keep one bar at ${MAX_METER_STEPS} steps or fewer.`);
  if ([4, 8, 16].includes(draft.beatUnit) && isPositiveInt(draft.subdivision)) {
    const ticks = (PPQN * 4) / (draft.beatUnit * draft.subdivision);
    if (!Number.isInteger(ticks) || ticks <= 0) {
      errors.push(`With a ${draft.beatUnit}-note pulse, choose a subdivision that yields whole 24-PPQN ticks per step (for example 1, 2, 3, 4, 6, 8, 12 or 24 for quarter-note pulses).`);
    }
  }
  if (errors.length > 0) return { errors };
  const pulseGroups = groups.map((value) => value / draft.subdivision);
  const meter: Meter = {
    id: 'custom-meter',
    name,
    stepsPerCycle: steps,
    subdivision: draft.subdivision,
    beatUnit: draft.beatUnit as BeatUnit,
    groups,
    metricLabel: pulseGroups.join('+'),
    groupLabels: pulseGroups.map((count) => String(count)),
    description: `Custom grouping ${pulseGroups.join('+')} (${draft.beatUnit}-note pulses, ${draft.subdivision} grid cell${draft.subdivision === 1 ? '' : 's'} per pulse).`,
    builtin: false,
  };
  const remaining = validateMeter(meter);
  if (remaining.length > 0) return { errors: remaining };
  return { meter, errors: [] };
}

/** Build a custom-grouping meter from a preset so the editor starts from its values. */
export function meterToDraft(meter: Meter): MeterDraft {
  return {
    name: meter.name,
    beatUnit: meter.beatUnit,
    subdivision: meter.subdivision,
    groupsText: meter.groups.join('+'),
  };
}

export const DEFAULT_GROOVE_HITS_BY_ID: Map<string, string> = new Map(
  BUILTIN_GROOVES.map((groove) => [groove.id, JSON.stringify(groove)]),
);

/** Key-order-independent JSON serialisation for authoring comparisons. */
function canonicalStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalStringify(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** True when the working groove no longer matches its built-in authoring (or has edits). */
export function isGrooveEdited(groove: Groove): boolean {
  const original = getBuiltinGroove(groove.id);
  if (!original) return false;
  return canonicalStringify({ ...groove, builtin: true }) !== canonicalStringify(original);
}

export function wasMeterCustomised(meter: Meter): boolean {
  const original = getBuiltinMeter(meter.id);
  if (!original) return true;
  return canonicalStringify({ ...meter, builtin: true }) !== canonicalStringify(original);
}

/** Full validation for a groove about to be edited in the UI. */
export function findVoiceLabel(voice: VoiceId): string {
  return VOICE_INFO[voice].label;
}

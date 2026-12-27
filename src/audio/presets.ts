/* Meters, grooves, accent synthesis specs and shared pattern resolution. */

import {
  ACCENTS,
  ACCENT_MODES,
  LANE_IDS,
  type Accent,
  type AccentMode,
  type AccentSpec,
  type Articulation,
  type BeatUnit,
  type Groove,
  type GrooveHit,
  type LaneId,
  type Meter,
  type MeterDraft,
  type PolyrhythmSpec,
  type ResolvedHit,
  type SampleVariantDef,
  type VoiceRole,
} from '../types';
import { SAMPLE_VARIANTS } from './sampleManifest';

export const PPQN = 24;
export const LOOKAHEAD_MS = 100;
export const SCHEDULER_INTERVAL_MS = 25;
export const MAX_METER_STEPS = 48;
export const MAX_BPM = 240;
export const MIN_BPM = 40;

/* ------------------------------------------------------------------ */
/* Accent grammar and articulation specs                               */
/* ------------------------------------------------------------------ */

export const ARTICULATIONS: Record<Articulation, AccentSpec> = {
  sam: {
    id: 'sam',
    label: 'Sam',
    glyph: 'S',
    voice: 'kick',
    gain: 1.0,
    velocity: 126,
    playbackRate: 0.975,
    pitchEnv: { start: 1.0, end: 0.965, time: 0.09 },
    filter: { type: 'lowpass', startHz: 5600, endHz: 480, q: 0.7, time: 0.2 },
    decayScale: 1,
    attack: 0.0012,
    soundLabel: 'Weighty downbeat',
    description: 'Full weight and long body: lower pitch tilt, closing low-pass envelope, natural decay, high-velocity sample layer.',
  },
  backbeat: {
    id: 'backbeat',
    label: 'Backbeat',
    glyph: 'B',
    voice: 'snare',
    gain: 0.84,
    velocity: 112,
    playbackRate: 1.005,
    pitchEnv: { start: 1.02, end: 1.0, time: 0.055 },
    filter: { type: 'lowpass', startHz: 8200, endHz: 2100, q: 0.8, time: 0.14 },
    decayScale: 1,
    attack: 0.0012,
    soundLabel: 'Strong accent',
    description: 'Strong backbeat accent: bright opening filter, a touch of upward pitch attack, high-velocity layer, full decay.',
  },
  group: {
    id: 'group',
    label: 'Group',
    glyph: 'G',
    voice: 'perc',
    gain: 0.64,
    velocity: 88,
    playbackRate: 1.0,
    pitchEnv: { start: 1.008, end: 0.995, time: 0.06 },
    filter: { type: 'lowpass', startHz: 5400, endHz: 1900, q: 0.7, time: 0.12 },
    decayScale: 0.9,
    attack: 0.0015,
    soundLabel: 'Steady groove hit',
    description: 'Steady supporting hit: medium velocity layer, slightly closed filter, 90% decay envelope.',
  },
  apex: {
    id: 'apex',
    label: 'Apex',
    glyph: 'A',
    voice: 'bell',
    gain: 0.9,
    velocity: 121,
    playbackRate: 1.012,
    pitchEnv: { start: 1.028, end: 1.0, time: 0.15 },
    filter: { type: 'highpass', startHz: 170, endHz: 280, q: 0.7, time: 0.1 },
    decayScale: 1,
    attack: 0.0012,
    soundLabel: 'Coincidence / top accent',
    description: 'Top accent for polyrhythm coincidences and cymbal/bell strokes: high-velocity layer, open airy filter, full ring.',
  },
  khali: {
    id: 'khali',
    label: 'Khali',
    glyph: 'K',
    voice: 'hat',
    gain: 0.42,
    velocity: 58,
    playbackRate: 1.04,
    pitchEnv: { start: 1.045, end: 1.028, time: 0.035 },
    filter: { type: 'highpass', startHz: 260, endHz: 460, q: 0.7, time: 0.05 },
    decayScale: 0.55,
    attack: 0.001,
    soundLabel: 'Damped / empty division',
    description: 'Damped, hollow stroke (Teental khali, loose offbeat hat): thinned high-pass, raised pitch, shortened decay, low-mid velocity layer.',
  },
  ghost: {
    id: 'ghost',
    label: 'Ghost',
    glyph: 'g',
    voice: 'hat',
    gain: 0.19,
    velocity: 34,
    playbackRate: 1.055,
    pitchEnv: { start: 1.065, end: 1.045, time: 0.03 },
    filter: { type: 'highpass', startHz: 380, endHz: 720, q: 0.7, time: 0.035 },
    decayScale: 0.36,
    attack: 0.001,
    soundLabel: 'Soft fill / grace note',
    description: 'Optional fill/grace note: lowest velocity layer, tightened high-pass, raised pitch, 36% decay envelope. Gated by density.',
  },
  neutral: {
    id: 'neutral',
    label: 'Neutral',
    glyph: '–',
    voice: 'kick',
    gain: 0.52,
    velocity: 74,
    playbackRate: 1.0,
    pitchEnv: { start: 1.004, end: 1.0, time: 0.04 },
    filter: { type: 'lowpass', startHz: 6200, endHz: 3300, q: 0.7, time: 0.09 },
    decayScale: 0.72,
    attack: 0.0015,
    soundLabel: 'Flat / no accent',
    description: 'Uniform articulation used by Flat mode: same voice, neutral pitch and filter, 72% decay envelope.',
  },
};

export const ACCENT_LABELS: Record<Accent, string> = {
  sam: 'Sam',
  backbeat: 'Backbeat',
  group: 'Group',
  apex: 'Apex',
  khali: 'Khali',
  ghost: 'Ghost',
};

export const LANE_INFO: Record<
  LaneId,
  { label: string; short: string; defaultVariant: string; role: VoiceRole; family: string }
> = {
  kick: { label: 'Kick', short: 'Kick', defaultVariant: 'kick', role: 'kick', family: 'Virtuosity kick drum' },
  snare: { label: 'Snare', short: 'Snare', defaultVariant: 'snareCenter', role: 'snare', family: 'Virtuosity snare' },
  hat: { label: 'Hi-hat', short: 'Hat', defaultVariant: 'hatClosed', role: 'hat', family: 'Virtuosity hi-hat' },
  toms: { label: 'Toms', short: 'Toms', defaultVariant: 'highTom', role: 'perc', family: 'Virtuosity toms' },
  perc: { label: 'Percussion', short: 'Perc', defaultVariant: 'cowbell', role: 'perc', family: 'Virtuosity percussion' },
  cymbal: { label: 'Cymbal / Bell', short: 'Cymbal', defaultVariant: 'rideBell', role: 'bell', family: 'Virtuosity cymbals' },
  bayan: { label: 'Bayan', short: 'Bayan', defaultVariant: 'tablaGhe', role: 'perc', family: 'mmiron tabla (bass)' },
  dayan: { label: 'Dayan', short: 'Dayan', defaultVariant: 'tablaNa', role: 'perc', family: 'mmiron tabla (treble)' },
};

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

/** 24-PPQN ticks per grid step. Validated meters always yield a positive integer. */
export function stepTicks(meter: Meter): number {
  return (PPQN * 4) / (meter.beatUnit * meter.subdivision);
}

export function secondsPerTick(bpm: number): number {
  return 60 / (bpm * PPQN);
}

export function stepDurationSeconds(meter: Meter, bpm: number): number {
  return stepTicks(meter) * secondsPerTick(bpm);
}

export function cycleDurationSeconds(meter: Meter, bpm: number): number {
  return meter.stepsPerCycle * stepDurationSeconds(meter, bpm);
}

/** Swing only applies to the 16th-note-resolution grids (6 ticks per step in our bank). */
export function effectiveSwingTicks(meter: Meter, groove: Pick<Groove, 'swingTicks'>): number {
  if (stepTicks(meter) !== 6) return 0;
  return Math.max(0, Math.min(2, Math.trunc(groove.swingTicks)));
}

export function stepTickOffset(meter: Meter, groove: Pick<Groove, 'swingTicks'>, step: number): number {
  return step % 2 === 1 ? effectiveSwingTicks(meter, groove) : 0;
}

/** Absolute tick position of a step inside the cycle, including swing. */
export function stepStartTicks(meter: Meter, groove: Pick<Groove, 'swingTicks'>, step: number): number {
  return step * stepTicks(meter) + stepTickOffset(meter, groove, step);
}

export function cycleQuarterBeats(meter: Meter): number {
  return (meter.stepsPerCycle * 4) / (meter.beatUnit * meter.subdivision);
}

export function formatNumber(value: number, digits = 2): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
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

export function isAccent(value: unknown): value is Accent {
  return typeof value === 'string' && (ACCENTS as readonly string[]).includes(value);
}

export function isLaneId(value: unknown): value is LaneId {
  return typeof value === 'string' && (LANE_IDS as readonly string[]).includes(value);
}

export function isAccentMode(value: unknown): value is AccentMode {
  return typeof value === 'string' && (ACCENT_MODES as readonly string[]).includes(value);
}

/** Structural validation for a meter. Returns human-readable errors (empty = valid). */
export function validateMeter(meter: Meter): string[] {
  const errors: string[] = [];
  if (!isRecord(meter)) return ['Meter is not an object.'];
  if (typeof meter.id !== 'string' || !meter.id.trim()) errors.push('Meter id is missing.');
  if (typeof meter.name !== 'string' || !meter.name.trim()) errors.push('Meter name is missing.');
  if (!isPositiveInt(meter.stepsPerCycle) || meter.stepsPerCycle > 128) {
    errors.push('stepsPerCycle must be a positive integer no larger than 128.');
  }
  if (![4, 8, 16].includes(meter.beatUnit)) errors.push('beatUnit must be 4, 8 or 16.');
  if (!isPositiveInt(meter.subdivision)) errors.push('subdivision must be a positive integer.');
  if (!Array.isArray(meter.groups) || meter.groups.length === 0) {
    errors.push('groups must be a non-empty array.');
  } else if (meter.groups.some((g) => !isPositiveInt(g))) {
    errors.push('Every group length must be a positive integer.');
  } else if (isPositiveInt(meter.stepsPerCycle)) {
    const sum = meter.groups.reduce((total, g) => total + g, 0);
    if (sum !== meter.stepsPerCycle) errors.push(`sum(groups) = ${sum} must equal stepsPerCycle = ${meter.stepsPerCycle}.`);
  }
  if (isPositiveInt(meter.stepsPerCycle) && Array.isArray(meter.accentsByStep)) {
    if (meter.accentsByStep.length !== meter.stepsPerCycle) {
      errors.push('accentsByStep.length must equal stepsPerCycle.');
    }
    if (meter.accentsByStep.some((a) => !isAccent(a))) errors.push('accentsByStep contains an unknown accent.');
  } else if (Array.isArray(meter.accentsByStep)) {
    errors.push('accentsByStep must be an array.');
  } else {
    errors.push('accentsByStep is missing.');
  }
  if (isPositiveInt(meter.beatUnit) || [4, 8, 16].includes(meter.beatUnit)) {
    if (isPositiveInt(meter.subdivision)) {
      const ticks = (PPQN * 4) / (meter.beatUnit * meter.subdivision);
      if (!Number.isFinite(ticks) || !Number.isInteger(ticks) || ticks <= 0) {
        errors.push(
          `subdivision ${meter.subdivision} with a ${meter.beatUnit}-note pulse does not give whole 24-PPQN ticks per step.`,
        );
      }
    }
  }
  if (meter.polyrhythm) {
    errors.push(...validatePolyrhythm(meter));
  }
  if (meter.groupLabels && Array.isArray(meter.groups) && meter.groupLabels.length !== meter.groups.length) {
    errors.push('groupLabels must have one label per group.');
  }
  return errors;
}

function validatePolyrhythm(meter: Meter): string[] {
  const poly = meter.polyrhythm as PolyrhythmSpec;
  const errors: string[] = [];
  if (!isRecord(poly)) return ['polyrhythm metadata is invalid.'];
  if (!isPositiveInt(poly.a) || !isPositiveInt(poly.b)) {
    return ['polyrhythm A and B must be positive integers.'];
  }
  const expectedLcm = lcm(poly.a, poly.b);
  if (poly.lcm !== expectedLcm) errors.push('polyrhythm.lcm must equal lcm(A, B).');
  if (meter.stepsPerCycle !== expectedLcm) {
    errors.push('Polyrhythm meters must have lcm(A, B) pulses per cycle.');
  }
  const expectedA = pulseSteps(poly.a, expectedLcm);
  const expectedB = pulseSteps(poly.b, expectedLcm);
  const expectedApex = expectedA.filter((step) => expectedB.includes(step));
  if (!sameNumberArray(poly.aPulseSteps, expectedA)) errors.push('polyrhythm.aPulseSteps is inconsistent.');
  if (!sameNumberArray(poly.bPulseSteps, expectedB)) errors.push('polyrhythm.bPulseSteps is inconsistent.');
  if (!sameNumberArray(poly.apexSteps, expectedApex)) errors.push('polyrhythm.apexSteps is inconsistent.');
  return errors;
}

function pulseSteps(layerCount: number, totalSteps: number): number[] {
  const spacing = totalSteps / layerCount;
  return Array.from({ length: layerCount }, (_, index) => Math.round(index * spacing));
}

function sameNumberArray(a: unknown, b: number[]): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((value, index) => value === b[index]);
}

export function validateGroove(groove: Groove, meter: Meter): string[] {
  const errors: string[] = [];
  if (!isRecord(groove)) return ['Groove is not an object.'];
  if (typeof groove.id !== 'string' || !groove.id.trim()) errors.push('Groove id is missing.');
  if (typeof groove.name !== 'string' || !groove.name.trim()) errors.push('Groove name is missing.');
  if (!isPositiveInt(meter.stepsPerCycle)) return [...errors, 'Cannot validate groove without a valid meter.'];
  if (!Array.isArray(groove.hitsByStep) || groove.hitsByStep.length !== meter.stepsPerCycle) {
    errors.push(`hitsByStep must have exactly ${meter.stepsPerCycle} steps.`);
  } else {
    groove.hitsByStep.forEach((hits, step) => {
      if (!Array.isArray(hits)) {
        errors.push(`hitsByStep[${step}] must be an array.`);
        return;
      }
      const lanesUsed = new Set<LaneId>();
      hits.forEach((hit, index) => {
        if (!isRecord(hit)) {
          errors.push(`Hit ${index} at step ${step + 1} is not an object.`);
          return;
        }
        if (!isLaneId(hit.lane)) errors.push(`Step ${step + 1} hit ${index + 1} has an invalid lane.`);
        if (!isAccent(hit.accent)) errors.push(`Step ${step + 1} hit ${index + 1} has an invalid accent.`);
        if (typeof hit.variant !== 'string' || !SAMPLE_VARIANTS[hit.variant]) {
          errors.push(`Step ${step + 1} hit ${index + 1} references an unknown sample variant.`);
        } else if (isLaneId(hit.lane) && SAMPLE_VARIANTS[hit.variant].lane !== hit.lane) {
          errors.push(`Step ${step + 1}: sample variant "${hit.variant}" belongs to a different lane.`);
        }
        if (hit.fill !== undefined && (typeof hit.fill !== 'number' || !Number.isFinite(hit.fill) || hit.fill < 0 || hit.fill > 100)) {
          errors.push(`Step ${step + 1} hit ${index + 1} has an invalid fill threshold.`);
        }
        if (hit.label !== undefined && typeof hit.label !== 'string') {
          errors.push(`Step ${step + 1} hit ${index + 1} has a non-string label.`);
        }
        if (isLaneId(hit.lane)) {
          if (lanesUsed.has(hit.lane)) errors.push(`Step ${step + 1} has more than one "${hit.lane}" hit.`);
          lanesUsed.add(hit.lane);
        }
      });
    });
  }
  if (!Array.isArray(groove.lanes) || groove.lanes.length === 0) {
    errors.push('groove.lanes must be a non-empty array.');
  } else {
    if (groove.lanes.some((lane) => !isLaneId(lane))) errors.push('groove.lanes contains an invalid lane.');
    if (new Set(groove.lanes).size !== groove.lanes.length) errors.push('groove.lanes contains duplicates.');
    const ordered = [...groove.lanes].sort((left, right) => LANE_IDS.indexOf(left) - LANE_IDS.indexOf(right));
    if (ordered.some((lane, index) => lane !== groove.lanes[index])) errors.push('groove.lanes is not in display order.');
    if (Array.isArray(groove.hitsByStep)) {
      for (const hits of groove.hitsByStep) {
        if (!Array.isArray(hits)) continue;
        for (const hit of hits) {
          if (isRecord(hit) && isLaneId(hit.lane) && !groove.lanes.includes(hit.lane)) {
            errors.push(`Lane "${hit.lane}" has hits but is missing from groove.lanes.`);
          }
        }
      }
    }
  }
  if (groove.labelsByStep && Array.isArray(groove.hitsByStep) && groove.labelsByStep.length !== groove.hitsByStep.length) {
    errors.push('labelsByStep must match the number of steps.');
  }
  if (groove.markersByStep && Array.isArray(groove.hitsByStep) && groove.markersByStep.length !== groove.hitsByStep.length) {
    errors.push('markersByStep must match the number of steps.');
  }
  if (typeof groove.bpm !== 'number' || !Number.isFinite(groove.bpm) || groove.bpm < MIN_BPM || groove.bpm > MAX_BPM) {
    errors.push(`Groove BPM must be between ${MIN_BPM} and ${MAX_BPM}.`);
  }
  if (!Array.isArray(groove.bpmRange) || groove.bpmRange.length !== 2) {
    errors.push('Groove bpmRange is invalid.');
  }
  if (!Number.isInteger(groove.swingTicks) || groove.swingTicks < 0 || groove.swingTicks > 2) {
    errors.push('swingTicks must be an integer between 0 and 2.');
  }
  if (typeof groove.density !== 'number' || groove.density < 0 || groove.density > 100) {
    errors.push('Groove density must be between 0 and 100.');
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
  return (
    Number.isInteger(a) &&
    Number.isInteger(b) &&
    a >= 2 &&
    a <= 8 &&
    b >= 2 &&
    b <= 8 &&
    lcm(a, b) <= 30
  );
}

export const RATIO_OPTIONS: Array<{ a: number; b: number; lcm: number; label: string }> = [
  [2, 3],
  [3, 2],
  [3, 4],
  [4, 3],
  [2, 5],
  [5, 2],
  [3, 5],
  [5, 3],
  [4, 5],
  [5, 4],
  [2, 7],
  [7, 2],
  [3, 7],
  [7, 3],
  [4, 7],
  [7, 4],
  [5, 6],
  [6, 5],
].map(([a, b]) => {
  const l = lcm(a, b);
  return { a, b, lcm: l, label: `${a}:${b} · ${l} pulses` };
});

export function makePolyrhythmMeter(a: number, b: number): Meter {
  const A = Math.trunc(a);
  const B = Math.trunc(b);
  if (A < 2 || A > 8 || B < 2 || B > 8 || lcm(A, B) > 30) {
    throw new Error('Polyrhythm ratios need A and B between 2 and 8 with lcm(A, B) ≤ 30.');
  }
  const L = lcm(A, B);
  const aPulseSteps = pulseSteps(A, L);
  const bPulseSteps = pulseSteps(B, L);
  const apexSteps = aPulseSteps.filter((step) => bPulseSteps.includes(step));
  const subdivision = choosePolySubdivision(L);
  const groupSpacing = L / A;
  const groups = Array.from({ length: A }, () => groupSpacing);
  const accentsByStep: Accent[] = Array.from({ length: L }, (_, step) => {
    if (apexSteps.includes(step)) return 'apex';
    if (aPulseSteps.includes(step)) return 'group';
    if (bPulseSteps.includes(step)) return 'backbeat';
    return 'ghost';
  });
  const poly: PolyrhythmSpec = { a: A, b: B, lcm: L, aPulseSteps, bPulseSteps, apexSteps };
  return {
    id: `poly-${A}-${B}`,
    name: `Polyrhythm ${A}:${B}`,
    stepsPerCycle: L,
    subdivision,
    beatUnit: 4,
    groups,
    accentsByStep,
    polyrhythm: poly,
    metricLabel: `${A}:${B}`,
    groupLabels: aPulseSteps.map((_, index) => `A${index + 1}`),
    description: `${A} evenly spaced pulses against ${B}, over the least common multiple of ${L} pulses. Coincidences (apex): ${apexSteps.map((s) => s + 1).join(', ')}.`,
    builtin: false,
  };
}

export function makePolyrhythmGroove(meter: Meter): Groove {
  if (!meter.polyrhythm) throw new Error('A polyrhythm meter is required to generate a polyrhythm groove.');
  const { a, b, aPulseSteps, bPulseSteps, apexSteps } = meter.polyrhythm;
  const steps = meter.stepsPerCycle;
  const grid = emptyGrid(steps);
  const kickSteps = new Set(aPulseSteps);
  const snareSteps = new Set(bPulseSteps.filter((step) => !kickSteps.has(step)));

  for (const step of aPulseSteps) {
    addHit(grid, step, 'kick', 'kick', apexSteps.includes(step) ? 'apex' : 'group');
  }
  for (const step of snareSteps) {
    addHit(grid, step, 'snare', 'snareCenter', 'backbeat');
  }
  for (const step of apexSteps) {
    addHit(grid, step, 'cymbal', step === 0 ? 'crash' : 'rideBell', 'apex');
  }
  const subdivision = meter.subdivision;
  for (let step = 0; step < steps; step += 1) {
    if (step % subdivision === 0) {
      addHit(grid, step, 'hat', 'hatClosed', step === 0 ? 'group' : 'khali');
    } else if (subdivision >= 2 && step % subdivision === Math.floor(subdivision / 2)) {
      addHit(grid, step, 'hat', 'hatClosed', 'ghost');
    }
  }

  return {
    id: `poly-${a}-${b}-groove`,
    meterId: meter.id,
    name: `${a}:${b} Polyrhythm`,
    style: 'Generative polyrhythm',
    description: `Kick carries the ${a}-pulse layer, snare carries the ${b}-pulse layer, and the cymbal marks every deterministic coincidence (apex). Ghost hats fill the spaces as density rises.`,
    counting: `Kick on A-pulses ${aPulseSteps.map((s) => s + 1).join(', ')} · Snare on B-pulses ${bPulseSteps.map((s) => s + 1).join(', ')} · Apex at ${apexSteps.map((s) => s + 1).join(', ')}.`,
    bpm: 96,
    bpmRange: [72, 116],
    swingTicks: 0,
    density: 45,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
    builtin: false,
  };
}

/* ------------------------------------------------------------------ */
/* Groove construction helpers                                        */
/* ------------------------------------------------------------------ */

function emptyGrid(steps: number): GrooveHit[][] {
  return Array.from({ length: steps }, () => []);
}

function addHit(
  grid: GrooveHit[][],
  step: number,
  lane: LaneId,
  variant: string,
  accent: Accent,
  label?: string,
  fill?: number,
): void {
  if (!grid[step]) throw new Error(`Step ${step} is outside the groove grid.`);
  const hit: GrooveHit = { lane, accent, variant };
  if (label) hit.label = label;
  if (fill !== undefined) hit.fill = fill;
  grid[step].push(hit);
}

/* ------------------------------------------------------------------ */
/* Built-in meters                                                    */
/* ------------------------------------------------------------------ */

const ghostAt = (steps: number, spots: Record<number, Accent>): Accent[] =>
  Array.from({ length: steps }, (_, step) => spots[step] ?? 'ghost');

export const BUILTIN_METERS: Meter[] = [
  {
    id: 'meter-44',
    name: '4/4 — Divisive',
    stepsPerCycle: 16,
    subdivision: 4,
    beatUnit: 4,
    groups: [4, 4, 4, 4],
    accentsByStep: ghostAt(16, { 0: 'sam', 4: 'group', 8: 'group', 12: 'group' }),
    metricLabel: '4/4',
    groupLabels: ['1', '2', '3', '4'],
    description: 'Four quarter-note beats, each divided into four 16th-note cells. Every beat is a group of 4 cells.',
    builtin: true,
  },
  {
    id: 'meter-54',
    name: '5/4 — 3+2',
    stepsPerCycle: 20,
    subdivision: 4,
    beatUnit: 4,
    groups: [12, 8],
    accentsByStep: ghostAt(20, { 0: 'sam', 4: 'group', 8: 'group', 12: 'group', 16: 'group' }),
    metricLabel: '3+2',
    groupLabels: ['3', '2'],
    description: 'Five quarter-note pulses grouped 3+2. The 16th-note grid spans 12 + 8 cells, with group starts on beats 1 and 4.',
    builtin: true,
  },
  {
    id: 'meter-78',
    name: '7/8 — Aksak 2+2+3',
    stepsPerCycle: 14,
    subdivision: 2,
    beatUnit: 8,
    groups: [4, 4, 6],
    accentsByStep: ghostAt(14, { 0: 'sam', 4: 'group', 8: 'group' }),
    metricLabel: '2+2+3',
    groupLabels: ['2', '2', '3'],
    description: 'Seven eighth-note pulses grouped 2+2+3, each split into two 16th cells (4 + 4 + 6 cells). Cycle length is 3.5 quarter notes.',
    builtin: true,
  },
  {
    id: 'meter-34',
    name: '3:4 — Polyrhythm',
    stepsPerCycle: 12,
    subdivision: 4,
    beatUnit: 4,
    groups: [4, 4, 4],
    accentsByStep: ['apex', 'ghost', 'ghost', 'backbeat', 'group', 'ghost', 'backbeat', 'ghost', 'group', 'backbeat', 'ghost', 'ghost'],
    polyrhythm: {
      a: 3,
      b: 4,
      lcm: 12,
      aPulseSteps: [0, 4, 8],
      bPulseSteps: [0, 3, 6, 9],
      apexSteps: [0],
    },
    metricLabel: '3:4',
    groupLabels: ['A1', 'A2', 'A3'],
    description: 'Three evenly spaced pulses (steps 1, 5, 9) against four (steps 1, 4, 7, 10) over lcm(3,4) = 12 cells. Both layers coincide only at step 1 (apex).',
    builtin: true,
  },
  {
    id: 'meter-teental',
    name: 'Teental — 16 matras',
    stepsPerCycle: 16,
    subdivision: 1,
    beatUnit: 4,
    groups: [4, 4, 4, 4],
    accentsByStep: ghostAt(16, { 0: 'sam', 4: 'group', 8: 'khali', 12: 'group' }),
    metricLabel: '4+4+4+4',
    groupLabels: ['4', '4', '4', '4'],
    description: 'Sixteen matras (quarter-note pulses) in four vibhagas of four. Sam at matra 1, Tali at matras 5 and 13, Khali at matra 9.',
    builtin: true,
  },
];

/* ------------------------------------------------------------------ */
/* Built-in grooves                                                   */
/* ------------------------------------------------------------------ */

function makeRockPop(): Groove {
  const grid = emptyGrid(16);
  addHit(grid, 0, 'kick', 'kick', 'sam');
  addHit(grid, 8, 'kick', 'kick', 'group');
  addHit(grid, 10, 'kick', 'kick', 'group');
  addHit(grid, 4, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 12, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 15, 'snare', 'snareCenter', 'ghost');
  for (const step of [0, 4, 8, 12]) addHit(grid, step, 'hat', 'hatClosed', 'group');
  for (const step of [2, 6, 10]) addHit(grid, step, 'hat', 'hatClosed', 'khali');
  addHit(grid, 14, 'hat', 'hatOpen', 'group');
  for (const step of [1, 3, 5, 7, 9, 11, 13]) addHit(grid, step, 'hat', 'hatClosed', 'ghost');
  return {
    id: 'rock-pop',
    meterId: 'meter-44',
    name: 'Rock / Pop Backbeat',
    style: 'Rock · Pop',
    description: 'The standard backbeat pocket: kick on 1, 3 and the “and” of 3; snare on 2 and 4; closed 8th-note hats with an open hat on 4& that is choked on the next downbeat.',
    counting: 'Kick 1, 3, 3& · Snare 2, 4 · Hats on 8ths, open hat on 4&. Density adds 16th ghost hats (1e, 1a, 2e, 2a, 3e, 3a, 4e) and a soft snare pickup on 4a.',
    bpm: 100,
    bpmRange: [84, 126],
    swingTicks: 0,
    density: 55,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat'],
    builtin: true,
  };
}

function makeFourFloor(): Groove {
  const grid = emptyGrid(16);
  for (const step of [0, 4, 8, 12]) addHit(grid, step, 'kick', 'kick', step === 0 ? 'sam' : 'group');
  addHit(grid, 4, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 12, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 7, 'snare', 'snareCenter', 'ghost');
  addHit(grid, 15, 'snare', 'snareCenter', 'ghost');
  for (const step of [0, 4, 8, 12]) addHit(grid, step, 'hat', 'hatClosed', 'group');
  for (const step of [2, 6, 10, 14]) addHit(grid, step, 'hat', 'hatOpen', 'group');
  for (let step = 1; step < 16; step += 2) addHit(grid, step, 'perc', 'shaker', 'ghost');
  return {
    id: 'four-floor',
    meterId: 'meter-44',
    name: 'Four-on-the-Floor Pop / Disco',
    style: 'Disco · Dance-pop',
    description: 'Four-on-the-floor kick, snare on 2 and 4, closed hats on the beats and open hats on every offbeat 8th. Each open hat is choked by the following closed hat.',
    counting: 'Kick 1, 2, 3, 4 · Snare 2, 4 · Closed hat on beats, open hat on every & (1&, 2&, 3&, 4&). Density adds 16th shaker and ghost snares on 2a, 4a.',
    bpm: 118,
    bpmRange: [100, 126],
    swingTicks: 0,
    density: 50,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat', 'perc'],
    builtin: true,
  };
}

function makeBoomBap(): Groove {
  const grid = emptyGrid(16);
  addHit(grid, 0, 'kick', 'kick', 'sam');
  addHit(grid, 7, 'kick', 'kick', 'group');
  addHit(grid, 10, 'kick', 'kick', 'group');
  addHit(grid, 4, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 12, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 15, 'snare', 'snareCenter', 'ghost');
  for (const step of [0, 4, 8, 12]) addHit(grid, step, 'hat', 'hatClosed', 'group');
  for (const step of [2, 6, 10, 14]) addHit(grid, step, 'hat', 'hatClosed', 'khali');
  for (const step of [1, 3, 5, 7, 9, 11, 13, 15]) addHit(grid, step, 'hat', 'hatClosed', 'ghost');
  return {
    id: 'boom-bap',
    meterId: 'meter-44',
    name: 'Boom-Bap (16th swing)',
    style: 'Hip-hop · Lo-fi',
    description: 'Kick on 1, the “a” of 2 and the “and” of 3; snare on 2 and 4; 8th-note hats with swung 16th ghost hats. Two ticks of 16th swing at 24 PPQN (66.7%) delay every odd 16th step.',
    counting: 'Kick 1, 2a, 3& · Snare 2, 4 · Hats on 4 and 8ths, ghost 16ths on every e and a. Swing = 2 ticks (66.7%). Density adds ghost hats and a soft snare on 4a.',
    bpm: 88,
    bpmRange: [78, 96],
    swingTicks: 2,
    density: 60,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat'],
    builtin: true,
  };
}

function addFiveFourHatPattern(grid: GrooveHit[][]): void {
  // 8th-note hats across 5 beats; open hat on 4& (cell 14) is choked by beat 5 (cell 16).
  for (const step of [0, 4, 8, 12, 16]) addHit(grid, step, 'hat', 'hatClosed', 'group');
  for (const step of [2, 6, 10, 18]) addHit(grid, step, 'hat', 'hatClosed', 'khali');
  addHit(grid, 14, 'hat', 'hatOpen', 'group');
  for (const step of [1, 3, 5, 7, 9, 11, 13, 17, 19]) addHit(grid, step, 'hat', 'hatClosed', 'ghost');
}

function makeOddRock(): Groove {
  const grid = emptyGrid(20);
  addHit(grid, 0, 'kick', 'kick', 'sam');
  addHit(grid, 8, 'kick', 'kick', 'group');
  addHit(grid, 12, 'kick', 'kick', 'group');
  addHit(grid, 4, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 16, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 11, 'snare', 'snareCenter', 'ghost');
  addFiveFourHatPattern(grid);
  return {
    id: 'odd-rock-3-2',
    meterId: 'meter-54',
    name: '5/4 Odd Rock (3+2)',
    style: 'Odd-meter rock',
    description: 'A 3+2 rock groove: the 3-group moves kick–snare–kick (pulses 1, 2, 3) and the 2-group answers kick–snare (pulses 4, 5). Hats run in 8ths with an open hat lifting into pulse 5.',
    counting: 'Group 1 (3): Kick 1, Snare 2, Kick 3. Group 2 (2): Kick 4, Snare 5. Open hat on 4&. Density adds 16th ghost hats and a ghost snare pickup on 3a.',
    bpm: 112,
    bpmRange: [96, 132],
    swingTicks: 0,
    density: 45,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat'],
    builtin: true,
  };
}

function makeOddSyncopated(): Groove {
  const grid = emptyGrid(20);
  addHit(grid, 0, 'kick', 'kick', 'sam');
  addHit(grid, 6, 'kick', 'kick', 'group');
  addHit(grid, 12, 'kick', 'kick', 'group');
  addHit(grid, 18, 'kick', 'kick', 'group');
  addHit(grid, 4, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 16, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 11, 'snare', 'snareCenter', 'ghost');
  addFiveFourHatPattern(grid);
  return {
    id: 'odd-syncopated-3-2',
    meterId: 'meter-54',
    name: '5/4 Syncopated Groove (3+2)',
    style: 'Odd-meter rock · Fusion',
    description: 'Kick anchors the 3+2 group starts on pulses 1 and 4, then syncopates with 2& and 5&. Snare stays on pulses 2 and 5; hats run in 8ths with an open hat on 4&.',
    counting: 'Kick 1, 2&, 4, 5& · Snare 2, 5 · Open hat 4&. Group starts stay on 1 and 4. Density adds 16th ghost hats and a ghost snare pickup on 3a.',
    bpm: 108,
    bpmRange: [96, 126],
    swingTicks: 0,
    density: 45,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat'],
    builtin: true,
  };
}

function addSevenEightHatPattern(grid: GrooveHit[][]): void {
  // 7 eighth pulses => cells 0,2,4,6,8,10,12. Open hat on pulse 6 (cell 10) choked at pulse 7 (cell 12).
  for (const step of [0, 4, 8, 12]) addHit(grid, step, 'hat', 'hatClosed', 'group');
  for (const step of [2, 6]) addHit(grid, step, 'hat', 'hatClosed', 'khali');
  addHit(grid, 10, 'hat', 'hatOpen', 'group');
  for (const step of [1, 3, 5, 7, 9, 13]) addHit(grid, step, 'hat', 'hatClosed', 'ghost');
}

function makeAksakRock(): Groove {
  const grid = emptyGrid(14);
  addHit(grid, 0, 'kick', 'kick', 'sam');
  addHit(grid, 6, 'kick', 'kick', 'group');
  addHit(grid, 8, 'kick', 'kick', 'group');
  addHit(grid, 4, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 12, 'snare', 'snareCenter', 'backbeat');
  addSevenEightHatPattern(grid);
  return {
    id: 'aksak-rock-7-8',
    meterId: 'meter-78',
    name: '7/8 Aksak Rock (2+2+3)',
    style: 'Balkan · Odd-meter rock',
    description: 'A driving 2+2+3 groove. The group anchors are unmistakable: kick on pulse 1, snare on pulse 3, kick on pulse 5. An extra kick on pulse 4 pushes into the 3-group; the open hat on pulse 6 lifts into pulse 7.',
    counting: 'Eighth pulses 1–7 grouped 2+2+3. Kick 1, 4, 5 · Snare 3, 7 · Hats on every eighth, open hat on 6. Density adds 16th ghost hats inside the groups.',
    bpm: 108,
    bpmRange: [96, 126],
    swingTicks: 0,
    density: 50,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat'],
    builtin: true,
  };
}

function makeHalfTimeAksak(): Groove {
  const grid = emptyGrid(14);
  addHit(grid, 0, 'kick', 'kick', 'sam');
  addHit(grid, 8, 'kick', 'kick', 'group');
  addHit(grid, 4, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 12, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 6, 'toms', 'lowTom', 'group');
  addSevenEightHatPattern(grid);
  return {
    id: 'half-time-7-8',
    meterId: 'meter-78',
    name: '7/8 Half-Time Drive (2+2+3)',
    style: 'Balkan · Half-time',
    description: 'A roomier 2+2+3 feel: kick only on group starts 1 and 5, snare on pulses 3 and 7, and a low tom answering on pulse 4 under the open hat on pulse 6. Slower and heavier than the aksak rock groove.',
    counting: 'Eighth pulses 1–7 grouped 2+2+3. Kick 1, 5 · Snare 3, 7 · Low tom 4 · Hats on every eighth, open hat on 6.',
    bpm: 96,
    bpmRange: [84, 112],
    swingTicks: 0,
    density: 40,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat', 'toms'],
    builtin: true,
  };
}

function makeThreeFourPocket(): Groove {
  const grid = emptyGrid(12);
  // 3-layer: cells 0, 4, 8 (quarter notes). 4-layer: cells 0, 3, 6, 9 (dotted eighths).
  addHit(grid, 0, 'kick', 'kick', 'apex');
  addHit(grid, 4, 'kick', 'kick', 'group');
  addHit(grid, 8, 'kick', 'kick', 'group');
  for (const step of [3, 6, 9]) addHit(grid, step, 'snare', 'snareCenter', 'backbeat');
  addHit(grid, 0, 'cymbal', 'rideBell', 'apex');
  for (const step of [0, 4, 8]) addHit(grid, step, 'hat', 'hatClosed', 'group');
  for (const step of [2, 6, 10]) addHit(grid, step, 'hat', 'hatClosed', 'khali');
  for (const step of [1, 3, 5, 7, 9, 11]) addHit(grid, step, 'hat', 'hatClosed', 'ghost');
  return {
    id: 'three-four-pocket',
    meterId: 'meter-34',
    name: '3:4 Polyrhythm Groove',
    style: 'Polyrhythm · Cross-rhythm',
    description: 'Kick plays the 3-pulse layer (quarter notes on steps 1, 5, 9), snare answers with the 4-pulse layer (steps 1, 4, 7, 10), and a ride bell marks the apex at step 1. 16th hats keep time while ghost 16ths thicken the groove.',
    counting: 'Count 3 beats of 16ths (12 cells). 3-layer kick: 1, 5, 9. 4-layer snare: 1, 4, 7, 10. Apex: step 1. Hats on 8ths; density adds 16th ghost hats.',
    bpm: 96,
    bpmRange: [72, 112],
    swingTicks: 0,
    density: 55,
    hitsByStep: grid,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
    builtin: true,
  };
}

const TEENTAL_BOLS = [
  'Dha', 'Dhin', 'Dhin', 'Dha',
  'Dha', 'Dhin', 'Dhin', 'Dha',
  'Dha', 'Tin', 'Tin', 'Ta',
  'Ta', 'Dhin', 'Dhin', 'Dha',
];

function makeTeentalTheka(): Groove {
  const grid = emptyGrid(16);

  // Bayan (left, bass). Khali section (steps 9–13, cells 8–12) is dayan-only.
  const bayan: Array<[number, Accent, string]> = [
    [0, 'sam', 'Dha'], [1, 'group', 'Dhin'], [2, 'group', 'Dhin'], [3, 'group', 'Dha'],
    [4, 'backbeat', 'Dha'], [5, 'group', 'Dhin'], [6, 'group', 'Dhin'], [7, 'group', 'Dha'],
    [13, 'group', 'Dhin'], [14, 'group', 'Dhin'], [15, 'group', 'Dha'],
  ];
  // Dayan (right, treble). Step 8 is bol "Dha" in the khali, played on dayan alone.
  const dayan: Array<[number, string, Accent, string]> = [
    [0, 'tablaNa', 'sam', 'Dha'], [1, 'tablaTin', 'group', 'Dhin'], [2, 'tablaTin', 'group', 'Dhin'], [3, 'tablaNa', 'group', 'Dha'],
    [4, 'tablaNa', 'backbeat', 'Dha'], [5, 'tablaTin', 'group', 'Dhin'], [6, 'tablaTin', 'group', 'Dhin'], [7, 'tablaNa', 'group', 'Dha'],
    [8, 'tablaNa', 'khali', 'Dha'], [9, 'tablaTin', 'khali', 'Tin'], [10, 'tablaTin', 'khali', 'Tin'],
    [11, 'tablaTa', 'khali', 'Ta'], [12, 'tablaTa', 'backbeat', 'Ta'],
    [13, 'tablaTin', 'group', 'Dhin'], [14, 'tablaTin', 'group', 'Dhin'], [15, 'tablaNa', 'group', 'Dha'],
  ];

  for (const [step, accent, label] of bayan) addHit(grid, step, 'bayan', 'tablaGhe', accent, label);
  for (const [step, variant, accent, label] of dayan) addHit(grid, step, 'dayan', variant, accent, label);

  const markersByStep: (string | null)[] = Array.from({ length: 16 }, () => null);
  markersByStep[0] = 'Sam X';
  markersByStep[4] = 'Tali 2';
  markersByStep[8] = 'Khali 0';
  markersByStep[12] = 'Tali 3';

  return {
    id: 'teental-theka',
    meterId: 'meter-teental',
    name: 'Teental Theka',
    style: 'Hindustani · Tabla theka',
    description: 'The canonical 16-matra Teental theka on sampled bayan and dayan. Dha and Dhin are live two-drum layers (na/tun + ghe); Tin is open dayan and Ta is dry dayan. The khali vibhag and its closing Ta are dayan-only, with no bayan.',
    counting: 'Bols: Dha Dhin Dhin Dha | Dha Dhin Dhin Dha | Dha Tin Tin Ta | Ta Dhin Dhin Dha. Sam = matra 1 (X); Tali = matras 5 and 13 (2, 3); Khali = matra 9 (0).',
    bpm: 84,
    bpmRange: [60, 140],
    swingTicks: 0,
    density: 60,
    hitsByStep: grid,
    labelsByStep: [...TEENTAL_BOLS],
    markersByStep,
    lanes: ['bayan', 'dayan'],
    builtin: true,
  };
}

export const BUILTIN_GROOVES: Groove[] = [
  makeRockPop(),
  makeFourFloor(),
  makeBoomBap(),
  makeOddRock(),
  makeOddSyncopated(),
  makeAksakRock(),
  makeHalfTimeAksak(),
  makeThreeFourPocket(),
  makeTeentalTheka(),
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

/**
 * Builds a simple editable groove for a custom meter:
 * kick on group starts, snare on the second pulse of each group (when present),
 * hats on every pulse, and ghost hats on the remaining subdivision cells.
 */
export function createBasicGroove(meter: Meter): Groove {
  const steps = meter.stepsPerCycle;
  const s = meter.subdivision;
  const grid = emptyGrid(steps);
  const pulseGroups = meter.groups.map((group) => group / s);
  const allGroupsIntegral = pulseGroups.every((count) => Number.isInteger(count) && count >= 1);
  const groupStarts: number[] = [];
  let cursor = 0;
  for (const group of meter.groups) {
    groupStarts.push(cursor);
    cursor += group;
  }
  const groupStartSet = new Set(groupStarts);
  const beatSet = new Set<number>();
  for (const start of groupStarts) {
    const groupLen = meter.groups[groupStarts.indexOf(start)];
    for (let cell = start; cell < start + groupLen; cell += s) beatSet.add(cell);
  }

  groupStarts.forEach((start, groupIndex) => {
    addHit(grid, start, 'kick', 'kick', start === 0 ? 'sam' : 'group');
    const pulsesInGroup = allGroupsIntegral ? pulseGroups[groupIndex] : Math.floor(meter.groups[groupIndex] / s);
    if (pulsesInGroup >= 2) {
      const snareStep = start + s;
      if (snareStep < steps) addHit(grid, snareStep, 'snare', 'snareCenter', 'backbeat');
    }
  });
  for (let step = 0; step < steps; step += 1) {
    if (beatSet.has(step)) {
      addHit(grid, step, 'hat', 'hatClosed', groupStartSet.has(step) ? 'group' : 'khali');
    } else if (step % s !== 0) {
      addHit(grid, step, 'hat', 'hatClosed', 'ghost');
    }
  }
  return {
    id: `basic-${meter.id}`,
    meterId: meter.id,
    name: 'Basic editable groove',
    style: 'Custom · Starter pattern',
    description: 'A starter groove generated for your custom meter: kick on group starts, snare on the second pulse of each group, hats on pulse cells, and optional ghost subdivisions. Click cells to make it your own.',
    counting: `Group starts at steps ${groupStarts.map((step) => step + 1).join(', ')} · pulse cells every ${s} step${s === 1 ? '' : 's'} · density adds off-pulse ghost hats.`,
    bpm: 100,
    bpmRange: [60, 140],
    swingTicks: 0,
    density: 45,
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
  const rawParts = draft.groupsText
    .split(/[+,]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const groups = rawParts.map((part) => Number(part));
  if (groups.length === 0) errors.push('Enter group lengths in steps, for example 12+8.');
  if (groups.some((value) => !Number.isInteger(value) || value <= 0)) {
    errors.push('Every group length must be a positive whole number of steps.');
  }
  if (isPositiveInt(draft.subdivision) && groups.length > 0) {
    if (groups.some((value) => Number.isInteger(value) && value > 0 && value % draft.subdivision !== 0)) {
      errors.push(`Each group must be a multiple of ${draft.subdivision} so it contains whole pulses.`);
    }
  }
  const steps = groups.reduce((total, value) => total + (Number.isFinite(value) ? value : 0), 0);
  if (steps <= 0) errors.push('The meter needs at least one step.');
  if (steps > MAX_METER_STEPS) errors.push(`Keep the grid at ${MAX_METER_STEPS} steps or fewer.`);
  if ([4, 8, 16].includes(draft.beatUnit) && isPositiveInt(draft.subdivision)) {
    const ticks = (PPQN * 4) / (draft.beatUnit * draft.subdivision);
    if (!Number.isInteger(ticks) || ticks <= 0) {
      errors.push(
        `With a ${draft.beatUnit}-note pulse, choose a subdivision that yields whole 24-PPQN ticks per step (for example 1, 2, 3, 4, 6, 8, 12 or 24 for quarter-note pulses).`,
      );
    }
  }
  if (errors.length > 0) return { errors };

  const pulseGroups = groups.map((value) => value / draft.subdivision);
  const groupStarts: number[] = [];
  let cursor = 0;
  for (const group of groups) {
    groupStarts.push(cursor);
    cursor += group;
  }
  const accentsByStep: Accent[] = Array.from({ length: steps }, () => 'ghost');
  groupStarts.forEach((start, index) => {
    accentsByStep[start] = index === 0 ? 'sam' : 'group';
  });

  const meter: Meter = {
    id: 'custom-meter',
    name,
    stepsPerCycle: steps,
    subdivision: draft.subdivision,
    beatUnit: draft.beatUnit as BeatUnit,
    groups,
    accentsByStep,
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

/* ------------------------------------------------------------------ */
/* Shared step resolution: authentic / flat / apex + density          */
/* ------------------------------------------------------------------ */

function stableHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function deterministicFillRank(step: number, hit: Pick<GrooveHit, 'lane' | 'variant'>, meterId: string): number {
  const hash = stableHash(`${meterId}|${step}|${hit.lane}|${hit.variant}`);
  return 1 + (hash % 100);
}

export function isHitApexTier(step: number, baseAccent: Accent): boolean {
  return step === 0 || baseAccent === 'sam' || baseAccent === 'apex';
}

export function resolveArticulation(mode: AccentMode, baseAccent: Accent, apexTier: boolean): Articulation {
  if (mode === 'authentic') return baseAccent;
  if (mode === 'flat') return 'neutral';
  return apexTier ? baseAccent : 'ghost';
}

/**
 * Resolve one column of a groove. This is the single source of truth used by
 * the UI, scheduler, drone ducking and MIDI export.
 */
export function resolveHitsForStep(
  meter: Meter,
  groove: Groove,
  step: number,
  mode: AccentMode,
  density: number,
): ResolvedHit[] {
  const hits = groove.hitsByStep[step] ?? [];
  const clampedDensity = Math.max(0, Math.min(100, density));
  return hits.map((hit) => {
    const isFill = hit.accent === 'ghost';
    const fillRank = isFill
      ? Math.max(1, Math.min(100, hit.fill ?? deterministicFillRank(step, hit, meter.id)))
      : 0;
    const included = !isFill || clampedDensity >= fillRank;
    const apexTier = isHitApexTier(step, hit.accent);
    return {
      step,
      lane: hit.lane,
      variant: hit.variant,
      baseAccent: hit.accent,
      articulation: resolveArticulation(mode, hit.accent, apexTier),
      label: hit.label,
      isFill,
      included,
      isApexTier: apexTier,
      fillRank,
    };
  });
}

/** Accent cycling order for grid cells: empty -> sam -> backbeat -> group -> apex -> khali -> ghost -> empty. */
export const CELL_ACCENT_CYCLE: Array<Accent | null> = [null, ...ACCENTS];

export function nextCellAccent(current: Accent | null): Accent | null {
  const index = CELL_ACCENT_CYCLE.indexOf(current);
  return CELL_ACCENT_CYCLE[(index + 1) % CELL_ACCENT_CYCLE.length];
}

export const DEFAULT_GROOVE_HITS_BY_ID: Map<string, string> = new Map(
  BUILTIN_GROOVES.map((groove) => [groove.id, JSON.stringify(groove)]),
);

/** Key-order-independent JSON serialisation for authoring comparisons. */
function canonicalStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalStringify(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** True when the working groove no longer matches its built-in authoring (or has edits). */
export function isGrooveEdited(groove: Groove): boolean {
  const original = getBuiltinGroove(groove.id);
  if (!original) return false;
  const currentComparable = { ...groove, builtin: true };
  return canonicalStringify(currentComparable) !== canonicalStringify(original);
}

export function wasMeterCustomised(meter: Meter): boolean {
  const original = getBuiltinMeter(meter.id);
  if (!original) return true;
  // Key order and the informational `builtin` flag must not make a pristine meter look edited.
  return canonicalStringify({ ...meter, builtin: true }) !== canonicalStringify(original);
}

/** Export for tests and callers that need to check a variant id quickly. */
export function hasSampleVariant(variant: string): variant is keyof typeof SAMPLE_VARIANTS {
  return Boolean(SAMPLE_VARIANTS[variant]);
}

export type { SampleVariantDef };

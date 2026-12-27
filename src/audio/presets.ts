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
import { DEFAULT_KIT_ID, SAMPLE_KITS, SAMPLE_VARIANTS, isDrumVoice } from './sampleManifest';

/** Lane of a canonical drum voice, resolved through the default kit. */
function voiceLane(voice: string): LaneId | undefined {
  const variantId = SAMPLE_KITS[DEFAULT_KIT_ID]?.samples[voice];
  return variantId ? SAMPLE_VARIANTS[variantId]?.lane : undefined;
}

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
  downbeat: {
    id: 'downbeat',
    label: 'Downbeat',
    glyph: 'D',
    voice: 'kick',
    gain: 1.0,
    velocity: 126,
    playbackRate: 0.975,
    pitchEnv: { start: 1.0, end: 0.965, time: 0.09 },
    filter: { type: 'lowpass', startHz: 5600, endHz: 480, q: 0.7, time: 0.2 },
    decayScale: 1,
    attack: 0.0012,
    soundLabel: 'Weighty downbeat',
    description: 'Full weight and long body for beat 1 and kick anchors: lower pitch tilt, closing low-pass envelope, natural decay, high-velocity sample layer.',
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
  offbeat: {
    id: 'offbeat',
    label: 'Offbeat',
    glyph: 'O',
    voice: 'hat',
    gain: 0.42,
    velocity: 58,
    playbackRate: 1.04,
    pitchEnv: { start: 1.045, end: 1.028, time: 0.035 },
    filter: { type: 'highpass', startHz: 260, endHz: 460, q: 0.7, time: 0.05 },
    decayScale: 0.55,
    attack: 0.001,
    soundLabel: 'Lighter offbeat hit',
    description: 'Lighter offbeat or supporting stroke (offbeat hats, pickups): low-mid velocity layer, thinned high-pass, raised pitch, shortened 55% decay envelope.',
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
  downbeat: 'Downbeat',
  backbeat: 'Backbeat',
  group: 'Group',
  apex: 'Apex',
  offbeat: 'Offbeat',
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

/**
 * Tempo regulation: round to a whole BPM and clamp into the groove's authored
 * tempo window. Switching grooves keeps the current tempo whenever it already
 * fits; only out-of-range tempos are pulled to the nearest bound.
 */
export function clampBpmToGroove(bpm: number, groove: Pick<Groove, 'bpmRange'>): number {
  const [min, max] = groove.bpmRange;
  const value = Number.isFinite(bpm) ? Math.round(bpm) : groove.bpmRange[0];
  return Math.max(min, Math.min(max, value));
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
        if (typeof hit.variant !== 'string' || !isDrumVoice(hit.variant)) {
          errors.push(`Step ${step + 1} hit ${index + 1} references an unknown voice or sample variant.`);
        } else if (isLaneId(hit.lane) && voiceLane(hit.variant) !== hit.lane) {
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
    description: `${A} evenly spaced pulses against ${B} over the least common multiple of ${L} pulses — a classic cross-rhythm workout. Coincidences (apex): ${apexSteps.map((s) => s + 1).join(', ')}.`,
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
      addHit(grid, step, 'hat', 'hatClosed', step === 0 ? 'group' : 'offbeat');
    } else if (subdivision >= 2 && step % subdivision === Math.floor(subdivision / 2)) {
      addHit(grid, step, 'hat', 'hatClosed', 'ghost');
    }
  }

  return {
    id: `poly-${a}-${b}-groove`,
    meterId: meter.id,
    name: `${a}:${b} Polyrhythm`,
    style: 'Generative polyrhythm',
    description: `A hands-on polyrhythm etude: kick carries the ${a}-pulse layer, snare answers with the ${b}-pulse layer, and the cymbal marks every coincidence (apex). Ghost hats fill the spaces as density rises.`,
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

function metricAccents(groups: number[]): Accent[] {
  const steps = groups.reduce((total, group) => total + group, 0);
  const accents: Accent[] = Array.from({ length: steps }, () => 'ghost');
  let cursor = 0;
  groups.forEach((group, index) => {
    accents[cursor] = index === 0 ? 'downbeat' : 'group';
    cursor += group;
  });
  return accents;
}

interface MeterSpec {
  id: string;
  name: string;
  beatUnit: BeatUnit;
  subdivision: number;
  groups: number[];
  metricLabel: string;
  groupLabels?: string[];
  description: string;
}

function defineMeter(spec: MeterSpec): Meter {
  return {
    id: spec.id,
    name: spec.name,
    stepsPerCycle: spec.groups.reduce((total, group) => total + group, 0),
    subdivision: spec.subdivision,
    beatUnit: spec.beatUnit,
    groups: [...spec.groups],
    accentsByStep: metricAccents(spec.groups),
    metricLabel: spec.metricLabel,
    groupLabels: spec.groupLabels ?? spec.groups.map((group) => String(group / spec.subdivision)),
    description: spec.description,
    builtin: true,
  };
}

/** 16th-note cells per quarter-note pulse: 6 ticks per cell at 24 PPQN. */
const QUARTER_CELLS = 4;
/** 16th-note cells per eighth-note pulse: also 6 ticks per cell at 24 PPQN. */
const EIGHTH_CELLS = 2;

export const BUILTIN_METERS: Meter[] = [
  /* --- Quarter-note signatures (16th-note grid) --- */
  defineMeter({
    id: 'meter-44',
    name: '4/4 — Common time',
    beatUnit: 4,
    subdivision: QUARTER_CELLS,
    groups: [4, 4, 4, 4],
    metricLabel: '4/4',
    groupLabels: ['1', '2', '3', '4'],
    description: 'Four quarter-note beats, each divided into four 16th-note cells. Home base for rock, fusion and prog grooves.',
  }),
  defineMeter({
    id: 'meter-34',
    name: '3/4 — Waltz & prog',
    beatUnit: 4,
    subdivision: QUARTER_CELLS,
    groups: [4, 4, 4],
    metricLabel: '3/4',
    groupLabels: ['1', '2', '3'],
    description: 'Three quarter-note beats of four 16th cells each. A waltz pulse that prog and fusion players drive with 16th-note detail.',
  }),
  defineMeter({
    id: 'meter-24',
    name: '2/4 — Compact drive',
    beatUnit: 4,
    subdivision: QUARTER_CELLS,
    groups: [4, 4],
    metricLabel: '2/4',
    groupLabels: ['1', '2'],
    description: 'Two quarter-note beats of four 16th cells each. A short, punchy cycle for fast riffs and fusion heads.',
  }),
  defineMeter({
    id: 'meter-54',
    name: '5/4 — 3+2',
    beatUnit: 4,
    subdivision: QUARTER_CELLS,
    groups: [12, 8],
    metricLabel: '3+2',
    groupLabels: ['3', '2'],
    description: 'Five quarter-note pulses grouped 3+2 (12 + 8 sixteenth cells). The classic odd-meter prog feel.',
  }),
  defineMeter({
    id: 'meter-54-23',
    name: '5/4 — 2+3',
    beatUnit: 4,
    subdivision: QUARTER_CELLS,
    groups: [8, 12],
    metricLabel: '2+3',
    groupLabels: ['2', '3'],
    description: 'Five quarter-note pulses grouped 2+3 (8 + 12 sixteenth cells). A brighter, jazzier tilt on 5/4.',
  }),
  defineMeter({
    id: 'meter-64',
    name: '6/4 — 3+3',
    beatUnit: 4,
    subdivision: QUARTER_CELLS,
    groups: [12, 12],
    metricLabel: '3+3',
    groupLabels: ['3', '3'],
    description: 'Six quarter-note pulses grouped 3+3 (12 + 12 sixteenth cells). Two three-beat arcs per cycle.',
  }),
  defineMeter({
    id: 'meter-74',
    name: '7/4 — 4+3',
    beatUnit: 4,
    subdivision: QUARTER_CELLS,
    groups: [16, 12],
    metricLabel: '4+3',
    groupLabels: ['4', '3'],
    description: 'Seven quarter-note pulses grouped 4+3 (16 + 12 sixteenth cells). A broad, rolling prog canvas.',
  }),
  defineMeter({
    id: 'meter-94',
    name: '9/4 — 3+3+3',
    beatUnit: 4,
    subdivision: QUARTER_CELLS,
    groups: [12, 12, 12],
    metricLabel: '3+3+3',
    groupLabels: ['3', '3', '3'],
    description: 'Nine quarter-note pulses grouped 3+3+3 (three arcs of 12 sixteenth cells). Slow, cinematic and heavy.',
  }),

  /* --- Odd and compound eighth-note signatures --- */
  defineMeter({
    id: 'meter-58',
    name: '5/8 — 2+3',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [4, 6],
    metricLabel: '2+3',
    groupLabels: ['2', '3'],
    description: 'Five eighth-note pulses grouped 2+3 (4 + 6 sixteenth cells). A nimble odd-meter riff cycle.',
  }),
  defineMeter({
    id: 'meter-58-32',
    name: '5/8 — 3+2',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [6, 4],
    metricLabel: '3+2',
    groupLabels: ['3', '2'],
    description: 'Five eighth-note pulses grouped 3+2 (6 + 4 sixteenth cells). A long-short lift for fusion heads.',
  }),
  defineMeter({
    id: 'meter-68',
    name: '6/8 — 3+3',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [6, 6],
    metricLabel: '3+3',
    groupLabels: ['3', '3'],
    description: 'Six eighth-note pulses grouped 3+3 (6 + 6 sixteenth cells). Two dotted-quarter beats per cycle.',
  }),
  defineMeter({
    id: 'meter-78',
    name: '7/8 — 2+2+3',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [4, 4, 6],
    metricLabel: '2+2+3',
    groupLabels: ['2', '2', '3'],
    description: 'Seven eighth-note pulses grouped 2+2+3 (4 + 4 + 6 sixteenth cells). The best-known odd-meter prog grouping.',
  }),
  defineMeter({
    id: 'meter-78-322',
    name: '7/8 — 3+2+2',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [6, 4, 4],
    metricLabel: '3+2+2',
    groupLabels: ['3', '2', '2'],
    description: 'Seven eighth-note pulses grouped 3+2+2 (6 + 4 + 4 sixteenth cells). A limping, off-kilter 7.',
  }),
  defineMeter({
    id: 'meter-78-232',
    name: '7/8 — 2+3+2',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [4, 6, 4],
    metricLabel: '2+3+2',
    groupLabels: ['2', '3', '2'],
    description: 'Seven eighth-note pulses grouped 2+3+2 (4 + 6 + 4 sixteenth cells). Symmetric outer groups around a long middle.',
  }),
  defineMeter({
    id: 'meter-98',
    name: '9/8 — 3+3+3',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [6, 6, 6],
    metricLabel: '3+3+3',
    groupLabels: ['3', '3', '3'],
    description: 'Nine eighth-note pulses grouped 3+3+3 (6 + 6 + 6 sixteenth cells). Three dotted-quarter beats per cycle.',
  }),
  defineMeter({
    id: 'meter-98-2223',
    name: '9/8 — 2+2+2+3',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [4, 4, 4, 6],
    metricLabel: '2+2+2+3',
    groupLabels: ['2', '2', '2', '3'],
    description: 'Nine eighth-note pulses grouped 2+2+2+3 (4 + 4 + 4 + 6 sixteenth cells). Four short kicks of momentum into a longer landing.',
  }),
  defineMeter({
    id: 'meter-118',
    name: '11/8 — 3+3+3+2',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [6, 6, 6, 4],
    metricLabel: '3+3+3+2',
    groupLabels: ['3', '3', '3', '2'],
    description: 'Eleven eighth-note pulses grouped 3+3+3+2 (6 + 6 + 6 + 4 sixteenth cells). A prog and fusion favourite.',
  }),
  defineMeter({
    id: 'meter-128',
    name: '12/8 — 3+3+3+3',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [6, 6, 6, 6],
    metricLabel: '3+3+3+3',
    groupLabels: ['3', '3', '3', '3'],
    description: 'Twelve eighth-note pulses grouped 3+3+3+3 (four dotted-quarter beats of 6 sixteenth cells). Slow-burn triplet rock.',
  }),
  defineMeter({
    id: 'meter-138',
    name: '13/8 — 3+3+3+4',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [6, 6, 6, 8],
    metricLabel: '3+3+3+4',
    groupLabels: ['3', '3', '3', '4'],
    description: 'Thirteen eighth-note pulses grouped 3+3+3+4 (6 + 6 + 6 + 8 sixteenth cells). Three fast groups landing on a broad four.',
  }),
  defineMeter({
    id: 'meter-158',
    name: '15/8 — 3+3+3+3+3',
    beatUnit: 8,
    subdivision: EIGHTH_CELLS,
    groups: [6, 6, 6, 6, 6],
    metricLabel: '3+3+3+3+3',
    groupLabels: ['3', '3', '3', '3', '3'],
    description: 'Fifteen eighth-note pulses grouped 3+3+3+3+3 (five dotted-quarter beats of 6 sixteenth cells). A rolling five-beat canvas.',
  }),

  /* --- Sixteenth-note signatures --- */
  defineMeter({
    id: 'meter-516',
    name: '5/16 — 2+3',
    beatUnit: 16,
    subdivision: 1,
    groups: [2, 3],
    metricLabel: '2+3',
    groupLabels: ['2', '3'],
    description: 'Five sixteenth-note pulses grouped 2+3. A quick burst riff.',
  }),
  defineMeter({
    id: 'meter-716',
    name: '7/16 — 2+2+3',
    beatUnit: 16,
    subdivision: 1,
    groups: [2, 2, 3],
    metricLabel: '2+2+3',
    groupLabels: ['2', '2', '3'],
    description: 'Seven sixteenth-note pulses grouped 2+2+3. A compact prog riff cell.',
  }),
  defineMeter({
    id: 'meter-916',
    name: '9/16 — 3+3+3',
    beatUnit: 16,
    subdivision: 1,
    groups: [3, 3, 3],
    metricLabel: '3+3+3',
    groupLabels: ['3', '3', '3'],
    description: 'Nine sixteenth-note pulses grouped 3+3+3. Three dotted-eighth beats per cycle.',
  }),
  defineMeter({
    id: 'meter-1116',
    name: '11/16 — 3+3+3+2',
    beatUnit: 16,
    subdivision: 1,
    groups: [3, 3, 3, 2],
    metricLabel: '3+3+3+2',
    groupLabels: ['3', '3', '3', '2'],
    description: 'Eleven sixteenth-note pulses grouped 3+3+3+2.',
  }),
  defineMeter({
    id: 'meter-1316',
    name: '13/16 — 3+3+3+4',
    beatUnit: 16,
    subdivision: 1,
    groups: [3, 3, 3, 4],
    metricLabel: '3+3+3+4',
    groupLabels: ['3', '3', '3', '4'],
    description: 'Thirteen sixteenth-note pulses grouped 3+3+3+4.',
  }),
  defineMeter({
    id: 'meter-1516',
    name: '15/16 — 4+4+4+3',
    beatUnit: 16,
    subdivision: 1,
    groups: [4, 4, 4, 3],
    metricLabel: '4+4+4+3',
    groupLabels: ['4', '4', '4', '3'],
    description: 'Fifteen sixteenth-note pulses grouped 4+4+4+3. Three straight sixteenth groups clipped by one cell.',
  }),
  defineMeter({
    id: 'meter-1716',
    name: '17/16 — 4+4+4+5',
    beatUnit: 16,
    subdivision: 1,
    groups: [4, 4, 4, 5],
    metricLabel: '4+4+4+5',
    groupLabels: ['4', '4', '4', '5'],
    description: 'Seventeen sixteenth-note pulses grouped 4+4+4+5. A showpiece odd-meter riff cycle.',
  }),

  /* --- Built-in polyrhythm --- */
  {
    id: 'meter-poly-34',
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
    description: 'Three evenly spaced pulses (steps 1, 5, 9) against four (steps 1, 4, 7, 10) over lcm(3, 4) = 12 cells. Both layers coincide only at step 1 (apex).',
    builtin: true,
  },
];

/* ------------------------------------------------------------------ */
/* Built-in grooves: fusion & prog rock library                       */
/* ------------------------------------------------------------------ */

function addKicks(grid: GrooveHit[][], steps: number[], firstAccent: Accent = 'downbeat'): void {
  for (const step of steps) addHit(grid, step, 'kick', 'kick', step === 0 ? firstAccent : 'group');
}

function addBackbeats(grid: GrooveHit[][], steps: number[]): void {
  for (const step of steps) addHit(grid, step, 'snare', 'snareCenter', 'backbeat');
}

function addGhostSnare(grid: GrooveHit[][], steps: number[]): void {
  for (const step of steps) addHit(grid, step, 'snare', 'snareCenter', 'ghost');
}

function addToms(grid: GrooveHit[][], hits: Array<[number, string]>): void {
  for (const [step, variant] of hits) addHit(grid, step, 'toms', variant, 'group');
}

function addOpeningAccent(grid: GrooveHit[][]): void {
  // A short, choked crash stab: it accents beat 1 without ringing through the bar.
  addHit(grid, 0, 'cymbal', 'crashChoke', 'apex');
}

function addRideBell(grid: GrooveHit[][], steps: number[]): void {
  for (const step of steps) addHit(grid, step, 'cymbal', 'rideBell', step === 0 ? 'apex' : 'group');
}

/**
 * Closed 8th-note hats across an even-length 16th grid. `strongCells` get the
 * `group` accent and the remaining 8ths are lighter `offbeat` strokes; odd
 * cells are ghost 16ths gated by density. Open hats replace a closed hat at the
 * listed cells and suppress the ghost right after them so they are not choked
 * early.
 */
function addEighthHats(
  grid: GrooveHit[][],
  cells: number,
  options: { strongCells?: number[]; openCells?: number[]; ghost?: boolean } = {},
): void {
  const strong = new Set(options.strongCells ?? []);
  const open = new Set(options.openCells ?? []);
  for (let step = 0; step < cells; step += 2) {
    if (open.has(step)) addHit(grid, step, 'hat', 'hatOpen', 'group');
    else addHit(grid, step, 'hat', 'hatClosed', strong.has(step) ? 'group' : 'offbeat');
  }
  if (options.ghost === false) return;
  for (let step = 1; step < cells; step += 2) {
    if (open.has(step - 1)) continue;
    addHit(grid, step, 'hat', 'hatClosed', 'ghost');
  }
}

/** Hats for 16th-note pulse meters: `group`/`offbeat` closed hats plus optional ghost 16ths. */
function addGridHats(
  grid: GrooveHit[][],
  closedCells: number[],
  options: { strongCells?: number[]; ghostCells?: number[] } = {},
): void {
  const strong = new Set(options.strongCells ?? closedCells);
  for (const step of closedCells) {
    addHit(grid, step, 'hat', 'hatClosed', strong.has(step) ? 'group' : 'offbeat');
  }
  for (const step of options.ghostCells ?? []) addHit(grid, step, 'hat', 'hatClosed', 'ghost');
}

interface GrooveSpec {
  id: string;
  meterId: string;
  name: string;
  style: string;
  description: string;
  counting: string;
  bpm: number;
  bpmRange: [number, number];
  swingTicks?: number;
  density: number;
  lanes: LaneId[];
  labelsByStep?: (string | null)[];
  markersByStep?: (string | null)[];
}

function defineGroove(grid: GrooveHit[][], spec: GrooveSpec): Groove {
  const groove: Groove = {
    id: spec.id,
    meterId: spec.meterId,
    name: spec.name,
    style: spec.style,
    description: spec.description,
    counting: spec.counting,
    bpm: spec.bpm,
    bpmRange: [spec.bpmRange[0], spec.bpmRange[1]],
    swingTicks: spec.swingTicks ?? 0,
    density: spec.density,
    hitsByStep: grid,
    lanes: [...spec.lanes],
    builtin: true,
  };
  if (spec.labelsByStep) groove.labelsByStep = [...spec.labelsByStep];
  if (spec.markersByStep) groove.markersByStep = [...spec.markersByStep];
  return groove;
}

/* --- 4/4 --- */

function makeFusion44Pocket(): Groove {
  const grid = emptyGrid(16);
  addKicks(grid, [0, 6, 10]);
  addBackbeats(grid, [4, 12]);
  addGhostSnare(grid, [7, 9, 15]);
  addEighthHats(grid, 16, { strongCells: [0, 4, 8, 12] });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'fusion-44-pocket',
    meterId: 'meter-44',
    name: '4/4 Fusion Pocket',
    style: 'Fusion · Funk',
    description:
      'A busy 16th-note fusion pocket: syncopated kick on 1, 2& and 3&, backbeat on 2 and 4, ghost-note snare pickups, and a ride-bell lift on beat 3. Density opens up the ghost hats and ghost snares.',
    counting:
      'Count 16ths: 1 e & a 2 e & a 3 e & a 4 e & a. Kick 1, 2&, 3& · Snare 2, 4 · Ghost snares 2a, 3e, 4a · 8th hats with 16th ghost hats · Ride bell on 3.',
    bpm: 104,
    bpmRange: [92, 124],
    density: 55,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg44Drive(): Groove {
  const grid = emptyGrid(16);
  addKicks(grid, [0, 6, 12]);
  addBackbeats(grid, [4, 12]);
  addToms(grid, [[14, 'lowTom'], [15, 'highTom']]);
  addEighthHats(grid, 16, { strongCells: [0, 4, 8, 12] });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'prog-44-drive',
    meterId: 'meter-44',
    name: '4/4 Prog Rock Drive (3+3+2 kick)',
    style: 'Prog rock · Hemiola',
    description:
      'A driving prog groove built on a 3+3+2 kick hemiola (1, 2&, 4) against the 2-and-4 backbeat. Low and high toms answer on 4& and 4a as a built-in fill into the next bar; ghost 16th hats thicken with density.',
    counting:
      'Kick 1, 2&, 4 (3+3+2 across the 8ths) · Snare 2, 4 · Toms 4&, 4a · 8th hats with 16th ghost hats · Ride bell on 3.',
    bpm: 112,
    bpmRange: [96, 128],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg44HalfTime(): Groove {
  const grid = emptyGrid(16);
  addKicks(grid, [0, 6, 10]);
  addBackbeats(grid, [8]);
  addGhostSnare(grid, [3, 11, 15]);
  addToms(grid, [[14, 'lowTom']]);
  addEighthHats(grid, 16, { strongCells: [0, 8] });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'prog-44-half-time',
    meterId: 'meter-44',
    name: '4/4 Prog Half-Time',
    style: 'Prog rock · Half-time',
    description:
      'A roomy half-time prog groove: the snare backbeat lands on beat 3 while the kick churns through 1, 2& and 3&. A low-tom pickup on 4& leads back to the top; ghost snares and ghost hats add grit as density rises.',
    counting: 'Kick 1, 2&, 3& · Snare 3 · Ghost snares 1a, 3a, 4a · Low tom 4& · 8th hats with 16th ghost hats · Ride bell on 3.',
    bpm: 90,
    bpmRange: [76, 104],
    density: 50,
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

/* --- 3/4 and 2/4 --- */

function makeProg34Waltz(): Groove {
  const grid = emptyGrid(12);
  addKicks(grid, [0, 8, 10]);
  addBackbeats(grid, [4]);
  addGhostSnare(grid, [7, 11]);
  addEighthHats(grid, 12, { strongCells: [0, 4, 8] });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'prog-34-waltz',
    meterId: 'meter-34',
    name: '3/4 Prog Waltz Drive',
    style: 'Prog rock · 3/4',
    description:
      'A waltz with a rock engine: kick on 1 and 3 plus a push on 3&, backbeat snare on 2, and 8th-note hats that carry the motion. Ghost snares on 2a and 3a and 16th ghost hats fill in with density.',
    counting: 'Kick 1, 3, 3& · Snare 2 · Ghost snares 2a, 3a · 8th hats with 16th ghost hats · Ride bell on 3.',
    bpm: 126,
    bpmRange: [108, 144],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg24Drive(): Groove {
  const grid = emptyGrid(8);
  addKicks(grid, [0, 3, 6]);
  addBackbeats(grid, [4]);
  addGhostSnare(grid, [7]);
  addEighthHats(grid, 8, { strongCells: [0, 4] });
  addOpeningAccent(grid);
  return defineGroove(grid, {
    id: 'prog-24-drive',
    meterId: 'meter-24',
    name: '2/4 Fusion Drive',
    style: 'Fusion · 2/4',
    description:
      'A short, punchy fusion cell: kick on 1, the “a” of 1 and the “and” of 2, a backbeat on 2, and a ghost-snare pickup on 2a. 8th hats with 16th ghost hats keep the engine running.',
    counting: 'Kick 1, 1a, 2& · Snare 2 · Ghost snare 2a · 8th hats with 16th ghost hats.',
    bpm: 132,
    bpmRange: [112, 152],
    density: 40,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 5/4 --- */

function makeProg54Drive32(): Groove {
  const grid = emptyGrid(20);
  addKicks(grid, [0, 8, 12]);
  addBackbeats(grid, [4, 16]);
  addGhostSnare(grid, [11]);
  addEighthHats(grid, 20, { strongCells: [0, 4, 8, 12, 16], openCells: [14] });
  addOpeningAccent(grid);
  addRideBell(grid, [12]);
  return defineGroove(grid, {
    id: 'prog-54-drive-32',
    meterId: 'meter-54',
    name: '5/4 Prog Drive (3+2)',
    style: 'Prog rock · 5/4',
    description:
      'A 3+2 rock groove with a prog pulse: the 3-group moves kick–snare–kick (pulses 1, 2, 3) and the 2-group answers kick–snare (pulses 4, 5). 8th hats run throughout, with an open hat lifting into pulse 5 and a ghost-snare pickup on 3a.',
    counting: 'Group 1 (3): Kick 1, Snare 2, Kick 3. Group 2 (2): Kick 4, Snare 5. Open hat 4& · Ghost snare 3a · Ghost 16th hats.',
    bpm: 112,
    bpmRange: [96, 128],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeFusion54Sync32(): Groove {
  const grid = emptyGrid(20);
  addKicks(grid, [0, 6, 12, 18]);
  addBackbeats(grid, [4, 16]);
  addGhostSnare(grid, [11]);
  addEighthHats(grid, 20, { strongCells: [0, 4, 8, 12, 16], openCells: [14] });
  addOpeningAccent(grid);
  addRideBell(grid, [12]);
  return defineGroove(grid, {
    id: 'fusion-54-sync-32',
    meterId: 'meter-54',
    name: '5/4 Fusion Syncopation (3+2)',
    style: 'Fusion · 5/4',
    description:
      'Kick anchors the 3+2 group starts on pulses 1 and 4, then syncopates with 2& and 5&. Snare stays on pulses 2 and 5, while 8th hats and an open hat on 4& keep the top moving.',
    counting: 'Kick 1, 2&, 4, 5& · Snare 2, 5 · Open hat 4& · Ghost snare 3a · Ghost 16th hats.',
    bpm: 108,
    bpmRange: [92, 126],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeFusion54Turn23(): Groove {
  const grid = emptyGrid(20);
  addKicks(grid, [0, 8, 14]);
  addBackbeats(grid, [4, 16]);
  addGhostSnare(grid, [7, 11, 19]);
  addEighthHats(grid, 20, { strongCells: [0, 4, 8, 12, 16], openCells: [18] });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'fusion-54-turn-23',
    meterId: 'meter-54-23',
    name: '5/4 Fusion Turnaround (2+3)',
    style: 'Fusion · 5/4',
    description:
      'The 2+3 flip side of 5/4: kick hits both group starts (1 and 3) and pushes on 4&, snare answers on 2 and 5, and ghost snares tuck into 2a, 3a and 5a. An open hat on 5& spins the cycle back to the top.',
    counting: 'Grouped 2+3 (group starts on 1 and 3). Kick 1, 3, 4& · Snare 2, 5 · Ghost snares 2a, 3a, 5a · Open hat 5&.',
    bpm: 114,
    bpmRange: [96, 130],
    density: 50,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 6/4, 7/4 and 9/4 --- */

function makeProg64Gallop(): Groove {
  const grid = emptyGrid(24);
  addKicks(grid, [0, 8, 12, 20]);
  addBackbeats(grid, [4, 16]);
  addGhostSnare(grid, [7, 11, 19, 23]);
  addToms(grid, [[14, 'lowTom'], [22, 'highTom']]);
  addEighthHats(grid, 24, { strongCells: [0, 4, 8, 12, 16, 20] });
  addOpeningAccent(grid);
  addRideBell(grid, [12]);
  return defineGroove(grid, {
    id: 'prog-64-gallop',
    meterId: 'meter-64',
    name: '6/4 Prog Gallop (3+3)',
    style: 'Prog rock · 6/4',
    description:
      'Two three-beat arcs make up the 6/4 cycle. Kick drives 1, 3, 4 and 6; snare answers on 2 and 5; low and high toms decorate the back half of each arc while 8th hats and ghost 16ths keep the gallop moving.',
    counting: 'Pulses 1–6 grouped 3+3. Kick 1, 3, 4, 6 · Snare 2, 5 · Ghost snares 2a, 3a, 5a, 6a · Toms 4& (low), 6& (high) · 8th hats with 16th ghost hats · Ride bell on 4.',
    bpm: 116,
    bpmRange: [96, 136],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'toms', 'cymbal'],
  });
}

function makeProg74Drive(): Groove {
  const grid = emptyGrid(28);
  addKicks(grid, [0, 8, 16, 22]);
  addBackbeats(grid, [4, 20]);
  addGhostSnare(grid, [15, 27]);
  addEighthHats(grid, 28, { strongCells: [0, 4, 8, 12, 16, 20, 24], openCells: [26] });
  addOpeningAccent(grid);
  addRideBell(grid, [16]);
  return defineGroove(grid, {
    id: 'prog-74-drive',
    meterId: 'meter-74',
    name: '7/4 Prog Drive (4+3)',
    style: 'Prog rock · 7/4',
    description:
      'A rolling 4+3 prog groove: kick locks the group starts on beats 1 and 5, with extra pushes on 3 and 6&; snare lands on 2 and 6. 8th hats carry the long bar, an open hat on 7& lifts into the downbeat, and ghost snares sit on 4a and 7a.',
    counting: 'Pulses 1–7 grouped 4+3. Kick 1, 3, 5, 6& · Snare 2, 6 · Ghost snares 4a, 7a · Open hat 7& · Ghost 16th hats · Ride bell on 5.',
    bpm: 116,
    bpmRange: [92, 132],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg94Cinematic(): Groove {
  const grid = emptyGrid(36);
  addKicks(grid, [0, 8, 12, 20, 24, 32]);
  addBackbeats(grid, [4, 16, 28]);
  addGhostSnare(grid, [11, 23, 35]);
  addEighthHats(grid, 36, { strongCells: [0, 4, 8, 12, 16, 20, 24, 28, 32], openCells: [34] });
  addOpeningAccent(grid);
  addRideBell(grid, [12, 24]);
  return defineGroove(grid, {
    id: 'prog-94-cinematic',
    meterId: 'meter-94',
    name: '9/4 Prog Cinematic (3+3+3)',
    style: 'Prog rock · 9/4',
    description:
      'A slow, cinematic 9/4 built from three 3-beat arcs. Each arc starts with a kick and ends with a snare and a ghost-note pickup, with an extra kick on 3& pushing back to the top. Ride bells mark the second and third arcs; an open hat on 9& lifts into the next cycle.',
    counting:
      'Pulses 1–9 grouped 3+3+3. Kick 1, 3&, 4, 6&, 7, 9& · Snare 2, 5, 8 · Ghost snares 3a, 6a, 9a · Open hat 9& · 8th hats with 16th ghost hats · Ride bells on 4 and 7.',
    bpm: 100,
    bpmRange: [84, 116],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 5/8 and 6/8 --- */

function makeProg58Rush23(): Groove {
  const grid = emptyGrid(10);
  addKicks(grid, [0, 4, 7]);
  addBackbeats(grid, [2, 6]);
  addGhostSnare(grid, [9]);
  addEighthHats(grid, 10, { strongCells: [0, 4] });
  addOpeningAccent(grid);
  return defineGroove(grid, {
    id: 'prog-58-rush-23',
    meterId: 'meter-58',
    name: '5/8 Prog Rush (2+3)',
    style: 'Prog rock · 5/8',
    description:
      'A brisk 5/8 (2+3) rush: kick on pulses 1 and 3 plus a 16th push into pulse 4, snare backbeats on pulses 2 and 4, and a ghost-snare pickup on 5a. Eighth-note hats with ghost 16ths keep the cycle airborne.',
    counting: 'Eighth pulses 1–5 grouped 2+3. Kick 1, 3, 4a · Snare 2, 4 · Ghost snare 5a · 8th hats with 16th ghost hats.',
    bpm: 126,
    bpmRange: [108, 148],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeFusion58Lift32(): Groove {
  const grid = emptyGrid(10);
  addKicks(grid, [0, 6, 8]);
  addBackbeats(grid, [4]);
  addGhostSnare(grid, [3, 9]);
  addEighthHats(grid, 10, { strongCells: [0, 6], openCells: [8] });
  addOpeningAccent(grid);
  return defineGroove(grid, {
    id: 'fusion-58-lift-32',
    meterId: 'meter-58-32',
    name: '5/8 Fusion Lift (3+2)',
    style: 'Fusion · 5/8',
    description:
      'A long-short 5/8 (3+2) fusion figure: kick on pulses 1 and 4 with a lift into pulse 5, snare on pulse 3, and ghost snares on 2a and 5a. The open hat on pulse 5 spins into the next cycle.',
    counting: 'Eighth pulses 1–5 grouped 3+2. Kick 1, 4, 5 · Snare 3 · Ghost snares 2a, 5a · Open hat pulse 5 · Ghost 16th hats.',
    bpm: 122,
    bpmRange: [102, 144],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg68Drive(): Groove {
  const grid = emptyGrid(12);
  addKicks(grid, [0, 4, 6, 10]);
  addBackbeats(grid, [6]);
  addGhostSnare(grid, [3, 9, 11]);
  addEighthHats(grid, 12, { strongCells: [0, 6], openCells: [10] });
  addOpeningAccent(grid);
  addRideBell(grid, [6]);
  return defineGroove(grid, {
    id: 'prog-68-drive',
    meterId: 'meter-68',
    name: '6/8 Prog Drive (3+3)',
    style: 'Prog rock · 6/8',
    description:
      'A driving 6/8 built on two dotted-quarter beats. Kick fires on pulses 1, 3, 4 and 6 while the snare lands on pulse 4; ghost snares on 2a, 5a and 6a and the open hat on pulse 6 push into the next bar.',
    counting: 'Eighth pulses 1–6 grouped 3+3. Kick 1, 3, 4, 6 · Snare 4 · Ghost snares 2a, 5a, 6a · Open hat pulse 6 · Ghost 16th hats · Ride bell pulse 4.',
    bpm: 112,
    bpmRange: [88, 136],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 7/8 --- */

function makeProg78Drive(): Groove {
  const grid = emptyGrid(14);
  addKicks(grid, [0, 6, 8]);
  addBackbeats(grid, [4, 12]);
  addEighthHats(grid, 14, { strongCells: [0, 4, 8], openCells: [10] });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'prog-78-drive',
    meterId: 'meter-78',
    name: '7/8 Prog Drive (2+2+3)',
    style: 'Prog rock · 7/8',
    description:
      'A driving 2+2+3 prog groove. Group anchors are unmistakable: kick on pulse 1, snare on pulse 3, kick on pulse 5; an extra kick on pulse 4 pushes into the 3-group, and the open hat on pulse 6 lifts into pulse 7.',
    counting: 'Eighth pulses 1–7 grouped 2+2+3. Kick 1, 4, 5 · Snare 3, 7 · Hats on every eighth, open hat on 6 · Ghost 16th hats.',
    bpm: 108,
    bpmRange: [92, 124],
    density: 50,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeFusion78Linear(): Groove {
  const grid = emptyGrid(14);
  addKicks(grid, [0, 3, 8, 10]);
  addBackbeats(grid, [4, 12]);
  addGhostSnare(grid, [7, 13]);
  addEighthHats(grid, 14, { strongCells: [0, 4, 8] });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'fusion-78-linear',
    meterId: 'meter-78',
    name: '7/8 Fusion Linear (2+2+3)',
    style: 'Fusion · 7/8',
    description:
      'A restless fusion 7/8 (2+2+3): kick leaps from pulse 1 to a 16th after it, then answers on pulses 5 and 6; snare holds pulses 3 and 7 while ghost snares fidget on 4a and 7a. Ghost hats fill every 16th at higher density.',
    counting: 'Eighth pulses 1–7 grouped 2+2+3. Kick 1, 1a, 5, 6 · Snare 3, 7 · Ghost snares 4a, 7a · Ride bell pulse 5 · Ghost 16th hats.',
    bpm: 112,
    bpmRange: [96, 128],
    density: 55,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg78Limp322(): Groove {
  const grid = emptyGrid(14);
  addKicks(grid, [0, 6, 10]);
  addBackbeats(grid, [4, 12]);
  addGhostSnare(grid, [3, 9, 13]);
  addEighthHats(grid, 14, { strongCells: [0, 6, 10], openCells: [12] });
  addOpeningAccent(grid);
  return defineGroove(grid, {
    id: 'prog-78-limp-322',
    meterId: 'meter-78-322',
    name: '7/8 Prog Limp (3+2+2)',
    style: 'Prog rock · 7/8',
    description:
      'A limping 3+2+2 take on 7/8: kick marks every group start (pulses 1, 4 and 6), snare answers on pulses 3 and 7, and ghost snares flicker on 2a, 5a and 7a. The open hat on pulse 7 throws the bar back to the top.',
    counting: 'Eighth pulses 1–7 grouped 3+2+2. Kick 1, 4, 6 · Snare 3, 7 · Ghost snares 2a, 5a, 7a · Open hat pulse 7 · Ghost 16th hats.',
    bpm: 108,
    bpmRange: [92, 124],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeFusion78Shift232(): Groove {
  const grid = emptyGrid(14);
  addKicks(grid, [0, 4, 8, 10]);
  addBackbeats(grid, [6, 12]);
  addGhostSnare(grid, [3, 13]);
  addEighthHats(grid, 14, { strongCells: [0, 4, 10], openCells: [12] });
  addOpeningAccent(grid);
  addRideBell(grid, [10]);
  return defineGroove(grid, {
    id: 'fusion-78-shift-232',
    meterId: 'meter-78-232',
    name: '7/8 Fusion Shift (2+3+2)',
    style: 'Fusion · 7/8',
    description:
      'A symmetric 2+3+2 fusion 7/8 that keeps shifting weight: kick lands on pulses 1, 3, 5 and 6, snare on pulses 4 and 7, and ghost snares on 2a and 7a. The ride bell on pulse 6 and open hat on pulse 7 set up the return to pulse 1.',
    counting: 'Eighth pulses 1–7 grouped 2+3+2. Kick 1, 3, 5, 6 · Snare 4, 7 · Ghost snares 2a, 7a · Open hat pulse 7 · Ride bell pulse 6.',
    bpm: 108,
    bpmRange: [94, 126],
    density: 50,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 9/8 --- */

function makeProg98Drive(): Groove {
  const grid = emptyGrid(18);
  addKicks(grid, [0, 6, 12, 14]);
  addBackbeats(grid, [4, 10, 16]);
  addGhostSnare(grid, [11, 17]);
  addEighthHats(grid, 18, { strongCells: [0, 6, 12], openCells: [16] });
  addOpeningAccent(grid);
  addRideBell(grid, [6, 12]);
  return defineGroove(grid, {
    id: 'prog-98-drive',
    meterId: 'meter-98',
    name: '9/8 Prog Drive (3+3+3)',
    style: 'Prog rock · 9/8',
    description:
      'A fast, purposeful 9/8 in three dotted-quarter beats (3+3+3). Every group starts with a kick and closes with a snare on pulses 3, 6 and 9; an extra kick on pulse 8 drives into the turn. Ride bells mark pulses 4 and 7, and the open hat on pulse 9 lifts into the next bar.',
    counting: 'Eighth pulses 1–9 grouped 3+3+3. Kick 1, 4, 7, 8 · Snare 3, 6, 9 · Ghost snares 6a, 9a · Open hat pulse 9 · Ride bells pulses 4 and 7.',
    bpm: 116,
    bpmRange: [96, 140],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeFusion98_2223(): Groove {
  const grid = emptyGrid(18);
  addKicks(grid, [0, 4, 8, 12, 16]);
  addBackbeats(grid, [2, 6, 10, 14]);
  addGhostSnare(grid, [17]);
  addEighthHats(grid, 18, { strongCells: [0, 4, 8, 12], openCells: [16] });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'fusion-98-2223',
    meterId: 'meter-98-2223',
    name: '9/8 Fusion 2+2+2+3',
    style: 'Fusion · 9/8',
    description:
      'A four-square 2+2+2+3 fusion 9/8: kick and snare trade pulses in a hammering call-and-response (kick on 1, 3, 5, 7 and 9; snare on 2, 4, 6 and 8), with a ghost-snare pickup on 9a. The open hat and ride bell mark the final landing.',
    counting: 'Eighth pulses 1–9 grouped 2+2+2+3. Kick 1, 3, 5, 7, 9 · Snare 2, 4, 6, 8 · Ghost snare 9a · Open hat pulse 9 · Ride bell pulse 5 · Ghost 16th hats.',
    bpm: 120,
    bpmRange: [100, 140],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 11/8 --- */

function makeProg118Drive(): Groove {
  const grid = emptyGrid(22);
  addKicks(grid, [0, 6, 12, 18]);
  addBackbeats(grid, [4, 10, 16, 20]);
  addEighthHats(grid, 22, { strongCells: [0, 6, 12, 18], openCells: [20] });
  addOpeningAccent(grid);
  addRideBell(grid, [12]);
  return defineGroove(grid, {
    id: 'prog-118-drive',
    meterId: 'meter-118',
    name: '11/8 Prog Drive (3+3+3+2)',
    style: 'Prog rock · 11/8',
    description:
      'The classic prog 11/8 (3+3+3+2): the three 3-pulse groups each run kick–snare, and the final 2-group lands kick–snare. 8th hats ride all eleven pulses, the open hat on pulse 11 spins into the next cycle, and a ride bell lifts pulse 7.',
    counting: 'Eighth pulses 1–11 grouped 3+3+3+2. Kick 1, 4, 7, 10 · Snare 3, 6, 9, 11 · Open hat pulse 11 · Ride bell pulse 7 · Ghost 16th hats.',
    bpm: 118,
    bpmRange: [96, 138],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeFusion118Shift(): Groove {
  const grid = emptyGrid(22);
  addKicks(grid, [0, 8, 12, 18]);
  addBackbeats(grid, [4, 14, 20]);
  addGhostSnare(grid, [7, 13, 21]);
  addEighthHats(grid, 22, { strongCells: [0, 12, 18], openCells: [20] });
  addOpeningAccent(grid);
  addRideBell(grid, [12]);
  return defineGroove(grid, {
    id: 'fusion-118-shift',
    meterId: 'meter-118',
    name: '11/8 Fusion Shift (3+3+3+2)',
    style: 'Fusion · 11/8',
    description:
      'An 11/8 (3+3+3+2) fusion groove that floats across the bar line: kicks on pulses 1, 5, 7 and 10, backbeats on 3, 8 and 11, and ghost snares on 4a, 7a and 11a. The ride bell on pulse 7 and open hat on pulse 11 tie the long bar together.',
    counting: 'Eighth pulses 1–11 grouped 3+3+3+2. Kick 1, 5, 7, 10 · Snare 3, 8, 11 · Ghost snares 4a, 7a, 11a · Open hat pulse 11 · Ride bell pulse 7.',
    bpm: 112,
    bpmRange: [96, 132],
    density: 50,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 12/8 --- */

function makeProg128SlowBurn(): Groove {
  const grid = emptyGrid(24);
  addKicks(grid, [0, 10, 12, 22]);
  addBackbeats(grid, [6, 18]);
  addGhostSnare(grid, [7, 15, 23]);
  addEighthHats(grid, 24, { strongCells: [0, 6, 12, 18], openCells: [22] });
  addOpeningAccent(grid);
  addRideBell(grid, [12]);
  return defineGroove(grid, {
    id: 'prog-128-slow-burn',
    meterId: 'meter-128',
    name: '12/8 Slow-Burn Prog (3+3+3+3)',
    style: 'Prog rock · 12/8',
    description:
      'A slow-burn 12/8 in four dotted-quarter beats. Kick lands on beat 1, the last eighth of beat 2, beat 3 and the last eighth of beat 4; snare backbeats sit on beats 2 and 4. 8th hats with 16th ghost hats and an open hat on the final eighth keep the triplet roll alive.',
    counting:
      'Twelve eighth pulses in four groups of 3. Kick pulses 1, 6, 7, 12 · Snare pulses 4, 10 · Ghost snares 4a, 8a, 12a · Open hat pulse 12 · Ride bell pulse 7.',
    bpm: 84,
    bpmRange: [68, 100],
    density: 50,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 13/8 --- */

function makeProg138Drive(): Groove {
  const grid = emptyGrid(26);
  addKicks(grid, [0, 6, 12, 18, 24]);
  addBackbeats(grid, [4, 10, 16, 22]);
  addGhostSnare(grid, [21, 25]);
  addEighthHats(grid, 26, { strongCells: [0, 6, 12, 18], openCells: [24] });
  addOpeningAccent(grid);
  addRideBell(grid, [12]);
  return defineGroove(grid, {
    id: 'prog-138-drive',
    meterId: 'meter-138',
    name: '13/8 Prog Drive (3+3+3+4)',
    style: 'Prog rock · 13/8',
    description:
      'A driving 13/8 (3+3+3+4): the three 3-pulse groups each run kick–snare, and the 4-pulse group answers kick–snare–rest–kick. Ghost snares sit on 11a and 13a, and the open hat on pulse 13 rinses the cycle cleanly into pulse 1.',
    counting: 'Eighth pulses 1–13 grouped 3+3+3+4. Kick 1, 4, 7, 10, 13 · Snare 3, 6, 9, 12 · Ghost snares 11a, 13a · Open hat pulse 13 · Ride bell pulse 7.',
    bpm: 120,
    bpmRange: [100, 140],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeFusion138Shift(): Groove {
  const grid = emptyGrid(26);
  addKicks(grid, [0, 8, 12, 18, 22]);
  addBackbeats(grid, [4, 14, 24]);
  addGhostSnare(grid, [7, 17, 25]);
  addEighthHats(grid, 26, { strongCells: [0, 12, 18], openCells: [24] });
  addOpeningAccent(grid);
  addRideBell(grid, [12]);
  return defineGroove(grid, {
    id: 'fusion-138-shift',
    meterId: 'meter-138',
    name: '13/8 Fusion Shift (3+3+3+4)',
    style: 'Fusion · 13/8',
    description:
      'A floating 13/8 (3+3+3+4) fusion groove: kicks on pulses 1, 5, 7, 10 and 12, backbeats on 3, 8 and 13, and ghost snares on 4a, 9a and 13a. The open hat and ride bell mark the last two pulses before the turnaround.',
    counting: 'Eighth pulses 1–13 grouped 3+3+3+4. Kick 1, 5, 7, 10, 12 · Snare 3, 8, 13 · Ghost snares 4a, 9a, 13a · Open hat pulse 13 · Ride bell pulse 7.',
    bpm: 114,
    bpmRange: [96, 134],
    density: 50,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 15/8 --- */

function makeProg158Cascade(): Groove {
  const grid = emptyGrid(30);
  addKicks(grid, [0, 12, 18, 26]);
  addBackbeats(grid, [6, 24]);
  addGhostSnare(grid, [11, 17, 29]);
  addEighthHats(grid, 30, { strongCells: [0, 6, 12, 18, 24], openCells: [28] });
  addOpeningAccent(grid);
  addRideBell(grid, [12]);
  return defineGroove(grid, {
    id: 'prog-158-cascade',
    meterId: 'meter-158',
    name: '15/8 Prog Cascade (3+3+3+3+3)',
    style: 'Prog rock · 15/8',
    description:
      'Fifteen eight notes as five dotted-quarter beats (3+3+3+3+3), shaped like a 5-beat prog groove: kick lands on beats 1, 3, 4 and a push into beat 5, and snare answers on beats 2 and 5. Ghost snares on 6a, 9a and 15a and an open hat on the final eighth wind the cascade back to beat 1.',
    counting: 'Fifteen eighth pulses in five groups of 3. Kick pulses 1, 7, 10, 14 · Snare pulses 4, 13 · Ghost snares 6a, 9a, 15a · Open hat pulse 15 · Ride bell pulse 7.',
    bpm: 120,
    bpmRange: [100, 138],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- 16th-note pulse meters (x/16) --- */

function makeProg516Burst(): Groove {
  const grid = emptyGrid(5);
  addKicks(grid, [0, 2, 4]);
  addBackbeats(grid, [3]);
  addGhostSnare(grid, [1]);
  addGridHats(grid, [0, 2, 4], { strongCells: [0, 2], ghostCells: [1, 3] });
  addOpeningAccent(grid);
  return defineGroove(grid, {
    id: 'prog-516-burst',
    meterId: 'meter-516',
    name: '5/16 Prog Burst (2+3)',
    style: 'Prog rock · 5/16',
    description:
      'A five-16th burst grouped 2+3: kick on 16ths 1, 3 and 5, snare on 4, and a ghost-snare grace note on 2. Closed hats outline the 8th-note pulse with ghost 16ths between.',
    counting: 'Five 16ths grouped 2+3. Kick 1, 3, 5 · Snare 4 · Ghost snare 2 · Hats on 1, 3, 5 with ghost 16ths on 2 and 4.',
    bpm: 120,
    bpmRange: [104, 140],
    density: 35,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg716Riff(): Groove {
  const grid = emptyGrid(7);
  addKicks(grid, [0, 2, 4]);
  addBackbeats(grid, [6]);
  addGhostSnare(grid, [3]);
  addGridHats(grid, [0, 2, 4, 6], { strongCells: [0, 2, 4], ghostCells: [1, 3, 5] });
  addOpeningAccent(grid);
  return defineGroove(grid, {
    id: 'prog-716-riff',
    meterId: 'meter-716',
    name: '7/16 Prog Riff (2+2+3)',
    style: 'Prog rock · 7/16',
    description:
      'A compact seven-16th riff cell grouped 2+2+3: kick on 16ths 1, 3 and 5, snare on 7, and a ghost-snare bump on 4. Closed hats mark the 8th pulse with ghost 16ths in the gaps.',
    counting: 'Seven 16ths grouped 2+2+3. Kick 1, 3, 5 · Snare 7 · Ghost snare 4 · Hats on 1, 3, 5, 7 with ghost 16ths on 2, 4, 6.',
    bpm: 120,
    bpmRange: [104, 140],
    density: 35,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg916Odd(): Groove {
  const grid = emptyGrid(9);
  addKicks(grid, [0, 3, 6]);
  addBackbeats(grid, [2, 5, 8]);
  addGhostSnare(grid, [4, 7]);
  addGridHats(grid, [0, 3, 6], { ghostCells: [1, 2, 4, 5, 7, 8] });
  addOpeningAccent(grid);
  return defineGroove(grid, {
    id: 'prog-916-odd',
    meterId: 'meter-916',
    name: '9/16 Prog Odd (3+3+3)',
    style: 'Prog rock · 9/16',
    description:
      'Three dotted-eighth beats of 16ths (3+3+3). Each group runs kick–snare, so the groove churns forward in three-cell waves: kick on 1, 4 and 7, snare on 3, 6 and 9, with ghost snares on 5 and 8.',
    counting: 'Nine 16ths grouped 3+3+3. Kick 1, 4, 7 · Snare 3, 6, 9 · Ghost snares 5, 8 · Hats on 1, 4, 7 with ghost 16ths between.',
    bpm: 124,
    bpmRange: [106, 142],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg1116Riff(): Groove {
  const grid = emptyGrid(11);
  addKicks(grid, [0, 3, 6, 8, 9]);
  addBackbeats(grid, [2, 5, 10]);
  addGhostSnare(grid, [4, 7]);
  addGridHats(grid, [0, 3, 6, 9], { ghostCells: [1, 2, 4, 5, 7, 8, 10] });
  addOpeningAccent(grid);
  return defineGroove(grid, {
    id: 'prog-1116-riff',
    meterId: 'meter-1116',
    name: '11/16 Prog Riff (3+3+3+2)',
    style: 'Prog rock · 11/16',
    description:
      'An eleven-16th riff grouped 3+3+3+2. Kick follows the 3+3+3 spine (16ths 1, 4, 7), adds a 16th push on 9, and lands on 10; snare cracks on 3, 6 and 11, with ghost snares on 5 and 8.',
    counting: 'Eleven 16ths grouped 3+3+3+2. Kick 1, 4, 7, 9, 10 · Snare 3, 6, 11 · Ghost snares 5, 8 · Hats on 1, 4, 7, 10 with ghost 16ths between.',
    bpm: 122,
    bpmRange: [104, 140],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg1316Riff(): Groove {
  const grid = emptyGrid(13);
  addKicks(grid, [0, 3, 6, 9, 12]);
  addBackbeats(grid, [2, 5, 8, 11]);
  addGhostSnare(grid, [10]);
  addGridHats(grid, [0, 3, 6, 9, 12], { ghostCells: [1, 2, 4, 5, 7, 8, 10, 11] });
  addOpeningAccent(grid);
  return defineGroove(grid, {
    id: 'prog-1316-riff',
    meterId: 'meter-1316',
    name: '13/16 Prog Riff (3+3+3+4)',
    style: 'Prog rock · 13/16',
    description:
      'A thirteen-16th riff grouped 3+3+3+4: three quick kick–snare waves (kick on 1, 4, 7; snare on 3, 6, 9) lead into a four-16th group that lands snare–kick on 12–13 with a ghost note on 11.',
    counting: 'Thirteen 16ths grouped 3+3+3+4. Kick 1, 4, 7, 10, 13 · Snare 3, 6, 9, 12 · Ghost snare 11 · Hats on 1, 4, 7, 10, 13 with ghost 16ths between.',
    bpm: 122,
    bpmRange: [104, 140],
    density: 45,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg1516Drive(): Groove {
  const grid = emptyGrid(15);
  addKicks(grid, [0, 4, 8, 12, 14]);
  addBackbeats(grid, [2, 10, 14]);
  addGhostSnare(grid, [6]);
  addGridHats(grid, [0, 2, 4, 6, 8, 10, 12, 14], { strongCells: [0, 4, 8, 12], ghostCells: [1, 3, 5, 7, 9, 11, 13] });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'prog-1516-drive',
    meterId: 'meter-1516',
    name: '15/16 Prog Drive (4+4+4+3)',
    style: 'Prog rock · 15/16',
    description:
      'Three straight groups of four 16ths clipped by a final group of three (4+4+4+3). Kick marks every group start and pushes on the penultimate 16th, snare lands on 3, 11 and 15, and 8th hats with ghost 16ths keep the surface busy.',
    counting: 'Fifteen 16ths grouped 4+4+4+3. Kick 1, 5, 9, 13, 15 · Snare 3, 11, 15 · Ghost snare 7 · 8th hats with ghost 16ths · Ride bell on 9.',
    bpm: 120,
    bpmRange: [102, 140],
    density: 50,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

function makeProg1716Riff(): Groove {
  const grid = emptyGrid(17);
  addKicks(grid, [0, 4, 8, 12, 16]);
  addBackbeats(grid, [2, 6, 10, 14]);
  addGhostSnare(grid, [15]);
  addGridHats(grid, [0, 2, 4, 6, 8, 10, 12, 14, 16], {
    strongCells: [0, 4, 8, 12],
    ghostCells: [1, 3, 5, 7, 9, 11, 13, 15],
  });
  addOpeningAccent(grid);
  addRideBell(grid, [8]);
  return defineGroove(grid, {
    id: 'prog-1716-riff',
    meterId: 'meter-1716',
    name: '17/16 Prog Riff (4+4+4+5)',
    style: 'Prog rock · 17/16',
    description:
      'A seventeen-16th showpiece grouped 4+4+4+5: kick land on every group start plus the final 16th, while snare answers on 3, 7, 11 and 15. A ghost snare on 16 bridges into the last kick, and ride bell marks the third group.',
    counting: 'Seventeen 16ths grouped 4+4+4+5. Kick 1, 5, 9, 13, 17 · Snare 3, 7, 11, 15 · Ghost snare 16 · 8th hats with ghost 16ths · Ride bell on 9.',
    bpm: 116,
    bpmRange: [98, 136],
    density: 50,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

/* --- Built-in polyrhythm groove --- */

function makePoly34Pocket(): Groove {
  const grid = emptyGrid(12);
  // Kick carries the 3-pulse layer (quarter notes on steps 1, 5, 9);
  // snare carries the 4-pulse layer (steps 1, 4, 7, 10), minus the coincidence at step 1.
  addKicks(grid, [0, 4, 8], 'apex');
  addBackbeats(grid, [3, 6, 9]);
  addOpeningAccent(grid);
  addEighthHats(grid, 12, { strongCells: [0, 4, 8] });
  return defineGroove(grid, {
    id: 'poly-34-pocket',
    meterId: 'meter-poly-34',
    name: '3:4 Polyrhythm Groove',
    style: 'Prog · Polyrhythm',
    description:
      'Kick plays the 3-pulse layer (quarter notes on steps 1, 5 and 9), snare answers with the 4-pulse layer (steps 1, 4, 7 and 10), and a ride bell marks the apex at step 1. 16th hats keep time while ghost 16ths thicken the cross-rhythm.',
    counting: 'Count 3 beats of 16ths (12 cells). 3-layer kick: 1, 5, 9 · 4-layer snare: 1, 4, 7, 10 · Apex: step 1 · Hats on 8ths; density adds 16th ghost hats.',
    bpm: 96,
    bpmRange: [80, 112],
    density: 55,
    lanes: ['kick', 'snare', 'hat', 'cymbal'],
  });
}

export const BUILTIN_GROOVES: Groove[] = [
  makeFusion44Pocket(),
  makeProg44Drive(),
  makeProg44HalfTime(),
  makeProg34Waltz(),
  makeProg24Drive(),
  makeProg54Drive32(),
  makeFusion54Sync32(),
  makeFusion54Turn23(),
  makeProg64Gallop(),
  makeProg74Drive(),
  makeProg94Cinematic(),
  makeProg58Rush23(),
  makeFusion58Lift32(),
  makeProg68Drive(),
  makeProg78Drive(),
  makeFusion78Linear(),
  makeProg78Limp322(),
  makeFusion78Shift232(),
  makeProg98Drive(),
  makeFusion98_2223(),
  makeProg118Drive(),
  makeFusion118Shift(),
  makeProg128SlowBurn(),
  makeProg138Drive(),
  makeFusion138Shift(),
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
    addHit(grid, start, 'kick', 'kick', start === 0 ? 'downbeat' : 'group');
    const pulsesInGroup = allGroupsIntegral ? pulseGroups[groupIndex] : Math.floor(meter.groups[groupIndex] / s);
    if (pulsesInGroup >= 2) {
      const snareStep = start + s;
      if (snareStep < steps) addHit(grid, snareStep, 'snare', 'snareCenter', 'backbeat');
    }
  });
  for (let step = 0; step < steps; step += 1) {
    if (beatSet.has(step)) {
      addHit(grid, step, 'hat', 'hatClosed', groupStartSet.has(step) ? 'group' : 'offbeat');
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
    accentsByStep[start] = index === 0 ? 'downbeat' : 'group';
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
  return step === 0 || baseAccent === 'downbeat' || baseAccent === 'apex';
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

/** Accent cycling order for grid cells: empty -> downbeat -> backbeat -> group -> apex -> offbeat -> ghost -> empty. */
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

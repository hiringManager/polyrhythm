/* Project JSON validation, persistence helpers and Standard MIDI File export. */

import {
  PROJECT_SCHEMA_VERSION,
  type BeatUnit,
  type DroneSettings,
  type Groove,
  type GrooveHit,
  type ImportedProject,
  type LaneId,
  type Meter,
  type PersistedStudioState,
  type PolyrhythmSpec,
  type ProjectFile,
  type VoiceId,
} from './types';
import {
  BUILTIN_GROOVES,
  BUILTIN_METERS,
  DEFAULT_BPM,
  DEFAULT_SWING,
  MAX_BPM,
  MAX_PHRASE_BARS,
  MAX_SWING,
  MIN_BPM,
  MIN_SWING,
  PPQN,
  VOICE_INFO,
  clampSwing,
  cloneGroove,
  cloneMeter,
  deepClone,
  getBuiltinMeter,
  isLaneId,
  isVoiceId,
  midiVelocity,
  stepTicks,
  validateGroove,
  validateMeter,
} from './audio/presets';
import { SAMPLE_KIT_VERSION, SAMPLE_VARIANTS } from './audio/sampleManifest';

/* ------------------------------------------------------------------ */
/* Shared guards                                                      */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`${field} must be a string.`);
  return value;
}

function asFinite(value: unknown, field: string): number {
  if (!isFiniteNumber(value)) throw new Error(`${field} must be a finite number.`);
  return value;
}

function asBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${field} must be true or false.`);
  return value;
}

/* ------------------------------------------------------------------ */
/* Studio state validation                                            */
/* ------------------------------------------------------------------ */

export function parseMeterObject(raw: unknown): Meter {
  if (!isRecord(raw)) throw new Error('meter must be an object.');
  const id = asString(raw.id, 'meter.id').trim();
  if (!id) throw new Error('meter.id cannot be empty.');
  const name = asString(raw.name, 'meter.name');
  if (!name.trim()) throw new Error('meter.name cannot be empty.');
  const beatUnit = asFinite(raw.beatUnit, 'meter.beatUnit');
  if (![4, 8, 16].includes(beatUnit)) throw new Error('meter.beatUnit must be 4, 8 or 16.');
  if (!Array.isArray(raw.groups) || raw.groups.some((group) => !isFiniteNumber(group))) {
    throw new Error('meter.groups must be an array of numbers.');
  }
  const meter: Meter = {
    id,
    name,
    stepsPerCycle: asFinite(raw.stepsPerCycle, 'meter.stepsPerCycle'),
    subdivision: asFinite(raw.subdivision, 'meter.subdivision'),
    beatUnit: beatUnit as BeatUnit,
    groups: [...(raw.groups as number[])],
    metricLabel: typeof raw.metricLabel === 'string' ? raw.metricLabel : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    builtin: raw.builtin === true,
  };
  if (raw.groupLabels !== undefined) {
    if (!Array.isArray(raw.groupLabels) || raw.groupLabels.some((label) => typeof label !== 'string')) {
      throw new Error('meter.groupLabels must be an array of strings.');
    }
    meter.groupLabels = [...(raw.groupLabels as string[])];
  }
  if (raw.polyrhythm !== undefined) {
    if (!isRecord(raw.polyrhythm)) throw new Error('meter.polyrhythm must be an object.');
    const polyRaw = raw.polyrhythm;
    const numberArray = (value: unknown, field: string): number[] => {
      if (!Array.isArray(value) || value.some((item) => !isFiniteNumber(item))) throw new Error(`${field} must be an array of numbers.`);
      return [...(value as number[])];
    };
    const poly: PolyrhythmSpec = {
      a: asFinite(polyRaw.a, 'meter.polyrhythm.a'),
      b: asFinite(polyRaw.b, 'meter.polyrhythm.b'),
      lcm: asFinite(polyRaw.lcm, 'meter.polyrhythm.lcm'),
      aPulseSteps: numberArray(polyRaw.aPulseSteps, 'meter.polyrhythm.aPulseSteps'),
      bPulseSteps: numberArray(polyRaw.bPulseSteps, 'meter.polyrhythm.bPulseSteps'),
      apexSteps: numberArray(polyRaw.apexSteps, 'meter.polyrhythm.apexSteps'),
    };
    meter.polyrhythm = poly;
  }
  const errors = validateMeter(meter);
  if (errors.length > 0) throw new Error(errors[0]);
  return meter;
}

export function parseGrooveObject(raw: unknown, meter: Meter): Groove {
  if (!isRecord(raw)) throw new Error('groove must be an object.');
  const bars = asFinite(raw.bars, 'groove.bars');
  if (!Number.isInteger(bars) || bars < 1 || bars > MAX_PHRASE_BARS) {
    throw new Error(`groove.bars must be an integer between 1 and ${MAX_PHRASE_BARS}.`);
  }
  const stepCount = meter.stepsPerCycle * bars;
  if (!Array.isArray(raw.hitsByStep) || raw.hitsByStep.length !== stepCount) {
    throw new Error(`groove.hitsByStep must contain ${stepCount} steps (${meter.stepsPerCycle} per bar × ${bars} bars).`);
  }
  const hitsByStep: GrooveHit[][] = raw.hitsByStep.map((stepHits, stepIndex) => {
    if (!Array.isArray(stepHits)) throw new Error(`groove.hitsByStep[${stepIndex}] must be an array.`);
    return stepHits.map((hit, hitIndex) => {
      if (!isRecord(hit)) throw new Error(`Hit ${hitIndex + 1} at step ${stepIndex + 1} must be an object.`);
      if (!isLaneId(hit.lane)) throw new Error(`Hit ${hitIndex + 1} at step ${stepIndex + 1} has an invalid lane.`);
      if (!isVoiceId(hit.voice) || !SAMPLE_VARIANTS[hit.voice]) {
        throw new Error(`Hit ${hitIndex + 1} at step ${stepIndex + 1} has an invalid voice or sample variant.`);
      }
      if (VOICE_INFO[hit.voice].lane !== hit.lane) {
        throw new Error(`Hit ${hitIndex + 1} at step ${stepIndex + 1}: voice "${hit.voice}" does not belong to lane "${hit.lane}".`);
      }
      const velocity = asFinite(hit.velocity, `hit velocity at step ${stepIndex + 1}`);
      if (velocity < 0.05 || velocity > 1) throw new Error(`Hit ${hitIndex + 1} at step ${stepIndex + 1} has a velocity outside 0.05..1.`);
      return { lane: hit.lane, voice: hit.voice, velocity };
    });
  });
  if (!Array.isArray(raw.lanes) || raw.lanes.some((lane) => !isLaneId(lane))) {
    throw new Error('groove.lanes must contain valid lane names.');
  }
  const groove: Groove = {
    id: asString(raw.id, 'groove.id').trim(),
    meterId: asString(raw.meterId, 'groove.meterId'),
    name: asString(raw.name, 'groove.name'),
    style: typeof raw.style === 'string' ? raw.style : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    counting: typeof raw.counting === 'string' ? raw.counting : '',
    bars,
    hitsByStep,
    lanes: [...(raw.lanes as LaneId[])],
    builtin: raw.builtin === true,
  };
  if (!groove.id || !groove.name.trim()) throw new Error('groove.id and groove.name cannot be empty.');
  const errors = validateGroove(groove, meter);
  if (errors.length > 0) throw new Error(errors[0]);
  return groove;
}

export function parseDroneSettings(raw: unknown): DroneSettings {
  if (!isRecord(raw)) throw new Error('drone settings must be an object.');
  const drone: DroneSettings = {
    enabled: asBoolean(raw.enabled, 'drone.enabled'),
    rootName: asString(raw.rootName, 'drone.rootName'),
    rootHz: asFinite(raw.rootHz, 'drone.rootHz'),
    level: asFinite(raw.level, 'drone.level'),
    brightness: asFinite(raw.brightness, 'drone.brightness'),
    lfoDepth: asFinite(raw.lfoDepth, 'drone.lfoDepth'),
    duckDepth: asFinite(raw.duckDepth, 'drone.duckDepth'),
  };
  if (drone.rootHz < 50 || drone.rootHz > 600) throw new Error('drone.rootHz is out of range.');
  if (drone.level < 0 || drone.level > 1) throw new Error('drone.level must be between 0 and 1.');
  if (drone.brightness < 0 || drone.brightness > 1) throw new Error('drone.brightness must be between 0 and 1.');
  if (drone.lfoDepth < 0 || drone.lfoDepth > 1) throw new Error('drone.lfoDepth must be between 0 and 1.');
  if (drone.duckDepth < 0 || drone.duckDepth > 0.8) throw new Error('drone.duckDepth must be between 0 and 0.8.');
  return drone;
}

export function parseStudioObject(raw: unknown): PersistedStudioState {
  if (!isRecord(raw)) throw new Error('studio state must be an object.');
  const meter = parseMeterObject(raw.meter);
  const groove = parseGrooveObject(raw.groove, meter);
  const bpm = asFinite(raw.bpm, 'bpm');
  if (bpm < MIN_BPM || bpm > MAX_BPM) throw new Error(`bpm must be between ${MIN_BPM} and ${MAX_BPM}.`);
  const swingRaw = raw.swing === undefined ? DEFAULT_SWING : asFinite(raw.swing, 'swing');
  if (swingRaw < MIN_SWING || swingRaw > MAX_SWING) throw new Error(`swing must be between ${MIN_SWING} and ${MAX_SWING}.`);
  const masterVolume = asFinite(raw.masterVolume, 'masterVolume');
  if (masterVolume < 0 || masterVolume > 1) throw new Error('masterVolume must be between 0 and 1.');
  return {
    version: 2,
    meter,
    groove,
    bpm: Math.round(bpm),
    swing: clampSwing(swingRaw),
    masterVolume,
    drone: parseDroneSettings(raw.drone),
  };
}

/* ------------------------------------------------------------------ */
/* Project file                                                       */
/* ------------------------------------------------------------------ */

export function buildProjectFile(studio: PersistedStudioState): ProjectFile {
  return {
    kind: 'polyrhythm-jam-project',
    schemaVersion: PROJECT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    sampleKitVersion: SAMPLE_KIT_VERSION,
    studio: deepClone(studio),
  };
}

export function serializeProject(studio: PersistedStudioState): string {
  return `${JSON.stringify(buildProjectFile(studio), null, 2)}\n`;
}

export function parseProjectFile(text: string): ImportedProject {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!isRecord(raw)) throw new Error('Project JSON must contain an object.');
  if (raw.kind !== 'polyrhythm-jam-project') throw new Error('This JSON is not a Polyrhythm Drum Studio project.');
  if (raw.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    throw new Error(`Unsupported project schema version: ${String(raw.schemaVersion)}. This build reads schema version ${PROJECT_SCHEMA_VERSION} files.`);
  }
  return { studio: parseStudioObject(raw.studio) };
}

export function parseStoredStudio(text: string | null): PersistedStudioState | null {
  if (!text) return null;
  try {
    const raw: unknown = JSON.parse(text);
    return parseStudioObject(raw);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Standard MIDI File export (SMF format 0, 24 PPQN)                  */
/* ------------------------------------------------------------------ */

export const GM_DRUM_NOTES: Record<VoiceId, number> = {
  kick: 36,
  snare: 38,
  crossStick: 37,
  hatClosed: 42,
  hatOpen: 46,
  hatPedal: 44,
  crash: 49,
  ride: 51,
  rideBell: 53,
  highTom: 50,
  lowTom: 45,
  tambourine: 54,
  cowbell: 56,
  clap: 39,
};

interface MidiEvent {
  tick: number;
  order: number;
  bytes: number[];
}

function variableLength(value: number): number[] {
  if (!Number.isFinite(value) || value < 0) throw new Error('MIDI delta time cannot be negative.');
  let buffer = Math.round(value) & 0x7f;
  const bytes = [buffer];
  let remaining = Math.round(value) >> 7;
  while (remaining > 0) {
    buffer = (remaining & 0x7f) | 0x80;
    bytes.unshift(buffer);
    remaining >>= 7;
  }
  return bytes;
}

function asciiBytes(text: string): number[] {
  const cleaned = text.replace(/[^\x20-\x7e]/g, '-').slice(0, 120);
  return Array.from(cleaned, (char) => char.charCodeAt(0) & 0x7f);
}

function metaEvent(type: number, payload: number[]): number[] {
  return [0xff, type, ...variableLength(payload.length), ...payload];
}

function textMeta(type: number, text: string): number[] {
  return metaEvent(type, asciiBytes(text));
}

function buildTrackChunk(events: MidiEvent[], endTick: number): number[] {
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.order - b.order);
  const track: number[] = [];
  let lastTick = 0;
  for (const event of sorted) {
    const tick = Math.max(lastTick, Math.round(event.tick));
    track.push(...variableLength(tick - lastTick), ...event.bytes);
    lastTick = tick;
  }
  track.push(...variableLength(Math.max(0, Math.round(endTick) - lastTick)), 0xff, 0x2f, 0x00);
  return track;
}

function midiNoteDurationTicks(voice: VoiceId, velocity: number, ticksPerStep: number): number {
  if (voice === 'crash') return Math.max(1, Math.round(ticksPerStep * 3));
  if (voice === 'hatOpen' || voice === 'rideBell') return Math.max(1, Math.round(ticksPerStep * 2));
  if (velocity < 0.5) return Math.max(1, Math.round(ticksPerStep * 0.5));
  return Math.max(1, Math.round(ticksPerStep));
}

export interface MidiExportOptions {
  bpm: number;
  /** Global swing percentage (50 = straight, 75 = hard swing). Defaults to straight. */
  swing?: number;
}

/** Build a one-phrase Standard MIDI File (format 0) at 24 PPQN. */
export function buildMidiFile(meter: Meter, groove: Groove, options: MidiExportOptions): Uint8Array {
  const ticks = stepTicks(meter);
  if (!Number.isInteger(ticks) || ticks <= 0) {
    throw new Error('Meter does not map to whole 24-PPQN ticks per step.');
  }
  const bpm = clamp(options.bpm, MIN_BPM, MAX_BPM);
  const swing = clampSwing(options.swing ?? DEFAULT_SWING);
  const totalSteps = groove.hitsByStep.length;
  const cycleTicks = totalSteps * ticks;
  const barLen = meter.stepsPerCycle;
  // Odd 16ths are delayed within their pair inside each bar; even steps and bar downbeats never move.
  const rawShiftTicks = Math.round(ticks * 2 * (swing / 100)) - ticks;
  const swingShiftTicks = Math.max(0, Math.min(Math.max(0, ticks - 1), rawShiftTicks));
  const stepOnsetTick = (step: number): number => {
    if (swingShiftTicks === 0 || barLen <= 1) return step * ticks;
    const local = step % barLen;
    return step * ticks + (local % 2 === 1 ? swingShiftTicks : 0);
  };
  const events: MidiEvent[] = [];
  const microsecondsPerQuarter = Math.round(60_000_000 / bpm);
  const numerator = Math.round(meter.stepsPerCycle / meter.subdivision);
  const denominator = meter.beatUnit;
  const clocksPerClick = (PPQN * 4) / denominator;
  const safeNumerator = clamp(numerator, 1, 255);
  const denomPower = Math.round(Math.log2(denominator));

  events.push({ tick: 0, order: -100, bytes: textMeta(0x03, `${groove.name} - ${meter.name}`) });
  events.push({
    tick: 0,
    order: -90,
    bytes: metaEvent(0x51, [
      (microsecondsPerQuarter >> 16) & 0xff,
      (microsecondsPerQuarter >> 8) & 0xff,
      microsecondsPerQuarter & 0xff,
    ]),
  });
  events.push({
    tick: 0,
    order: -80,
    bytes: metaEvent(0x58, [safeNumerator, denomPower, clamp(Math.round(clocksPerClick), 1, 255), 8]),
  });

  let lastNoteTick = cycleTicks;
  for (let step = 0; step < totalSteps; step += 1) {
    const hits = groove.hitsByStep[step] ?? [];
    if (hits.length === 0) continue;
    const tick = stepOnsetTick(step);
    for (const hit of hits) {
      const note = GM_DRUM_NOTES[hit.voice];
      const velocity = midiVelocity(hit.velocity);
      const duration = midiNoteDurationTicks(hit.voice, hit.velocity, ticks);
      // Never let a swung / long note tail push the exported phrase past its bar length.
      const offTick = Math.min(cycleTicks, tick + duration);
      lastNoteTick = Math.max(lastNoteTick, offTick);
      events.push({ tick, order: 10, bytes: [0x99, note, velocity] });
      events.push({ tick: offTick, order: -10, bytes: [0x89, note, 0x40] });
    }
  }

  const track = buildTrackChunk(events, lastNoteTick);
  if (track.length > 0x0fffffff) throw new Error('MIDI track is too large.');
  const header = [
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06,
    0x00, 0x00, // format 0
    0x00, 0x01, // one track
    (PPQN >> 8) & 0xff, PPQN & 0xff,
  ];
  const trackHeader = [
    0x4d, 0x54, 0x72, 0x6b, // MTrk
    (track.length >>> 24) & 0xff,
    (track.length >>> 16) & 0xff,
    (track.length >>> 8) & 0xff,
    track.length & 0xff,
  ];
  return new Uint8Array([...header, ...trackHeader, ...track]);
}

/* ------------------------------------------------------------------ */
/* Defaults for first run and tests                                   */
/* ------------------------------------------------------------------ */

export function createDefaultStudioState(): PersistedStudioState {
  return {
    version: 2,
    meter: cloneMeter(BUILTIN_METERS[0]),
    groove: cloneGroove(BUILTIN_GROOVES[0]),
    bpm: DEFAULT_BPM,
    swing: DEFAULT_SWING,
    masterVolume: 0.82,
    drone: {
      enabled: false,
      rootName: 'C3',
      rootHz: 130.81,
      level: 0.45,
      brightness: 0.55,
      lfoDepth: 0.4,
      duckDepth: 0.22,
    },
  };
}

/** Restores a built-in meter by id for migrations or tests. */
export function builtinMeterOrThrow(id: string): Meter {
  const meter = getBuiltinMeter(id);
  if (!meter) throw new Error(`Unknown built-in meter: ${id}`);
  return cloneMeter(meter);
}

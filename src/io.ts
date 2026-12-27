/* Project JSON validation, persistence helpers and Standard MIDI File export. */

import {
  LANE_IDS,
  PROJECT_SCHEMA_VERSION,
  type AccentMode,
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
} from './types';
import {
  ARTICULATIONS,
  BUILTIN_GROOVES,
  BUILTIN_METERS,
  MAX_BPM,
  MIN_BPM,
  PPQN,
  cloneGroove,
  cloneMeter,
  cycleQuarterBeats,
  deepClone,
  getBuiltinMeter,
  isAccent,
  isAccentMode,
  isLaneId,
  resolveHitsForStep,
  stepStartTicks,
  stepTicks,
  validateGroove,
  validateMeter,
} from './audio/presets';
import {
  DEFAULT_KIT_ID,
  SAMPLE_KITS,
  SAMPLE_KIT_VERSION,
  isDrumVoice,
} from './audio/sampleManifest';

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
  const meterId = asString(raw.id, 'meter.id');
  const id = meterId.trim();
  if (!id) throw new Error('meter.id cannot be empty.');
  const name = asString(raw.name, 'meter.name');
  if (!name.trim()) throw new Error('meter.name cannot be empty.');
  const stepsPerCycle = asFinite(raw.stepsPerCycle, 'meter.stepsPerCycle');
  const subdivision = asFinite(raw.subdivision, 'meter.subdivision');
  const beatUnit = asFinite(raw.beatUnit, 'meter.beatUnit');
  if (![4, 8, 16].includes(beatUnit)) throw new Error('meter.beatUnit must be 4, 8 or 16.');
  if (!Array.isArray(raw.groups) || raw.groups.some((g) => !isFiniteNumber(g))) {
    throw new Error('meter.groups must be an array of numbers.');
  }
  if (!Array.isArray(raw.accentsByStep) || raw.accentsByStep.some((a) => !isAccent(a))) {
    throw new Error('meter.accentsByStep must contain valid accent names.');
  }
  const meter: Meter = {
    id,
    name,
    stepsPerCycle,
    subdivision,
    beatUnit: beatUnit as BeatUnit,
    groups: [...(raw.groups as number[])],
    accentsByStep: [...(raw.accentsByStep as Meter['accentsByStep'])],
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
    const poly: PolyrhythmSpec = {
      a: asFinite(polyRaw.a, 'meter.polyrhythm.a'),
      b: asFinite(polyRaw.b, 'meter.polyrhythm.b'),
      lcm: asFinite(polyRaw.lcm, 'meter.polyrhythm.lcm'),
      aPulseSteps: (() => {
        if (!Array.isArray(polyRaw.aPulseSteps) || polyRaw.aPulseSteps.some((n) => !isFiniteNumber(n))) {
          throw new Error('meter.polyrhythm.aPulseSteps must be an array of numbers.');
        }
        return [...(polyRaw.aPulseSteps as number[])];
      })(),
      bPulseSteps: (() => {
        if (!Array.isArray(polyRaw.bPulseSteps) || polyRaw.bPulseSteps.some((n) => !isFiniteNumber(n))) {
          throw new Error('meter.polyrhythm.bPulseSteps must be an array of numbers.');
        }
        return [...(polyRaw.bPulseSteps as number[])];
      })(),
      apexSteps: (() => {
        if (!Array.isArray(polyRaw.apexSteps) || polyRaw.apexSteps.some((n) => !isFiniteNumber(n))) {
          throw new Error('meter.polyrhythm.apexSteps must be an array of numbers.');
        }
        return [...(polyRaw.apexSteps as number[])];
      })(),
    };
    meter.polyrhythm = poly;
  }
  const errors = validateMeter(meter);
  if (errors.length > 0) throw new Error(errors[0]);
  return meter;
}

export function parseGrooveObject(raw: unknown, meter: Meter): Groove {
  if (!isRecord(raw)) throw new Error('groove must be an object.');
  const stepCount = meter.stepsPerCycle;
  if (!Array.isArray(raw.hitsByStep) || raw.hitsByStep.length !== stepCount) {
    throw new Error(`groove.hitsByStep must contain ${stepCount} steps.`);
  }
  const hitsByStep: GrooveHit[][] = raw.hitsByStep.map((stepHits, stepIndex) => {
    if (!Array.isArray(stepHits)) throw new Error(`groove.hitsByStep[${stepIndex}] must be an array.`);
    return stepHits.map((hit, hitIndex) => {
      if (!isRecord(hit)) throw new Error(`Hit ${hitIndex + 1} at step ${stepIndex + 1} must be an object.`);
      if (!isLaneId(hit.lane)) throw new Error(`Hit ${hitIndex + 1} at step ${stepIndex + 1} has an invalid lane.`);
      if (!isAccent(hit.accent)) throw new Error(`Hit ${hitIndex + 1} at step ${stepIndex + 1} has an invalid accent.`);
      if (typeof hit.variant !== 'string' || !isDrumVoice(hit.variant)) {
        throw new Error(`Hit ${hitIndex + 1} at step ${stepIndex + 1} uses an unknown sample variant.`);
      }
      const parsed: GrooveHit = { lane: hit.lane, accent: hit.accent, variant: hit.variant };
      if (hit.label !== undefined) {
        if (typeof hit.label !== 'string') throw new Error('Hit labels must be strings.');
        parsed.label = hit.label;
      }
      if (hit.fill !== undefined) {
        if (!isFiniteNumber(hit.fill)) throw new Error('Hit fill thresholds must be numbers.');
        parsed.fill = hit.fill;
      }
      return parsed;
    });
  });

  if (!Array.isArray(raw.lanes) || raw.lanes.some((lane) => !isLaneId(lane))) {
    throw new Error('groove.lanes must contain valid lane names.');
  }
  const lanes = raw.lanes as LaneId[];
  if (lanes.length === 0) throw new Error('groove.lanes cannot be empty.');
  const sortedLanes = [...lanes].sort((a, b) => LANE_IDS.indexOf(a) - LANE_IDS.indexOf(b));
  if (sortedLanes.some((lane, index) => lane !== lanes[index])) {
    throw new Error('groove.lanes must follow the studio lane order.');
  }
  if (!Array.isArray(raw.bpmRange) || raw.bpmRange.length !== 2 || raw.bpmRange.some((v) => !isFiniteNumber(v))) {
    throw new Error('groove.bpmRange must be [min, max].');
  }
  const groove: Groove = {
    id: asString(raw.id, 'groove.id'),
    meterId: asString(raw.meterId, 'groove.meterId'),
    name: asString(raw.name, 'groove.name'),
    style: typeof raw.style === 'string' ? raw.style : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    counting: typeof raw.counting === 'string' ? raw.counting : '',
    bpm: asFinite(raw.bpm, 'groove.bpm'),
    bpmRange: [raw.bpmRange[0] as number, raw.bpmRange[1] as number],
    swingTicks: asFinite(raw.swingTicks, 'groove.swingTicks'),
    density: asFinite(raw.density, 'groove.density'),
    hitsByStep,
    lanes: [...lanes],
    builtin: raw.builtin === true,
  };
  if (groove.id.trim() === '' || groove.name.trim() === '') throw new Error('groove.id and groove.name cannot be empty.');
  if (raw.labelsByStep !== undefined) {
    if (!Array.isArray(raw.labelsByStep) || raw.labelsByStep.length !== stepCount) {
      throw new Error('groove.labelsByStep must match the meter length.');
    }
    if (raw.labelsByStep.some((label) => label !== null && typeof label !== 'string')) {
      throw new Error('groove.labelsByStep entries must be strings or null.');
    }
    groove.labelsByStep = [...(raw.labelsByStep as (string | null)[])];
  }
  if (raw.markersByStep !== undefined) {
    if (!Array.isArray(raw.markersByStep) || raw.markersByStep.length !== stepCount) {
      throw new Error('groove.markersByStep must match the meter length.');
    }
    if (raw.markersByStep.some((label) => label !== null && typeof label !== 'string')) {
      throw new Error('groove.markersByStep entries must be strings or null.');
    }
    groove.markersByStep = [...(raw.markersByStep as (string | null)[])];
  }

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
  if (!isAccentMode(raw.accentMode)) throw new Error('accentMode must be authentic, flat or apex.');
  const density = asFinite(raw.density, 'density');
  if (density < 0 || density > 100) throw new Error('density must be between 0 and 100.');
  const masterVolume = asFinite(raw.masterVolume, 'masterVolume');
  if (masterVolume < 0 || masterVolume > 1) throw new Error('masterVolume must be between 0 and 1.');
  // kitId was added after the first v3 exports; states without it fall back to the default kit.
  const kitId = raw.kitId === undefined ? DEFAULT_KIT_ID : asString(raw.kitId, 'kitId');
  if (!SAMPLE_KITS[kitId]) throw new Error('kitId must name a bundled drum kit.');
  return {
    version: 1,
    meter,
    groove,
    bpm,
    accentMode: raw.accentMode as AccentMode,
    density,
    masterVolume,
    drone: parseDroneSettings(raw.drone),
    kitId,
  };
}

/* ------------------------------------------------------------------ */
/* Project file                                                       */
/* ------------------------------------------------------------------ */

/** Project files are exported with the current schema version; older files must be re-exported. */
const SUPPORTED_PROJECT_VERSIONS = [PROJECT_SCHEMA_VERSION];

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
  if (raw.kind !== 'polyrhythm-jam-project') throw new Error('This JSON is not a Polyrhythm Jam Studio project.');
  if (typeof raw.schemaVersion !== 'number' || !SUPPORTED_PROJECT_VERSIONS.includes(raw.schemaVersion)) {
    throw new Error(`Unsupported project schema version: ${String(raw.schemaVersion)}.`);
  }
  return {
    studio: parseStudioObject(raw.studio),
  };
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

export const GM_DRUM_NOTES: Record<string, number> = {
  kick: 36,
  snareCenter: 38,
  snareCross: 37,
  hatClosed: 42,
  hatOpen: 46,
  hatPedal: 44,
  crash: 49,
  crashChoke: 55,
  rideBell: 53,
  highTom: 50,
  lowTom: 45,
  shaker: 82,
  cowbell: 56,
  claves: 75,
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

function midiNoteDurationTicks(variant: string, articulation: string, ticksPerStep: number): number {
  if (articulation === 'ghost') return Math.max(1, Math.round(ticksPerStep * 0.5));
  if (articulation === 'offbeat') return Math.max(1, Math.round(ticksPerStep * 0.65));
  // The choked crash accent is a short stab, not a ringing cymbal.
  if (variant === 'crashChoke') return Math.max(1, Math.round(ticksPerStep * 0.5));
  if (variant === 'crash' || variant === 'rideBell' || variant === 'hatOpen') {
    return Math.max(1, Math.round(ticksPerStep * 2));
  }
  return Math.max(1, Math.round(ticksPerStep));
}

export interface MidiExportOptions {
  bpm: number;
  accentMode: AccentMode;
  density: number;
}

/** Build a one-cycle Standard MIDI File (format 0) at 24 PPQN. */
export function buildMidiFile(meter: Meter, groove: Groove, options: MidiExportOptions): Uint8Array {
  const ticks = stepTicks(meter);
  if (!Number.isInteger(ticks) || ticks <= 0) {
    throw new Error('Meter does not map to whole 24-PPQN ticks per step.');
  }
  const bpm = clamp(options.bpm, MIN_BPM, MAX_BPM);
  const cycleTicks = meter.stepsPerCycle * ticks;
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

  groove.markersByStep?.forEach((marker, step) => {
    if (!marker) return;
    const tick = stepStartTicks(meter, groove, step);
    events.push({ tick, order: -50, bytes: textMeta(0x06, marker) });
  });

  let lastNoteTick = cycleTicks;
  for (let step = 0; step < meter.stepsPerCycle; step += 1) {
    const hits = resolveHitsForStep(meter, groove, step, options.accentMode, options.density).filter((hit) => hit.included);
    if (hits.length === 0) continue;
    const tick = stepStartTicks(meter, groove, step);
    for (const hit of hits) {
      const note = GM_DRUM_NOTES[hit.variant] ?? 36;
      const spec = ARTICULATIONS[hit.articulation];
      const velocity = clamp(Math.round(spec.velocity), 1, 127);
      const duration = midiNoteDurationTicks(hit.variant, hit.articulation, ticks);
      const offTick = tick + duration;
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
    version: 1,
    meter: cloneMeter(BUILTIN_METERS[0]),
    groove: cloneGroove(BUILTIN_GROOVES[0]),
    bpm: BUILTIN_GROOVES[0].bpm,
    accentMode: 'authentic',
    density: BUILTIN_GROOVES[0].density,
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
    kitId: DEFAULT_KIT_ID,
  };
}

/** Restores a built-in meter by id for migrations or tests. */
export function builtinMeterOrThrow(id: string): Meter {
  const meter = getBuiltinMeter(id);
  if (!meter) throw new Error(`Unknown built-in meter: ${id}`);
  return cloneMeter(meter);
}

export function patternHasGhostHits(groove: Groove): boolean {
  return groove.hitsByStep.some((hits) => hits.some((hit) => hit.accent === 'ghost'));
}

export function describeCycleLength(meter: Meter, bpm: number): string {
  const beats = cycleQuarterBeats(meter);
  const seconds = beats * (60 / bpm);
  return `${Number.isInteger(beats) ? beats : beats.toFixed(2)} quarter-note beats · ${seconds.toFixed(2)} s`;
}

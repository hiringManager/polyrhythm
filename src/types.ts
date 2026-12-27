/* Core types for Polyrhythm — Prog & Fusion Drum Studio. */

export const LANE_IDS = ['kick', 'snare', 'hat', 'toms', 'perc', 'cymbal'] as const;
export type LaneId = (typeof LANE_IDS)[number];

export const VOICES = [
  'kick',
  'snare',
  'crossStick',
  'hatClosed',
  'hatOpen',
  'hatPedal',
  'crash',
  'ride',
  'rideBell',
  'highTom',
  'lowTom',
  'tambourine',
  'cowbell',
  'clap',
] as const;
export type VoiceId = (typeof VOICES)[number];

export interface SampleLayerFile {
  rr: number;
  file: string;
  seconds: number;
}

export interface SampleVariantDef {
  id: string;
  lane: LaneId;
  label: string;
  family: string;
  gain: number;
  chokeGroup: string | null;
  /** layers[velocityLayer][roundRobin] — never empty. */
  layers: SampleLayerFile[][];
}

export type BeatUnit = 4 | 8 | 16;

export interface PolyrhythmSpec {
  a: number;
  b: number;
  lcm: number;
  /** Step indices (0-based) where the A layer pulses. */
  aPulseSteps: number[];
  /** Step indices (0-based) where the B layer pulses. */
  bPulseSteps: number[];
  /** Deterministic coincidences of both layers, including step 0. */
  apexSteps: number[];
}

/**
 * A single bar of a meter.
 * Invariants (see validateMeter):
 *   stepsPerCycle === sum(groups)
 *   groups[i] / subdivision is the pulse-unit grouping for metric meters
 *   ticksPerStep = 24 * 4 / (beatUnit * subdivision) is a positive integer
 */
export interface Meter {
  id: string;
  name: string;
  stepsPerCycle: number;
  subdivision: number;
  beatUnit: BeatUnit;
  groups: number[];
  polyrhythm?: PolyrhythmSpec;
  /** Human-readable grouping label, e.g. "3+2" or "2+2+3". */
  metricLabel: string;
  /** Optional labels for the group blocks drawn above the grid. */
  groupLabels?: string[];
  description: string;
  builtin?: boolean;
}

export interface GrooveHit {
  lane: LaneId;
  /** Synthesized drum voice, e.g. kick, snare, hatClosed, lowTom. */
  voice: VoiceId;
  /** Dynamics 0.05..1: scales level and brightness only (no pitch/filter accents). */
  velocity: number;
}

export interface Groove {
  id: string;
  /** Meter family this groove was authored for (custom meters use "custom"). */
  meterId: string;
  name: string;
  style: string;
  description: string;
  counting: string;
  /** Phrase length in bars. hitsByStep.length === meter.stepsPerCycle * bars. */
  bars: number;
  hitsByStep: GrooveHit[][];
  lanes: LaneId[];
  builtin?: boolean;
}

export interface DroneSettings {
  enabled: boolean;
  rootName: string;
  rootHz: number;
  level: number;
  brightness: number;
  lfoDepth: number;
  duckDepth: number;
}

export interface EnginePattern {
  meter: Meter;
  groove: Groove;
  bpm: number;
  /** Global swing percentage: 50 = straight, 66 ≈ triplet swing, 75 = hard swing. */
  swing: number;
  masterVolume: number;
}

export interface ScheduledStep {
  step: number;
  cycle: number;
  time: number;
  /** Included hits for this step (used for readouts). */
  hits: GrooveHit[];
}

export type TransportStateName = 'stopped' | 'playing' | 'paused';

export type EngineStatus = 'locked' | 'loading' | 'ready' | 'suspended' | 'error';

export interface PersistedStudioState {
  version: 2;
  meter: Meter;
  groove: Groove;
  /** One global tempo. Nothing in the app changes it automatically. */
  bpm: number;
  /** One global swing setting (50–75%). Nothing in the app changes it automatically. */
  swing: number;
  masterVolume: number;
  drone: DroneSettings;
}

export const PROJECT_SCHEMA_VERSION = 4;

export interface ProjectFile {
  kind: 'polyrhythm-jam-project';
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  exportedAt: string;
  /** Version of the bundled acoustic sample kit (AVL Drumkits Red Zeppelin conversions). */
  sampleKitVersion: string;
  studio: PersistedStudioState;
}

export interface ImportedProject {
  studio: PersistedStudioState;
}

export interface MeterDraft {
  name: string;
  beatUnit: BeatUnit;
  subdivision: number;
  groupsText: string;
}

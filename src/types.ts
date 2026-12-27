/* Core types for Polyrhythm — Prog & Fusion Drum Studio. */

export const ACCENTS = ['downbeat', 'backbeat', 'group', 'apex', 'offbeat', 'ghost'] as const;
export type Accent = (typeof ACCENTS)[number];

export const ACCENT_MODES = ['authentic', 'flat', 'apex'] as const;
export type AccentMode = (typeof ACCENT_MODES)[number];

/** Accents from the grammar plus the neutral articulation used by "flat" mode. */
export type Articulation = Accent | 'neutral';

export const LANE_IDS = ['kick', 'snare', 'hat', 'toms', 'perc', 'cymbal'] as const;
export type LaneId = (typeof LANE_IDS)[number];

/** Default single-lane voice roles (used when describing the accent grammar and for empty cell placement). */
export type VoiceRole = 'kick' | 'snare' | 'hat' | 'perc' | 'bell';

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
 * Every meter carries this exact structural core.
 * Invariants (see validateMeter):
 *   stepsPerCycle === sum(groups) === accentsByStep.length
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
  accentsByStep: Accent[];
  polyrhythm?: PolyrhythmSpec;
  /** Human-readable grouping label, e.g. "3+2" or "2+2+3". */
  metricLabel: string;
  /** Optional labels for the group brackets drawn above the grid. */
  groupLabels?: string[];
  description: string;
  builtin?: boolean;
}

export interface GrooveHit {
  lane: LaneId;
  accent: Accent;
  /** Canonical drum voice id (kick, snareCenter, …); the selected drum kit maps it to samples. */
  variant: string;
  /** Optional per-hit label (counting syllable, sticking, or section cue). */
  label?: string;
  /** Optional per-hit fill threshold (0..100); ghost hits default to a deterministic hash. */
  fill?: number;
}

export interface Groove {
  id: string;
  /** Meter family this groove was authored for (custom meters use "custom"). */
  meterId: string;
  name: string;
  style: string;
  description: string;
  counting: string;
  bpm: number;
  bpmRange: [number, number];
  /** Delay applied to odd steps, in 24-PPQN ticks. Only active when ticks/step === 6. */
  swingTicks: number;
  density: number;
  hitsByStep: GrooveHit[][];
  labelsByStep?: (string | null)[];
  markersByStep?: (string | null)[];
  lanes: LaneId[];
  builtin?: boolean;
}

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

/** A selectable drum-kit perspective: maps canonical groove voices to concrete sample variants. */
export interface DrumKitDef {
  id: string;
  name: string;
  description: string;
  /** Reverb send level for this kit's drum bus (0..1). */
  reverbSend: number;
  /** Canonical voice id (kick, snareCenter, …) -> sample variant id. */
  samples: Record<string, string>;
}

export interface PitchEnvelope {
  start: number;
  end: number;
  time: number;
}

export interface FilterEnvelope {
  type: 'lowpass' | 'highpass' | 'bandpass' | 'none';
  startHz: number;
  endHz: number;
  q: number;
  time: number;
}

export interface AccentSpec {
  id: Articulation;
  label: string;
  glyph: string;
  /** Default voice/layer role for this accent. */
  voice: VoiceRole;
  gain: number;
  /** MIDI velocity (1..127) and velocity-layer selector. */
  velocity: number;
  playbackRate: number;
  pitchEnv: PitchEnvelope;
  filter: FilterEnvelope;
  /** Fraction of the trimmed sample's length retained before an added closing fade. 1 = natural tail. */
  decayScale: number;
  attack: number;
  soundLabel: string;
  description: string;
}

export interface ResolvedHit {
  step: number;
  lane: LaneId;
  variant: string;
  /** Accent stored on the groove cell. */
  baseAccent: Accent;
  /** Accent actually applied after authentic / flat / apex resolution. */
  articulation: Articulation;
  label?: string;
  isFill: boolean;
  included: boolean;
  isApexTier: boolean;
  /** Deterministic threshold (0..100) used for fill gating. */
  fillRank: number;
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

export interface PatternSettings {
  meter: Meter;
  groove: Groove;
  bpm: number;
  accentMode: AccentMode;
  density: number;
}

export interface EnginePattern extends PatternSettings {
  masterVolume: number;
  /** Selected drum-kit id from SAMPLE_KITS; resolves groove voices to kit samples. */
  kitId: string;
}

export interface ScheduledStep {
  step: number;
  cycle: number;
  time: number;
  /** Resolved, included hits for this step (used for ducking and readouts). */
  hits: ResolvedHit[];
}

export type TransportStateName = 'stopped' | 'playing' | 'paused';

export type EngineStatus = 'locked' | 'loading' | 'ready' | 'suspended' | 'error';

export interface PersistedStudioState {
  version: 1;
  meter: Meter;
  groove: Groove;
  bpm: number;
  accentMode: AccentMode;
  density: number;
  masterVolume: number;
  drone: DroneSettings;
  kitId: string;
}

export const PROJECT_SCHEMA_VERSION = 3;

export interface ProjectFile {
  kind: 'polyrhythm-jam-project';
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  exportedAt: string;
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

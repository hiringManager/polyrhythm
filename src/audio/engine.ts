/*
 * Web Audio engine: AVL Drumkits "Red Zeppelin" acoustic kit (five velocity
 * layers per voice), 25 ms wake-up scheduler with a 100 ms lookahead horizon.
 * The wake-up timer never triggers a sound directly; every sample and every
 * drone automation is scheduled on ctx.currentTime-derived timestamps.
 *
 * Hit velocity does exactly two things: selects the recorded velocity layer
 * and applies a small gain trim (70–100%). There is no pitch, filter or decay
 * "accent" processing.
 */

import type {
  DroneSettings,
  EnginePattern,
  EngineStatus,
  Groove,
  Meter,
  ScheduledStep,
  TransportStateName,
  VoiceId,
} from '../types';
import {
  LOOKAHEAD_MS,
  SCHEDULER_INTERVAL_MS,
  cycleDurationSeconds,
  swingGapSeconds,
} from './presets';
import { SAMPLE_VARIANTS } from './sampleManifest';

export interface EngineCallbacks {
  onStatus?: (status: EngineStatus, detail?: string) => void;
  /** Runs after every scheduler wake-up while playing, so visuals stay live even if rAF is throttled. */
  onTick?: () => void;
}

interface VoiceHandle {
  gain: GainNode;
  sources: AudioBufferSourceNode[];
  startTime: number;
  variantId: string;
  voice: VoiceId;
}

interface DroneVoice {
  osc: OscillatorNode;
  ratio: number;
}

interface DroneGraph {
  voices: DroneVoice[];
  sum: GainNode;
  hpf: BiquadFilterNode;
  lowpass: BiquadFilterNode;
  lfoGain: GainNode;
  duckGain: GainNode;
  levelGain: GainNode;
  lfoAmpDepth: GainNode;
  lfoFilterDepth: GainNode;
}

/** Subtle stereo placement for each voice (audience perspective). */
export const VOICE_PAN: Record<VoiceId, number> = {
  kick: 0,
  snare: 0.02,
  crossStick: -0.04,
  hatClosed: -0.22,
  hatOpen: -0.22,
  hatPedal: -0.22,
  crash: -0.16,
  ride: 0.24,
  rideBell: 0.28,
  highTom: -0.26,
  lowTom: 0.18,
  tambourine: 0.3,
  cowbell: 0.16,
  clap: -0.12,
};

/** Room reverb send level for the drum bus (kept low: the kit already has room). */
export const DRUM_REVERB_SEND = 0.05;

// Root + fifth + octave with paired saw/triangle layers so the brightness filter has real harmonics to shape.
const DRONE_VOICES: Array<{ ratio: number; type: OscillatorType; detune: number; pan: number; gain: number }> = [
  { ratio: 1, type: 'sawtooth', detune: -5, pan: -0.55, gain: 0.115 },
  { ratio: 1, type: 'triangle', detune: 5, pan: 0.55, gain: 0.18 },
  { ratio: 1.5, type: 'sawtooth', detune: 4, pan: 0.42, gain: 0.1 },
  { ratio: 1.5, type: 'triangle', detune: -4, pan: -0.42, gain: 0.14 },
  { ratio: 2, type: 'triangle', detune: 0, pan: 0.08, gain: 0.1 },
  { ratio: 2, type: 'sawtooth', detune: 7, pan: -0.12, gain: 0.045 },
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Map a hit velocity (0.05–1) onto the kit's recorded velocity layers.
 * For five-layer voices this matches the library's SFZ key ranges
 * (MIDI 1–26, 27–52, 53–77, 78–102, 103–127).
 */
export function sampleLayerIndex(velocity: number, layerCount: number): number {
  if (layerCount <= 1) return 0;
  const midi = Math.round(clamp(velocity, 0.05, 1) * 127);
  if (layerCount === 5) return midi >= 103 ? 4 : midi >= 78 ? 3 : midi >= 53 ? 2 : midi >= 27 ? 1 : 0;
  return Math.min(layerCount - 1, Math.floor(((midi - 1) * layerCount) / 127));
}

/** Extra gain trim on top of layer selection: ghost hits sit at 80.5%, accents at 100%. */
export function velocityGainTrim(velocity: number): number {
  return 0.7 + 0.3 * clamp(velocity, 0.05, 1);
}

/** How long a gesture-driven resume may wait before the UI asks for another tap. */
const RESUME_TIMEOUT_MS = 1500;

export interface ResumableAudioContext {
  state: string;
  resume(): Promise<void>;
}

/**
 * Resume an AudioContext from a user gesture without ever hanging on a blocked resume.
 * Mobile browsers only grant activation at touchend/click: a resume() started earlier
 * can stay pending forever, so each new gesture retries and a timeout turns a blocked
 * attempt into a prompt for another tap instead of a stuck "loading" state.
 */
export async function resumeAudioContext(ctx: ResumableAudioContext, timeoutMs = RESUME_TIMEOUT_MS): Promise<boolean> {
  if (ctx.state === 'running') return true;
  let attempt: Promise<unknown>;
  try {
    attempt = Promise.resolve(ctx.resume());
  } catch {
    return ctx.state === 'running';
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([attempt.catch(() => undefined), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  return ctx.state === 'running';
}

export class JamEngine {
  private ctx: AudioContext | null = null;
  private callbacks: EngineCallbacks;

  private masterSum!: GainNode;
  private compressor!: DynamicsCompressorNode;
  private masterGain!: GainNode;
  private drumBus!: GainNode;
  private convolver!: ConvolverNode;
  private reverbSend!: GainNode;

  private buffers = new Map<string, AudioBuffer>();
  private kitPromise: Promise<void> | null = null;
  private kitLoaded = false;

  private droneNodes: DroneGraph | null = null;
  private lfoOsc: OscillatorNode | null = null;

  private pattern: EnginePattern;
  private droneSettings: DroneSettings;
  private structureKey: string;

  private stateValue: TransportStateName = 'stopped';
  private statusValue: EngineStatus = 'locked';
  private unlockPromise: Promise<void> | null = null;
  private timerId: number | null = null;

  private gridTime = 0;
  private nextStepIndex = 0;
  private cycle = 0;
  private pausedStep = 0;
  private pausedCycle = 0;
  private lastAudibleStep = -1;
  private lastAudibleCycle = 0;
  private visualQueue: ScheduledStep[] = [];

  private voices = new Set<VoiceHandle>();
  private activeOpenHat: VoiceHandle | null = null;
  private rrCounters = new Map<string, number>();

  constructor(pattern: EnginePattern, droneSettings: DroneSettings, callbacks: EngineCallbacks = {}) {
    this.pattern = pattern;
    this.droneSettings = { ...droneSettings };
    this.structureKey = this.makeStructureKey(pattern.groove, pattern.meter);
    this.callbacks = callbacks;
  }

  /* ----------------------------- public API ----------------------------- */

  get transportState(): TransportStateName {
    return this.stateValue;
  }

  get status(): EngineStatus {
    return this.statusValue;
  }

  get currentGridTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  get lastStep(): number {
    return this.lastAudibleStep;
  }

  get lastCycle(): number {
    return this.lastAudibleCycle;
  }

  get isAudioReady(): boolean {
    return Boolean(this.ctx) && this.kitLoaded && (this.statusValue === 'ready' || this.statusValue === 'suspended');
  }

  /**
   * Create/resume the AudioContext and load the local kit. Call from a real user gesture.
   * A gesture that arrives while a previous resume is still blocked (for example a
   * mobile pointerdown before activation) retries resume and never hangs on the old promise.
   */
  async unlock(): Promise<void> {
    if (!this.unlockPromise) {
      this.unlockPromise = this.doUnlock().catch((error: unknown) => {
        this.unlockPromise = null;
        const message = error instanceof Error ? error.message : String(error);
        this.setStatus('error', message);
        throw error;
      });
    }
    await this.unlockPromise;
    if (this.ctx && this.ctx.state !== 'running') {
      const running = await resumeAudioContext(this.ctx, RESUME_TIMEOUT_MS);
      this.applyDroneSettings(true);
      this.setStatus(running ? 'ready' : 'suspended');
      if (!running) throw new Error('Audio is still suspended - tap Play again.');
    }
  }

  /**
   * Apply the current studio state. Tempo, volume and pattern edits take effect
   * live; a change in phrase length or meter grid restarts cleanly from step 0.
   */
  setPattern(pattern: EnginePattern): void {
    const nextKey = this.makeStructureKey(pattern.groove, pattern.meter);
    const structureChanged = nextKey !== this.structureKey;
    this.structureKey = nextKey;
    this.pattern = pattern;

    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(clamp(pattern.masterVolume, 0, 1), now, 0.025);
    this.applyDroneSettings();

    if (structureChanged) {
      if (this.stateValue === 'playing') {
        this.restartPlayingFromZero();
      } else if (this.stateValue === 'paused') {
        this.pausedStep = 0;
        this.pausedCycle = 0;
        this.nextStepIndex = 0;
        this.cycle = 0;
      }
    }
  }

  setDrone(settings: DroneSettings): void {
    this.droneSettings = { ...settings };
    this.applyDroneSettings();
  }

  start(): void {
    if (!this.ctx || !this.kitLoaded || this.ctx.state !== 'running') return;
    if (this.stateValue === 'playing') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const totalSteps = this.totalSteps();
    const fromPaused = this.stateValue === 'paused';
    this.stateValue = 'playing';
    this.visualQueue = [];
    this.gridTime = now + 0.06;
    if (fromPaused) {
      this.nextStepIndex = this.pausedStep % totalSteps;
      this.cycle = this.pausedCycle;
    } else {
      this.nextStepIndex = 0;
      this.cycle = 0;
      this.rrCounters.clear();
    }
    this.lastAudibleStep = -1;
    this.lastAudibleCycle = this.cycle;
    this.ensureTimer();
    this.restartLfoPhase(this.gridTime);
    this.scheduleAhead();
  }

  pause(): void {
    if (!this.ctx || this.stateValue !== 'playing') return;
    const totalSteps = this.totalSteps();
    if (this.lastAudibleStep >= 0) {
      const next = (this.lastAudibleStep + 1) % totalSteps;
      this.pausedStep = next;
      this.pausedCycle = this.lastAudibleCycle + (next === 0 ? 1 : 0);
    } else {
      this.pausedStep = this.nextStepIndex % totalSteps;
      this.pausedCycle = this.cycle;
    }
    this.stateValue = 'paused';
    this.visualQueue = [];
    this.cancelAllVoices(this.ctx.currentTime);
  }

  stop(): void {
    if (this.ctx) this.cancelAllVoices(this.ctx.currentTime);
    this.stateValue = 'stopped';
    this.visualQueue = [];
    this.nextStepIndex = 0;
    this.cycle = 0;
    this.pausedStep = 0;
    this.pausedCycle = 0;
    this.lastAudibleStep = -1;
    this.lastAudibleCycle = 0;
    this.rrCounters.clear();
  }

  /** Returns every scheduled step whose timestamp has now arrived (used by requestAnimationFrame). */
  pollDueSteps(): ScheduledStep[] {
    if (!this.ctx) return [];
    const now = this.ctx.currentTime;
    const due: ScheduledStep[] = [];
    while (this.visualQueue.length > 0 && this.visualQueue[0].time <= now + 0.012) {
      const event = this.visualQueue.shift();
      if (event) {
        due.push(event);
        this.lastAudibleStep = event.step;
        this.lastAudibleCycle = event.cycle;
      }
    }
    return due;
  }

  /* ----------------------------- unlock / setup ----------------------------- */

  private async doUnlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtor: typeof AudioContext | undefined =
        window.AudioContext ??
        (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) throw new Error('Web Audio is not supported in this browser.');
      this.ctx = new AudioCtor({ latencyHint: 'interactive' });
      this.buildGraph();
      this.setStatus('loading', 'Loading drum kit 0 / 0');
    }
    if (this.ctx.state !== 'running') {
      // Ask for resume immediately inside the gesture, but load the kit without awaiting it:
      // some mobile browsers leave this first attempt pending until the gesture completes.
      try {
        void Promise.resolve(this.ctx.resume()).catch(() => undefined);
      } catch {
        // unlock() retries a timed resume once the kit is ready
      }
    }
    await this.loadSamples();
    this.applyDroneSettings(true);
    this.ensureTimer();
    this.setStatus(this.ctx.state === 'running' ? 'ready' : 'suspended');
  }

  private buildGraph(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    this.masterSum = ctx.createGain();
    // Master chain: clean sub-rumble, gentle glue compression, then the master volume.
    const masterHighpass = ctx.createBiquadFilter();
    masterHighpass.type = 'highpass';
    masterHighpass.frequency.value = 28;
    masterHighpass.Q.value = 0.707;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -10;
    this.compressor.knee.value = 10;
    this.compressor.ratio.value = 3;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.16;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = clamp(this.pattern.masterVolume, 0, 1);
    this.masterSum.connect(masterHighpass).connect(this.compressor).connect(this.masterGain).connect(ctx.destination);

    // Drum bus with a subtle, band-limited room send on top of the kit's own room sound.
    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 0.8;
    this.drumBus.connect(this.masterSum);
    const reverbHighpass = ctx.createBiquadFilter();
    reverbHighpass.type = 'highpass';
    reverbHighpass.frequency.value = 300;
    reverbHighpass.Q.value = 0.7;
    const reverbLowpass = ctx.createBiquadFilter();
    reverbLowpass.type = 'lowpass';
    reverbLowpass.frequency.value = 6000;
    reverbLowpass.Q.value = 0.7;
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this.createRoomImpulse(ctx, 0.5, 3.6);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = DRUM_REVERB_SEND;
    this.drumBus
      .connect(this.reverbSend)
      .connect(reverbHighpass)
      .connect(this.convolver)
      .connect(reverbLowpass)
      .connect(this.masterSum);

    this.droneNodes = this.createDroneGraph(ctx, now);
    ctx.onstatechange = () => {
      if (this.statusValue === 'ready' || this.statusValue === 'suspended') {
        this.setStatus(ctx.state === 'running' ? 'ready' : 'suspended');
      }
    };
  }

  private createRoomImpulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(rate * seconds));
    const buffer = ctx.createBuffer(2, length, rate);
    let seed = 0x51f15e;
    const nextRandom = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 0xffffffff) * 2 - 1;
    };
    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      let smoothed = 0;
      for (let i = 0; i < length; i += 1) {
        const t = i / length;
        const envelope = Math.pow(1 - t, decay) * (1 - Math.exp(-i / (rate * 0.004)));
        const noise = nextRandom();
        smoothed = smoothed * 0.4 + noise * 0.6;
        data[i] = smoothed * envelope * 0.5;
      }
    }
    return buffer;
  }

  /* ----------------------------- sample loading ----------------------------- */

  private loadSamples(): Promise<void> {
    if (this.kitLoaded || !this.ctx) return Promise.resolve();
    if (this.kitPromise) return this.kitPromise;
    const ctx = this.ctx;
    const files = Array.from(
      new Set(
        Object.values(SAMPLE_VARIANTS).flatMap((variant) =>
          variant.layers.flatMap((layer) => layer.map((entry) => entry.file)),
        ),
      ),
    );
    this.kitPromise = (async () => {
      let cursor = 0;
      let done = 0;
      this.setStatus('loading', `Loading drum kit 0 / ${files.length}`);
      const worker = async (): Promise<void> => {
        while (cursor < files.length) {
          const index = cursor;
          cursor += 1;
          const file = files[index];
          const url = new URL(file, document.baseURI).href;
          const response = await fetch(url);
          if (!response.ok) throw new Error(`Could not load sample ${file} (HTTP ${response.status}).`);
          const decoded = await this.decodeAudioData(ctx, await response.arrayBuffer());
          this.buffers.set(file, decoded);
          done += 1;
          this.setStatus('loading', `Loading drum kit ${done} / ${files.length}`);
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, files.length) }, () => worker()));
      if (this.buffers.size === 0) throw new Error('The drum kit is empty.');
      this.kitLoaded = true;
    })().catch((error: unknown) => {
      // Allow a later user gesture to retry loading instead of caching the rejection forever.
      this.kitPromise = null;
      this.kitLoaded = false;
      throw error;
    });
    return this.kitPromise;
  }

  private decodeAudioData(ctx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
    return new Promise<AudioBuffer>((resolve, reject) => {
      let settled = false;
      const ok = (buffer: AudioBuffer): void => {
        if (!settled) {
          settled = true;
          resolve(buffer);
        }
      };
      const fail = (error: unknown): void => {
        if (!settled) {
          settled = true;
          reject(error instanceof Error ? error : new Error('Could not decode an audio sample.'));
        }
      };
      try {
        const maybePromise = ctx.decodeAudioData(data, ok, fail);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(ok).catch(fail);
        }
      } catch (error) {
        fail(error);
      }
    });
  }

  /* ----------------------------- drone ----------------------------- */

  private createDroneGraph(ctx: AudioContext, now: number): DroneGraph {
    const sum = ctx.createGain();
    sum.gain.value = 1;
    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = 120;
    hpf.Q.value = 0.707;
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = this.brightnessHz();
    lowpass.Q.value = 1.1;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 1;
    const duckGain = ctx.createGain();
    duckGain.gain.value = 1;
    const levelGain = ctx.createGain();
    levelGain.gain.value = 0;
    sum.connect(hpf).connect(lowpass).connect(lfoGain).connect(duckGain).connect(levelGain).connect(this.masterSum);

    const voices: DroneVoice[] = [];
    for (const config of DRONE_VOICES) {
      const osc = ctx.createOscillator();
      osc.type = config.type;
      osc.frequency.value = this.droneSettings.rootHz * config.ratio;
      osc.detune.value = config.detune;
      const gain = ctx.createGain();
      gain.gain.value = config.gain;
      const panner = ctx.createStereoPanner();
      panner.pan.value = config.pan;
      osc.connect(gain).connect(panner).connect(sum);
      osc.start(now);
      voices.push({ osc, ratio: config.ratio });
    }

    const lfoAmpDepth = ctx.createGain();
    lfoAmpDepth.gain.value = 0;
    lfoAmpDepth.connect(lfoGain.gain);
    const lfoFilterDepth = ctx.createGain();
    lfoFilterDepth.gain.value = 0;
    lfoFilterDepth.connect(lowpass.frequency);

    const graph: DroneGraph = {
      voices,
      sum,
      hpf,
      lowpass,
      lfoGain,
      duckGain,
      levelGain,
      lfoAmpDepth,
      lfoFilterDepth,
    };
    this.lfoOsc = this.createLfo(ctx, this.lfoRate(), now, graph);
    return graph;
  }

  private createLfo(ctx: AudioContext, rate: number, when: number, graph: DroneGraph): OscillatorNode {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = rate;
    osc.connect(graph.lfoAmpDepth);
    osc.connect(graph.lfoFilterDepth);
    osc.start(when);
    return osc;
  }

  private restartLfoPhase(when: number): void {
    if (!this.ctx || !this.droneNodes) return;
    const old = this.lfoOsc;
    if (old) {
      old.onended = () => {
        try {
          old.disconnect();
        } catch {
          // already disconnected
        }
      };
      try {
        old.stop(when);
      } catch {
        // already stopped
      }
    }
    this.lfoOsc = this.createLfo(this.ctx, this.lfoRate(), when, this.droneNodes);
  }

  private lfoRate(): number {
    const cycle = cycleDurationSeconds(this.pattern.meter, this.pattern.bpm, this.totalSteps());
    // Two audible swells per phrase so the LFO is felt even on long, slow phrases.
    return clamp(2 / Math.max(0.25, cycle), 0.12, 6);
  }

  private brightnessHz(): number {
    const brightness = clamp(this.droneSettings.brightness, 0, 1);
    return 240 + brightness * 5600;
  }

  private applyDroneSettings(immediate = false): void {
    if (!this.ctx || !this.droneNodes) return;
    const now = this.ctx.currentTime;
    const graph = this.droneNodes;
    const drone = this.droneSettings;
    const timeConstant = immediate ? 0.012 : 0.07;
    const levelTarget = drone.enabled ? clamp(drone.level, 0, 1) * 0.2 : 0;
    graph.levelGain.gain.setTargetAtTime(levelTarget, now, timeConstant);
    for (const voice of graph.voices) {
      voice.osc.frequency.setTargetAtTime(drone.rootHz * voice.ratio, now, 0.04);
    }
    const cutoff = this.brightnessHz();
    graph.lowpass.frequency.setTargetAtTime(cutoff, now, 0.06);
    const depth = clamp(drone.lfoDepth, 0, 1);
    if (depth <= 0.001) {
      graph.lfoGain.gain.setTargetAtTime(1, now, 0.06);
      graph.lfoAmpDepth.gain.setTargetAtTime(0, now, 0.06);
      graph.lfoFilterDepth.gain.setTargetAtTime(0, now, 0.06);
    } else {
      // Tremolo and filter movement are both driven from the same LFO: up to a ~90% volume swell and +-72% cutoff sweep.
      const tremolo = depth * 0.46;
      graph.lfoGain.gain.setTargetAtTime(1 - tremolo, now, 0.06);
      graph.lfoAmpDepth.gain.setTargetAtTime(tremolo, now, 0.06);
      graph.lfoFilterDepth.gain.setTargetAtTime(depth * cutoff * 0.72, now, 0.06);
    }
    if (this.lfoOsc) this.lfoOsc.frequency.setTargetAtTime(this.lfoRate(), now, 0.08);
    if (clamp(drone.duckDepth, 0, 0.8) <= 0.001) graph.duckGain.gain.setTargetAtTime(1, now, 0.04);
  }

  private scheduleDroneDuck(when: number): void {
    if (!this.ctx || !this.droneNodes) return;
    const depth = this.droneSettings.enabled ? clamp(this.droneSettings.duckDepth, 0, 0.8) : 0;
    if (depth <= 0.001) return;
    const gain = this.droneNodes.duckGain.gain;
    // Clear any pending recovery before the new dip so rapid kicks pump instead of fighting each other.
    gain.cancelScheduledValues(when);
    gain.setTargetAtTime(1 - depth, when, 0.006);
    gain.setTargetAtTime(1, when + 0.11, 0.085);
  }

  /* ----------------------------- scheduler ----------------------------- */

  private totalSteps(): number {
    return this.pattern.groove.hitsByStep.length;
  }

  private ensureTimer(): void {
    if (this.timerId !== null) return;
    // Wake-up ONLY. This callback never plays or starts a sound; scheduleAhead()
    // books everything on ctx.currentTime timestamps inside the lookahead window.
    this.timerId = window.setInterval(() => {
      try {
        this.scheduleAhead();
      } catch (error) {
        console.error('[polyrhythm] scheduler error', error);
      }
      if (this.stateValue === 'playing') {
        try {
          this.callbacks.onTick?.();
        } catch (error) {
          console.error('[polyrhythm] tick handler error', error);
        }
      }
    }, SCHEDULER_INTERVAL_MS);
  }

  private makeStructureKey(groove: Groove, meter: Meter): string {
    return `${groove.hitsByStep.length}:${meter.stepsPerCycle}:${meter.subdivision}:${meter.beatUnit}`;
  }

  private restartPlayingFromZero(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.cancelAllVoices(now);
    this.visualQueue = [];
    this.gridTime = now + 0.06;
    this.nextStepIndex = 0;
    this.cycle = 0;
    this.lastAudibleStep = -1;
    this.lastAudibleCycle = 0;
    this.restartLfoPhase(this.gridTime);
    this.scheduleAhead();
  }

  private scheduleAhead(): void {
    if (this.stateValue !== 'playing' || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const { meter, groove, bpm } = this.pattern;
    const steps = groove.hitsByStep.length;
    if (!Number.isInteger(steps) || steps <= 0) return;

    // One global tempo; the global swing setting shifts only the second 16th of each pair within a bar.
    const swing = this.pattern.swing;
    const lookahead = LOOKAHEAD_MS / 1000;

    // If the tab was throttled or the machine stalled, drop missed time rather than firing a catch-up burst.
    if (this.gridTime < now - 0.025) {
      this.gridTime = now + 0.04;
      this.visualQueue = this.visualQueue.filter((event) => event.time > now);
      this.lastAudibleStep = -1;
    }

    const horizon = now + lookahead;
    let guard = 0;
    while (this.gridTime < horizon && guard < 160) {
      guard += 1;
      const step = this.nextStepIndex % steps;
      const cycle = this.cycle;
      const eventTime = this.gridTime;
      this.nextStepIndex += 1;
      if (this.nextStepIndex >= steps) {
        this.nextStepIndex = 0;
        this.cycle += 1;
      }
      if (eventTime >= now - 0.005) {
        this.scheduleStep(step, cycle, eventTime);
      }
      this.gridTime += swingGapSeconds(meter, bpm, swing, step);
    }
  }

  private scheduleStep(step: number, cycle: number, when: number): void {
    const { groove } = this.pattern;
    const hits = groove.hitsByStep[step] ?? [];
    for (const hit of hits) {
      this.triggerSample(hit.voice, hit.velocity, when);
    }
    if (hits.length > 0 || step === 0) {
      const isDownbeat = step === 0;
      const hasDownbeatKick = hits.some((hit) => hit.lane === 'kick' && hit.velocity >= 0.85);
      if (isDownbeat || hasDownbeatKick) this.scheduleDroneDuck(when);
    }
    this.visualQueue.push({ step, cycle, time: when, hits: [...hits] });
    if (this.visualQueue.length > 96) this.visualQueue.splice(0, this.visualQueue.length - 96);
  }

  /* ----------------------------- sample playback ----------------------------- */

  private triggerSample(voice: VoiceId, velocity: number, when: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const variant = SAMPLE_VARIANTS[voice];
    if (!variant) return;
    const layerCount = variant.layers.length;
    const layerIndex = Math.min(layerCount - 1, sampleLayerIndex(velocity, layerCount));
    const layer = variant.layers[layerIndex]?.length ? variant.layers[layerIndex] : variant.layers[layerCount - 1];
    if (!layer || layer.length === 0) return;
    const counterKey = `${variant.id}:${layerIndex}`;
    const rr = this.rrCounters.get(counterKey) ?? 0;
    this.rrCounters.set(counterKey, rr + 1);
    const chosen = layer[rr % layer.length];
    const buffer = this.buffers.get(chosen.file);
    if (!buffer) return;

    // Hi-hat choke: any hat stroke closes a ringing open hat at the new stroke's start time.
    if (variant.chokeGroup === 'hat') this.chokeOpenHat(when);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    // Plain gain: the recorded layer supplies the main dynamic, this is only a small trim.
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0.0003, variant.gain * velocityGainTrim(velocity));
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(VOICE_PAN[voice] ?? 0, -1, 1);
    source.connect(gain).connect(panner).connect(this.drumBus);

    const handle: VoiceHandle = { gain, sources: [source], startTime: when, variantId: variant.id, voice };
    this.voices.add(handle);
    source.onended = () => {
      this.voices.delete(handle);
      if (this.activeOpenHat === handle) this.activeOpenHat = null;
      try {
        source.disconnect();
        gain.disconnect();
        panner.disconnect();
      } catch {
        // already disconnected
      }
    };

    const startAt = Math.max(when, ctx.currentTime + 0.001);
    source.start(startAt);
    if (variant.chokeGroup === 'hat') {
      this.activeOpenHat = voice === 'hatOpen' ? handle : null;
    }
  }

  private chokeOpenHat(when: number): void {
    const open = this.activeOpenHat;
    if (!open || !this.ctx) return;
    this.activeOpenHat = null;
    if (when <= open.startTime + 0.002) return;
    const safeWhen = Math.max(when, this.ctx.currentTime + 0.002);
    try {
      const param = open.gain.gain;
      param.cancelScheduledValues(safeWhen);
      param.setTargetAtTime(0.0001, safeWhen, 0.01);
      for (const source of open.sources) source.stop(safeWhen + 0.05);
    } catch {
      // If the voice has already ended or cannot be stopped, it will finish naturally.
    }
  }

  private cancelAllVoices(now: number): void {
    const handles = Array.from(this.voices);
    this.voices.clear();
    this.activeOpenHat = null;
    const stopAt = now + 0.08;
    for (const handle of handles) {
      try {
        const param = handle.gain.gain;
        param.cancelScheduledValues(now);
        param.setTargetAtTime(0.0001, now, 0.012);
        for (const source of handle.sources) source.stop(stopAt);
      } catch {
        // ignore already finished voices
      }
    }
  }

  /* ----------------------------- status ----------------------------- */

  private setStatus(status: EngineStatus, detail?: string): void {
    this.statusValue = status;
    this.callbacks.onStatus?.(status, detail);
  }
}

export type { EnginePattern, Meter };

/*
 * Web Audio engine: 25 ms wake-up scheduler with a 100 ms lookahead horizon.
 * The wake-up timer never triggers a sound directly. Every sample, envelope,
 * filter sweep and drone duck is scheduled on ctx.currentTime-derived times.
 */

import type {
  AccentMode,
  Articulation,
  DroneSettings,
  EnginePattern,
  EngineStatus,
  Meter,
  ResolvedHit,
  ScheduledStep,
  TransportStateName,
} from '../types';
import {
  ARTICULATIONS,
  LOOKAHEAD_MS,
  SCHEDULER_INTERVAL_MS,
  cycleDurationSeconds,
  effectiveSwingTicks,
  resolveHitsForStep,
  secondsPerTick,
  stepTicks,
} from './presets';
import { DEFAULT_KIT_ID, SAMPLE_KITS, SAMPLE_VARIANTS } from './sampleManifest';

export interface EngineCallbacks {
  onStatus?: (status: EngineStatus, detail?: string) => void;
  onKitProgress?: (loaded: number, total: number) => void;
}

interface VoiceHandle {
  gain: GainNode;
  filter: BiquadFilterNode;
  panner: StereoPannerNode;
  sources: AudioBufferSourceNode[];
  startTime: number;
  variantId: string;
}

/** Stereo placement (audience perspective) for each drum voice. */
const VOICE_PAN: Record<string, number> = {
  kick: 0,
  snareCenter: 0.02,
  snareCross: -0.04,
  hatClosed: -0.24,
  hatOpen: -0.24,
  hatPedal: -0.24,
  crash: -0.18,
  crashChoke: -0.18,
  rideBell: 0.28,
  highTom: -0.3,
  lowTom: 0.18,
  shaker: 0.32,
  cowbell: 0.18,
  claves: -0.32,
};

/**
 * Pick a sample layer for an accent velocity. Soft hits stay on the soft layer,
 * medium accents (group / neutral / offbeat) use the middle layer where the
 * kit has three, and only true backbeats / downbeats reach the hardest layer.
 */
export function velocityLayerIndex(velocity: number, layerCount: number): number {
  if (layerCount <= 1) return 0;
  if (layerCount === 2) return velocity >= 82 ? 1 : 0;
  if (velocity < 52) return 0;
  if (velocity < 100) return 1;
  return Math.min(2, layerCount - 1);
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

const DRONE_VOICES: Array<{ ratio: number; type: OscillatorType; detune: number; pan: number; gain: number }> = [
  { ratio: 1, type: 'triangle', detune: -4, pan: -0.55, gain: 0.2 },
  { ratio: 1, type: 'sawtooth', detune: 4, pan: 0.55, gain: 0.085 },
  { ratio: 1.5, type: 'triangle', detune: 3, pan: 0.45, gain: 0.16 },
  { ratio: 1.5, type: 'sawtooth', detune: -4, pan: -0.45, gain: 0.07 },
  { ratio: 2, type: 'sine', detune: 0, pan: 0, gain: 0.055 },
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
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

  private droneNodes: DroneGraph | null = null;
  private lfoOsc: OscillatorNode | null = null;

  private buffers = new Map<string, AudioBuffer>();
  private kitPromise: Promise<void> | null = null;
  private kitPromises = new Map<string, Promise<void>>();
  private loadedKits = new Set<string>();
  private kitLoaded = false;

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
    this.structureKey = this.makeStructureKey(pattern.meter);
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
   * Create/resume the AudioContext and fetch + decode the local sample kit.
   * Call this synchronously from a real user gesture (pointerdown/keydown/click).
   */
  async unlock(): Promise<void> {
    if (!this.unlockPromise) {
      this.unlockPromise = this.doUnlock().catch((error: unknown) => {
        this.unlockPromise = null;
        const message = error instanceof Error ? error.message : String(error);
        this.setStatus('error', message);
        throw error;
      });
      return this.unlockPromise;
    }
    // A previous call (for example a non-activating key gesture) may have resolved while the
    // context was still suspended. Every later call must retry resume inside the new gesture.
    await this.unlockPromise;
    if (this.ctx && this.ctx.state !== 'running') {
      await this.ctx.resume().catch(() => undefined);
      this.applyDroneSettings(true);
      this.setStatus(this.readContextState() === 'running' ? 'ready' : 'suspended');
    }
  }

  private readContextState(): AudioContextState {
    return this.ctx?.state ?? 'suspended';
  }

  /** Apply the current studio state. Cheap fields (hits, mode, density, BPM, kit) take effect live. */
  setPattern(pattern: EnginePattern): void {
    const previousKit = this.pattern.kitId;
    const nextKey = this.makeStructureKey(pattern.meter);
    const structureChanged = nextKey !== this.structureKey;
    this.structureKey = nextKey;
    this.pattern = pattern;

    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(clamp(pattern.masterVolume, 0, 1), now, 0.025);
    this.applyKitSettings();
    this.applyDroneSettings();

    if (pattern.kitId !== previousKit) {
      const kitId = this.activeKitId();
      if (!this.loadedKits.has(kitId)) {
        // A kit that was not preloaded yet: fetch it now, then return the status to ready.
        if (this.statusValue === 'ready' || this.statusValue === 'suspended') this.setStatus('loading', 'Loading drum kit…');
        void this.ensureKit(kitId, true)
          .then(() => {
            if (this.ctx && this.statusValue === 'loading') {
              this.setStatus(this.ctx.state === 'running' ? 'ready' : 'suspended');
            }
          })
          .catch((error: unknown) => {
            this.setStatus('error', error instanceof Error ? error.message : String(error));
          });
      }
    }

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
    if (!this.ctx || !this.kitLoaded) return;
    if (this.stateValue === 'playing') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const fromPaused = this.stateValue === 'paused';
    this.stateValue = 'playing';
    this.visualQueue = [];
    this.gridTime = now + 0.07;
    if (fromPaused) {
      this.nextStepIndex = this.pausedStep % this.pattern.meter.stepsPerCycle;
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
    const steps = this.pattern.meter.stepsPerCycle;
    if (this.lastAudibleStep >= 0) {
      const next = (this.lastAudibleStep + 1) % steps;
      this.pausedStep = next;
      this.pausedCycle = this.lastAudibleCycle + (next === 0 ? 1 : 0);
    } else {
      this.pausedStep = this.nextStepIndex % steps;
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
      this.setStatus('loading', 'Loading sample kit…');
    }
    if (this.ctx.state !== 'running') {
      await this.ctx.resume().catch(() => undefined);
    }
    await this.loadSamples();
    this.applyKitSettings(true);
    this.applyDroneSettings(true);
    this.ensureTimer();
    if (this.ctx.state === 'running') this.setStatus('ready');
    else this.setStatus('suspended');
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
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 3;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.18;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = clamp(this.pattern.masterVolume, 0, 1);
    this.masterSum.connect(masterHighpass).connect(this.compressor).connect(this.masterGain).connect(ctx.destination);

    // Drum bus with a short, tone-shaped room reverb send whose level is kit-specific.
    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 1.0;
    this.drumBus.connect(this.masterSum);
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this.createRoomImpulse(ctx, 0.95, 3.4);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0;
    const reverbHighpass = ctx.createBiquadFilter();
    reverbHighpass.type = 'highpass';
    reverbHighpass.frequency.value = 200;
    reverbHighpass.Q.value = 0.7;
    const reverbLowpass = ctx.createBiquadFilter();
    reverbLowpass.type = 'lowpass';
    reverbLowpass.frequency.value = 7500;
    reverbLowpass.Q.value = 0.7;
    this.drumBus
      .connect(this.reverbSend)
      .connect(reverbHighpass)
      .connect(this.convolver)
      .connect(reverbLowpass)
      .connect(this.masterSum);
    this.applyKitSettings(true);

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
    // Small deterministic PRNG so the room is identical on every load.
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
        const envelope = Math.pow(1 - t, decay) * (1 - Math.exp(-i / (rate * 0.005)));
        const noise = nextRandom();
        smoothed = smoothed * 0.36 + noise * 0.64;
        data[i] = smoothed * envelope * (channel === 0 ? 0.85 : 0.8);
      }
    }
    return buffer;
  }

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
    lowpass.Q.value = 0.6;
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
    const cycle = cycleDurationSeconds(this.pattern.meter, this.pattern.bpm);
    return clamp(1 / Math.max(0.25, cycle), 0.04, 8);
  }

  private brightnessHz(): number {
    return 520 + clamp(this.droneSettings.brightness, 0, 1) * 2700;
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
    graph.lfoAmpDepth.gain.setTargetAtTime(depth * 0.16, now, 0.06);
    graph.lfoFilterDepth.gain.setTargetAtTime(depth * cutoff * 0.22, now, 0.06);
    if (this.lfoOsc) this.lfoOsc.frequency.setTargetAtTime(this.lfoRate(), now, 0.08);
  }

  private scheduleDroneDuck(when: number): void {
    if (!this.ctx || !this.droneNodes) return;
    const depth = this.droneSettings.enabled ? clamp(this.droneSettings.duckDepth, 0, 0.8) : 0;
    if (depth <= 0.001) return;
    const gain = this.droneNodes.duckGain.gain;
    gain.setTargetAtTime(1 - depth, when, 0.008);
    gain.setTargetAtTime(1, when + 0.07, 0.055);
  }

  /* ----------------------------- sample loading ----------------------------- */

  private activeKitId(): string {
    return SAMPLE_KITS[this.pattern.kitId] ? this.pattern.kitId : DEFAULT_KIT_ID;
  }

  /** Every WAV file a kit needs (shared percussion files are fetched once). */
  private kitFiles(kitId: string): string[] {
    const kit = SAMPLE_KITS[kitId] ?? SAMPLE_KITS[DEFAULT_KIT_ID];
    const files = new Set<string>();
    for (const variantId of Object.values(kit.samples)) {
      const variant = SAMPLE_VARIANTS[variantId];
      if (!variant) continue;
      for (const layer of variant.layers) {
        for (const entry of layer) files.add(entry.file);
      }
    }
    return Array.from(files);
  }

  private async loadSamples(): Promise<void> {
    if (this.kitLoaded || !this.ctx) return;
    if (this.kitPromise) return this.kitPromise;
    this.kitPromise = (async () => {
      await this.ensureKit(this.activeKitId(), true);
      this.kitLoaded = true;
      // Fetch and decode the other kits quietly in the background so switching is instant.
      void this.preloadOtherKits();
    })().catch((error: unknown) => {
      // Allow a later user gesture to retry loading instead of caching the rejection forever.
      this.kitPromise = null;
      throw error;
    });
    return this.kitPromise;
  }

  private ensureKit(kitId: string, announce: boolean): Promise<void> {
    if (this.loadedKits.has(kitId)) return Promise.resolve();
    const existing = this.kitPromises.get(kitId);
    if (existing) return existing;
    const ctx = this.ctx;
    if (!ctx) return Promise.reject(new Error('Audio context is not ready.'));
    const files = this.kitFiles(kitId).filter((file) => !this.buffers.has(file));
    const total = files.length;
    const promise = (async () => {
      if (total === 0) {
        this.loadedKits.add(kitId);
        return;
      }
      let cursor = 0;
      let done = 0;
      if (announce) {
        this.callbacks.onKitProgress?.(0, total);
        this.setStatus('loading', `Loading drum kit 0 / ${total}`);
      }
      const worker = async (): Promise<void> => {
        while (cursor < total) {
          const index = cursor;
          cursor += 1;
          const file = files[index];
          const url = new URL(file, document.baseURI).href;
          const response = await fetch(url);
          if (!response.ok) throw new Error(`Could not load sample ${file} (HTTP ${response.status}).`);
          const data = await response.arrayBuffer();
          const decoded = await this.decodeAudioData(ctx, data);
          this.buffers.set(file, decoded);
          done += 1;
          if (announce) {
            this.callbacks.onKitProgress?.(done, total);
            this.setStatus('loading', `Loading drum kit ${done} / ${total}`);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, total) }, () => worker()));
      this.loadedKits.add(kitId);
    })().catch((error: unknown) => {
      this.kitPromises.delete(kitId);
      throw error;
    });
    this.kitPromises.set(kitId, promise);
    return promise;
  }

  private async preloadOtherKits(): Promise<void> {
    const active = this.activeKitId();
    const order = [active, ...Object.keys(SAMPLE_KITS).filter((id) => id !== active)];
    for (const kitId of order) {
      if (this.loadedKits.has(kitId)) continue;
      try {
        await this.ensureKit(kitId, false);
      } catch {
        // A kit that failed to preload is retried on demand when it is selected.
      }
    }
  }

  private applyKitSettings(immediate = false): void {
    if (!this.ctx || !this.reverbSend) return;
    const kit = SAMPLE_KITS[this.activeKitId()] ?? SAMPLE_KITS[DEFAULT_KIT_ID];
    const level = clamp(kit.reverbSend, 0, 0.4);
    if (immediate) this.reverbSend.gain.setValueAtTime(level, this.ctx.currentTime);
    else this.reverbSend.gain.setTargetAtTime(level, this.ctx.currentTime, 0.08);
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

  /* ----------------------------- scheduler ----------------------------- */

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
    }, SCHEDULER_INTERVAL_MS);
  }

  private makeStructureKey(meter: Meter): string {
    return `${meter.stepsPerCycle}:${meter.subdivision}:${meter.beatUnit}`;
  }

  private restartPlayingFromZero(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.cancelAllVoices(now);
    this.visualQueue = [];
    this.gridTime = now + 0.07;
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
    const steps = meter.stepsPerCycle;
    if (!Number.isInteger(steps) || steps <= 0) return;

    const stepTickCount = stepTicks(meter);
    const tickSeconds = secondsPerTick(bpm);
    const stepSeconds = stepTickCount * tickSeconds;
    const swingTicks = effectiveSwingTicks(meter, groove);
    const swingSeconds = swingTicks * tickSeconds;
    const lookahead = LOOKAHEAD_MS / 1000;

    // If the tab was throttled or the machine stalled, drop missed time rather than firing a catch-up burst.
    if (this.gridTime < now - 0.025) {
      this.gridTime = now + 0.04;
      this.visualQueue = this.visualQueue.filter((event) => event.time > now);
      this.lastAudibleStep = -1;
    }

    const horizon = now + lookahead;
    let guard = 0;
    while (this.gridTime < horizon && guard < 128) {
      guard += 1;
      const step = this.nextStepIndex % steps;
      const cycle = this.cycle;
      const eventTime = this.gridTime + (step % 2 === 1 ? swingSeconds : 0);

      this.nextStepIndex += 1;
      if (this.nextStepIndex >= steps) {
        this.nextStepIndex = 0;
        this.cycle += 1;
      }
      if (eventTime >= now - 0.005) {
        this.scheduleStep(step, cycle, eventTime);
      }
      // BPM is sampled on every loop iteration, so tempo changes apply to the next unscheduled step.
      this.gridTime += stepSeconds;
    }
  }

  private scheduleStep(step: number, cycle: number, when: number): void {
    const { meter, groove, accentMode, density } = this.pattern;
    const resolved = resolveHitsForStep(meter, groove, step, accentMode, density);
    const included = resolved.filter((hit) => hit.included);
    for (const hit of included) {
      this.triggerSample(hit, when);
    }
    if (included.length > 0 || step === 0) {
      const isDownbeat = step === 0;
      const hasDownbeatAccent = included.some((hit) => hit.articulation === 'downbeat');
      if (isDownbeat || hasDownbeatAccent) this.scheduleDroneDuck(when);
    }
    this.visualQueue.push({ step, cycle, time: when, hits: included });
    if (this.visualQueue.length > 64) this.visualQueue.splice(0, this.visualQueue.length - 64);
  }

  /* ----------------------------- sample playback ----------------------------- */

  private triggerSample(hit: ResolvedHit, when: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const kit = SAMPLE_KITS[this.activeKitId()] ?? SAMPLE_KITS[DEFAULT_KIT_ID];
    const sampleVariantId = kit.samples[hit.variant] ?? SAMPLE_KITS[DEFAULT_KIT_ID].samples[hit.variant];
    const variant = SAMPLE_VARIANTS[sampleVariantId];
    if (!variant) return;
    const spec = ARTICULATIONS[hit.articulation];
    if (!spec) return;

    const layerCount = variant.layers.length;
    const layerIndex = Math.min(layerCount - 1, velocityLayerIndex(spec.velocity, layerCount));
    const layer = variant.layers[layerIndex]?.length ? variant.layers[layerIndex] : variant.layers[0];
    if (!layer || layer.length === 0) return;
    const counterKey = `${variant.id}:${layerIndex}`;
    const rr = this.rrCounters.get(counterKey) ?? 0;
    this.rrCounters.set(counterKey, rr + 1);
    const chosen = layer[rr % layer.length];
    let buffer = this.buffers.get(chosen.file);
    if (!buffer) {
      // If the selected kit is still loading, keep time with the default kit's voice.
      const fallbackId = SAMPLE_KITS[DEFAULT_KIT_ID].samples[hit.variant];
      const fallbackVariant = fallbackId ? SAMPLE_VARIANTS[fallbackId] : undefined;
      if (fallbackVariant) {
        const fallbackLayer =
          fallbackVariant.layers[Math.min(fallbackVariant.layers.length - 1, layerIndex)] ?? fallbackVariant.layers[0];
        const fallbackChosen = fallbackLayer?.[rr % Math.max(1, fallbackLayer.length)];
        if (fallbackChosen) buffer = this.buffers.get(fallbackChosen.file);
      }
    }
    if (!buffer) return;

    // Hi-hat choke: any hat stroke closes a ringing open hat at the new stroke's start time.
    if (variant.chokeGroup === 'hat') {
      this.chokeOpenHat(when);
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    // Start silent so cancelling future automation (pause/stop/preset switch) leaves pending voices muted.
    gain.gain.value = 0.0001;

    const rate = spec.playbackRate;
    const startRate = clamp(rate * spec.pitchEnv.start, 0.25, 4);
    const endRate = clamp(rate * spec.pitchEnv.end, 0.25, 4);
    source.playbackRate.setValueAtTime(startRate, when);
    if (Math.abs(endRate - startRate) > 1e-4) {
      source.playbackRate.exponentialRampToValueAtTime(endRate, when + Math.max(0.005, spec.pitchEnv.time));
    }

    if (spec.filter.type === 'none') {
      filter.type = 'allpass';
      filter.frequency.value = 1000;
    } else {
      filter.type = spec.filter.type;
      filter.Q.value = clamp(spec.filter.q, 0.0001, 30);
      const nyquist = ctx.sampleRate / 2;
      const startHz = clamp(spec.filter.startHz, 20, nyquist * 0.92);
      const endHz = clamp(spec.filter.endHz, 20, nyquist * 0.92);
      filter.frequency.setValueAtTime(startHz, when);
      if (Math.abs(endHz - startHz) > 1) {
        filter.frequency.exponentialRampToValueAtTime(endHz, when + Math.max(0.005, spec.filter.time));
      }
    }

    const peakGain = Math.max(0.0003, variant.gain * spec.gain);
    const naturalDuration = buffer.duration / Math.max(0.25, rate);
    const scale = clamp(spec.decayScale, 0.1, 1.25);
    const attack = Math.max(0.0008, spec.attack);
    const amplitude = gain.gain;
    amplitude.setValueAtTime(0.0001, when);
    amplitude.exponentialRampToValueAtTime(peakGain, when + attack);

    let endTime: number;
    let stopAt: number;
    if (scale < 0.999) {
      const cutDuration = Math.max(attack + 0.025, Math.min(naturalDuration, buffer.duration * scale));
      const holdEnd = when + Math.max(attack + 0.008, cutDuration * 0.55);
      endTime = when + Math.max(cutDuration, holdEnd - when + 0.012);
      amplitude.setValueAtTime(peakGain, holdEnd);
      amplitude.exponentialRampToValueAtTime(0.0001, endTime);
      stopAt = endTime + 0.03;
    } else {
      endTime = when + Math.max(naturalDuration, attack + 0.02);
      const fadeDuration = Math.min(0.025, Math.max(0.006, naturalDuration * 0.1));
      const fadeStart = Math.max(when + attack + 0.002, endTime - fadeDuration);
      amplitude.setValueAtTime(peakGain, fadeStart);
      amplitude.linearRampToValueAtTime(0.0001, endTime);
      stopAt = endTime + 0.01;
    }

    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(VOICE_PAN[hit.variant] ?? 0, -1, 1);
    source.connect(filter).connect(gain).connect(panner).connect(this.drumBus);

    const handle: VoiceHandle = {
      gain,
      filter,
      panner,
      sources: [source],
      startTime: when,
      variantId: variant.id,
    };
    this.voices.add(handle);
    source.onended = () => {
      this.voices.delete(handle);
      if (this.activeOpenHat === handle) this.activeOpenHat = null;
      try {
        source.disconnect();
        filter.disconnect();
        gain.disconnect();
        panner.disconnect();
      } catch {
        // already disconnected
      }
    };

    const startAt = Math.max(when, ctx.currentTime);
    source.start(startAt);
    // AudioBufferSourceNode.stop() is only legal after start(), even when both times are in the future.
    source.stop(Math.max(stopAt, startAt + 0.01));

    if (variant.chokeGroup === 'hat') {
      this.activeOpenHat = hit.variant === 'hatOpen' ? handle : null;
    }
  }

  private chokeOpenHat(when: number): void {
    const open = this.activeOpenHat;
    if (!open || !this.ctx) return;
    this.activeOpenHat = null;
    if (when <= open.startTime + 0.002) return;
    const safeWhen = Math.max(when, this.ctx.currentTime + 0.002);
    const param = open.gain.gain;
    try {
      param.cancelScheduledValues(safeWhen);
      param.setTargetAtTime(0.0001, safeWhen, 0.004);
      const stopAt = safeWhen + 0.03;
      for (const source of open.sources) source.stop(stopAt);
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

/** Exposed for unit tests and documentation of the accent articulation contract. */
export function articulationChangesBeyondGain(a: Articulation, b: Articulation): boolean {
  const left = ARTICULATIONS[a];
  const right = ARTICULATIONS[b];
  if (!left || !right) return false;
  return (
    left.gain !== right.gain ||
    left.velocity !== right.velocity ||
    left.playbackRate !== right.playbackRate ||
    left.decayScale !== right.decayScale ||
    left.voice !== right.voice ||
    left.pitchEnv.start !== right.pitchEnv.start ||
    left.pitchEnv.end !== right.pitchEnv.end ||
    left.filter.type !== right.filter.type ||
    left.filter.startHz !== right.filter.startHz ||
    left.filter.endHz !== right.filter.endHz
  );
}

export type { AccentMode, Meter };

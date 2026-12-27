/*
 * Web Audio engine: synthesized fusion/prog drum kit, 25 ms wake-up scheduler
 * with a 100 ms lookahead horizon. The wake-up timer never triggers a sound
 * directly. Every drum, envelope and drone automation is scheduled on
 * ctx.currentTime-derived timestamps.
 *
 * Dynamics are plain gain/brightness scaling by hit velocity. There is no
 * per-accent pitch, filter or decay processing and no sample library to load.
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
  secondsPerTick,
  stepTicks,
} from './presets';

export interface EngineCallbacks {
  onStatus?: (status: EngineStatus, detail?: string) => void;
}

interface VoiceHandle {
  /** Master gain of one hit; ramped to silence on pause/stop and for hat chokes. */
  gain: GainNode;
  sources: AudioScheduledSourceNode[];
  startTime: number;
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

const HAT_VOICES: ReadonlySet<VoiceId> = new Set(['hatClosed', 'hatOpen', 'hatPedal']);

/** Subtle stereo placement for each voice (audience perspective). */
export const VOICE_PAN: Record<VoiceId, number> = {
  kick: 0,
  snare: 0.02,
  crossStick: -0.04,
  hatClosed: -0.22,
  hatOpen: -0.22,
  hatPedal: -0.22,
  crash: -0.16,
  rideBell: 0.26,
  highTom: -0.26,
  lowTom: 0.18,
  shaker: 0.3,
  cowbell: 0.16,
  claves: -0.3,
};

/** Room reverb send level for the drum bus (kept low for a tight sound). */
export const DRUM_REVERB_SEND = 0.06;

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

/** Plain velocity envelope: fast attack, exponential decay. No pitch or filter automation. */
function applyEnvelope(param: AudioParam, when: number, peak: number, attack: number, decay: number): void {
  const safeAttack = Math.max(0.0008, attack);
  const safeDecay = Math.max(0.012, decay);
  param.setValueAtTime(0.0001, when);
  param.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + safeAttack);
  param.exponentialRampToValueAtTime(0.0001, when + safeAttack + safeDecay);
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

  private noiseBuffer: AudioBuffer | null = null;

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
    return Boolean(this.ctx) && (this.statusValue === 'ready' || this.statusValue === 'suspended');
  }

  /** Create/resume the AudioContext. Call synchronously from a real user gesture. */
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
    if (!this.ctx) return;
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
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.buildGraph();
    }
    if (this.ctx.state !== 'running') {
      await this.ctx.resume().catch(() => undefined);
    }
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
    this.compressor.threshold.value = -11;
    this.compressor.knee.value = 10;
    this.compressor.ratio.value = 3;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.16;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = clamp(this.pattern.masterVolume, 0, 1);
    this.masterSum.connect(masterHighpass).connect(this.compressor).connect(this.masterGain).connect(ctx.destination);

    // Drum bus with a short, low-level, band-limited room send.
    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 0.95;
    this.drumBus.connect(this.masterSum);
    const reverbHighpass = ctx.createBiquadFilter();
    reverbHighpass.type = 'highpass';
    reverbHighpass.frequency.value = 280;
    reverbHighpass.Q.value = 0.7;
    const reverbLowpass = ctx.createBiquadFilter();
    reverbLowpass.type = 'lowpass';
    reverbLowpass.frequency.value = 6200;
    reverbLowpass.Q.value = 0.7;
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this.createRoomImpulse(ctx, 0.42, 3.6);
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

  /** Two seconds of deterministic white noise reused by every noise-based drum voice. */
  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x51f15e;
    for (let i = 0; i < length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 0x80000000 - 1) * 0.9;
    }
    return buffer;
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
    const cycle = cycleDurationSeconds(this.pattern.meter, this.pattern.bpm, this.totalSteps());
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
    }, SCHEDULER_INTERVAL_MS);
  }

  private makeStructureKey(groove: Groove, meter: Meter): string {
    return `${groove.hitsByStep.length}:${meter.subdivision}:${meter.beatUnit}`;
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

    // One global tempo: every step is exactly stepTicks × secondsPerTick(bpm) apart.
    const stepSeconds = stepTicks(meter) * secondsPerTick(bpm);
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
      this.gridTime += stepSeconds;
    }
  }

  private scheduleStep(step: number, cycle: number, when: number): void {
    const { groove } = this.pattern;
    const hits = groove.hitsByStep[step] ?? [];
    for (const hit of hits) {
      this.playVoice(hit.voice, hit.velocity, when);
    }
    if (hits.length > 0 || step === 0) {
      const isDownbeat = step === 0;
      const hasDownbeatKick = hits.some((hit) => hit.lane === 'kick' && hit.velocity >= 0.85);
      if (isDownbeat || hasDownbeatKick) this.scheduleDroneDuck(when);
    }
    this.visualQueue.push({ step, cycle, time: when, hits: [...hits] });
    if (this.visualQueue.length > 96) this.visualQueue.splice(0, this.visualQueue.length - 96);
  }

  /* ----------------------------- drum synthesis ----------------------------- */

  /**
   * Synthesize and schedule one drum hit. Velocity scales output level (and a
   * little brightness) only — voices have fixed pitch, filters and envelopes.
   */
  private playVoice(voice: VoiceId, velocity: number, when: number): void {
    const ctx = this.ctx;
    const noise = this.noiseBuffer;
    if (!ctx || !noise) return;
    const v = clamp(velocity, 0.05, 1);

    // Any hat stroke closes a ringing open hat at the new stroke's start time.
    if (HAT_VOICES.has(voice)) this.chokeOpenHat(when);

    const out = ctx.createGain();
    out.gain.value = 1;
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(VOICE_PAN[voice] ?? 0, -1, 1);
    out.connect(panner).connect(this.drumBus);

    const sources: AudioScheduledSourceNode[] = [];
    const stopTimes = new Map<AudioScheduledSourceNode, number>();
    const reg = <T extends AudioScheduledSourceNode>(source: T, stopAt: number): T => {
      sources.push(source);
      stopTimes.set(source, stopAt);
      source.stop(stopAt);
      return source;
    };

    const tone = (
      type: OscillatorType,
      startHz: number,
      endHz: number,
      sweep: number,
      peak: number,
      attack: number,
      decay: number,
    ): void => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, startHz), when);
      if (endHz !== startHz) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endHz), when + Math.max(0.005, sweep));
      const gain = ctx.createGain();
      applyEnvelope(gain.gain, when, peak, attack, decay);
      osc.connect(gain).connect(out);
      osc.start(when);
      reg(osc, when + attack + decay + 0.04);
    };

    const wash = (
      type: BiquadFilterType,
      freq: number,
      q: number,
      peak: number,
      attack: number,
      decay: number,
    ): void => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      applyEnvelope(gain.gain, when, peak, attack, decay);
      src.connect(filter).connect(gain).connect(out);
      src.start(when, Math.random() * 1.5);
      reg(src, when + attack + decay + 0.04);
    };

    switch (voice) {
      case 'kick': {
        const body = ctx.createOscillator();
        body.type = 'sine';
        body.frequency.setValueAtTime(172, when);
        body.frequency.exponentialRampToValueAtTime(47, when + 0.09);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.exponentialRampToValueAtTime(0.98 * v, when + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.34 * v, when + 0.11);
        gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.42);
        body.connect(gain).connect(out);
        body.start(when);
        reg(body, when + 0.44);
        wash('highpass', 1800, 0.7, 0.22 * v, 0.001, 0.012);
        break;
      }
      case 'snare': {
        const bright = 0.75 + 0.25 * v;
        tone('triangle', 215, 186, 0.04, 0.4 * v, 0.001, 0.1);
        tone('sine', 335, 312, 0.04, 0.18 * v, 0.001, 0.075);
        wash('bandpass', (1500 + 900 * v) * bright, 0.8, 0.58 * v, 0.001, 0.16);
        wash('highpass', 5200, 0.8, 0.24 * v, 0.001, 0.055);
        break;
      }
      case 'crossStick': {
        tone('triangle', 830, 815, 0.01, 0.42 * v, 0.001, 0.028);
        tone('sine', 1730, 1720, 0.01, 0.24 * v, 0.001, 0.02);
        wash('bandpass', 2700, 1.8, 0.3 * v, 0.001, 0.022);
        break;
      }
      case 'hatClosed': {
        wash('highpass', 7600, 0.9, 0.36 * v, 0.001, 0.042);
        wash('bandpass', 10000, 1.2, 0.15 * v, 0.001, 0.028);
        break;
      }
      case 'hatOpen': {
        wash('highpass', 7200, 0.9, 0.33 * v, 0.002, 0.34);
        wash('bandpass', 9800, 1.1, 0.14 * v, 0.002, 0.25);
        break;
      }
      case 'hatPedal': {
        wash('highpass', 6400, 1.0, 0.27 * v, 0.001, 0.026);
        wash('bandpass', 8600, 1.2, 0.1 * v, 0.001, 0.02);
        break;
      }
      case 'crash': {
        wash('highpass', 3300, 0.6, 0.3 * v, 0.002, 0.6);
        wash('bandpass', 6500, 0.8, 0.16 * v, 0.002, 0.45);
        break;
      }
      case 'rideBell': {
        const partials: Array<[number, number, number]> = [
          [735, 0.24, 0.32],
          [1102, 0.18, 0.28],
          [1508, 0.12, 0.24],
          [2305, 0.07, 0.18],
        ];
        for (const [freq, peak, decay] of partials) tone('sine', freq, freq, 0.01, peak * v, 0.002, decay);
        wash('highpass', 6500, 0.8, 0.1 * v, 0.001, 0.04);
        break;
      }
      case 'highTom': {
        tone('sine', 265, 150, 0.07, 0.86 * v, 0.0015, 0.27);
        wash('bandpass', 1000, 0.8, 0.1 * v, 0.001, 0.025);
        break;
      }
      case 'lowTom': {
        tone('sine', 175, 96, 0.085, 0.92 * v, 0.0015, 0.36);
        wash('bandpass', 650, 0.8, 0.1 * v, 0.001, 0.03);
        break;
      }
      case 'shaker': {
        wash('bandpass', 6200, 1.3, 0.24 * v, 0.008, 0.06);
        wash('highpass', 8000, 0.8, 0.1 * v, 0.006, 0.04);
        break;
      }
      case 'cowbell': {
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 860;
        filter.Q.value = 2.2;
        const gain = ctx.createGain();
        applyEnvelope(gain.gain, when, 0.26 * v, 0.001, 0.13);
        filter.connect(gain).connect(out);
        for (const freq of [540, 800]) {
          const osc = ctx.createOscillator();
          osc.type = 'square';
          osc.frequency.value = freq;
          osc.connect(filter);
          osc.start(when);
          reg(osc, when + 0.19);
        }
        break;
      }
      case 'claves': {
        tone('sine', 2480, 2460, 0.008, 0.34 * v, 0.0008, 0.055);
        tone('sine', 1240, 1240, 0.008, 0.09 * v, 0.0008, 0.035);
        break;
      }
      default: {
        // Exhaustive switch: unreachable for valid VoiceId values.
        break;
      }
    }

    // Attach cleanup to the longest-running source of this hit.
    const finalSource = sources.reduce<AudioScheduledSourceNode | null>((best, source) => {
      if (!best) return source;
      return (stopTimes.get(source) ?? 0) >= (stopTimes.get(best) ?? 0) ? source : best;
    }, null);
    if (!finalSource) {
      try {
        out.disconnect();
        panner.disconnect();
      } catch {
        // already disconnected
      }
      return;
    }

    const handle: VoiceHandle = { gain: out, sources, startTime: when, voice };
    this.voices.add(handle);
    finalSource.onended = () => {
      this.voices.delete(handle);
      if (this.activeOpenHat === handle) this.activeOpenHat = null;
      try {
        out.disconnect();
        panner.disconnect();
      } catch {
        // already disconnected
      }
    };
    if (HAT_VOICES.has(voice)) {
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
      param.setTargetAtTime(0.0001, safeWhen, 0.008);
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

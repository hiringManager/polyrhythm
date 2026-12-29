import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_GROOVES,
  BUILTIN_METERS,
  DEFAULT_BPM,
  DEFAULT_SWING,
  LANE_INFO,
  MAX_BPM,
  MAX_METER_STEPS,
  MAX_PHRASE_BARS,
  MAX_SWING,
  MIN_BPM,
  MIN_SWING,
  RATIO_OPTIONS,
  VELOCITY,
  VOICE_INFO,
  choosePolySubdivision,
  clampBpm,
  clampSwing,
  cloneGroove,
  cloneMeter,
  createBasicGroove,
  cycleDurationSeconds,
  cycleQuarterBeats,
  getBuiltinGroove,
  getBuiltinGroovesForMeter,
  getBuiltinMeter,
  grooveLength,
  isGrooveEdited,
  isRatioAllowed,
  lcm,
  makePolyrhythmGroove,
  makePolyrhythmMeter,
  midiVelocity,
  parseMeterDraft,
  stepDurationSeconds,
  stepTicks,
  swingGapSeconds,
  validateGroove,
  validateMeter,
  wasMeterCustomised,
} from '../src/audio/presets';
import { DRUM_REVERB_SEND, VOICE_PAN, sampleLayerIndex, velocityGainTrim } from '../src/audio/engine';
import { SAMPLE_KIT_VERSION, SAMPLE_VARIANTS } from '../src/audio/sampleManifest';
import {
  buildMidiFile,
  createDefaultStudioState,
  parseProjectFile,
  parseStoredStudio,
  serializeProject,
} from '../src/io';
import { LANE_IDS, PROJECT_SCHEMA_VERSION, VOICES, type Groove, type LaneId, type VoiceId } from '../src/types';
import {
  SHEET_VOICE_NOTATION,
  flagsForNoteTicks,
  renderDrumSheetHtml,
  renderDrumSheetSvg,
  restForTicks,
  sheetBeamChunks,
} from '../src/sheet';

const hitsAt = (groove: Groove, step: number, lane: LaneId) => groove.hitsByStep[step].filter((hit) => hit.lane === lane);
const stepsWithLane = (groove: Groove, lane: LaneId): number[] =>
  groove.hitsByStep.flatMap((hits, step) => (hits.some((hit) => hit.lane === lane) ? [step] : []));
const stepsWithVoice = (groove: Groove, voice: VoiceId): number[] =>
  groove.hitsByStep.flatMap((hits, step) => (hits.some((hit) => hit.voice === voice) ? [step] : []));
/** Snare backbeats: snare-lane steps played at firm velocity (excludes ghost notes and soft pickups). */
const backbeats = (groove: Groove): number[] =>
  stepsWithLane(groove, 'snare').filter((step) => hitsAt(groove, step, 'snare')[0].velocity >= 0.85);
const signatureOf = (meter: (typeof BUILTIN_METERS)[number]) =>
  `${meter.stepsPerCycle / meter.subdivision}/${meter.beatUnit}`;

function parseTrack(bytes: Uint8Array): {
  division: number;
  format: number;
  tracks: number;
  tempo?: number;
  timeSignature?: number[];
  trackName?: string;
  noteOns: Array<{ tick: number; channel: number; note: number; velocity: number }>;
  noteOffs: Array<{ tick: number; note: number }>;
  endTick: number;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const ascii = (offset: number, length: number) => decoder.decode(bytes.subarray(offset, offset + length));
  expect(ascii(0, 4)).toBe('MThd');
  expect(view.getUint32(4)).toBe(6);
  const format = view.getUint16(8);
  const tracks = view.getUint16(10);
  const division = view.getUint16(12);
  expect(ascii(14, 4)).toBe('MTrk');
  const trackLength = view.getUint32(18);
  let pos = 22;
  const end = pos + trackLength;
  let tick = 0;
  let running = 0;
  const noteOns: Array<{ tick: number; channel: number; note: number; velocity: number }> = [];
  const noteOffs: Array<{ tick: number; note: number }> = [];
  let tempo: number | undefined;
  let timeSignature: number[] | undefined;
  let trackName: string | undefined;

  const readVarLen = (): number => {
    let value = 0;
    for (let i = 0; i < 4; i += 1) {
      const byte = bytes[pos];
      pos += 1;
      value = (value << 7) | (byte & 0x7f);
      if ((byte & 0x80) === 0) break;
    }
    return value;
  };

  while (pos < end) {
    tick += readVarLen();
    let status = bytes[pos];
    if (status & 0x80) {
      pos += 1;
      if (status < 0xf0) running = status;
    } else {
      status = running;
    }
    if (status === 0xff) {
      const type = bytes[pos];
      pos += 1;
      const length = readVarLen();
      const payload = bytes.subarray(pos, pos + length);
      pos += length;
      if (type === 0x51) tempo = (payload[0] << 16) | (payload[1] << 8) | payload[2];
      else if (type === 0x58) timeSignature = Array.from(payload);
      else if (type === 0x03) trackName = decoder.decode(payload);
      else if (type === 0x2f) break;
    } else {
      const type = status & 0xf0;
      const channel = status & 0x0f;
      const note = bytes[pos];
      const velocity = bytes[pos + 1];
      pos += 2;
      if (type === 0x90 && velocity > 0) noteOns.push({ tick, channel, note, velocity });
      else if (type === 0x80 || (type === 0x90 && velocity === 0)) noteOffs.push({ tick, note });
    }
  }
  return { division, format, tracks, tempo, timeSignature, trackName, noteOns, noteOffs, endTick: tick };
}

describe('meters and 24-PPQN timing', () => {
  it('keeps every built-in meter structurally valid with 6-tick 16th steps', () => {
    expect(BUILTIN_METERS).toHaveLength(25);
    for (const meter of BUILTIN_METERS) {
      expect(validateMeter(meter), meter.id).toEqual([]);
      expect(meter.stepsPerCycle, meter.id).toBe(meter.groups.reduce((a, b) => a + b, 0));
      expect(stepTicks(meter), meter.id).toBe(6);
      expect(meter.stepsPerCycle, meter.id).toBeLessThanOrEqual(MAX_METER_STEPS);
    }
  });

  it('matches the documented meter table', () => {
    const table = [
      // id, beatUnit, subdivision, stepsPerCycle, groups
      ['meter-44', 4, 4, 16, [4, 4, 4, 4]],
      ['meter-34', 4, 4, 12, [4, 4, 4]],
      ['meter-24', 4, 4, 8, [4, 4]],
      ['meter-54', 4, 4, 20, [12, 8]],
      ['meter-54-23', 4, 4, 20, [8, 12]],
      ['meter-64', 4, 4, 24, [12, 12]],
      ['meter-74', 4, 4, 28, [16, 12]],
      ['meter-94', 4, 4, 36, [12, 12, 12]],
      ['meter-58', 8, 2, 10, [4, 6]],
      ['meter-68', 8, 2, 12, [6, 6]],
      ['meter-78', 8, 2, 14, [4, 4, 6]],
      ['meter-78-322', 8, 2, 14, [6, 4, 4]],
      ['meter-98', 8, 2, 18, [6, 6, 6]],
      ['meter-118', 8, 2, 22, [6, 6, 6, 4]],
      ['meter-128', 8, 2, 24, [6, 6, 6, 6]],
      ['meter-138', 8, 2, 26, [6, 6, 6, 8]],
      ['meter-158', 8, 2, 30, [6, 6, 6, 6, 6]],
      ['meter-516', 16, 1, 5, [2, 3]],
      ['meter-716', 16, 1, 7, [2, 2, 3]],
      ['meter-916', 16, 1, 9, [3, 3, 3]],
      ['meter-1116', 16, 1, 11, [3, 3, 3, 2]],
      ['meter-1316', 16, 1, 13, [3, 3, 3, 4]],
      ['meter-1516', 16, 1, 15, [4, 4, 4, 3]],
      ['meter-1716', 16, 1, 17, [4, 4, 4, 5]],
      ['meter-poly-34', 4, 4, 12, [4, 4, 4]],
    ] as const;
    for (const [id, beatUnit, subdivision, steps, groups] of table) {
      const meter = getBuiltinMeter(id)!;
      expect(meter, id).toBeDefined();
      expect(meter.beatUnit, id).toBe(beatUnit);
      expect(meter.subdivision, id).toBe(subdivision);
      expect(meter.stepsPerCycle, id).toBe(steps);
      expect(meter.groups, id).toEqual([...groups]);
      expect(stepTicks(meter), id).toBe(6);
    }
  });

  it('covers every reasonable Western time signature and ships at least one groove per meter', () => {
    const straight = BUILTIN_METERS.filter((meter) => !meter.polyrhythm);
    const signatures = new Set(straight.map(signatureOf));
    for (const expected of [
      '4/4', '3/4', '2/4', '5/4', '6/4', '7/4', '9/4',
      '5/8', '6/8', '7/8', '9/8', '11/8', '12/8', '13/8', '15/8',
      '5/16', '7/16', '9/16', '11/16', '13/16', '15/16', '17/16',
    ]) {
      expect(signatures.has(expected), expected).toBe(true);
    }
    const groupings = (signature: string) =>
      straight.filter((meter) => signatureOf(meter) === signature).map((meter) => meter.metricLabel).sort();
    expect(groupings('5/4')).toEqual(['2+3', '3+2']);
    expect(groupings('7/8')).toEqual(['2+2+3', '3+2+2']);
    expect(new Set(BUILTIN_METERS.map((meter) => meter.id)).size).toBe(BUILTIN_METERS.length);
    expect(new Set(BUILTIN_METERS.map((meter) => meter.name)).size).toBe(BUILTIN_METERS.length);
    for (const meter of BUILTIN_METERS) {
      expect(getBuiltinGroovesForMeter(meter.id).length, meter.id).toBeGreaterThan(0);
    }
  });

  it('computes phrase timing from steps, BPM and the 24-PPQN grid', () => {
    const m44 = getBuiltinMeter('meter-44')!;
    expect(stepDurationSeconds(m44, 120)).toBeCloseTo(0.125, 10);
    expect(cycleQuarterBeats(m44, 16)).toBe(4);
    expect(cycleQuarterBeats(m44, 32)).toBe(8);
    expect(cycleDurationSeconds(m44, 120, 32)).toBeCloseTo(4, 10);
    expect(cycleDurationSeconds(m44, DEFAULT_BPM, 32)).toBeCloseTo((32 * 6 * 60) / (DEFAULT_BPM * 24), 10);
    const m78 = getBuiltinMeter('meter-78')!;
    expect(cycleQuarterBeats(m78, 28)).toBe(7);
    expect(cycleDurationSeconds(m78, 120, 28)).toBeCloseTo(3.5, 10);
    const m118 = getBuiltinMeter('meter-118')!;
    expect(cycleQuarterBeats(m118, 44)).toBe(11);
    expect(cycleDurationSeconds(m118, 120, 44)).toBeCloseTo(5.5, 10);
    const m1716 = getBuiltinMeter('meter-1716')!;
    expect(cycleQuarterBeats(m1716, 34)).toBe(8.5);
    const m128 = getBuiltinMeter('meter-128')!;
    expect(cycleQuarterBeats(m128, 48)).toBe(12);
  });
});

describe('tempo: one global setting that never moves on its own', () => {
  it('clamps and rounds tempo only inside the global 40–220 range', () => {
    expect(MIN_BPM).toBe(40);
    expect(MAX_BPM).toBe(220);
    expect(DEFAULT_BPM).toBe(100);
    expect(clampBpm(104.4)).toBe(104);
    expect(clampBpm(103.6)).toBe(104);
    expect(clampBpm(999)).toBe(220);
    expect(clampBpm(-5)).toBe(40);
    expect(clampBpm(Number.NaN)).toBe(DEFAULT_BPM);
  });

  it('has no per-groove tempo or tempo-changing fields and defaults to 100 BPM', () => {
    for (const groove of BUILTIN_GROOVES) {
      const record = groove as unknown as Record<string, unknown>;
      expect('bpm' in record, groove.id).toBe(false);
      expect('bpmRange' in record, groove.id).toBe(false);
      expect('swingTicks' in record, groove.id).toBe(false);
    }
    const state = createDefaultStudioState();
    expect(state.bpm).toBe(100);
    expect(state.version).toBe(2);
    expect('accentMode' in state).toBe(false);
    expect('density' in state).toBe(false);
  });

  it('keeps the same BPM through every built-in groove and meter transition in data', () => {
    // Pure data check: selecting arbitrary meter/groove pairs never carries a tempo, so the UI cannot change it.
    const state = createDefaultStudioState();
    const visited = new Set<string>();
    for (const meter of BUILTIN_METERS) {
      for (const groove of getBuiltinGroovesForMeter(meter.id)) {
        state.meter = cloneMeter(meter);
        state.groove = cloneGroove(groove);
        visited.add(groove.id);
        expect(state.bpm).toBe(100);
      }
    }
    expect(visited.size).toBe(BUILTIN_GROOVES.length);
  });
});

describe('polyrhythms', () => {
  it('builds the 3:4 meter with lcm-based pulses and deterministic coincidences', () => {
    const meter = getBuiltinMeter('meter-poly-34')!;
    expect(validateMeter(meter)).toEqual([]);
    expect(meter.polyrhythm).toEqual({ a: 3, b: 4, lcm: 12, aPulseSteps: [0, 4, 8], bPulseSteps: [0, 3, 6, 9], apexSteps: [0] });
    const generated = makePolyrhythmMeter(3, 4);
    expect(generated.stepsPerCycle).toBe(12);
    expect(generated.subdivision).toBe(4);
    expect(generated.builtin).toBe(false);
  });

  it('generates valid meters and grooves for every curated ratio', () => {
    for (const option of RATIO_OPTIONS) {
      expect(lcm(option.a, option.b)).toBe(option.lcm);
      const meter = makePolyrhythmMeter(option.a, option.b);
      expect(validateMeter(meter), `${option.a}:${option.b}`).toEqual([]);
      expect(meter.stepsPerCycle).toBe(option.lcm);
      const groove = makePolyrhythmGroove(meter);
      expect(validateGroove(groove, meter), `${option.a}:${option.b}`).toEqual([]);
      expect(groove.bars).toBe(1);
      expect(grooveLength(groove)).toBe(option.lcm);
      expect(stepsWithVoice(groove, 'kick')).toEqual(meter.polyrhythm!.aPulseSteps);
      expect(stepsWithVoice(groove, 'rideBell')).toEqual(meter.polyrhythm!.apexSteps);
      const expectedSnare = meter.polyrhythm!.bPulseSteps.filter((step) => !meter.polyrhythm!.aPulseSteps.includes(step));
      expect(stepsWithVoice(groove, 'snare')).toEqual(expectedSnare);
      expect(Number.isInteger(stepTicks(meter))).toBe(true);
    }
  });

  it('handles non-coprime ratios, rejects unsupported ones and validates metadata', () => {
    const meter = makePolyrhythmMeter(2, 4);
    expect(meter.polyrhythm).toEqual({ a: 2, b: 4, lcm: 4, aPulseSteps: [0, 2], bPulseSteps: [0, 1, 2, 3], apexSteps: [0, 2] });
    expect(validateMeter(meter)).toEqual([]);
    expect(isRatioAllowed(3, 4)).toBe(true);
    expect(isRatioAllowed(6, 8)).toBe(true);
    expect(isRatioAllowed(8, 7)).toBe(false); // lcm 56 > 30
    expect(isRatioAllowed(1, 4)).toBe(false);
    expect(() => makePolyrhythmMeter(8, 7)).toThrow();
    const broken = cloneMeter(getBuiltinMeter('meter-poly-34')!);
    broken.polyrhythm!.apexSteps = [0, 6];
    expect(validateMeter(broken).join(' ')).toContain('apexSteps');
    broken.stepsPerCycle = 11;
    expect(validateMeter(broken).length).toBeGreaterThan(0);
  });

  it('chooses whole-tick subdivisions for generated ratios', () => {
    for (const [a, b] of [[3, 4], [4, 5], [5, 4], [3, 5], [5, 6], [2, 3], [7, 4], [6, 8]]) {
      const total = lcm(a, b);
      const subdivision = choosePolySubdivision(total);
      expect(total % subdivision).toBe(0);
      expect(((24 * 4) / (4 * subdivision)) % 1).toBe(0);
    }
  });
});

describe('groove library: multi-bar fusion & prog phrases', () => {
  it('validates every built-in groove against its meter and ships 27 grooves', () => {
    expect(BUILTIN_GROOVES).toHaveLength(27);
    expect(new Set(BUILTIN_GROOVES.map((groove) => groove.id)).size).toBe(BUILTIN_GROOVES.length);
    for (const groove of BUILTIN_GROOVES) {
      const meter = getBuiltinMeter(groove.meterId)!;
      expect(meter, groove.id).toBeDefined();
      expect(validateGroove(groove, meter), groove.id).toEqual([]);
      expect(groove.builtin, groove.id).toBe(true);
      expect(groove.bars, groove.id).toBeGreaterThanOrEqual(1);
      expect(groove.bars, groove.id).toBeLessThanOrEqual(MAX_PHRASE_BARS);
      expect(grooveLength(groove), groove.id).toBe(meter.stepsPerCycle * groove.bars);
      expect(groove.description.length, groove.id).toBeGreaterThan(40);
      expect(groove.counting.length, groove.id).toBeGreaterThan(30);
      // Every phrase has kick and snare anchors and uses more than one lane.
      expect(groove.lanes, groove.id).toContain('kick');
      expect(groove.lanes, groove.id).toContain('snare');
      expect(groove.lanes.length, groove.id).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps drums natural: one hit per lane per step, voices in their lanes, no crash in built-ins', () => {
    for (const groove of BUILTIN_GROOVES) {
      const seenVoices = new Set<string>();
      for (const step of groove.hitsByStep) {
        const lanes = step.map((hit) => hit.lane);
        expect(new Set(lanes).size).toBe(lanes.length);
        for (const hit of step) {
          expect(LANE_IDS).toContain(hit.lane);
          expect(VOICES).toContain(hit.voice);
          expect(VOICE_INFO[hit.voice].lane, `${groove.id}: ${hit.voice}`).toBe(hit.lane);
          expect(hit.velocity).toBeGreaterThanOrEqual(0.05);
          expect(hit.velocity).toBeLessThanOrEqual(1);
          seenVoices.add(hit.voice);
          expect(hit.voice, `${groove.id} should not rely on a ringing crash`).not.toBe('crash');
        }
      }
      for (const lane of groove.lanes) expect(LANE_IDS).toContain(lane);
      // Natural dynamics: each phrase has at least one soft ghost-level hit and one firm accent-level hit.
      const velocities = groove.hitsByStep.flat().map((hit) => hit.velocity);
      expect(Math.min(...velocities), `${groove.id} ghost note`).toBeLessThanOrEqual(0.4);
      expect(Math.max(...velocities), `${groove.id} accent`).toBeGreaterThanOrEqual(0.95);
      expect(seenVoices.size, groove.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps accents standard: ride bell replaces the hat, and no tom fill collides with a hi-hat', () => {
    for (const groove of BUILTIN_GROOVES) {
      for (const [stepIndex, hits] of groove.hitsByStep.entries()) {
        const lanes = new Set(hits.map((hit) => hit.lane));
        expect(lanes.has('cymbal') && lanes.has('hat'), `${groove.id} step ${stepIndex + 1}: cymbal doubles hi-hat`).toBe(false);
        expect(lanes.has('toms') && lanes.has('hat'), `${groove.id} step ${stepIndex + 1}: tom collides with hi-hat`).toBe(false);
        for (const hit of hits) {
          if (hit.lane === 'cymbal') expect(hit.voice, `${groove.id} step ${stepIndex + 1}`).toBe('rideBell');
        }
      }
    }
    // Generated polyrhythm etudes also skip the closed hat where the apex ride bell lands.
    const polyMeter = makePolyrhythmMeter(4, 6);
    const polyGroove = makePolyrhythmGroove(polyMeter);
    expect(stepsWithVoice(polyGroove, 'rideBell')).toEqual(polyMeter.polyrhythm!.apexSteps);
    for (const [stepIndex, hits] of polyGroove.hitsByStep.entries()) {
      const lanes = new Set(hits.map((hit) => hit.lane));
      expect(lanes.has('cymbal') && lanes.has('hat'), `poly step ${stepIndex + 1}`).toBe(false);
    }
  });

  it('uses a consistent Western accent hierarchy across all built-in grooves', () => {
    for (const groove of BUILTIN_GROOVES) {
      const meter = getBuiltinMeter(groove.meterId)!;
      const barLen = meter.stepsPerCycle;
      for (let bar = 0; bar < groove.bars; bar += 1) {
        const downbeatKick = groove.hitsByStep[bar * barLen].find((hit) => hit.lane === 'kick');
        expect(downbeatKick?.velocity, `${groove.id} bar ${bar + 1} downbeat kick`).toBe(1);
      }
      let maxClosedHat = 0;
      let minBell = 1;
      for (const [stepIndex, hits] of groove.hitsByStep.entries()) {
        const local = stepIndex % barLen;
        for (const hit of hits) {
          if (hit.lane === 'kick' && local !== 0) {
            expect(hit.velocity, `${groove.id} off-downbeat kick`).toBeLessThanOrEqual(0.9);
          }
          if (hit.lane === 'snare') {
            if (hit.velocity < 0.5) expect(hit.velocity, `${groove.id} ghost snare`).toBeLessThanOrEqual(0.36);
            else if (hit.velocity < 0.85) expect(hit.velocity, `${groove.id} soft fill snare`).toBeGreaterThanOrEqual(0.55);
            else expect(hit.velocity, `${groove.id} backbeat/fill snare`).toBeGreaterThanOrEqual(0.86);
          }
          if (hit.voice === 'hatClosed') {
            if (hit.velocity < 0.5) expect(hit.velocity, `${groove.id} ghost hat`).toBeLessThanOrEqual(0.36);
            else {
              expect(hit.velocity, `${groove.id} closed hat`).toBeGreaterThanOrEqual(0.5);
              maxClosedHat = Math.max(maxClosedHat, hit.velocity);
            }
          }
          if (hit.voice === 'hatOpen') expect(hit.velocity, `${groove.id} open hat lift`).toBeGreaterThanOrEqual(0.7);
          if (hit.voice === 'rideBell') minBell = Math.min(minBell, hit.velocity);
          if (VOICE_INFO[hit.voice].lane === 'toms') {
            expect(hit.velocity, `${groove.id} tom`).toBeGreaterThanOrEqual(0.8);
            expect(hit.velocity, `${groove.id} tom`).toBeLessThanOrEqual(0.95);
          }
        }
      }
      // Ride-bell accents sit above the hi-hat timekeeping level; open hats lift above closed hats.
      if (minBell <= 1) {
        expect(minBell, `${groove.id} ride-bell accent`).toBeGreaterThanOrEqual(0.7);
        if (maxClosedHat > 0) expect(minBell, `${groove.id} bell vs closed hat`).toBeGreaterThan(maxClosedHat);
      }
      expect(maxClosedHat, `${groove.id} closed hats`).toBeLessThanOrEqual(0.68);
    }
  });

  it('gives single-pulse custom meters a standard backbeat in the starter groove', () => {
    const result = parseMeterDraft({ name: 'Custom 4/4', beatUnit: 4, subdivision: 4, groupsText: '4+4+4+4' });
    expect(result.errors).toEqual([]);
    const starter = createBasicGroove(result.meter!);
    expect(validateGroove(starter, result.meter!)).toEqual([]);
    expect(stepsWithLane(starter, 'kick')).toEqual([0, 4, 8, 12]);
    expect(stepsWithLane(starter, 'snare')).toEqual([4, 12]);
    expect(stepsWithLane(starter, 'hat')).toHaveLength(16);
  });

  it('makes every multi-bar phrase a real variation, not a copied bar', () => {
    for (const groove of BUILTIN_GROOVES.filter((item) => item.bars > 1)) {
      const barLen = getBuiltinMeter(groove.meterId)!.stepsPerCycle;
      const bars = Array.from({ length: groove.bars }, (_, bar) =>
        JSON.stringify(groove.hitsByStep.slice(bar * barLen, (bar + 1) * barLen)),
      );
      expect(new Set(bars).size, `${groove.id} repeats identical bars`).toBeGreaterThan(1);
      // The final bar carries a fill: it always has at least one tom or extra snare hit near its end.
      const finalBar = groove.hitsByStep.slice((groove.bars - 1) * barLen);
      expect(finalBar.flat().some((hit) => VOICE_INFO[hit.voice].lane === 'toms'), `${groove.id} final-bar fill`).toBe(true);
    }
    // 4/4 and 7/8 families are two-bar phrases; 9/4 and 15/8 are long single bars.
    expect(getBuiltinGroove('fusion-44-pocket')!.bars).toBe(2);
    expect(getBuiltinGroove('prog-44-drive')!.bars).toBe(2);
    expect(getBuiltinGroove('prog-44-half-time')!.bars).toBe(2);
    expect(getBuiltinGroove('prog-78-drive')!.bars).toBe(2);
    expect(getBuiltinGroove('prog-94-cinematic')!.bars).toBe(1);
    expect(getBuiltinGroove('prog-158-cascade')!.bars).toBe(1);
  });

  it('pins the flagship 4/4 phrases: fusion pocket, prog 3+3+2 drive and half-time', () => {
    const fusion = getBuiltinGroove('fusion-44-pocket')!;
    expect(stepsWithLane(fusion, 'kick')).toEqual([0, 6, 10, 16, 22, 26]);
    expect(backbeats(fusion)).toEqual([4, 12, 20, 28]);
    expect(hitsAt(fusion, 4, 'snare')[0].velocity).toBe(0.9);
    expect(hitsAt(fusion, 12, 'snare')[0].velocity).toBe(0.95);
    expect(hitsAt(fusion, 7, 'snare')[0].velocity).toBe(VELOCITY.ghost);
    expect(stepsWithVoice(fusion, 'highTom')).toEqual([30]);
    expect(stepsWithVoice(fusion, 'lowTom')).toEqual([31]);
    expect(stepsWithLane(fusion, 'cymbal')).toEqual([8, 24]);
    expect(fusion.hitsByStep[29].some((hit) => hit.lane === 'snare' && hit.velocity === VELOCITY.soft)).toBe(true);
    // No crash or lingering accent and no hat at the fill steps.
    expect(hitsAt(fusion, 30, 'hat')).toEqual([]);

    const drive = getBuiltinGroove('prog-44-drive')!;
    // 3+3+2 across 8ths in each bar: kicks on 0, 6, 12 and 16, 22, 28.
    expect(stepsWithLane(drive, 'kick')).toEqual([0, 6, 12, 16, 22, 28]);
    expect(stepsWithVoice(drive, 'highTom')).toEqual([30]);
    expect(stepsWithVoice(drive, 'lowTom')).toEqual([31]);
    expect(drive.hitsByStep[12].map((hit) => hit.lane)).toEqual(expect.arrayContaining(['kick', 'snare']));

    const half = getBuiltinGroove('prog-44-half-time')!;
    expect(backbeats(half)).toEqual([8, 24]);
    expect(stepsWithVoice(half, 'highTom')).toEqual([30]);
    expect(stepsWithVoice(half, 'lowTom')).toEqual([31]);
  });

  it('pins odd-meter anchors to their authored groupings', () => {
    const groupStarts = (meterId: string) => {
      const meter = getBuiltinMeter(meterId)!;
      const starts: number[] = [];
      let cursor = 0;
      for (const group of meter.groups) {
        starts.push(cursor);
        cursor += group;
      }
      return starts;
    };
    // 5/4 3+2 and 2+3
    expect(groupStarts('meter-54')).toEqual([0, 12]);
    expect(groupStarts('meter-54-23')).toEqual([0, 8]);
    const five = getBuiltinGroove('prog-54-drive-32')!;
    expect(stepsWithLane(five, 'kick').slice(0, 3)).toEqual([0, 8, 12]);
    expect(backbeats(five).slice(0, 2)).toEqual([4, 16]);
    expect(hitsAt(five, 14, 'hat')[0].voice).toBe('hatOpen');
    expect(hitsAt(five, 16, 'hat')[0].voice).toBe('hatClosed');
    const fiveTurn = getBuiltinGroove('fusion-54-turn-23')!;
    expect(stepsWithLane(fiveTurn, 'kick').slice(0, 3)).toEqual([0, 8, 14]);
    // 7/8 2+2+3 and 3+2+2
    expect(groupStarts('meter-78')).toEqual([0, 4, 8]);
    expect(groupStarts('meter-78-322')).toEqual([0, 6, 10]);
    const seven = getBuiltinGroove('prog-78-drive')!;
    expect(stepsWithLane(seven, 'kick').slice(0, 3)).toEqual([0, 6, 8]);
    expect(stepsWithLane(seven, 'snare')).toContain(4);
    expect(stepsWithLane(seven, 'snare')).toContain(12);
    expect(hitsAt(seven, 10, 'hat')[0].voice).toBe('hatOpen');
    expect(hitsAt(seven, 12, 'hat')[0].voice).toBe('hatClosed');
    const limp = getBuiltinGroove('prog-78-limp-322')!;
    expect(stepsWithLane(limp, 'kick').slice(0, 3)).toEqual([0, 6, 10]);
    // 9/8, 11/8, 12/8, 13/8, 15/8 two-bar lengths and group anchors
    const nine = getBuiltinGroove('prog-98-drive')!;
    expect(nine.bars).toBe(2);
    expect(stepsWithLane(nine, 'kick').slice(0, 4)).toEqual([0, 6, 12, 14]);
    expect(backbeats(nine).slice(0, 3)).toEqual([4, 10, 16]);
    const eleven = getBuiltinGroove('prog-118-drive')!;
    expect(eleven.bars).toBe(2);
    expect(stepsWithLane(eleven, 'kick').slice(0, 4)).toEqual([0, 6, 12, 18]);
    expect(backbeats(eleven).slice(0, 4)).toEqual([4, 10, 16, 20]);
    const twelve = getBuiltinGroove('prog-128-slow-burn')!;
    expect(twelve.bars).toBe(2);
    expect(stepsWithLane(twelve, 'kick').slice(0, 4)).toEqual([0, 10, 12, 22]);
    expect(backbeats(twelve).slice(0, 2)).toEqual([6, 18]);
    const thirteen = getBuiltinGroove('prog-138-drive')!;
    expect(thirteen.bars).toBe(2);
    expect(stepsWithLane(thirteen, 'kick').slice(0, 5)).toEqual([0, 6, 12, 18, 24]);
    expect(backbeats(thirteen).slice(0, 4)).toEqual([4, 10, 16, 22]);
    const fifteen = getBuiltinGroove('prog-158-cascade')!;
    expect(fifteen.bars).toBe(1);
    expect(stepsWithLane(fifteen, 'kick')).toEqual([0, 12, 18, 24]);
    // Snare backbeats on beats 2 and 4 (pulses 4 and 10), not anticipated on the last eighth of beat 4.
    expect(backbeats(fifteen).slice(0, 2)).toEqual([6, 18]);
    expect(stepsWithVoice(fifteen, 'highTom')).toEqual([26, 27]);
    expect(stepsWithVoice(fifteen, 'lowTom')).toEqual([28, 29]);
    // 9/4 cinematic: kick on 1, 3, 4, 6, 7, 9 (arc beats 1 and 3), bells on 4 and 7.
    const nineFour = getBuiltinGroove('prog-94-cinematic')!;
    expect(stepsWithLane(nineFour, 'kick')).toEqual([0, 8, 12, 20, 24, 32]);
    expect(backbeats(nineFour)).toEqual([4, 16, 28]);
    expect(stepsWithLane(nineFour, 'cymbal')).toEqual([12, 24]);
  });

  it('pins 16th-note riff meters with two-bar lengths and tom turnarounds', () => {
    const cases: Array<[string, string, number, number[]]> = [
      ['meter-516', 'prog-516-burst', 5, [9]],
      ['meter-716', 'prog-716-riff', 7, [12]],
      ['meter-916', 'prog-916-odd', 9, [16, 17]],
      ['meter-1116', 'prog-1116-riff', 11, [19, 20, 21]],
      ['meter-1316', 'prog-1316-riff', 13, [23, 24, 25]],
      ['meter-1516', 'prog-1516-drive', 15, [27, 28, 29]],
      ['meter-1716', 'prog-1716-riff', 17, [31, 32, 33]],
    ];
    for (const [meterId, grooveId, barLen, tomSteps] of cases) {
      const meter = getBuiltinMeter(meterId)!;
      const groove = getBuiltinGroove(grooveId)!;
      expect(meter.beatUnit, meterId).toBe(16);
      expect(meter.stepsPerCycle, meterId).toBe(barLen);
      expect(groove.bars, grooveId).toBe(2);
      expect(grooveLength(groove), grooveId).toBe(barLen * 2);
      expect(stepsWithLane(groove, 'toms'), grooveId).toEqual(tomSteps);
      expect(validateGroove(groove, meter)).toEqual([]);
    }
    const seventeen = getBuiltinGroove('prog-1716-riff')!;
    expect(stepsWithLane(seventeen, 'kick').slice(0, 5)).toEqual([0, 4, 8, 12, 16]);
  });

  it('pins the built-in 3:4 groove as a two-bar phrase with apex ride bell and tom turnaround', () => {
    const meter = getBuiltinMeter('meter-poly-34')!;
    const groove = getBuiltinGroove('poly-34-pocket')!;
    expect(meter.polyrhythm?.aPulseSteps).toEqual([0, 4, 8]);
    expect(meter.polyrhythm?.bPulseSteps).toEqual([0, 3, 6, 9]);
    expect(groove.bars).toBe(2);
    expect(stepsWithLane(groove, 'kick')).toEqual([0, 4, 8, 12, 16, 20]);
    expect(stepsWithLane(groove, 'snare')).toEqual([3, 6, 9, 15, 18, 21]);
    expect(stepsWithLane(groove, 'cymbal')).toEqual([0, 12]);
    expect(hitsAt(groove, 0, 'cymbal')[0].voice).toBe('rideBell');
    expect(stepsWithVoice(groove, 'highTom')).toEqual([22]);
    expect(stepsWithVoice(groove, 'lowTom')).toEqual([23]);
    expect(validateGroove(groove, meter)).toEqual([]);
  });

  it('treats all built-in grooves as immutable authoring copies', () => {
    for (const groove of BUILTIN_GROOVES) {
      const copy = cloneGroove(groove);
      copy.hitsByStep[0] = [];
      expect(groove.hitsByStep[0]).not.toEqual([]);
      expect(validateGroove(groove, getBuiltinMeter(groove.meterId)!)).toEqual([]);
    }
  });
});

describe('meter & group editor', () => {
  it('builds a valid custom meter and one-bar starter groove', () => {
    const result = parseMeterDraft({ name: '9/8 custom', beatUnit: 8, subdivision: 2, groupsText: '6+6+6' });
    expect(result.errors).toEqual([]);
    const meter = result.meter!;
    expect(meter.stepsPerCycle).toBe(18);
    expect(meter.groups).toEqual([6, 6, 6]);
    expect(meter.metricLabel).toBe('3+3+3');
    expect(meter.groupLabels).toEqual(['3', '3', '3']);
    expect(meter.beatUnit).toBe(8);
    expect(meter.subdivision).toBe(2);
    expect(stepTicks(meter)).toBe(6);
    expect(validateMeter(meter)).toEqual([]);
    const groove = createBasicGroove(meter);
    expect(groove.bars).toBe(1);
    expect(grooveLength(groove)).toBe(18);
    expect(validateGroove(groove, meter)).toEqual([]);
    expect(stepsWithLane(groove, 'kick')).toEqual([0, 6, 12]);
    expect(stepsWithLane(groove, 'snare').filter((step) => hitsAt(groove, step, 'snare')[0].velocity >= 0.85)).toEqual([2, 8, 14]);
    expect(stepsWithLane(groove, 'hat')).toContain(0);
  });

  it('rejects malformed group sums, partial pulses, non-whole ticks and overlong bars', () => {
    expect(parseMeterDraft({ name: '', beatUnit: 4, subdivision: 4, groupsText: '12+8' }).errors.length).toBeGreaterThan(0);
    const partial = parseMeterDraft({ name: 'Bad', beatUnit: 4, subdivision: 4, groupsText: '12+6' });
    expect(partial.meter).toBeUndefined();
    expect(partial.errors.join(' ')).toContain('multiple of 4');
    const nonInteger = parseMeterDraft({ name: 'Bad ticks', beatUnit: 4, subdivision: 5, groupsText: '5+5' });
    expect(nonInteger.meter).toBeUndefined();
    expect(nonInteger.errors.join(' ')).toContain('24-PPQN');
    const tooLong = parseMeterDraft({ name: 'Too long', beatUnit: 4, subdivision: 4, groupsText: '28+28' });
    expect(tooLong.meter).toBeUndefined();
    expect(tooLong.errors.join(' ')).toContain('48');
    expect(parseMeterDraft({ name: 'Zero', beatUnit: 4, subdivision: 4, groupsText: '0+4' }).meter).toBeUndefined();
  });

  it('accepts documented groupings and validates groove invariants', () => {
    const five = parseMeterDraft({ name: '5/4', beatUnit: 4, subdivision: 4, groupsText: '12+8' });
    expect(five.errors).toEqual([]);
    expect(five.meter!.groups).toEqual([12, 8]);
    expect(five.meter!.metricLabel).toBe('3+2');
    const four = parseMeterDraft({ name: '4/4', beatUnit: 4, subdivision: 4, groupsText: '4+4+4+4' });
    expect(four.errors).toEqual([]);
    expect(four.meter!.stepsPerCycle).toBe(16);

    const meter = getBuiltinMeter('meter-44')!;
    const base = cloneGroove(getBuiltinGroove('fusion-44-pocket')!);
    const wrongLength = cloneGroove(base);
    wrongLength.hitsByStep.pop();
    expect(validateGroove(wrongLength, meter).join(' ')).toContain('steps');
    const badVoice = cloneGroove(base);
    badVoice.hitsByStep[0][0] = { lane: 'kick', voice: 'crash' as VoiceId, velocity: 0.8 };
    expect(validateGroove(badVoice, meter).join(' ')).toContain('belongs to lane');
    const badVelocity = cloneGroove(base);
    badVelocity.hitsByStep[0][0].velocity = 1.5;
    expect(validateGroove(badVelocity, meter).join(' ')).toContain('velocity');
    const duplicateLane = cloneGroove(base);
    duplicateLane.hitsByStep[0].push({ lane: 'kick', voice: 'kick', velocity: 0.5 });
    expect(validateGroove(duplicateLane, meter).join(' ')).toContain('more than one');
    const missingLane = cloneGroove(base);
    missingLane.lanes = ['kick', 'snare'];
    expect(validateGroove(missingLane, meter).join(' ')).toContain('missing from groove.lanes');
    const badBars = cloneGroove(base);
    badBars.bars = 3;
    expect(validateGroove(badBars, meter).length).toBeGreaterThan(0);
    const extraLaneHit = cloneGroove(getBuiltinGroove('prog-44-drive')!);
    extraLaneHit.hitsByStep[1].push({ lane: 'perc', voice: 'tambourine', velocity: 0.3 });
    expect(validateGroove(extraLaneHit, meter).join(' ')).toContain('missing from groove.lanes');
  });
});

describe('sampled drum kit: AVL Drumkits Red Zeppelin', () => {
  const publicDir = path.resolve(process.cwd(), 'public');

  it('defines metadata, stereo placement and five recorded velocity layers for every voice', () => {
    expect([...VOICES]).toHaveLength(14);
    expect(Object.keys(VOICE_INFO).sort()).toEqual([...VOICES].sort());
    expect(Object.keys(SAMPLE_VARIANTS).sort()).toEqual([...VOICES].sort());
    for (const voice of VOICES) {
      expect(VOICE_INFO[voice].label.length, voice).toBeGreaterThan(1);
      expect(VOICE_INFO[voice].glyph.length, voice).toBeGreaterThanOrEqual(1);
      expect(LANE_IDS, voice).toContain(VOICE_INFO[voice].lane);
      expect(Number.isFinite(VOICE_PAN[voice]), voice).toBe(true);
      expect(Math.abs(VOICE_PAN[voice]), voice).toBeLessThanOrEqual(0.4);
      const variant = SAMPLE_VARIANTS[voice];
      expect(variant, voice).toBeDefined();
      expect(variant.id, voice).toBe(voice);
      expect(variant.lane, voice).toBe(VOICE_INFO[voice].lane);
      expect(variant.family, voice).toBe('AVL Drumkits - Red Zeppelin');
      expect(variant.gain, voice).toBeGreaterThan(0);
      expect(variant.gain, voice).toBeLessThanOrEqual(1);
      expect(variant.layers, voice).toHaveLength(5);
      expect(variant.chokeGroup === 'hat', voice).toBe(['hatClosed', 'hatOpen', 'hatPedal'].includes(voice));
      const files: string[] = [];
      variant.layers.forEach((layer, layerIndex) => {
        expect(layer, `${voice} L${layerIndex + 1}`).toHaveLength(1);
        const entry = layer[0];
        expect(entry.file, voice).toBe(`samples/kit/${voice}_v${layerIndex + 1}.wav`);
        expect(entry.seconds, entry.file).toBeGreaterThan(0.1);
        expect(entry.seconds, entry.file).toBeLessThanOrEqual(3.0);
        files.push(entry.file);
      });
      expect(new Set(files).size, voice).toBe(5);
    }
    for (const lane of LANE_IDS) {
      expect(LANE_INFO[lane].label.length, lane).toBeGreaterThan(1);
      expect(VOICES, lane).toContain(LANE_INFO[lane].defaultVoice);
      expect(VOICE_INFO[LANE_INFO[lane].defaultVoice].lane, lane).toBe(lane);
    }
    // Accent processing is gone; the only dynamics helpers are layer selection and a small gain trim.
    expect(DRUM_REVERB_SEND).toBeGreaterThan(0);
    expect(DRUM_REVERB_SEND).toBeLessThanOrEqual(0.1);
    expect(VOICE_PAN.kick).toBe(0);
    expect(Math.abs(VOICE_PAN.snare)).toBeLessThan(0.1);
    expect(VOICE_PAN.hatClosed).toBeLessThan(0);
    expect(VOICE_PAN.ride).toBeGreaterThan(0);
    expect(VOICE_PAN.highTom).toBeLessThan(0);
    expect(VOICE_PAN.lowTom).toBeGreaterThan(0);
  });

  it('maps hit velocity onto the five recorded layers and a gentle gain trim', () => {
    expect(sampleLayerIndex(0.35, 5)).toBe(1); // ghost notes use the second-softest layer
    expect(sampleLayerIndex(0.55, 5)).toBe(2);
    expect(sampleLayerIndex(0.8, 5)).toBe(3);
    expect(sampleLayerIndex(0.92, 5)).toBe(4);
    expect(sampleLayerIndex(1, 5)).toBe(4);
    expect(sampleLayerIndex(0.15, 5)).toBe(0);
    expect(sampleLayerIndex(0.9, 1)).toBe(0);
    expect(sampleLayerIndex(0.9, 3)).toBeGreaterThanOrEqual(0);
    expect(sampleLayerIndex(0.9, 3)).toBeLessThanOrEqual(2);
    expect(velocityGainTrim(1)).toBeCloseTo(1, 10);
    expect(velocityGainTrim(0.8)).toBeCloseTo(0.94, 10);
    expect(velocityGainTrim(0.35)).toBeCloseTo(0.805, 10);
    expect(velocityGainTrim(0)).toBeGreaterThanOrEqual(0.7);
  });

  it('has all 70 kit WAVs bundled locally with valid headers and a compact footprint', () => {
    const files: string[] = [];
    for (const variant of Object.values(SAMPLE_VARIANTS)) {
      for (const layer of variant.layers) for (const entry of layer) files.push(entry.file);
    }
    expect(new Set(files).size).toBe(70);
    let totalBytes = 0;
    for (const relative of files) {
      const filePath = path.join(publicDir, relative);
      expect(fs.existsSync(filePath), relative).toBe(true);
      const stat = fs.statSync(filePath);
      expect(stat.size, relative).toBeGreaterThan(10_000);
      const header = fs.readFileSync(filePath).subarray(0, 12);
      expect(header.toString('ascii', 0, 4), relative).toBe('RIFF');
      expect(header.toString('ascii', 8, 12), relative).toBe('WAVE');
      totalBytes += stat.size;
    }
    expect(totalBytes).toBeGreaterThan(5_000_000);
    expect(totalBytes).toBeLessThan(7_000_000);
    const onDisk = fs.readdirSync(path.join(publicDir, 'samples', 'kit')).filter((name) => name.endsWith('.wav'));
    expect(onDisk).toHaveLength(70);
    // Retired folders from earlier builds stay gone.
    expect(fs.existsSync(path.join(publicDir, 'samples', 'kits'))).toBe(false);
    expect(fs.existsSync(path.join(publicDir, 'samples', 'tabla'))).toBe(false);
    // Default ride and ride bell are the shorter, smoother Sabian AAX 20-inch pair (1.8 s / 1.4 s caps)
    // with modest voice trims so they do not dominate the kit; crash stays the Zildjian A 20-inch (3.0 s).
    const secondsOf = (voice: VoiceId) => SAMPLE_VARIANTS[voice].layers.flat().map((entry) => entry.seconds);
    const rideSeconds = secondsOf('ride');
    expect(rideSeconds).toHaveLength(5);
    expect(Math.max(...rideSeconds)).toBeLessThanOrEqual(1.8);
    expect(Math.min(...rideSeconds)).toBeGreaterThanOrEqual(1.4);
    const bellSeconds = secondsOf('rideBell');
    expect(bellSeconds).toHaveLength(5);
    expect(Math.max(...bellSeconds)).toBeLessThanOrEqual(1.4);
    expect(Math.min(...bellSeconds)).toBeGreaterThanOrEqual(0.9);
    expect(Math.max(...secondsOf('crash'))).toBeLessThanOrEqual(3.0);
    expect(SAMPLE_VARIANTS.ride.gain).toBeCloseTo(0.88, 10);
    expect(SAMPLE_VARIANTS.rideBell.gain).toBeCloseTo(0.84, 10);
    expect(SAMPLE_VARIANTS.kick.gain).toBe(1);
    const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'samples', 'manifest.json'), 'utf8')) as {
      version: string;
      name: string;
      author: string;
      license: string;
      source: string;
      variants: unknown[];
    };
    expect(manifest.version).toBe(SAMPLE_KIT_VERSION);
    expect(manifest.name).toBe('AVL Drumkits - Red Zeppelin');
    expect(manifest.author).toBe('Glen MacArthur');
    expect(manifest.license).toBe('CC-BY-SA-3.0');
    expect(manifest.source).toContain('studiorack/avl-drumkits');
    expect(manifest.variants).toHaveLength(14);
    expect(fs.existsSync(path.join(publicDir, 'icon.svg'))).toBe(true);
    const webManifest = fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8');
    expect(webManifest).toContain('"start_url": "./"');
    expect(webManifest).not.toMatch(/"\/[A-Za-z]/);
  });
});

describe('JSON persistence and project import/export', () => {
  it('round-trips the studio state at schema v4 without removed accent fields', () => {
    const studio = createDefaultStudioState();
    studio.meter = cloneMeter(getBuiltinMeter('meter-78')!);
    studio.groove = cloneGroove(getBuiltinGroove('prog-78-drive')!);
    studio.bpm = 137;
    studio.masterVolume = 0.66;
    studio.drone.enabled = true;
    const json = serializeProject(studio);
    const exported = JSON.parse(json) as Record<string, unknown>;
    expect(exported.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(exported.schemaVersion).toBe(4);
    expect('practiceLog' in exported).toBe(false);
    expect(exported.sampleKitVersion).toBe(SAMPLE_KIT_VERSION);
    expect('accentMode' in (exported.studio as Record<string, unknown>)).toBe(false);
    expect('density' in (exported.studio as Record<string, unknown>)).toBe(false);
    const parsed = parseProjectFile(json);
    expect(parsed.studio.meter).toEqual(studio.meter);
    expect(parsed.studio.groove).toEqual(studio.groove);
    expect(parsed.studio.bpm).toBe(137);
    expect(parsed.studio.masterVolume).toBe(0.66);
    expect(parsed.studio.drone).toEqual(studio.drone);
    expect(parsed.studio.version).toBe(2);
  });

  it('keeps pristine built-in meters and grooves recognisable after a JSON round trip', () => {
    const studio = createDefaultStudioState();
    const parsed = parseProjectFile(serializeProject(studio));
    expect(wasMeterCustomised(parsed.studio.meter)).toBe(false);
    expect(isGrooveEdited(parsed.studio.groove)).toBe(false);
    parsed.studio.groove.hitsByStep[0].pop();
    expect(isGrooveEdited(parsed.studio.groove)).toBe(true);
    parsed.studio.meter.name = 'Edited meter name';
    expect(wasMeterCustomised(parsed.studio.meter)).toBe(true);
  });

  it('round-trips custom meters, edited grooves and generated polyrhythms', () => {
    const meter = makePolyrhythmMeter(4, 5);
    const groove = makePolyrhythmGroove(meter);
    groove.hitsByStep[0].push({ lane: 'perc', voice: 'tambourine', velocity: 0.3 });
    groove.lanes = [...groove.lanes, 'perc' as LaneId].sort((a, b) => LANE_IDS.indexOf(a) - LANE_IDS.indexOf(b));
    const studio = { ...createDefaultStudioState(), meter, groove, bpm: 133 };
    const parsed = parseProjectFile(serializeProject(studio));
    expect(parsed.studio.meter).toEqual(meter);
    expect(parsed.studio.groove).toEqual(groove);
    expect(parsed.studio.bpm).toBe(133);
  });

  it('rejects malformed, hostile or retired files with useful errors', () => {
    expect(() => parseProjectFile('not json')).toThrow(/valid JSON/i);
    expect(() => parseProjectFile(JSON.stringify({ kind: 'something-else', schemaVersion: 4 }))).toThrow(/not a Polyrhythm/i);
    expect(() => parseProjectFile(JSON.stringify({ kind: 'polyrhythm-jam-project', schemaVersion: 99 }))).toThrow(/schema/i);
    for (const retired of [1, 2, 3]) {
      const old = { kind: 'polyrhythm-jam-project', schemaVersion: retired, studio: createDefaultStudioState() };
      expect(() => parseProjectFile(JSON.stringify(old)), `schema v${retired}`).toThrow(/schema/i);
    }
    const base = () => JSON.parse(serializeProject(createDefaultStudioState()));
    const badGroups = base();
    badGroups.studio.meter.groups = [4, 4, 4];
    expect(() => parseProjectFile(JSON.stringify(badGroups))).toThrow();
    const badVoice = base();
    badVoice.studio.groove.hitsByStep[0][0].voice = 'evil.wav';
    expect(() => parseProjectFile(JSON.stringify(badVoice))).toThrow(/voice/i);
    const wrongLane = base();
    wrongLane.studio.groove.hitsByStep[0][0].voice = 'crash';
    expect(() => parseProjectFile(JSON.stringify(wrongLane))).toThrow(/does not belong/i);
    const badVelocity = base();
    badVelocity.studio.groove.hitsByStep[0][0].velocity = 2;
    expect(() => parseProjectFile(JSON.stringify(badVelocity))).toThrow(/velocity/i);
    const shortGroove = base();
    shortGroove.studio.groove.hitsByStep.pop();
    expect(() => parseProjectFile(JSON.stringify(shortGroove))).toThrow(/steps/);
    const badBars = base();
    badBars.studio.groove.bars = 9;
    expect(() => parseProjectFile(JSON.stringify(badBars))).toThrow(/bars/i);
    const badBpm = base();
    badBpm.studio.bpm = 9999;
    expect(() => parseProjectFile(JSON.stringify(badBpm))).toThrow(/bpm/i);
    const badDrone = base();
    badDrone.studio.drone.rootHz = -5;
    expect(() => parseProjectFile(JSON.stringify(badDrone))).toThrow(/rootHz/i);
    const badVolume = base();
    badVolume.studio.masterVolume = 3;
    expect(() => parseProjectFile(JSON.stringify(badVolume))).toThrow(/masterVolume/i);
    const badAccents = base();
    badAccents.studio.meter.accentsByStep = ['downbeat'];
    const parsedExtra = parseProjectFile(JSON.stringify(badAccents));
    expect('accentsByStep' in parsedExtra.studio.meter).toBe(false);
  });

  it('rejects bad stored JSON and provides a clean drum-first default', () => {
    expect(parseStoredStudio('{ bad json')).toBeNull();
    expect(parseStoredStudio(null)).toBeNull();
    expect(parseStoredStudio(JSON.stringify({ ...createDefaultStudioState(), bpm: 10 }))).toBeNull();
    expect(parseStoredStudio(JSON.stringify(createDefaultStudioState()))?.groove.id).toBe('fusion-44-pocket');
    const state = createDefaultStudioState();
    expect(state.meter.id).toBe('meter-44');
    expect(state.groove.id).toBe('fusion-44-pocket');
    expect(state.bpm).toBe(100);
    expect(state.masterVolume).toBe(0.82);
    expect(state.drone.enabled).toBe(false);
    expect(validateGroove(state.groove, state.meter)).toEqual([]);
  });
});

describe('Standard MIDI File export (24 PPQN)', () => {
  it('writes a format 0 SMF header, 4/4 time signature, tempo and every drum note of the phrase', () => {
    const meter = getBuiltinMeter('meter-44')!;
    const groove = getBuiltinGroove('fusion-44-pocket')!;
    const parsed = parseTrack(buildMidiFile(meter, groove, { bpm: 120 }));
    expect(parsed.division).toBe(24);
    expect(parsed.format).toBe(0);
    expect(parsed.tracks).toBe(1);
    expect(parsed.tempo).toBe(500_000);
    expect(parsed.timeSignature).toEqual([4, 2, 24, 8]);
    expect(parsed.trackName).toContain('4/4 Fusion Pocket');
    expect(parsed.trackName).toContain('Common time');
    expect(parsed.endTick).toBe(192); // 32 steps × 6 ticks
    expect(parsed.noteOns.length).toBeGreaterThan(0);
    expect(parsed.noteOffs).toHaveLength(parsed.noteOns.length);
    expect(parsed.noteOns.every((event) => event.channel === 9)).toBe(true);
    // Kick: 0, 6, 10, 16, 22, 26 → ticks
    expect(parsed.noteOns.filter((event) => event.note === 36).map((event) => event.tick)).toEqual([0, 36, 60, 96, 132, 156]);
    // Backbeat snares at steps 4, 12, 20, 28: velocity 0.9 → MIDI 114, velocity 0.95 → MIDI 121.
    const snareHits = parsed.noteOns.filter((event) => event.note === 38 && event.velocity >= midiVelocity(0.85));
    expect(snareHits.map((event) => event.tick)).toEqual([24, 72, 120, 168]);
    expect(snareHits.map((event) => event.velocity)).toEqual([114, 121, 114, 121]);
    expect(midiVelocity(0.9)).toBe(114);
    expect(midiVelocity(0.35)).toBe(44);
    // Ghost snares at steps 7, 9, 15, 23, 25 keep their authored ghost velocity
    const ghostSnares = parsed.noteOns.filter((event) => event.note === 38 && event.velocity === midiVelocity(VELOCITY.ghost));
    expect(ghostSnares.map((event) => event.tick)).toEqual([42, 54, 90, 138, 150]);
    // Bar 2 fill: soft snare at 29 → tick 174, high tom 30 → 180, low tom 31 → 186
    const fill = parsed.noteOns.filter((event) => event.tick >= 174).map((event) => `${event.tick}:${event.note}:${event.velocity}`);
    expect(fill).toContain(`174:38:${midiVelocity(VELOCITY.soft)}`);
    expect(fill).toContain(`180:50:${midiVelocity(0.8)}`);
    expect(fill).toContain(`186:45:${midiVelocity(0.86)}`);
    // Ghost hats on every odd 16th except the fill step 31 (velocity 0.32 → MIDI 41)
    const ghostHatTicks = parsed.noteOns.filter((event) => event.note === 42 && event.velocity === Math.round(0.32 * 127)).map((event) => event.tick);
    expect(ghostHatTicks).toContain(6);
    expect(ghostHatTicks).toContain(90);
    expect(ghostHatTicks).not.toContain(186);
  });

  it('emits odd, compound and 16th-note meters with the right numerator, denominator, end tick and tempo', () => {
    const cases: Array<[string, string, number[], number]> = [
      ['meter-78', 'prog-78-drive', [7, 3, 12, 8], 168],
      ['meter-54', 'prog-54-drive-32', [5, 2, 24, 8], 240],
      ['meter-118', 'prog-118-drive', [11, 3, 12, 8], 264],
      ['meter-138', 'prog-138-drive', [13, 3, 12, 8], 312],
      ['meter-158', 'prog-158-cascade', [15, 3, 12, 8], 180],
      ['meter-94', 'prog-94-cinematic', [9, 2, 24, 8], 216],
      ['meter-1716', 'prog-1716-riff', [17, 4, 6, 8], 204],
      ['meter-516', 'prog-516-burst', [5, 4, 6, 8], 60],
    ];
    for (const [meterId, grooveId, timeSignature, endTick] of cases) {
      const parsed = parseTrack(buildMidiFile(getBuiltinMeter(meterId)!, getBuiltinGroove(grooveId)!, { bpm: 132 }));
      expect(parsed.timeSignature, meterId).toEqual(timeSignature);
      expect(parsed.endTick, meterId).toBe(endTick);
      expect(parsed.tempo, meterId).toBe(Math.round(60_000_000 / 132));
    }
  });

  it('exports the polyrhythm phrase and lets the user double the global tempo', () => {
    const meter = getBuiltinMeter('meter-poly-34')!;
    const groove = getBuiltinGroove('poly-34-pocket')!;
    const at100 = parseTrack(buildMidiFile(meter, groove, { bpm: 100 }));
    const at140 = parseTrack(buildMidiFile(meter, groove, { bpm: 140 }));
    expect(at100.tempo).toBe(600_000);
    expect(at140.tempo).toBe(Math.round(60_000_000 / 140));
    // Same notes, only tempo differs: the groove never carries a tempo of its own.
    expect(at140.noteOns).toEqual(at100.noteOns);
    expect(at100.endTick).toBe(144); // 24 steps × 6 ticks
    expect(at100.timeSignature).toEqual([3, 2, 24, 8]);
    expect(at100.noteOns.filter((event) => event.note === 36).map((event) => event.tick)).toEqual([0, 24, 48, 72, 96, 120]);
    expect(at100.noteOns.filter((event) => event.note === 38).map((event) => event.tick)).toEqual([18, 36, 54, 90, 108, 126]);
    // The built-in 3:4 groove marks its downbeats with the ride bell (GM 53), not the ride bow (GM 51).
    expect(at100.noteOns.filter((event) => event.note === 53).map((event) => event.tick)).toEqual([0, 72]);
    expect(at100.noteOns.filter((event) => event.note === 50).map((event) => event.tick)).toEqual([132]);
    expect(at100.noteOns.filter((event) => event.note === 45).map((event) => event.tick)).toEqual([138]);
  });

  it('applies voice-specific MIDI note lengths and the ride/ride-bell/percussion note map', () => {
    const meter = getBuiltinMeter('meter-54')!;
    const groove = cloneGroove(getBuiltinGroove('prog-54-drive-32')!);
    // Add a manual crash at step 1 (tick 0) and a manual ride-bow ping at step 9 (tick 48).
    groove.hitsByStep[0].push({ lane: 'cymbal', voice: 'crash', velocity: 0.6 });
    groove.hitsByStep[8].push({ lane: 'cymbal', voice: 'ride', velocity: 0.6 });
    for (const step of [0, 8]) groove.hitsByStep[step].sort((a, b) => LANE_IDS.indexOf(a.lane) - LANE_IDS.indexOf(b.lane));
    const parsed = parseTrack(buildMidiFile(meter, groove, { bpm: 100 }));
    // Crash at tick 0 lasts 3 steps → off at 18; manual ride bow at tick 48 lasts 1 step → off at 54;
    // the built-in ride bell (step 12, tick 72) lasts 2 steps → off at 84.
    expect(parsed.noteOns.some((event) => event.note === 49 && event.tick === 0)).toBe(true);
    expect(parsed.noteOffs.some((event) => event.note === 49 && event.tick === 18)).toBe(true);
    expect(parsed.noteOns.some((event) => event.note === 51 && event.tick === 48)).toBe(true);
    expect(parsed.noteOffs.some((event) => event.note === 51 && event.tick === 54)).toBe(true);
    expect(parsed.noteOns.some((event) => event.note === 53 && event.tick === 72)).toBe(true);
    expect(parsed.noteOffs.some((event) => event.note === 53 && event.tick === 84)).toBe(true);
    // Kick at step 0 lasts one step → off at tick 6.
    expect(parsed.noteOffs.some((event) => event.note === 36 && event.tick === 6)).toBe(true);
    // Open hat at step 14 (tick 84) lasts two steps → off at tick 96.
    const openHat = parsed.noteOns.find((event) => event.note === 46 && event.tick === 84);
    expect(openHat).toBeDefined();
    expect(parsed.noteOffs.some((event) => event.note === 46 && event.tick === 96)).toBe(true);
    // A generated polyrhythm uses the ride bell on its apex: note 53, lasting two steps → off at tick 12.
    const polyMeter = makePolyrhythmMeter(3, 4);
    const polyGroove = makePolyrhythmGroove(polyMeter);
    const polyParsed = parseTrack(buildMidiFile(polyMeter, polyGroove, { bpm: 100 }));
    expect(polyParsed.noteOns.some((event) => event.note === 53 && event.tick === 0)).toBe(true);
    expect(polyParsed.noteOffs.some((event) => event.note === 53 && event.tick === 12)).toBe(true);
    // Percussion map: tambourine 54, cowbell 56, clap 39.
    const perc = cloneGroove(getBuiltinGroove('fusion-44-pocket')!);
    perc.lanes = ['kick', 'snare', 'hat', 'toms', 'perc', 'cymbal'];
    perc.hitsByStep[1].push({ lane: 'perc', voice: 'tambourine', velocity: 0.5 });
    perc.hitsByStep[3].push({ lane: 'perc', voice: 'cowbell', velocity: 0.5 });
    perc.hitsByStep[5].push({ lane: 'perc', voice: 'clap', velocity: 0.5 });
    const percParsed = parseTrack(buildMidiFile(getBuiltinMeter('meter-44')!, perc, { bpm: 100 }));
    for (const note of [54, 56, 39]) expect(percParsed.noteOns.some((event) => event.note === note), `note ${note}`).toBe(true);
  });
});

describe('global swing, simplified pattern info and pattern editor', () => {
  it('clamps global swing to 50–75% and defaults to straight', () => {
    expect([MIN_SWING, MAX_SWING, DEFAULT_SWING]).toEqual([50, 75, 50]);
    expect(clampSwing(Number.NaN)).toBe(50);
    expect(clampSwing(10)).toBe(50);
    expect(clampSwing(49.4)).toBe(50);
    expect(clampSwing(66.4)).toBe(66);
    expect(clampSwing(99)).toBe(75);
    const defaults = createDefaultStudioState();
    expect(defaults.swing).toBe(50);
    expect(defaults.drone.enabled).toBe(false);
    const html = fs.readFileSync(path.resolve(process.cwd(), 'src/studio-view.html'), 'utf8');
    expect(html).toMatch(/id="swing-output"[^>]*>Off<\/output>/);
    expect(html).toMatch(/id="swing-hint"[^>]*>No swing<\/span>/);
    expect(html).toMatch(/id="drone-enabled"[^>]*\/>/);
    expect(html).not.toMatch(/id="drone-enabled"[^>]*checked/);
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    expect(mainSource).toContain("swingOutput.textContent = studio.swing <= 50 ? 'Off' :");
    expect(mainSource).toContain("if (swing <= 50) return 'No swing';");
  });

  it('delays only the second 16th of each pair inside a bar and leaves bar downbeats on time', () => {
    const meter44 = getBuiltinMeter('meter-44')!;
    const straight = stepDurationSeconds(meter44, 100);
    for (let step = 0; step < 16; step += 1) {
      expect(swingGapSeconds(meter44, 100, 50, step)).toBeCloseTo(straight, 10);
    }
    // 66% swing: long-short pairs; two steps still sum to exactly two straight steps.
    expect(swingGapSeconds(meter44, 100, 66, 0)).toBeCloseTo(straight * 2 * 0.66, 10);
    expect(swingGapSeconds(meter44, 100, 66, 1)).toBeCloseTo(straight * 2 * 0.34, 10);
    expect(swingGapSeconds(meter44, 100, 66, 0) + swingGapSeconds(meter44, 100, 66, 1)).toBeCloseTo(straight * 2, 10);
    expect(swingGapSeconds(meter44, 100, 75, 6)).toBeCloseTo(straight * 1.5, 10);
    expect(swingGapSeconds(meter44, 100, 75, 7)).toBeCloseTo(straight * 0.5, 10);
    // Odd-length 5/16 bar: the last (unpaired) 16th stays straight so the next bar downbeat is on time.
    const meter516 = getBuiltinMeter('meter-516')!;
    const step516 = stepDurationSeconds(meter516, 100);
    expect(swingGapSeconds(meter516, 100, 66, 4)).toBeCloseTo(step516, 10);
    const barTotal = [0, 1, 2, 3, 4].reduce((sum, step) => sum + swingGapSeconds(meter516, 100, 66, step), 0);
    expect(barTotal).toBeCloseTo(step516 * 5, 10);
    // 2-bar 5/16 phrase: bar 2 downbeat (step 5, even bar-local slot) starts a fresh pair.
    expect(swingGapSeconds(meter516, 100, 66, 5)).toBeCloseTo(step516 * 2 * 0.66, 10);
  });

  it('persists global swing, defaults legacy saved states to straight, and validates the range', () => {
    const studio = createDefaultStudioState();
    studio.swing = 66;
    const parsed = parseProjectFile(serializeProject(studio));
    expect(parsed.studio.swing).toBe(66);
    const exported = JSON.parse(serializeProject(studio)) as { studio: Record<string, unknown> };
    expect(exported.studio.swing).toBe(66);
    // Older v4 files/saves without swing load straight.
    const legacy = JSON.parse(serializeProject(studio)) as { studio: Record<string, unknown> };
    delete legacy.studio.swing;
    expect(parseProjectFile(JSON.stringify(legacy)).studio.swing).toBe(50);
    expect(parseStoredStudio(JSON.stringify(legacy.studio))?.swing).toBe(50);
    const bad = JSON.parse(serializeProject(studio)) as { studio: Record<string, unknown> };
    bad.studio.swing = 90;
    expect(() => parseProjectFile(JSON.stringify(bad))).toThrow(/swing/i);
  });

  it('applies swing to MIDI export onsets without moving bar downbeats or changing phrase length', () => {
    const meter = getBuiltinMeter('meter-44')!;
    const groove = getBuiltinGroove('fusion-44-pocket')!;
    const straight = parseTrack(buildMidiFile(meter, groove, { bpm: 100 }));
    const swung = parseTrack(buildMidiFile(meter, groove, { bpm: 100, swing: 66 }));
    expect(swung.endTick).toBe(straight.endTick);
    // Even 16ths (kick 1, snare 4, kick 2& …) never move.
    expect(swung.noteOns.filter((e) => e.note === 36).map((e) => e.tick)).toEqual([0, 36, 60, 96, 132, 156]);
    expect(swung.noteOns.filter((e) => e.note === 38).map((e) => e.tick)[0]).toBe(24);
    // Odd 16ths shift by +2 ticks at 66% (straight ticks: step1=6, step7=42, step9=54).
    const ghostHatVel = Math.round(0.32 * 127);
    expect(straight.noteOns.find((e) => e.note === 42 && e.velocity === ghostHatVel)?.tick).toBe(6);
    expect(swung.noteOns.find((e) => e.note === 42 && e.velocity === ghostHatVel)?.tick).toBe(8);
    expect(straight.noteOns.filter((e) => e.note === 38 && e.velocity === midiVelocity(VELOCITY.ghost)).map((e) => e.tick).slice(0, 3)).toEqual([42, 54, 90]);
    expect(swung.noteOns.filter((e) => e.note === 38 && e.velocity === midiVelocity(VELOCITY.ghost)).map((e) => e.tick).slice(0, 3)).toEqual([44, 56, 92]);
    // 5/16: kicks sit on even bar-local slots and bar 2's downbeat stays on tick 30; ghost hats (odd 16ths) shift +2.
    const meter516 = getBuiltinMeter('meter-516')!;
    const groove516 = getBuiltinGroove('prog-516-burst')!;
    const swung516 = parseTrack(buildMidiFile(meter516, groove516, { bpm: 100, swing: 66 }));
    expect(swung516.noteOns.filter((e) => e.note === 36).map((e) => e.tick)).toEqual([0, 12, 24, 30, 42]);
    expect(swung516.noteOns.filter((e) => e.note === 42 && e.velocity === ghostHatVel).map((e) => e.tick)).toEqual([8, 38]);
  });

  it('removes per-pattern prose from the info block and wires the swing control at the top', () => {
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    const start = mainSource.indexOf('function renderGrooveInfo(): void {');
    const end = mainSource.indexOf('\n}\n', start);
    const body = mainSource.slice(start, end);
    expect(body).toContain('Grouping');
    expect(body).toContain('Steps');
    expect(body).not.toContain('groove.description');
    expect(body).not.toContain('groove.counting');
    expect(body).not.toContain('groove.style');
    expect(body).not.toContain('groove-badges');
    const html = fs.readFileSync(path.resolve(process.cwd(), 'src/studio-view.html'), 'utf8');
    expect(html).toContain('id="swing-slider"');
    expect(html).toContain('min="50" max="75"');
    expect(html.indexOf('id="swing-slider"')).toBeLessThan(html.indexOf('id="grid-scroll"'));
    // Polyrhythm sits directly above the sequencer toolbar/grid; the old Project/JSON/MIDI panel is gone.
    expect(html.indexOf('id="groove-info"')).toBeLessThan(html.indexOf('id="poly-section"'));
    expect(html.indexOf('id="poly-section"')).toBeLessThan(html.indexOf('class="grid-toolbar"'));
    expect(html.indexOf('class="grid-toolbar"')).toBeLessThan(html.indexOf('id="grid-scroll"'));
    expect(html).not.toContain('project-panel');
    expect(html).not.toContain('project-title');
    expect(html).not.toContain('export-json-btn');
    expect(html).not.toContain('import-json-btn');
    expect(html).not.toContain('export-midi-btn');
    expect(html).not.toContain('import-file');
    expect(html).toContain('class="footer-credit"');
    expect(html).toMatch(/class="footer-credit">[^<]*AVL Drumkits[^<]*Glen MacArthur[^<]*CC-BY-SA 3\.0/);
    expect(mainSource).not.toContain('exportProjectJson');
    expect(mainSource).not.toContain('exportMidi');
    expect(mainSource).not.toContain('handleImportFile');
    expect(mainSource).not.toContain('downloadBlob');
    expect(mainSource).not.toContain('applyImportedProject');
    expect(html).not.toContain('id="editor-name"');
    expect(html).toContain('Groups in pulses');
    expect(html).toContain('Pulse note');
    expect(html).toContain('Instrument lane');
    expect(mainSource).toContain('function setSwing(next: number): void');
    expect(mainSource).toContain('swingGapSeconds(studio.meter, studio.bpm, studio.swing, currentPlayheadStep)');
    expect(mainSource).toContain('swing: studio.swing');
    const engineSource = fs.readFileSync(path.resolve(process.cwd(), 'src/audio/engine.ts'), 'utf8');
    expect(engineSource).toContain('swingGapSeconds(meter, bpm, swing, step)');
    expect(engineSource).toContain("this.pattern.swing");
  });

  it('keeps the redesigned meter editor on pulse groups instead of raw cells', () => {
    expect(parseMeterDraft({ name: '5/4 — 3+2', beatUnit: 4, subdivision: 4, groupsText: '12+8' }).errors).toEqual([]);
    // 3+2 pulses × 4 cells per quarter pulse = 12+8 cells; 2+2+3 × 2 cells per eighth = 4+4+6.
    const five = parseMeterDraft({ name: '5/4 — 3+2', beatUnit: 4, subdivision: 4, groupsText: [3, 2].map((p) => p * 4).join('+') });
    expect(five.errors).toEqual([]);
    expect(five.meter!.groups).toEqual([12, 8]);
    const seven = parseMeterDraft({ name: '7/8 — 2+2+3', beatUnit: 8, subdivision: 2, groupsText: [2, 2, 3].map((p) => p * 2).join('+') });
    expect(seven.errors).toEqual([]);
    expect(seven.meter!.groups).toEqual([4, 4, 6]);
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    expect(mainSource).toContain('function parsePulseGroupsInput');
    expect(mainSource).toContain('pulses.map((value) => value * division).join');
    expect(mainSource).toContain('setSubdivisionOptions(editorBeatUnitValue(), null)');
  });
});

describe('sheet view (test feature)', () => {
  it('maps every voice to a drum-key position without cross-lane collisions', () => {
    expect(Object.keys(SHEET_VOICE_NOTATION).sort()).toEqual([...VOICES].sort());
    for (const voice of VOICES) {
      const notation = SHEET_VOICE_NOTATION[voice];
      expect(notation.slot, voice).toBeGreaterThanOrEqual(-3);
      expect(notation.slot, voice).toBeLessThanOrEqual(7);
      expect(['normal', 'x', 'diamond'], voice).toContain(notation.head);
    }
    for (const left of VOICES) {
      for (const right of VOICES) {
        if (left === right || VOICE_INFO[left].lane === VOICE_INFO[right].lane) continue;
        expect(SHEET_VOICE_NOTATION[left].slot, `${left} vs ${right}`).not.toBe(SHEET_VOICE_NOTATION[right].slot);
      }
    }
    // Standard roles: filled heads for drums, x heads for cymbals/hats/hand percussion, diamond for ride bell.
    expect(SHEET_VOICE_NOTATION.kick.head).toBe('normal');
    expect(SHEET_VOICE_NOTATION.snare.head).toBe('normal');
    expect(SHEET_VOICE_NOTATION.highTom.head).toBe('normal');
    expect(SHEET_VOICE_NOTATION.lowTom.head).toBe('normal');
    expect(SHEET_VOICE_NOTATION.hatClosed.head).toBe('x');
    expect(SHEET_VOICE_NOTATION.ride.head).toBe('x');
    expect(SHEET_VOICE_NOTATION.crash.head).toBe('x');
    expect(SHEET_VOICE_NOTATION.rideBell.head).toBe('diamond');
    expect(SHEET_VOICE_NOTATION.crossStick.head).toBe('x');
    expect(SHEET_VOICE_NOTATION.highTom.slot).toBeLessThan(SHEET_VOICE_NOTATION.snare.slot);
    expect(SHEET_VOICE_NOTATION.snare.slot).toBeLessThan(SHEET_VOICE_NOTATION.lowTom.slot);
    expect(SHEET_VOICE_NOTATION.lowTom.slot).toBeLessThan(SHEET_VOICE_NOTATION.kick.slot);
  });

  it('beams by pulse grouping and picks flags/rests from 24-PPQN durations', () => {
    expect(sheetBeamChunks(getBuiltinMeter('meter-44')!).map((chunk) => chunk.steps)).toEqual([4, 4, 4, 4]);
    const chunks78 = sheetBeamChunks(getBuiltinMeter('meter-78')!);
    expect(chunks78.map((chunk) => chunk.steps)).toEqual([2, 2, 2, 2, 2, 2, 2]);
    expect(chunks78.map((chunk) => chunk.start)).toEqual([0, 2, 4, 6, 8, 10, 12]);
    expect(sheetBeamChunks(getBuiltinMeter('meter-54')!).map((chunk) => chunk.steps)).toEqual([4, 4, 4, 4, 4]);
    const chunks516 = sheetBeamChunks(getBuiltinMeter('meter-516')!);
    expect(chunks516.map((chunk) => chunk.steps)).toEqual([2, 3]);
    expect(chunks516.map((chunk) => chunk.start)).toEqual([0, 2]);
    expect(flagsForNoteTicks(24)).toBe(0);
    expect(flagsForNoteTicks(12)).toBe(1);
    expect(flagsForNoteTicks(6)).toBe(2);
    expect(flagsForNoteTicks(3)).toBe(3);
    expect(restForTicks(24)).toEqual({ kind: 'quarter', dotted: false });
    expect(restForTicks(12)).toEqual({ kind: 'eighth', dotted: false });
    expect(restForTicks(18)).toEqual({ kind: 'eighth', dotted: true });
    expect(restForTicks(6)).toEqual({ kind: '16th', dotted: false });
    expect(restForTicks(3)).toEqual({ kind: '32nd', dotted: false });
  });

  it('renders the default groove as staff notation with every hit, ghost pairs and playhead columns', () => {
    const meter = getBuiltinMeter('meter-44')!;
    const groove = getBuiltinGroove('fusion-44-pocket')!;
    const svg = renderDrumSheetSvg(meter, groove, 100);
    const html = renderDrumSheetHtml(meter, groove, 100);
    const hits = groove.hitsByStep.flat();
    const ghostHits = hits.filter((hit) => hit.velocity < 0.5).length;
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    // One note group per hit, one ghost parenthesis pair per ghost note.
    expect((svg.match(/<g class="sheet-note[ "]/g) ?? []).length).toBe(hits.length);
    expect((svg.match(/class="sheet-ghost"/g) ?? []).length).toBe(ghostHits * 2);
    // Western accent marks (>) appear once per column containing a strongly accented hit (velocity 0.92+).
    const accentColumns = groove.hitsByStep.filter((stepHits) => stepHits.some((hit) => hit.velocity >= 0.92)).length;
    expect(accentColumns).toBe(4);
    expect((svg.match(/class="sheet-accent"/g) ?? []).length).toBe(accentColumns);
    expect(svg).toContain('class="sheet-accent"');
    expect(html).toContain('accent mark');
    expect((svg.match(/class="sheet-step"/g) ?? []).length).toBe(grooveLength(groove));
    expect(svg).toContain('data-sheet-step="0"');
    expect(svg).toContain(`data-sheet-step="${grooveLength(groove) - 1}"`);
    // Two bars → two staff systems, five lines each, a clef and stacked 4/4 numbers in each.
    expect((svg.match(/class="sheet-system"/g) ?? []).length).toBe(2);
    expect((svg.match(/class="sheet-staff-line"/g) ?? []).length).toBe(10);
    expect((svg.match(/class="sheet-clef"/g) ?? []).length).toBe(2);
    expect((svg.match(/class="sheet-timesig"/g) ?? []).length).toBe(4);
    expect((svg.match(/class="sheet-group-label"/g) ?? []).length).toBe(8);
    expect(svg).toContain('>Bar 1</text>');
    expect(svg).toContain('>Bar 2</text>');
    expect(svg).toContain('= 100 BPM');
    expect(svg).not.toContain('class="sheet-flag"'); // every hit in this groove sits inside a beamed group
    expect(html).toContain('Drum sheet · test feature · read-only');
    expect(html).toContain('4/4 Fusion Pocket');
    expect(html).toContain('class="sheet-legend"');
    for (const label of ['Kick', 'Snare', 'Closed hi-hat', 'High tom', 'Low tom', 'Ride bell']) {
      expect(html, label).toContain(label);
    }
  });

  it('escapes imported names, shows odd meters and polyrhythm ratios, and fills silent chunks with rests', () => {
    const meter78 = getBuiltinMeter('meter-78')!;
    const svg78 = renderDrumSheetSvg(meter78, getBuiltinGroove('prog-78-drive')!, 132);
    expect(svg78).toContain('>7</text>');
    expect(svg78).toContain('>8</text>');
    expect(svg78).toContain('= 132 BPM');
    expect(svg78).toContain('>2<');
    expect(svg78).toContain('>3<');
    // Polyrhythm meters show their ratio instead of a stacked time signature.
    const poly34Meter = getBuiltinMeter('meter-poly-34')!;
    const svg34 = renderDrumSheetSvg(poly34Meter, getBuiltinGroove('poly-34-pocket')!, 100);
    expect(svg34).toContain('sheet-timesig-ratio');
    expect(svg34).toContain('>3:4</text>');
    const meter45 = makePolyrhythmMeter(4, 5);
    const svg45 = renderDrumSheetSvg(meter45, makePolyrhythmGroove(meter45), 100);
    expect(svg45).toContain('>4:5</text>');
    expect(svg45).toContain('<g class="sheet-note');
    // Hostile imported names are escaped in the markup, SVG title and attributes.
    const hostile = cloneGroove(getBuiltinGroove('fusion-44-pocket')!);
    hostile.name = '<script>alert("x")</script> & friends';
    hostile.style = '"><img src=x onerror=alert(1)>';
    const hostileHtml = renderDrumSheetHtml(getBuiltinMeter('meter-44')!, hostile, 100);
    expect(hostileHtml).not.toContain('<script>alert');
    expect(hostileHtml).not.toContain('<img src=x');
    expect(hostileHtml).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; friends');
    // A silent phrase has no notes, one rest per silent chunk, and a legend placeholder.
    const meter44 = getBuiltinMeter('meter-44')!;
    const silent: Groove = {
      id: 'silent-test',
      meterId: 'meter-44',
      name: 'Silent',
      style: 'Test',
      description: 'Silent test phrase.',
      counting: 'No hits.',
      bars: 1,
      hitsByStep: Array.from({ length: 16 }, () => []),
      lanes: ['kick'],
    };
    const silentSvg = renderDrumSheetSvg(meter44, silent, 100);
    expect((silentSvg.match(/class="sheet-rest-stroke"/g) ?? []).length).toBe(4);
    expect(silentSvg).not.toContain('<g class="sheet-note');
    expect(renderDrumSheetHtml(meter44, silent, 100)).toContain('No hits in this phrase yet.');
  });

  it('adds the Sheet (test) view as a toggle without replacing the sequencer or fixing counter to rAF alone', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'src/studio-view.html'), 'utf8');
    expect(html).toContain('id="view-sequencer-btn"');
    expect(html).toContain('id="view-sheet-btn"');
    expect(html).toContain('id="sheet-view" class="sheet-view" hidden');
    expect(html).toContain('id="grid-scroll"');
    expect(html).toContain('id="lane-grid"');
    expect(html).toContain('Sheet <span class="test-tag">test</span>');
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    expect(mainSource).toContain('renderDrumSheetHtml(studio.meter, studio.groove, studio.bpm)');
    expect(mainSource).toContain("setPatternView('sheet')");
    expect(mainSource).toContain('onTick: tickTransportVisuals');
    expect(mainSource).toContain('window.requestAnimationFrame(animationFrame)');
    const engineSource = fs.readFileSync(path.resolve(process.cwd(), 'src/audio/engine.ts'), 'utf8');
    expect(engineSource).toContain('onTick');
    expect(engineSource).toContain('this.callbacks.onTick?.()');
  });
});

describe('dark default theme, full stop and sequencer number sizing', () => {
  it('ships dark mode as the default theme with an optional light toggle', () => {
    const shell = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const html = fs.readFileSync(path.resolve(process.cwd(), 'src/studio-view.html'), 'utf8');
    expect(shell).toContain('<html lang="en" data-theme="dark">');
    expect(shell).toContain('<meta name="theme-color" content="#12110f" />');
    expect(html).toContain('id="theme-toggle"');
    expect(html).toMatch(/id="theme-toggle"[^>]*aria-pressed="true"/);
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/styles.css'), 'utf8');
    const darkRoot = css.indexOf('color-scheme: dark;');
    const lightOverride = css.indexOf(':root[data-theme="light"]');
    expect(darkRoot).toBeGreaterThan(-1);
    expect(lightOverride).toBeGreaterThan(darkRoot);
    expect(css.slice(darkRoot, lightOverride)).toContain('--paper: #12110f;');
    expect(css.slice(darkRoot, lightOverride)).not.toContain('color-scheme: light');
    expect(css.slice(lightOverride)).toContain('color-scheme: light;');
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    expect(mainSource).toContain("const THEME_KEY = 'polyrhythm.theme';");
    expect(mainSource).toContain("getItem(THEME_KEY) === 'light' ? 'light' : 'dark'");
    expect(mainSource).toContain('applyTheme(readStoredTheme(), false)');
    expect(mainSource).toContain("applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light', true)");
  });

  it('makes Stop silence the optional drone, update its controls and persist the change', () => {
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    const start = mainSource.indexOf('function handleStop(): void {');
    expect(start).toBeGreaterThan(-1);
    const end = mainSource.indexOf('\n}\n', start);
    const handleStop = mainSource.slice(start, end);
    expect(handleStop).toContain('engine.stop();');
    expect(handleStop).toContain('studio.drone.enabled = false;');
    expect(handleStop).toContain('droneEnabled.checked = false;');
    expect(handleStop).toContain('renderDroneLabels();');
    expect(handleStop).toContain('syncEngineDrone();');
    expect(handleStop).toContain('scheduleSave();');
  });

  it('fits sequencer columns to the available width with a 24 px floor so step numbers never collide', () => {
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    expect(mainSource).toContain('const MIN_CELL_SIZE = 24;');
    expect(mainSource).toContain('const MAX_CELL_SIZE = 54;');
    expect(mainSource).toContain('function cellSizeForGrid(steps: number): number');
    expect(mainSource).toContain('gridScroll.clientWidth');
    expect(mainSource).toContain('applyGridSizing()');
    expect(mainSource).toContain('new ResizeObserver(() => applyGridSizing())');
    expect(mainSource).not.toContain('cellSizeForSteps');
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/styles.css'), 'utf8');
    const stepHeadStart = css.indexOf('.step-head {');
    const stepHead = css.slice(stepHeadStart, css.indexOf('.step-head.is-pulse-start', stepHeadStart));
    expect(stepHead).toContain('overflow: hidden;');
    expect(stepHead).toContain('font-variant-numeric: tabular-nums;');
    expect(stepHead).toContain('white-space: nowrap;');
  });
});

describe('copy and product focus', () => {
  it('keeps the product language Western, drum-focused, properly attributed and free of accent leftovers', () => {
    const files = [
      'index.html',
      'studio.html',
      'splice.html',
      'src/studio-view.html',
      'src/splice-view.html',
      'src/mode-boot.ts',
      'README.md',
      'THIRD_PARTY_NOTICES.md',
      'package.json',
      'public/manifest.webmanifest',
      'public/samples/manifest.json',
      'scripts/prepare_samples.py',
      'src/types.ts',
      'src/io.ts',
      'src/main.ts',
      'src/audio/engine.ts',
      'src/audio/presets.ts',
      'src/audio/sampleManifest.ts',
      'src/sheet.ts',
      'src/styles.css',
    ];
    const forbiddenEastern = /\b(tabla|tablas|teental|tintal|theka|bols?|khali|bayan|dayan|matras?|vibhagas?|aksak|mmiron|hindustani|carnatic|sargam)\b/i;
    // Case-sensitive so the CC-BY-SA licence acronym is not mistaken for a solfège syllable.
    const forbiddenSolfeggio = /\bSa\b|\bPa\b|Sa[–-]Pa/;
    for (const relative of files) {
      const text = fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');
      const match = text.match(forbiddenEastern) ?? text.match(forbiddenSolfeggio);
      expect(match, `${relative} contains ${match?.[0]}`).toBeNull();
    }
    // Proper attribution of the CC-BY-SA 3.0 kit in the app, public manifest and docs; no kit-dropdown leftovers.
    for (const relative of ['src/studio-view.html', 'src/splice-view.html', 'README.md', 'THIRD_PARTY_NOTICES.md', 'public/samples/manifest.json']) {
      const text = fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');
      expect(text, relative).toMatch(/AVL Drumkits/);
      expect(text, relative).toMatch(/Glen MacArthur/);
      expect(text, relative).toMatch(/CC-BY-SA/);
      expect(text, relative).not.toMatch(/kit-select|five selectable|drum kit dropdown|Virtuosity/i);
    }
    // One combined "Time signature & groove" picker: no redundant second Groove dropdown.
    const html = fs.readFileSync(path.resolve(process.cwd(), 'src/studio-view.html'), 'utf8');
    expect(html).toContain('Time signature &amp; groove');
    expect(html).not.toContain('groove-select');
    expect(html).not.toMatch(/>Groove<\/span>/);
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    expect(mainSource).not.toContain('groove-select');
    const presets = fs.readFileSync(path.resolve(process.cwd(), 'src/audio/presets.ts'), 'utf8');
    expect(presets).not.toMatch(/['"](sam|khali|accentMode|density|swingTicks)['"]/);
    const engine = fs.readFileSync(path.resolve(process.cwd(), 'src/audio/engine.ts'), 'utf8');
    expect(engine).not.toMatch(/playVoice|DRUM_SYNTH|case 'kick'|applyEnvelope/);
    expect(engine).toMatch(/createBufferSource/);
    expect(engine).toMatch(/SAMPLE_VARIANTS/);
    // Neutral product copy: Splice Lab is the default view; the studio mode is a drum pattern generator.
    const shell = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const bootSource = fs.readFileSync(path.resolve(process.cwd(), 'src/mode-boot.ts'), 'utf8');
    expect(shell).toContain('<title>Polyrhythm — Splice Lab</title>');
    expect(bootSource).toContain("title: 'Polyrhythm — Drum Pattern Generator'");
    expect(html).toContain('<p>Drum Pattern Generator</p>');
    expect(shell + html + bootSource).not.toMatch(/Prog &amp; Fusion|Prog & Fusion|fusion and prog rock drum studio/i);
    const publicManifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/manifest.webmanifest'), 'utf8')) as { name: string; description: string };
    expect(publicManifest.name).toBe('Polyrhythm — Drum Pattern Generator');
    expect(publicManifest.description).toMatch(/drum pattern generator/i);
    expect(publicManifest.description).toMatch(/splice lab/i);
    expect(publicManifest.description).not.toMatch(/prog|fusion/i);
  });
});

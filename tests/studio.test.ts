import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACCENT_LABELS,
  ARTICULATIONS,
  BUILTIN_GROOVES,
  BUILTIN_METERS,
  RATIO_OPTIONS,
  choosePolySubdivision,
  clampBpmToGroove,
  cloneGroove,
  cloneMeter,
  createBasicGroove,
  cycleDurationSeconds,
  cycleQuarterBeats,
  deterministicFillRank,
  effectiveSwingTicks,
  getBuiltinGroove,
  getBuiltinGroovesForMeter,
  getBuiltinMeter,
  isGrooveEdited,
  isRatioAllowed,
  lcm,
  makePolyrhythmGroove,
  makePolyrhythmMeter,
  nextCellAccent,
  parseMeterDraft,
  resolveHitsForStep,
  stepDurationSeconds,
  stepStartTicks,
  stepTicks,
  validateGroove,
  validateMeter,
  wasMeterCustomised,
} from '../src/audio/presets';
import {
  buildMidiFile,
  createDefaultStudioState,
  parseProjectFile,
  parseStoredStudio,
  serializeProject,
} from '../src/io';
import {
  DEFAULT_KIT_ID,
  DRUM_VOICES,
  SAMPLE_KITS,
  SAMPLE_KIT_VERSION,
  SAMPLE_VARIANTS,
  isDrumVoice,
} from '../src/audio/sampleManifest';
import { velocityLayerIndex } from '../src/audio/engine';
import { ACCENTS, LANE_IDS, type Groove, type LaneId } from '../src/types';

const allBuiltins = () => BUILTIN_METERS.flatMap((meter) => getBuiltinGroovesForMeter(meter.id));

const hitsAt = (groove: Groove, step: number, lane: LaneId) =>
  groove.hitsByStep[step].filter((hit) => hit.lane === lane);

const stepsWithLane = (groove: Groove, lane: LaneId): number[] =>
  groove.hitsByStep.flatMap((hits, step) => (hits.some((hit) => hit.lane === lane) ? [step] : []));

const accentAt = (groove: Groove, step: number, lane: LaneId): string | undefined =>
  groove.hitsByStep[step].find((hit) => hit.lane === lane)?.accent;

function parseTrack(bytes: Uint8Array): {
  division: number;
  format: number;
  tracks: number;
  tempo?: number;
  timeSignature?: number[];
  trackName?: string;
  markers: Array<{ tick: number; text: string }>;
  noteOns: Array<{ tick: number; channel: number; note: number; velocity: number }>;
  noteOffs: Array<{ tick: number; note: number }>;
  endTick: number;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const ascii = (offset: number, length: number) => decoder.decode(bytes.subarray(offset, offset + length));
  expect(ascii(0, 4)).toBe('MThd');
  const division = view.getUint16(12);
  const format = view.getUint16(8);
  const tracks = view.getUint16(10);
  expect(ascii(14, 4)).toBe('MTrk');
  const trackLength = view.getUint32(18);
  let pos = 22;
  const end = pos + trackLength;
  let tick = 0;
  let running = 0;
  const markers: Array<{ tick: number; text: string }> = [];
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
      if (type === 0x51) {
        tempo = (payload[0] << 16) | (payload[1] << 8) | payload[2];
      } else if (type === 0x58) {
        timeSignature = Array.from(payload);
      } else if (type === 0x03) {
        trackName = decoder.decode(payload);
      } else if (type === 0x06) {
        markers.push({ tick, text: decoder.decode(payload) });
      } else if (type === 0x2f) {
        break;
      }
    } else if (status === 0xf0 || status === 0xf7) {
      const length = readVarLen();
      pos += length;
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
  return { division, format, tracks, tempo, timeSignature, trackName, markers, noteOns, noteOffs, endTick: tick };
}

describe('meters and 24-PPQN timing', () => {
  it('keeps every built-in meter structurally valid and sums groups to stepsPerCycle', () => {
    for (const meter of BUILTIN_METERS) {
      expect(validateMeter(meter), meter.id).toEqual([]);
      expect(meter.stepsPerCycle).toBe(meter.groups.reduce((a, b) => a + b, 0));
      expect(meter.accentsByStep).toHaveLength(meter.stepsPerCycle);
      expect(Number.isInteger(stepTicks(meter))).toBe(true);
    }
  });

  it('matches the documented 24-PPQN meter table for the fusion and prog library', () => {
    const table = [
      // id, beatUnit, steps, subdivision, groups, ticksPerStep, cycleTicks
      ['meter-44', 4, 16, 4, [4, 4, 4, 4], 6, 96],
      ['meter-34', 4, 12, 4, [4, 4, 4], 6, 72],
      ['meter-24', 4, 8, 4, [4, 4], 6, 48],
      ['meter-54', 4, 20, 4, [12, 8], 6, 120],
      ['meter-54-23', 4, 20, 4, [8, 12], 6, 120],
      ['meter-64', 4, 24, 4, [12, 12], 6, 144],
      ['meter-74', 4, 28, 4, [16, 12], 6, 168],
      ['meter-94', 4, 36, 4, [12, 12, 12], 6, 216],
      ['meter-58', 8, 10, 2, [4, 6], 6, 60],
      ['meter-58-32', 8, 10, 2, [6, 4], 6, 60],
      ['meter-68', 8, 12, 2, [6, 6], 6, 72],
      ['meter-78', 8, 14, 2, [4, 4, 6], 6, 84],
      ['meter-78-322', 8, 14, 2, [6, 4, 4], 6, 84],
      ['meter-78-232', 8, 14, 2, [4, 6, 4], 6, 84],
      ['meter-98', 8, 18, 2, [6, 6, 6], 6, 108],
      ['meter-98-2223', 8, 18, 2, [4, 4, 4, 6], 6, 108],
      ['meter-118', 8, 22, 2, [6, 6, 6, 4], 6, 132],
      ['meter-128', 8, 24, 2, [6, 6, 6, 6], 6, 144],
      ['meter-138', 8, 26, 2, [6, 6, 6, 8], 6, 156],
      ['meter-158', 8, 30, 2, [6, 6, 6, 6, 6], 6, 180],
      ['meter-516', 16, 5, 1, [2, 3], 6, 30],
      ['meter-716', 16, 7, 1, [2, 2, 3], 6, 42],
      ['meter-916', 16, 9, 1, [3, 3, 3], 6, 54],
      ['meter-1116', 16, 11, 1, [3, 3, 3, 2], 6, 66],
      ['meter-1316', 16, 13, 1, [3, 3, 3, 4], 6, 78],
      ['meter-1516', 16, 15, 1, [4, 4, 4, 3], 6, 90],
      ['meter-1716', 16, 17, 1, [4, 4, 4, 5], 6, 102],
      ['meter-poly-34', 4, 12, 4, [4, 4, 4], 6, 72],
    ] as const;
    expect(BUILTIN_METERS).toHaveLength(table.length);
    for (const [id, beatUnit, steps, subdivision, groups, ticks, cycleTicks] of table) {
      const meter = getBuiltinMeter(id)!;
      expect(meter, id).toBeDefined();
      expect(meter.beatUnit).toBe(beatUnit);
      expect(meter.stepsPerCycle).toBe(steps);
      expect(meter.subdivision).toBe(subdivision);
      expect(meter.groups).toEqual([...groups]);
      expect(stepTicks(meter)).toBe(ticks);
      expect(steps * ticks).toBe(cycleTicks);
      expect(meter.accentsByStep).toHaveLength(steps);
    }
  });

  it('covers every reasonable western time signature with at least one valid grouping', () => {
    const signatureOf = (meter: (typeof BUILTIN_METERS)[number]) =>
      `${meter.stepsPerCycle / meter.subdivision}/${meter.beatUnit}`;
    const signatures = new Set(BUILTIN_METERS.filter((meter) => !meter.polyrhythm).map(signatureOf));
    for (const expected of [
      '4/4', '3/4', '2/4', '5/4', '6/4', '7/4', '9/4',
      '5/8', '6/8', '7/8', '9/8', '11/8', '12/8', '13/8', '15/8',
      '5/16', '7/16', '9/16', '11/16', '13/16', '15/16', '17/16',
    ]) {
      expect(signatures.has(expected), expected).toBe(true);
    }
    // Multiple common groupings are authored for the signatures where they matter most.
    const groupings = (signature: string) =>
      BUILTIN_METERS.filter((meter) => !meter.polyrhythm && signatureOf(meter) === signature).map((meter) => meter.metricLabel).sort();
    expect(groupings('5/4')).toEqual(['2+3', '3+2']);
    expect(groupings('5/8')).toEqual(['2+3', '3+2']);
    expect(groupings('7/8')).toEqual(['2+2+3', '2+3+2', '3+2+2']);
    expect(groupings('9/8')).toEqual(['2+2+2+3', '3+3+3']);
    expect(new Set(BUILTIN_METERS.map((meter) => meter.id)).size).toBe(BUILTIN_METERS.length);
    expect(new Set(BUILTIN_METERS.map((meter) => meter.name)).size).toBe(BUILTIN_METERS.length);
  });

  it('expresses metric groupings as whole pulses with the documented labels', () => {
    const expectations: Record<string, { pulses: string; label: string }> = {
      'meter-44': { pulses: '1+1+1+1', label: '4/4' },
      'meter-34': { pulses: '1+1+1', label: '3/4' },
      'meter-24': { pulses: '1+1', label: '2/4' },
      'meter-54': { pulses: '3+2', label: '3+2' },
      'meter-54-23': { pulses: '2+3', label: '2+3' },
      'meter-64': { pulses: '3+3', label: '3+3' },
      'meter-74': { pulses: '4+3', label: '4+3' },
      'meter-94': { pulses: '3+3+3', label: '3+3+3' },
      'meter-58': { pulses: '2+3', label: '2+3' },
      'meter-68': { pulses: '3+3', label: '3+3' },
      'meter-78': { pulses: '2+2+3', label: '2+2+3' },
      'meter-78-322': { pulses: '3+2+2', label: '3+2+2' },
      'meter-78-232': { pulses: '2+3+2', label: '2+3+2' },
      'meter-98': { pulses: '3+3+3', label: '3+3+3' },
      'meter-98-2223': { pulses: '2+2+2+3', label: '2+2+2+3' },
      'meter-118': { pulses: '3+3+3+2', label: '3+3+3+2' },
      'meter-128': { pulses: '3+3+3+3', label: '3+3+3+3' },
      'meter-138': { pulses: '3+3+3+4', label: '3+3+3+4' },
      'meter-158': { pulses: '3+3+3+3+3', label: '3+3+3+3+3' },
      'meter-516': { pulses: '2+3', label: '2+3' },
      'meter-716': { pulses: '2+2+3', label: '2+2+3' },
      'meter-916': { pulses: '3+3+3', label: '3+3+3' },
      'meter-1116': { pulses: '3+3+3+2', label: '3+3+3+2' },
      'meter-1316': { pulses: '3+3+3+4', label: '3+3+3+4' },
      'meter-1516': { pulses: '4+4+4+3', label: '4+4+4+3' },
      'meter-1716': { pulses: '4+4+4+5', label: '4+4+4+5' },
    };
    for (const [id, expected] of Object.entries(expectations)) {
      const meter = getBuiltinMeter(id)!;
      expect(meter.groups.map((group) => group / meter.subdivision).join('+'), id).toBe(expected.pulses);
      expect(meter.metricLabel, id).toBe(expected.label);
      // The first step is the downbeat, later group starts are group accents, everything else ghost.
      const starts = new Set<number>();
      let cursor = 0;
      for (const group of meter.groups) {
        starts.add(cursor);
        cursor += group;
      }
      meter.accentsByStep.forEach((accent, step) => {
        if (step === 0) expect(accent, `${id}@0`).toBe('downbeat');
        else if (starts.has(step)) expect(accent, `${id}@${step}`).toBe('group');
        else expect(accent, `${id}@${step}`).toBe('ghost');
      });
    }
    const poly = getBuiltinMeter('meter-poly-34')!;
    expect(poly.metricLabel).toBe('3:4');
    expect(poly.polyrhythm?.lcm).toBe(12);
    expect(poly.accentsByStep[0]).toBe('apex');
  });

  it('computes seconds from BPM, beat unit and subdivision for every family', () => {
    const m44 = getBuiltinMeter('meter-44')!;
    expect(stepDurationSeconds(m44, 120)).toBeCloseTo(0.125, 10);
    expect(cycleDurationSeconds(m44, 120)).toBeCloseTo(2, 10);
    // Every built-in meter is a 6-tick (16th-note) grid, so one cell is always 1/8 s at 120 BPM.
    for (const meter of BUILTIN_METERS) expect(stepTicks(meter), meter.id).toBe(6);
    const m78 = getBuiltinMeter('meter-78')!;
    expect(cycleQuarterBeats(m78)).toBe(3.5);
    expect(cycleDurationSeconds(m78, 120)).toBeCloseTo(1.75, 10);
    const m54 = getBuiltinMeter('meter-54')!;
    expect(cycleQuarterBeats(m54)).toBe(5);
    expect(cycleDurationSeconds(m54, 120)).toBeCloseTo(2.5, 10);
    const m118 = getBuiltinMeter('meter-118')!;
    expect(cycleQuarterBeats(m118)).toBe(5.5);
    expect(cycleDurationSeconds(m118, 120)).toBeCloseTo(2.75, 10);
    const m1716 = getBuiltinMeter('meter-1716')!;
    expect(cycleQuarterBeats(m1716)).toBe(4.25);
    expect(cycleDurationSeconds(m1716, 60)).toBeCloseTo(4.25, 10);
    const m128 = getBuiltinMeter('meter-128')!;
    expect(cycleQuarterBeats(m128)).toBe(6);
    expect(cycleDurationSeconds(m128, 60)).toBeCloseTo(6, 10);
  });

  it('applies swing as exact 24-PPQN tick delays only on 6-tick grids', () => {
    const m44 = getBuiltinMeter('meter-44')!;
    const swung = { swingTicks: 2 };
    expect(effectiveSwingTicks(m44, swung)).toBe(2);
    expect(stepStartTicks(m44, swung, 0)).toBe(0);
    expect(stepStartTicks(m44, swung, 1)).toBe(8); // 6 + 2 ticks
    expect(stepStartTicks(m44, swung, 2)).toBe(12);
    expect(stepStartTicks(m44, swung, 3)).toBe(20);
    expect(stepStartTicks(m44, swung, 16)).toBe(96); // cycle length unchanged
    // 8th-note pulses without subdivision are 12-tick steps: swing does not apply.
    const eighthPulse = parseMeterDraft({ name: '8th pulse', beatUnit: 8, subdivision: 1, groupsText: '4+4' }).meter!;
    expect(stepTicks(eighthPulse)).toBe(12);
    expect(effectiveSwingTicks(eighthPulse, swung)).toBe(0);
    expect(stepStartTicks(eighthPulse, swung, 1)).toBe(12);
  });
});

describe('polyrhythms', () => {
  it('uses lcm(A, B) pulses per cycle with deterministic apex steps', () => {
    const meter = getBuiltinMeter('meter-poly-34')!;
    expect(validateMeter(meter)).toEqual([]);
    expect(meter.polyrhythm).toMatchObject({
      a: 3,
      b: 4,
      lcm: 12,
      aPulseSteps: [0, 4, 8],
      bPulseSteps: [0, 3, 6, 9],
      apexSteps: [0],
    });
    expect(meter.stepsPerCycle).toBe(12);
    expect(meter.groups).toEqual([4, 4, 4]);
  });

  it('generates consistent meters and grooves for every curated ratio', () => {
    for (const option of RATIO_OPTIONS) {
      expect(lcm(option.a, option.b)).toBe(option.lcm);
      const meter = makePolyrhythmMeter(option.a, option.b);
      expect(validateMeter(meter), `${option.a}:${option.b}`).toEqual([]);
      expect(meter.stepsPerCycle).toBe(option.lcm);
      expect(meter.groups.reduce((a, b) => a + b, 0)).toBe(option.lcm);
      expect(meter.polyrhythm?.apexSteps[0]).toBe(0);
      const expectedApex = meter.polyrhythm!.aPulseSteps.filter((step) => meter.polyrhythm!.bPulseSteps.includes(step));
      expect(meter.polyrhythm?.apexSteps).toEqual(expectedApex);
      const groove = makePolyrhythmGroove(meter);
      expect(validateGroove(groove, meter), `${option.a}:${option.b}`).toEqual([]);
      expect(stepsWithLane(groove, 'kick')).toEqual(meter.polyrhythm!.aPulseSteps);
      expect(stepsWithLane(groove, 'cymbal')).toEqual(meter.polyrhythm!.apexSteps);
      // B-layer hits that are not coincidences become snare hits.
      const expectedSnare = meter.polyrhythm!.bPulseSteps.filter(
        (step) => !meter.polyrhythm!.aPulseSteps.includes(step),
      );
      expect(stepsWithLane(groove, 'snare')).toEqual(expectedSnare);
      expect(Number.isInteger(stepTicks(meter))).toBe(true);
      // Polyrhythm grooves only use the Western accent grammar.
      for (const accent of meter.accentsByStep) expect(ACCENTS).toContain(accent);
      for (const hits of groove.hitsByStep) for (const hit of hits) expect(ACCENTS).toContain(hit.accent);
    }
  });

  it('handles non-coprime A:B ratios with multiple coincidences', () => {
    const meter = makePolyrhythmMeter(2, 4);
    expect(meter.polyrhythm?.lcm).toBe(4);
    expect(meter.polyrhythm?.aPulseSteps).toEqual([0, 2]);
    expect(meter.polyrhythm?.bPulseSteps).toEqual([0, 1, 2, 3]);
    expect(meter.polyrhythm?.apexSteps).toEqual([0, 2]);
    expect(validateMeter(meter)).toEqual([]);
  });

  it('rejects unsupported ratios and invalid polyrhythm metadata', () => {
    expect(isRatioAllowed(3, 4)).toBe(true);
    expect(isRatioAllowed(8, 7)).toBe(false);
    expect(isRatioAllowed(1, 4)).toBe(false);
    expect(() => makePolyrhythmMeter(8, 7)).toThrow();
    const broken = cloneMeter(getBuiltinMeter('meter-poly-34')!);
    broken.polyrhythm!.apexSteps = [0, 6];
    expect(validateMeter(broken).join(' ')).toContain('apexSteps');
    broken.stepsPerCycle = 11;
    expect(validateMeter(broken).length).toBeGreaterThan(0);
  });

  it('chooses whole-tick subdivisions for generated ratios', () => {
    for (const [a, b] of [[3, 4], [4, 5], [5, 4], [3, 5], [5, 6], [2, 3], [7, 4]]) {
      const total = lcm(a, b);
      const subdivision = choosePolySubdivision(total);
      expect(total % subdivision).toBe(0);
      expect((24 * 4) / (4 * subdivision) % 1).toBe(0);
    }
  });
});

describe('groove library accuracy (fusion & prog)', () => {
  // Every groove's kick positions and backbeat / ghost snare positions, so the authored library is pinned exactly.
  const anchors: Record<string, { kick: number[]; backbeat: number[]; ghostSnare?: number[] }> = {
    'fusion-44-pocket': { kick: [0, 6, 10], backbeat: [4, 12], ghostSnare: [7, 9, 15] },
    'prog-44-drive': { kick: [0, 6, 12], backbeat: [4, 12] },
    'prog-44-half-time': { kick: [0, 6, 10], backbeat: [8], ghostSnare: [3, 11, 15] },
    'prog-34-waltz': { kick: [0, 8, 10], backbeat: [4], ghostSnare: [7, 11] },
    'prog-24-drive': { kick: [0, 3, 6], backbeat: [4], ghostSnare: [7] },
    'prog-54-drive-32': { kick: [0, 8, 12], backbeat: [4, 16], ghostSnare: [11] },
    'fusion-54-sync-32': { kick: [0, 6, 12, 18], backbeat: [4, 16], ghostSnare: [11] },
    'fusion-54-turn-23': { kick: [0, 8, 14], backbeat: [4, 16], ghostSnare: [7, 11, 19] },
    'prog-64-gallop': { kick: [0, 8, 12, 20], backbeat: [4, 16], ghostSnare: [7, 11, 19, 23] },
    'prog-74-drive': { kick: [0, 8, 16, 22], backbeat: [4, 20], ghostSnare: [15, 27] },
    'prog-94-cinematic': { kick: [0, 8, 12, 20, 24, 32], backbeat: [4, 16, 28], ghostSnare: [11, 23, 35] },
    'prog-58-rush-23': { kick: [0, 4, 7], backbeat: [2, 6], ghostSnare: [9] },
    'fusion-58-lift-32': { kick: [0, 6, 8], backbeat: [4], ghostSnare: [3, 9] },
    'prog-68-drive': { kick: [0, 4, 6, 10], backbeat: [6], ghostSnare: [3, 9, 11] },
    'prog-78-drive': { kick: [0, 6, 8], backbeat: [4, 12] },
    'fusion-78-linear': { kick: [0, 3, 8, 10], backbeat: [4, 12], ghostSnare: [7, 13] },
    'prog-78-limp-322': { kick: [0, 6, 10], backbeat: [4, 12], ghostSnare: [3, 9, 13] },
    'fusion-78-shift-232': { kick: [0, 4, 8, 10], backbeat: [6, 12], ghostSnare: [3, 13] },
    'prog-98-drive': { kick: [0, 6, 12, 14], backbeat: [4, 10, 16], ghostSnare: [11, 17] },
    'fusion-98-2223': { kick: [0, 4, 8, 12, 16], backbeat: [2, 6, 10, 14], ghostSnare: [17] },
    'prog-118-drive': { kick: [0, 6, 12, 18], backbeat: [4, 10, 16, 20] },
    'fusion-118-shift': { kick: [0, 8, 12, 18], backbeat: [4, 14, 20], ghostSnare: [7, 13, 21] },
    'prog-128-slow-burn': { kick: [0, 10, 12, 22], backbeat: [6, 18], ghostSnare: [7, 15, 23] },
    'prog-138-drive': { kick: [0, 6, 12, 18, 24], backbeat: [4, 10, 16, 22], ghostSnare: [21, 25] },
    'fusion-138-shift': { kick: [0, 8, 12, 18, 22], backbeat: [4, 14, 24], ghostSnare: [7, 17, 25] },
    'prog-158-cascade': { kick: [0, 12, 18, 26], backbeat: [6, 24], ghostSnare: [11, 17, 29] },
    'prog-516-burst': { kick: [0, 2, 4], backbeat: [3], ghostSnare: [1] },
    'prog-716-riff': { kick: [0, 2, 4], backbeat: [6], ghostSnare: [3] },
    'prog-916-odd': { kick: [0, 3, 6], backbeat: [2, 5, 8], ghostSnare: [4, 7] },
    'prog-1116-riff': { kick: [0, 3, 6, 8, 9], backbeat: [2, 5, 10], ghostSnare: [4, 7] },
    'prog-1316-riff': { kick: [0, 3, 6, 9, 12], backbeat: [2, 5, 8, 11], ghostSnare: [10] },
    'prog-1516-drive': { kick: [0, 4, 8, 12, 14], backbeat: [2, 10, 14], ghostSnare: [6] },
    'prog-1716-riff': { kick: [0, 4, 8, 12, 16], backbeat: [2, 6, 10, 14], ghostSnare: [15] },
    'poly-34-pocket': { kick: [0, 4, 8], backbeat: [3, 6, 9] },
  };

  it('validates every built-in groove against its meter and ships at least one groove per meter', () => {
    expect(BUILTIN_GROOVES).toHaveLength(34);
    for (const groove of BUILTIN_GROOVES) {
      const meter = getBuiltinMeter(groove.meterId)!;
      expect(meter, groove.id).toBeDefined();
      expect(validateGroove(groove, meter), groove.id).toEqual([]);
      expect(groove.hitsByStep).toHaveLength(meter.stepsPerCycle);
      expect(groove.bpm).toBeGreaterThanOrEqual(groove.bpmRange[0]);
      expect(groove.bpm).toBeLessThanOrEqual(groove.bpmRange[1]);
      expect(groove.counting.length, groove.id).toBeGreaterThan(20);
      expect(groove.description.length, groove.id).toBeGreaterThan(40);
      expect(groove.builtin, groove.id).toBe(true);
    }
    for (const meter of BUILTIN_METERS) {
      expect(getBuiltinGroovesForMeter(meter.id).length, meter.id).toBeGreaterThan(0);
    }
    expect(Object.keys(anchors).sort()).toEqual(BUILTIN_GROOVES.map((groove) => groove.id).sort());
    expect(new Set(BUILTIN_GROOVES.map((groove) => groove.id)).size).toBe(BUILTIN_GROOVES.length);
  });

  it('pins the kick, backbeat-snare and ghost-snare anchors of every built-in groove', () => {
    for (const [id, expected] of Object.entries(anchors)) {
      const groove = getBuiltinGroove(id)!;
      expect(stepsWithLane(groove, 'kick'), `${id} kick`).toEqual(expected.kick);
      const backbeats = stepsWithLane(groove, 'snare').filter((step) => accentAt(groove, step, 'snare') === 'backbeat');
      expect(backbeats, `${id} backbeats`).toEqual(expected.backbeat);
      const ghosts = stepsWithLane(groove, 'snare').filter((step) => accentAt(groove, step, 'snare') === 'ghost');
      expect(ghosts, `${id} ghost snares`).toEqual(expected.ghostSnare ?? []);
      // Step 1 of every groove is an apex/downbeat kick anchor (the 3:4 etude marks the coincidence as apex).
      expect(accentAt(groove, 0, 'kick'), `${id} downbeat`).toBe(id === 'poly-34-pocket' ? 'apex' : 'downbeat');
    }
  });

  it('opens every groove with a short choked crash accent and never chokes an open hat early', () => {
    for (const groove of BUILTIN_GROOVES) {
      const opening = hitsAt(groove, 0, 'cymbal');
      expect(opening, groove.id).toHaveLength(1);
      expect(opening[0].accent, groove.id).toBe('apex');
      // A simple, short accent: the dedicated choke voice, never a ringing crash cymbal.
      expect(opening[0].variant, groove.id).toBe('crashChoke');
      for (let step = 0; step < groove.hitsByStep.length; step += 1) {
        const hat = hitsAt(groove, step, 'hat')[0];
        if (!hat || hat.variant !== 'hatOpen') continue;
        // Any hat on the very next 16th would choke the open hat early.
        expect(hitsAt(groove, (step + 1) % groove.hitsByStep.length, 'hat'), `${groove.id} open hat at ${step}`).toEqual([]);
      }
    }
  });

  it('flagship grooves: 4/4 fusion pocket, prog 3+3+2 hemiola and half-time feel', () => {
    const fusion = getBuiltinGroove('fusion-44-pocket')!;
    expect(fusion.lanes).toEqual(['kick', 'snare', 'hat', 'cymbal']);
    expect(stepsWithLane(fusion, 'hat').filter((step) => accentAt(fusion, step, 'hat') === 'ghost')).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
    expect(stepsWithLane(fusion, 'hat').filter((step) => accentAt(fusion, step, 'hat') !== 'ghost')).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(hitsAt(fusion, 8, 'cymbal')[0].variant).toBe('rideBell');
    expect(fusion.swingTicks).toBe(0);

    const prog = getBuiltinGroove('prog-44-drive')!;
    // 3+3+2 hemiola across the 8ths: kick on eighth positions 0, 3 and 6 → cells 0, 6, 12.
    expect(stepsWithLane(prog, 'kick')).toEqual([0, 6, 12]);
    expect(stepsWithLane(prog, 'toms')).toEqual([14, 15]);
    expect(hitsAt(prog, 14, 'toms')[0].variant).toBe('lowTom');
    expect(hitsAt(prog, 15, 'toms')[0].variant).toBe('highTom');
    expect(prog.lanes).toContain('toms');

    const half = getBuiltinGroove('prog-44-half-time')!;
    expect(stepsWithLane(half, 'snare').filter((step) => accentAt(half, step, 'snare') === 'backbeat')).toEqual([8]);
    expect(stepsWithLane(half, 'toms')).toEqual([14]);
  });

  it('odd-meter grooves keep their kick and backbeat anchors aligned to each authored grouping', () => {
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
    // 5/4 3+2: groups start on pulses 1 and 4 (cells 0 and 12).
    expect(groupStarts('meter-54')).toEqual([0, 12]);
    const fiveDrive = getBuiltinGroove('prog-54-drive-32')!;
    expect(stepsWithLane(fiveDrive, 'kick')).toEqual(expect.arrayContaining([0, 12]));
    expect(hitsAt(fiveDrive, 14, 'hat')[0].variant).toBe('hatOpen');
    expect(hitsAt(fiveDrive, 16, 'hat')[0].variant).toBe('hatClosed'); // chokes the open hat on pulse 5
    // 5/4 2+3: groups start on pulses 1 and 3 (cells 0 and 8).
    expect(groupStarts('meter-54-23')).toEqual([0, 8]);
    const fiveTurn = getBuiltinGroove('fusion-54-turn-23')!;
    expect(stepsWithLane(fiveTurn, 'kick')).toEqual(expect.arrayContaining([0, 8]));
    // 7/8 variants: every group start is articulated by a kick or snare.
    for (const [meterId, expected] of [
      ['meter-78', [0, 4, 8]],
      ['meter-78-322', [0, 6, 10]],
      ['meter-78-232', [0, 4, 10]],
    ] as const) {
      expect(groupStarts(meterId), meterId).toEqual([...expected]);
      for (const groove of getBuiltinGroovesForMeter(meterId)) {
        const anchored = stepsWithLane(groove, 'kick').concat(stepsWithLane(groove, 'snare'));
        for (const start of expected) expect(anchored, `${groove.id} group start ${start}`).toContain(start);
      }
    }
    // 7/8 drive: hats cover all seven eighth pulses; the open hat on pulse 6 is choked by the closed hat on pulse 7.
    const sevenDrive = getBuiltinGroove('prog-78-drive')!;
    expect(stepsWithLane(sevenDrive, 'hat').filter((step) => accentAt(sevenDrive, step, 'hat') !== 'ghost')).toEqual([0, 2, 4, 6, 8, 10, 12]);
    expect(hitsAt(sevenDrive, 10, 'hat')[0].variant).toBe('hatOpen');
    expect(hitsAt(sevenDrive, 12, 'hat')[0].variant).toBe('hatClosed');
    // 9/8 3+3+3: each group runs kick–snare with kick on group starts (pulses 1, 4, 7).
    expect(groupStarts('meter-98')).toEqual([0, 6, 12]);
    const nineDrive = getBuiltinGroove('prog-98-drive')!;
    expect(stepsWithLane(nineDrive, 'kick')).toEqual([0, 6, 12, 14]);
    expect(stepsWithLane(nineDrive, 'snare')).toEqual([4, 10, 11, 16, 17]);
    // 11/8 3+3+3+2: kick on every group start (pulses 1, 4, 7, 10); snare closes every group (3, 6, 9, 11).
    expect(groupStarts('meter-118')).toEqual([0, 6, 12, 18]);
    const eleven = getBuiltinGroove('prog-118-drive')!;
    expect(stepsWithLane(eleven, 'kick')).toEqual([0, 6, 12, 18]);
    expect(stepsWithLane(eleven, 'snare').filter((step) => accentAt(eleven, step, 'snare') === 'backbeat')).toEqual([4, 10, 16, 20]);
    // 13/8 3+3+3+4 and 15/8 as five dotted-quarter beats.
    expect(groupStarts('meter-138')).toEqual([0, 6, 12, 18]);
    expect(groupStarts('meter-158')).toEqual([0, 6, 12, 18, 24]);
    const cascade = getBuiltinGroove('prog-158-cascade')!;
    expect(stepsWithLane(cascade, 'hat').filter((step) => accentAt(cascade, step, 'hat') !== 'ghost')).toHaveLength(15);
  });

  it('16th-note pulse grooves keep clean 24-PPQN grids and stay inside the 48-step limit', () => {
    const cases: Array<[string, number]> = [
      ['meter-516', 5], ['meter-716', 7], ['meter-916', 9],
      ['meter-1116', 11], ['meter-1316', 13], ['meter-1516', 15], ['meter-1716', 17],
    ];
    for (const [id, expectedSteps] of cases) {
      const meter = getBuiltinMeter(id)!;
      expect(meter.beatUnit, id).toBe(16);
      expect(meter.subdivision, id).toBe(1);
      expect(stepTicks(meter), id).toBe(6);
      expect(meter.stepsPerCycle, id).toBe(expectedSteps);
      expect(meter.stepsPerCycle, id).toBeLessThanOrEqual(48);
      for (const groove of getBuiltinGroovesForMeter(id)) expect(validateGroove(groove, meter), groove.id).toEqual([]);
    }
    const seventeen = getBuiltinGroove('prog-1716-riff')!;
    expect(stepsWithLane(seventeen, 'kick')).toEqual([0, 4, 8, 12, 16]);
    expect(seventeen.hitsByStep).toHaveLength(17);
  });

  it('3:4 groove puts the 3-layer on kick and the 4-layer on snare with apex at step 0', () => {
    const meter = getBuiltinMeter('meter-poly-34')!;
    const groove = getBuiltinGroove('poly-34-pocket')!;
    expect(stepsWithLane(groove, 'kick')).toEqual([0, 4, 8]);
    expect(stepsWithLane(groove, 'snare')).toEqual([3, 6, 9]);
    expect(stepsWithLane(groove, 'cymbal')).toEqual([0]);
    expect(hitsAt(groove, 0, 'cymbal')[0].variant).toBe('crashChoke');
    expect(accentAt(groove, 0, 'kick')).toBe('apex');
    expect(accentAt(groove, 0, 'cymbal')).toBe('apex');
    expect(stepsWithLane(groove, 'snare').every((step) => accentAt(groove, step, 'snare') === 'backbeat')).toBe(true);
    expect(meter.polyrhythm?.aPulseSteps).toEqual([0, 4, 8]);
    expect(meter.polyrhythm?.bPulseSteps).toEqual([0, 3, 6, 9]);
    // The 3-pulse layer (quarter notes) and 4-pulse layer (dotted 8ths) are visibly different.
    expect(meter.accentsByStep[3]).toBe('backbeat');
    expect(meter.accentsByStep[4]).toBe('group');
  });

  it('all built-in grooves are immutable authoring copies', () => {
    for (const groove of allBuiltins()) {
      const copy = cloneGroove(groove);
      copy.hitsByStep[0] = [];
      expect(groove.hitsByStep[0]).not.toEqual([]);
      expect(validateGroove(groove, getBuiltinMeter(groove.meterId)!)).toEqual([]);
    }
  });

  it('keeps one hit per lane per step and resolves every hit voice in every drum kit', () => {
    for (const groove of allBuiltins()) {
      for (const step of groove.hitsByStep) {
        const lanes = step.map((hit) => hit.lane);
        expect(new Set(lanes).size).toBe(lanes.length);
        for (const hit of step) {
          expect(isDrumVoice(hit.variant), `${groove.id}: ${hit.variant}`).toBe(true);
          for (const kit of Object.values(SAMPLE_KITS)) {
            const variantId = kit.samples[hit.variant];
            const variant = SAMPLE_VARIANTS[variantId];
            expect(variant, `${kit.id}/${hit.variant}`).toBeDefined();
            expect(variant.lane, `${kit.id}/${hit.variant}`).toBe(hit.lane);
          }
          expect(ACCENTS).toContain(hit.accent);
        }
      }
      for (const lane of groove.lanes) expect(LANE_IDS).toContain(lane);
    }
  });
});

describe('accent grammar', () => {
  it('defines all six accents plus the neutral articulation used by Flat mode', () => {
    expect(ACCENTS).toEqual(['downbeat', 'backbeat', 'group', 'apex', 'offbeat', 'ghost']);
    expect(ACCENT_LABELS).toEqual({
      downbeat: 'Downbeat',
      backbeat: 'Backbeat',
      group: 'Group',
      apex: 'Apex',
      offbeat: 'Offbeat',
      ghost: 'Ghost',
    });
    for (const accent of ACCENTS) {
      expect(ARTICULATIONS[accent]).toBeDefined();
      expect(ACCENT_LABELS[accent]).toBeTruthy();
    }
    expect(ARTICULATIONS.neutral).toBeDefined();
    // The grid uses plain single-letter codes so accents read as notation, not decoration.
    expect(ACCENTS.map((accent) => ARTICULATIONS[accent].glyph)).toEqual(['D', 'B', 'G', 'A', 'O', 'g']);
    expect(ARTICULATIONS.downbeat.label).toBe('Downbeat');
    expect(ARTICULATIONS.offbeat.label).toBe('Offbeat');
  });

  it('changes gain, velocity layer, pitch, filter and decay for every accent pair (never gain alone)', () => {
    const all = [...ACCENTS, 'neutral'] as const;
    for (const left of all) {
      for (const right of all) {
        if (left === right) continue;
        const a = ARTICULATIONS[left];
        const b = ARTICULATIONS[right];
        const nonGainChanges = [
          a.voice !== b.voice,
          a.velocity !== b.velocity,
          a.playbackRate !== b.playbackRate,
          a.decayScale !== b.decayScale,
          a.pitchEnv.start !== b.pitchEnv.start || a.pitchEnv.end !== b.pitchEnv.end || a.pitchEnv.time !== b.pitchEnv.time,
          a.filter.type !== b.filter.type ||
            a.filter.startHz !== b.filter.startHz ||
            a.filter.endHz !== b.filter.endHz ||
            a.filter.q !== b.filter.q ||
            a.filter.time !== b.filter.time,
          a.attack !== b.attack,
        ];
        // Each accent pair differs in multiple synthesis dimensions, not just loudness.
        expect(nonGainChanges.filter(Boolean).length, `${left} vs ${right}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('uses gain, pitch envelope, filter sweep and decay envelope values that are all finite and realistic', () => {
    for (const spec of Object.values(ARTICULATIONS)) {
      expect(spec.gain).toBeGreaterThan(0);
      expect(spec.gain).toBeLessThanOrEqual(1);
      expect(spec.velocity).toBeGreaterThanOrEqual(1);
      expect(spec.velocity).toBeLessThanOrEqual(127);
      expect(spec.playbackRate).toBeGreaterThan(0.5);
      expect(spec.playbackRate).toBeLessThan(2);
      expect(spec.pitchEnv.start).toBeGreaterThan(0.5);
      expect(spec.pitchEnv.end).toBeGreaterThan(0.5);
      expect(spec.filter.startHz).toBeGreaterThan(0);
      expect(spec.filter.endHz).toBeGreaterThan(0);
      expect(spec.decayScale).toBeGreaterThan(0);
      expect(spec.decayScale).toBeLessThanOrEqual(1);
    }
    // The named accents have distinct gain values.
    const gains = ACCENTS.map((accent) => ARTICULATIONS[accent].gain);
    expect(new Set(gains).size).toBe(ACCENTS.length);
  });
});

describe('step resolution: full / flat / apex and density', () => {
  const m44 = () => getBuiltinMeter('meter-44')!;
  const fusion = () => getBuiltinGroove('fusion-44-pocket')!;

  it('gates only ghost/fill hits deterministically as density moves from 0 to 100', () => {
    const meter = m44();
    const groove = fusion();
    for (let step = 0; step < meter.stepsPerCycle; step += 1) {
      for (const hit of groove.hitsByStep[step]) {
        const resolvedAt = (density: number) =>
          resolveHitsForStep(meter, groove, step, 'authentic', density).find((candidate) => candidate.lane === hit.lane)!;
        if (hit.accent !== 'ghost') {
          for (const density of [0, 25, 50, 75, 100]) {
            expect(resolvedAt(density).included, `structural hit at ${step} density ${density}`).toBe(true);
          }
        } else {
          expect(resolvedAt(0).included, `ghost at ${step} density 0`).toBe(false);
          expect(resolvedAt(100).included, `ghost at ${step} density 100`).toBe(true);
          const rank = deterministicFillRank(step, hit, meter.id);
          expect(rank).toBeGreaterThanOrEqual(1);
          expect(rank).toBeLessThanOrEqual(100);
          if (rank > 50) expect(resolvedAt(49).included).toBe(false);
          if (rank <= 50) expect(resolvedAt(50).included).toBe(true);
        }
      }
    }
    // The same call is deterministic (no RNG) and equal by value.
    expect(resolveHitsForStep(meter, groove, 5, 'authentic', 60)).toEqual(resolveHitsForStep(meter, groove, 5, 'authentic', 60));
  });

  it('never gates structural hits even at density 0', () => {
    const groove = getBuiltinGroove('poly-34-pocket')!;
    const meter = getBuiltinMeter('meter-poly-34')!;
    for (const density of [0, 1, 20, 50, 100]) {
      const includedCount = stepsWithLane(groove, 'kick').filter((step) =>
        resolveHitsForStep(meter, groove, step, 'authentic', density).some((hit) => hit.lane === 'kick' && hit.included),
      ).length;
      expect(includedCount).toBe(3);
    }
  });

  it('flattens every hit to neutral articulation but keeps groove and fill gating intact', () => {
    const meter = m44();
    const groove = fusion();
    const resolved = resolveHitsForStep(meter, groove, 0, 'flat', 60);
    expect(resolved.every((hit) => hit.articulation === 'neutral')).toBe(true);
    expect(resolved.every((hit) => hit.included)).toBe(true);
    for (let step = 0; step < meter.stepsPerCycle; step += 1) {
      const authentic = resolveHitsForStep(meter, groove, step, 'authentic', 60);
      const flat = resolveHitsForStep(meter, groove, step, 'flat', 60);
      expect(flat.map((hit) => `${hit.lane}:${hit.included}`)).toEqual(authentic.map((hit) => `${hit.lane}:${hit.included}`));
      expect(flat.every((hit) => hit.articulation === 'neutral')).toBe(true);
    }
  });

  it('apex mode keeps full accents only on apex-tier hits and softens everything else', () => {
    const meter = m44();
    const groove = fusion();
    const atZero = resolveHitsForStep(meter, groove, 0, 'apex', 60).find((hit) => hit.lane === 'kick')!;
    expect(atZero.isApexTier).toBe(true);
    expect(atZero.articulation).toBe('downbeat');
    const crash = resolveHitsForStep(meter, groove, 0, 'apex', 60).find((hit) => hit.lane === 'cymbal')!;
    expect(crash.articulation).toBe('apex');
    const snare = resolveHitsForStep(meter, groove, 4, 'apex', 60).find((hit) => hit.lane === 'snare')!;
    expect(snare.isApexTier).toBe(false);
    expect(snare.articulation).toBe('ghost');
    expect(snare.included).toBe(true);
    const kick = resolveHitsForStep(meter, groove, 10, 'apex', 60).find((hit) => hit.lane === 'kick')!;
    expect(kick.articulation).toBe('ghost');
    expect(kick.included).toBe(true);
    // Ghost-note hits keep ghost articulation in apex mode; density controls whether they sound at all.
    const ghostSnare = resolveHitsForStep(meter, groove, 7, 'apex', 100).find((hit) => hit.lane === 'snare')!;
    expect(ghostSnare.articulation).toBe('ghost');
    expect(ghostSnare.included).toBe(true);
    expect(ghostSnare.isFill).toBe(true);

    const polyMeter = getBuiltinMeter('meter-poly-34')!;
    const polyGroove = getBuiltinGroove('poly-34-pocket')!;
    const apexKick = resolveHitsForStep(polyMeter, polyGroove, 0, 'apex', 55).find((hit) => hit.lane === 'kick')!;
    expect(apexKick.articulation).toBe('apex');
    const groupKick = resolveHitsForStep(polyMeter, polyGroove, 4, 'apex', 55).find((hit) => hit.lane === 'kick')!;
    expect(groupKick.articulation).toBe('ghost');
  });

  it('cycles cells through empty and all six accents in order', () => {
    let current: string | null = null;
    const seen: Array<string | null> = [];
    for (let i = 0; i < 7; i += 1) {
      seen.push(current);
      current = nextCellAccent(current as never) as string | null;
    }
    expect(seen).toEqual([null, 'downbeat', 'backbeat', 'group', 'apex', 'offbeat', 'ghost']);
    expect(current).toBeNull();
  });
});

describe('meter & group editor', () => {
  it('builds a valid custom meter from grid-step groups and validates the tick resolution', () => {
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
    expect(validateGroove(groove, meter)).toEqual([]);
    expect(stepsWithLane(groove, 'kick')).toEqual([0, 6, 12]);
    expect(stepsWithLane(groove, 'snare').filter((step) => accentAt(groove, step, 'snare') === 'backbeat')).toEqual([2, 8, 14]);
  });

  it('rejects malformed group sums, partial pulses and non-whole 24-PPQN ticks', () => {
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
    const zero = parseMeterDraft({ name: 'Zero', beatUnit: 4, subdivision: 4, groupsText: '0+4' });
    expect(zero.meter).toBeUndefined();
  });

  it('accepts the documented 5/4 12+8 grouping and 4/4 4+4+4+4 grouping', () => {
    const five = parseMeterDraft({ name: '5/4', beatUnit: 4, subdivision: 4, groupsText: '12+8' });
    expect(five.errors).toEqual([]);
    expect(five.meter!.groups).toEqual([12, 8]);
    expect(five.meter!.metricLabel).toBe('3+2');
    const four = parseMeterDraft({ name: '4/4', beatUnit: 4, subdivision: 4, groupsText: '4+4+4+4' });
    expect(four.errors).toEqual([]);
    expect(four.meter!.stepsPerCycle).toBe(16);
    expect(four.meter!.metricLabel).toBe('1+1+1+1');
  });
});

describe('multi-kit sample manifest and bundled assets', () => {
  const publicDir = path.resolve(process.cwd(), 'public');
  const expectedVoices = [
    'kick', 'snareCenter', 'snareCross', 'hatClosed', 'hatOpen', 'hatPedal', 'crash', 'crashChoke',
    'rideBell', 'highTom', 'lowTom', 'shaker', 'cowbell', 'claves',
  ];
  const kitDrumVoices = expectedVoices.filter((voice) => !['shaker', 'cowbell', 'claves'].includes(voice));

  it('ships five selectable drum kits, each mapping every canonical voice to real samples', () => {
    expect(Object.keys(SAMPLE_KITS)).toEqual(['studio', 'room', 'lofi', 'oh', 'punch']);
    expect(DEFAULT_KIT_ID).toBe('studio');
    expect([...DRUM_VOICES].sort()).toEqual([...expectedVoices].sort());
    expect(Object.keys(SAMPLE_VARIANTS)).toHaveLength(5 * kitDrumVoices.length + 3);
    const kits = Object.values(SAMPLE_KITS);
    expect(new Set(kits.map((kit) => kit.id)).size).toBe(kits.length);
    expect(new Set(kits.map((kit) => kit.name)).size).toBe(kits.length);
    for (const kit of kits) {
      expect(kit.name.length, kit.id).toBeGreaterThan(2);
      expect(kit.description.length, kit.id).toBeGreaterThan(20);
      expect(kit.reverbSend, kit.id).toBeGreaterThanOrEqual(0);
      expect(kit.reverbSend, kit.id).toBeLessThanOrEqual(0.2);
      expect(Object.keys(kit.samples).sort(), kit.id).toEqual([...expectedVoices].sort());
      for (const voice of expectedVoices) {
        const variant = SAMPLE_VARIANTS[kit.samples[voice]];
        expect(variant, `${kit.id}/${voice}`).toBeDefined();
        expect(variant.id, `${kit.id}/${voice}`).toBe(kit.samples[voice]);
        expect(variant.family, `${kit.id}/${voice}`).toContain('Virtuosity Drums');
        expect(variant.chokeGroup === 'hat', `${kit.id}/${voice}`).toBe(['hatClosed', 'hatOpen', 'hatPedal'].includes(voice));
        expect(variant.layers.length).toBeGreaterThanOrEqual(1);
        for (const layer of variant.layers) {
          expect(layer.length).toBeGreaterThanOrEqual(1);
          for (const file of layer) {
            expect(file.file.startsWith('samples/kits/')).toBe(true);
            expect(file.file.startsWith('/')).toBe(false);
            expect(file.seconds).toBeGreaterThan(0.05);
            expect(file.seconds).toBeLessThan(2);
          }
        }
      }
      // Main voices have multiple velocity layers and round-robin takes.
      expect(SAMPLE_VARIANTS[kit.samples.kick].layers.length, kit.id).toBeGreaterThanOrEqual(3);
      expect(SAMPLE_VARIANTS[kit.samples.kick].layers[0].length, kit.id).toBeGreaterThanOrEqual(2);
      expect(SAMPLE_VARIANTS[kit.samples.snareCenter].layers.length, kit.id).toBeGreaterThanOrEqual(3);
      expect(SAMPLE_VARIANTS[kit.samples.snareCross].layers.length, kit.id).toBeGreaterThanOrEqual(3);
      expect(SAMPLE_VARIANTS[kit.samples.hatClosed].layers.length, kit.id).toBeGreaterThanOrEqual(3);
    }
    // Every kit uses genuinely different recordings for every drum voice; percussion is shared.
    for (let i = 0; i < kits.length; i += 1) {
      for (let j = i + 1; j < kits.length; j += 1) {
        for (const voice of kitDrumVoices) {
          expect(kits[i].samples[voice], `${kits[i].id}/${kits[j].id}/${voice}`).not.toBe(kits[j].samples[voice]);
        }
        for (const voice of ['shaker', 'cowbell', 'claves']) {
          expect(kits[i].samples[voice], `${kits[i].id}/${kits[j].id}/${voice}`).toBe(kits[j].samples[voice]);
        }
      }
    }
    // The groove-opening accent is a genuinely short, choked crash in every kit (never a ringing cymbal).
    for (const kit of kits) {
      for (const layer of SAMPLE_VARIANTS[kit.samples.crashChoke].layers) {
        for (const file of layer) expect(file.seconds, `${kit.id} crashChoke`).toBeLessThanOrEqual(0.25);
      }
      for (const layer of SAMPLE_VARIANTS[kit.samples.kick].layers) {
        for (const file of layer) expect(file.seconds, `${kit.id} kick`).toBeLessThanOrEqual(0.6);
      }
    }
  });

  it('has every kit WAV bundled locally with valid headers, a compact footprint and no retired folders', () => {
    const seen = new Set<string>();
    let totalBytes = 0;
    for (const variant of Object.values(SAMPLE_VARIANTS)) {
      for (const layer of variant.layers) {
        for (const entry of layer) {
          if (seen.has(entry.file)) continue;
          seen.add(entry.file);
          const filePath = path.join(publicDir, entry.file);
          expect(fs.existsSync(filePath), entry.file).toBe(true);
          const stat = fs.statSync(filePath);
          expect(stat.size, entry.file).toBeGreaterThan(2000);
          const header = fs.readFileSync(filePath).subarray(0, 12);
          expect(header.toString('ascii', 0, 4), entry.file).toBe('RIFF');
          expect(header.toString('ascii', 8, 12), entry.file).toBe('WAVE');
          totalBytes += stat.size;
        }
      }
    }
    const onDisk: string[] = [];
    const walk = (directory: string): void => {
      for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
        const full = path.join(directory, item.name);
        if (item.isDirectory()) walk(full);
        else if (item.name.endsWith('.wav')) onDisk.push(full);
      }
    };
    walk(path.join(publicDir, 'samples', 'kits'));
    expect(seen.size).toBe(239);
    expect(onDisk).toHaveLength(seen.size);
    expect(totalBytes).toBeGreaterThan(8_000_000);
    expect(totalBytes).toBeLessThan(14_000_000);
    // Only the multi-kit folder ships; retired folders are gone.
    expect(fs.existsSync(path.join(publicDir, 'samples', 'kit'))).toBe(false);
    expect(fs.existsSync(path.join(publicDir, 'samples', 'tabla'))).toBe(false);
    const publicSamples = JSON.parse(fs.readFileSync(path.join(publicDir, 'samples', 'manifest.json'), 'utf8')) as {
      version: string;
      kits: Array<{ id: string }>;
      variants: unknown[];
    };
    expect(publicSamples.version).toBe(SAMPLE_KIT_VERSION);
    expect(publicSamples.kits.map((kit) => kit.id)).toEqual(Object.keys(SAMPLE_KITS));
    expect(publicSamples.variants).toHaveLength(Object.keys(SAMPLE_VARIANTS).length);
    expect(fs.existsSync(path.join(publicDir, 'icon.svg'))).toBe(true);
    const manifest = fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8');
    expect(manifest).toContain('"start_url": "./"');
    expect(manifest).not.toMatch(/"\/[A-Za-z]/);
  });

  it('keeps the product language Western and drum-focused across the shipped copy', () => {
    const files = [
      'index.html',
      'README.md',
      'package.json',
      'THIRD_PARTY_NOTICES.md',
      'public/manifest.webmanifest',
      'public/samples/manifest.json',
      'src/types.ts',
      'src/io.ts',
      'src/main.ts',
      'src/audio/engine.ts',
      'src/audio/presets.ts',
      'src/audio/sampleManifest.ts',
      'scripts/prepare_samples.py',
    ];
    const forbidden = /\b(tabla|tablas|teental|tintal|theka|bols?|khali|bayan|dayan|matras?|vibhagas?|aksak|mmiron|hindustani|carnatic|sargam)\b|\bSa\b|\bPa\b|Sa[–-]Pa/i;
    for (const relative of files) {
      const text = fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');
      const match = text.match(forbidden);
      expect(match, `${relative} contains ${match?.[0]}`).toBeNull();
    }
    const presets = fs.readFileSync(path.resolve(process.cwd(), 'src/audio/presets.ts'), 'utf8');
    expect(presets).not.toMatch(/['"](sam|khali)['"]/);
  });
});

describe('JSON persistence and project import/export', () => {
  it('round-trips the full studio state through serialize/parse (schema v3, no log)', () => {
    const studio = createDefaultStudioState();
    studio.groove = cloneGroove(getBuiltinGroove('poly-34-pocket')!);
    studio.meter = cloneMeter(getBuiltinMeter('meter-poly-34')!);
    studio.bpm = 96;
    studio.accentMode = 'apex';
    studio.density = 40;
    studio.drone.enabled = true;
    studio.kitId = 'room';
    const json = serializeProject(studio);
    const exported = JSON.parse(json) as Record<string, unknown>;
    expect(exported.schemaVersion).toBe(3);
    expect('practiceLog' in exported).toBe(false);
    const parsed = parseProjectFile(json);
    expect(parsed.studio.meter).toEqual(studio.meter);
    expect(parsed.studio.groove).toEqual(studio.groove);
    expect(parsed.studio.drone).toEqual(studio.drone);
    expect(parsed.studio.bpm).toBe(96);
    expect(parsed.studio.kitId).toBe('room');
    expect('practiceLog' in parsed).toBe(false);
  });

  it('keeps pristine built-in meters and grooves recognisable after a JSON round trip', () => {
    const studio = createDefaultStudioState();
    studio.meter = cloneMeter(getBuiltinMeter('meter-poly-34')!);
    studio.groove = cloneGroove(getBuiltinGroove('poly-34-pocket')!);
    studio.bpm = 96;
    const parsed = parseProjectFile(serializeProject(studio));
    expect(wasMeterCustomised(parsed.studio.meter)).toBe(false);
    expect(isGrooveEdited(parsed.studio.groove)).toBe(false);
    parsed.studio.bpm = 97;
    parsed.studio.groove.hitsByStep[0].pop();
    expect(isGrooveEdited(parsed.studio.groove)).toBe(true);
    parsed.studio.meter.name = 'Edited meter name';
    expect(wasMeterCustomised(parsed.studio.meter)).toBe(true);
  });

  it('round-trips custom meters, edited grooves, and generated polyrhythm meters', () => {
    const meter = makePolyrhythmMeter(4, 5);
    const groove = makePolyrhythmGroove(meter);
    groove.hitsByStep[0].push({ lane: 'perc', accent: 'ghost', variant: 'claves' });
    const lanesWithPerc: LaneId[] = [...groove.lanes, 'perc'];
    groove.lanes = lanesWithPerc.sort((a, b) => LANE_IDS.indexOf(a) - LANE_IDS.indexOf(b));
    const studio = {
      ...createDefaultStudioState(),
      meter,
      groove,
      bpm: 92,
      accentMode: 'flat' as const,
      density: 33,
    };
    const parsed = parseProjectFile(serializeProject(studio));
    expect(parsed.studio.meter).toEqual(meter);
    expect(parsed.studio.groove).toEqual(groove);
    expect(parsed.studio.bpm).toBe(92);
  });

  it('rejects malformed, hostile or retired files with useful errors', () => {
    expect(() => parseProjectFile('not json')).toThrow(/valid JSON/i);
    expect(() => parseProjectFile(JSON.stringify({ kind: 'something-else', schemaVersion: 3 }))).toThrow(/not a Polyrhythm/i);
    expect(() => parseProjectFile(JSON.stringify({ kind: 'polyrhythm-jam-project', schemaVersion: 99 }))).toThrow(/schema/i);
    const base = JSON.parse(serializeProject(createDefaultStudioState()));
    base.studio.meter.groups = [4, 4, 4];
    expect(() => parseProjectFile(JSON.stringify(base))).toThrow();
    const base2 = JSON.parse(serializeProject(createDefaultStudioState()));
    base2.studio.groove.hitsByStep[0][0].variant = 'evil.wav';
    expect(() => parseProjectFile(JSON.stringify(base2))).toThrow(/sample variant/i);
    const base3 = JSON.parse(serializeProject(createDefaultStudioState()));
    base3.studio.groove.hitsByStep.pop();
    expect(() => parseProjectFile(JSON.stringify(base3))).toThrow(/steps/);
    const base4 = JSON.parse(serializeProject(createDefaultStudioState()));
    base4.studio.bpm = 9999;
    expect(() => parseProjectFile(JSON.stringify(base4))).toThrow(/bpm/i);
    const base5 = JSON.parse(serializeProject(createDefaultStudioState()));
    base5.studio.drone.rootHz = -5;
    expect(() => parseProjectFile(JSON.stringify(base5))).toThrow(/rootHz/i);
    // Retired accent names from older builds are not accepted.
    const retiredGrooveAccent = JSON.parse(serializeProject(createDefaultStudioState()));
    retiredGrooveAccent.studio.groove.hitsByStep[4][0].accent = 'sam';
    expect(() => parseProjectFile(JSON.stringify(retiredGrooveAccent))).toThrow(/accent/i);
    const retiredMetricAccent = JSON.parse(serializeProject(createDefaultStudioState()));
    retiredMetricAccent.studio.meter.accentsByStep[0] = 'khali';
    expect(() => parseProjectFile(JSON.stringify(retiredMetricAccent))).toThrow(/accent/i);
    // Drum-kit selection: unknown kits are rejected, while files from before kit support get the default kit.
    const badKit = JSON.parse(serializeProject(createDefaultStudioState()));
    badKit.studio.kitId = 'not-a-kit';
    expect(() => parseProjectFile(JSON.stringify(badKit))).toThrow(/kit/i);
    const noKit = JSON.parse(serializeProject(createDefaultStudioState()));
    delete noKit.studio.kitId;
    const parsedNoKit = parseProjectFile(JSON.stringify(noKit));
    expect(parsedNoKit.studio.kitId).toBe('studio');
    expect(parseStoredStudio(JSON.stringify(noKit.studio))?.kitId).toBe('studio');
  });

  it('rejects retired schema versions and bad stored JSON', () => {
    const state = createDefaultStudioState();
    for (const schemaVersion of [1, 2]) {
      const retired = {
        kind: 'polyrhythm-jam-project',
        schemaVersion,
        exportedAt: '2026-01-02T03:04:05.000Z',
        sampleKitVersion: 'virtuosity-cc0-v2',
        studio: state,
      };
      expect(() => parseProjectFile(JSON.stringify(retired)), `schema v${schemaVersion}`).toThrow(/schema/i);
    }
    expect(parseStoredStudio('{ bad json')).toBeNull();
    expect(parseStoredStudio(null)).toBeNull();
    expect(parseStoredStudio(JSON.stringify({ ...createDefaultStudioState(), bpm: 10 }))).toBeNull();
    expect(parseStoredStudio(JSON.stringify(createDefaultStudioState()))?.groove.id).toBe('fusion-44-pocket');
  });

  it('provides a safe drum-first default studio with the 4/4 fusion pocket, Studio kit and the drone off', () => {
    const state = createDefaultStudioState();
    expect(state.meter.id).toBe('meter-44');
    expect(state.groove.id).toBe('fusion-44-pocket');
    expect(state.bpm).toBe(getBuiltinGroove('fusion-44-pocket')!.bpm);
    expect(state.drone.enabled).toBe(false);
    expect(state.kitId).toBe('studio');
    expect(validateGroove(state.groove, state.meter)).toEqual([]);
  });
});

describe('tempo regulation and velocity layers', () => {
  it('regulates tempo to whole BPM inside every groove window and keeps it steady across groove changes', () => {
    for (const groove of BUILTIN_GROOVES) {
      expect(groove.bpm, groove.id).toBeGreaterThanOrEqual(groove.bpmRange[0]);
      expect(groove.bpm, groove.id).toBeLessThanOrEqual(groove.bpmRange[1]);
      expect(groove.bpmRange[1] - groove.bpmRange[0], groove.id).toBeLessThanOrEqual(56);
      expect(groove.bpmRange[0], groove.id).toBeGreaterThanOrEqual(60);
      expect(groove.bpmRange[1], groove.id).toBeLessThanOrEqual(156);
      expect(clampBpmToGroove(groove.bpm, groove), groove.id).toBe(groove.bpm);
    }
    const fusion = getBuiltinGroove('fusion-44-pocket')!;
    const drive = getBuiltinGroove('prog-44-drive')!;
    const slowBlues = getBuiltinGroove('prog-128-slow-burn')!;
    // Fractional tempos round to a whole BPM.
    expect(clampBpmToGroove(104.4, fusion)).toBe(104);
    expect(clampBpmToGroove(103.6, fusion)).toBe(104);
    // Out-of-range tempos are clamped to the groove window, never left unregulated.
    expect(clampBpmToGroove(220, fusion)).toBe(fusion.bpmRange[1]);
    expect(clampBpmToGroove(20, fusion)).toBe(fusion.bpmRange[0]);
    expect(clampBpmToGroove(Number.NaN, fusion)).toBe(fusion.bpmRange[0]);
    // Switching grooves keeps an in-range current tempo; otherwise it is pulled to the nearest bound.
    expect(clampBpmToGroove(104, drive)).toBe(104);
    expect(clampBpmToGroove(104, slowBlues)).toBe(slowBlues.bpmRange[1]);
    expect(slowBlues.bpmRange[1]).toBeLessThan(104);
    expect(drive.bpmRange[0]).toBeLessThanOrEqual(104);
    expect(drive.bpmRange[1]).toBeGreaterThanOrEqual(104);
  });

  it('maps accent velocities onto soft, medium and hard sample layers', () => {
    expect(velocityLayerIndex(ARTICULATIONS.ghost.velocity, 3)).toBe(0);
    expect(velocityLayerIndex(ARTICULATIONS.offbeat.velocity, 3)).toBe(1);
    expect(velocityLayerIndex(ARTICULATIONS.neutral.velocity, 3)).toBe(1);
    expect(velocityLayerIndex(ARTICULATIONS.group.velocity, 3)).toBe(1);
    expect(velocityLayerIndex(ARTICULATIONS.backbeat.velocity, 3)).toBe(2);
    expect(velocityLayerIndex(ARTICULATIONS.apex.velocity, 3)).toBe(2);
    expect(velocityLayerIndex(ARTICULATIONS.downbeat.velocity, 3)).toBe(2);
    expect(velocityLayerIndex(ARTICULATIONS.ghost.velocity, 2)).toBe(0);
    expect(velocityLayerIndex(ARTICULATIONS.offbeat.velocity, 2)).toBe(0);
    expect(velocityLayerIndex(ARTICULATIONS.group.velocity, 2)).toBe(1);
    expect(velocityLayerIndex(ARTICULATIONS.downbeat.velocity, 2)).toBe(1);
    expect(velocityLayerIndex(ARTICULATIONS.downbeat.velocity, 1)).toBe(0);
  });
});

describe('Standard MIDI File export (24 PPQN)', () => {
  it('writes a format 0 SMF header with 24 PPQN, tempo, 4/4 time signature, and drum note events', () => {
    const meter = getBuiltinMeter('meter-44')!;
    const groove = getBuiltinGroove('fusion-44-pocket')!;
    const bytes = buildMidiFile(meter, groove, { bpm: 120, accentMode: 'authentic', density: 100 });
    const parsed = parseTrack(bytes);
    expect(parsed.division).toBe(24);
    expect(parsed.format).toBe(0);
    expect(parsed.tracks).toBe(1);
    expect(parsed.tempo).toBe(500_000); // 120 BPM
    expect(parsed.timeSignature).toEqual([4, 2, 24, 8]);
    expect(parsed.trackName).toContain('4/4 Fusion Pocket');
    expect(parsed.trackName).toContain('Common time');
    expect(parsed.endTick).toBe(96);
    expect(parsed.noteOns.length).toBeGreaterThan(0);
    expect(parsed.noteOffs).toHaveLength(parsed.noteOns.length);
    // All note-ons are on MIDI channel 10 (zero-based channel 9).
    expect(parsed.noteOns.every((event) => event.channel === 9)).toBe(true);
    // Kick 1, 2&, 3& → ticks 0, 36, 60 on GM kick note 36.
    expect(parsed.noteOns.filter((event) => event.note === 36).map((event) => event.tick)).toEqual([0, 36, 60]);
    // Snare backbeats at steps 4 and 12 → ticks 24 and 72 with the backbeat velocity.
    const snareHits = parsed.noteOns.filter((event) => event.note === 38 && event.velocity === ARTICULATIONS.backbeat.velocity);
    expect(snareHits.map((event) => event.tick)).toEqual([24, 72]);
    expect(snareHits[0].velocity).toBe(ARTICULATIONS.backbeat.velocity);
    // Ghost hats sit on the odd 16th steps: step 1 → tick 6, step 3 → tick 18, … step 15 → tick 90.
    const ghostHats = parsed.noteOns.filter((event) => event.note === 42 && event.velocity === ARTICULATIONS.ghost.velocity);
    expect(ghostHats.map((event) => event.tick)).toEqual([6, 18, 30, 42, 54, 66, 78, 90]);
    // The opening accent is the choked crash (GM splash 55) with a short 3-tick note, not a ringing crash.
    const chokeAccent = parsed.noteOns.find((event) => event.tick === 0 && event.note === 55);
    expect(chokeAccent?.velocity).toBe(ARTICULATIONS.apex.velocity);
    expect(parsed.noteOns.some((event) => event.note === 49)).toBe(false);
    expect(parsed.noteOffs.some((event) => event.tick === 3 && event.note === 55)).toBe(true);
  });

  it('applies density gating and accent-override velocities to the exported notes', () => {
    const meter = getBuiltinMeter('meter-44')!;
    const groove = getBuiltinGroove('fusion-44-pocket')!;
    const silentGhosts = parseTrack(buildMidiFile(meter, groove, { bpm: 100, accentMode: 'authentic', density: 0 }));
    expect(silentGhosts.noteOns.some((event) => event.velocity === ARTICULATIONS.ghost.velocity)).toBe(false);
    expect(silentGhosts.noteOns.some((event) => event.note === 36)).toBe(true);
    // Ghost snare at step 7 (tick 42) disappears at density 0; the backbeat snares remain.
    expect(silentGhosts.noteOns.filter((event) => event.note === 38).map((event) => event.tick)).toEqual([24, 72]);

    const flat = parseTrack(buildMidiFile(meter, groove, { bpm: 100, accentMode: 'flat', density: 100 }));
    const velocities = new Set(flat.noteOns.map((event) => event.velocity));
    expect([...velocities]).toEqual([ARTICULATIONS.neutral.velocity]);

    const apex = parseTrack(buildMidiFile(meter, groove, { bpm: 100, accentMode: 'apex', density: 0 }));
    const kickAtZero = apex.noteOns.find((event) => event.tick === 0 && event.note === 36);
    expect(kickAtZero?.velocity).toBe(ARTICULATIONS.downbeat.velocity);
    const crashAtZero = apex.noteOns.find((event) => event.tick === 0 && event.note === 55);
    expect(crashAtZero?.velocity).toBe(ARTICULATIONS.apex.velocity);
    const snareAt24 = apex.noteOns.find((event) => event.tick === 24 && event.note === 38);
    expect(snareAt24?.velocity).toBe(ARTICULATIONS.ghost.velocity);
  });

  it('emits odd and compound meters with the right numerator, denominator and metronome click', () => {
    const cases: Array<[string, string, number[], number]> = [
      ['meter-78', 'prog-78-drive', [7, 3, 12, 8], 84],
      ['meter-54', 'prog-54-drive-32', [5, 2, 24, 8], 120],
      ['meter-118', 'prog-118-drive', [11, 3, 12, 8], 132],
      ['meter-138', 'prog-138-drive', [13, 3, 12, 8], 156],
      ['meter-158', 'prog-158-cascade', [15, 3, 12, 8], 180],
      ['meter-1716', 'prog-1716-riff', [17, 4, 6, 8], 102],
    ];
    for (const [meterId, grooveId, timeSignature, endTick] of cases) {
      const parsed = parseTrack(
        buildMidiFile(getBuiltinMeter(meterId)!, getBuiltinGroove(grooveId)!, { bpm: 120, accentMode: 'authentic', density: 50 }),
      );
      expect(parsed.timeSignature, meterId).toEqual(timeSignature);
      expect(parsed.endTick, meterId).toBe(endTick);
    }
  });

  it('writes section markers on the exported track when a groove defines them', () => {
    const meter = getBuiltinMeter('meter-78')!;
    const groove = cloneGroove(getBuiltinGroove('prog-78-drive')!);
    groove.markersByStep = Array.from({ length: meter.stepsPerCycle }, () => null);
    groove.markersByStep[0] = 'Riff A';
    groove.markersByStep[6] = 'Lift';
    const parsed = parseTrack(buildMidiFile(meter, groove, { bpm: 108, accentMode: 'authentic', density: 50 }));
    expect(parsed.markers).toEqual([{ tick: 0, text: 'Riff A' }, { tick: 36, text: 'Lift' }]);
  });

  it('exports a one-cycle polyrhythm with apex kick and choked-crash accent at tick 0', () => {
    const meter = getBuiltinMeter('meter-poly-34')!;
    const groove = getBuiltinGroove('poly-34-pocket')!;
    const parsed = parseTrack(buildMidiFile(meter, groove, { bpm: 96, accentMode: 'authentic', density: 0 }));
    expect(parsed.endTick).toBe(72);
    expect(parsed.timeSignature).toEqual([3, 2, 24, 8]);
    const tick0 = parsed.noteOns.filter((event) => event.tick === 0);
    expect(tick0.some((event) => event.note === 36 && event.velocity === ARTICULATIONS.apex.velocity)).toBe(true);
    expect(tick0.some((event) => event.note === 55)).toBe(true);
    // Snare layer at steps 3, 6, 9 → ticks 18, 36, 54.
    expect(parsed.noteOns.filter((event) => event.note === 38).map((event) => event.tick)).toEqual([18, 36, 54]);
    // Density 0 leaves only structure: 3 kicks, 3 snares, 1 short accent, and 6 structural 8th hats.
    expect(parsed.noteOns.filter((event) => event.note === 42)).toHaveLength(6);
    expect(parsed.noteOns.some((event) => event.velocity === ARTICULATIONS.ghost.velocity)).toBe(false);
  });
});

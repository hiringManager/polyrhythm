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
import { SAMPLE_VARIANTS } from '../src/audio/sampleManifest';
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

  it('matches the documented 24-PPQN preset table', () => {
    const table = [
      ['meter-44', 4, 16, 4, [4, 4, 4, 4], 6, 96],
      ['meter-54', 4, 20, 4, [12, 8], 6, 120],
      ['meter-78', 8, 14, 2, [4, 4, 6], 6, 84],
      ['meter-34', 4, 12, 4, [4, 4, 4], 6, 72],
      ['meter-teental', 4, 16, 1, [4, 4, 4, 4], 24, 384],
    ] as const;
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

  it('expresses metric groupings as groups divisible by subdivision', () => {
    const expectations: Record<string, string> = {
      'meter-44': '1+1+1+1',
      'meter-54': '3+2',
      'meter-78': '2+2+3',
      'meter-teental': '4+4+4+4',
    };
    for (const [id, label] of Object.entries(expectations)) {
      const meter = getBuiltinMeter(id)!;
      expect(meter.groups.map((group) => group / meter.subdivision).join('+')).toBe(label);
      expect(meter.metricLabel).toBe(id === 'meter-44' ? '4/4' : label);
    }
    const threeFour = getBuiltinMeter('meter-34')!;
    expect(threeFour.groups.map((group) => group / threeFour.subdivision)).toEqual([1, 1, 1]);
    expect(threeFour.polyrhythm?.lcm).toBe(12);
  });

  it('computes seconds from BPM, beat unit and subdivision', () => {
    const m44 = getBuiltinMeter('meter-44')!;
    expect(stepDurationSeconds(m44, 120)).toBeCloseTo(0.125, 10);
    expect(cycleDurationSeconds(m44, 120)).toBeCloseTo(2, 10);
    const m78 = getBuiltinMeter('meter-78')!;
    expect(cycleQuarterBeats(m78)).toBe(3.5);
    expect(cycleDurationSeconds(m78, 120)).toBeCloseTo(1.75, 10);
    const m34 = getBuiltinMeter('meter-34')!;
    expect(cycleDurationSeconds(m34, 120)).toBeCloseTo(1.5, 10);
    const teental = getBuiltinMeter('meter-teental')!;
    expect(cycleQuarterBeats(teental)).toBe(16);
    expect(cycleDurationSeconds(teental, 60)).toBeCloseTo(16, 10);
  });

  it('applies swing as exact 24-PPQN tick delays only on 6-tick grids', () => {
    const m44 = getBuiltinMeter('meter-44')!;
    const boomBap = getBuiltinGroove('boom-bap')!;
    expect(effectiveSwingTicks(m44, boomBap)).toBe(2);
    expect(stepStartTicks(m44, boomBap, 0)).toBe(0);
    expect(stepStartTicks(m44, boomBap, 1)).toBe(8); // 6 + 2 ticks
    expect(stepStartTicks(m44, boomBap, 2)).toBe(12);
    expect(stepStartTicks(m44, boomBap, 3)).toBe(20);
    expect(stepStartTicks(m44, boomBap, 16)).toBe(96); // cycle length unchanged
    const teental = getBuiltinMeter('meter-teental')!;
    expect(effectiveSwingTicks(teental, { swingTicks: 2 })).toBe(0);
  });
});

describe('polyrhythms', () => {
  it('uses lcm(A, B) pulses per cycle with deterministic apex steps', () => {
    const meter = getBuiltinMeter('meter-34')!;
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
    const broken = cloneMeter(getBuiltinMeter('meter-34')!);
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

describe('groove library accuracy', () => {
  it('validates every built-in groove against its meter', () => {
    for (const groove of BUILTIN_GROOVES) {
      const meter = getBuiltinMeter(groove.meterId)!;
      expect(meter, groove.id).toBeDefined();
      expect(validateGroove(groove, meter), groove.id).toEqual([]);
      expect(validateGroove(groove, meter)).not.toContain('hitsByStep');
      expect(groove.hitsByStep).toHaveLength(meter.stepsPerCycle);
    }
    for (const meter of BUILTIN_METERS) {
      expect(getBuiltinGroovesForMeter(meter.id).length, meter.id).toBeGreaterThan(0);
    }
  });

  it('4/4 Rock / Pop Backbeat: kick 1, 3, 3&; snare 2, 4; open hat 4& preceded by a closed hat', () => {
    const groove = getBuiltinGroove('rock-pop')!;
    expect(stepsWithLane(groove, 'kick')).toEqual([0, 8, 10]);
    expect(stepsWithLane(groove, 'snare').filter((step) => accentAt(groove, step, 'snare') === 'backbeat')).toEqual([4, 12]);
    expect(accentAt(groove, 15, 'snare')).toBe('ghost');
    const openHat = hitsAt(groove, 14, 'hat')[0];
    expect(openHat.variant).toBe('hatOpen');
    // Closed hat on beat 4 (step 12) comes before the open hat; ghost 16th at 15 is omitted so it cannot choke 4&.
    expect(hitsAt(groove, 12, 'hat')[0].variant).toBe('hatClosed');
    expect(hitsAt(groove, 15, 'hat')).toEqual([]);
    // Every ghost-hat step is a 16th between beats.
    const ghostHatSteps = stepsWithLane(groove, 'hat').filter((step) => accentAt(groove, step, 'hat') === 'ghost');
    expect(ghostHatSteps).toEqual([1, 3, 5, 7, 9, 11, 13]);
  });

  it('4/4 Four-on-the-Floor: kick on every quarter, snare 2 & 4, open hats on every offbeat 8th', () => {
    const groove = getBuiltinGroove('four-floor')!;
    expect(stepsWithLane(groove, 'kick')).toEqual([0, 4, 8, 12]);
    expect(stepsWithLane(groove, 'snare').filter((step) => accentAt(groove, step, 'snare') === 'backbeat')).toEqual([4, 12]);
    const openSteps = stepsWithLane(groove, 'hat').filter((step) => hitsAt(groove, step, 'hat')[0].variant === 'hatOpen');
    expect(openSteps).toEqual([2, 6, 10, 14]);
    const closedStructural = stepsWithLane(groove, 'hat').filter(
      (step) => hitsAt(groove, step, 'hat')[0].variant === 'hatClosed',
    );
    expect(closedStructural).toEqual([0, 4, 8, 12]);
    expect(stepsWithLane(groove, 'perc')).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
    expect(stepsWithLane(groove, 'perc').every((step) => accentAt(groove, step, 'perc') === 'ghost')).toBe(true);
  });

  it('4/4 Boom-Bap: kick 1, 2a, 3&; snare 2 & 4 with two ticks of 16th swing', () => {
    const meter = getBuiltinMeter('meter-44')!;
    const groove = getBuiltinGroove('boom-bap')!;
    expect(stepsWithLane(groove, 'kick')).toEqual([0, 7, 10]);
    expect(stepsWithLane(groove, 'snare').filter((step) => accentAt(groove, step, 'snare') === 'backbeat')).toEqual([4, 12]);
    expect(groove.swingTicks).toBe(2);
    expect(effectiveSwingTicks(meter, groove)).toBe(2);
    const ghostHats = stepsWithLane(groove, 'hat').filter((step) => accentAt(groove, step, 'hat') === 'ghost');
    expect(ghostHats).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
    // 66.7% of the two-step pair at step 1: (6+2)/(12) = 0.666...
    expect((stepStartTicks(meter, groove, 1) - 0) / (2 * stepTicks(meter))).toBeCloseTo(8 / 12, 10);
  });

  it('5/4 [3+2] grooves keep kick/snare anchors aligned to the 12+8 cell grouping', () => {
    const meter = getBuiltinMeter('meter-54')!;
    expect(meter.groups).toEqual([12, 8]);
    const rock = getBuiltinGroove('odd-rock-3-2')!;
    expect(stepsWithLane(rock, 'kick')).toEqual([0, 8, 12]);
    expect(stepsWithLane(rock, 'snare').filter((step) => accentAt(rock, step, 'snare') === 'backbeat')).toEqual([4, 16]);
    expect(accentAt(rock, 0, 'kick')).toBe('sam');
    expect(accentAt(rock, 12, 'kick')).toBe('group');
    expect(hitsAt(rock, 14, 'hat')[0].variant).toBe('hatOpen');
    expect(hitsAt(rock, 16, 'hat')[0].variant).toBe('hatClosed');

    const sync = getBuiltinGroove('odd-syncopated-3-2')!;
    expect(stepsWithLane(sync, 'kick')).toEqual([0, 6, 12, 18]);
    expect(stepsWithLane(sync, 'snare').filter((step) => accentAt(sync, step, 'snare') === 'backbeat')).toEqual([4, 16]);
    // Every structural 5/4 hat is an 8th; open hat on 4& (14), closed on pulse 5 (16).
    expect(stepsWithLane(sync, 'hat').filter((step) => accentAt(sync, step, 'hat') !== 'ghost')).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
  });

  it('7/8 [2+2+3] grooves anchor pulses 1, 3 and 5 (cells 0, 4, 8) and use 8th-note hats', () => {
    const meter = getBuiltinMeter('meter-78')!;
    expect(meter.groups).toEqual([4, 4, 6]);
    const rock = getBuiltinGroove('aksak-rock-7-8')!;
    expect(stepsWithLane(rock, 'kick')).toEqual([0, 6, 8]);
    expect(stepsWithLane(rock, 'snare').filter((step) => accentAt(rock, step, 'snare') === 'backbeat')).toEqual([4, 12]);
    expect(accentAt(rock, 0, 'kick')).toBe('sam');
    expect(accentAt(rock, 8, 'kick')).toBe('group');
    expect(accentAt(rock, 4, 'snare')).toBe('backbeat');
    const structuralHats = stepsWithLane(rock, 'hat').filter((step) => accentAt(rock, step, 'hat') !== 'ghost');
    expect(structuralHats).toEqual([0, 2, 4, 6, 8, 10, 12]); // seven eighth pulses
    expect(hitsAt(rock, 10, 'hat')[0].variant).toBe('hatOpen');
    expect(hitsAt(rock, 12, 'hat')[0].variant).toBe('hatClosed'); // chokes the open hat
    expect(stepsWithLane(rock, 'hat').filter((step) => accentAt(rock, step, 'hat') === 'ghost')).toEqual([1, 3, 5, 7, 9, 13]);

    const halfTime = getBuiltinGroove('half-time-7-8')!;
    expect(stepsWithLane(halfTime, 'kick')).toEqual([0, 8]);
    expect(stepsWithLane(halfTime, 'snare').filter((step) => accentAt(halfTime, step, 'snare') === 'backbeat')).toEqual([4, 12]);
    expect(stepsWithLane(halfTime, 'toms')).toEqual([6]);
  });

  it('3:4 groove puts the 3-layer on kick and the 4-layer on snare with apex at step 0', () => {
    const meter = getBuiltinMeter('meter-34')!;
    const groove = getBuiltinGroove('three-four-pocket')!;
    expect(stepsWithLane(groove, 'kick')).toEqual([0, 4, 8]);
    expect(stepsWithLane(groove, 'snare')).toEqual([3, 6, 9]);
    expect(stepsWithLane(groove, 'cymbal')).toEqual([0]);
    expect(accentAt(groove, 0, 'kick')).toBe('apex');
    expect(accentAt(groove, 0, 'cymbal')).toBe('apex');
    expect(stepsWithLane(groove, 'snare').every((step) => accentAt(groove, step, 'snare') === 'backbeat')).toBe(true);
    expect(meter.polyrhythm?.aPulseSteps).toEqual([0, 4, 8]);
    expect(meter.polyrhythm?.bPulseSteps).toEqual([0, 3, 6, 9]);
  });

  it('Teental: canonical bols, sam/tali/khali markers, and dayan-only khali (steps 8–12)', () => {
    const meter = getBuiltinMeter('meter-teental')!;
    const groove = getBuiltinGroove('teental-theka')!;
    expect(groove.labelsByStep).toEqual([
      'Dha', 'Dhin', 'Dhin', 'Dha',
      'Dha', 'Dhin', 'Dhin', 'Dha',
      'Dha', 'Tin', 'Tin', 'Ta',
      'Ta', 'Dhin', 'Dhin', 'Dha',
    ]);
    expect(groove.markersByStep?.[0]).toContain('Sam');
    expect(groove.markersByStep?.[4]).toContain('Tali');
    expect(groove.markersByStep?.[8]).toContain('Khali');
    expect(groove.markersByStep?.[12]).toContain('Tali');
    for (const step of [8, 9, 10, 11, 12]) {
      expect(hitsAt(groove, step, 'bayan'), `bayan at ${step}`).toEqual([]);
      expect(hitsAt(groove, step, 'dayan')).toHaveLength(1);
    }
    // Steps 9–12 are the four closed khali strokes Dha (dayan only), Tin, Tin, Ta.
    for (const step of [8, 9, 10, 11]) {
      expect(accentAt(groove, step, 'dayan')).toBe('khali');
    }
    // Matra 13 begins the fourth vibhag with Tali on the dayan alone (Ta), then bayan returns on matra 14.
    expect(accentAt(groove, 12, 'dayan')).toBe('backbeat');
    expect(stepsWithLane(groove, 'bayan')).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 13, 14, 15]);
    expect(stepsWithLane(groove, 'dayan')).toEqual(Array.from({ length: 16 }, (_, index) => index));
    // Dha and Dhin are two-drum layers: each has both a bayan and a dayan hit.
    for (const step of [0, 4, 13, 14, 15]) {
      expect(hitsAt(groove, step, 'bayan'), `bayan at ${step}`).toHaveLength(1);
      expect(hitsAt(groove, step, 'dayan'), `dayan at ${step}`).toHaveLength(1);
    }
    expect(hitsAt(groove, 0, 'bayan')[0].variant).toBe('tablaGhe');
    expect(hitsAt(groove, 0, 'dayan')[0].variant).toBe('tablaNa');
    expect(hitsAt(groove, 1, 'dayan')[0].variant).toBe('tablaTin');
    expect(hitsAt(groove, 11, 'dayan')[0].variant).toBe('tablaTa');
    expect(accentAt(groove, 0, 'bayan')).toBe('sam');
    expect(meter.subdivision).toBe(1);
  });

  it('all built-in grooves are immutable authoring copies', () => {
    for (const groove of allBuiltins()) {
      const copy = cloneGroove(groove);
      copy.hitsByStep[0] = [];
      expect(groove.hitsByStep[0]).not.toEqual([]);
      expect(validateGroove(groove, getBuiltinMeter(groove.meterId)!)).toEqual([]);
    }
  });

  it('keeps ghost cells out of the core groove and never edits sample variants out of their lanes', () => {
    for (const groove of allBuiltins()) {
      for (const step of groove.hitsByStep) {
        const lanes = step.map((hit) => hit.lane);
        expect(new Set(lanes).size).toBe(lanes.length);
        for (const hit of step) {
          expect(SAMPLE_VARIANTS[hit.variant].lane).toBe(hit.lane);
        }
      }
    }
  });
});

describe('accent grammar', () => {
  it('defines all six accents plus the neutral articulation used by Flat mode', () => {
    expect(ACCENTS).toEqual(['sam', 'backbeat', 'group', 'apex', 'khali', 'ghost']);
    for (const accent of ACCENTS) {
      expect(ARTICULATIONS[accent]).toBeDefined();
      expect(ACCENT_LABELS[accent]).toBeTruthy();
    }
    expect(ARTICULATIONS.neutral).toBeDefined();
    // The grid uses plain single-letter codes so accents read as notation, not decoration.
    expect(ACCENTS.map((accent) => ARTICULATIONS[accent].glyph)).toEqual(['S', 'B', 'G', 'A', 'K', 'g']);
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

describe('step resolution: authentic / flat / apex and density', () => {
  const m44 = () => getBuiltinMeter('meter-44')!;
  const boomBap = () => getBuiltinGroove('boom-bap')!;

  it('gates only ghost/fill hits deterministically as density moves from 0 to 100', () => {
    const meter = m44();
    const groove = boomBap();
    const isIncluded = (step: number, lane: LaneId, density: number) =>
      resolveHitsForStep(meter, groove, step, 'authentic', density).find((hit) => hit.lane === lane)?.included;
    for (const step of [0, 4, 7, 10, 12]) {
      for (const density of [0, 25, 50, 75, 100]) {
        for (const hit of groove.hitsByStep[step].filter((candidate) => candidate.accent !== 'ghost')) {
          const resolved = resolveHitsForStep(meter, groove, step, 'authentic', density).find(
            (candidate) => candidate.lane === hit.lane,
          )!;
          expect(resolved.included, `structural hit at ${step} density ${density}`).toBe(true);
        }
      }
    }
    for (let step = 0; step < meter.stepsPerCycle; step += 1) {
      for (const hit of groove.hitsByStep[step].filter((candidate) => candidate.accent === 'ghost')) {
        expect(isIncluded(step, hit.lane, 0), `ghost at ${step} density 0`).toBe(false);
        expect(isIncluded(step, hit.lane, 100), `ghost at ${step} density 100`).toBe(true);
        const rank = deterministicFillRank(step, hit, meter.id);
        expect(rank).toBeGreaterThanOrEqual(1);
        expect(rank).toBeLessThanOrEqual(100);
        if (rank > 50) expect(isIncluded(step, hit.lane, 49)).toBe(false);
        if (rank <= 50) expect(isIncluded(step, hit.lane, 50)).toBe(true);
      }
    }
    // The same call is deterministic (no RNG) and equal by value.
    expect(resolveHitsForStep(meter, groove, 5, 'authentic', 60)).toEqual(resolveHitsForStep(meter, groove, 5, 'authentic', 60));
  });

  it('never gates structural hits even at density 0', () => {
    const groove = getBuiltinGroove('three-four-pocket')!;
    const meter = getBuiltinMeter('meter-34')!;
    for (const density of [0, 1, 20, 50, 100]) {
      const includedCount = stepsWithLane(groove, 'kick').filter((step) =>
        resolveHitsForStep(meter, groove, step, 'authentic', density).some(
          (hit) => hit.lane === 'kick' && hit.included,
        ),
      ).length;
      expect(includedCount).toBe(3);
    }
  });

  it('flattens every hit to neutral articulation but keeps groove and fill gating intact', () => {
    const meter = m44();
    const groove = boomBap();
    const resolved = resolveHitsForStep(meter, groove, 0, 'flat', 60);
    expect(resolved.find((hit) => hit.lane === 'kick')?.articulation).toBe('neutral');
    expect(resolved.find((hit) => hit.lane === 'kick')?.included).toBe(true);
    for (let step = 0; step < meter.stepsPerCycle; step += 1) {
      const authentic = resolveHitsForStep(meter, groove, step, 'authentic', 60);
      const flat = resolveHitsForStep(meter, groove, step, 'flat', 60);
      expect(flat.map((hit) => `${hit.lane}:${hit.included}`)).toEqual(authentic.map((hit) => `${hit.lane}:${hit.included}`));
      expect(flat.every((hit) => hit.articulation === 'neutral')).toBe(true);
    }
  });

  it('apex mode keeps full accents only on apex-tier hits and softens everything else', () => {
    const meter = m44();
    const groove = boomBap();
    const atZero = resolveHitsForStep(meter, groove, 0, 'apex', 60).find((hit) => hit.lane === 'kick')!;
    expect(atZero.isApexTier).toBe(true);
    expect(atZero.articulation).toBe('sam');
    const snare = resolveHitsForStep(meter, groove, 4, 'apex', 60).find((hit) => hit.lane === 'snare')!;
    expect(snare.isApexTier).toBe(false);
    expect(snare.articulation).toBe('ghost');
    expect(snare.included).toBe(true);
    const kick = resolveHitsForStep(meter, groove, 10, 'apex', 60).find((hit) => hit.lane === 'kick')!;
    expect(kick.articulation).toBe('ghost');
    expect(kick.included).toBe(true);
    // A ghost fill that is included still plays ghost; if gated it stays out.
    expect(resolveHitsForStep(meter, groove, 1, 'apex', 100).find((hit) => hit.lane === 'hat')?.articulation).toBe('ghost');

    const polyMeter = getBuiltinMeter('meter-34')!;
    const polyGroove = getBuiltinGroove('three-four-pocket')!;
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
    expect(seen).toEqual([null, 'sam', 'backbeat', 'group', 'apex', 'khali', 'ghost']);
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

describe('sample kit manifest and bundled assets', () => {
  const publicDir = path.resolve(process.cwd(), 'public');

  it('declares velocity layers and round-robin files for all required drum and tabla voices', () => {
    const required = [
      'kick', 'snareCenter', 'snareCross', 'hatClosed', 'hatOpen', 'hatPedal', 'crash', 'rideBell',
      'highTom', 'lowTom', 'shaker', 'cowbell', 'claves', 'tablaGhe', 'tablaTin', 'tablaNa', 'tablaTa',
    ];
    for (const id of required) {
      expect(SAMPLE_VARIANTS[id], id).toBeDefined();
    }
    const usedVariants = new Set(BUILTIN_GROOVES.flatMap((groove) => groove.hitsByStep.flatMap((hits) => hits.map((hit) => hit.variant))));
    for (const variant of usedVariants) expect(SAMPLE_VARIANTS[variant], variant).toBeDefined();
    for (const variant of Object.values(SAMPLE_VARIANTS)) {
      expect(LANE_IDS).toContain(variant.lane);
      expect(variant.layers.length).toBeGreaterThanOrEqual(1);
      for (const layer of variant.layers) {
        expect(layer.length).toBeGreaterThanOrEqual(1);
        for (const file of layer) {
          expect(file.file.startsWith('samples/')).toBe(true);
          expect(file.file.startsWith('/')).toBe(false);
          expect(file.seconds).toBeGreaterThan(0.05);
          expect(file.seconds).toBeLessThan(3);
        }
      }
    }
    // Main voices have multiple velocity layers and round-robin takes.
    expect(SAMPLE_VARIANTS.kick.layers.length).toBeGreaterThanOrEqual(3);
    expect(SAMPLE_VARIANTS.kick.layers[0].length).toBeGreaterThanOrEqual(2);
    expect(SAMPLE_VARIANTS.snareCenter.layers.length).toBeGreaterThanOrEqual(3);
    expect(SAMPLE_VARIANTS.hatClosed.layers.length).toBeGreaterThanOrEqual(3);
    expect(SAMPLE_VARIANTS.tablaGhe.layers[0].length).toBeGreaterThanOrEqual(2);
    expect(SAMPLE_VARIANTS.tablaTin.layers[0].length).toBeGreaterThanOrEqual(2);
    expect(SAMPLE_VARIANTS.tablaTa.layers[0].length).toBeGreaterThanOrEqual(2);
  });

  it('has every WAV bundled locally with valid RIFF/WAVE headers and a compact footprint', () => {
    let totalBytes = 0;
    let files = 0;
    for (const variant of Object.values(SAMPLE_VARIANTS)) {
      for (const layer of variant.layers) {
        for (const entry of layer) {
          const filePath = path.join(publicDir, entry.file);
          expect(fs.existsSync(filePath), entry.file).toBe(true);
          const stat = fs.statSync(filePath);
          expect(stat.size, entry.file).toBeGreaterThan(2000);
          const header = fs.readFileSync(filePath).subarray(0, 12);
          expect(header.toString('ascii', 0, 4), entry.file).toBe('RIFF');
          expect(header.toString('ascii', 8, 12), entry.file).toBe('WAVE');
          totalBytes += stat.size;
          files += 1;
        }
      }
    }
    expect(files).toBeGreaterThanOrEqual(40);
    expect(totalBytes).toBeGreaterThan(1_500_000);
    expect(totalBytes).toBeLessThan(5_000_000);
    expect(fs.existsSync(path.join(publicDir, 'icon.svg'))).toBe(true);
    const manifest = fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8');
    expect(manifest).toContain('"start_url": "./"');
    expect(manifest).not.toMatch(/"\/[A-Za-z]/);
  });
});

describe('JSON persistence and project import/export', () => {
  it('round-trips the full studio state through serialize/parse without a practice log', () => {
    const studio = createDefaultStudioState();
    studio.groove = cloneGroove(getBuiltinGroove('three-four-pocket')!);
    studio.meter = cloneMeter(getBuiltinMeter('meter-34')!);
    studio.bpm = 96;
    studio.accentMode = 'apex';
    studio.density = 40;
    const json = serializeProject(studio);
    const exported = JSON.parse(json) as Record<string, unknown>;
    expect(exported.schemaVersion).toBe(2);
    expect('practiceLog' in exported).toBe(false);
    const parsed = parseProjectFile(json);
    expect(parsed.studio.meter).toEqual(studio.meter);
    expect(parsed.studio.groove).toEqual(studio.groove);
    expect(parsed.studio.drone).toEqual(studio.drone);
    expect(parsed.studio.bpm).toBe(96);
    expect('practiceLog' in parsed).toBe(false);
  });

  it('keeps pristine built-in meters and grooves recognisable after a JSON round trip', () => {
    const studio = createDefaultStudioState();
    studio.meter = cloneMeter(getBuiltinMeter('meter-34')!);
    studio.groove = cloneGroove(getBuiltinGroove('three-four-pocket')!);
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

  it('rejects malformed or hostile files with useful errors', () => {
    expect(() => parseProjectFile('not json')).toThrow(/valid JSON/i);
    expect(() => parseProjectFile(JSON.stringify({ kind: 'something-else', schemaVersion: 1 }))).toThrow(/not a Polyrhythm/i);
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
  });

  it('imports legacy schema v1 projects, ignores retired logs, and rejects bad stored JSON', () => {
    const state = createDefaultStudioState();
    const legacy = {
      kind: 'polyrhythm-jam-project',
      schemaVersion: 1,
      exportedAt: '2026-01-02T03:04:05.000Z',
      sampleKitVersion: 'virtuosity-mmiron-cc0-v1',
      studio: state,
      practiceLog: [
        { id: 'log-1', createdAt: '2026-01-02T03:04:05.000Z', durationMin: 12, note: 'old log', presetName: '4/4', meterLabel: '4/4', grooveName: 'Rock', bpm: 100, accentMode: 'authentic', density: 50 },
      ],
    };
    const parsed = parseProjectFile(JSON.stringify(legacy));
    expect(parsed.studio.bpm).toBe(state.bpm);
    expect(parsed.studio.groove).toEqual(state.groove);
    expect('practiceLog' in parsed).toBe(false);
    expect(parseStoredStudio('{ bad json')).toBeNull();
    expect(parseStoredStudio(null)).toBeNull();
    expect(parseStoredStudio(JSON.stringify({ ...createDefaultStudioState(), bpm: 10 }))).toBeNull();
    expect(parseStoredStudio(JSON.stringify(createDefaultStudioState()))?.groove.id).toBe('rock-pop');
  });

  it('provides a safe default studio with the 4/4 rock groove', () => {
    const state = createDefaultStudioState();
    expect(state.meter.id).toBe('meter-44');
    expect(state.groove.id).toBe('rock-pop');
    expect(state.bpm).toBe(getBuiltinGroove('rock-pop')!.bpm);
    expect(validateGroove(state.groove, state.meter)).toEqual([]);
  });
});

describe('Standard MIDI File export (24 PPQN)', () => {
  it('writes a format 0 SMF header with 24 PPQN, tempo, time signature, and note events', () => {
    const meter = getBuiltinMeter('meter-44')!;
    const groove = getBuiltinGroove('boom-bap')!;
    const bytes = buildMidiFile(meter, groove, { bpm: 120, accentMode: 'authentic', density: 100 });
    const parsed = parseTrack(bytes);
    expect(parsed.division).toBe(24);
    expect(parsed.format).toBe(0);
    expect(parsed.tracks).toBe(1);
    expect(parsed.tempo).toBe(500_000); // 120 BPM
    expect(parsed.timeSignature).toEqual([4, 2, 24, 8]);
    expect(parsed.trackName).toContain('Boom-Bap');
    expect(parsed.endTick).toBe(96);
    expect(parsed.noteOns.length).toBeGreaterThan(0);
    expect(parsed.noteOffs.length).toBe(parsed.noteOns.length);
    // All note-ons are on MIDI channel 10 (zero-based channel 9).
    expect(parsed.noteOns.every((event) => event.channel === 9)).toBe(true);
    // Snare backbeat at step 4 (tick 24) and 12 (tick 72) with velocity 112.
    const snareHits = parsed.noteOns.filter((event) => event.note === 38 && event.velocity === 112);
    expect(snareHits.map((event) => event.tick)).toEqual([24, 72]);
    expect(snareHits[0].velocity).toBe(ARTICULATIONS.backbeat.velocity);
    // Ghost hats sit at the swung odd steps: step 1 → tick 8, step 3 → tick 20, step 15 → tick 92.
    const ghostHats = parsed.noteOns.filter((event) => event.note === 42 && event.velocity === ARTICULATIONS.ghost.velocity);
    expect(ghostHats.map((event) => event.tick)).toEqual([8, 20, 32, 44, 56, 68, 80, 92]);
  });

  it('applies density gating and accent-override velocities to the exported notes', () => {
    const meter = getBuiltinMeter('meter-44')!;
    const groove = getBuiltinGroove('boom-bap')!;
    const silentGhosts = parseTrack(buildMidiFile(meter, groove, { bpm: 100, accentMode: 'authentic', density: 0 }));
    expect(silentGhosts.noteOns.some((event) => event.velocity === ARTICULATIONS.ghost.velocity)).toBe(false);
    expect(silentGhosts.noteOns.some((event) => event.note === 36)).toBe(true);

    const flat = parseTrack(buildMidiFile(meter, groove, { bpm: 100, accentMode: 'flat', density: 100 }));
    const velocities = new Set(flat.noteOns.map((event) => event.velocity));
    expect([...velocities]).toEqual([ARTICULATIONS.neutral.velocity]);

    const apex = parseTrack(buildMidiFile(meter, groove, { bpm: 100, accentMode: 'apex', density: 0 }));
    const kickAtZero = apex.noteOns.find((event) => event.tick === 0 && event.note === 36);
    expect(kickAtZero?.velocity).toBe(ARTICULATIONS.sam.velocity);
    const snareAt24 = apex.noteOns.find((event) => event.tick === 24 && event.note === 38);
    expect(snareAt24?.velocity).toBe(ARTICULATIONS.ghost.velocity);
  });

  it('emits 7/8 as 7/8 with a 12-tick metronome click, and 5/4 as 5/4', () => {
    const m78 = parseTrack(buildMidiFile(getBuiltinMeter('meter-78')!, getBuiltinGroove('aksak-rock-7-8')!, { bpm: 120, accentMode: 'authentic', density: 50 }));
    expect(m78.timeSignature).toEqual([7, 3, 12, 8]);
    expect(m78.endTick).toBe(84);
    const m54 = parseTrack(buildMidiFile(getBuiltinMeter('meter-54')!, getBuiltinGroove('odd-rock-3-2')!, { bpm: 120, accentMode: 'authentic', density: 50 }));
    expect(m54.timeSignature).toEqual([5, 2, 24, 8]);
    expect(m54.endTick).toBe(120);
  });

  it('maps the Teental theka with GM percussion notes, bol/segment markers, and khali dayan-only notes', () => {
    const meter = getBuiltinMeter('meter-teental')!;
    const groove = getBuiltinGroove('teental-theka')!;
    const parsed = parseTrack(buildMidiFile(meter, groove, { bpm: 84, accentMode: 'authentic', density: 60 }));
    expect(parsed.timeSignature).toEqual([16, 2, 24, 8]);
    expect(parsed.endTick).toBe(384);
    expect(parsed.markers.map((marker) => marker.tick)).toEqual([0, 96, 192, 288]);
    expect(parsed.markers.map((marker) => marker.text)).toEqual(['Sam X', 'Tali 2', 'Khali 0', 'Tali 3']);
    // Matra 9 (tick 192): khali has a dayan "Dha" (note 63) and no bayan (note 64).
    const tick192 = parsed.noteOns.filter((event) => event.tick === 192).map((event) => event.note).sort();
    expect(tick192).toEqual([63]);
    // Sam (tick 0) layers bayan (64) and dayan (63).
    expect(parsed.noteOns.filter((event) => event.tick === 0).map((event) => event.note).sort()).toEqual([63, 64]);
    // Khali Ta at matra 12 (tick 264) is dayan-only (62); Tali Ta on matra 13 (tick 288) is joined by nothing else on bayan yet.
    expect(parsed.noteOns.filter((event) => event.tick === 264).map((event) => event.note)).toEqual([62]);
    expect(parsed.noteOns.filter((event) => event.tick === 288).map((event) => event.note)).toEqual([62]);
    // Bayan returns on matra 14 (tick 312) for Dhin with dayan.
    expect(parsed.noteOns.filter((event) => event.tick === 312).map((event) => event.note).sort()).toEqual([63, 64]);
  });

  it('exports a one-cycle polyrhythm with apex kick and bell at tick 0', () => {
    const meter = getBuiltinMeter('meter-34')!;
    const groove = getBuiltinGroove('three-four-pocket')!;
    const parsed = parseTrack(buildMidiFile(meter, groove, { bpm: 96, accentMode: 'authentic', density: 0 }));
    expect(parsed.endTick).toBe(72);
    expect(parsed.timeSignature).toEqual([3, 2, 24, 8]);
    const tick0 = parsed.noteOns.filter((event) => event.tick === 0);
    expect(tick0.some((event) => event.note === 36 && event.velocity === ARTICULATIONS.apex.velocity)).toBe(true);
    expect(tick0.some((event) => event.note === 53)).toBe(true);
    // Snare layer at steps 3, 6, 9 → ticks 18, 36, 54.
    expect(parsed.noteOns.filter((event) => event.note === 38).map((event) => event.tick)).toEqual([18, 36, 54]);
    // Density 0 leaves only structure: 3 kicks, 3 snares, 1 bell, and 6 structural 8th hats.
    expect(parsed.noteOns.filter((event) => event.note === 42)).toHaveLength(6);
    expect(parsed.noteOns.some((event) => event.velocity === ARTICULATIONS.ghost.velocity)).toBe(false);
  });
});

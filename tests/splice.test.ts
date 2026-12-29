import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_GROOVES, getBuiltinGroove, getBuiltinMeter, validateGroove } from '../src/audio/presets';
import {
  SPLICE_HISTORY_LIMIT,
  buildSplicedGroove,
  buildSplicedHits,
  commitSpliceHistory,
  createSpliceHistory,
  defaultSliceSize,
  generateSplicePlan,
  identitySplicePlan,
  mulberry32,
  redoSpliceHistory,
  reversePlan,
  rotatePlan,
  shufflePlan,
  sliceGrooveHits,
  sliceSizeLabel,
  sliceSizeOptions,
  stutterPlanStep,
  swapPlanSteps,
  togglePlanMute,
  undoSpliceHistory,
} from '../src/splice-core';

const meter44 = getBuiltinMeter('meter-44')!;
const fusion = getBuiltinGroove('fusion-44-pocket')!;

describe('Splice Lab core: cutting and splicing solid patterns', () => {
  it('picks evenly dividing slice sizes and a sensible default for every meter family', () => {
    for (const groove of BUILTIN_GROOVES) {
      const meter = getBuiltinMeter(groove.meterId)!;
      const total = groove.hitsByStep.length;
      const sizes = sliceSizeOptions(meter, groove);
      expect(sizes, groove.id).toContain(1);
      expect(sizes, groove.id).toContain(total);
      expect(sizes, groove.id).toEqual([...sizes].sort((a, b) => a - b));
      for (const size of sizes) {
        expect(total % size, `${groove.id} ${size}`).toBe(0);
        expect(size).toBeGreaterThanOrEqual(1);
      }
      if (meter.stepsPerCycle <= total) expect(sizes, groove.id).toContain(meter.stepsPerCycle);
      const fallback = defaultSliceSize(meter, groove);
      expect(sizes, groove.id).toContain(fallback);
      expect(total % fallback, groove.id).toBe(0);
    }
    // 4/4 two-bar phrase: 1, 2, 4, 8 (half bar), 16 (bar), 32 (full loop) steps.
    expect(sliceSizeOptions(meter44, fusion)).toEqual([1, 2, 4, 8, 16, 32]);
    expect(defaultSliceSize(meter44, fusion)).toBe(4);
    expect(sliceSizeLabel(4, meter44, fusion)).toBe('4 steps');
    expect(sliceSizeLabel(8, meter44, fusion)).toBe('Half bar');
    expect(sliceSizeLabel(16, meter44, fusion)).toBe('1 bar');
    expect(sliceSizeLabel(32, meter44, fusion)).toBe('Full loop');
    // 5/16 riff phrase (10 steps, 5-step bar) stays on whole-step slices.
    const meter516 = getBuiltinMeter('meter-516')!;
    const riff = getBuiltinGroove('prog-516-burst')!;
    expect(defaultSliceSize(meter516, riff)).toBe(1);
    expect(sliceSizeOptions(meter516, riff)).toEqual([1, 2, 5, 10]);
  });

  it('identity plan rebuilds the source grid exactly and cut slots become silent', () => {
    for (const groove of BUILTIN_GROOVES) {
      const meter = getBuiltinMeter(groove.meterId)!;
      const size = defaultSliceSize(meter, groove);
      const blocks = sliceGrooveHits(groove.hitsByStep, size);
      expect(blocks.length).toBe(groove.hitsByStep.length / size);
      expect(blocks[0].startStep).toBe(0);
      expect(blocks[blocks.length - 1].startStep).toBe(groove.hitsByStep.length - size);
      const plan = identitySplicePlan(blocks.length);
      expect(buildSplicedHits(groove.hitsByStep, size, plan)).toEqual(groove.hitsByStep);

      const cutPlan = plan.map((step, index) => (index === 1 ? { ...step, muted: true } : step));
      const cut = buildSplicedHits(groove.hitsByStep, size, cutPlan);
      expect(cut.slice(size, size * 2).every((hits) => hits.length === 0)).toBe(true);
      const spliced = buildSplicedGroove(meter, groove, size, cutPlan);
      expect(validateGroove(spliced, meter)).toEqual([]);
      expect(spliced.hitsByStep).toEqual(cut);
      expect(spliced.builtin).toBe(false);
      expect(spliced.id).toBe(`splice-${groove.id}`);
      expect(spliced.lanes).toEqual(groove.lanes);
    }
  });

  it('splices blocks in a new order while preserving phrase length and validity', () => {
    const size = 4;
    const plan = reversePlan(identitySplicePlan(fusion.hitsByStep.length / size));
    const out = buildSplicedHits(fusion.hitsByStep, size, plan);
    expect(out).toHaveLength(fusion.hitsByStep.length);
    expect(out.slice(0, size)).toEqual(fusion.hitsByStep.slice(fusion.hitsByStep.length - size));
    expect(out.slice(fusion.hitsByStep.length - size)).toEqual(fusion.hitsByStep.slice(0, size));
    const spliced = buildSplicedGroove(meter44, fusion, size, plan);
    expect(validateGroove(spliced, meter44)).toEqual([]);
    expect(spliced.bars).toBe(fusion.bars);
    expect(spliced.meterId).toBe(fusion.meterId);
    // Stutter copies block 0 into slot 1 while leaving the rest of the phrase in place.
    const stuttered = buildSplicedHits(fusion.hitsByStep, size, stutterPlanStep(identitySplicePlan(8), 0));
    expect(stuttered.slice(0, size)).toEqual(fusion.hitsByStep.slice(0, size));
    expect(stuttered.slice(size, size * 2)).toEqual(fusion.hitsByStep.slice(0, size));
    expect(stuttered.slice(size * 2)).toEqual(fusion.hitsByStep.slice(size * 2));
  });

  it('supports deterministic manual transforms, cuts, duplicates and shuffles', () => {
    const base = identitySplicePlan(4);
    expect(rotatePlan(base, 'left').map((step) => step.slice)).toEqual([1, 2, 3, 0]);
    expect(rotatePlan(base, 'right').map((step) => step.slice)).toEqual([3, 0, 1, 2]);
    expect(reversePlan(base).map((step) => step.slice)).toEqual([3, 2, 1, 0]);
    expect(swapPlanSteps(base, 0, 2).map((step) => step.slice)).toEqual([2, 1, 0, 3]);
    expect(swapPlanSteps(base, 1, 1).map((step) => step.slice)).toEqual([0, 1, 2, 3]);
    expect(swapPlanSteps(base, -1, 9).map((step) => step.slice)).toEqual([0, 1, 2, 3]);
    expect(togglePlanMute(base, 2)[2].muted).toBe(true);
    expect(togglePlanMute(togglePlanMute(base, 2), 2)[2].muted).toBe(false);
    expect(stutterPlanStep(base, 1).map((step) => step.slice)).toEqual([0, 1, 1, 3]);
    expect(stutterPlanStep(base, 3).map((step) => step.slice)).toEqual([0, 1, 2, 3]);
    expect(shufflePlan(base, 42).map((step) => step.slice).sort()).toEqual([0, 1, 2, 3]);
    expect(shufflePlan(base, 42)).toEqual(shufflePlan(base, 42));
    // Pure functions never mutate the input plan or its step objects.
    const copy = identitySplicePlan(4);
    rotatePlan(copy, 'left');
    togglePlanMute(copy, 0);
    swapPlanSteps(copy, 0, 1);
    expect(copy).toEqual(base);
    const rngA = mulberry32(7);
    const rngB = mulberry32(7);
    for (let index = 0; index < 5; index += 1) expect(rngA()).toBeCloseTo(rngB(), 12);
  });

  it('generates seeded, anchored and valid splice plans for every groove', () => {
    expect(generateSplicePlan(8, 123, 0)).toEqual(identitySplicePlan(8));
    const a = generateSplicePlan(8, 123, 0.6);
    const b = generateSplicePlan(8, 123, 0.6);
    expect(a).toEqual(b);
    const variants = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) variants.add(JSON.stringify(generateSplicePlan(8, seed, 0.7)));
    expect(variants.size).toBeGreaterThan(1);
    // First slice stays the unmuted downbeat anchor for every seed and intensity.
    const anchored = generateSplicePlan(8, 99, 1);
    expect(anchored[0]).toEqual({ slice: 0, muted: false });

    for (const groove of BUILTIN_GROOVES) {
      const meter = getBuiltinMeter(groove.meterId)!;
      const size = defaultSliceSize(meter, groove);
      const count = groove.hitsByStep.length / size;
      for (const seed of [1, 42, 999, 4821]) {
        for (const intensity of [0.25, 0.6, 1]) {
          const plan = generateSplicePlan(count, seed, intensity);
          expect(plan).toHaveLength(count);
          expect(plan[0]).toEqual({ slice: 0, muted: false });
          expect(plan.filter((step) => !step.muted).length).toBeGreaterThanOrEqual(Math.ceil(count * 0.6));
          for (const step of plan) {
            expect(Number.isInteger(step.slice)).toBe(true);
            expect(step.slice).toBeGreaterThanOrEqual(0);
            expect(step.slice).toBeLessThan(count);
          }
          const spliced = buildSplicedGroove(meter, groove, size, plan);
          expect(validateGroove(spliced, meter), `${groove.id} seed ${seed}`).toEqual([]);
          expect(spliced.hitsByStep).toHaveLength(groove.hitsByStep.length);
        }
      }
    }
    expect(generateSplicePlan(1, 5, 1)).toEqual([{ slice: 0, muted: false }]);
    expect(generateSplicePlan(0, 5, 1)).toEqual([]);
  });

  it('rejects invalid slice sizes and missing slices with clear errors', () => {
    expect(() => sliceGrooveHits(fusion.hitsByStep, 3)).toThrow(/divide/i);
    expect(() => sliceGrooveHits(fusion.hitsByStep, 0)).toThrow(/divide/i);
    expect(() => buildSplicedHits(fusion.hitsByStep, 5, identitySplicePlan(6))).toThrow(/divide/i);
    expect(() => buildSplicedHits(fusion.hitsByStep, 4, [{ slice: 99, muted: false }])).toThrow(/missing slice/i);
    expect(() => buildSplicedHits(fusion.hitsByStep, 4, [{ slice: -2, muted: false }])).toThrow(/missing slice/i);
  });

  it('undoes and redoes plan, seed and intensity snapshots across a branched history', () => {
    const initialPlan = identitySplicePlan(4);
    const h0 = createSpliceHistory(4821, 45, initialPlan);
    expect(h0.past).toEqual([]);
    expect(h0.future).toEqual([]);
    // Snapshots own their plan objects.
    initialPlan[0].muted = true;
    expect(h0.present.plan[0].muted).toBe(false);

    const rotated = rotatePlan(h0.present.plan, 'left');
    const h1 = commitSpliceHistory(h0, rotated, 5000, 70);
    expect(h1.present.plan.map((step) => step.slice)).toEqual([1, 2, 3, 0]);
    expect(h1.present.seed).toBe(5000);
    expect(h1.present.intensity).toBe(70);
    expect(h0.present.plan.map((step) => step.slice)).toEqual([0, 1, 2, 3]);
    expect(h1.past).toHaveLength(1);
    expect(h1.future).toEqual([]);

    const cutPlan = h1.present.plan.map((step, index) => (index === 1 ? { ...step, muted: true } : step));
    const h2 = commitSpliceHistory(h1, cutPlan, 5000, 70);
    expect(h2.present.plan[1].muted).toBe(true);
    expect(h2.past).toHaveLength(2);

    const back1 = undoSpliceHistory(h2);
    expect(back1.present).toEqual(h1.present);
    expect(back1.past).toHaveLength(1);
    expect(back1.future).toHaveLength(1);
    const back0 = undoSpliceHistory(back1);
    expect(back0.present).toEqual(h0.present);
    expect(back0.past).toEqual([]);
    expect(back0.future).toHaveLength(2);
    expect(undoSpliceHistory(back0)).toBe(back0);

    const forward1 = redoSpliceHistory(back0);
    expect(forward1.present).toEqual(h1.present);
    expect(forward1.future).toHaveLength(1);
    const forward2 = redoSpliceHistory(forward1);
    expect(forward2.present).toEqual(h2.present);
    expect(forward2.future).toEqual([]);
    expect(redoSpliceHistory(forward2)).toBe(forward2);

    // Committing after an undo drops the old redo branch.
    const branched = commitSpliceHistory(back1, identitySplicePlan(4), 123, 10);
    expect(branched.future).toEqual([]);
    expect(branched.past.map((snapshot) => snapshot.seed)).toEqual([4821, 5000]);
    expect(undoSpliceHistory(branched).present).toEqual(h1.present);
  });

  it('ignores identical edits and caps history depth', () => {
    const h0 = createSpliceHistory(1, 25, identitySplicePlan(4));
    expect(commitSpliceHistory(h0, identitySplicePlan(4), 1, 25)).toBe(h0);
    expect(SPLICE_HISTORY_LIMIT).toBe(50);

    let history = h0;
    for (let index = 1; index <= 8; index += 1) {
      history = commitSpliceHistory(history, rotatePlan(identitySplicePlan(4), 'left'), index, 25, 5);
    }
    expect(history.present.seed).toBe(8);
    expect(history.past).toHaveLength(5);
    expect(history.past.map((snapshot) => snapshot.seed)).toEqual([3, 4, 5, 6, 7]);
    // Undoing all the way stops at the oldest retained snapshot instead of failing.
    let oldest = history;
    for (let step = 0; step < 10; step += 1) oldest = undoSpliceHistory(oldest, 5);
    expect(oldest.present.seed).toBe(3);
    expect(oldest.past).toEqual([]);
    expect(oldest.future).toHaveLength(5);
  });

  it('keeps the Splice Lab page wired as a separate field linked from the studio', () => {
    const root = process.cwd();
    const labHtml = fs.readFileSync(path.resolve(root, 'splice.html'), 'utf8');
    const studioHtml = fs.readFileSync(path.resolve(root, 'index.html'), 'utf8');
    const labSource = fs.readFileSync(path.resolve(root, 'src/splice-page.ts'), 'utf8');
    const viteConfig = fs.readFileSync(path.resolve(root, 'vite.config.ts'), 'utf8');

    expect(labHtml).toContain('src="./src/splice-page.ts"');
    expect(labHtml).toContain('href="./index.html"');
    expect(studioHtml).toContain('href="./splice.html"');
    for (const id of [
      'play-btn',
      'stop-btn',
      'bpm-number',
      'monitor-splice-btn',
      'monitor-source-btn',
      'splice-source',
      'slice-size',
      'splice-seed',
      'splice-intensity',
      'generate-btn',
      'roll-seed-btn',
      'undo-btn',
      'redo-btn',
      'slice-plan',
      'splice-preview',
      'toast',
    ]) {
      expect(labHtml, id).toContain(`id="${id}"`);
    }
    // The lab boots its own engine and preview but never reads or writes studio state.
    expect(labSource).toContain('new JamEngine(');
    expect(labSource).not.toMatch(/polyrhythm\.studio|parseProjectFile|saveStudio|localStorage\.setItem\([^)]*studio/i);
    expect(viteConfig).toMatch(/main:\s*path\.resolve\('index\.html'\)/);
    expect(viteConfig).toMatch(/splice:\s*path\.resolve\('splice\.html'\)/);
  });
});

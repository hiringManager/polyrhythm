import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resumeAudioContext } from '../src/audio/engine';

describe('mobile audio unlock', () => {
  it('retries a blocked resume on a later gesture without hanging', async () => {
    let active = false;
    let resumeCalls = 0;
    const blockedResolvers: Array<() => void> = [];
    const ctx = {
      state: 'suspended',
      resume(): Promise<void> {
        resumeCalls += 1;
        if (!active) {
          // Mimics Chrome/Safari mobile: resume() asked before activation stays pending.
          return new Promise<void>((resolve) => {
            blockedResolvers.push(resolve);
          });
        }
        this.state = 'running';
        return Promise.resolve();
      },
    };

    await expect(resumeAudioContext(ctx, 25)).resolves.toBe(false);
    expect(resumeCalls).toBe(1);
    expect(ctx.state).toBe('suspended');

    // A later gesture (touchend/click) retries resume and succeeds.
    active = true;
    await expect(resumeAudioContext(ctx, 100)).resolves.toBe(true);
    expect(resumeCalls).toBe(2);
    expect(ctx.state).toBe('running');

    // Once running, no further resume call is needed.
    await expect(resumeAudioContext(ctx, 100)).resolves.toBe(true);
    expect(resumeCalls).toBe(2);

    // The first, previously blocked attempt resolving late is harmless.
    blockedResolvers[0]?.();
    await Promise.resolve();
  });

  it('treats rejected or throwing resume calls as not running', async () => {
    const rejecting = {
      state: 'suspended',
      resume: () => Promise.reject(new Error('no activation')),
    };
    await expect(resumeAudioContext(rejecting, 30)).resolves.toBe(false);

    const throwing = {
      state: 'suspended',
      resume: (): Promise<void> => {
        throw new Error('blocked');
      },
    };
    await expect(resumeAudioContext(throwing, 30)).resolves.toBe(false);

    let calls = 0;
    const alreadyRunning = {
      state: 'running',
      resume: () => {
        calls += 1;
        return Promise.resolve();
      },
    };
    await expect(resumeAudioContext(alreadyRunning, 30)).resolves.toBe(true);
    expect(calls).toBe(0);
  });

  it('wires first-gesture audio unlock from click, never pointerdown, on the unified page', () => {
    const root = process.cwd();
    const mainSource = fs.readFileSync(path.resolve(root, 'src/main.ts'), 'utf8');
    const panelSource = fs.readFileSync(path.resolve(root, 'src/splice-panel.ts'), 'utf8');
    const engineSource = fs.readFileSync(path.resolve(root, 'src/audio/engine.ts'), 'utf8');

    expect(mainSource).not.toMatch(
      /addEventListener\(\s*['"]pointerdown['"]\s*,\s*(?:\(\)\s*=>|function)[\s\S]{0,220}?requestUnlock/,
    );
    expect(mainSource).toMatch(/addEventListener\(\s*['"]click['"]\s*,\s*(?:\(\)\s*=>|function)[\s\S]{0,220}?requestUnlock\(\)/);
    // Cut & splice shares the one engine, so there is no second unlock path or AudioContext.
    expect(panelSource).not.toContain('new JamEngine(');
    expect(panelSource).not.toContain('engine.unlock()');
    // The engine never lets an unanswered resume block the kit load, retries it with a
    // timeout, and refuses to start transport while the context is still suspended.
    expect(engineSource).toMatch(/resumeAudioContext\(this\.ctx, RESUME_TIMEOUT_MS\)/);
    expect(engineSource).toMatch(/!this\.kitLoaded \|\| this\.ctx\.state !== 'running'/);
  });
});

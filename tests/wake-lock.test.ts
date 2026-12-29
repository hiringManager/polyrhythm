import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ScreenWakeLockKeeper,
  type WakeLockDocumentLike,
  type WakeLockNavigatorLike,
  type WakeLockSentinelLike,
} from '../src/wake-lock';

const flush = async (): Promise<void> => {
  for (let index = 0; index < 4; index += 1) await Promise.resolve();
};

function createFakeEnvironment() {
  const listeners = new Set<() => void>();
  const sentinels: WakeLockSentinelLike[] = [];
  let requests = 0;
  let releases = 0;
  let failNext = false;

  const doc: WakeLockDocumentLike = {
    visibilityState: 'visible',
    addEventListener(type, listener) {
      if (type === 'visibilitychange') listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'visibilitychange') listeners.delete(listener);
    },
  };

  const nav: WakeLockNavigatorLike = {
    wakeLock: {
      request: async (type) => {
        expect(type).toBe('screen');
        requests += 1;
        if (failNext) {
          failNext = false;
          throw new Error('denied');
        }
        const releaseListeners = new Set<() => void>();
        const sentinel: WakeLockSentinelLike = {
          released: false,
          addEventListener(event, listener) {
            if (event === 'release') releaseListeners.add(listener);
          },
          async release() {
            if (sentinel.released) return;
            sentinel.released = true;
            releases += 1;
            for (const listener of [...releaseListeners]) listener();
          },
        };
        sentinels.push(sentinel);
        return sentinel;
      },
    },
  };

  const setVisibility = async (state: DocumentVisibilityState): Promise<void> => {
    doc.visibilityState = state;
    if (state === 'hidden') {
      // Real browsers release active screen locks automatically when the page is hidden.
      for (const sentinel of [...sentinels]) await sentinel.release();
    }
    for (const listener of [...listeners]) listener();
    await flush();
  };

  return {
    doc,
    nav,
    listeners,
    sentinels,
    setVisibility,
    counts: () => ({ requests, releases }),
    failNextRequest: () => {
      failNext = true;
    },
  };
}

describe('Screen wake lock keeper', () => {
  it('acquires one screen lock on play, ignores extra requests, and releases on pause or stop', async () => {
    const env = createFakeEnvironment();
    const keeper = new ScreenWakeLockKeeper(env.nav, env.doc);
    expect(keeper.supported).toBe(true);
    expect(keeper.held).toBe(false);
    expect(keeper.desired).toBe(false);

    await keeper.setActive(true);
    expect(keeper.desired).toBe(true);
    expect(keeper.held).toBe(true);
    expect(env.counts()).toEqual({ requests: 1, releases: 0 });
    expect(env.sentinels[0].released).toBe(false);

    await keeper.setActive(true);
    expect(env.counts().requests).toBe(1);

    await keeper.setActive(false);
    expect(keeper.desired).toBe(false);
    expect(keeper.held).toBe(false);
    expect(env.counts()).toEqual({ requests: 1, releases: 1 });
    expect(env.sentinels[0].released).toBe(true);

    await keeper.setActive(false);
    expect(env.counts().requests).toBe(1);
    expect(env.counts().releases).toBe(1);
  });

  it('keeps playback alive when a lock request is denied and retries on the next play gesture', async () => {
    const env = createFakeEnvironment();
    const keeper = new ScreenWakeLockKeeper(env.nav, env.doc);
    env.failNextRequest();
    await expect(keeper.setActive(true)).resolves.toBeUndefined();
    expect(keeper.held).toBe(false);
    expect(keeper.desired).toBe(true);
    expect(env.counts()).toEqual({ requests: 1, releases: 0 });

    await keeper.setActive(true);
    expect(keeper.held).toBe(true);
    expect(env.counts().requests).toBe(2);
  });

  it('reacquires after the page becomes visible again and stops on dispose', async () => {
    const env = createFakeEnvironment();
    const keeper = new ScreenWakeLockKeeper(env.nav, env.doc);
    await keeper.setActive(true);
    expect(keeper.held).toBe(true);
    expect(env.counts().requests).toBe(1);

    await env.setVisibility('hidden');
    expect(keeper.held).toBe(false);
    expect(env.sentinels[0].released).toBe(true);

    await env.setVisibility('visible');
    await keeper.sync();
    expect(keeper.held).toBe(true);
    expect(env.counts().requests).toBe(2);
    expect(env.sentinels[1].released).toBe(false);

    keeper.dispose();
    await flush();
    expect(keeper.desired).toBe(false);
    expect(keeper.held).toBe(false);
    expect(env.sentinels[1].released).toBe(true);
    expect(env.listeners.size).toBe(0);

    await keeper.setActive(true);
    expect(keeper.held).toBe(false);
    expect(env.counts().requests).toBe(2);
  });

  it('is wired into the one shared transport on the main page', () => {
    const root = process.cwd();
    const source = fs.readFileSync(path.resolve(root, 'src/main.ts'), 'utf8');
    expect(source).toContain("from './wake-lock'");
    expect(source).toContain('createScreenWakeLock()');
    expect(source).toContain('screenWakeLock?.setActive(true)');
    expect(source).toContain('screenWakeLock?.setActive(false)');
    const panel = fs.readFileSync(path.resolve(root, 'src/splice-panel.ts'), 'utf8');
    expect(panel).not.toContain('createScreenWakeLock');
    expect(panel).not.toContain("from './wake-lock'");
  });
});

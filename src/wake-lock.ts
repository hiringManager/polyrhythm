/*
 * Small Screen Wake Lock helper shared by the studio and Splice Lab.
 * Keeps the phone screen awake while the drums play, and never blocks playback
 * when the API is missing, denied, or the page is hidden.
 */

export interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener?(type: 'release', listener: () => void): void;
}

export interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

export interface WakeLockNavigatorLike {
  wakeLock?: WakeLockLike;
}

export interface WakeLockDocumentLike {
  visibilityState: DocumentVisibilityState;
  addEventListener?(type: 'visibilitychange', listener: () => void): void;
  removeEventListener?(type: 'visibilitychange', listener: () => void): void;
}

export class ScreenWakeLockKeeper {
  private sentinel: WakeLockSentinelLike | null = null;
  private wanted = false;
  private pending: Promise<void> | null = null;
  private disposed = false;

  private readonly onVisibilityChange = (): void => {
    void this.sync();
  };

  constructor(
    private readonly nav: WakeLockNavigatorLike,
    private readonly doc: WakeLockDocumentLike,
  ) {
    this.doc.addEventListener?.('visibilitychange', this.onVisibilityChange);
  }

  get supported(): boolean {
    return typeof this.nav.wakeLock?.request === 'function';
  }

  /** True when this page currently holds a live screen wake lock. */
  get held(): boolean {
    return Boolean(this.sentinel && !this.sentinel.released);
  }

  /** True between Play and Pause/Stop, even if the lock request was denied. */
  get desired(): boolean {
    return this.wanted;
  }

  /** Ask to keep the screen awake while playing, or release it on pause/stop. */
  setActive(active: boolean): Promise<void> {
    this.wanted = active;
    return this.sync();
  }

  /** Bring the actual lock in line with `wanted` and page visibility. */
  async sync(): Promise<void> {
    if (this.disposed) return;
    if (!this.wanted || this.doc.visibilityState !== 'visible') {
      await this.release();
      return;
    }
    if (this.held) return;
    if (this.pending) {
      await this.pending;
      return;
    }
    const wakeLock = this.nav.wakeLock;
    if (!wakeLock || typeof wakeLock.request !== 'function') return;
    this.pending = (async () => {
      try {
        const sentinel = await wakeLock.request('screen');
        if (this.disposed || !this.wanted || this.doc.visibilityState !== 'visible') {
          if (!sentinel.released) await sentinel.release().catch(() => undefined);
          return;
        }
        this.sentinel = sentinel;
        sentinel.addEventListener?.('release', () => {
          if (this.sentinel === sentinel) this.sentinel = null;
        });
      } catch {
        // Denied, unsupported at runtime, or blocked by battery saver: playback continues.
      } finally {
        this.pending = null;
      }
    })();
    await this.pending;
  }

  private async release(): Promise<void> {
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (!sentinel || sentinel.released) return;
    try {
      await sentinel.release();
    } catch {
      // already released by the browser
    }
  }

  dispose(): void {
    this.disposed = true;
    this.wanted = false;
    this.doc.removeEventListener?.('visibilitychange', this.onVisibilityChange);
    void this.release();
  }
}

/** Null in non-browser environments or browsers without the Screen Wake Lock API. */
export function createScreenWakeLock(): ScreenWakeLockKeeper | null {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return null;
  const nav = navigator as Navigator & WakeLockNavigatorLike;
  if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') return null;
  return new ScreenWakeLockKeeper(nav, document);
}

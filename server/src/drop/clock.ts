export type TimerHandle = unknown;

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export class SystemClock implements Clock {
  public now(): number {
    return Date.now();
  }

  public setTimeout(fn: () => void, ms: number): TimerHandle {
    return globalThis.setTimeout(fn, Math.max(0, ms));
  }

  public clearTimeout(handle: TimerHandle): void {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  }
}

interface ScheduledTimer {
  id: number;
  dueAt: number;
  fn: () => void;
  cancelled: boolean;
}

/**
 * Deterministic virtual clock for full-lifecycle Drop Window seam testing.
 * Steps chronologically through timers and yields microtasks between callbacks
 * so async gateway / DB promises settle predictably at their exact virtual timestamp.
 */
export class FakeClock implements Clock {
  private currentMs: number;
  private nextId = 1;
  private timers: ScheduledTimer[] = [];

  constructor(initialMs = Date.parse('2026-12-28T18:50:00.000Z')) {
    this.currentMs = initialMs;
  }

  public now(): number {
    return this.currentMs;
  }

  public setNow(timestampMs: number): void {
    this.currentMs = timestampMs;
  }

  public setTimeout(fn: () => void, ms: number): TimerHandle {
    const id = this.nextId++;
    const dueAt = this.currentMs + Math.max(0, ms);
    this.timers.push({ id, dueAt, fn, cancelled: false });
    return id;
  }

  public clearTimeout(handle: TimerHandle): void {
    const id = Number(handle);
    const found = this.timers.find((t) => t.id === id);
    if (found) {
      found.cancelled = true;
    }
  }

  public get pendingTimerCount(): number {
    return this.timers.filter((t) => !t.cancelled).length;
  }

  public async flushMicrotasks(rounds = 8): Promise<void> {
    for (let i = 0; i < rounds; i++) {
      await Promise.resolve();
    }
  }

  public async advanceBy(deltaMs: number): Promise<void> {
    const targetMs = this.currentMs + Math.max(0, deltaMs);
    await this.advanceTo(targetMs);
  }

  public async advanceTo(targetMs: number): Promise<void> {
    await this.flushMicrotasks();

    while (true) {
      this.timers = this.timers.filter((t) => !t.cancelled);
      const ready = this.timers
        .filter((t) => !t.cancelled && t.dueAt <= targetMs)
        .sort((a, b) => (a.dueAt !== b.dueAt ? a.dueAt - b.dueAt : a.id - b.id));

      const next = ready[0];
      if (!next) {
        break;
      }

      next.cancelled = true;
      if (next.dueAt > this.currentMs) {
        this.currentMs = next.dueAt;
      }

      next.fn();
      await this.flushMicrotasks();
    }

    if (targetMs > this.currentMs) {
      this.currentMs = targetMs;
    }
    await this.flushMicrotasks();
  }
}

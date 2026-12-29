import type { ServerResponse } from 'node:http';
import type {
  AlertPayload,
  BuyerSessionStatus,
  DetectedPostRecord,
  DropStatus,
  SafetyHaltSignal,
} from '@psmile/core';

export type SseEventName =
  | 'state'
  | 'post'
  | 'session'
  | 'halt'
  | 'alert'
  | 'heartbeat';

export class SseHub {
  private readonly clients = new Set<ServerResponse>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private onSessionListener?: (
    session: BuyerSessionStatus | Record<string, unknown>,
  ) => void;

  constructor(
    private readonly getSnapshot?: () => {
      status: unknown;
      session: unknown;
      nowMs: number;
    },
    heartbeatIntervalMs = 2000,
    onSessionUpdate?: (
      session: BuyerSessionStatus | Record<string, unknown>,
    ) => void,
  ) {
    this.onSessionListener = onSessionUpdate;
    if (heartbeatIntervalMs > 0) {
      this.heartbeatTimer = setInterval(() => {
        if (this.clients.size === 0) return;
        const snap = this.getSnapshot?.();
        this.broadcast('heartbeat', {
          nowMs: snap?.nowMs ?? Date.now(),
          state:
            snap &&
            typeof snap.status === 'object' &&
            snap.status !== null &&
            'state' in snap.status
              ? (snap.status as { state: string }).state
              : 'IDLE',
        });
      }, heartbeatIntervalMs);
      this.heartbeatTimer.unref?.();
    }
  }

  public addClient(res: ServerResponse): () => void {
    this.clients.add(res);

    const cleanup = () => {
      this.clients.delete(res);
    };

    res.on('close', cleanup);
    res.on('error', cleanup);

    const snap = this.getSnapshot?.();
    if (snap && !res.writableEnded && !res.destroyed) {
      const initialFrames =
        this.formatFrame('state', snap.status) +
        this.formatFrame('session', snap.session) +
        this.formatFrame('heartbeat', {
          nowMs: snap.nowMs,
          state:
            typeof snap.status === 'object' &&
            snap.status !== null &&
            'state' in snap.status
              ? (snap.status as { state: string }).state
              : 'IDLE',
        });
      try {
        res.write(initialFrames);
      } catch {
        this.clients.delete(res);
      }
    }

    return cleanup;
  }

  public broadcastState(status: DropStatus | Record<string, unknown>): void {
    this.broadcast('state', status);
  }

  public broadcastPost(post: DetectedPostRecord | Record<string, unknown>): void {
    this.broadcast('post', post);
  }

  public broadcastSession(
    session: BuyerSessionStatus | Record<string, unknown>,
  ): void {
    this.onSessionListener?.(session);
    this.broadcast('session', session);
  }

  public updateCachedSession(
    session: BuyerSessionStatus | Record<string, unknown>,
  ): void {
    this.onSessionListener?.(session);
  }

  public broadcastHalt(payload: {
    status: DropStatus | Record<string, unknown>;
    signal: SafetyHaltSignal | Record<string, unknown>;
    reason: string;
  }): void {
    this.broadcast('halt', payload);
  }

  public broadcastAlert(alert: AlertPayload | Record<string, unknown>): void {
    this.broadcast('alert', alert);
  }

  public broadcast(event: SseEventName, payload: unknown): void {
    if (this.clients.size === 0) return;
    const serialized = this.formatFrame(event, payload);
    for (const client of [...this.clients]) {
      if (client.writableEnded || client.destroyed) {
        this.clients.delete(client);
        continue;
      }
      try {
        client.write(serialized);
      } catch {
        this.clients.delete(client);
      }
    }
  }

  private sendTo(res: ServerResponse, event: SseEventName, payload: unknown): void {
    if (res.writableEnded || res.destroyed) return;
    try {
      res.write(this.formatFrame(event, payload));
    } catch {
      this.clients.delete(res);
    }
  }

  private formatFrame(event: SseEventName, payload: unknown): string {
    return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  }

  public get clientCount(): number {
    return this.clients.size;
  }

  public close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of [...this.clients]) {
      try {
        client.end();
        client.destroy();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}

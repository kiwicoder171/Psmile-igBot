import { randomUUID } from 'node:crypto';
import {
  evaluateCfPolicy,
  extractReservationCodeWithFallback,
  type BuyerSessionStatus,
  type DetectedPostRecord,
  type DropState,
  type DropStatus,
  type ExtractionResult,
  type PolicyDecision,
  type PostSnapshot,
  type SafetyHaltSignal,
  type Shop,
} from '@psmile/core';
import type { AlertService } from '../alerts/service.js';
import type { PsmileDatabase } from '../db/database.js';
import {
  createSafetyHaltSignal,
  extractSafetyHaltFromUnknown,
  isSafetyHaltSignal,
  type InstagramGateway,
} from '../instagram/gateway.js';
import {
  serializeDetectedPost,
  serializeDropStatus,
  serializeSession,
} from '../serializers.js';
import type { SseHub } from '../sse/hub.js';
import { SystemClock, type Clock, type TimerHandle } from './clock.js';

const PRE_WARM_LEAD_MS = 60_000;
const BURST_LEAD_MS = 10_000;

export interface ArmDropInput {
  shopId: string;
  armNow?: boolean;
  targetTime?: string | null; // "HH:MM" or ISO string
  targetTimeMs?: number | null;
  scheduledStartAt?: string | null;
  windowDurationMin?: number;
  windowDurationMinutes?: number;
  windowDurationMs?: number;
  dryRun?: boolean;
  dryRunMode?: boolean;
  maxItemCap?: number;
  unlimitedMode?: boolean;
}

export interface UpdateLivePolicyInput {
  dryRun?: boolean;
  dryRunMode?: boolean;
  maxItemCap?: number;
  unlimitedMode?: boolean;
}

interface QueuedCommentTask {
  runId: string;
  shopId: string;
  shopHandle: string;
  snapshot: PostSnapshot;
  code: string;
  recordId: string;
}

export interface DropOrchestratorDeps {
  db: PsmileDatabase;
  gateway: InstagramGateway;
  alerts: AlertService;
  sseHub?: SseHub;
  clock?: Clock;
  random?: () => number;
  ollamaFetchImpl?: typeof fetch;
}

export class DropConflictError extends Error {
  public readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'DropConflictError';
  }
}

export class DropValidationError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'DropValidationError';
  }
}

export class DropOrchestrator {
  private readonly db: PsmileDatabase;
  private readonly gateway: InstagramGateway;
  private readonly alerts: AlertService;
  private sseHub?: SseHub;
  private readonly clock: Clock;
  private readonly random: () => number;
  private readonly ollamaFetchImpl?: typeof fetch;

  private state: DropState = 'IDLE';
  private runId: string | null = null;
  private shopId: string | null = null;
  private shopHandle: string | null = null;
  private scheduledStartMs: number | null = null;
  private windowDurationMs = 10 * 60_000;
  private windowEndsAtMs: number | null = null;

  private dryRunMode = true;
  private unlimitedMode = false;
  private maxItemCap = 2;

  private baselinePostPks = new Set<string>();
  private inRunClaimedPks = new Set<string>();
  private detectedPosts = new Map<string, DetectedPostRecord>();
  private staggerQueue: QueuedCommentTask[] = [];

  private sentCount = 0;
  private skippedCount = 0;
  private failedCount = 0;

  private lastPollAt: string | null = null;
  private nextPollAt: string | null = null;
  private haltSignal: SafetyHaltSignal | null = null;
  private disarmReason: string | null = null;

  private preWarmTimer: TimerHandle | null = null;
  private burstStartTimer: TimerHandle | null = null;
  private windowEndTimer: TimerHandle | null = null;
  private pollTimer: TimerHandle | null = null;
  private staggerTimer: TimerHandle | null = null;

  private pollInFlight = false;
  private pollInFlightRunId: string | null = null;
  private pendingRearmedPollRunId: string | null = null;
  private queueDispatchInFlight = false;
  private lastDispatchCompletedAtMs: number | null = null;

  constructor(deps: DropOrchestratorDeps) {
    this.db = deps.db;
    this.gateway = deps.gateway;
    this.alerts = deps.alerts;
    this.sseHub = deps.sseHub;
    this.clock = deps.clock ?? new SystemClock();
    this.random = deps.random ?? Math.random;
    this.ollamaFetchImpl = deps.ollamaFetchImpl;
  }

  public attachSseHub(hub: SseHub): void {
    this.sseHub = hub;
  }

  public getNowMs(): number {
    return this.clock.now();
  }

  public getStatus(): DropStatus {
    let watchingCount = 0;
    for (const rec of this.detectedPosts.values()) {
      if (rec.outcome === 'watching_caption') {
        watchingCount += 1;
      }
    }

    return {
      state: this.state,
      runId: this.runId,
      shopId: this.shopId,
      shopHandle: this.shopHandle,
      scheduledStartAt:
        this.scheduledStartMs !== null
          ? new Date(this.scheduledStartMs).toISOString()
          : null,
      windowDurationMs: this.windowDurationMs,
      windowEndsAt:
        this.windowEndsAtMs !== null
          ? new Date(this.windowEndsAtMs).toISOString()
          : null,
      dryRunMode: this.dryRunMode,
      unlimitedMode: this.unlimitedMode,
      maxItemCap: this.maxItemCap,
      baselineCount: this.baselinePostPks.size,
      detectedCount: this.detectedPosts.size,
      queuedCount: this.staggerQueue.length,
      watchingCount,
      sentCount: this.sentCount,
      skippedCount: this.skippedCount,
      failedCount: this.failedCount,
      lastPollAt: this.lastPollAt,
      nextPollAt: this.nextPollAt,
      haltSignal: this.haltSignal,
      disarmReason: this.disarmReason,
    };
  }

  public getActivePosts(): DetectedPostRecord[] {
    return [...this.detectedPosts.values()].sort((a, b) =>
      b.firstSeenAt.localeCompare(a.firstSeenAt),
    );
  }

  private emitState(): void {
    const settings = this.db.getPublicSettings();
    this.sseHub?.broadcastState(
      serializeDropStatus(this.getStatus(), settings.pollIntervalMs),
    );
  }

  private emitPost(record: DetectedPostRecord): void {
    this.sseHub?.broadcastPost(serializeDetectedPost(record));
  }

  private emitSession(session: BuyerSessionStatus): void {
    this.sseHub?.broadcastSession(serializeSession(session));
  }

  private syncRunToDb(): void {
    if (!this.runId) return;
    const isTerminal =
      this.state === 'DISARMED' || this.state === 'SAFETY_HALT';
    this.db.updateDropRun(this.runId, {
      finalState: this.state,
      endedAt: isTerminal ? new Date(this.clock.now()).toISOString() : null,
      dryRunMode: this.dryRunMode,
      unlimitedMode: this.unlimitedMode,
      maxItemCap: this.maxItemCap,
      disarmReason: this.disarmReason,
      haltReason: this.haltSignal?.reason ?? null,
      baselineCount: this.baselinePostPks.size,
      detectedCount: this.detectedPosts.size,
      sentCount: this.sentCount,
      skippedCount: this.skippedCount,
      failedCount: this.failedCount,
    });
  }

  private clearAllTimers(): void {
    if (this.preWarmTimer !== null) {
      this.clock.clearTimeout(this.preWarmTimer);
      this.preWarmTimer = null;
    }
    if (this.burstStartTimer !== null) {
      this.clock.clearTimeout(this.burstStartTimer);
      this.burstStartTimer = null;
    }
    if (this.windowEndTimer !== null) {
      this.clock.clearTimeout(this.windowEndTimer);
      this.windowEndTimer = null;
    }
    if (this.pollTimer !== null) {
      this.clock.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.staggerTimer !== null) {
      this.clock.clearTimeout(this.staggerTimer);
      this.staggerTimer = null;
    }
    this.nextPollAt = null;
  }

  private cancelPendingQueue(
    reasonDetail: string,
    skipReasonOverride?: PolicyDecision['skipReason'],
  ): void {
    const nowIso = new Date(this.clock.now()).toISOString();
    if (this.staggerTimer !== null) {
      this.clock.clearTimeout(this.staggerTimer);
      this.staggerTimer = null;
    }

    while (this.staggerQueue.length > 0) {
      const task = this.staggerQueue.shift()!;
      const existing = this.detectedPosts.get(task.snapshot.pk);
      if (existing && existing.outcome === 'queued') {
        const updated: DetectedPostRecord = {
          ...existing,
          lastCheckedAt: nowIso,
          outcome: 'cancelled',
          policy: skipReasonOverride
            ? {
                eligible: false,
                skipReason: skipReasonOverride,
                detail: reasonDetail,
              }
            : existing.policy,
          errorMessage: reasonDetail,
        };
        this.detectedPosts.set(updated.postPk, updated);
        this.db.upsertDetectedPost(updated);
        this.emitPost(updated);
      }
    }
  }

  private resolveTargetTimeMs(input: ArmDropInput, nowMs: number): number | null {
    if (input.armNow) {
      return null;
    }
    if (
      typeof input.targetTimeMs === 'number' &&
      Number.isFinite(input.targetTimeMs)
    ) {
      return input.targetTimeMs;
    }
    if (input.scheduledStartAt) {
      const parsed = Date.parse(input.scheduledStartAt);
      if (!Number.isFinite(parsed)) {
        throw new DropValidationError('Invalid scheduledStartAt timestamp');
      }
      return parsed;
    }
    if (input.targetTime) {
      const trimmed = input.targetTime.trim();
      const hhmm = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
      if (hhmm) {
        const hours = Number(hhmm[1]);
        const minutes = Number(hhmm[2]);
        const seconds = hhmm[3] ? Number(hhmm[3]) : 0;
        if (
          hours < 0 ||
          hours > 23 ||
          minutes < 0 ||
          minutes > 59 ||
          seconds < 0 ||
          seconds > 59
        ) {
          throw new DropValidationError(
            'Invalid targetTime HH:MM (expected 00:00–23:59)',
          );
        }
        const candidate = new Date(nowMs);
        candidate.setHours(hours, minutes, seconds, 0);
        let ts = candidate.getTime();
        // If HH:MM is more than 60 seconds in the past, assume next calendar day
        if (ts < nowMs - 60_000) {
          ts += 24 * 60 * 60 * 1000;
        }
        return ts;
      }

      const isoParsed = Date.parse(trimmed);
      if (Number.isFinite(isoParsed)) {
        return isoParsed;
      }
      throw new DropValidationError(
        'Invalid targetTime format (expected HH:MM or ISO timestamp)',
      );
    }

    return null;
  }

  public async armDrop(input: ArmDropInput): Promise<DropStatus> {
    if (this.state === 'SAFETY_HALT') {
      throw new DropConflictError(
        'Cannot arm while in SAFETY_HALT — resolve issue and click Clear Halt first',
      );
    }

    const shop = this.db.getShopById(input.shopId, true);
    if (!shop) {
      throw new DropValidationError(`Shop "${input.shopId}" not found`);
    }

    // If a previous run was active, disarm it cleanly first
    if (
      this.state === 'SCHEDULED' ||
      this.state === 'PRE_WARM' ||
      this.state === 'ARMED_BURST'
    ) {
      this.disarmInternal('rearmed');
    }

    const settings = this.db.getPublicSettings();
    const nowMs = this.clock.now();
    const nowIso = new Date(nowMs).toISOString();
    const targetMs = this.resolveTargetTimeMs(input, nowMs);

    const durationMs =
      input.windowDurationMs !== undefined
        ? Math.max(15_000, Math.round(input.windowDurationMs))
        : Math.max(
            1,
            Math.round(
              input.windowDurationMin ??
                input.windowDurationMinutes ??
                settings.defaultDropWindowMinutes,
            ),
          ) * 60_000;

    const dryRunMode =
      input.dryRunMode ?? input.dryRun ?? true;
    const unlimitedMode = Boolean(input.unlimitedMode ?? false);
    const maxItemCap = Math.max(
      1,
      Math.round(input.maxItemCap ?? shop.defaultMaxItemCap),
    );

    // Reset runtime buffers
    this.clearAllTimers();
    this.baselinePostPks.clear();
    this.inRunClaimedPks.clear();
    this.detectedPosts.clear();
    this.staggerQueue = [];
    this.sentCount = 0;
    this.skippedCount = 0;
    this.failedCount = 0;
    this.lastPollAt = null;
    this.nextPollAt = null;
    this.haltSignal = null;
    this.disarmReason = null;
    this.lastDispatchCompletedAtMs = null;

    this.shopId = shop.id;
    this.shopHandle = shop.handle;
    this.scheduledStartMs = targetMs;
    this.windowDurationMs = durationMs;
    this.windowEndsAtMs = null;
    this.dryRunMode = dryRunMode;
    this.unlimitedMode = unlimitedMode;
    this.maxItemCap = maxItemCap;

    const initialState: DropState =
      targetMs !== null && targetMs - nowMs > PRE_WARM_LEAD_MS
        ? 'SCHEDULED'
        : 'PRE_WARM';

    const createdRun = this.db.createDropRun({
      shopId: shop.id,
      shopHandle: shop.handle,
      startedAt: nowIso,
      dryRunMode,
      unlimitedMode,
      maxItemCap,
      state: initialState,
    });

    this.runId = createdRun.id;
    this.state = initialState;

    if (targetMs === null || targetMs - nowMs <= BURST_LEAD_MS) {
      // Arm Now (or scheduled <= 10s away): pre-warm baseline snapshot immediately -> ARMED_BURST
      this.emitState();
      const preWarmOk = await this.executePreWarm(createdRun.id, shop);
      if (preWarmOk && this.runId === createdRun.id && this.state === 'PRE_WARM') {
        await this.enterArmedBurst(createdRun.id);
      }
      return this.getStatus();
    }

    if (targetMs - nowMs <= PRE_WARM_LEAD_MS) {
      // Between T-60s and T-10s: run PRE_WARM right away and schedule ARMED_BURST for T-10s
      this.emitState();
      const preWarmOk = await this.executePreWarm(createdRun.id, shop);
      if (preWarmOk && this.runId === createdRun.id && this.state === 'PRE_WARM') {
        const delayToBurst = Math.max(0, targetMs - BURST_LEAD_MS - this.clock.now());
        this.burstStartTimer = this.clock.setTimeout(() => {
          this.burstStartTimer = null;
          void this.enterArmedBurst(createdRun.id);
        }, delayToBurst);
      }
      return this.getStatus();
    }

    // > 60s before target drop time: wait in SCHEDULED until T-60s
    const delayToPreWarm = Math.max(0, targetMs - PRE_WARM_LEAD_MS - nowMs);
    this.preWarmTimer = this.clock.setTimeout(() => {
      this.preWarmTimer = null;
      void this.handleScheduledPreWarm(createdRun.id);
    }, delayToPreWarm);

    this.syncRunToDb();
    this.emitState();
    return this.getStatus();
  }

  private async handleScheduledPreWarm(expectedRunId: string): Promise<void> {
    if (this.runId !== expectedRunId || this.state !== 'SCHEDULED') return;
    const shop = this.shopId ? this.db.getShopById(this.shopId, true) : null;
    if (!shop) {
      this.disarmInternal('shop_deleted');
      return;
    }

    this.state = 'PRE_WARM';
    this.syncRunToDb();
    this.emitState();

    const ok = await this.executePreWarm(expectedRunId, shop);
    if (!ok || this.runId !== expectedRunId || this.state !== 'PRE_WARM') {
      return;
    }

    const targetMs = this.scheduledStartMs ?? this.clock.now();
    const delayToBurst = Math.max(0, targetMs - BURST_LEAD_MS - this.clock.now());
    if (delayToBurst === 0) {
      await this.enterArmedBurst(expectedRunId);
    } else {
      this.burstStartTimer = this.clock.setTimeout(() => {
        this.burstStartTimer = null;
        void this.enterArmedBurst(expectedRunId);
      }, delayToBurst);
    }
  }

  /**
   * Executes PRE_WARM checks: verifies Buyer Session health and snapshots
   * existing Shop post IDs so pre-existing posts are NEVER commented on.
   */
  private async executePreWarm(
    expectedRunId: string,
    shop: Shop,
  ): Promise<boolean> {
    try {
      const session = await this.gateway.checkSession();
      this.emitSession(session);

      if (this.runId !== expectedRunId || this.state !== 'PRE_WARM') {
        return false;
      }

      if (session.state === 'checkpoint_required') {
        await this.triggerSafetyHalt(
          createSafetyHaltSignal({
            reason: 'checkpoint_required',
            detectedAt: new Date(this.clock.now()).toISOString(),
            message:
              session.message ??
              'Buyer Session requires checkpoint resolution before Drop Window can arm',
          }),
        );
        return false;
      }

      if (session.state === 'logged_out') {
        await this.triggerSafetyHalt(
          createSafetyHaltSignal({
            reason: 'auth_lost',
            detectedAt: new Date(this.clock.now()).toISOString(),
            message:
              session.message ??
              'Buyer Session is logged out — log into Instagram before arming',
          }),
        );
        return false;
      }

      const baselinePosts = await this.gateway.fetchProfilePosts(shop.handle);
      if (this.runId !== expectedRunId || this.state !== 'PRE_WARM') {
        return false;
      }

      this.baselinePostPks.clear();
      for (const p of baselinePosts) {
        this.baselinePostPks.add(p.pk);
      }

      this.syncRunToDb();
      this.emitState();
      return true;
    } catch (err) {
      const halt = extractSafetyHaltFromUnknown(err);
      if (halt) {
        await this.triggerSafetyHalt(halt);
        return false;
      }

      await this.triggerSafetyHalt(
        createSafetyHaltSignal({
          reason: 'network_error',
          detectedAt: new Date(this.clock.now()).toISOString(),
          message:
            err instanceof Error
              ? `Pre-warm baseline fetch failed: ${err.message}`
              : 'Pre-warm baseline fetch failed',
        }),
      );
      return false;
    }
  }

  private async enterArmedBurst(expectedRunId: string): Promise<void> {
    if (this.runId !== expectedRunId) return;
    if (this.state !== 'PRE_WARM' && this.state !== 'SCHEDULED') return;

    const nowMs = this.clock.now();
    const anchorMs = Math.max(nowMs, this.scheduledStartMs ?? nowMs);
    this.state = 'ARMED_BURST';
    this.windowEndsAtMs = anchorMs + this.windowDurationMs;

    const ttlMs = Math.max(100, this.windowEndsAtMs - nowMs);
    this.windowEndTimer = this.clock.setTimeout(() => {
      this.windowEndTimer = null;
      if (this.runId === expectedRunId && this.state === 'ARMED_BURST') {
        this.disarmInternal('window_expired');
      }
    }, ttlMs);

    this.syncRunToDb();
    this.emitState();

    void this.alerts.notify({
      type: 'drop_armed',
      title: `Drop Window Armed (@${this.shopHandle ?? 'shop'})`,
      message: this.dryRunMode
        ? `Armed in Dry-Run Mode for @${this.shopHandle} (baseline ${this.baselinePostPks.size} posts)`
        : this.unlimitedMode
          ? `Armed in LIVE UNLIMITED MODE for @${this.shopHandle}`
          : `Armed LIVE (Max Item Cap ${this.maxItemCap}) for @${this.shopHandle}`,
      severity: this.unlimitedMode && !this.dryRunMode ? 'warning' : 'info',
      timestamp: new Date(nowMs).toISOString(),
      shopHandle: this.shopHandle,
    });

    await this.runPollCycle(expectedRunId);
  }

  private async runPollCycle(expectedRunId: string): Promise<void> {
    if (this.runId !== expectedRunId || this.state !== 'ARMED_BURST') {
      return;
    }

    if (this.pollInFlight) {
      if (this.pollInFlightRunId !== expectedRunId) {
        this.pendingRearmedPollRunId = expectedRunId;
      }
      return;
    }

    const shop = this.shopId ? this.db.getShopById(this.shopId, true) : null;
    if (!shop) {
      this.disarmInternal('shop_deleted');
      return;
    }

    this.pollInFlight = true;
    this.pollInFlightRunId = expectedRunId;
    if (this.pendingRearmedPollRunId === expectedRunId) {
      this.pendingRearmedPollRunId = null;
    }
    const pollStartedMs = this.clock.now();
    this.lastPollAt = new Date(pollStartedMs).toISOString();
    this.nextPollAt = null;

    try {
      const posts = await this.gateway.fetchProfilePosts(shop.handle);

      if (this.runId !== expectedRunId || this.state !== 'ARMED_BURST') {
        return;
      }

      const settings = this.db.getPublicSettings();
      const nowMs = this.clock.now();
      const nowIso = new Date(nowMs).toISOString();

      // Sort oldest-first so multi-post bursts process in chronological release order
      const chronological = [...posts].sort((a, b) => {
        const ta = Date.parse(a.takenAt);
        const tb = Date.parse(b.takenAt);
        if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
          return ta - tb;
        }
        return a.pk.localeCompare(b.pk);
      });

      const seenInPoll = new Set<string>();

      for (const post of chronological) {
        if (this.runId !== expectedRunId || this.state !== 'ARMED_BURST') {
          break;
        }

        seenInPoll.add(post.pk);

        // 1. Never process pre-existing baseline posts
        if (this.baselinePostPks.has(post.pk)) {
          continue;
        }

        // 2. Skip posts that already have a non-watching decision in this run
        const existing = this.detectedPosts.get(post.pk);
        if (existing && existing.outcome !== 'watching_caption') {
          continue;
        }

        const evalNowMs = this.clock.now();
        const evalNowIso = new Date(evalNowMs).toISOString();

        const extraction: ExtractionResult =
          await extractReservationCodeWithFallback(post.caption, {
            shopRules: shop.rules ?? [],
            ollama: {
              enabled: settings.ollamaEnabled,
              endpoint: settings.ollamaEndpoint,
              model: settings.ollamaModel,
              confidenceThreshold: settings.ollamaConfidenceThreshold,
              timeoutMs: settings.ollamaTimeoutMs,
              fetchImpl: this.ollamaFetchImpl,
            },
          });

        if (this.runId !== expectedRunId || this.state !== 'ARMED_BURST') {
          break;
        }

        // 3. 15-second Caption-Edit Watcher for newly published posts without a code yet
        const missingCodeCandidate =
          !extraction.isSold &&
          (!extraction.isDropPost || !extraction.code) &&
          extraction.stage !== 'rejected';

        if (missingCodeCandidate && settings.captionEditWatcherEnabled) {
          const firstSeenIso = existing?.firstSeenAt ?? evalNowIso;
          const firstSeenMs = existing
            ? Date.parse(existing.firstSeenAt)
            : evalNowMs;
          const watchUntilMs = firstSeenMs + settings.captionEditWatchMs;

          if (evalNowMs < watchUntilMs) {
            const watchingRecord: DetectedPostRecord = {
              id: existing?.id ?? `det_${randomUUID().slice(0, 12)}`,
              runId: expectedRunId,
              shopId: shop.id,
              postPk: post.pk,
              shortcode: post.shortcode,
              permalink:
                post.permalink ||
                `https://www.instagram.com/p/${post.shortcode}/`,
              thumbnailUrl: post.thumbnailUrl,
              caption: post.caption,
              takenAt: post.takenAt,
              commentCount: post.commentCount,
              firstSeenAt: firstSeenIso,
              lastCheckedAt: evalNowIso,
              watchUntil: new Date(watchUntilMs).toISOString(),
              extraction,
              policy: {
                eligible: false,
                skipReason: null,
                detail: `Watching for caption edit (${Math.ceil((watchUntilMs - evalNowMs) / 1000)}s remaining)`,
              },
              outcome: 'watching_caption',
              commentMethod: null,
              commentLatencyMs: null,
              errorMessage: null,
            };

            this.detectedPosts.set(post.pk, watchingRecord);
            this.db.upsertDetectedPost(watchingRecord);
            this.syncRunToDb();
            this.emitPost(watchingRecord);
            continue;
          }
        }

        // 4. Evaluate CF Policy
        const alreadyCommented =
          this.inRunClaimedPks.has(post.pk) ||
          this.db.hasCommented(shop.id, post.pk);

        const policy = evaluateCfPolicy({
          extraction,
          shop,
          caption: post.caption,
          commentCount: post.commentCount,
          alreadyCommented,
          sentCount: this.sentCount,
          maxItemCap: this.maxItemCap,
          unlimitedMode: this.unlimitedMode,
        });

        const firstSeenIso = existing?.firstSeenAt ?? evalNowIso;

        if (!policy.eligible || !extraction.code) {
          this.skippedCount += 1;
          const skippedRecord: DetectedPostRecord = {
            id: existing?.id ?? `det_${randomUUID().slice(0, 12)}`,
            runId: expectedRunId,
            shopId: shop.id,
            postPk: post.pk,
            shortcode: post.shortcode,
            permalink:
              post.permalink ||
              `https://www.instagram.com/p/${post.shortcode}/`,
            thumbnailUrl: post.thumbnailUrl,
            caption: post.caption,
            takenAt: post.takenAt,
            commentCount: post.commentCount,
            firstSeenAt: firstSeenIso,
            lastCheckedAt: evalNowIso,
            watchUntil: null,
            extraction,
            policy,
            outcome: 'skipped',
            commentMethod: null,
            commentLatencyMs: null,
            errorMessage: null,
          };

          this.detectedPosts.set(post.pk, skippedRecord);
          this.db.upsertDetectedPost(skippedRecord);
          this.syncRunToDb();
          this.emitPost(skippedRecord);
          continue;
        }

        // 5. Eligible Drop Post -> Enqueue into serialized 400–800ms stagger queue
        this.inRunClaimedPks.add(post.pk);
        const recordId = existing?.id ?? `det_${randomUUID().slice(0, 12)}`;
        const queuedRecord: DetectedPostRecord = {
          id: recordId,
          runId: expectedRunId,
          shopId: shop.id,
          postPk: post.pk,
          shortcode: post.shortcode,
          permalink:
            post.permalink ||
            `https://www.instagram.com/p/${post.shortcode}/`,
          thumbnailUrl: post.thumbnailUrl,
          caption: post.caption,
          takenAt: post.takenAt,
          commentCount: post.commentCount,
          firstSeenAt: firstSeenIso,
          lastCheckedAt: evalNowIso,
          watchUntil: null,
          extraction,
          policy,
          outcome: 'queued',
          commentMethod: null,
          commentLatencyMs: null,
          errorMessage: null,
        };

        this.detectedPosts.set(post.pk, queuedRecord);
        this.db.upsertDetectedPost(queuedRecord);
        this.staggerQueue.push({
          runId: expectedRunId,
          shopId: shop.id,
          shopHandle: shop.handle,
          snapshot: post,
          code: extraction.code,
          recordId,
        });

        this.syncRunToDb();
        this.emitPost(queuedRecord);
        this.emitState();
        this.scheduleNextQueueDispatch();
      }

      // Sweep any watching_caption posts that disappeared from feed and expired
      for (const rec of this.detectedPosts.values()) {
        if (
          rec.outcome === 'watching_caption' &&
          !seenInPoll.has(rec.postPk) &&
          rec.watchUntil &&
          Date.parse(rec.watchUntil) <= nowMs
        ) {
          this.skippedCount += 1;
          const expired: DetectedPostRecord = {
            ...rec,
            lastCheckedAt: nowIso,
            watchUntil: null,
            outcome: 'skipped',
            policy: {
              eligible: false,
              skipReason: 'not_drop_post',
              detail: 'Caption-Edit Watcher expired without reservation code',
            },
          };
          this.detectedPosts.set(expired.postPk, expired);
          this.db.upsertDetectedPost(expired);
          this.emitPost(expired);
        }
      }
    } catch (err) {
      // Ignore obsolete poll errors if this run was already disarmed/replaced
      if (this.runId === expectedRunId && this.state === 'ARMED_BURST') {
        const halt = extractSafetyHaltFromUnknown(err);
        if (halt) {
          this.pollInFlight = false;
          this.pollInFlightRunId = null;
          await this.triggerSafetyHalt(halt);
          return;
        }
      }
      // Transient non-halt network glitch: continue next scheduled burst poll
    } finally {
      this.pollInFlight = false;
      this.pollInFlightRunId = null;

      if (
        this.pendingRearmedPollRunId &&
        this.runId === this.pendingRearmedPollRunId &&
        this.state === 'ARMED_BURST'
      ) {
        const resumeRunId = this.pendingRearmedPollRunId;
        this.pendingRearmedPollRunId = null;
        void this.runPollCycle(resumeRunId);
      }
    }

    if (
      this.runId === expectedRunId &&
      this.state === 'ARMED_BURST' &&
      !this.pollInFlight &&
      this.pollTimer === null
    ) {
      const settings = this.db.getPublicSettings();
      const jitterSpan = settings.pollJitterMs;
      const jitter =
        jitterSpan > 0
          ? Math.round((this.random() * 2 - 1) * jitterSpan)
          : 0;
      const delayMs = Math.max(100, settings.pollIntervalMs + jitter);
      this.nextPollAt = new Date(this.clock.now() + delayMs).toISOString();

      this.pollTimer = this.clock.setTimeout(() => {
        this.pollTimer = null;
        void this.runPollCycle(expectedRunId);
      }, delayMs);

      this.syncRunToDb();
      this.emitState();
    }
  }

  private computeStaggerGapMs(): number {
    const settings = this.db.getPublicSettings();
    const min = settings.staggerMinMs;
    const max = Math.max(min, settings.staggerMaxMs);
    if (max === min) return min;
    return min + Math.round(this.random() * (max - min));
  }

  private scheduleNextQueueDispatch(): void {
    if (
      this.queueDispatchInFlight ||
      this.staggerTimer !== null ||
      this.staggerQueue.length === 0
    ) {
      return;
    }

    if (this.state !== 'ARMED_BURST') {
      return;
    }

    if (!this.unlimitedMode && this.sentCount >= this.maxItemCap) {
      this.cancelPendingQueue(
        `Max Item Cap reached (${this.sentCount}/${this.maxItemCap})`,
        'cap_reached',
      );
      this.disarmInternal('cap_reached');
      return;
    }

    if (this.lastDispatchCompletedAtMs === null) {
      void this.dispatchNextQueuedItem();
      return;
    }

    const gapMs = this.computeStaggerGapMs();
    const elapsed = this.clock.now() - this.lastDispatchCompletedAtMs;
    const waitMs = Math.max(0, gapMs - elapsed);

    if (waitMs === 0) {
      void this.dispatchNextQueuedItem();
      return;
    }

    this.staggerTimer = this.clock.setTimeout(() => {
      this.staggerTimer = null;
      void this.dispatchNextQueuedItem();
    }, waitMs);
  }

  private async dispatchNextQueuedItem(): Promise<void> {
    if (
      this.queueDispatchInFlight ||
      this.state !== 'ARMED_BURST' ||
      this.staggerQueue.length === 0
    ) {
      return;
    }

    if (!this.unlimitedMode && this.sentCount >= this.maxItemCap) {
      this.cancelPendingQueue(
        `Max Item Cap reached (${this.sentCount}/${this.maxItemCap})`,
        'cap_reached',
      );
      this.disarmInternal('cap_reached');
      return;
    }

    const task = this.staggerQueue.shift()!;
    this.queueDispatchInFlight = true;
    this.emitState();

    const record = this.detectedPosts.get(task.snapshot.pk);
    const dispatchStartMs = this.clock.now();
    const dispatchStartIso = new Date(dispatchStartMs).toISOString();
    const isTaskRunActive = () => this.runId === task.runId;

    const recordHistoricalRunDelta = (delta: {
      sent?: number;
      skipped?: number;
      failed?: number;
    }) => {
      const summary = this.db.getDropRunSummary(task.runId);
      if (!summary) return;
      this.db.updateDropRun(task.runId, {
        sentCount: summary.sentCount + (delta.sent ?? 0),
        skippedCount: summary.skippedCount + (delta.skipped ?? 0),
        failedCount: summary.failedCount + (delta.failed ?? 0),
      });
    };

    try {
      // ---------------------------------------------------------------------
      // Dry-Run Mode: Full pipeline parity with ZERO Instagram writes
      // ---------------------------------------------------------------------
      if (this.dryRunMode) {
        const finishedMs = this.clock.now();
        const finishedIso = new Date(finishedMs).toISOString();

        if (record) {
          const updated: DetectedPostRecord = {
            ...record,
            lastCheckedAt: finishedIso,
            outcome: 'dry_run',
            commentMethod: 'dry_run',
            commentLatencyMs: 0,
            errorMessage: null,
          };
          this.db.upsertDetectedPost(updated);
          if (isTaskRunActive()) {
            this.detectedPosts.set(updated.postPk, updated);
            this.emitPost(updated);
          }
        }

        if (isTaskRunActive()) {
          this.lastDispatchCompletedAtMs = finishedMs;
          this.sentCount += 1;
          this.syncRunToDb();
          this.emitState();
        } else {
          recordHistoricalRunDelta({ sent: 1 });
        }

        void this.alerts.notify({
          type: 'dry_run_match',
          title: `Dry-Run CF Matched (@${task.shopHandle})`,
          message: `Simulated CF "${task.code}" on ${task.snapshot.shortcode} (Dry-Run Mode — not posted)`,
          severity: 'info',
          timestamp: finishedIso,
          shopHandle: task.shopHandle,
          postShortcode: task.snapshot.shortcode,
          code: task.code,
          permalink: task.snapshot.permalink,
          latencyMs: 0,
        });
      } else {
        // -------------------------------------------------------------------
        // Live Mode: Strict SQLite UNIQUE(shop_id, post_pk) Deduplication Lock
        // -------------------------------------------------------------------
        const attemptId = this.db.claimCommentAttempt({
          runId: task.runId,
          shopId: task.shopId,
          postPk: task.snapshot.pk,
          shortcode: task.snapshot.shortcode,
          code: task.code,
          nowIso: dispatchStartIso,
        });

        if (!attemptId) {
          if (record) {
            const dupRecord: DetectedPostRecord = {
              ...record,
              lastCheckedAt: dispatchStartIso,
              outcome: 'skipped',
              policy: {
                eligible: false,
                skipReason: 'already_commented',
                detail: 'Deduplicated by SQLite (shop_id, post_pk) constraint',
              },
            };
            this.db.upsertDetectedPost(dupRecord);
            if (isTaskRunActive()) {
              this.detectedPosts.set(dupRecord.postPk, dupRecord);
              this.emitPost(dupRecord);
            }
          }
          if (isTaskRunActive()) {
            this.skippedCount += 1;
            this.syncRunToDb();
            this.emitState();
          } else {
            recordHistoricalRunDelta({ skipped: 1 });
          }
          return;
        }

        let haltFromGateway: SafetyHaltSignal | null = null;
        try {
          const outcome = await this.gateway.postComment(
            task.snapshot,
            task.code,
          );

          if (isSafetyHaltSignal(outcome)) {
            haltFromGateway = outcome;
          } else if (!outcome.ok) {
            haltFromGateway = outcome.haltSignal;
          } else {
            const finishedMs = this.clock.now();
            const finishedIso = new Date(finishedMs).toISOString();

            this.db.finalizeCommentAttempt({
              attemptId,
              status: 'sent',
              method: outcome.method,
              latencyMs: outcome.latencyMs,
              nowIso: finishedIso,
            });

            if (record) {
              const sentRecord: DetectedPostRecord = {
                ...record,
                lastCheckedAt: finishedIso,
                outcome: 'sent',
                commentMethod: outcome.method,
                commentLatencyMs: outcome.latencyMs,
                errorMessage: null,
              };
              this.db.upsertDetectedPost(sentRecord);
              if (isTaskRunActive()) {
                this.detectedPosts.set(sentRecord.postPk, sentRecord);
                this.emitPost(sentRecord);
              }
            }

            if (isTaskRunActive()) {
              this.lastDispatchCompletedAtMs = finishedMs;
              this.sentCount += 1;
              this.syncRunToDb();
              this.emitState();
            } else {
              recordHistoricalRunDelta({ sent: 1 });
            }

            void this.alerts.notify({
              type: 'comment_sent',
              title: `Reservation Comment Sent (@${task.shopHandle})`,
              message: `Commented "${task.code}" on ${task.snapshot.shortcode} via ${outcome.method} (${outcome.latencyMs}ms)`,
              severity: 'success',
              timestamp: finishedIso,
              shopHandle: task.shopHandle,
              postShortcode: task.snapshot.shortcode,
              code: task.code,
              permalink: task.snapshot.permalink,
              latencyMs: outcome.latencyMs,
            });
          }
        } catch (err) {
          haltFromGateway = extractSafetyHaltFromUnknown(err);
          if (!haltFromGateway) {
            const failedMs = this.clock.now();
            const failedIso = new Date(failedMs).toISOString();
            const errMsg =
              err instanceof Error ? err.message : 'Comment execution failed';

            this.db.finalizeCommentAttempt({
              attemptId,
              status: 'failed',
              errorMessage: errMsg,
              nowIso: failedIso,
            });

            if (record) {
              const failedRecord: DetectedPostRecord = {
                ...record,
                lastCheckedAt: failedIso,
                outcome: 'failed',
                errorMessage: errMsg,
              };
              this.db.upsertDetectedPost(failedRecord);
              if (isTaskRunActive()) {
                this.detectedPosts.set(failedRecord.postPk, failedRecord);
                this.emitPost(failedRecord);
              }
            }

            if (isTaskRunActive()) {
              this.lastDispatchCompletedAtMs = failedMs;
              this.failedCount += 1;
              this.syncRunToDb();
              this.emitState();
            } else {
              recordHistoricalRunDelta({ failed: 1 });
            }
          }
        }

        if (haltFromGateway) {
          const haltIso = new Date(this.clock.now()).toISOString();
          this.db.finalizeCommentAttempt({
            attemptId,
            status: 'halted',
            errorMessage: haltFromGateway.message,
            nowIso: haltIso,
          });
          if (record) {
            const haltedRecord: DetectedPostRecord = {
              ...record,
              lastCheckedAt: haltIso,
              outcome: 'failed',
              errorMessage: haltFromGateway.message,
            };
            this.db.upsertDetectedPost(haltedRecord);
            if (isTaskRunActive()) {
              this.detectedPosts.set(haltedRecord.postPk, haltedRecord);
              this.emitPost(haltedRecord);
            }
          }

          if (isTaskRunActive()) {
            this.failedCount += 1;
            this.queueDispatchInFlight = false;
            await this.triggerSafetyHalt(haltFromGateway);
            return;
          } else {
            recordHistoricalRunDelta({ failed: 1 });
          }
        }
      }
    } finally {
      this.queueDispatchInFlight = false;
      if (
        this.runId !== task.runId &&
        this.state === 'ARMED_BURST' &&
        this.staggerQueue.length > 0
      ) {
        this.scheduleNextQueueDispatch();
      }
    }

    // Check Max Item Cap auto-disarm right after dispatch completes
    if (
      this.state === 'ARMED_BURST' &&
      this.runId === task.runId &&
      !this.unlimitedMode &&
      this.sentCount >= this.maxItemCap
    ) {
      this.cancelPendingQueue(
        `Max Item Cap reached (${this.sentCount}/${this.maxItemCap})`,
        'cap_reached',
      );
      this.disarmInternal('cap_reached');
      return;
    }

    if (this.state === 'ARMED_BURST' && this.staggerQueue.length > 0) {
      this.scheduleNextQueueDispatch();
    }
  }

  public updatePolicy(input: UpdateLivePolicyInput): DropStatus {
    const dryRunNext = input.dryRunMode ?? input.dryRun;
    if (dryRunNext !== undefined) {
      this.dryRunMode = Boolean(dryRunNext);
    }
    if (input.maxItemCap !== undefined) {
      this.maxItemCap = Math.max(1, Math.round(input.maxItemCap));
    }
    if (input.unlimitedMode !== undefined) {
      this.unlimitedMode = Boolean(input.unlimitedMode);
    }

    // If user turned OFF Unlimited Mode (or lowered Max Item Cap) while armed and cap is already met
    if (
      this.state === 'ARMED_BURST' &&
      !this.unlimitedMode &&
      this.sentCount >= this.maxItemCap
    ) {
      this.cancelPendingQueue(
        `Max Item Cap reached (${this.sentCount}/${this.maxItemCap})`,
        'cap_reached',
      );
      this.disarmInternal('cap_reached');
      return this.getStatus();
    }

    this.syncRunToDb();
    this.emitState();
    return this.getStatus();
  }

  public disarm(reason = 'manual_disarm'): DropStatus {
    if (
      this.state === 'SCHEDULED' ||
      this.state === 'PRE_WARM' ||
      this.state === 'ARMED_BURST'
    ) {
      this.disarmInternal(reason);
    } else if (this.state === 'DISARMED') {
      this.state = 'IDLE';
      this.emitState();
    }
    return this.getStatus();
  }

  private disarmInternal(reason: string): void {
    this.clearAllTimers();
    this.cancelPendingQueue(`Drop Window disarmed (${reason})`);
    this.state = 'DISARMED';
    this.disarmReason = reason;
    this.syncRunToDb();
    this.emitState();

    void this.alerts.notify({
      type: 'drop_disarmed',
      title: `Drop Window Disarmed (${reason})`,
      message: `Disarmed for @${this.shopHandle ?? 'shop'} — sent ${this.sentCount} comment(s)`,
      severity: 'info',
      timestamp: new Date(this.clock.now()).toISOString(),
      shopHandle: this.shopHandle,
    });
  }

  public async killSwitch(): Promise<DropStatus> {
    const signal = createSafetyHaltSignal({
      reason: 'kill_switch',
      detectedAt: new Date(this.clock.now()).toISOString(),
      message: 'Global Kill-Switch engaged by user — all polling and queued comments halted',
    });
    await this.triggerSafetyHalt(signal, false);
    return this.getStatus();
  }

  public clearHalt(): DropStatus {
    this.clearAllTimers();
    this.cancelPendingQueue('Cleared Safety Halt');
    this.state = 'IDLE';
    this.haltSignal = null;
    this.disarmReason = null;
    this.windowEndsAtMs = null;
    this.scheduledStartMs = null;
    this.emitState();
    return this.getStatus();
  }

  public async triggerSafetyHalt(
    signal: SafetyHaltSignal,
    focusBrowserOnHalt = true,
  ): Promise<void> {
    this.clearAllTimers();
    this.cancelPendingQueue(`Safety Halt: ${signal.reason}`);
    this.state = 'SAFETY_HALT';
    this.haltSignal = signal;
    this.syncRunToDb();

    const settings = this.db.getPublicSettings();
    const serializedStatus = serializeDropStatus(
      this.getStatus(),
      settings.pollIntervalMs,
    );

    this.sseHub?.broadcastState(serializedStatus);
    this.sseHub?.broadcastHalt({
      status: serializedStatus,
      signal: serializedStatus.haltSignal!,
      reason: signal.reason,
    });

    if (
      focusBrowserOnHalt &&
      signal.reason !== 'kill_switch' &&
      signal.reason !== 'network_error'
    ) {
      await this.gateway.focusBrowser().catch(() => undefined);
    }

    await this.alerts.notify({
      type: 'safety_halt',
      title: `SAFETY HALT (${signal.reason})`,
      message: signal.message,
      severity: 'critical',
      timestamp: signal.detectedAt,
      shopHandle: this.shopHandle,
      haltReason: signal.reason,
    });
  }

  public shutdown(): void {
    this.clearAllTimers();
    this.staggerQueue = [];
  }
}

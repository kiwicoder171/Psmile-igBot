import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AlertDispatchResult,
  AlertPayload,
  BuyerSessionStatus,
  PostSnapshot,
} from '@psmile/core';
import type { AlertService } from '../src/alerts/service.js';
import { PsmileDatabase } from '../src/db/database.js';
import { FakeClock } from '../src/drop/clock.js';
import { DropConflictError, DropOrchestrator } from '../src/drop/orchestrator.js';
import {
  SafetyHaltError,
  createSafetyHaltSignal,
  type InstagramGateway,
  type PostCommentResult,
} from '../src/instagram/gateway.js';

class ScriptedInstagramGateway implements InstagramGateway {
  public session: BuyerSessionStatus = {
    state: 'logged_in',
    username: 'collector.th',
    browserOpen: true,
    lastCheckedAt: '2026-12-28T11:50:00.000Z',
    message: 'Authenticated',
  };

  public posts: PostSnapshot[] = [];
  public fetchCalls = 0;
  public focusCalls = 0;
  public postCommentCalls: Array<{
    postPk: string;
    shortcode: string;
    code: string;
    atMs: number;
  }> = [];

  public onFetchPosts?: () => Promise<PostSnapshot[]> | PostSnapshot[];
  public onPostComment?: (
    post: PostSnapshot,
    code: string,
  ) => Promise<PostCommentResult> | PostCommentResult;

  constructor(private readonly clock: FakeClock) {}

  public async launchLoginBrowser(): Promise<BuyerSessionStatus> {
    this.session = { ...this.session, browserOpen: true };
    return this.session;
  }

  public async focusBrowser(): Promise<void> {
    this.focusCalls += 1;
  }

  public async checkSession(): Promise<BuyerSessionStatus> {
    return this.session;
  }

  public async fetchProfilePosts(_handle: string): Promise<PostSnapshot[]> {
    this.fetchCalls += 1;
    if (this.onFetchPosts) {
      return await this.onFetchPosts();
    }
    return this.posts.map((p) => ({ ...p }));
  }

  public async postComment(
    post: PostSnapshot,
    code: string,
  ): Promise<PostCommentResult> {
    this.postCommentCalls.push({
      postPk: post.pk,
      shortcode: post.shortcode,
      code,
      atMs: this.clock.now(),
    });
    if (this.onPostComment) {
      return await this.onPostComment(post, code);
    }
    return {
      ok: true,
      method: 'web_api',
      latencyMs: 165,
    };
  }

  public async close(): Promise<void> {}
}

class RecordingAlertService implements AlertService {
  public events: AlertPayload[] = [];

  public async notify(payload: AlertPayload): Promise<AlertDispatchResult> {
    this.events.push(payload);
    return { chimeOk: true, errors: [] };
  }
}

function makePost(params: {
  pk: string;
  shortcode?: string;
  caption: string;
  takenAtMs: number;
  commentCount?: number;
}): PostSnapshot {
  const shortcode = params.shortcode ?? `SC_${params.pk}`;
  return {
    pk: params.pk,
    shortcode,
    caption: params.caption,
    thumbnailUrl: `https://cdn.example.com/${params.pk}.jpg`,
    permalink: `https://www.instagram.com/p/${shortcode}/`,
    takenAt: new Date(params.takenAtMs).toISOString(),
    commentCount: params.commentCount ?? 0,
  };
}

describe('DropOrchestrator Seam Integration Tests (FakeClock + ScriptedGateway + SQLite)', () => {
  const openDbs: PsmileDatabase[] = [];
  const tempDirs: string[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()!.close();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function setupHarness(opts?: {
    dbPath?: string;
    initialMs?: number;
    randomSeq?: number[];
  }) {
    const clock = new FakeClock(
      opts?.initialMs ?? Date.parse('2026-12-28T11:57:00.000Z'),
    );
    const db = new PsmileDatabase(opts?.dbPath ?? ':memory:');
    openDbs.push(db);

    // Zero poll jitter by default in seam tests unless overridden, keeping 400-800ms stagger active
    db.updateSettings({
      pollIntervalMs: 1000,
      pollJitterMs: 0,
      staggerMinMs: 400,
      staggerMaxMs: 800,
      captionEditWatcherEnabled: true,
      captionEditWatchMs: 15_000,
    });

    const gateway = new ScriptedInstagramGateway(clock);
    const alerts = new RecordingAlertService();
    let idx = 0;
    const seq = opts?.randomSeq ?? [0.5];
    const random = () => {
      const val = seq[idx % seq.length];
      idx += 1;
      return val;
    };

    const orchestrator = new DropOrchestrator({
      db,
      gateway,
      alerts,
      clock,
      random,
    });

    const shop = db.getShopByHandle('lunayume.studio')!;
    return { clock, db, gateway, alerts, orchestrator, shop };
  }

  it('transitions SCHEDULED -> PRE_WARM (T-60s baseline snapshot) -> ARMED_BURST (T-10s) -> DISARMED without touching baseline posts', async () => {
    const baseMs = Date.parse('2026-12-28T11:57:00.000Z');
    const dropTargetMs = baseMs + 3 * 60_000; // T = 12:00:00Z (180s ahead)
    const { clock, gateway, orchestrator, shop } = setupHarness({
      initialMs: baseMs,
    });

    // Pre-existing baseline posts already on @lunayume.studio profile
    gateway.posts = [
      makePost({
        pk: 'base_1',
        caption: '𝑵𝒐. 1\n𝑷𝒓𝒊𝒄𝒆 : 690.-\nรหัส F 🦋 #.ฟ้า',
        takenAtMs: baseMs - 86_400_000,
      }),
      makePost({
        pk: 'base_2',
        caption: '🐾 รับน้องพิมพ์ (^_^) เมี้ยวเมี้ยว',
        takenAtMs: baseMs - 43_200_000,
      }),
    ];

    const armed = await orchestrator.armDrop({
      shopId: shop.id,
      targetTimeMs: dropTargetMs,
      windowDurationMin: 2,
      dryRun: false,
      maxItemCap: 2,
      unlimitedMode: false,
    });

    expect(armed.state).toBe('SCHEDULED');
    expect(gateway.fetchCalls).toBe(0);

    // Advance 119s -> still SCHEDULED (1s before T-60s)
    await clock.advanceBy(119_000);
    expect(orchestrator.getStatus().state).toBe('SCHEDULED');

    // Cross T-60s (+1s = 120s elapsed) -> enters PRE_WARM and snapshots 2 baseline posts
    await clock.advanceBy(1_000);
    expect(orchestrator.getStatus().state).toBe('PRE_WARM');
    expect(orchestrator.getStatus().baselineCount).toBe(2);
    expect(gateway.fetchCalls).toBe(1);
    expect(gateway.postCommentCalls).toHaveLength(0);

    // Cross T-10s (+50s = 170s elapsed) -> enters ARMED_BURST and starts polling
    await clock.advanceBy(50_000);
    expect(orchestrator.getStatus().state).toBe('ARMED_BURST');
    expect(gateway.postCommentCalls).toHaveLength(0);

    // At T+0s (+10s = 180s elapsed), seller publishes a brand-new Drop Post!
    await clock.advanceBy(9_500);
    gateway.posts.unshift(
      makePost({
        pk: 'new_drop_1',
        caption: '𝑵𝒐. 4\n𝑷𝒓𝒊𝒄𝒆 : 890.-\n(°_°)っ —> เดซี่ซี่ 🌷',
        takenAtMs: clock.now(),
      }),
    );

    await clock.advanceBy(1_500);
    expect(gateway.postCommentCalls).toHaveLength(1);
    expect(gateway.postCommentCalls[0]).toMatchObject({
      postPk: 'new_drop_1',
      code: 'เดซี่ซี่',
    });

    // Advance past 2-minute Drop Window duration -> auto-disarms cleanly
    await clock.advanceBy(2 * 60_000 + 5_000);
    expect(orchestrator.getStatus().state).toBe('DISARMED');
    expect(orchestrator.getStatus().disarmReason).toBe('window_expired');
    expect(clock.pendingTimerCount).toBe(0);
  });

  it('recovers delayed codes via the 15s Caption-Edit Watcher and skips posts still lacking codes after 15s', async () => {
    const { clock, gateway, orchestrator, shop } = setupHarness();

    await orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 3,
      unlimitedMode: false,
    });
    expect(orchestrator.getStatus().state).toBe('ARMED_BURST');

    // Seller uploads 2 new posts without codes initially
    const photoFirstPost = makePost({
      pk: 'watch_recover_1',
      caption: '𝑵𝒐. 1\n𝑷𝒓𝒊𝒄𝒆 : 690.-\nSize : W 12 x H 6 cm',
      takenAtMs: clock.now(),
    });
    const nonDropPhoto = makePost({
      pk: 'watch_expire_2',
      caption: 'Size : W 10 x H 5 cm\nShipping : 50.-',
      takenAtMs: clock.now() + 10,
    });
    gateway.posts = [photoFirstPost, nonDropPhoto];

    // Next poll at +1s puts both posts into watching_caption
    await clock.advanceBy(1_000);
    expect(orchestrator.getStatus().watchingCount).toBe(2);
    expect(gateway.postCommentCalls).toHaveLength(0);

    // At +6s (within 15s window), seller edits photoFirstPost to reveal reservation code!
    await clock.advanceBy(5_000);
    photoFirstPost.caption =
      '𝑵𝒐. 1\n𝑷𝒓𝒊𝒄𝒆 : 690.-\nSize : W 12 x H 6 cm\nรหัส F 🦋 #.ฟ้า';

    await clock.advanceBy(1_000);
    expect(gateway.postCommentCalls).toHaveLength(1);
    expect(gateway.postCommentCalls[0]).toMatchObject({
      postPk: 'watch_recover_1',
      code: 'ฟ้า',
    });
    expect(orchestrator.getStatus().watchingCount).toBe(1);

    // Advance beyond 15s total since nonDropPhoto was first seen -> expires to skipped (not_drop_post)
    await clock.advanceBy(10_000);
    expect(orchestrator.getStatus().watchingCount).toBe(0);
    const records = orchestrator.getActivePosts();
    const expiredRec = records.find((r) => r.postPk === 'watch_expire_2');
    expect(expiredRec?.outcome).toBe('skipped');
    expect(expiredRec?.policy.skipReason).toBe('not_drop_post');
    expect(gateway.postCommentCalls).toHaveLength(1);
  });

  it('staggers simultaneous multi-post bursts by 400-800ms, auto-disarms on Max Item Cap, and cancels remaining queue', async () => {
    // randomSeq [0.25, 0.75] -> stagger gaps 500ms, 700ms (strictly inside 400..800ms)
    const { clock, gateway, orchestrator, shop } = setupHarness({
      randomSeq: [0.25, 0.75, 0.5],
    });

    await orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 2,
      unlimitedMode: false,
    });

    // 4 eligible bowls drop simultaneously!
    const tDrop = clock.now();
    gateway.posts = [
      makePost({
        pk: 'burst_1',
        caption: 'รหัส F 🦋 #.ฟ้า',
        takenAtMs: tDrop + 1,
      }),
      makePost({
        pk: 'burst_2',
        caption: '🐾 รับน้องพิมพ์ (^_^) เมี้ยวเมี้ยว',
        takenAtMs: tDrop + 2,
      }),
      makePost({
        pk: 'burst_3',
        caption: '(°_°)っ —> เดซี่ซี่ 🌷',
        takenAtMs: tDrop + 3,
      }),
      makePost({
        pk: 'burst_4',
        caption: 'คำจอง 🌼 @. "เดซี่ "',
        takenAtMs: tDrop + 4,
      }),
    ];

    // Poll at +1000ms detects all 4; burst_1 fires immediately at +1000ms, burst_2..4 queued!
    await clock.advanceBy(1_000);
    expect(gateway.postCommentCalls).toHaveLength(1);
    expect(gateway.postCommentCalls[0].postPk).toBe('burst_1');
    expect(orchestrator.getStatus().queuedCount).toBe(3);

    // At +300ms after burst_1 (< 400ms minimum stagger), burst_2 must NOT have fired yet
    await clock.advanceBy(300);
    expect(gateway.postCommentCalls).toHaveLength(1);

    // Advance +300ms (total +600ms >= 500ms stagger) -> burst_2 fires, hitting maxItemCap=2!
    await clock.advanceBy(300);
    expect(gateway.postCommentCalls).toHaveLength(2);
    expect(gateway.postCommentCalls[1].postPk).toBe('burst_2');

    const gapMs =
      gateway.postCommentCalls[1].atMs - gateway.postCommentCalls[0].atMs;
    expect(gapMs).toBeGreaterThanOrEqual(400);
    expect(gapMs).toBeLessThanOrEqual(800);

    // Engine immediately auto-disarmed and cancelled burst_3 & burst_4!
    expect(orchestrator.getStatus().state).toBe('DISARMED');
    expect(orchestrator.getStatus().disarmReason).toBe('cap_reached');
    expect(orchestrator.getStatus().queuedCount).toBe(0);

    const byPk = new Map(
      orchestrator.getActivePosts().map((p) => [p.postPk, p]),
    );
    expect(byPk.get('burst_3')?.outcome).toBe('cancelled');
    expect(byPk.get('burst_4')?.outcome).toBe('cancelled');

    // Advancing another 10s triggers zero extra comments
    await clock.advanceBy(10_000);
    expect(gateway.postCommentCalls).toHaveLength(2);
  });

  it('overrides Max Item Cap live when Unlimited Mode is toggled ON so every eligible burst post is commented on', async () => {
    const { clock, gateway, orchestrator, shop } = setupHarness({
      randomSeq: [0.0, 0.5, 1.0], // gaps: 400ms, 600ms, 800ms
    });

    await orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 1,
      unlimitedMode: false,
    });

    // User flips Crimson Unlimited Mode switch ON live while armed!
    const updatedStatus = orchestrator.updatePolicy({ unlimitedMode: true });
    expect(updatedStatus.unlimitedMode).toBe(true);

    const tDrop = clock.now();
    gateway.posts = [
      makePost({ pk: 'u_1', caption: 'รหัส F #.ฟ้า', takenAtMs: tDrop + 1 }),
      makePost({
        pk: 'u_2',
        caption: 'รับน้องพิมพ์ เมี้ยวเมี้ยว',
        takenAtMs: tDrop + 2,
      }),
      makePost({
        pk: 'u_3',
        caption: '(°_°)っ —> เดซี่ซี่ 🌷',
        takenAtMs: tDrop + 3,
      }),
      makePost({
        pk: 'u_4',
        caption: 'คำจอง "เดซี่"',
        takenAtMs: tDrop + 4,
      }),
    ];

    await clock.advanceBy(4_000);
    expect(gateway.postCommentCalls).toHaveLength(4);
    expect(gateway.postCommentCalls.map((c) => c.code)).toEqual([
      'ฟ้า',
      'เมี้ยวเมี้ยว',
      'เดซี่ซี่',
      'เดซี่',
    ]);

    for (let i = 1; i < gateway.postCommentCalls.length; i++) {
      const delta =
        gateway.postCommentCalls[i].atMs - gateway.postCommentCalls[i - 1].atMs;
      expect(delta).toBeGreaterThanOrEqual(400);
      expect(delta).toBeLessThanOrEqual(800);
    }
    expect(orchestrator.getStatus().state).toBe('ARMED_BURST');
  });

  it('enforces strict SQLite (shop_id, post_pk) deduplication across full database & orchestrator restarts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psmile-dedup-'));
    tempDirs.push(dir);
    const dbFile = path.join(dir, 'psmile.db');

    // Session 1: comment on post_dedup_99 and shut down
    const h1 = setupHarness({ dbPath: dbFile });
    await h1.orchestrator.armDrop({
      shopId: h1.shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 3,
      unlimitedMode: false,
    });

    h1.gateway.posts = [
      makePost({
        pk: 'post_dedup_99',
        caption: 'รหัส F 🦋 #.ฟ้า',
        takenAtMs: h1.clock.now(),
      }),
    ];
    await h1.clock.advanceBy(1_000);
    expect(h1.gateway.postCommentCalls).toHaveLength(1);
    h1.orchestrator.shutdown();
    h1.db.close();
    openDbs.pop();

    // Session 2: fresh DB + fresh Orchestrator on same SQLite file, baseline starts empty
    const h2 = setupHarness({ dbPath: dbFile });
    expect(
      h2.db.claimCommentAttempt({
        runId: null,
        shopId: h2.shop.id,
        postPk: 'post_dedup_99',
        shortcode: 'SC_post_dedup_99',
        code: 'ฟ้า',
        nowIso: new Date().toISOString(),
      }),
    ).toBeNull();

    await h2.orchestrator.armDrop({
      shopId: h2.shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 3,
      unlimitedMode: false,
    });

    // Post appears after arming -> must be skipped as already_commented with ZERO gateway writes
    h2.gateway.posts = [
      makePost({
        pk: 'post_dedup_99',
        caption: 'รหัส F 🦋 #.ฟ้า',
        takenAtMs: h2.clock.now(),
      }),
    ];
    await h2.clock.advanceBy(1_000);
    expect(h2.gateway.postCommentCalls).toHaveLength(0);
    const rec = h2.orchestrator
      .getActivePosts()
      .find((p) => p.postPk === 'post_dedup_99');
    expect(rec?.outcome).toBe('skipped');
    expect(rec?.policy.skipReason).toBe('already_commented');
  });

  it('maintains complete Dry-Run Mode parity (stagger queue + run history logging) with ZERO postComment writes', async () => {
    const { clock, db, gateway, orchestrator, shop } = setupHarness({
      randomSeq: [0.5],
    });

    const status = await orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: true,
      maxItemCap: 2,
      unlimitedMode: false,
    });
    const runId = status.runId!;

    gateway.posts = [
      makePost({
        pk: 'dry_1',
        caption: 'รหัส F 🦋 #.ฟ้า',
        takenAtMs: clock.now() + 1,
      }),
      makePost({
        pk: 'dry_2',
        caption: '🐾 รับน้องพิมพ์ (^_^) เมี้ยวเมี้ยว',
        takenAtMs: clock.now() + 2,
      }),
    ];

    await clock.advanceBy(2_500);
    expect(gateway.postCommentCalls).toHaveLength(0);
    expect(orchestrator.getStatus().sentCount).toBe(2);
    expect(orchestrator.getStatus().state).toBe('DISARMED');

    const persistedPosts = db.listDetectedPostsForRun(runId);
    expect(persistedPosts).toHaveLength(2);
    expect(persistedPosts.every((p) => p.commentMethod === 'dry_run')).toBe(
      true,
    );
  });

  it('records DOM fallback method and cancels queued items immediately on Kill-Switch', async () => {
    const { clock, gateway, orchestrator, shop } = setupHarness({
      randomSeq: [0.5], // 600ms stagger
    });

    gateway.onPostComment = async () => ({
      ok: true,
      method: 'dom_fallback',
      latencyMs: 1340,
    });

    await orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 5,
      unlimitedMode: true,
    });

    gateway.posts = [
      makePost({
        pk: 'dom_1',
        caption: 'รหัส F #.ฟ้า',
        takenAtMs: clock.now() + 1,
      }),
      makePost({
        pk: 'dom_2',
        caption: 'คำจอง "เดซี่"',
        takenAtMs: clock.now() + 2,
      }),
    ];

    // At +1000ms dom_1 dispatches via dom_fallback and dom_2 enters 600ms stagger timer
    await clock.advanceBy(1_000);
    expect(gateway.postCommentCalls).toHaveLength(1);
    const firstRec = orchestrator
      .getActivePosts()
      .find((p) => p.postPk === 'dom_1');
    expect(firstRec?.commentMethod).toBe('dom_fallback');
    expect(firstRec?.commentLatencyMs).toBe(1340);

    // At +150ms into stagger delay, user hits global Kill-Switch!
    await clock.advanceBy(150);
    const halted = await orchestrator.killSwitch();
    expect(halted.state).toBe('SAFETY_HALT');
    expect(halted.haltSignal?.reason).toBe('kill_switch');
    expect(clock.pendingTimerCount).toBe(0);

    const secondRec = orchestrator
      .getActivePosts()
      .find((p) => p.postPk === 'dom_2');
    expect(secondRec?.outcome).toBe('cancelled');

    await clock.advanceBy(30_000);
    expect(gateway.postCommentCalls).toHaveLength(1);
  });

  it('triggers immediate Safety Halt, focuses browser window, cancels queue, and fires urgent alert on HTTP 429 or checkpoint', async () => {
    const { clock, gateway, alerts, orchestrator, shop } = setupHarness();

    gateway.onPostComment = async () => ({
      ok: false,
      haltSignal: createSafetyHaltSignal({
        reason: 'rate_limit_429',
        statusCode: 429,
        detectedAt: new Date(clock.now()).toISOString(),
        message: 'HTTP 429 Too Many Requests from Instagram comment endpoint',
      }),
    });

    await orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 5,
      unlimitedMode: true,
    });

    gateway.posts = [
      makePost({
        pk: 'halt_1',
        caption: 'รหัส F #.ฟ้า',
        takenAtMs: clock.now() + 1,
      }),
      makePost({
        pk: 'halt_2',
        caption: 'คำจอง "เดซี่"',
        takenAtMs: clock.now() + 2,
      }),
    ];

    await clock.advanceBy(1_000);

    // ZERO retries on halt_1 and ZERO calls for queued halt_2!
    expect(gateway.postCommentCalls).toHaveLength(1);
    expect(orchestrator.getStatus().state).toBe('SAFETY_HALT');
    expect(orchestrator.getStatus().haltSignal?.reason).toBe('rate_limit_429');
    expect(gateway.focusCalls).toBe(1);
    expect(clock.pendingTimerCount).toBe(0);

    const haltAlerts = alerts.events.filter((e) => e.type === 'safety_halt');
    expect(haltAlerts).toHaveLength(1);
    expect(haltAlerts[0].severity).toBe('critical');

    // Re-arming while in SAFETY_HALT must reject with DropConflictError until clearHalt()
    await expect(
      orchestrator.armDrop({ shopId: shop.id, armNow: true }),
    ).rejects.toBeInstanceOf(DropConflictError);

    // Clearing halt resets to IDLE; verify checkpoint during poll also halts & focuses browser
    orchestrator.clearHalt();
    expect(orchestrator.getStatus().state).toBe('IDLE');

    let pollNum = 0;
    gateway.onFetchPosts = async () => {
      pollNum += 1;
      if (pollNum >= 2) {
        throw new SafetyHaltError(
          createSafetyHaltSignal({
            reason: 'checkpoint_required',
            statusCode: 400,
            detectedAt: new Date(clock.now()).toISOString(),
            message: 'Instagram checkpoint_required during profile burst poll',
          }),
        );
      }
      return [];
    };

    await orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
    });
    expect(orchestrator.getStatus().state).toBe('SAFETY_HALT');
    expect(orchestrator.getStatus().haltSignal?.reason).toBe(
      'checkpoint_required',
    );
    expect(gateway.focusCalls).toBe(2);
  });

  it('resumes burst polling cleanly when disarmed and rearmed while a previous poll fetch is still pending', async () => {
    const { clock, gateway, orchestrator, shop } = setupHarness();

    let resolveStuckPoll: ((posts: PostSnapshot[]) => void) | null = null;
    let fetchCount = 0;

    gateway.onFetchPosts = () => {
      fetchCount += 1;
      // Call 1: Run 1 pre-warm baseline (immediate)
      // Call 2: Run 1 initial burst poll -> hang as deferred Promise!
      if (fetchCount === 2) {
        return new Promise<PostSnapshot[]>((resolve) => {
          resolveStuckPoll = resolve;
        });
      }
      // Call 3: Run 2 pre-warm baseline (empty)
      // Call 4+: Run 2 burst polls (returns gateway.posts)
      return gateway.posts.map((p) => ({ ...p }));
    };

    // Start Run 1 -> Arm Now awaits pre-warm (Call 1) and enters ARMED_BURST, kicking Call 2 (deferred)
    const run1Promise = orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 2,
      unlimitedMode: false,
    });
    await clock.flushMicrotasks();
    expect(fetchCount).toBe(2);
    expect(resolveStuckPoll).not.toBeNull();

    // While Run 1's burst poll (Call 2) is STILL in-flight, user disarms and rearms Run 2!
    orchestrator.disarm('manual_disarm');
    const run2Promise = orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 2,
      unlimitedMode: false,
    });
    await clock.flushMicrotasks();

    const run2Status = orchestrator.getStatus();
    expect(run2Status.state).toBe('ARMED_BURST');

    // Prepare a brand-new drop post for Run 2 and resolve Run 1's stale deferred poll
    gateway.posts = [
      makePost({
        pk: 'rearm_drop_1',
        caption: 'รหัส F 🦋 #.ฟ้า',
        takenAtMs: clock.now(),
      }),
    ];
    resolveStuckPoll!([]);
    await Promise.all([run1Promise, run2Promise]);
    await clock.flushMicrotasks(16);

    // Run 2 immediately resumed polling on settle, detected rearm_drop_1, and commented!
    expect(gateway.postCommentCalls).toHaveLength(1);
    expect(gateway.postCommentCalls[0]).toMatchObject({
      postPk: 'rearm_drop_1',
      code: 'ฟ้า',
    });

    // And Run 2 continues scheduling future periodic burst polls without stalling
    const fetchBeforeAdvance = fetchCount;
    await clock.advanceBy(2_000);
    expect(fetchCount).toBeGreaterThan(fetchBeforeAdvance);
  });

  it('keeps delayed in-flight postComment completions isolated to their original run without contaminating a newly armed run', async () => {
    const { clock, db, gateway, orchestrator, shop } = setupHarness();

    let resolveRun1Comment: ((res: PostCommentResult) => void) | null = null;

    gateway.onPostComment = (post) => {
      if (post.pk === 'run1_slow_post') {
        return new Promise<PostCommentResult>((resolve) => {
          resolveRun1Comment = resolve;
        });
      }
      return { ok: true, method: 'web_api', latencyMs: 140 };
    };

    // Start Run 1 with maxItemCap = 1
    const run1 = await orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 1,
      unlimitedMode: false,
    });
    const run1Id = run1.runId!;

    gateway.posts = [
      makePost({
        pk: 'run1_slow_post',
        caption: 'รหัส F 🦋 #.ฟ้า',
        takenAtMs: clock.now(),
      }),
    ];
    await clock.advanceBy(1_000);
    expect(resolveRun1Comment).not.toBeNull();

    // Disarm Run 1 and immediately start Run 2 (also maxItemCap = 1) with an empty baseline
    gateway.posts = [];
    orchestrator.disarm('manual_disarm');
    const run2 = await orchestrator.armDrop({
      shopId: shop.id,
      armNow: true,
      dryRun: false,
      maxItemCap: 1,
      unlimitedMode: false,
    });
    const run2Id = run2.runId!;
    expect(run2Id).not.toBe(run1Id);

    // Now Run 1's in-flight comment finally resolves!
    resolveRun1Comment!({ ok: true, method: 'web_api', latencyMs: 420 });
    await clock.flushMicrotasks(16);

    // 1. Run 2 MUST NOT be contaminated: sentCount stays 0, feed stays empty, state stays ARMED_BURST (not cap-disarmed!)
    expect(orchestrator.getStatus().runId).toBe(run2Id);
    expect(orchestrator.getStatus().state).toBe('ARMED_BURST');
    expect(orchestrator.getStatus().sentCount).toBe(0);
    expect(orchestrator.getActivePosts()).toHaveLength(0);

    // 2. Run 1's persisted DB record & run summary accurately reflect its completed comment
    const run1Summary = db.getDropRunSummary(run1Id)!;
    expect(run1Summary.sentCount).toBe(1);
    const run1Posts = db.listDetectedPostsForRun(run1Id);
    expect(run1Posts).toHaveLength(1);
    expect(run1Posts[0].outcome).toBe('sent');
    expect(db.hasCommented(shop.id, 'run1_slow_post')).toBe(true);

    // 3. Run 2 can still detect and comment on its own drop post cleanly
    gateway.posts = [
      makePost({
        pk: 'run2_fresh_post',
        caption: 'คำจอง 🌼 @. "เดซี่ "',
        takenAtMs: clock.now(),
      }),
    ];
    await clock.advanceBy(1_000);
    expect(orchestrator.getStatus().sentCount).toBe(1);
    expect(orchestrator.getStatus().state).toBe('DISARMED');
    expect(orchestrator.getStatus().disarmReason).toBe('cap_reached');
    expect(orchestrator.getActivePosts().map((p) => p.postPk)).toEqual([
      'run2_fresh_post',
    ]);
  });
});

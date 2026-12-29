import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BuyerSessionStatus, PostSnapshot } from '@psmile/core';
import {
  buildApp,
  type BuiltServerApp,
  type RateLimitPolicy,
} from '../src/app.js';
import { PsmileDatabase } from '../src/db/database.js';
import { FakeClock } from '../src/drop/clock.js';
import { resolveLoopbackHost } from '../src/index.js';
import type { InstagramGateway, PostCommentResult } from '../src/instagram/gateway.js';

class MockGateway implements InstagramGateway {
  public session: BuyerSessionStatus = {
    state: 'logged_in',
    username: 'thai.buyer',
    browserOpen: true,
    lastCheckedAt: '2026-12-28T11:50:00.000Z',
    message: 'Buyer Session authenticated',
  };
  public posts: PostSnapshot[] = [];
  public fetchError: Error | null = null;
  public launchCalls = 0;
  public focusCalls = 0;
  public postCommentCalls: Array<{ post: PostSnapshot; code: string }> = [];

  public async launchLoginBrowser(): Promise<BuyerSessionStatus> {
    this.launchCalls += 1;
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
    if (this.fetchError) throw this.fetchError;
    return this.posts.map((p) => ({ ...p }));
  }

  public async postComment(
    post: PostSnapshot,
    code: string,
  ): Promise<PostCommentResult> {
    this.postCommentCalls.push({ post, code });
    return { ok: true, method: 'web_api', latencyMs: 185 };
  }

  public async close(): Promise<void> {}
}

describe('Fastify API, Auth/Origin/Rate-Limit Security Gate, SQLite & SSE Stream', () => {
  const activeApps: BuiltServerApp[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (activeApps.length > 0) {
      const built = activeApps.pop()!;
      await built.app.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function createTestServer(opts?: {
    dbPath?: string;
    gateway?: MockGateway;
    clock?: FakeClock;
    cockpitToken?: string;
    rateLimits?: Partial<RateLimitPolicy>;
    execCalls?: Array<{ file: string; args: string[] }>;
    webhookCalls?: Array<{ url: string; body: string }>;
  }) {
    const gateway = opts?.gateway ?? new MockGateway();
    const clock = opts?.clock ?? new FakeClock();
    const execCalls = opts?.execCalls ?? [];
    const webhookCalls = opts?.webhookCalls ?? [];

    const built = await buildApp({
      dbPath: opts?.dbPath ?? ':memory:',
      gateway,
      clock,
      cockpitToken: opts?.cockpitToken,
      rateLimits: opts?.rateLimits,
      heartbeatIntervalMs: 0,
      webDistDir: null,
      alertDispatcherDeps: {
        platform: 'darwin',
        execCommand: async (file, args) => {
          execCalls.push({ file, args });
        },
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          webhookCalls.push({
            url: String(url),
            body: typeof init?.body === 'string' ? init.body : '',
          });
          return new Response(null, { status: 204 });
        }) as typeof fetch,
      },
    });

    activeApps.push(built);
    const authHeaders = { 'x-psmile-token': built.cockpitToken };
    return {
      ...built,
      authHeaders,
      gateway,
      clock,
      execCalls,
      webhookCalls,
    };
  }

  it('enforces strict 127.0.0.1 loopback binding invariant', () => {
    expect(resolveLoopbackHost()).toBe('127.0.0.1');
    expect(resolveLoopbackHost('127.0.0.1')).toBe('127.0.0.1');
    expect(() => resolveLoopbackHost('0.0.0.0')).toThrow(/127\.0\.0\.1/);
    expect(() => resolveLoopbackHost('192.168.1.10')).toThrow(/127\.0\.0\.1/);
  });

  it('enforces 401 token check, 403 same-origin/Sec-Fetch-Site guard, and 429 sliding-window rate limits on mutating /api/* routes', async () => {
    const clock = new FakeClock(Date.parse('2026-12-28T12:00:00.000Z'));
    const { app, cockpitToken, authHeaders } = await createTestServer({
      clock,
      rateLimits: {
        windowMs: 60_000,
        alertsMax: 2,
      },
    });

    // GET /api/health returns 64-hex-char cockpitToken and zero permissive CORS headers
    const healthRes = await app.inject({ method: 'GET', url: '/api/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json().cockpitToken).toBe(cockpitToken);
    expect(cockpitToken).toMatch(/^[a-f0-9]{64}$/);
    expect(healthRes.headers['access-control-allow-origin']).toBeUndefined();

    // 1. Missing X-Psmile-Token -> 401
    const noTokenRes = await app.inject({
      method: 'POST',
      url: '/api/drop/kill-switch',
    });
    expect(noTokenRes.statusCode).toBe(401);

    // Wrong X-Psmile-Token -> 401
    const badTokenRes = await app.inject({
      method: 'POST',
      url: '/api/drop/kill-switch',
      headers: { 'x-psmile-token': 'wrong-token' },
    });
    expect(badTokenRes.statusCode).toBe(401);

    // 2. Foreign Origin on POST /api/drop/kill-switch -> 403 (even with valid token!)
    const foreignOriginRes = await app.inject({
      method: 'POST',
      url: '/api/drop/kill-switch',
      headers: {
        ...authHeaders,
        origin: 'https://evil.example.com',
      },
    });
    expect(foreignOriginRes.statusCode).toBe(403);

    // Null Origin -> 403
    const nullOriginRes = await app.inject({
      method: 'POST',
      url: '/api/drop/kill-switch',
      headers: {
        ...authHeaders,
        origin: 'null',
      },
    });
    expect(nullOriginRes.statusCode).toBe(403);

    // Sec-Fetch-Site: cross-site -> 403
    const crossSiteRes = await app.inject({
      method: 'POST',
      url: '/api/drop/kill-switch',
      headers: {
        ...authHeaders,
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(crossSiteRes.statusCode).toBe(403);

    // Loopback Vite dev Origin + valid token -> 200
    const allowedOriginRes = await app.inject({
      method: 'POST',
      url: '/api/drop/clear-halt',
      headers: {
        ...authHeaders,
        origin: 'http://127.0.0.1:5173',
      },
    });
    expect(allowedOriginRes.statusCode).toBe(200);

    // 3. Sliding-window rate limit (alertsMax: 2/min) -> 3rd call returns 429, then recovers after 60s
    const a1 = await app.inject({
      method: 'POST',
      url: '/api/alerts/test',
      headers: authHeaders,
      payload: { kind: 'test' },
    });
    const a2 = await app.inject({
      method: 'POST',
      url: '/api/alerts/test',
      headers: authHeaders,
      payload: { kind: 'test' },
    });
    const a3 = await app.inject({
      method: 'POST',
      url: '/api/alerts/test',
      headers: authHeaders,
      payload: { kind: 'test' },
    });
    expect(a1.statusCode).toBe(200);
    expect(a2.statusCode).toBe(200);
    expect(a3.statusCode).toBe(429);
    expect(a3.headers['retry-after']).toBeDefined();
    expect(a3.json().code).toBe('RATE_LIMITED');

    await clock.advanceBy(61_000);
    const a4 = await app.inject({
      method: 'POST',
      url: '/api/alerts/test',
      headers: authHeaders,
      payload: { kind: 'test' },
    });
    expect(a4.statusCode).toBe(200);
  });

  it('seeds @lunayume.studio idempotently across SQLite restarts without overwriting user edits', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psmile-seed-'));
    tempDirs.push(dir);
    const dbFile = path.join(dir, 'psmile.db');

    const db1 = new PsmileDatabase(dbFile);
    const shops1 = db1.listShops();
    expect(shops1).toHaveLength(1);
    expect(shops1[0]).toMatchObject({
      handle: 'lunayume.studio',
      displayName: 'Lunayume Studio',
      defaultMaxItemCap: 2,
      commentCountCutoff: 5,
    });

    db1.updateShop(shops1[0].id, { defaultMaxItemCap: 4, maxPriceThb: 1200 });
    db1.close();

    const db2 = new PsmileDatabase(dbFile);
    const shops2 = db2.listShops();
    expect(shops2).toHaveLength(1);
    expect(shops2[0].defaultMaxItemCap).toBe(4);
    expect(shops2[0].maxPriceThb).toBe(1200);
    db2.close();
  });

  it('supports Shop & Custom Rule CRUD while rejecting unsafe/invalid regex patterns', async () => {
    const { app, authHeaders } = await createTestServer();

    const healthRes = await app.inject({ method: 'GET', url: '/api/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json().ok).toBe(true);

    const listRes = await app.inject({ method: 'GET', url: '/api/shops' });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().shops).toHaveLength(1);
    expect(listRes.json().shops[0].handle).toBe('lunayume.studio');

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: authHeaders,
      payload: {
        handle: '@BaanClay.TH',
        displayName: 'Baan Clay Studio',
        defaultMaxItemCap: 1,
        commentCountCutoff: 3,
        maxPriceThb: 950,
        includeKeywords: ['ชาม'],
        excludeKeywords: ['ตำหนิ'],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdShop = createRes.json().shop;
    expect(createdShop.handle).toBe('baanclay.th');
    expect(createdShop.maxPriceThb).toBe(950);

    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: authHeaders,
      payload: { handle: 'baanclay.th', displayName: 'Dup' },
    });
    expect(dupRes.statusCode).toBe(409);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${createdShop.id}`,
      headers: authHeaders,
      payload: { commentCountCutoff: 4, maxPriceThb: 1100 },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().shop.commentCountCutoff).toBe(4);
    expect(patchRes.json().shop.maxPriceThb).toBe(1100);

    const redosRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${createdShop.id}/rules`,
      headers: authHeaders,
      payload: {
        name: 'Unsafe Nested Quantifier',
        kind: 'regex',
        pattern: '(a+)+$',
        priority: 1,
        enabled: true,
      },
    });
    expect(redosRes.statusCode).toBe(400);
    expect(redosRes.json().error).toMatch(/backtracking|quantifier/i);

    const badSyntaxRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${createdShop.id}/rules`,
      headers: authHeaders,
      payload: {
        name: 'Broken Syntax',
        type: 'regex',
        pattern: 'คำจอง ([unclosed',
        priority: 1,
        enabled: true,
      },
    });
    expect(badSyntaxRes.statusCode).toBe(400);

    const validRuleRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${createdShop.id}/rules`,
      headers: authHeaders,
      payload: {
        name: 'BaanClay Secret Tag',
        kind: 'regex',
        pattern: 'โค้ดลับบ้านดิน\\s*:\\s*([^\\n]+)',
        priority: 5,
        enabled: true,
      },
    });
    expect(validRuleRes.statusCode).toBe(201);
    const ruleId = validRuleRes.json().rule.id;

    const testEligible = await app.inject({
      method: 'POST',
      url: '/api/extractor/test',
      headers: authHeaders,
      payload: {
        shopId: createdShop.id,
        commentCount: 1,
        caption: 'ชามเซรามิก\nPrice : 890.-\nโค้ดลับบ้านดิน : มะลิหอม 🌸',
      },
    });
    expect(testEligible.statusCode).toBe(200);
    expect(testEligible.json().extraction).toMatchObject({
      isDropPost: true,
      code: 'มะลิหอม',
      stage: 'custom_rule',
      priceThb: 890,
    });
    expect(testEligible.json().policy.eligible).toBe(true);

    const testOverBudget = await app.inject({
      method: 'POST',
      url: '/api/extractor/test',
      headers: authHeaders,
      payload: {
        shopId: createdShop.id,
        commentCount: 1,
        caption: 'ชามเซรามิก\nPrice : 1,250.-\nโค้ดลับบ้านดิน : มะลิหอม',
      },
    });
    expect(testOverBudget.json().policy).toMatchObject({
      eligible: false,
      skipReason: 'price_above_ceiling',
    });

    const patchRuleRes = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${createdShop.id}/rules/${ruleId}`,
      headers: authHeaders,
      payload: { enabled: false },
    });
    expect(patchRuleRes.statusCode).toBe(200);
    expect(patchRuleRes.json().rule.enabled).toBe(false);

    const delRuleRes = await app.inject({
      method: 'DELETE',
      url: `/api/shops/${createdShop.id}/rules/${ruleId}`,
      headers: authHeaders,
    });
    expect(delRuleRes.statusCode).toBe(200);

    const delShopRes = await app.inject({
      method: 'DELETE',
      url: `/api/shops/${createdShop.id}`,
      headers: authHeaders,
    });
    expect(delShopRes.statusCode).toBe(200);
  });

  it('serves all 5 @lunayume.studio golden fixtures and extracts them accurately via HTTP', async () => {
    const { app, authHeaders } = await createTestServer();

    const fixturesRes = await app.inject({
      method: 'GET',
      url: '/api/extractor/fixtures',
    });
    expect(fixturesRes.statusCode).toBe(200);
    const fixtures = fixturesRes.json().fixtures;
    expect(fixtures).toHaveLength(5);

    for (const fixture of fixtures) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/extractor/test',
        headers: authHeaders,
        payload: {
          caption: fixture.caption,
          commentCount: fixture.commentCount,
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.extraction.isDropPost).toBe(fixture.expectedIsDropPost);
      expect(body.extraction.code).toBe(fixture.expectedCode);
      expect(body.extraction.isSold).toBe(fixture.expectedIsSold);
    }
  });

  it('encrypts webhook URLs and LINE tokens at rest in SQLite and NEVER leaks raw secrets in /api/settings', async () => {
    const rawDiscord =
      'https://discord.com/api/webhooks/123456789012345678/superSecretTokenXYZ9876';
    const rawLineToken = 'LINE_CHANNEL_SECRET_TOKEN_ABCDEF5432';
    const rawLineTarget = 'U0123456789abcdef0123456789abcdef';

    const { app, authHeaders, db, execCalls, webhookCalls } =
      await createTestServer();

    const badWebhook = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: authHeaders,
      payload: { discordWebhookUrl: 'http://127.0.0.1:9999/steal' },
    });
    expect(badWebhook.statusCode).toBe(400);

    const saveRes = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: authHeaders,
      payload: {
        pollIntervalMs: 1000,
        staggerMinMs: 450,
        staggerMaxMs: 750,
        discordWebhookUrl: rawDiscord,
        lineChannelToken: rawLineToken,
        lineTargetId: rawLineTarget,
      },
    });
    expect(saveRes.statusCode).toBe(200);
    const saveText = saveRes.body;

    expect(saveText).not.toContain(rawDiscord);
    expect(saveText).not.toContain('superSecretTokenXYZ');
    expect(saveText).not.toContain(rawLineToken);
    expect(saveText).not.toContain(rawLineTarget);

    const getRes = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.body).not.toContain(rawDiscord);
    expect(getRes.body).not.toContain(rawLineToken);

    const settings = getRes.json().settings;
    expect(settings).toMatchObject({
      pollIntervalMs: 1000,
      staggerMinMs: 450,
      staggerMaxMs: 750,
      discordWebhookConfigured: true,
      discordWebhookMasked: 'https://discord.com/api/webhooks/•••9876',
      lineWebhookConfigured: true,
      lineWebhookMasked: '•••5432',
      lineTargetConfigured: true,
    });

    const rawRows = db.db
      .prepare('SELECT key, value_text FROM app_settings WHERE key LIKE ?')
      .all('secret.%') as Array<{ key: string; value_text: string }>;
    expect(rawRows.length).toBe(3);
    for (const row of rawRows) {
      expect(row.value_text.startsWith('enc:v1:')).toBe(true);
      expect(row.value_text).not.toContain('superSecretTokenXYZ');
      expect(row.value_text).not.toContain(rawLineToken);
    }

    const alertRes = await app.inject({
      method: 'POST',
      url: '/api/alerts/test',
      headers: authHeaders,
      payload: { kind: 'cf_sent' },
    });
    expect(alertRes.statusCode).toBe(200);
    expect(alertRes.json().ok).toBe(true);
    expect(execCalls.length).toBe(1);
    expect(execCalls[0].file).toBe('afplay');
    expect(webhookCalls.map((c) => c.url)).toEqual(
      expect.arrayContaining([
        rawDiscord,
        'https://api.line.me/v2/bot/message/push',
      ]),
    );
  });

  it('handles Buyer Session controls and Dry-Run live Shop Profile Inspector without posting comments', async () => {
    const gateway = new MockGateway();
    gateway.posts = [
      {
        pk: '8001',
        shortcode: 'INSP1',
        caption: '𝑵𝒐. 1\n𝑷𝒓𝒊𝒄𝒆 : 690.-\nรหัส F 🦋 #.ฟ้า',
        thumbnailUrl: null,
        permalink: 'https://www.instagram.com/p/INSP1/',
        takenAt: '2026-12-28T12:00:00.000Z',
        commentCount: 1,
      },
      {
        pk: '8002',
        shortcode: 'INSP2',
        caption: '𝑵𝒐. 5\n𝑷𝒓𝒊𝒄𝒆 : sold.-\nคำจอง 🌼 @. "เดซี่ "',
        thumbnailUrl: null,
        permalink: 'https://www.instagram.com/p/INSP2/',
        takenAt: '2026-12-28T11:55:00.000Z',
        commentCount: 6,
      },
    ];

    const { app, authHeaders, db } = await createTestServer({ gateway });
    const lunayume = db.getShopByHandle('lunayume.studio')!;

    const launchRes = await app.inject({
      method: 'POST',
      url: '/api/session/launch',
      headers: authHeaders,
    });
    expect(launchRes.statusCode).toBe(200);
    expect(gateway.launchCalls).toBe(1);
    expect(launchRes.json().session.state).toBe('logged_in');

    const focusRes = await app.inject({
      method: 'POST',
      url: '/api/session/focus',
      headers: authHeaders,
    });
    expect(focusRes.statusCode).toBe(200);
    expect(gateway.focusCalls).toBe(1);

    const inspectRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${lunayume.id}/inspect`,
      headers: authHeaders,
    });
    expect(inspectRes.statusCode).toBe(200);
    const inspected = inspectRes.json();
    expect(inspected.posts).toHaveLength(2);
    expect(inspected.posts[0].extraction.code).toBe('ฟ้า');
    expect(inspected.posts[0].policy.eligible).toBe(true);
    expect(inspected.posts[1].policy.skipReason).toBe('sold');
    expect(gateway.postCommentCalls).toHaveLength(0);
  });

  it('streams real-time SSE events and keeps cachedSessionSnapshot synchronized for reconnecting SSE clients', async () => {
    const gateway = new MockGateway();
    // Boot initially logged_out!
    gateway.session = {
      state: 'logged_out',
      username: null,
      browserOpen: false,
      lastCheckedAt: '2026-12-28T11:50:00.000Z',
      message: 'Logged out on boot',
    };

    const { app, authHeaders, db } = await createTestServer({ gateway });
    const lunayume = db.getShopByHandle('lunayume.studio')!;

    const address = await app.listen({ host: '127.0.0.1', port: 0 });

    // Buyer logs in via session/launch AFTER server boot
    gateway.session = {
      state: 'logged_in',
      username: 'kiwi.collector',
      browserOpen: true,
      lastCheckedAt: '2026-12-28T11:55:00.000Z',
      message: 'Buyer Session authenticated',
    };
    const launchRes = await app.inject({
      method: 'POST',
      url: '/api/session/launch',
      headers: authHeaders,
    });
    expect(launchRes.statusCode).toBe(200);

    // Connect a fresh SSE client and verify its initial snapshot immediately reflects kiwi.collector (not stale logged_out!)
    const controller = new AbortController();
    const receivedFrames: string[] = [];

    const streamRes = await fetch(`${address}/api/events`, {
      signal: controller.signal,
    });
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');

    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();

    const waitForText = async (expectedSubstring: string) => {
      while (!receivedFrames.join('').includes(expectedSubstring)) {
        const { value, done } = await reader.read();
        if (value) {
          receivedFrames.push(decoder.decode(value));
        }
        if (done) break;
      }
    };

    try {
      await waitForText('event: heartbeat');
      const initialJoined = receivedFrames.join('');
      expect(initialJoined).toContain('event: state');
      expect(initialJoined).toContain('event: session');
      expect(initialJoined).toContain('"username":"kiwi.collector"');
      expect(initialJoined).toContain('"state":"logged_in"');
      expect(initialJoined).toContain('event: heartbeat');

      await app.inject({
        method: 'POST',
        url: '/api/drop/arm',
        headers: authHeaders,
        payload: {
          shopId: lunayume.id,
          armNow: true,
          dryRun: true,
          windowDurationMin: 5,
          maxItemCap: 2,
          unlimitedMode: false,
        },
      });
      await app.inject({
        method: 'POST',
        url: '/api/drop/kill-switch',
        headers: authHeaders,
      });
      await waitForText('event: halt');

      const allFrames = receivedFrames.join('');
      expect(allFrames).toContain('ARMED_BURST');
      expect(allFrames).toContain('event: halt');
      expect(allFrames).toContain('SAFETY_HALT');
    } finally {
      controller.abort();
      await reader.cancel().catch(() => undefined);
    }
  });

  it('exercises full HTTP Drop lifecycle routes (arm, policy, disarm, runs, run detail, kill-switch, clear-halt)', async () => {
    const gateway = new MockGateway();
    const clock = new FakeClock(Date.parse('2026-12-28T12:00:00.000Z'));
    const { app, authHeaders, db } = await createTestServer({ gateway, clock });
    const lunayume = db.getShopByHandle('lunayume.studio')!;

    const armRes = await app.inject({
      method: 'POST',
      url: '/api/drop/arm',
      headers: authHeaders,
      payload: {
        shopId: lunayume.id,
        armNow: true,
        dryRun: true,
        maxItemCap: 2,
        unlimitedMode: false,
        windowDurationMin: 5,
      },
    });
    expect(armRes.statusCode).toBe(200);
    const runId = armRes.json().status.runId;
    expect(runId).toBeTruthy();

    gateway.posts = [
      {
        pk: 'http_run_post_1',
        shortcode: 'HTTPRUN1',
        caption: '𝑵𝒐. 1\n𝑷𝒓𝒊𝒄𝒆 : 690.-\nรหัส F 🦋 #.ฟ้า',
        thumbnailUrl: null,
        permalink: 'https://www.instagram.com/p/HTTPRUN1/',
        takenAt: '2026-12-28T12:00:01.000Z',
        commentCount: 0,
      },
    ];
    await clock.advanceBy(1_500);

    const policyRes = await app.inject({
      method: 'POST',
      url: '/api/drop/policy',
      headers: authHeaders,
      payload: { unlimitedMode: true, maxItemCap: 5 },
    });
    expect(policyRes.statusCode).toBe(200);
    expect(policyRes.json().status.unlimitedMode).toBe(true);
    expect(policyRes.json().status.maxItemCap).toBe(5);

    const statusRes = await app.inject({
      method: 'GET',
      url: '/api/drop/status',
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().status.sentCount).toBe(1);
    expect(statusRes.json().posts).toHaveLength(1);
    expect(statusRes.json().posts[0].outcome).toBe('dry_run_sent');

    const disarmRes = await app.inject({
      method: 'POST',
      url: '/api/drop/disarm',
      headers: authHeaders,
    });
    expect(disarmRes.statusCode).toBe(200);
    expect(disarmRes.json().status.state).toBe('DISARMED');

    const runsRes = await app.inject({ method: 'GET', url: '/api/drop/runs' });
    expect(runsRes.statusCode).toBe(200);
    expect(runsRes.json().runs.length).toBeGreaterThanOrEqual(1);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/drop/runs/${runId}`,
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().run.id).toBe(runId);
    expect(detailRes.json().posts).toHaveLength(1);
    expect(detailRes.json().posts[0].extraction.code).toBe('ฟ้า');

    const killRes = await app.inject({
      method: 'POST',
      url: '/api/drop/kill-switch',
      headers: authHeaders,
    });
    expect(killRes.statusCode).toBe(200);
    expect(killRes.json().status.state).toBe('SAFETY_HALT');

    const clearRes = await app.inject({
      method: 'POST',
      url: '/api/drop/clear-halt',
      headers: authHeaders,
    });
    expect(clearRes.statusCode).toBe(200);
    expect(clearRes.json().status.state).toBe('IDLE');
  });
});

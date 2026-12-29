import type { FastifyInstance } from 'fastify';
import {
  LUNAYUME_GOLDEN_FIXTURES,
  evaluateCfPolicy,
  extractReservationCodeWithFallback,
  isValidDiscordWebhookUrl,
  isValidHttpsWebhookUrl,
  validateRegexRule,
  type AlertPayload,
  type ShopRuleType,
} from '@psmile/core';
import type { AlertService } from '../alerts/service.js';
import type {
  CreateShopInput,
  CreateShopRuleInput,
  PsmileDatabase,
  UpdateSettingsInput,
  UpdateShopInput,
  UpdateShopRuleInput,
} from '../db/database.js';
import {
  DropConflictError,
  DropValidationError,
  type ArmDropInput,
  type DropOrchestrator,
  type UpdateLivePolicyInput,
} from '../drop/orchestrator.js';
import {
  extractSafetyHaltFromUnknown,
  type InstagramGateway,
} from '../instagram/gateway.js';
import {
  serializeDetectedPost,
  serializeDropRunSummary,
  serializeDropStatus,
  serializeExtraction,
  serializeFixture,
  serializePolicy,
  serializeSafetyHalt,
  serializeSession,
  serializeSettings,
  serializeShop,
  serializeShopRule,
} from '../serializers.js';
import type { SseHub } from '../sse/hub.js';

export interface ApiRouteContext {
  db: PsmileDatabase;
  gateway: InstagramGateway;
  orchestrator: DropOrchestrator;
  alerts: AlertService;
  sseHub: SseHub;
  cockpitToken: string;
  ollamaFetchImpl?: typeof fetch;
}

function validateRuleInput(
  type: ShopRuleType,
  pattern: string,
  endDelimiter?: string | null,
  flags?: string | null,
): { valid: boolean; error?: string } {
  if (type !== 'regex' && type !== 'delimiter') {
    return { valid: false, error: 'Rule type must be "regex" or "delimiter"' };
  }

  if (type === 'delimiter') {
    const raw = (pattern ?? '').trim();
    const startPart = raw.includes('|||') ? raw.split('|||', 2)[0].trim() : raw;
    if (!startPart) {
      return { valid: false, error: 'Delimiter start pattern cannot be empty' };
    }
    if (startPart.length > 120) {
      return {
        valid: false,
        error: 'Delimiter pattern exceeds maximum length (120 characters)',
      };
    }
    if (endDelimiter && endDelimiter.length > 120) {
      return {
        valid: false,
        error: 'End delimiter exceeds maximum length (120 characters)',
      };
    }
    return { valid: true };
  }

  return validateRegexRule(pattern ?? '', flags);
}

export async function registerApiRoutes(
  app: FastifyInstance,
  ctx: ApiRouteContext,
): Promise<void> {
  const { db, gateway, orchestrator, alerts, sseHub } = ctx;

  // -------------------------------------------------------------------------
  // Health & SSE Realtime Stream
  // -------------------------------------------------------------------------

  app.get('/api/health', async () => {
    return {
      ok: true,
      service: 'psmile-igbot-server',
      version: '0.1.0',
      timestamp: new Date(orchestrator.getNowMs()).toISOString(),
      cockpitToken: ctx.cockpitToken,
    };
  });

  app.get('/api/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    const detach = sseHub.addClient(res);
    req.raw.on('close', detach);
  });

  // -------------------------------------------------------------------------
  // Extractor Playground & Golden Fixtures
  // -------------------------------------------------------------------------

  app.get('/api/extractor/fixtures', async () => {
    return {
      fixtures: LUNAYUME_GOLDEN_FIXTURES.map(serializeFixture),
    };
  });

  app.post<{
    Body: {
      caption?: string;
      shopId?: string | null;
      commentCount?: number;
    };
  }>('/api/extractor/test', async (req, reply) => {
    const body = req.body ?? {};
    if (typeof body.caption !== 'string') {
      return reply.code(400).send({
        error: 'Field "caption" (string) is required',
        code: 'INVALID_CAPTION',
      });
    }

    const shop = body.shopId ? db.getShopById(body.shopId, true) : null;
    if (body.shopId && !shop) {
      return reply.code(404).send({
        error: `Shop "${body.shopId}" not found`,
        code: 'SHOP_NOT_FOUND',
      });
    }

    const settings = db.getPublicSettings();
    const extraction = await extractReservationCodeWithFallback(body.caption, {
      shopRules: shop?.rules ?? [],
      ollama: {
        enabled: settings.ollamaEnabled,
        endpoint: settings.ollamaEndpoint,
        model: settings.ollamaModel,
        confidenceThreshold: settings.ollamaConfidenceThreshold,
        timeoutMs: settings.ollamaTimeoutMs,
        fetchImpl: ctx.ollamaFetchImpl,
      },
    });

    const commentCount =
      typeof body.commentCount === 'number' && Number.isFinite(body.commentCount)
        ? Math.max(0, Math.round(body.commentCount))
        : 0;

    const effectiveGuards = shop ?? {
      commentCountCutoff: 0,
      maxPriceThb: null,
      includeKeywords: [],
      excludeKeywords: [],
      defaultMaxItemCap: 2,
    };

    const policy = evaluateCfPolicy({
      extraction,
      shop: effectiveGuards,
      caption: body.caption,
      commentCount,
      alreadyCommented: false,
      sentCount: 0,
      maxItemCap: effectiveGuards.defaultMaxItemCap,
      unlimitedMode: false,
    });

    const serializedExtraction = serializeExtraction(extraction);
    return {
      extraction: serializedExtraction,
      policy: serializePolicy(policy),
      normalizedCaption: extraction.normalizedText,
      normalizedText: extraction.normalizedText,
    };
  });

  // -------------------------------------------------------------------------
  // Shops & Custom Rules CRUD
  // -------------------------------------------------------------------------

  app.get('/api/shops', async () => {
    return {
      shops: db.listShops(true).map(serializeShop),
    };
  });

  app.post<{ Body: CreateShopInput }>('/api/shops', async (req, reply) => {
    const body = req.body ?? ({} as CreateShopInput);
    if (!body.handle || typeof body.handle !== 'string') {
      return reply.code(400).send({
        error: 'Shop Instagram handle is required',
        code: 'INVALID_HANDLE',
      });
    }

    try {
      const created = db.createShop(body);
      const serialized = serializeShop(created);
      return reply.code(201).send({ ...serialized, shop: serialized });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create shop';
      if (/UNIQUE constraint failed/i.test(msg)) {
        return reply.code(409).send({
          error: 'A Shop with this Instagram handle already exists',
          code: 'DUPLICATE_HANDLE',
        });
      }
      return reply.code(400).send({ error: msg, code: 'INVALID_SHOP' });
    }
  });

  app.patch<{ Params: { id: string }; Body: UpdateShopInput }>(
    '/api/shops/:id',
    async (req, reply) => {
      try {
        const updated = db.updateShop(req.params.id, req.body ?? {});
        if (!updated) {
          return reply.code(404).send({
            error: 'Shop not found',
            code: 'SHOP_NOT_FOUND',
          });
        }
        const serialized = serializeShop(updated);
        return { ...serialized, shop: serialized };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update shop';
        if (/UNIQUE constraint failed/i.test(msg)) {
          return reply.code(409).send({
            error: 'Another Shop already uses this Instagram handle',
            code: 'DUPLICATE_HANDLE',
          });
        }
        return reply.code(400).send({ error: msg, code: 'INVALID_SHOP' });
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/shops/:id',
    async (req, reply) => {
      const status = orchestrator.getStatus();
      if (
        status.shopId === req.params.id &&
        (status.state === 'SCHEDULED' ||
          status.state === 'PRE_WARM' ||
          status.state === 'ARMED_BURST')
      ) {
        return reply.code(409).send({
          error: 'Disarm the active Drop Window before deleting this Shop',
          code: 'SHOP_ARMED',
        });
      }

      const deleted = db.deleteShop(req.params.id);
      if (!deleted) {
        return reply.code(404).send({
          error: 'Shop not found',
          code: 'SHOP_NOT_FOUND',
        });
      }
      return { ok: true };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/shops/:id/rules',
    async (req, reply) => {
      const shop = db.getShopById(req.params.id, false);
      if (!shop) {
        return reply.code(404).send({
          error: 'Shop not found',
          code: 'SHOP_NOT_FOUND',
        });
      }
      return {
        rules: db.listShopRules(req.params.id).map(serializeShopRule),
      };
    },
  );

  app.post<{ Params: { id: string }; Body: CreateShopRuleInput }>(
    '/api/shops/:id/rules',
    async (req, reply) => {
      const shop = db.getShopById(req.params.id, false);
      if (!shop) {
        return reply.code(404).send({
          error: 'Shop not found',
          code: 'SHOP_NOT_FOUND',
        });
      }

      const body = req.body ?? ({} as CreateShopRuleInput);
      const ruleType: ShopRuleType = body.type ?? body.kind ?? 'regex';
      const check = validateRuleInput(
        ruleType,
        body.pattern,
        body.endDelimiter,
        body.flags,
      );
      if (!check.valid) {
        return reply.code(400).send({
          error: check.error ?? 'Invalid extraction rule pattern',
          code: 'INVALID_RULE_PATTERN',
        });
      }

      const created = db.createShopRule(req.params.id, {
        ...body,
        type: ruleType,
      });
      const serialized = serializeShopRule(created);
      return reply.code(201).send({ ...serialized, rule: serialized });
    },
  );

  app.patch<{
    Params: { id: string; ruleId: string };
    Body: UpdateShopRuleInput;
  }>('/api/shops/:id/rules/:ruleId', async (req, reply) => {
    const existing = db.getShopRule(req.params.id, req.params.ruleId);
    if (!existing) {
      return reply.code(404).send({
        error: 'Rule not found',
        code: 'RULE_NOT_FOUND',
      });
    }

    const body = req.body ?? {};
    const nextType: ShopRuleType = body.type ?? body.kind ?? existing.type;
    const nextPattern =
      body.pattern !== undefined ? body.pattern : existing.pattern;
    const nextEndDelim =
      body.endDelimiter !== undefined
        ? body.endDelimiter
        : existing.endDelimiter;
    const nextFlags =
      body.flags !== undefined ? body.flags : existing.flags;

    const check = validateRuleInput(
      nextType,
      nextPattern,
      nextEndDelim,
      nextFlags,
    );
    if (!check.valid) {
      return reply.code(400).send({
        error: check.error ?? 'Invalid extraction rule pattern',
        code: 'INVALID_RULE_PATTERN',
      });
    }

    const updated = db.updateShopRule(req.params.id, req.params.ruleId, {
      ...body,
      type: nextType,
    });
    if (!updated) {
      return reply.code(404).send({
        error: 'Rule not found',
        code: 'RULE_NOT_FOUND',
      });
    }

    const serialized = serializeShopRule(updated);
    return { ...serialized, rule: serialized };
  });

  app.delete<{ Params: { id: string; ruleId: string } }>(
    '/api/shops/:id/rules/:ruleId',
    async (req, reply) => {
      const deleted = db.deleteShopRule(req.params.id, req.params.ruleId);
      if (!deleted) {
        return reply.code(404).send({
          error: 'Rule not found',
          code: 'RULE_NOT_FOUND',
        });
      }
      return { ok: true };
    },
  );

  // -------------------------------------------------------------------------
  // Dry-Run Live Profile Inspector
  // -------------------------------------------------------------------------

  app.post<{ Params: { id: string } }>(
    '/api/shops/:id/inspect',
    async (req, reply) => {
      const shop = db.getShopById(req.params.id, true);
      if (!shop) {
        return reply.code(404).send({
          error: 'Shop not found',
          code: 'SHOP_NOT_FOUND',
        });
      }

      try {
        const posts = await gateway.fetchProfilePosts(shop.handle);
        const settings = db.getPublicSettings();
        const previews = [];

        for (const post of posts) {
          const extraction = await extractReservationCodeWithFallback(
            post.caption,
            {
              shopRules: shop.rules ?? [],
              ollama: {
                enabled: settings.ollamaEnabled,
                endpoint: settings.ollamaEndpoint,
                model: settings.ollamaModel,
                confidenceThreshold: settings.ollamaConfidenceThreshold,
                timeoutMs: settings.ollamaTimeoutMs,
                fetchImpl: ctx.ollamaFetchImpl,
              },
            },
          );

          const policy = evaluateCfPolicy({
            extraction,
            shop,
            caption: post.caption,
            commentCount: post.commentCount,
            alreadyCommented: db.hasCommented(shop.id, post.pk),
            sentCount: 0,
            maxItemCap: shop.defaultMaxItemCap,
            unlimitedMode: false,
          });

          previews.push({
            pk: post.pk,
            shortcode: post.shortcode,
            permalink: post.permalink,
            caption: post.caption,
            thumbnailUrl: post.thumbnailUrl,
            takenAt: post.takenAt,
            commentCount: post.commentCount,
            extraction: serializeExtraction(extraction),
            policy: serializePolicy(policy),
          });
        }

        return {
          shopId: shop.id,
          shopHandle: shop.handle,
          fetchedAt: new Date(orchestrator.getNowMs()).toISOString(),
          posts: previews,
        };
      } catch (err) {
        const halt = extractSafetyHaltFromUnknown(err);
        if (halt) {
          await orchestrator.triggerSafetyHalt(halt);
          const statusCode =
            halt.reason === 'rate_limit_429'
              ? 429
              : halt.reason === 'auth_lost' || halt.reason === 'login_redirect'
                ? 401
                : 503;
          return reply.code(statusCode).send({
            error: halt.message,
            code: halt.reason,
            haltSignal: serializeSafetyHalt(halt),
          });
        }

        return reply.code(502).send({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to inspect Shop profile posts',
          code: 'INSPECT_FAILED',
        });
      }
    },
  );

  // -------------------------------------------------------------------------
  // Settings & Alerts
  // -------------------------------------------------------------------------

  app.get('/api/settings', async () => {
    const serialized = serializeSettings(db.getPublicSettings());
    return { ...serialized, settings: serialized };
  });

  app.patch<{ Body: UpdateSettingsInput }>(
    '/api/settings',
    async (req, reply) => {
      const body = req.body ?? {};

      if (
        typeof body.discordWebhookUrl === 'string' &&
        body.discordWebhookUrl.trim().length > 0 &&
        !body.discordWebhookUrl.includes('•••')
      ) {
        if (!isValidDiscordWebhookUrl(body.discordWebhookUrl)) {
          return reply.code(400).send({
            error:
              'Invalid Discord webhook URL (must be https://discord.com/api/webhooks/<id>/<token>)',
            code: 'INVALID_DISCORD_WEBHOOK',
          });
        }
      }

      if (
        typeof body.lineWebhookUrl === 'string' &&
        body.lineWebhookUrl.trim().length > 0 &&
        !body.lineWebhookUrl.includes('•••')
      ) {
        if (!isValidHttpsWebhookUrl(body.lineWebhookUrl)) {
          return reply.code(400).send({
            error:
              'Invalid LINE webhook URL (must be a public HTTPS webhook endpoint)',
            code: 'INVALID_LINE_WEBHOOK',
          });
        }
      }

      const updated = db.updateSettings(body);
      const serialized = serializeSettings(updated);
      return { ...serialized, settings: serialized };
    },
  );

  app.post<{
    Body?: { kind?: 'cf_sent' | 'safety_halt' | 'test' };
  }>('/api/alerts/test', async (req) => {
    const kind = req.body?.kind ?? 'test';
    const nowIso = new Date(orchestrator.getNowMs()).toISOString();

    const payload: AlertPayload =
      kind === 'safety_halt'
        ? {
            type: 'safety_halt',
            title: 'Test Safety Halt Alert',
            message:
              'Test urgent Safety Halt chime and webhook notification from Psmile IG CF Drop Bot',
            severity: 'critical',
            timestamp: nowIso,
            haltReason: 'checkpoint_required',
          }
        : kind === 'cf_sent'
          ? {
              type: 'comment_sent',
              title: 'Test Reservation Comment Alert',
              message:
                'Test CF Sent notification ("ฟ้า" on @lunayume.studio, 182ms)',
              severity: 'success',
              timestamp: nowIso,
              shopHandle: 'lunayume.studio',
              code: 'ฟ้า',
              latencyMs: 182,
            }
          : {
              type: 'test_alert',
              title: 'Psmile IG CF Drop Bot — Test Alert',
              message:
                'Alert channels verified successfully (OS chime + configured webhooks)',
              severity: 'info',
              timestamp: nowIso,
            };

    const result = await alerts.notify(payload);
    const channels: Record<string, { ok: boolean; detail?: string }> = {
      chime: {
        ok: result.chimeOk,
        detail: result.chimeSkipped ? 'skipped' : result.chimeOk ? 'ok' : 'failed',
      },
    };
    if (result.discordOk !== undefined) {
      channels.discord = { ok: result.discordOk };
    }
    if (result.lineOk !== undefined) {
      channels.line = { ok: result.lineOk };
    }

    return {
      ok: result.errors.length === 0,
      channels,
      errors: result.errors,
      message:
        result.errors.length === 0
          ? 'Test alert dispatched successfully'
          : result.errors.join('; '),
    };
  });

  // -------------------------------------------------------------------------
  // Persistent Playwright Buyer Session
  // -------------------------------------------------------------------------

  app.get('/api/session', async () => {
    const session = await gateway.checkSession();
    const serialized = serializeSession(session);
    sseHub.updateCachedSession(serialized);
    return { ...serialized, session: serialized };
  });

  app.post('/api/session/launch', async (_req, reply) => {
    try {
      const session = await gateway.launchLoginBrowser();
      const serialized = serializeSession(session);
      sseHub.broadcastSession(serialized);
      return { ...serialized, session: serialized };
    } catch (err) {
      return reply.code(500).send({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to launch Playwright Chromium browser',
        code: 'BROWSER_LAUNCH_FAILED',
      });
    }
  });

  app.post('/api/session/focus', async (_req, reply) => {
    try {
      await gateway.focusBrowser();
      const session = await gateway.checkSession().catch(() => null);
      if (session) {
        sseHub.broadcastSession(serializeSession(session));
      }
      return { ok: true };
    } catch (err) {
      return reply.code(500).send({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to focus Playwright browser window',
        code: 'BROWSER_FOCUS_FAILED',
      });
    }
  });

  app.post('/api/session/check', async (_req, reply) => {
    try {
      const session = await gateway.checkSession();
      const serialized = serializeSession(session);
      sseHub.broadcastSession(serialized);
      return { ...serialized, session: serialized };
    } catch (err) {
      return reply.code(500).send({
        error:
          err instanceof Error ? err.message : 'Failed to check Buyer Session',
        code: 'SESSION_CHECK_FAILED',
      });
    }
  });

  // -------------------------------------------------------------------------
  // Drop Window Orchestrator & Run History
  // -------------------------------------------------------------------------

  app.get('/api/drop/status', async () => {
    const settings = db.getPublicSettings();
    const status = serializeDropStatus(
      orchestrator.getStatus(),
      settings.pollIntervalMs,
    );
    const posts = orchestrator.getActivePosts().map(serializeDetectedPost);
    return {
      ...status,
      status,
      posts,
    };
  });

  app.post<{ Body: ArmDropInput }>('/api/drop/arm', async (req, reply) => {
    try {
      const next = await orchestrator.armDrop(req.body ?? ({} as ArmDropInput));
      const settings = db.getPublicSettings();
      const serialized = serializeDropStatus(next, settings.pollIntervalMs);
      return { ...serialized, status: serialized };
    } catch (err) {
      if (err instanceof DropConflictError) {
        return reply.code(409).send({
          error: err.message,
          code: 'DROP_CONFLICT',
        });
      }
      if (err instanceof DropValidationError) {
        return reply.code(400).send({
          error: err.message,
          code: 'INVALID_ARM_REQUEST',
        });
      }
      return reply.code(500).send({
        error: err instanceof Error ? err.message : 'Failed to arm Drop Window',
        code: 'ARM_FAILED',
      });
    }
  });

  app.post<{ Body: UpdateLivePolicyInput }>(
    '/api/drop/policy',
    async (req) => {
      const next = orchestrator.updatePolicy(req.body ?? {});
      const settings = db.getPublicSettings();
      const serialized = serializeDropStatus(next, settings.pollIntervalMs);
      return { ...serialized, status: serialized };
    },
  );

  app.post('/api/drop/disarm', async () => {
    const next = orchestrator.disarm('manual_disarm');
    const settings = db.getPublicSettings();
    const serialized = serializeDropStatus(next, settings.pollIntervalMs);
    return { ...serialized, status: serialized };
  });

  app.post('/api/drop/kill-switch', async () => {
    const next = await orchestrator.killSwitch();
    const settings = db.getPublicSettings();
    const serialized = serializeDropStatus(next, settings.pollIntervalMs);
    return { ...serialized, status: serialized };
  });

  app.post('/api/drop/clear-halt', async () => {
    const next = orchestrator.clearHalt();
    const settings = db.getPublicSettings();
    const serialized = serializeDropStatus(next, settings.pollIntervalMs);
    return { ...serialized, status: serialized };
  });

  app.get('/api/drop/runs', async () => {
    return {
      runs: db.listDropRuns(50).map(serializeDropRunSummary),
    };
  });

  app.get<{ Params: { runId: string } }>(
    '/api/drop/runs/:runId',
    async (req, reply) => {
      const run = db.getDropRunSummary(req.params.runId);
      if (!run) {
        return reply.code(404).send({
          error: 'Drop run not found',
          code: 'RUN_NOT_FOUND',
        });
      }

      const posts = db
        .listDetectedPostsForRun(req.params.runId)
        .map(serializeDetectedPost);

      return {
        run: serializeDropRunSummary(run),
        posts,
      };
    },
  );
}

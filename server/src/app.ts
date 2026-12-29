import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AlertDispatcherDeps } from '@psmile/core';
import { ServerAlertService, type AlertService } from './alerts/service.js';
import { DEFAULT_DB_PATH, PsmileDatabase } from './db/database.js';
import type { Clock } from './drop/clock.js';
import { DropOrchestrator } from './drop/orchestrator.js';
import {
  PlaywrightInstagramGateway,
  type InstagramGateway,
} from './instagram/gateway.js';
import { registerApiRoutes } from './routes/api.js';
import { serializeDropStatus, serializeSession } from './serializers.js';
import { SseHub } from './sse/hub.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_WEB_DIST_DIR = path.resolve(MODULE_DIR, '../../web/dist');

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export interface RateLimitPolicy {
  windowMs: number;
  alertsMax: number;
  extractorMax: number;
  dropMax: number;
  defaultMutatingMax: number;
}

export const DEFAULT_RATE_LIMIT_POLICY: RateLimitPolicy = {
  windowMs: 60_000,
  alertsMax: 10,
  extractorMax: 120,
  dropMax: 60,
  defaultMutatingMax: 120,
};

export interface BuildAppOptions {
  dbPath?: string;
  db?: PsmileDatabase;
  gateway?: InstagramGateway;
  alerts?: AlertService;
  alertDispatcherDeps?: AlertDispatcherDeps;
  clock?: Clock;
  random?: () => number;
  ollamaFetchImpl?: typeof fetch;
  webDistDir?: string | null;
  heartbeatIntervalMs?: number;
  cockpitToken?: string;
  rateLimits?: Partial<RateLimitPolicy>;
  logger?: boolean;
}

export interface BuiltServerApp {
  app: FastifyInstance;
  db: PsmileDatabase;
  gateway: InstagramGateway;
  orchestrator: DropOrchestrator;
  alerts: AlertService;
  sseHub: SseHub;
  cockpitToken: string;
}

export function isAllowedLoopbackOrigin(rawOrigin: string): boolean {
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed === 'null') return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

function tokensMatchConstantTime(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) {
    return false;
  }
  return timingSafeEqual(a, b);
}

class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly policy: RateLimitPolicy,
    private readonly nowFn: () => number,
  ) {}

  private resolveBucket(pathname: string): { key: string; max: number } {
    if (pathname.startsWith('/api/alerts/')) {
      return { key: 'alerts', max: this.policy.alertsMax };
    }
    if (pathname.startsWith('/api/extractor/')) {
      return { key: 'extractor', max: this.policy.extractorMax };
    }
    if (pathname.startsWith('/api/drop/')) {
      return { key: 'drop', max: this.policy.dropMax };
    }
    return { key: 'mutating', max: this.policy.defaultMutatingMax };
  }

  public check(pathname: string): { allowed: true } | { allowed: false; retryAfterMs: number } {
    const { key, max } = this.resolveBucket(pathname);
    const now = this.nowFn();
    const cutoff = now - this.policy.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= max) {
      this.buckets.set(key, active);
      const oldest = active[0] ?? now;
      const retryAfterMs = Math.max(100, oldest + this.policy.windowMs - now);
      return { allowed: false, retryAfterMs };
    }

    active.push(now);
    this.buckets.set(key, active);
    return { allowed: true };
  }
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<BuiltServerApp> {
  const ownsDb = !options.db;
  const db = options.db ?? new PsmileDatabase(options.dbPath ?? DEFAULT_DB_PATH);

  const ownsGateway = !options.gateway;
  const gateway = options.gateway ?? new PlaywrightInstagramGateway();

  const cockpitToken =
    options.cockpitToken && options.cockpitToken.trim().length > 0
      ? options.cockpitToken.trim()
      : randomBytes(32).toString('hex');

  let orchestratorRef: DropOrchestrator | null = null;
  let cachedSessionSnapshot: Record<string, unknown> = serializeSession({
    state: 'logged_out',
    username: null,
    browserOpen: false,
    lastCheckedAt: null,
    message: null,
  });

  const sseHub = new SseHub(
    () => {
      const settings = db.getPublicSettings();
      const status = orchestratorRef
        ? serializeDropStatus(
            orchestratorRef.getStatus(),
            settings.pollIntervalMs,
          )
        : serializeDropStatus(
            {
              state: 'IDLE',
              runId: null,
              shopId: null,
              shopHandle: null,
              scheduledStartAt: null,
              windowDurationMs: settings.defaultDropWindowMinutes * 60_000,
              windowEndsAt: null,
              dryRunMode: true,
              unlimitedMode: false,
              maxItemCap: 2,
              baselineCount: 0,
              detectedCount: 0,
              queuedCount: 0,
              watchingCount: 0,
              sentCount: 0,
              skippedCount: 0,
              failedCount: 0,
              lastPollAt: null,
              nextPollAt: null,
              haltSignal: null,
              disarmReason: null,
            },
            settings.pollIntervalMs,
          );

      return {
        status,
        session: cachedSessionSnapshot,
        nowMs: orchestratorRef ? orchestratorRef.getNowMs() : Date.now(),
      };
    },
    options.heartbeatIntervalMs ?? 2000,
    (latestSession) => {
      cachedSessionSnapshot = latestSession as Record<string, unknown>;
    },
  );

  const alerts =
    options.alerts ??
    new ServerAlertService(db, sseHub, options.alertDispatcherDeps);

  const orchestrator = new DropOrchestrator({
    db,
    gateway,
    alerts,
    sseHub,
    clock: options.clock,
    random: options.random,
    ollamaFetchImpl: options.ollamaFetchImpl,
  });
  orchestratorRef = orchestrator;

  // Prime initial session snapshot passively without blocking or popping Chromium
  await gateway
    .checkSession()
    .then((s) => {
      cachedSessionSnapshot = serializeSession(s);
    })
    .catch(() => undefined);

  const rateLimiter = new SlidingWindowRateLimiter(
    {
      ...DEFAULT_RATE_LIMIT_POLICY,
      ...(options.rateLimits ?? {}),
    },
    () => (options.clock ? options.clock.now() : Date.now()),
  );

  const app = Fastify({
    logger: options.logger ?? false,
  });

  // Security & Rate-Limiting Gate on all mutating /api/* routes (403 Origin/Fetch-Site, 401 Token, 429 Rate Limit)
  app.addHook('onRequest', async (req, reply) => {
    const method = req.method.toUpperCase();
    const pathname = req.url.split('?')[0];

    if (!MUTATING_METHODS.has(method)) {
      return;
    }
    if (!pathname.startsWith('/api/') && pathname !== '/api') {
      return;
    }

    // 1. Cross-site Fetch Metadata guard (403)
    const rawFetchSite = req.headers['sec-fetch-site'];
    const secFetchSite = Array.isArray(rawFetchSite)
      ? rawFetchSite[0]
      : rawFetchSite;
    if (secFetchSite && secFetchSite.trim().toLowerCase() === 'cross-site') {
      return reply.code(403).send({
        error: 'Cross-site requests to local cockpit API are forbidden',
        code: 'FORBIDDEN_CROSS_SITE',
      });
    }

    // 2. Strict Same-Origin / Loopback Origin guard (403)
    const rawOrigin = req.headers.origin;
    const originHeader = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
    if (originHeader !== undefined && !isAllowedLoopbackOrigin(originHeader)) {
      return reply.code(403).send({
        error: 'Forbidden non-loopback Origin header',
        code: 'FORBIDDEN_ORIGIN',
      });
    }

    // 3. Per-boot X-Psmile-Token check (401)
    const rawToken = req.headers['x-psmile-token'];
    const providedToken = Array.isArray(rawToken) ? rawToken[0] : rawToken;
    if (
      typeof providedToken !== 'string' ||
      !tokensMatchConstantTime(providedToken.trim(), cockpitToken)
    ) {
      return reply.code(401).send({
        error: 'Missing or invalid X-Psmile-Token header',
        code: 'UNAUTHORIZED',
      });
    }

    // 4. Sliding-window rate limit check (429)
    const limitResult = rateLimiter.check(pathname);
    if (!limitResult.allowed) {
      const retrySec = Math.max(1, Math.ceil(limitResult.retryAfterMs / 1000));
      reply.header('Retry-After', String(retrySec));
      return reply.code(429).send({
        error: `Rate limit exceeded for ${pathname} — retry in ${retrySec}s`,
        code: 'RATE_LIMITED',
        retryAfterMs: limitResult.retryAfterMs,
      });
    }
  });

  await registerApiRoutes(app, {
    db,
    gateway,
    orchestrator,
    alerts,
    sseHub,
    cockpitToken,
    ollamaFetchImpl: options.ollamaFetchImpl,
  });

  // Serve built React cockpit from ../web/dist when present
  const webDistDir =
    options.webDistDir === undefined ? DEFAULT_WEB_DIST_DIR : options.webDistDir;
  if (webDistDir && fs.existsSync(path.join(webDistDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: false,
    });

    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url === '/api') {
        return reply.code(404).send({
          error: `API route not found: ${req.method} ${req.url}`,
          code: 'NOT_FOUND',
        });
      }
      return reply.sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((req, reply) => {
      return reply.code(404).send({
        error: `Route not found: ${req.method} ${req.url}`,
        code: 'NOT_FOUND',
      });
    });
  }

  app.addHook('onClose', async () => {
    orchestrator.shutdown();
    sseHub.close();
    if (ownsGateway) {
      await gateway.close().catch(() => undefined);
    }
    if (ownsDb) {
      db.close();
    }
  });

  return {
    app,
    db,
    gateway,
    orchestrator,
    alerts,
    sseHub,
    cockpitToken,
  };
}

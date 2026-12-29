import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page, type Response as PwResponse } from 'playwright';
import type {
  BuyerSessionStatus,
  PostSnapshot,
  SafetyHaltReason,
  SafetyHaltSignal,
} from '@psmile/core';
import { normalizeHandle } from '../db/database.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_IG_PROFILE_DIR = path.resolve(
  MODULE_DIR,
  '../../../data/ig-profile',
);

const IG_ORIGIN = 'https://www.instagram.com';
// Instagram's standard first-party web client app id used by instagram.com web fetches
const IG_WEB_APP_ID = '936619743392459';
const DOM_COMMENT_RESPONSE_TIMEOUT_MS = 10_000;

export interface PostCommentSuccess {
  ok: true;
  method: 'web_api' | 'dom_fallback';
  latencyMs: number;
  commentId?: string | null;
}

export interface PostCommentHalt {
  ok: false;
  haltSignal: SafetyHaltSignal;
}

export type PostCommentResult = PostCommentSuccess | PostCommentHalt | SafetyHaltSignal;

export interface InstagramGateway {
  launchLoginBrowser(): Promise<BuyerSessionStatus>;
  focusBrowser(): Promise<void>;
  checkSession(): Promise<BuyerSessionStatus>;
  fetchProfilePosts(handle: string): Promise<PostSnapshot[]>;
  postComment(post: PostSnapshot, code: string): Promise<PostCommentResult>;
  close(): Promise<void>;
}

export class SafetyHaltError extends Error {
  public readonly signal: SafetyHaltSignal;

  constructor(signal: SafetyHaltSignal) {
    super(signal.message);
    this.name = 'SafetyHaltError';
    this.signal = signal;
  }
}

export function createSafetyHaltSignal(params: {
  reason: SafetyHaltReason;
  message: string;
  statusCode?: number | null;
  url?: string | null;
  detectedAt?: string;
}): SafetyHaltSignal {
  return {
    reason: params.reason,
    statusCode: params.statusCode ?? null,
    message: params.message,
    detectedAt: params.detectedAt ?? new Date().toISOString(),
    url: params.url ?? null,
  };
}

export function isSafetyHaltSignal(value: unknown): value is SafetyHaltSignal {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.reason === 'string' &&
    typeof obj.message === 'string' &&
    typeof obj.detectedAt === 'string' &&
    (obj.reason === 'rate_limit_429' ||
      obj.reason === 'auth_lost' ||
      obj.reason === 'login_redirect' ||
      obj.reason === 'checkpoint_required' ||
      obj.reason === 'kill_switch' ||
      obj.reason === 'network_error')
  );
}

export function extractSafetyHaltFromUnknown(err: unknown): SafetyHaltSignal | null {
  if (err instanceof SafetyHaltError) {
    return err.signal;
  }
  if (isSafetyHaltSignal(err)) {
    return err;
  }
  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (isSafetyHaltSignal(obj.haltSignal)) {
      return obj.haltSignal;
    }
    if (isSafetyHaltSignal(obj.signal)) {
      return obj.signal;
    }
  }
  return null;
}

export interface RawIgFetchEnvelope {
  status: number;
  redirected: boolean;
  finalUrl: string;
  contentType: string;
  bodyText: string;
  json: Record<string, unknown> | null;
}

export type IgResponseClassification =
  | { kind: 'ok' }
  | { kind: 'halt'; signal: SafetyHaltSignal }
  | { kind: 'recoverable_error'; detail: string };

/**
 * Checks whether an outgoing browser response corresponds to Instagram's
 * comment submission endpoint (REST `/api/v1/web/comments/<id>/add/` or GraphQL comment mutation).
 */
export function isInstagramCommentSubmissionResponse(
  url: string,
  method: string,
  postBody?: string | null,
): boolean {
  if (method.toUpperCase() !== 'POST') return false;
  if (/\/api\/v1\/web\/comments\/[^/]+\/add\/?/i.test(url)) {
    return true;
  }
  if (/\/(?:api\/)?graphql(?:\/query)?\/?/i.test(url)) {
    if (!postBody) return true;
    return /comment/i.test(postBody);
  }
  return false;
}

/**
 * Pure classifier translating HTTP status, redirect URL, and Instagram REST/GraphQL JSON payload
 * into ok, recoverable error, or immediate SafetyHaltSignal.
 * NEVER retries or attempts to bypass checkpoints/challenges.
 */
export function classifyInstagramHttpResponse(
  res: RawIgFetchEnvelope,
  nowIso = new Date().toISOString(),
): IgResponseClassification {
  const urlLower = (res.finalUrl || '').toLowerCase();

  // 1. URL-level checkpoint / challenge detection
  if (
    urlLower.includes('/challenge/') ||
    urlLower.includes('/checkpoint/') ||
    urlLower.includes('/accounts/suspended')
  ) {
    return {
      kind: 'halt',
      signal: createSafetyHaltSignal({
        reason: 'checkpoint_required',
        statusCode: res.status,
        url: res.finalUrl,
        detectedAt: nowIso,
        message:
          'Instagram redirected to a security checkpoint/challenge — manual action required in browser',
      }),
    };
  }

  // 2. URL-level login redirect detection
  if (urlLower.includes('/accounts/login')) {
    return {
      kind: 'halt',
      signal: createSafetyHaltSignal({
        reason: 'login_redirect',
        statusCode: res.status,
        url: res.finalUrl,
        detectedAt: nowIso,
        message: 'Instagram redirected to login — Buyer Session is no longer authenticated',
      }),
    };
  }

  // 3. Payload-level checkpoint / login / spam block / GraphQL errors detection
  const json = res.json;
  const gqlErrors = Array.isArray(json?.errors)
    ? (json.errors as Array<Record<string, unknown>>)
    : [];
  const gqlErrorText = gqlErrors
    .map((e) =>
      [e?.message, e?.summary, e?.description, e?.code]
        .filter((v) => typeof v === 'string' || typeof v === 'number')
        .join(' '),
    )
    .join(' ')
    .toLowerCase();

  const msgLower = [
    typeof json?.message === 'string' ? json.message : '',
    gqlErrorText,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const errorTypeLower =
    typeof json?.error_type === 'string' ? json.error_type.toLowerCase() : '';

  if (
    msgLower.includes('checkpoint_required') ||
    msgLower.includes('challenge_required') ||
    errorTypeLower.includes('checkpoint') ||
    Boolean(json?.checkpoint_url) ||
    Boolean(json?.challenge)
  ) {
    return {
      kind: 'halt',
      signal: createSafetyHaltSignal({
        reason: 'checkpoint_required',
        statusCode: res.status,
        url: res.finalUrl,
        detectedAt: nowIso,
        message: 'Instagram requested a security checkpoint verification',
      }),
    };
  }

  if (
    json?.require_login === true ||
    msgLower.includes('login_required') ||
    msgLower.includes('not logged in') ||
    errorTypeLower === 'login_required'
  ) {
    return {
      kind: 'halt',
      signal: createSafetyHaltSignal({
        reason: 'login_redirect',
        statusCode: res.status,
        url: res.finalUrl,
        detectedAt: nowIso,
        message: 'Instagram reported login_required for Buyer Session',
      }),
    };
  }

  // 4. Rate-limit HTTP 429 or Instagram feedback_required / spam block
  if (
    res.status === 429 ||
    json?.spam === true ||
    msgLower.includes('feedback_required') ||
    msgLower.includes('please wait a few minutes') ||
    msgLower.includes('rate_limit')
  ) {
    return {
      kind: 'halt',
      signal: createSafetyHaltSignal({
        reason: 'rate_limit_429',
        statusCode: res.status === 200 ? 429 : res.status,
        url: res.finalUrl,
        detectedAt: nowIso,
        message:
          res.status === 429
            ? 'Instagram returned HTTP 429 rate limit — halting all activity immediately'
            : 'Instagram returned anti-spam feedback_required block — halting immediately',
      }),
    };
  }

  // 5. Auth loss 401 / 403
  if (res.status === 401 || res.status === 403) {
    return {
      kind: 'halt',
      signal: createSafetyHaltSignal({
        reason: 'auth_lost',
        statusCode: res.status,
        url: res.finalUrl,
        detectedAt: nowIso,
        message: `Instagram returned HTTP ${res.status} — Buyer Session authentication or CSRF invalid`,
      }),
    };
  }

  // 6. HTML login page returned unexpectedly instead of JSON
  if (
    res.contentType.includes('text/html') &&
    (res.bodyText.includes('Login • Instagram') ||
      res.bodyText.includes('"LoginAndSignupPage"'))
  ) {
    return {
      kind: 'halt',
      signal: createSafetyHaltSignal({
        reason: 'login_redirect',
        statusCode: res.status,
        url: res.finalUrl,
        detectedAt: nowIso,
        message: 'Instagram returned login HTML page instead of API payload',
      }),
    };
  }

  if (res.status >= 200 && res.status < 300 && json) {
    if (json.status && json.status !== 'ok') {
      return {
        kind: 'recoverable_error',
        detail: `API returned status=${String(json.status)} (${msgLower || 'non-ok'})`,
      };
    }
    if (gqlErrors.length > 0) {
      return {
        kind: 'recoverable_error',
        detail: `GraphQL mutation returned errors (${gqlErrorText || 'rejected'})`,
      };
    }
    return { kind: 'ok' };
  }

  return {
    kind: 'recoverable_error',
    detail: `HTTP ${res.status} (${msgLower || 'unexpected endpoint response'})`,
  };
}

export interface DomCommentSubmissionDriver {
  gotoPermalink(url: string): Promise<void>;
  currentUrl(): string;
  fillAndSubmitAndAwaitResponse(
    code: string,
    timeoutMs: number,
  ): Promise<RawIgFetchEnvelope | null>;
}

/**
 * Executes DOM comment submission AND awaits the underlying Instagram comment API
 * network response before confirming success. Propagates SafetyHaltSignal on
 * 429/auth-loss/login-redirect/checkpoint, and throws on unconfirmed or rejected responses.
 */
export async function executeDomFallbackWithConfirmation(params: {
  driver: DomCommentSubmissionDriver;
  post: PostSnapshot;
  code: string;
  startedAt: number;
  timeoutMs?: number;
  nowIso?: string;
}): Promise<PostCommentResult> {
  const { driver, post, code, startedAt } = params;
  const timeoutMs = params.timeoutMs ?? DOM_COMMENT_RESPONSE_TIMEOUT_MS;
  const nowIso = params.nowIso ?? new Date().toISOString();

  const targetUrl =
    post.permalink || `${IG_ORIGIN}/p/${encodeURIComponent(post.shortcode)}/`;
  await driver.gotoPermalink(targetUrl);

  const checkLandedUrlForHalt = (url: string): PostCommentHalt | null => {
    const lower = url.toLowerCase();
    if (
      lower.includes('/challenge/') ||
      lower.includes('/checkpoint/') ||
      lower.includes('/accounts/suspended')
    ) {
      return {
        ok: false,
        haltSignal: createSafetyHaltSignal({
          reason: 'checkpoint_required',
          url,
          detectedAt: nowIso,
          message:
            'Instagram redirected permalink navigation to a checkpoint — halting immediately',
        }),
      };
    }
    if (lower.includes('/accounts/login')) {
      return {
        ok: false,
        haltSignal: createSafetyHaltSignal({
          reason: 'login_redirect',
          url,
          detectedAt: nowIso,
          message:
            'Instagram redirected permalink navigation to login — halting immediately',
        }),
      };
    }
    return null;
  };

  const preSubmitUrlHalt = checkLandedUrlForHalt(driver.currentUrl());
  if (preSubmitUrlHalt) {
    return preSubmitUrlHalt;
  }

  const envelope = await driver.fillAndSubmitAndAwaitResponse(code, timeoutMs);

  // Check URL again in case clicking submit triggered a client/server redirect to login or challenge
  const postSubmitUrlHalt = checkLandedUrlForHalt(driver.currentUrl());
  if (postSubmitUrlHalt) {
    return postSubmitUrlHalt;
  }

  if (!envelope) {
    throw new Error(
      `DOM fallback comment submission was not confirmed within ${timeoutMs}ms`,
    );
  }

  const verdict = classifyInstagramHttpResponse(envelope, nowIso);
  if (verdict.kind === 'halt') {
    return {
      ok: false,
      haltSignal: verdict.signal,
    };
  }

  if (verdict.kind !== 'ok') {
    throw new Error(
      `DOM fallback comment submission rejected by Instagram: ${verdict.detail}`,
    );
  }

  return {
    ok: true,
    method: 'dom_fallback',
    latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
    commentId:
      typeof envelope.json?.id === 'string' ? envelope.json.id : null,
  };
}

/**
 * Parses Instagram web_profile_info or user feed JSON payload into normalized PostSnapshot[].
 */
export function parseInstagramProfilePosts(
  payload: Record<string, unknown>,
): PostSnapshot[] {
  const posts: PostSnapshot[] = [];
  const data = payload.data as Record<string, unknown> | undefined;
  const user = (data?.user ?? payload.user) as Record<string, unknown> | undefined;

  const timeline = user?.edge_owner_to_timeline_media as
    | { edges?: Array<{ node?: Record<string, unknown> }> }
    | undefined;

  if (Array.isArray(timeline?.edges)) {
    for (const edge of timeline.edges) {
      const node = edge?.node;
      if (!node) continue;
      const pk = String(node.id ?? node.pk ?? '').trim();
      const shortcode = String(node.shortcode ?? node.code ?? '').trim();
      if (!pk || !shortcode) continue;

      const captionEdges = (
        node.edge_media_to_caption as
          | { edges?: Array<{ node?: { text?: string } }> }
          | undefined
      )?.edges;
      const caption = String(captionEdges?.[0]?.node?.text ?? '');
      const thumbnailUrl =
        typeof node.thumbnail_src === 'string'
          ? node.thumbnail_src
          : typeof node.display_url === 'string'
            ? node.display_url
            : null;
      const takenSec = Number(node.taken_at_timestamp ?? 0);
      const takenAt =
        takenSec > 0
          ? new Date(takenSec * 1000).toISOString()
          : new Date().toISOString();
      const commentCount = Number(
        (node.edge_media_to_comment as { count?: number } | undefined)?.count ??
          (node.edge_media_preview_comment as { count?: number } | undefined)
            ?.count ??
          0,
      );

      posts.push({
        pk,
        shortcode,
        caption,
        thumbnailUrl,
        permalink: `${IG_ORIGIN}/p/${shortcode}/`,
        takenAt,
        commentCount: Number.isFinite(commentCount) ? commentCount : 0,
      });
    }
    return posts;
  }

  // Fallback v1 feed items array shape
  const items = payload.items as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(items)) {
    for (const item of items) {
      const rawPk = String(item.pk ?? item.id ?? '').split('_')[0].trim();
      const shortcode = String(item.code ?? item.shortcode ?? '').trim();
      if (!rawPk || !shortcode) continue;

      const captionObj = item.caption as { text?: string } | null | undefined;
      const caption = String(captionObj?.text ?? '');
      const candidates = (
        item.image_versions2 as
          | { candidates?: Array<{ url?: string }> }
          | undefined
      )?.candidates;
      const thumbnailUrl =
        typeof candidates?.[0]?.url === 'string' ? candidates[0].url : null;
      const takenSec = Number(item.taken_at ?? 0);
      const takenAt =
        takenSec > 0
          ? new Date(takenSec * 1000).toISOString()
          : new Date().toISOString();
      const commentCount = Number(item.comment_count ?? 0);

      posts.push({
        pk: rawPk,
        shortcode,
        caption,
        thumbnailUrl,
        permalink: `${IG_ORIGIN}/p/${shortcode}/`,
        takenAt,
        commentCount: Number.isFinite(commentCount) ? commentCount : 0,
      });
    }
  }

  return posts;
}

export interface PlaywrightInstagramGatewayOptions {
  profileDir?: string;
  headless?: boolean;
}

/**
 * Production InstagramGateway backed by a persistent Playwright Chromium Buyer Session.
 * NEVER stores or handles raw Instagram passwords and NEVER bypasses CAPTCHAs or checkpoints.
 */
export class PlaywrightInstagramGateway implements InstagramGateway {
  private readonly profileDir: string;
  private readonly headless: boolean;
  private context: BrowserContext | null = null;
  private launchPromise: Promise<BrowserContext> | null = null;
  private cachedUsername: string | null = null;
  private lastStatus: BuyerSessionStatus = {
    state: 'logged_out',
    username: null,
    browserOpen: false,
    lastCheckedAt: null,
    message: 'Launch browser to log into your personal Instagram Buyer Session',
  };

  constructor(options: PlaywrightInstagramGatewayOptions = {}) {
    this.profileDir = options.profileDir ?? DEFAULT_IG_PROFILE_DIR;
    this.headless = options.headless ?? false;
  }

  public getCachedStatus(): BuyerSessionStatus {
    return {
      ...this.lastStatus,
      browserOpen: this.context !== null,
    };
  }

  private async ensureContext(): Promise<BrowserContext> {
    if (this.context) return this.context;
    if (this.launchPromise) return this.launchPromise;

    this.launchPromise = (async () => {
      fs.mkdirSync(this.profileDir, { recursive: true });
      const ctx = await chromium.launchPersistentContext(this.profileDir, {
        headless: this.headless,
        viewport: { width: 1280, height: 840 },
        args: ['--disable-blink-features=AutomationControlled'],
      });

      ctx.on('close', () => {
        this.context = null;
        this.lastStatus = {
          ...this.lastStatus,
          browserOpen: false,
        };
      });

      this.context = ctx;
      return ctx;
    })();

    try {
      return await this.launchPromise;
    } finally {
      this.launchPromise = null;
    }
  }

  private async ensureInstagramPage(navigateIfBlank = true): Promise<Page> {
    const ctx = await this.ensureContext();
    const pages = ctx.pages().filter((p) => !p.isClosed());
    let page =
      pages.find((p) => p.url().startsWith(IG_ORIGIN)) ?? pages[0] ?? null;

    if (!page) {
      page = await ctx.newPage();
    }

    if (navigateIfBlank && !page.url().startsWith(IG_ORIGIN)) {
      await page.goto(`${IG_ORIGIN}/`, {
        waitUntil: 'domcontentloaded',
        timeout: 25_000,
      });
    }

    return page;
  }

  public async launchLoginBrowser(): Promise<BuyerSessionStatus> {
    const page = await this.ensureInstagramPage(true);
    try {
      await page.bringToFront();
    } catch {
      // ignore window manager errors
    }
    return this.checkSession();
  }

  public async focusBrowser(): Promise<void> {
    const page = await this.ensureInstagramPage(true);
    await page.bringToFront();
  }

  public async checkSession(): Promise<BuyerSessionStatus> {
    const checkedAt = new Date().toISOString();

    if (!this.context && !fs.existsSync(this.profileDir)) {
      this.lastStatus = {
        state: 'logged_out',
        username: null,
        browserOpen: false,
        lastCheckedAt: checkedAt,
        message: 'No Buyer Session profile initialized yet — click Launch IG Login',
      };
      return this.lastStatus;
    }

    if (!this.context) {
      this.lastStatus = {
        state: this.cachedUsername ? 'unknown' : 'logged_out',
        username: this.cachedUsername,
        browserOpen: false,
        lastCheckedAt: checkedAt,
        message:
          'Browser window is closed — click Launch IG Login to open Buyer Session',
      };
      return this.lastStatus;
    }

    const page = await this.ensureInstagramPage(true);
    const currentUrl = page.url().toLowerCase();

    if (
      currentUrl.includes('/challenge/') ||
      currentUrl.includes('/checkpoint/') ||
      currentUrl.includes('/accounts/suspended')
    ) {
      this.lastStatus = {
        state: 'checkpoint_required',
        username: this.cachedUsername,
        browserOpen: true,
        lastCheckedAt: checkedAt,
        message:
          'Instagram checkpoint or challenge active — resolve manually in browser window',
      };
      return this.lastStatus;
    }

    const cookies = await this.context.cookies(IG_ORIGIN);
    const sessionCookie = cookies.find((c) => c.name === 'sessionid' && c.value);
    const userIdCookie = cookies.find((c) => c.name === 'ds_user_id' && c.value);

    if (
      !sessionCookie ||
      !userIdCookie ||
      currentUrl.includes('/accounts/login')
    ) {
      this.cachedUsername = null;
      this.lastStatus = {
        state: 'logged_out',
        username: null,
        browserOpen: true,
        lastCheckedAt: checkedAt,
        message: 'Please sign into Instagram inside the opened Chromium window',
      };
      return this.lastStatus;
    }

    try {
      const detectedUsername = await page.evaluate(async () => {
        try {
          const scripts = Array.from(document.querySelectorAll('script'));
          for (const s of scripts) {
            const txt = s.textContent || '';
            const match = txt.match(/"username"\s*:\s*"([a-zA-Z0-9._]{1,40})"/);
            if (match && match[1]) return match[1];
          }
        } catch {
          // ignore
        }
        return null;
      });
      if (detectedUsername) {
        this.cachedUsername = detectedUsername;
      }
    } catch {
      // ignore evaluation errors during navigation
    }

    this.lastStatus = {
      state: 'logged_in',
      username: this.cachedUsername ?? `uid_${userIdCookie.value}`,
      browserOpen: true,
      lastCheckedAt: checkedAt,
      message: 'Buyer Session authenticated and ready',
    };
    return this.lastStatus;
  }

  private async getCsrfToken(): Promise<{
    csrftoken: string;
    hasSession: boolean;
  }> {
    if (!this.context) {
      return { csrftoken: '', hasSession: false };
    }
    const cookies = await this.context.cookies(IG_ORIGIN);
    const csrf = cookies.find((c) => c.name === 'csrftoken')?.value ?? '';
    const session = Boolean(
      cookies.find((c) => c.name === 'sessionid' && c.value),
    );
    return { csrftoken: csrf, hasSession: session };
  }

  public async fetchProfilePosts(handle: string): Promise<PostSnapshot[]> {
    const cleanHandle = normalizeHandle(handle);
    const page = await this.ensureInstagramPage(true);
    const nowIso = new Date().toISOString();

    const pageUrl = page.url().toLowerCase();
    if (pageUrl.includes('/challenge/') || pageUrl.includes('/checkpoint/')) {
      throw new SafetyHaltError(
        createSafetyHaltSignal({
          reason: 'checkpoint_required',
          url: page.url(),
          detectedAt: nowIso,
          message: 'Buyer Session is on an Instagram checkpoint page',
        }),
      );
    }

    const { csrftoken, hasSession } = await this.getCsrfToken();
    if (!hasSession) {
      throw new SafetyHaltError(
        createSafetyHaltSignal({
          reason: 'auth_lost',
          detectedAt: nowIso,
          message: 'Buyer Session has no active Instagram sessionid cookie',
        }),
      );
    }

    const raw = await page.evaluate(
      async ({ targetHandle, csrf, appId }) => {
        const res = await fetch(
          `/api/v1/users/web_profile_info/?username=${encodeURIComponent(targetHandle)}`,
          {
            method: 'GET',
            credentials: 'include',
            headers: {
              accept: '*/*',
              'x-ig-app-id': appId,
              'x-csrftoken': csrf,
              'x-requested-with': 'XMLHttpRequest',
            },
          },
        );
        const bodyText = await res.text();
        let json: Record<string, unknown> | null = null;
        try {
          json = JSON.parse(bodyText) as Record<string, unknown>;
        } catch {
          json = null;
        }
        return {
          status: res.status,
          redirected: res.redirected,
          finalUrl: res.url,
          contentType: res.headers.get('content-type') || '',
          bodyText: bodyText.slice(0, 2000),
          json,
        };
      },
      { targetHandle: cleanHandle, csrf: csrftoken, appId: IG_WEB_APP_ID },
    );

    const verdict = classifyInstagramHttpResponse(raw, nowIso);
    if (verdict.kind === 'halt') {
      throw new SafetyHaltError(verdict.signal);
    }
    if (verdict.kind !== 'ok' || !raw.json) {
      throw new Error(
        `Failed to fetch profile posts for @${cleanHandle}: ${
          verdict.kind === 'recoverable_error' ? verdict.detail : 'empty payload'
        }`,
      );
    }

    return parseInstagramProfilePosts(raw.json);
  }

  public async postComment(
    post: PostSnapshot,
    code: string,
  ): Promise<PostCommentResult> {
    const startedAt = performance.now();
    const nowIso = new Date().toISOString();
    const page = await this.ensureInstagramPage(true);

    const pageUrl = page.url().toLowerCase();
    if (pageUrl.includes('/challenge/') || pageUrl.includes('/checkpoint/')) {
      return {
        ok: false,
        haltSignal: createSafetyHaltSignal({
          reason: 'checkpoint_required',
          url: page.url(),
          detectedAt: nowIso,
          message: 'Buyer Session is on an Instagram checkpoint page',
        }),
      };
    }

    const { csrftoken, hasSession } = await this.getCsrfToken();
    if (!hasSession || !csrftoken) {
      return {
        ok: false,
        haltSignal: createSafetyHaltSignal({
          reason: 'auth_lost',
          detectedAt: nowIso,
          message:
            'Missing Instagram sessionid or csrftoken cookie — log in before commenting',
        }),
      };
    }

    // Step 1: Primary Same-Origin Web API (~150-300ms)
    const raw = await page.evaluate(
      async ({ mediaId, commentText, csrf, appId }) => {
        const body = new URLSearchParams({ comment_text: commentText });
        const res = await fetch(
          `/api/v1/web/comments/${encodeURIComponent(mediaId)}/add/`,
          {
            method: 'POST',
            credentials: 'include',
            headers: {
              accept: '*/*',
              'content-type': 'application/x-www-form-urlencoded',
              'x-csrftoken': csrf,
              'x-ig-app-id': appId,
              'x-requested-with': 'XMLHttpRequest',
            },
            body: body.toString(),
          },
        );
        const bodyText = await res.text();
        let json: Record<string, unknown> | null = null;
        try {
          json = JSON.parse(bodyText) as Record<string, unknown>;
        } catch {
          json = null;
        }
        return {
          status: res.status,
          redirected: res.redirected,
          finalUrl: res.url,
          contentType: res.headers.get('content-type') || '',
          bodyText: bodyText.slice(0, 2000),
          json,
        };
      },
      {
        mediaId: post.pk,
        commentText: code,
        csrf: csrftoken,
        appId: IG_WEB_APP_ID,
      },
    );

    const verdict = classifyInstagramHttpResponse(raw, nowIso);
    if (verdict.kind === 'halt') {
      // ZERO retries and ZERO DOM fallback on 429, auth loss, login redirect, or checkpoint!
      return { ok: false, haltSignal: verdict.signal };
    }

    if (verdict.kind === 'ok') {
      return {
        ok: true,
        method: 'web_api',
        latencyMs: Math.round(performance.now() - startedAt),
        commentId:
          typeof raw.json?.id === 'string' ? raw.json.id : null,
      };
    }

    // Step 2: Automatic Playwright DOM typing fallback ONLY for recoverable format/endpoint errors,
    // strictly confirming the underlying Instagram comment network response before reporting success.
    return this.postCommentViaDomFallback(page, post, code, startedAt, nowIso);
  }

  private async postCommentViaDomFallback(
    page: Page,
    post: PostSnapshot,
    code: string,
    startedAt: number,
    nowIso: string,
  ): Promise<PostCommentResult> {
    const driver: DomCommentSubmissionDriver = {
      gotoPermalink: async (url) => {
        await page.goto(url, {
          waitUntil: 'domcontentloaded',
          timeout: 15_000,
        });
      },
      currentUrl: () => page.url(),
      fillAndSubmitAndAwaitResponse: async (commentText, timeoutMs) => {
        const textarea = page
          .locator(
            'textarea[aria-label*="comment" i], textarea[placeholder*="comment" i], textarea[aria-label*="ความคิดเห็น"], form textarea',
          )
          .first();

        await textarea.waitFor({ state: 'visible', timeout: 8_000 });
        await textarea.click();
        await textarea.fill(commentText);

        const responsePromise = page
          .waitForResponse(
            (res: PwResponse) =>
              isInstagramCommentSubmissionResponse(
                res.url(),
                res.request().method(),
                res.request().postData(),
              ),
            { timeout: timeoutMs },
          )
          .catch(() => null);

        const postBtn = page
          .locator(
            'form div[role="button"], form button[type="submit"], div[role="button"]:has-text("Post"), div[role="button"]:has-text("โพสต์")',
          )
          .first();

        if (await postBtn.isVisible().catch(() => false)) {
          await postBtn.click();
        } else {
          await textarea.press('Enter');
        }

        const matchedResponse = await responsePromise;
        if (!matchedResponse) {
          return null;
        }

        const bodyText = await matchedResponse.text().catch(() => '');
        let json: Record<string, unknown> | null = null;
        try {
          json = bodyText
            ? (JSON.parse(bodyText) as Record<string, unknown>)
            : null;
        } catch {
          json = null;
        }

        return {
          status: matchedResponse.status(),
          redirected: matchedResponse.request().redirectedFrom() !== null,
          finalUrl: matchedResponse.url(),
          contentType: matchedResponse.headers()['content-type'] ?? '',
          bodyText: bodyText.slice(0, 2000),
          json,
        };
      },
    };

    return executeDomFallbackWithConfirmation({
      driver,
      post,
      code,
      startedAt,
      timeoutMs: DOM_COMMENT_RESPONSE_TIMEOUT_MS,
      nowIso,
    });
  }

  public async close(): Promise<void> {
    if (this.context) {
      const ctx = this.context;
      this.context = null;
      await ctx.close().catch(() => undefined);
    }
  }
}

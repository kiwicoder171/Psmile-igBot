import type {
  AppSettings,
  BuyerSessionStatus,
  DetectedPostRecord,
  DropRunDetail,
  DropRunSummary,
  DropStatus,
  ExtractorTestResponse,
  GoldenFixture,
  InspectShopResponse,
  Shop,
  ShopRule,
  ShopRuleType,
} from '../types';
import { parseIsoToMs } from './format';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let cachedCockpitToken: string | null = null;
let inflightTokenFetch: Promise<string | null> | null = null;

async function fetchCockpitToken(forceRefresh = false): Promise<string | null> {
  if (!forceRefresh && cachedCockpitToken) {
    return cachedCockpitToken;
  }
  if (!inflightTokenFetch) {
    inflightTokenFetch = (async () => {
      try {
        const res = await fetch('/api/health');
        if (!res.ok) return null;
        const data = (await res.json()) as { cockpitToken?: unknown };
        if (typeof data?.cockpitToken === 'string' && data.cockpitToken.length > 0) {
          cachedCockpitToken = data.cockpitToken;
          return cachedCockpitToken;
        }
        return null;
      } catch {
        return null;
      } finally {
        inflightTokenFetch = null;
      }
    })();
  }
  return inflightTokenFetch;
}

function isMutatingMethod(method?: string): boolean {
  const m = (method ?? 'GET').toUpperCase();
  return m === 'POST' || m === 'PATCH' || m === 'PUT' || m === 'DELETE';
}

async function request<T>(path: string, init?: RequestInit, allowAuthRetry = true): Promise<T> {
  const mutating = isMutatingMethod(init?.method);
  const token = mutating ? await fetchCockpitToken(false) : null;

  const headers: Record<string, string> = {
    ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { 'X-Psmile-Token': token } : {}),
    ...(init?.headers as Record<string, string> | undefined),
  };

  const res = await fetch(path, {
    ...init,
    headers,
  });

  if (mutating && res.status === 401 && allowAuthRetry) {
    cachedCockpitToken = null;
    const refreshed = await fetchCockpitToken(true);
    if (refreshed) {
      return request<T>(path, init, false);
    }
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const obj =
      typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
    const msg =
      (typeof obj.error === 'string' && obj.error) ||
      (typeof obj.message === 'string' && obj.message) ||
      `Request failed (${res.status})`;
    throw new ApiError(
      msg,
      res.status,
      typeof obj.code === 'string' ? obj.code : undefined,
      obj.details ?? obj,
    );
  }

  return data as T;
}

function unwrapArray<T>(raw: unknown, key: string): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>)[key])) {
    return (raw as Record<string, unknown>)[key] as T[];
  }
  return [];
}

function unwrapObject<T>(raw: unknown, key: string): T {
  if (raw && typeof raw === 'object' && key in (raw as Record<string, unknown>)) {
    return (raw as Record<string, unknown>)[key] as T;
  }
  return raw as T;
}

export function normalizeDropStatus(raw: Partial<DropStatus>): DropStatus {
  const dryRunMode = Boolean(raw.dryRunMode ?? raw.dryRun ?? false);
  const targetTimeMs =
    raw.targetTimeMs ?? parseIsoToMs(raw.scheduledStartAt) ?? null;
  const windowEndsAtMs =
    raw.windowEndsAtMs ?? parseIsoToMs(raw.windowEndsAt) ?? null;
  const windowDurationMin =
    raw.windowDurationMin ??
    (typeof raw.windowDurationMs === 'number'
      ? Math.round(raw.windowDurationMs / 60_000)
      : 10);

  return {
    state: raw.state ?? 'IDLE',
    runId: raw.runId ?? null,
    shopId: raw.shopId ?? null,
    shopHandle: raw.shopHandle ?? null,
    scheduledStartAt: raw.scheduledStartAt ?? null,
    targetTimeMs,
    windowDurationMs: raw.windowDurationMs ?? windowDurationMin * 60_000,
    windowDurationMin,
    windowEndsAt: raw.windowEndsAt ?? null,
    windowEndsAtMs,
    dryRunMode,
    dryRun: dryRunMode,
    maxItemCap: raw.maxItemCap ?? 2,
    unlimitedMode: Boolean(raw.unlimitedMode),
    baselineCount: raw.baselineCount ?? 0,
    detectedCount: raw.detectedCount ?? 0,
    queuedCount: raw.queuedCount ?? 0,
    watchingCount: raw.watchingCount ?? 0,
    sentCount: raw.sentCount ?? 0,
    skippedCount: raw.skippedCount ?? 0,
    failedCount: raw.failedCount ?? 0,
    haltSignal: raw.haltSignal ?? null,
    disarmReason: raw.disarmReason ?? null,
    lastPollAt: raw.lastPollAt ?? null,
    nextPollAt: raw.nextPollAt ?? null,
    pollIntervalMs: raw.pollIntervalMs,
  };
}

export function normalizeAppSettings(raw: Partial<AppSettings>): AppSettings {
  const captionEditWatcherSec =
    raw.captionEditWatcherSec ??
    (typeof raw.captionEditWatchMs === 'number'
      ? Math.round(raw.captionEditWatchMs / 1000)
      : 15);
  const defaultWindowDurationMin =
    raw.defaultWindowDurationMin ?? raw.defaultDropWindowMinutes ?? 10;
  const desktopChimeEnabled =
    raw.desktopChimeEnabled ?? raw.audioChimeEnabled ?? true;

  return {
    pollIntervalMs: raw.pollIntervalMs ?? 1200,
    pollJitterMs: raw.pollJitterMs ?? 300,
    staggerMinMs: raw.staggerMinMs ?? 400,
    staggerMaxMs: raw.staggerMaxMs ?? 800,
    captionEditWatcherEnabled: raw.captionEditWatcherEnabled ?? true,
    captionEditWatchMs: raw.captionEditWatchMs ?? captionEditWatcherSec * 1000,
    captionEditWatcherSec,
    defaultDropWindowMinutes: defaultWindowDurationMin,
    defaultWindowDurationMin,
    ollamaEnabled: Boolean(raw.ollamaEnabled),
    ollamaEndpoint: raw.ollamaEndpoint ?? 'http://127.0.0.1:11434',
    ollamaModel: raw.ollamaModel ?? 'qwen2.5:3b',
    ollamaConfidenceThreshold: raw.ollamaConfidenceThreshold ?? 0.65,
    ollamaTimeoutMs: raw.ollamaTimeoutMs ?? 2500,
    audioChimeEnabled: desktopChimeEnabled,
    osAlertEnabled: raw.osAlertEnabled ?? desktopChimeEnabled,
    desktopChimeEnabled,
    discordWebhookConfigured: Boolean(raw.discordWebhookConfigured),
    discordWebhookPreview: raw.discordWebhookPreview ?? raw.discordWebhookMasked ?? null,
    discordWebhookMasked: raw.discordWebhookMasked ?? raw.discordWebhookPreview ?? null,
    lineWebhookConfigured: Boolean(raw.lineWebhookConfigured),
    lineWebhookPreview: raw.lineWebhookPreview ?? raw.lineWebhookMasked ?? null,
    lineWebhookMasked: raw.lineWebhookMasked ?? raw.lineWebhookPreview ?? null,
    lineTargetConfigured: Boolean(raw.lineTargetConfigured),
  };
}

function normalizeRule(raw: ShopRule): ShopRule {
  const ruleType: ShopRuleType = raw.type ?? raw.kind ?? 'regex';
  return { ...raw, type: ruleType, kind: ruleType };
}

export interface CreateShopPayload {
  handle: string;
  displayName: string;
  defaultMaxItemCap: number;
  commentCountCutoff: number;
  maxPriceThb: number | null;
  includeKeywords: string[];
  excludeKeywords: string[];
}

export type UpdateShopPayload = Partial<CreateShopPayload>;

export interface CreateRulePayload {
  name: string;
  type: ShopRuleType;
  kind?: ShopRuleType;
  pattern: string;
  endDelimiter?: string | null;
  priority: number;
  enabled: boolean;
}

export type UpdateRulePayload = Partial<CreateRulePayload>;

export interface ArmDropPayload {
  shopId: string;
  armNow?: boolean;
  targetTime?: string | null; // "HH:MM"
  targetTimeMs?: number | null;
  scheduledStartAt?: string | null;
  windowDurationMin: number;
  windowDurationMs?: number;
  dryRunMode: boolean;
  dryRun?: boolean;
  maxItemCap: number;
  unlimitedMode: boolean;
}

export interface UpdateDropPolicyPayload {
  dryRunMode?: boolean;
  dryRun?: boolean;
  maxItemCap?: number;
  unlimitedMode?: boolean;
}

export interface UpdateSettingsPayload {
  pollIntervalMs?: number;
  pollJitterMs?: number;
  staggerMinMs?: number;
  staggerMaxMs?: number;
  captionEditWatcherEnabled?: boolean;
  captionEditWatchMs?: number;
  captionEditWatcherSec?: number;
  defaultDropWindowMinutes?: number;
  defaultWindowDurationMin?: number;
  ollamaEnabled?: boolean;
  ollamaEndpoint?: string;
  ollamaModel?: string;
  ollamaTimeoutMs?: number;
  audioChimeEnabled?: boolean;
  desktopChimeEnabled?: boolean;
  osAlertEnabled?: boolean;
  discordWebhookUrl?: string | null;
  lineWebhookUrl?: string | null;
  lineChannelToken?: string | null;
  lineTargetId?: string | null;
  clearDiscordWebhook?: boolean;
  clearLineWebhook?: boolean;
}

export const api = {
  // Health (also caches per-boot cockpitToken)
  health: async () => {
    const data = await request<{ ok: boolean; version?: string; cockpitToken?: string }>(
      '/api/health',
    );
    if (typeof data?.cockpitToken === 'string' && data.cockpitToken.length > 0) {
      cachedCockpitToken = data.cockpitToken;
    }
    return data;
  },

  // Shops & Rules
  listShops: async (): Promise<Shop[]> => {
    const raw = await request<unknown>('/api/shops');
    return unwrapArray<Shop>(raw, 'shops');
  },
  createShop: async (payload: CreateShopPayload): Promise<Shop> => {
    const raw = await request<unknown>('/api/shops', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<Shop>(raw, 'shop');
  },
  updateShop: async (shopId: string, payload: UpdateShopPayload): Promise<Shop> => {
    const raw = await request<unknown>(`/api/shops/${encodeURIComponent(shopId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    return unwrapObject<Shop>(raw, 'shop');
  },
  deleteShop: async (shopId: string): Promise<void> => {
    await request<unknown>(`/api/shops/${encodeURIComponent(shopId)}`, {
      method: 'DELETE',
    });
  },
  listShopRules: async (shopId: string): Promise<ShopRule[]> => {
    const raw = await request<unknown>(`/api/shops/${encodeURIComponent(shopId)}/rules`);
    return unwrapArray<ShopRule>(raw, 'rules').map(normalizeRule);
  },
  createShopRule: async (shopId: string, payload: CreateRulePayload): Promise<ShopRule> => {
    const raw = await request<unknown>(`/api/shops/${encodeURIComponent(shopId)}/rules`, {
      method: 'POST',
      body: JSON.stringify({ ...payload, kind: payload.type }),
    });
    return normalizeRule(unwrapObject<ShopRule>(raw, 'rule'));
  },
  updateShopRule: async (
    shopId: string,
    ruleId: string,
    payload: UpdateRulePayload,
  ): Promise<ShopRule> => {
    const raw = await request<unknown>(
      `/api/shops/${encodeURIComponent(shopId)}/rules/${encodeURIComponent(ruleId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
    return normalizeRule(unwrapObject<ShopRule>(raw, 'rule'));
  },
  deleteShopRule: async (shopId: string, ruleId: string): Promise<void> => {
    await request<unknown>(
      `/api/shops/${encodeURIComponent(shopId)}/rules/${encodeURIComponent(ruleId)}`,
      { method: 'DELETE' },
    );
  },

  // Extractor Playground
  getFixtures: async (): Promise<GoldenFixture[]> => {
    const raw = await request<unknown>('/api/extractor/fixtures');
    return unwrapArray<GoldenFixture>(raw, 'fixtures');
  },
  testCaption: async (payload: {
    caption: string;
    shopId?: string | null;
    commentCount?: number;
  }): Promise<ExtractorTestResponse> => {
    return request<ExtractorTestResponse>('/api/extractor/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Buyer Session
  getSession: async (): Promise<BuyerSessionStatus> => {
    const raw = await request<unknown>('/api/session');
    return unwrapObject<BuyerSessionStatus>(raw, 'session');
  },
  launchSession: async (): Promise<BuyerSessionStatus> => {
    const raw = await request<unknown>('/api/session/launch', { method: 'POST' });
    return unwrapObject<BuyerSessionStatus>(raw, 'session');
  },
  focusSession: async (): Promise<{ ok: boolean }> => {
    return request<{ ok: boolean }>('/api/session/focus', { method: 'POST' });
  },
  checkSession: async (): Promise<BuyerSessionStatus> => {
    const raw = await request<unknown>('/api/session/check', { method: 'POST' });
    return unwrapObject<BuyerSessionStatus>(raw, 'session');
  },

  // Dry-Run Profile Inspector
  inspectShop: async (shopId: string): Promise<InspectShopResponse> => {
    return request<InspectShopResponse>(`/api/shops/${encodeURIComponent(shopId)}/inspect`, {
      method: 'POST',
    });
  },

  // Drop Window Orchestrator
  getDropStatus: async (): Promise<{ status: DropStatus; posts?: DetectedPostRecord[] }> => {
    const raw = await request<Record<string, unknown>>('/api/drop/status');
    if (raw && 'status' in raw && typeof raw.status === 'object' && raw.status !== null) {
      return {
        status: normalizeDropStatus(raw.status as Partial<DropStatus>),
        posts: Array.isArray(raw.posts) ? (raw.posts as DetectedPostRecord[]) : undefined,
      };
    }
    return { status: normalizeDropStatus(raw as Partial<DropStatus>) };
  },
  armDrop: async (payload: ArmDropPayload): Promise<DropStatus> => {
    const body = {
      ...payload,
      dryRun: payload.dryRunMode,
      dryRunMode: payload.dryRunMode,
      windowDurationMs: payload.windowDurationMs ?? payload.windowDurationMin * 60_000,
      scheduledStartAt:
        payload.scheduledStartAt ??
        (payload.targetTimeMs ? new Date(payload.targetTimeMs).toISOString() : null),
    };
    const raw = await request<unknown>('/api/drop/arm', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return normalizeDropStatus(unwrapObject<Partial<DropStatus>>(raw, 'status'));
  },
  updateDropPolicy: async (payload: UpdateDropPolicyPayload): Promise<DropStatus> => {
    const body = {
      ...payload,
      ...(payload.dryRunMode !== undefined ? { dryRun: payload.dryRunMode } : {}),
      ...(payload.dryRun !== undefined ? { dryRunMode: payload.dryRun } : {}),
    };
    const raw = await request<unknown>('/api/drop/policy', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return normalizeDropStatus(unwrapObject<Partial<DropStatus>>(raw, 'status'));
  },
  disarmDrop: async (): Promise<DropStatus> => {
    const raw = await request<unknown>('/api/drop/disarm', { method: 'POST' });
    return normalizeDropStatus(unwrapObject<Partial<DropStatus>>(raw, 'status'));
  },
  killSwitch: async (): Promise<DropStatus> => {
    const raw = await request<unknown>('/api/drop/kill-switch', { method: 'POST' });
    return normalizeDropStatus(unwrapObject<Partial<DropStatus>>(raw, 'status'));
  },
  clearHalt: async (): Promise<DropStatus> => {
    const raw = await request<unknown>('/api/drop/clear-halt', { method: 'POST' });
    return normalizeDropStatus(unwrapObject<Partial<DropStatus>>(raw, 'status'));
  },
  listDropRuns: async (): Promise<DropRunSummary[]> => {
    const raw = await request<unknown>('/api/drop/runs');
    return unwrapArray<DropRunSummary>(raw, 'runs');
  },
  getDropRunDetail: async (runId: string): Promise<DropRunDetail> => {
    return request<DropRunDetail>(`/api/drop/runs/${encodeURIComponent(runId)}`);
  },

  // Settings & Alerts
  getSettings: async (): Promise<AppSettings> => {
    const raw = await request<unknown>('/api/settings');
    return normalizeAppSettings(unwrapObject<Partial<AppSettings>>(raw, 'settings'));
  },
  updateSettings: async (payload: UpdateSettingsPayload): Promise<AppSettings> => {
    const body: UpdateSettingsPayload = {
      ...payload,
      ...(payload.captionEditWatcherSec !== undefined
        ? { captionEditWatchMs: payload.captionEditWatcherSec * 1000 }
        : {}),
      ...(payload.defaultWindowDurationMin !== undefined
        ? { defaultDropWindowMinutes: payload.defaultWindowDurationMin }
        : {}),
      ...(payload.desktopChimeEnabled !== undefined
        ? {
            audioChimeEnabled: payload.desktopChimeEnabled,
            osAlertEnabled: payload.desktopChimeEnabled,
          }
        : {}),
    };
    const raw = await request<unknown>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    return normalizeAppSettings(unwrapObject<Partial<AppSettings>>(raw, 'settings'));
  },
  sendTestAlert: async (
    kind: 'comment_sent' | 'safety_halt' | 'test_alert' = 'test_alert',
  ): Promise<{
    ok: boolean;
    channels?: Record<string, { ok: boolean; detail?: string }>;
    message?: string;
    errors?: string[];
  }> => {
    return request('/api/alerts/test', {
      method: 'POST',
      body: JSON.stringify({ kind }),
    });
  },
};

export interface SseHandlers {
  onOpen?: () => void;
  onError?: () => void;
  onState?: (status: DropStatus) => void;
  onPost?: (post: DetectedPostRecord) => void;
  onSession?: (session: BuyerSessionStatus) => void;
  onHalt?: (payload: {
    status?: DropStatus;
    signal?: DropStatus['haltSignal'];
    reason?: string;
    message?: string;
  }) => void;
  onAlert?: (payload: {
    type?: string;
    title?: string;
    message?: string;
    severity?: string;
  }) => void;
  onHeartbeat?: (payload: { nowMs?: number; timestamp?: string; state?: string }) => void;
}

export function connectSseStream(handlers: SseHandlers): () => void {
  const es = new EventSource('/api/events');

  es.onopen = () => {
    handlers.onOpen?.();
  };

  es.onerror = () => {
    handlers.onError?.();
  };

  const listen = <T>(event: string, cb?: (payload: T) => void) => {
    if (!cb) return;
    es.addEventListener(event, (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as T;
        cb(parsed);
      } catch {
        // Ignore malformed SSE payload
      }
    });
  };

  listen<Partial<DropStatus>>('state', (raw) => {
    handlers.onState?.(normalizeDropStatus(raw));
  });
  listen<DetectedPostRecord>('post', handlers.onPost);
  listen<BuyerSessionStatus>('session', handlers.onSession);
  listen<{
    status?: Partial<DropStatus>;
    signal?: DropStatus['haltSignal'];
    reason?: string;
    message?: string;
  }>('halt', (raw) => {
    handlers.onHalt?.({
      ...raw,
      status: raw.status ? normalizeDropStatus(raw.status) : undefined,
    });
  });
  listen<{ type?: string; title?: string; message?: string; severity?: string }>(
    'alert',
    handlers.onAlert,
  );
  listen<{ nowMs?: number; timestamp?: string; state?: string }>(
    'heartbeat',
    handlers.onHeartbeat,
  );

  return () => {
    es.close();
  };
}

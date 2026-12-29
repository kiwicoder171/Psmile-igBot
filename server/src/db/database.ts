import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type {
  AppSettings,
  CommentMethod,
  CommentOutcome,
  DetectedPostRecord,
  DropRunSummary,
  DropState,
  ExtractionResult,
  PolicyDecision,
  Shop,
  ShopRule,
  ShopRuleType,
} from '@psmile/core';
import { LocalSecretCipher, maskSecretToken, maskSecretUrl } from './crypto.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DATA_DIR = path.resolve(MODULE_DIR, '../../../data');
export const DEFAULT_DB_PATH = path.join(DEFAULT_DATA_DIR, 'psmile.db');

export interface SecretAlertConfig {
  discordWebhookUrl: string | null;
  lineWebhookUrl: string | null;
  lineChannelToken: string | null;
  lineTargetId: string | null;
}

export interface StoredAppSettings extends AppSettings {
  ollamaTimeoutMs: number;
  captionEditWatcherSec: number;
  defaultWindowDurationMin: number;
  desktopChimeEnabled: boolean;
  discordWebhookMasked: string | null;
  lineWebhookMasked: string | null;
  lineTargetConfigured: boolean;
}

export interface UpdateSettingsInput {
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
  ollamaConfidenceThreshold?: number;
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

export interface CreateShopInput {
  handle: string;
  displayName: string;
  defaultMaxItemCap?: number;
  commentCountCutoff?: number;
  maxPriceThb?: number | null;
  includeKeywords?: string[];
  excludeKeywords?: string[];
  enabled?: boolean;
  notes?: string | null;
}

export type UpdateShopInput = Partial<CreateShopInput>;

export interface CreateShopRuleInput {
  name: string;
  type?: ShopRuleType;
  kind?: ShopRuleType;
  pattern: string;
  endDelimiter?: string | null;
  flags?: string | null;
  priority?: number;
  enabled?: boolean;
}

export type UpdateShopRuleInput = Partial<CreateShopRuleInput>;

export interface CreateDropRunInput {
  id?: string;
  shopId: string;
  shopHandle: string;
  startedAt: string;
  dryRunMode: boolean;
  unlimitedMode: boolean;
  maxItemCap: number;
  state: DropState;
}

export interface UpdateDropRunInput {
  finalState?: DropState;
  endedAt?: string | null;
  disarmReason?: string | null;
  haltReason?: string | null;
  dryRunMode?: boolean;
  unlimitedMode?: boolean;
  maxItemCap?: number;
  baselineCount?: number;
  detectedCount?: number;
  sentCount?: number;
  skippedCount?: number;
  failedCount?: number;
}

export interface ExtendedDropRunSummary extends DropRunSummary {
  state: DropState;
  dryRun: boolean;
  haltReason: string | null;
  baselineCount: number;
}

export function normalizeHandle(rawHandle: string): string {
  return rawHandle.trim().replace(/^@+/, '').toLowerCase();
}

export class PsmileDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  private readonly cipher: LocalSecretCipher;
  private closed = false;

  constructor(dbPath: string = DEFAULT_DB_PATH, keyFilePath?: string | null) {
    this.dbPath = dbPath;

    if (dbPath === ':memory:') {
      this.db = new DatabaseSync(':memory:');
      this.cipher = new LocalSecretCipher(keyFilePath ?? null);
    } else {
      const resolved = path.resolve(dbPath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      this.db = new DatabaseSync(resolved);
      const defaultKeyPath = path.join(path.dirname(resolved), '.secret.key');
      this.cipher = new LocalSecretCipher(
        keyFilePath === undefined ? defaultKeyPath : keyFilePath,
      );
      this.db.exec('PRAGMA journal_mode = WAL;');
    }

    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.seedDefaults();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS shops (
        id TEXT PRIMARY KEY,
        handle TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        default_max_item_cap INTEGER NOT NULL DEFAULT 2,
        comment_count_cutoff INTEGER NOT NULL DEFAULT 5,
        max_price_thb REAL,
        include_keywords_json TEXT NOT NULL DEFAULT '[]',
        exclude_keywords_json TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS shop_rules (
        id TEXT PRIMARY KEY,
        shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('regex', 'delimiter')),
        pattern TEXT NOT NULL,
        end_delimiter TEXT,
        flags TEXT,
        priority INTEGER NOT NULL DEFAULT 100,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_shop_rules_shop_id
        ON shop_rules(shop_id, priority ASC);

      CREATE TABLE IF NOT EXISTS drop_runs (
        id TEXT PRIMARY KEY,
        shop_id TEXT NOT NULL,
        shop_handle TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        dry_run_mode INTEGER NOT NULL DEFAULT 0,
        unlimited_mode INTEGER NOT NULL DEFAULT 0,
        max_item_cap INTEGER NOT NULL DEFAULT 2,
        final_state TEXT NOT NULL,
        disarm_reason TEXT,
        halt_reason TEXT,
        baseline_count INTEGER NOT NULL DEFAULT 0,
        detected_count INTEGER NOT NULL DEFAULT 0,
        sent_count INTEGER NOT NULL DEFAULT 0,
        skipped_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_drop_runs_started_at
        ON drop_runs(started_at DESC);

      CREATE TABLE IF NOT EXISTS detected_posts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES drop_runs(id) ON DELETE CASCADE,
        shop_id TEXT NOT NULL,
        post_pk TEXT NOT NULL,
        shortcode TEXT NOT NULL,
        permalink TEXT NOT NULL,
        thumbnail_url TEXT,
        caption TEXT NOT NULL,
        taken_at TEXT NOT NULL,
        comment_count INTEGER NOT NULL DEFAULT 0,
        first_seen_at TEXT NOT NULL,
        last_checked_at TEXT NOT NULL,
        watch_until TEXT,
        extraction_json TEXT NOT NULL,
        policy_json TEXT NOT NULL,
        outcome TEXT NOT NULL,
        comment_method TEXT,
        comment_latency_ms REAL,
        error_message TEXT,
        UNIQUE(run_id, post_pk)
      );

      CREATE INDEX IF NOT EXISTS idx_detected_posts_run_id
        ON detected_posts(run_id, first_seen_at DESC);

      CREATE TABLE IF NOT EXISTS comment_attempts (
        id TEXT PRIMARY KEY,
        run_id TEXT,
        shop_id TEXT NOT NULL,
        post_pk TEXT NOT NULL,
        shortcode TEXT NOT NULL,
        code TEXT NOT NULL,
        status TEXT NOT NULL,
        method TEXT,
        latency_ms REAL,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(shop_id, post_pk)
      );

      CREATE INDEX IF NOT EXISTS idx_comment_attempts_shop_post
        ON comment_attempts(shop_id, post_pk);

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_text TEXT
      );
    `);
  }

  private seedDefaults(): void {
    const existingLunayume = this.db
      .prepare('SELECT id FROM shops WHERE handle = ?')
      .get('lunayume.studio') as { id: string } | undefined;

    // Track whether initial bootstrap seed has ever run so deleting @lunayume.studio
    // manually isn't weirdly prevented, while normal startups idempotently ensure
    // @lunayume.studio exists if never seeded or if table is empty.
    const seededFlag = this.getRawSetting('seed.lunayume_v1');
    if (!existingLunayume && !seededFlag) {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO shops (
            id, handle, display_name, default_max_item_cap, comment_count_cutoff,
            max_price_thb, include_keywords_json, exclude_keywords_json,
            enabled, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'shop_lunayume',
          'lunayume.studio',
          'Lunayume Studio',
          2,
          5,
          null,
          '[]',
          '[]',
          1,
          'Pre-configured Thai ceramic studio (@lunayume.studio) with CF no CC policy',
          now,
          now,
        );
      this.setRawSetting('seed.lunayume_v1', '1');
    } else if (existingLunayume && !seededFlag) {
      this.setRawSetting('seed.lunayume_v1', '1');
    }

    const defaults: Record<string, string> = {
      pollIntervalMs: '1200',
      pollJitterMs: '300',
      staggerMinMs: '400',
      staggerMaxMs: '800',
      captionEditWatcherEnabled: 'true',
      captionEditWatchMs: '15000',
      defaultDropWindowMinutes: '10',
      ollamaEnabled: 'false',
      ollamaEndpoint: 'http://127.0.0.1:11434',
      ollamaModel: 'qwen2.5:3b',
      ollamaConfidenceThreshold: '0.6',
      ollamaTimeoutMs: '2500',
      audioChimeEnabled: 'true',
      osAlertEnabled: 'true',
    };

    const insertDefault = this.db.prepare(
      'INSERT OR IGNORE INTO app_settings (key, value_text) VALUES (?, ?)',
    );
    for (const [key, val] of Object.entries(defaults)) {
      insertDefault.run(key, val);
    }
  }

  private getRawSetting(key: string): string | null {
    const row = this.db
      .prepare('SELECT value_text FROM app_settings WHERE key = ?')
      .get(key) as { value_text: string | null } | undefined;
    return row?.value_text ?? null;
  }

  private setRawSetting(key: string, value: string | null): void {
    if (value === null) {
      this.db.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_text)
         VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_text = excluded.value_text`,
      )
      .run(key, value);
  }

  // -------------------------------------------------------------------------
  // Shops & Rules
  // -------------------------------------------------------------------------

  public listShops(includeRules = true): Shop[] {
    const rows = this.db
      .prepare('SELECT * FROM shops ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;

    return rows.map((row) => this.mapShopRow(row, includeRules));
  }

  public getShopById(id: string, includeRules = true): Shop | null {
    const row = this.db
      .prepare('SELECT * FROM shops WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.mapShopRow(row, includeRules);
  }

  public getShopByHandle(handle: string, includeRules = true): Shop | null {
    const clean = normalizeHandle(handle);
    const row = this.db
      .prepare('SELECT * FROM shops WHERE handle = ?')
      .get(clean) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.mapShopRow(row, includeRules);
  }

  public createShop(input: CreateShopInput): Shop {
    const handle = normalizeHandle(input.handle);
    if (!handle || !/^[a-z0-9._]{1,60}$/.test(handle)) {
      throw new Error(
        'Invalid Instagram handle (use letters, numbers, periods, or underscores)',
      );
    }
    const displayName = (input.displayName ?? '').trim() || `@${handle}`;
    const defaultMaxItemCap = clampInt(input.defaultMaxItemCap ?? 2, 1, 100);
    const commentCountCutoff = clampInt(input.commentCountCutoff ?? 5, 0, 10_000);
    const maxPriceThb =
      input.maxPriceThb === null || input.maxPriceThb === undefined
        ? null
        : Math.max(0, Number(input.maxPriceThb));
    const includeKeywords = sanitizeKeywordList(input.includeKeywords);
    const excludeKeywords = sanitizeKeywordList(input.excludeKeywords);
    const enabled = input.enabled ?? true;
    const now = new Date().toISOString();
    const id = `shop_${randomUUID().slice(0, 12)}`;

    this.db
      .prepare(
        `INSERT INTO shops (
          id, handle, display_name, default_max_item_cap, comment_count_cutoff,
          max_price_thb, include_keywords_json, exclude_keywords_json,
          enabled, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        handle,
        displayName,
        defaultMaxItemCap,
        commentCountCutoff,
        maxPriceThb,
        JSON.stringify(includeKeywords),
        JSON.stringify(excludeKeywords),
        enabled ? 1 : 0,
        input.notes ?? null,
        now,
        now,
      );

    return this.getShopById(id, true)!;
  }

  public updateShop(id: string, input: UpdateShopInput): Shop | null {
    const existing = this.getShopById(id, false);
    if (!existing) return null;

    const handle =
      input.handle !== undefined ? normalizeHandle(input.handle) : existing.handle;
    if (!handle || !/^[a-z0-9._]{1,60}$/.test(handle)) {
      throw new Error(
        'Invalid Instagram handle (use letters, numbers, periods, or underscores)',
      );
    }

    const displayName =
      input.displayName !== undefined
        ? input.displayName.trim() || `@${handle}`
        : existing.displayName;
    const defaultMaxItemCap =
      input.defaultMaxItemCap !== undefined
        ? clampInt(input.defaultMaxItemCap, 1, 100)
        : existing.defaultMaxItemCap;
    const commentCountCutoff =
      input.commentCountCutoff !== undefined
        ? clampInt(input.commentCountCutoff, 0, 10_000)
        : existing.commentCountCutoff;
    const maxPriceThb =
      input.maxPriceThb !== undefined
        ? input.maxPriceThb === null
          ? null
          : Math.max(0, Number(input.maxPriceThb))
        : existing.maxPriceThb;
    const includeKeywords =
      input.includeKeywords !== undefined
        ? sanitizeKeywordList(input.includeKeywords)
        : existing.includeKeywords;
    const excludeKeywords =
      input.excludeKeywords !== undefined
        ? sanitizeKeywordList(input.excludeKeywords)
        : existing.excludeKeywords;
    const enabled =
      input.enabled !== undefined ? Boolean(input.enabled) : existing.enabled;
    const notes =
      input.notes !== undefined ? input.notes : (existing.notes ?? null);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE shops SET
          handle = ?,
          display_name = ?,
          default_max_item_cap = ?,
          comment_count_cutoff = ?,
          max_price_thb = ?,
          include_keywords_json = ?,
          exclude_keywords_json = ?,
          enabled = ?,
          notes = ?,
          updated_at = ?
         WHERE id = ?`,
      )
      .run(
        handle,
        displayName,
        defaultMaxItemCap,
        commentCountCutoff,
        maxPriceThb,
        JSON.stringify(includeKeywords),
        JSON.stringify(excludeKeywords),
        enabled ? 1 : 0,
        notes,
        now,
        id,
      );

    return this.getShopById(id, true);
  }

  public deleteShop(id: string): boolean {
    const res = this.db.prepare('DELETE FROM shops WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public listShopRules(shopId: string): ShopRule[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM shop_rules WHERE shop_id = ? ORDER BY priority ASC, created_at ASC',
      )
      .all(shopId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRuleRow(r));
  }

  public getShopRule(shopId: string, ruleId: string): ShopRule | null {
    const row = this.db
      .prepare('SELECT * FROM shop_rules WHERE id = ? AND shop_id = ?')
      .get(ruleId, shopId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.mapRuleRow(row);
  }

  public createShopRule(shopId: string, input: CreateShopRuleInput): ShopRule {
    const type: ShopRuleType = input.type ?? input.kind ?? 'regex';
    const name = (input.name ?? '').trim() || 'Custom Rule';
    let pattern = input.pattern ?? '';
    let endDelimiter = input.endDelimiter ?? null;

    if (type === 'delimiter' && !endDelimiter && pattern.includes('|||')) {
      const [startPart, endPart] = pattern.split('|||', 2);
      pattern = startPart;
      endDelimiter = endPart || null;
    }

    const priority = clampInt(input.priority ?? 10, 1, 10_000);
    const enabled = input.enabled ?? true;
    const now = new Date().toISOString();
    const id = `rule_${randomUUID().slice(0, 12)}`;

    this.db
      .prepare(
        `INSERT INTO shop_rules (
          id, shop_id, name, type, pattern, end_delimiter, flags, priority, enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        shopId,
        name,
        type,
        pattern,
        endDelimiter,
        input.flags ?? null,
        priority,
        enabled ? 1 : 0,
        now,
        now,
      );

    return this.getShopRule(shopId, id)!;
  }

  public updateShopRule(
    shopId: string,
    ruleId: string,
    input: UpdateShopRuleInput,
  ): ShopRule | null {
    const existing = this.getShopRule(shopId, ruleId);
    if (!existing) return null;

    const type: ShopRuleType = input.type ?? input.kind ?? existing.type;
    const name =
      input.name !== undefined
        ? input.name.trim() || existing.name
        : existing.name;
    let pattern = input.pattern !== undefined ? input.pattern : existing.pattern;
    let endDelimiter =
      input.endDelimiter !== undefined
        ? input.endDelimiter
        : (existing.endDelimiter ?? null);

    if (type === 'delimiter' && input.pattern !== undefined && input.endDelimiter === undefined) {
      if (pattern.includes('|||')) {
        const [startPart, endPart] = pattern.split('|||', 2);
        pattern = startPart;
        endDelimiter = endPart || null;
      }
    }

    const flags =
      input.flags !== undefined ? input.flags : (existing.flags ?? null);
    const priority =
      input.priority !== undefined
        ? clampInt(input.priority, 1, 10_000)
        : existing.priority;
    const enabled =
      input.enabled !== undefined ? Boolean(input.enabled) : existing.enabled;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE shop_rules SET
          name = ?,
          type = ?,
          pattern = ?,
          end_delimiter = ?,
          flags = ?,
          priority = ?,
          enabled = ?,
          updated_at = ?
         WHERE id = ? AND shop_id = ?`,
      )
      .run(
        name,
        type,
        pattern,
        endDelimiter,
        flags,
        priority,
        enabled ? 1 : 0,
        now,
        ruleId,
        shopId,
      );

    return this.getShopRule(shopId, ruleId);
  }

  public deleteShopRule(shopId: string, ruleId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM shop_rules WHERE id = ? AND shop_id = ?')
      .run(ruleId, shopId);
    return Number(res.changes) > 0;
  }

  private mapShopRow(row: Record<string, unknown>, includeRules: boolean): Shop {
    const id = String(row.id);
    const shop: Shop = {
      id,
      handle: String(row.handle),
      displayName: String(row.display_name),
      defaultMaxItemCap: Number(row.default_max_item_cap),
      commentCountCutoff: Number(row.comment_count_cutoff),
      maxPriceThb:
        row.max_price_thb === null || row.max_price_thb === undefined
          ? null
          : Number(row.max_price_thb),
      includeKeywords: safeParseStringArray(row.include_keywords_json),
      excludeKeywords: safeParseStringArray(row.exclude_keywords_json),
      enabled: Number(row.enabled) === 1,
      notes: row.notes ? String(row.notes) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
    if (includeRules) {
      shop.rules = this.listShopRules(id);
    }
    return shop;
  }

  private mapRuleRow(row: Record<string, unknown>): ShopRule {
    return {
      id: String(row.id),
      shopId: String(row.shop_id),
      name: String(row.name),
      type: (row.type === 'delimiter' ? 'delimiter' : 'regex') as ShopRuleType,
      pattern: String(row.pattern),
      endDelimiter: row.end_delimiter ? String(row.end_delimiter) : null,
      flags: row.flags ? String(row.flags) : null,
      priority: Number(row.priority),
      enabled: Number(row.enabled) === 1,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // -------------------------------------------------------------------------
  // Settings & Secret Vault
  // -------------------------------------------------------------------------

  public getSecretAlertConfig(): SecretAlertConfig {
    return {
      discordWebhookUrl: this.cipher.decrypt(
        this.getRawSetting('secret.discordWebhookUrl'),
      ),
      lineWebhookUrl: this.cipher.decrypt(
        this.getRawSetting('secret.lineWebhookUrl'),
      ),
      lineChannelToken: this.cipher.decrypt(
        this.getRawSetting('secret.lineChannelToken'),
      ),
      lineTargetId: this.cipher.decrypt(
        this.getRawSetting('secret.lineTargetId'),
      ),
    };
  }

  public getPublicSettings(): StoredAppSettings {
    const pollIntervalMs = clampInt(
      Number(this.getRawSetting('pollIntervalMs') ?? 1200),
      200,
      30_000,
    );
    const pollJitterMs = clampInt(
      Number(this.getRawSetting('pollJitterMs') ?? 300),
      0,
      10_000,
    );
    const staggerMinMs = clampInt(
      Number(this.getRawSetting('staggerMinMs') ?? 400),
      50,
      10_000,
    );
    const staggerMaxMs = Math.max(
      staggerMinMs,
      clampInt(Number(this.getRawSetting('staggerMaxMs') ?? 800), 50, 15_000),
    );
    const captionEditWatcherEnabled =
      this.getRawSetting('captionEditWatcherEnabled') !== 'false';
    const captionEditWatchMs = clampInt(
      Number(this.getRawSetting('captionEditWatchMs') ?? 15_000),
      1_000,
      120_000,
    );
    const defaultDropWindowMinutes = clampInt(
      Number(this.getRawSetting('defaultDropWindowMinutes') ?? 10),
      1,
      180,
    );
    const ollamaEnabled = this.getRawSetting('ollamaEnabled') === 'true';
    const ollamaEndpoint =
      this.getRawSetting('ollamaEndpoint') ?? 'http://127.0.0.1:11434';
    const ollamaModel = this.getRawSetting('ollamaModel') ?? 'qwen2.5:3b';
    const ollamaConfidenceThreshold = clampFloat(
      Number(this.getRawSetting('ollamaConfidenceThreshold') ?? 0.6),
      0.1,
      1.0,
    );
    const ollamaTimeoutMs = clampInt(
      Number(this.getRawSetting('ollamaTimeoutMs') ?? 2500),
      300,
      15_000,
    );
    const audioChimeEnabled =
      this.getRawSetting('audioChimeEnabled') !== 'false';
    const osAlertEnabled = this.getRawSetting('osAlertEnabled') !== 'false';

    const secrets = this.getSecretAlertConfig();
    const discordMasked = maskSecretUrl(secrets.discordWebhookUrl);
    const lineMasked = secrets.lineWebhookUrl
      ? maskSecretUrl(secrets.lineWebhookUrl)
      : maskSecretToken(secrets.lineChannelToken);
    const lineConfigured = Boolean(
      secrets.lineWebhookUrl ||
        (secrets.lineChannelToken && secrets.lineTargetId) ||
        secrets.lineChannelToken,
    );

    return {
      pollIntervalMs,
      pollJitterMs,
      staggerMinMs,
      staggerMaxMs,
      captionEditWatcherEnabled,
      captionEditWatchMs,
      captionEditWatcherSec: Math.round(captionEditWatchMs / 1000),
      defaultDropWindowMinutes,
      defaultWindowDurationMin: defaultDropWindowMinutes,
      ollamaEnabled,
      ollamaEndpoint,
      ollamaModel,
      ollamaConfidenceThreshold,
      ollamaTimeoutMs,
      audioChimeEnabled,
      desktopChimeEnabled: audioChimeEnabled,
      osAlertEnabled,
      discordWebhookConfigured: Boolean(secrets.discordWebhookUrl),
      discordWebhookPreview: discordMasked,
      discordWebhookMasked: discordMasked,
      lineWebhookConfigured: lineConfigured,
      lineWebhookPreview: lineMasked,
      lineWebhookMasked: lineMasked,
      lineTargetConfigured: Boolean(secrets.lineTargetId),
    };
  }

  public updateSettings(input: UpdateSettingsInput): StoredAppSettings {
    if (input.pollIntervalMs !== undefined) {
      this.setRawSetting(
        'pollIntervalMs',
        String(clampInt(input.pollIntervalMs, 200, 30_000)),
      );
    }
    if (input.pollJitterMs !== undefined) {
      this.setRawSetting(
        'pollJitterMs',
        String(clampInt(input.pollJitterMs, 0, 10_000)),
      );
    }

    const current = this.getPublicSettings();
    let nextStaggerMin =
      input.staggerMinMs !== undefined
        ? clampInt(input.staggerMinMs, 50, 10_000)
        : current.staggerMinMs;
    let nextStaggerMax =
      input.staggerMaxMs !== undefined
        ? clampInt(input.staggerMaxMs, 50, 15_000)
        : current.staggerMaxMs;
    if (nextStaggerMax < nextStaggerMin) {
      if (input.staggerMinMs !== undefined && input.staggerMaxMs === undefined) {
        nextStaggerMax = nextStaggerMin;
      } else {
        nextStaggerMin = nextStaggerMax;
      }
    }
    if (input.staggerMinMs !== undefined || input.staggerMaxMs !== undefined) {
      this.setRawSetting('staggerMinMs', String(nextStaggerMin));
      this.setRawSetting('staggerMaxMs', String(nextStaggerMax));
    }

    if (input.captionEditWatcherEnabled !== undefined) {
      this.setRawSetting(
        'captionEditWatcherEnabled',
        input.captionEditWatcherEnabled ? 'true' : 'false',
      );
    }
    if (input.captionEditWatchMs !== undefined) {
      this.setRawSetting(
        'captionEditWatchMs',
        String(clampInt(input.captionEditWatchMs, 1_000, 120_000)),
      );
    } else if (input.captionEditWatcherSec !== undefined) {
      this.setRawSetting(
        'captionEditWatchMs',
        String(clampInt(Math.round(input.captionEditWatcherSec * 1000), 1_000, 120_000)),
      );
    }

    const windowMin =
      input.defaultDropWindowMinutes ?? input.defaultWindowDurationMin;
    if (windowMin !== undefined) {
      this.setRawSetting(
        'defaultDropWindowMinutes',
        String(clampInt(windowMin, 1, 180)),
      );
    }

    if (input.ollamaEnabled !== undefined) {
      this.setRawSetting('ollamaEnabled', input.ollamaEnabled ? 'true' : 'false');
    }
    if (input.ollamaEndpoint !== undefined) {
      const ep = input.ollamaEndpoint.trim();
      if (ep) this.setRawSetting('ollamaEndpoint', ep);
    }
    if (input.ollamaModel !== undefined) {
      const model = input.ollamaModel.trim();
      if (model) this.setRawSetting('ollamaModel', model);
    }
    if (input.ollamaConfidenceThreshold !== undefined) {
      this.setRawSetting(
        'ollamaConfidenceThreshold',
        String(clampFloat(input.ollamaConfidenceThreshold, 0.1, 1.0)),
      );
    }
    if (input.ollamaTimeoutMs !== undefined) {
      this.setRawSetting(
        'ollamaTimeoutMs',
        String(clampInt(input.ollamaTimeoutMs, 300, 15_000)),
      );
    }

    const chime = input.audioChimeEnabled ?? input.desktopChimeEnabled;
    if (chime !== undefined) {
      this.setRawSetting('audioChimeEnabled', chime ? 'true' : 'false');
    }
    if (input.osAlertEnabled !== undefined) {
      this.setRawSetting(
        'osAlertEnabled',
        input.osAlertEnabled ? 'true' : 'false',
      );
    }

    // Secrets handling — ignore masked placeholder strings containing "•••"
    if (input.clearDiscordWebhook) {
      this.setRawSetting('secret.discordWebhookUrl', null);
    } else if (input.discordWebhookUrl !== undefined) {
      const val = (input.discordWebhookUrl ?? '').trim();
      if (!val) {
        this.setRawSetting('secret.discordWebhookUrl', null);
      } else if (!val.includes('•••')) {
        this.setRawSetting(
          'secret.discordWebhookUrl',
          this.cipher.encrypt(val),
        );
      }
    }

    if (input.clearLineWebhook) {
      this.setRawSetting('secret.lineWebhookUrl', null);
      this.setRawSetting('secret.lineChannelToken', null);
      this.setRawSetting('secret.lineTargetId', null);
    } else {
      if (input.lineWebhookUrl !== undefined) {
        const val = (input.lineWebhookUrl ?? '').trim();
        if (!val) {
          this.setRawSetting('secret.lineWebhookUrl', null);
        } else if (!val.includes('•••')) {
          this.setRawSetting('secret.lineWebhookUrl', this.cipher.encrypt(val));
        }
      }
      if (input.lineChannelToken !== undefined) {
        const val = (input.lineChannelToken ?? '').trim();
        if (!val) {
          this.setRawSetting('secret.lineChannelToken', null);
        } else if (!val.includes('•••')) {
          this.setRawSetting(
            'secret.lineChannelToken',
            this.cipher.encrypt(val),
          );
        }
      }
      if (input.lineTargetId !== undefined) {
        const val = (input.lineTargetId ?? '').trim();
        if (!val) {
          this.setRawSetting('secret.lineTargetId', null);
        } else if (!val.includes('•••')) {
          this.setRawSetting('secret.lineTargetId', this.cipher.encrypt(val));
        }
      }
    }

    return this.getPublicSettings();
  }

  // -------------------------------------------------------------------------
  // Drop Runs & Detected Posts
  // -------------------------------------------------------------------------

  public createDropRun(input: CreateDropRunInput): ExtendedDropRunSummary {
    const id = input.id ?? `run_${randomUUID().slice(0, 12)}`;
    this.db
      .prepare(
        `INSERT INTO drop_runs (
          id, shop_id, shop_handle, started_at, ended_at,
          dry_run_mode, unlimited_mode, max_item_cap, final_state,
          disarm_reason, halt_reason, baseline_count,
          detected_count, sent_count, skipped_count, failed_count
        ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, NULL, 0, 0, 0, 0, 0)`,
      )
      .run(
        id,
        input.shopId,
        input.shopHandle,
        input.startedAt,
        input.dryRunMode ? 1 : 0,
        input.unlimitedMode ? 1 : 0,
        input.maxItemCap,
        input.state,
      );

    return this.getDropRunSummary(id)!;
  }

  public updateDropRun(id: string, input: UpdateDropRunInput): void {
    const existing = this.db
      .prepare('SELECT * FROM drop_runs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) return;

    this.db
      .prepare(
        `UPDATE drop_runs SET
          ended_at = ?,
          dry_run_mode = ?,
          unlimited_mode = ?,
          max_item_cap = ?,
          final_state = ?,
          disarm_reason = ?,
          halt_reason = ?,
          baseline_count = ?,
          detected_count = ?,
          sent_count = ?,
          skipped_count = ?,
          failed_count = ?
         WHERE id = ?`,
      )
      .run(
        input.endedAt !== undefined ? input.endedAt : (existing.ended_at as string | null),
        input.dryRunMode !== undefined
          ? input.dryRunMode
            ? 1
            : 0
          : Number(existing.dry_run_mode),
        input.unlimitedMode !== undefined
          ? input.unlimitedMode
            ? 1
            : 0
          : Number(existing.unlimited_mode),
        input.maxItemCap !== undefined
          ? input.maxItemCap
          : Number(existing.max_item_cap),
        input.finalState ?? String(existing.final_state),
        input.disarmReason !== undefined
          ? input.disarmReason
          : (existing.disarm_reason as string | null),
        input.haltReason !== undefined
          ? input.haltReason
          : (existing.halt_reason as string | null),
        input.baselineCount !== undefined
          ? input.baselineCount
          : Number(existing.baseline_count),
        input.detectedCount !== undefined
          ? input.detectedCount
          : Number(existing.detected_count),
        input.sentCount !== undefined
          ? input.sentCount
          : Number(existing.sent_count),
        input.skippedCount !== undefined
          ? input.skippedCount
          : Number(existing.skipped_count),
        input.failedCount !== undefined
          ? input.failedCount
          : Number(existing.failed_count),
        id,
      );
  }

  public getDropRunSummary(id: string): ExtendedDropRunSummary | null {
    const row = this.db
      .prepare('SELECT * FROM drop_runs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.mapDropRunRow(row);
  }

  public listDropRuns(limit = 50): ExtendedDropRunSummary[] {
    const rows = this.db
      .prepare('SELECT * FROM drop_runs ORDER BY started_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapDropRunRow(r));
  }

  public upsertDetectedPost(record: DetectedPostRecord): void {
    if (!record.runId) return;
    this.db
      .prepare(
        `INSERT INTO detected_posts (
          id, run_id, shop_id, post_pk, shortcode, permalink, thumbnail_url,
          caption, taken_at, comment_count, first_seen_at, last_checked_at,
          watch_until, extraction_json, policy_json, outcome,
          comment_method, comment_latency_ms, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id, post_pk) DO UPDATE SET
          caption = excluded.caption,
          comment_count = excluded.comment_count,
          last_checked_at = excluded.last_checked_at,
          watch_until = excluded.watch_until,
          extraction_json = excluded.extraction_json,
          policy_json = excluded.policy_json,
          outcome = excluded.outcome,
          comment_method = excluded.comment_method,
          comment_latency_ms = excluded.comment_latency_ms,
          error_message = excluded.error_message`,
      )
      .run(
        record.id,
        record.runId,
        record.shopId,
        record.postPk,
        record.shortcode,
        record.permalink,
        record.thumbnailUrl,
        record.caption,
        record.takenAt,
        record.commentCount,
        record.firstSeenAt,
        record.lastCheckedAt,
        record.watchUntil,
        JSON.stringify(record.extraction),
        JSON.stringify(record.policy),
        record.outcome,
        record.commentMethod,
        record.commentLatencyMs,
        record.errorMessage,
      );
  }

  public listDetectedPostsForRun(runId: string): DetectedPostRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM detected_posts WHERE run_id = ? ORDER BY first_seen_at DESC',
      )
      .all(runId) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      runId: String(row.run_id),
      shopId: String(row.shop_id),
      postPk: String(row.post_pk),
      shortcode: String(row.shortcode),
      permalink: String(row.permalink),
      thumbnailUrl: row.thumbnail_url ? String(row.thumbnail_url) : null,
      caption: String(row.caption),
      takenAt: String(row.taken_at),
      commentCount: Number(row.comment_count),
      firstSeenAt: String(row.first_seen_at),
      lastCheckedAt: String(row.last_checked_at),
      watchUntil: row.watch_until ? String(row.watch_until) : null,
      extraction: JSON.parse(String(row.extraction_json)) as ExtractionResult,
      policy: JSON.parse(String(row.policy_json)) as PolicyDecision,
      outcome: String(row.outcome) as CommentOutcome,
      commentMethod: (row.comment_method
        ? String(row.comment_method)
        : null) as CommentMethod,
      commentLatencyMs:
        row.comment_latency_ms === null || row.comment_latency_ms === undefined
          ? null
          : Number(row.comment_latency_ms),
      errorMessage: row.error_message ? String(row.error_message) : null,
    }));
  }

  private mapDropRunRow(row: Record<string, unknown>): ExtendedDropRunSummary {
    const finalState = String(row.final_state) as DropState;
    const dryRunMode = Number(row.dry_run_mode) === 1;
    return {
      id: String(row.id),
      shopId: String(row.shop_id),
      shopHandle: String(row.shop_handle),
      startedAt: String(row.started_at),
      endedAt: row.ended_at ? String(row.ended_at) : null,
      dryRunMode,
      dryRun: dryRunMode,
      unlimitedMode: Number(row.unlimited_mode) === 1,
      maxItemCap: Number(row.max_item_cap),
      finalState,
      state: finalState,
      disarmReason: row.disarm_reason ? String(row.disarm_reason) : null,
      haltReason: row.halt_reason ? String(row.halt_reason) : null,
      baselineCount: Number(row.baseline_count),
      detectedCount: Number(row.detected_count),
      sentCount: Number(row.sent_count),
      skippedCount: Number(row.skipped_count),
      failedCount: Number(row.failed_count),
    };
  }

  // -------------------------------------------------------------------------
  // Strict (shop_id, post_pk) Deduplication via comment_attempts
  // -------------------------------------------------------------------------

  public hasCommented(shopId: string, postPk: string): boolean {
    const row = this.db
      .prepare(
        'SELECT id FROM comment_attempts WHERE shop_id = ? AND post_pk = ? LIMIT 1',
      )
      .get(shopId, postPk) as { id: string } | undefined;
    return Boolean(row);
  }

  /**
   * Atomically claims (shop_id, post_pk) in SQLite via UNIQUE(shop_id, post_pk).
   * Returns attempt id if newly claimed, or null if already claimed/commented.
   */
  public claimCommentAttempt(params: {
    runId: string | null;
    shopId: string;
    postPk: string;
    shortcode: string;
    code: string;
    nowIso: string;
  }): string | null {
    const id = `att_${randomUUID().slice(0, 12)}`;
    try {
      this.db
        .prepare(
          `INSERT INTO comment_attempts (
            id, run_id, shop_id, post_pk, shortcode, code,
            status, method, latency_ms, error_message, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'claimed', NULL, NULL, NULL, ?, ?)`,
        )
        .run(
          id,
          params.runId,
          params.shopId,
          params.postPk,
          params.shortcode,
          params.code,
          params.nowIso,
          params.nowIso,
        );
      return id;
    } catch (err) {
      if (
        err instanceof Error &&
        /UNIQUE constraint failed/i.test(err.message)
      ) {
        return null;
      }
      throw err;
    }
  }

  public finalizeCommentAttempt(params: {
    attemptId: string;
    status: 'sent' | 'failed' | 'halted';
    method?: 'web_api' | 'dom_fallback' | null;
    latencyMs?: number | null;
    errorMessage?: string | null;
    nowIso: string;
  }): void {
    this.db
      .prepare(
        `UPDATE comment_attempts SET
          status = ?,
          method = ?,
          latency_ms = ?,
          error_message = ?,
          updated_at = ?
         WHERE id = ?`,
      )
      .run(
        params.status,
        params.method ?? null,
        params.latencyMs ?? null,
        params.errorMessage ?? null,
        params.nowIso,
        params.attemptId,
      );
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampFloat(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function safeParseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    return [];
  }
}

function sanitizeKeywordList(list?: string[]): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const trimmed = String(item ?? '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

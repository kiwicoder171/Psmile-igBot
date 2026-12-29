import type {
  BuyerSessionStatus,
  DetectedPostRecord,
  DropStatus,
  ExtractionResult,
  GoldenFixture,
  PolicyDecision,
  SafetyHaltSignal,
  Shop,
  ShopRule,
} from '@psmile/core';
import type {
  ExtendedDropRunSummary,
  StoredAppSettings,
} from './db/database.js';

/**
 * Serializes domain objects so every HTTP and SSE payload satisfies BOTH
 * `@psmile/core` canonical field names and `web/` cockpit UI field aliases,
 * while strictly guaranteeing zero raw secret exposure.
 */

export function serializeShopRule(rule: ShopRule) {
  return {
    id: rule.id,
    shopId: rule.shopId,
    name: rule.name,
    type: rule.type,
    kind: rule.type,
    pattern: rule.pattern,
    endDelimiter: rule.endDelimiter ?? null,
    flags: rule.flags ?? null,
    priority: rule.priority,
    enabled: rule.enabled,
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  };
}

export function serializeShop(shop: Shop) {
  return {
    id: shop.id,
    handle: shop.handle,
    displayName: shop.displayName,
    defaultMaxItemCap: shop.defaultMaxItemCap,
    commentCountCutoff: shop.commentCountCutoff,
    maxPriceThb: shop.maxPriceThb,
    includeKeywords: shop.includeKeywords,
    excludeKeywords: shop.excludeKeywords,
    enabled: shop.enabled,
    notes: shop.notes ?? null,
    createdAt: shop.createdAt,
    updatedAt: shop.updatedAt,
    rules: (shop.rules ?? []).map(serializeShopRule),
  };
}

export function serializeSession(session: BuyerSessionStatus) {
  return {
    state: session.state,
    username: session.username,
    browserOpen: session.browserOpen,
    lastCheckedAt: session.lastCheckedAt,
    checkedAt: session.lastCheckedAt,
    message: session.message,
  };
}

export function serializeExtraction(extraction: ExtractionResult) {
  return {
    ...extraction,
    reason: extraction.reason ?? '',
    normalizedText: extraction.normalizedText,
    normalizedCaption: extraction.normalizedText,
  };
}

export function serializePolicy(policy: PolicyDecision) {
  return {
    eligible: policy.eligible,
    skipReason: policy.skipReason,
    reason: policy.skipReason,
    detail: policy.detail,
  };
}

export function serializeSafetyHalt(signal: SafetyHaltSignal | null) {
  if (!signal) return null;
  return {
    reason: signal.reason,
    code: signal.reason,
    source: signal.reason,
    message: signal.message,
    statusCode: signal.statusCode,
    httpStatus: signal.statusCode,
    detectedAt: signal.detectedAt,
    triggeredAt: signal.detectedAt,
    url: signal.url ?? null,
  };
}

export function serializeDetectedPost(post: DetectedPostRecord) {
  const uiOutcome =
    post.outcome === 'dry_run' ? 'dry_run_sent' : post.outcome;
  const watchingUntilMs = post.watchUntil ? Date.parse(post.watchUntil) : null;

  return {
    id: post.id,
    runId: post.runId,
    shopId: post.shopId,
    postPk: post.postPk,
    shortcode: post.shortcode,
    permalink: post.permalink,
    thumbnailUrl: post.thumbnailUrl,
    caption: post.caption,
    takenAt: post.takenAt,
    commentCount: post.commentCount,
    firstSeenAt: post.firstSeenAt,
    detectedAt: post.firstSeenAt,
    lastCheckedAt: post.lastCheckedAt,
    watchUntil: post.watchUntil,
    watchingUntil:
      watchingUntilMs !== null && Number.isFinite(watchingUntilMs)
        ? watchingUntilMs
        : null,
    extraction: serializeExtraction(post.extraction),
    policy: serializePolicy(post.policy),
    outcome: uiOutcome,
    rawOutcome: post.outcome,
    skipReason: post.policy.skipReason,
    commentMethod: post.commentMethod,
    commentLatencyMs: post.commentLatencyMs,
    errorMessage: post.errorMessage,
  };
}

export function serializeDropStatus(
  status: DropStatus,
  pollIntervalMs?: number,
) {
  const targetTimeMs = status.scheduledStartAt
    ? Date.parse(status.scheduledStartAt)
    : null;
  const windowEndsAtMs = status.windowEndsAt
    ? Date.parse(status.windowEndsAt)
    : null;
  const windowDurationMin = Math.max(
    1,
    Math.round(status.windowDurationMs / 60_000),
  );

  return {
    state: status.state,
    runId: status.runId,
    shopId: status.shopId,
    shopHandle: status.shopHandle,
    scheduledStartAt: status.scheduledStartAt,
    targetTimeMs:
      targetTimeMs !== null && Number.isFinite(targetTimeMs)
        ? targetTimeMs
        : null,
    windowDurationMs: status.windowDurationMs,
    windowDurationMin,
    windowEndsAt: status.windowEndsAt,
    windowEndsAtMs:
      windowEndsAtMs !== null && Number.isFinite(windowEndsAtMs)
        ? windowEndsAtMs
        : null,
    dryRunMode: status.dryRunMode,
    dryRun: status.dryRunMode,
    unlimitedMode: status.unlimitedMode,
    maxItemCap: status.maxItemCap,
    baselineCount: status.baselineCount,
    detectedCount: status.detectedCount,
    queuedCount: status.queuedCount,
    watchingCount: status.watchingCount,
    sentCount: status.sentCount,
    skippedCount: status.skippedCount,
    failedCount: status.failedCount,
    lastPollAt: status.lastPollAt,
    nextPollAt: status.nextPollAt,
    pollIntervalMs: pollIntervalMs ?? 1200,
    haltSignal: serializeSafetyHalt(status.haltSignal),
    disarmReason: status.disarmReason,
  };
}

export function serializeDropRunSummary(run: ExtendedDropRunSummary) {
  return {
    id: run.id,
    shopId: run.shopId,
    shopHandle: run.shopHandle,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    dryRunMode: run.dryRunMode,
    dryRun: run.dryRunMode,
    unlimitedMode: run.unlimitedMode,
    maxItemCap: run.maxItemCap,
    finalState: run.finalState,
    state: run.finalState,
    disarmReason: run.disarmReason,
    haltReason: run.haltReason,
    baselineCount: run.baselineCount,
    detectedCount: run.detectedCount,
    sentCount: run.sentCount,
    skippedCount: run.skippedCount,
    failedCount: run.failedCount,
  };
}

export function serializeSettings(settings: StoredAppSettings) {
  // Strictly allowlisted public keys — never spreads or exposes any secret field
  return {
    pollIntervalMs: settings.pollIntervalMs,
    pollJitterMs: settings.pollJitterMs,
    staggerMinMs: settings.staggerMinMs,
    staggerMaxMs: settings.staggerMaxMs,
    captionEditWatcherEnabled: settings.captionEditWatcherEnabled,
    captionEditWatchMs: settings.captionEditWatchMs,
    captionEditWatcherSec: settings.captionEditWatcherSec,
    defaultDropWindowMinutes: settings.defaultDropWindowMinutes,
    defaultWindowDurationMin: settings.defaultWindowDurationMin,
    ollamaEnabled: settings.ollamaEnabled,
    ollamaEndpoint: settings.ollamaEndpoint,
    ollamaModel: settings.ollamaModel,
    ollamaConfidenceThreshold: settings.ollamaConfidenceThreshold,
    ollamaTimeoutMs: settings.ollamaTimeoutMs,
    audioChimeEnabled: settings.audioChimeEnabled,
    desktopChimeEnabled: settings.desktopChimeEnabled,
    osAlertEnabled: settings.osAlertEnabled,
    discordWebhookConfigured: settings.discordWebhookConfigured,
    discordWebhookPreview: settings.discordWebhookPreview,
    discordWebhookMasked: settings.discordWebhookMasked,
    lineWebhookConfigured: settings.lineWebhookConfigured,
    lineWebhookPreview: settings.lineWebhookPreview,
    lineWebhookMasked: settings.lineWebhookMasked,
    lineTargetConfigured: settings.lineTargetConfigured,
  };
}

export function serializeFixture(fixture: GoldenFixture) {
  return {
    id: fixture.id,
    label: fixture.label,
    shopHandle: fixture.shopHandle,
    caption: fixture.caption,
    commentCount: fixture.commentCount,
    expectedIsDropPost: fixture.expectedIsDropPost,
    expectedCode: fixture.expectedCode,
    expectedIsSold: fixture.expectedIsSold,
    expectedSold: fixture.expectedIsSold,
    expectedPriceThb: fixture.expectedPriceThb,
    description: fixture.description,
    notes: fixture.description,
  };
}

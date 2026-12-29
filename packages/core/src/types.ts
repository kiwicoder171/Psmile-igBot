export type ShopRuleType = 'regex' | 'delimiter';

export interface ShopRule {
  id: string;
  shopId: string;
  name: string;
  type: ShopRuleType;
  pattern: string;
  endDelimiter?: string | null;
  flags?: string | null;
  priority: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Shop {
  id: string;
  handle: string;
  displayName: string;
  defaultMaxItemCap: number;
  commentCountCutoff: number;
  maxPriceThb: number | null;
  includeKeywords: string[];
  excludeKeywords: string[];
  enabled: boolean;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
  rules?: ShopRule[];
}

export type ExtractionStage =
  | 'custom_rule'
  | 'builtin_rule'
  | 'structural_fallback'
  | 'ollama_fallback'
  | 'rejected'
  | 'none';

export interface ExtractionResult {
  isDropPost: boolean;
  code: string | null;
  confidence: number;
  stage: ExtractionStage;
  matchedRule: string | null;
  normalizedText: string;
  priceThb: number | null;
  isSold: boolean;
  reason: string | null;
  durationMs: number;
  rawMatch?: string | null;
}

export interface PostSnapshot {
  pk: string;
  shortcode: string;
  caption: string;
  thumbnailUrl: string | null;
  permalink: string;
  takenAt: string;
  commentCount: number;
}

export type BuyerSessionState =
  | 'logged_out'
  | 'logged_in'
  | 'checkpoint_required'
  | 'unknown';

export interface BuyerSessionStatus {
  state: BuyerSessionState;
  username: string | null;
  browserOpen: boolean;
  lastCheckedAt: string | null;
  message: string | null;
}

export type DropState =
  | 'IDLE'
  | 'SCHEDULED'
  | 'PRE_WARM'
  | 'ARMED_BURST'
  | 'DISARMED'
  | 'SAFETY_HALT';

export type PolicySkipReason =
  | 'not_drop_post'
  | 'sold'
  | 'already_commented'
  | 'comment_cutoff'
  | 'price_above_ceiling'
  | 'keyword_missing'
  | 'keyword_excluded'
  | 'cap_reached';

export interface PolicyDecision {
  eligible: boolean;
  skipReason: PolicySkipReason | null;
  detail: string | null;
}

export type SafetyHaltReason =
  | 'rate_limit_429'
  | 'auth_lost'
  | 'login_redirect'
  | 'checkpoint_required'
  | 'kill_switch'
  | 'network_error';

export interface SafetyHaltSignal {
  reason: SafetyHaltReason;
  statusCode: number | null;
  message: string;
  detectedAt: string;
  url?: string | null;
}

export type CommentOutcome =
  | 'pending'
  | 'queued'
  | 'watching_caption'
  | 'sent'
  | 'dry_run'
  | 'skipped'
  | 'failed'
  | 'cancelled';

export type CommentMethod = 'web_api' | 'dom_fallback' | 'dry_run' | null;

export interface DetectedPostRecord {
  id: string;
  runId: string | null;
  shopId: string;
  postPk: string;
  shortcode: string;
  permalink: string;
  thumbnailUrl: string | null;
  caption: string;
  takenAt: string;
  commentCount: number;
  firstSeenAt: string;
  lastCheckedAt: string;
  watchUntil: string | null;
  extraction: ExtractionResult;
  policy: PolicyDecision;
  outcome: CommentOutcome;
  commentMethod: CommentMethod;
  commentLatencyMs: number | null;
  errorMessage: string | null;
}

export interface DropStatus {
  state: DropState;
  runId: string | null;
  shopId: string | null;
  shopHandle: string | null;
  scheduledStartAt: string | null;
  windowDurationMs: number;
  windowEndsAt: string | null;
  dryRunMode: boolean;
  unlimitedMode: boolean;
  maxItemCap: number;
  baselineCount: number;
  detectedCount: number;
  queuedCount: number;
  watchingCount: number;
  sentCount: number;
  skippedCount: number;
  failedCount: number;
  lastPollAt: string | null;
  nextPollAt: string | null;
  haltSignal: SafetyHaltSignal | null;
  disarmReason: string | null;
}

export interface DropRunSummary {
  id: string;
  shopId: string;
  shopHandle: string;
  startedAt: string;
  endedAt: string | null;
  dryRunMode: boolean;
  unlimitedMode: boolean;
  maxItemCap: number;
  finalState: DropState;
  disarmReason: string | null;
  detectedCount: number;
  sentCount: number;
  skippedCount: number;
  failedCount: number;
}

export interface AppSettings {
  pollIntervalMs: number;
  pollJitterMs: number;
  staggerMinMs: number;
  staggerMaxMs: number;
  captionEditWatcherEnabled: boolean;
  captionEditWatchMs: number;
  defaultDropWindowMinutes: number;
  ollamaEnabled: boolean;
  ollamaEndpoint: string;
  ollamaModel: string;
  ollamaConfidenceThreshold: number;
  audioChimeEnabled: boolean;
  osAlertEnabled: boolean;
  discordWebhookConfigured: boolean;
  discordWebhookPreview: string | null;
  lineWebhookConfigured: boolean;
  lineWebhookPreview: string | null;
}

export type AlertEventType =
  | 'drop_armed'
  | 'comment_sent'
  | 'dry_run_match'
  | 'safety_halt'
  | 'drop_disarmed'
  | 'test_alert';

export interface AlertPayload {
  type: AlertEventType;
  title: string;
  message: string;
  severity: 'info' | 'success' | 'warning' | 'critical';
  timestamp: string;
  shopHandle?: string | null;
  postShortcode?: string | null;
  code?: string | null;
  permalink?: string | null;
  latencyMs?: number | null;
  haltReason?: SafetyHaltReason | null;
}

export interface GoldenFixture {
  id: string;
  label: string;
  shopHandle: string;
  caption: string;
  commentCount: number;
  expectedIsDropPost: boolean;
  expectedCode: string | null;
  expectedIsSold: boolean;
  expectedPriceThb: number | null;
  description: string;
}

export interface RegexValidationResult {
  valid: boolean;
  error?: string;
}

export interface OllamaFallbackOptions {
  enabled: boolean;
  endpoint: string;
  model: string;
  confidenceThreshold?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface ExtractOptions {
  shopRules?: ShopRule[];
  ollama?: OllamaFallbackOptions;
}

export interface PolicyInput {
  extraction: ExtractionResult;
  shop: Pick<
    Shop,
    'commentCountCutoff' | 'maxPriceThb' | 'includeKeywords' | 'excludeKeywords'
  >;
  caption: string;
  commentCount: number;
  alreadyCommented: boolean;
  sentCount: number;
  maxItemCap: number;
  unlimitedMode: boolean;
}

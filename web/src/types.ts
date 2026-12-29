export type ThemeMode = 'light' | 'dark';

export type NavDestination = 'cockpit' | 'shops' | 'tester' | 'settings';

export type DropState =
  | 'IDLE'
  | 'SCHEDULED'
  | 'PRE_WARM'
  | 'ARMED_BURST'
  | 'DISARMED'
  | 'SAFETY_HALT';

export type BuyerSessionState =
  | 'logged_in'
  | 'logged_out'
  | 'checkpoint_required'
  | 'unknown';

export interface BuyerSessionStatus {
  state: BuyerSessionState;
  username?: string | null;
  browserOpen?: boolean;
  lastCheckedAt?: string | null;
  checkedAt?: string | null;
  message?: string | null;
}

export type ShopRuleType = 'regex' | 'delimiter';

export interface ShopRule {
  id: string;
  shopId: string;
  name: string;
  type: ShopRuleType;
  kind?: ShopRuleType;
  pattern: string;
  endDelimiter?: string | null;
  flags?: string | null;
  priority: number;
  enabled: boolean;
  createdAt?: string;
  updatedAt?: string;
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
  enabled?: boolean;
  notes?: string | null;
  rules?: ShopRule[];
  createdAt?: string;
  updatedAt?: string;
}

export type ExtractionStage =
  | 'custom_rule'
  | 'builtin_rule'
  | 'structural_fallback'
  | 'structural'
  | 'ollama_fallback'
  | 'ollama'
  | 'rejected'
  | 'none';

export interface ExtractionResult {
  isDropPost: boolean;
  code: string | null;
  confidence: number;
  stage: ExtractionStage;
  matchedRule: string | null;
  normalizedText?: string;
  normalizedCaption?: string;
  priceThb: number | null;
  isSold: boolean;
  reason: string | null;
  durationMs: number;
  rawMatch?: string | null;
}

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
  skipReason?: PolicySkipReason | null;
  reason?: PolicySkipReason | string | null;
  detail?: string | null;
}

export type PostActionOutcome =
  | 'pending'
  | 'watching_caption'
  | 'queued'
  | 'sent'
  | 'dry_run'
  | 'dry_run_sent'
  | 'skipped'
  | 'failed'
  | 'cancelled';

export type CommentMethod = 'web_api' | 'dom_fallback' | 'dry_run' | null;

export interface DetectedPostRecord {
  id?: string;
  runId?: string | null;
  shopId?: string;
  postPk: string;
  shortcode: string;
  permalink?: string;
  caption: string;
  thumbnailUrl?: string | null;
  takenAt?: number | string | null;
  commentCount: number;
  firstSeenAt?: string;
  lastCheckedAt?: string;
  detectedAt?: string;
  watchUntil?: string | null;
  extraction: ExtractionResult;
  policy?: PolicyDecision | null;
  outcome: PostActionOutcome;
  skipReason?: string | null;
  commentMethod?: CommentMethod;
  commentLatencyMs?: number | null;
  errorMessage?: string | null;
}

export interface SafetyHaltSignal {
  reason: string;
  statusCode?: number | null;
  httpStatus?: number | null;
  message?: string;
  detectedAt?: string;
  triggeredAt?: string;
  url?: string | null;
}

export interface DropStatus {
  state: DropState;
  runId?: string | null;
  shopId?: string | null;
  shopHandle?: string | null;
  scheduledStartAt?: string | null;
  targetTimeMs?: number | null;
  windowDurationMs?: number;
  windowDurationMin?: number;
  windowEndsAt?: string | null;
  windowEndsAtMs?: number | null;
  dryRunMode: boolean;
  dryRun: boolean;
  maxItemCap: number;
  unlimitedMode: boolean;
  baselineCount?: number;
  detectedCount: number;
  queuedCount: number;
  watchingCount?: number;
  sentCount: number;
  skippedCount?: number;
  failedCount?: number;
  haltSignal?: SafetyHaltSignal | null;
  disarmReason?: string | null;
  lastPollAt?: string | null;
  nextPollAt?: string | null;
  pollIntervalMs?: number;
}

export interface DropRunSummary {
  id: string;
  shopId: string;
  shopHandle?: string;
  finalState?: DropState | string;
  state?: DropState | string;
  startedAt: string;
  endedAt?: string | null;
  dryRunMode?: boolean;
  dryRun?: boolean;
  maxItemCap: number;
  unlimitedMode: boolean;
  detectedCount: number;
  sentCount: number;
  skippedCount?: number;
  failedCount?: number;
  disarmReason?: string | null;
  haltReason?: string | null;
}

export interface DropRunDetail {
  run: DropRunSummary;
  posts: DetectedPostRecord[];
}

export interface AppSettings {
  pollIntervalMs: number;
  pollJitterMs: number;
  staggerMinMs: number;
  staggerMaxMs: number;
  captionEditWatcherEnabled: boolean;
  captionEditWatchMs?: number;
  captionEditWatcherSec: number;
  defaultDropWindowMinutes?: number;
  defaultWindowDurationMin: number;
  ollamaEnabled: boolean;
  ollamaEndpoint: string;
  ollamaModel: string;
  ollamaConfidenceThreshold?: number;
  ollamaTimeoutMs?: number;
  audioChimeEnabled?: boolean;
  osAlertEnabled?: boolean;
  desktopChimeEnabled: boolean;
  discordWebhookConfigured: boolean;
  discordWebhookPreview?: string | null;
  discordWebhookMasked?: string | null;
  lineWebhookConfigured: boolean;
  lineWebhookPreview?: string | null;
  lineWebhookMasked?: string | null;
  lineTargetConfigured?: boolean;
}

export interface GoldenFixture {
  id: string;
  label: string;
  shopHandle?: string;
  caption: string;
  commentCount?: number;
  expectedCode: string | null;
  expectedIsDropPost: boolean;
  expectedIsSold?: boolean;
  expectedPriceThb?: number | null;
  description?: string;
}

export interface ExtractorTestResponse {
  extraction: ExtractionResult;
  policy?: PolicyDecision | null;
  normalizedText?: string;
  normalizedCaption?: string;
}

export interface InspectPostPreview {
  pk: string;
  shortcode: string;
  permalink?: string;
  caption: string;
  thumbnailUrl?: string | null;
  takenAt?: number | string | null;
  commentCount: number;
  extraction: ExtractionResult;
  policy: PolicyDecision;
}

export interface InspectShopResponse {
  shopId: string;
  shopHandle: string;
  fetchedAt: string;
  posts: InspectPostPreview[];
}

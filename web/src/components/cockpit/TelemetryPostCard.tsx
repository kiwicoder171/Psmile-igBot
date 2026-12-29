import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  ImageOff,
  MessageSquare,
  Send,
  SkipForward,
  XCircle,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import {
  formatOutcomeLabel,
  formatSkipReason,
  formatThb,
  formatTimeShort,
} from '../../lib/format';
import type { DetectedPostRecord } from '../../types';
import { Badge } from '../ui/Badge';

interface TelemetryPostCardProps {
  post: DetectedPostRecord;
  commentCutoff?: number;
}

export function TelemetryPostCard({ post, commentCutoff }: TelemetryPostCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const isSent = post.outcome === 'sent';
  const isDryRun = post.outcome === 'dry_run' || post.outcome === 'dry_run_sent';
  const isWatching = post.outcome === 'watching_caption';
  const isQueued = post.outcome === 'queued' || post.outcome === 'pending';
  const isSkipped = post.outcome === 'skipped';
  const isFailed = post.outcome === 'failed' || post.outcome === 'cancelled';

  const outcomeVariant = isSent
    ? 'armed'
    : isDryRun
      ? 'warn'
      : isWatching
        ? 'info'
        : isQueued
          ? 'neutral'
          : isFailed
            ? 'danger'
            : 'neutral';

  const methodLabel =
    post.commentMethod === 'web_api'
      ? 'Web API'
      : post.commentMethod === 'dom_fallback'
        ? 'DOM Fallback'
        : post.commentMethod === 'dry_run'
          ? 'Dry-Run'
          : null;

  const skipText =
    isSkipped || post.policy?.eligible === false
      ? formatSkipReason(
          post.skipReason ?? post.policy?.skipReason ?? post.policy?.reason,
          commentCutoff,
        )
      : null;

  return (
    <article
      className={cn(
        'flex gap-3 rounded-[10px] border bg-[var(--bg-surface)] p-3',
        isSent
          ? 'border-[var(--accent-armed-border)]'
          : isDryRun
            ? 'border-[var(--accent-warn-border)]'
            : isWatching
              ? 'border-[var(--accent-info-border)]'
              : isFailed
                ? 'border-[var(--accent-danger-border)]'
                : 'border-[var(--border-hairline)]',
      )}
    >
      {/* Thumbnail or clean monochrome fallback */}
      <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] flex items-center justify-center">
        {post.thumbnailUrl && !imgFailed ? (
          <img
            src={post.thumbnailUrl}
            alt={`Post ${post.shortcode}`}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <ImageOff className="h-5 w-5 text-[var(--text-muted)]" />
        )}
      </div>

      {/* Main Content */}
      <div className="min-w-0 flex-1 space-y-1.5">
        {/* Top metadata row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <Badge variant={outcomeVariant}>
              {isSent ? <CheckCircle2 className="h-3 w-3" /> : null}
              {isDryRun ? <Send className="h-3 w-3" /> : null}
              {isWatching ? <Eye className="h-3 w-3" /> : null}
              {isQueued ? <Clock className="h-3 w-3" /> : null}
              {isSkipped ? <SkipForward className="h-3 w-3" /> : null}
              {isFailed ? <XCircle className="h-3 w-3" /> : null}
              <span>{formatOutcomeLabel(post.outcome)}</span>
            </Badge>

            {post.extraction.code ? (
              <span
                className={cn(
                  'inline-flex items-center rounded-[6px] border px-2 py-0.5 text-[12.5px] font-semibold thai-text',
                  isSent
                    ? 'border-[var(--accent-armed-border)] bg-[var(--accent-armed-soft)] text-[var(--accent-armed)]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)]',
                )}
              >
                {post.extraction.code}
              </span>
            ) : (
              <span className="text-[12px] text-[var(--text-muted)]">No code</span>
            )}

            {methodLabel ? <Badge variant="neutral">{methodLabel}</Badge> : null}

            {post.extraction.priceThb !== null && post.extraction.priceThb !== undefined ? (
              <span className="font-mono-tabular text-[12px] text-[var(--text-secondary)]">
                {formatThb(post.extraction.priceThb)}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 font-mono-tabular text-[11.5px] text-[var(--text-muted)] shrink-0">
            <span title="Extraction latency">
              ext {post.extraction.durationMs.toFixed(1)}ms
            </span>
            {post.commentLatencyMs !== null && post.commentLatencyMs !== undefined ? (
              <span
                title="Reservation Comment dispatch latency"
                className="text-[var(--text-secondary)] font-medium"
              >
                cf {Math.round(post.commentLatencyMs)}ms
              </span>
            ) : null}
            <span>{formatTimeShort(post.firstSeenAt ?? post.detectedAt)}</span>
          </div>
        </div>

        {/* Caption preview */}
        <p className="thai-text line-clamp-2 text-[12.5px] text-[var(--text-secondary)]">
          {post.caption || '(Empty caption)'}
        </p>

        {/* Bottom detail row: skip reason / error / comments / shortcode */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <div className="flex flex-wrap items-center gap-2 text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1 font-mono-tabular">
              <MessageSquare className="h-3 w-3" />
              {post.commentCount}
            </span>
            <span className="font-mono">{post.shortcode || post.postPk}</span>
            {post.extraction.matchedRule ? (
              <span className="truncate max-w-[200px]">
                rule: {post.extraction.matchedRule}
              </span>
            ) : null}
          </div>

          {skipText ? (
            <span className="font-medium text-[var(--accent-warn)]">{skipText}</span>
          ) : post.errorMessage ? (
            <span className="font-medium text-[var(--accent-danger)]">
              {post.errorMessage}
            </span>
          ) : isWatching ? (
            <span className="font-medium text-[var(--accent-info)]">
              Re-checking caption edits for 15s...
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
}

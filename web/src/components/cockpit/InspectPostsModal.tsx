import { useState } from 'react';
import { CheckCircle2, ImageOff, MessageSquare, SkipForward } from 'lucide-react';
import { formatSkipReason, formatThb, formatTimeShort } from '../../lib/format';
import type { InspectPostPreview, InspectShopResponse } from '../../types';
import { Badge } from '../ui/Badge';
import { StudioDrawer } from '../ui/DialogDrawer';

interface InspectPostsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  result: InspectShopResponse | null;
  loading: boolean;
  commentCutoff?: number;
}

function InspectRow({
  post,
  commentCutoff,
}: {
  post: InspectPostPreview;
  commentCutoff?: number;
}) {
  const [imgErr, setImgErr] = useState(false);

  return (
    <div className="flex gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
      <div className="h-16 w-16 shrink-0 overflow-hidden rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] flex items-center justify-center">
        {post.thumbnailUrl && !imgErr ? (
          <img
            src={post.thumbnailUrl}
            alt={post.shortcode}
            loading="lazy"
            onError={() => setImgErr(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <ImageOff className="h-5 w-5 text-[var(--text-muted)]" />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {post.policy.eligible ? (
              <Badge variant="armed">
                <CheckCircle2 className="h-3 w-3" />
                <span>Would CF</span>
              </Badge>
            ) : (
              <Badge variant="warn">
                <SkipForward className="h-3 w-3" />
                <span>
                  {formatSkipReason(
                    post.policy.skipReason ?? post.policy.reason,
                    commentCutoff,
                  )}
                </span>
              </Badge>
            )}

            {post.extraction.code ? (
              <span className="thai-text rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[12.5px] font-semibold text-[var(--text-primary)]">
                {post.extraction.code}
              </span>
            ) : (
              <span className="text-[12px] text-[var(--text-muted)]">No code</span>
            )}

            {post.extraction.priceThb != null ? (
              <span className="font-mono-tabular text-[12px] text-[var(--text-secondary)]">
                {formatThb(post.extraction.priceThb)}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 font-mono-tabular text-[11.5px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <MessageSquare className="h-3 w-3" />
              {post.commentCount}
            </span>
            <span>{post.extraction.durationMs.toFixed(1)}ms</span>
          </div>
        </div>

        <p className="thai-text line-clamp-2 text-[12.5px] text-[var(--text-secondary)]">
          {post.caption || '(No caption)'}
        </p>

        <div className="flex items-center gap-2 text-[11.5px] font-mono text-[var(--text-muted)]">
          <span>pk:{post.pk}</span>
          <span>·</span>
          <span>{post.shortcode}</span>
          {post.extraction.matchedRule ? (
            <>
              <span>·</span>
              <span>{post.extraction.matchedRule}</span>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function InspectPostsModal({
  open,
  onOpenChange,
  result,
  loading,
  commentCutoff,
}: InspectPostsModalProps) {
  return (
    <StudioDrawer
      open={open}
      onOpenChange={onOpenChange}
      title={
        result
          ? `Live Profile Inspector — @${result.shopHandle.replace(/^@/, '')}`
          : 'Live Profile Inspector (Dry-Run)'
      }
      description="Read-only preview of the Shop's latest posts via same-origin Web API. Zero comments are posted."
      variant="modal"
      widthClass="max-w-[760px]"
    >
      {loading ? (
        <div className="py-12 text-center text-[13px] text-[var(--text-secondary)]">
          Fetching live Shop posts inside Buyer Session...
        </div>
      ) : result ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
            <span>
              {result.posts.length} baseline posts fetched (these existing post IDs will be skipped when armed)
            </span>
            <span className="font-mono-tabular">
              Fetched {formatTimeShort(result.fetchedAt)}
            </span>
          </div>
          {result.posts.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-[var(--border-strong)] py-10 text-center text-[13px] text-[var(--text-muted)]">
              No posts returned for this Shop profile.
            </div>
          ) : (
            <div className="space-y-2.5">
              {result.posts.map((post) => (
                <InspectRow
                  key={post.pk}
                  post={post}
                  commentCutoff={commentCutoff}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
          Click "Inspect Live Posts (Dry-Run)" to preview a Shop's current posts.
        </div>
      )}
    </StudioDrawer>
  );
}

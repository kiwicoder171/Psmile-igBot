import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, History, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { formatDateTimeShort, formatDropStateLabel } from '../../lib/format';
import { useAppStore } from '../../store/useAppStore';
import type { DropRunDetail, DropState } from '../../types';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { StudioDrawer } from '../ui/DialogDrawer';
import { TelemetryPostCard } from './TelemetryPostCard';

export function RunHistoryDrawer() {
  const open = useAppStore((s) => s.runHistoryOpen);
  const setOpen = useAppStore((s) => s.setRunHistoryOpen);
  const runs = useAppStore((s) => s.runs);
  const refreshRuns = useAppStore((s) => s.refreshRuns);

  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, DropRunDetail>>({});
  const [loadingRunId, setLoadingRunId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!open) {
      setExpandedRunId(null);
    }
  }, [open]);

  const handleToggleRun = async (runId: string) => {
    if (expandedRunId === runId) {
      setExpandedRunId(null);
      return;
    }
    setExpandedRunId(runId);
    if (!details[runId]) {
      setLoadingRunId(runId);
      try {
        const detail = await api.getDropRunDetail(runId);
        setDetails((prev) => ({ ...prev, [runId]: detail }));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load Drop run details');
      } finally {
        setLoadingRunId(null);
      }
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshRuns();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <StudioDrawer
      open={open}
      onOpenChange={setOpen}
      title="Drop Run History"
      description="Persisted audit log of every Drop Window, extracted Reservation Code, latency, and skip reason."
      variant="drawer"
      widthClass="max-w-[740px]"
    >
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[12.5px] text-[var(--text-secondary)]">
          {runs.length} recorded {runs.length === 1 ? 'run' : 'runs'}
        </span>
        <Button variant="outline" size="xs" onClick={handleRefresh} disabled={refreshing}>
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </Button>
      </div>

      {runs.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] py-12 px-6 text-center">
          <History className="h-6 w-6 text-[var(--text-muted)] mb-2" />
          <p className="text-[13.5px] font-medium text-[var(--text-primary)]">
            No Drop runs recorded yet
          </p>
          <p className="mt-1 text-[12.5px] text-[var(--text-secondary)] max-w-sm">
            Arm a Drop Window in Dry-Run or Live mode to capture per-post telemetry and Reservation Comment audit logs.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {runs.map((run) => {
            const expanded = expandedRunId === run.id;
            const detail = details[run.id];
            const runState = (run.finalState ?? run.state ?? 'DISARMED') as DropState;
            const isDryRun = Boolean(run.dryRunMode ?? run.dryRun);
            const stateVariant =
              runState === 'SAFETY_HALT'
                ? 'danger'
                : runState === 'ARMED_BURST'
                  ? 'armed'
                  : 'neutral';

            return (
              <div
                key={run.id}
                className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => void handleToggleRun(run.id)}
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--bg-subtle)] transition-colors duration-150 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {expanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[13px] font-semibold text-[var(--text-primary)]">
                          @{run.shopHandle?.replace(/^@/, '') || run.shopId}
                        </span>
                        <Badge variant={stateVariant}>
                          {formatDropStateLabel(runState)}
                        </Badge>
                        {isDryRun ? <Badge variant="warn">Dry-Run</Badge> : null}
                        {run.unlimitedMode ? (
                          <Badge variant="danger">Unlimited</Badge>
                        ) : (
                          <Badge variant="neutral">Cap {run.maxItemCap}</Badge>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11.5px] font-mono-tabular text-[var(--text-muted)]">
                        {formatDateTimeShort(run.startedAt)}
                        {run.endedAt ? ` → ${formatDateTimeShort(run.endedAt)}` : ' (active)'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 font-mono-tabular text-[12px] shrink-0">
                    <div className="text-right">
                      <div className="text-[var(--text-primary)] font-semibold">
                        {run.sentCount} CF
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {run.detectedCount} detected
                      </div>
                    </div>
                  </div>
                </button>

                {expanded ? (
                  <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 space-y-2">
                    {run.haltReason ? (
                      <div className="rounded-[6px] border border-[var(--accent-danger-border)] bg-[var(--accent-danger-soft)] px-3 py-2 text-[12px] text-[var(--accent-danger)]">
                        Safety Halt reason: {run.haltReason}
                      </div>
                    ) : null}

                    {loadingRunId === run.id ? (
                      <div className="py-4 text-center text-[12.5px] text-[var(--text-muted)]">
                        Loading per-post audit log...
                      </div>
                    ) : detail && detail.posts.length > 0 ? (
                      detail.posts.map((post) => (
                        <TelemetryPostCard key={`${run.id}-${post.postPk}`} post={post} />
                      ))
                    ) : (
                      <div className="py-4 text-center text-[12.5px] text-[var(--text-muted)]">
                        No posts detected during this Drop Window.
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </StudioDrawer>
  );
}

import { useEffect, useMemo, useState } from 'react';
import NumberFlow from '@number-flow/react';
import {
  Clock,
  Eye,
  Flame,
  History,
  Play,
  Radar,
  ScanSearch,
  ShieldCheck,
  Square,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { cn } from '../lib/cn';
import {
  formatCountdownMs,
  formatDropStateLabel,
  formatThb,
  getDefaultDropTimeInput,
  resolveTargetTimeMs,
} from '../lib/format';
import { useAppStore } from '../store/useAppStore';
import type { InspectShopResponse } from '../types';
import { InspectPostsModal } from '../components/cockpit/InspectPostsModal';
import { RunHistoryDrawer } from '../components/cockpit/RunHistoryDrawer';
import { TelemetryPostCard } from '../components/cockpit/TelemetryPostCard';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { NumberStepper } from '../components/ui/NumberStepper';
import { Panel } from '../components/ui/Panel';
import { StudioSwitch } from '../components/ui/Switch';

type FeedFilter = 'all' | 'actioned' | 'watching' | 'skipped';

export function DropCockpitView() {
  const shops = useAppStore((s) => s.shops);
  const selectedShopId = useAppStore((s) => s.selectedShopId);
  const setSelectedShopId = useAppStore((s) => s.setSelectedShopId);
  const settings = useAppStore((s) => s.settings);
  const dropStatus = useAppStore((s) => s.dropStatus);
  const feedPosts = useAppStore((s) => s.feedPosts);
  const serverClockOffsetMs = useAppStore((s) => s.serverClockOffsetMs);
  const armDrop = useAppStore((s) => s.armDrop);
  const updateLivePolicy = useAppStore((s) => s.updateLivePolicy);
  const disarmDrop = useAppStore((s) => s.disarmDrop);
  const setRunHistoryOpen = useAppStore((s) => s.setRunHistoryOpen);

  const selectedShop = useMemo(
    () => shops.find((s) => s.id === selectedShopId) ?? shops[0] ?? null,
    [shops, selectedShopId],
  );

  const [armMode, setArmMode] = useState<'now' | 'scheduled'>('scheduled');
  const [targetTimeInput, setTargetTimeInput] = useState<string>(() =>
    getDefaultDropTimeInput(5),
  );
  const [windowDurationMin, setWindowDurationMin] = useState<number>(
    settings.defaultWindowDurationMin || 10,
  );
  const [dryRun, setDryRun] = useState<boolean>(true);
  const [maxItemCap, setMaxItemCap] = useState<number>(2);
  const [unlimitedMode, setUnlimitedMode] = useState<boolean>(false);

  const [armingBusy, setArmingBusy] = useState(false);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');

  // Dry-Run live profile inspector modal
  const [inspectOpen, setInspectOpen] = useState(false);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectResult, setInspectResult] = useState<InspectShopResponse | null>(null);

  // 10Hz tabular-nums countdown ticker
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const isActive =
    dropStatus.state === 'SCHEDULED' ||
    dropStatus.state === 'PRE_WARM' ||
    dropStatus.state === 'ARMED_BURST';
  const isSafetyHalt = dropStatus.state === 'SAFETY_HALT';

  // Sync defaults when selected shop changes while idle
  useEffect(() => {
    if (!isActive && selectedShop) {
      setMaxItemCap(selectedShop.defaultMaxItemCap);
    }
  }, [selectedShop, isActive]);

  // Sync duration default from settings when idle
  useEffect(() => {
    if (!isActive && settings.defaultWindowDurationMin) {
      setWindowDurationMin(settings.defaultWindowDurationMin);
    }
  }, [settings.defaultWindowDurationMin, isActive]);

  // Sync live state from backend when active
  useEffect(() => {
    if (isActive) {
      setDryRun(dropStatus.dryRun);
      setMaxItemCap(dropStatus.maxItemCap);
      setUnlimitedMode(dropStatus.unlimitedMode);
    }
  }, [isActive, dropStatus.dryRun, dropStatus.maxItemCap, dropStatus.unlimitedMode]);

  // 10Hz (100ms) countdown timer
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  const syncedNow = nowMs + serverClockOffsetMs;

  const countdownInfo = useMemo(() => {
    if (dropStatus.state === 'SCHEDULED' || dropStatus.state === 'PRE_WARM') {
      const target = dropStatus.targetTimeMs ?? null;
      const diff = target ? Math.max(0, target - syncedNow) : 0;
      return {
        label:
          dropStatus.state === 'PRE_WARM'
            ? 'Pre-Warm active · Burst in'
            : 'Starts in',
        formatted: formatCountdownMs(diff),
      };
    }
    if (dropStatus.state === 'ARMED_BURST') {
      const endsAt = dropStatus.windowEndsAtMs ?? null;
      const diff = endsAt ? Math.max(0, endsAt - syncedNow) : 0;
      return {
        label: 'Window remaining',
        formatted: endsAt ? formatCountdownMs(diff) : 'LIVE',
      };
    }
    if (dropStatus.state === 'SAFETY_HALT') {
      return {
        label: 'Halted',
        formatted: '00:00.0',
      };
    }
    // Idle preview of scheduled input
    if (armMode === 'scheduled') {
      const previewTarget = resolveTargetTimeMs(targetTimeInput);
      if (previewTarget) {
        return {
          label: `Next ${targetTimeInput} drop in`,
          formatted: formatCountdownMs(Math.max(0, previewTarget - syncedNow)),
        };
      }
    }
    return {
      label: 'Ready to arm',
      formatted: '00:00.0',
    };
  }, [dropStatus, syncedNow, armMode, targetTimeInput]);

  const handleArm = async () => {
    if (!selectedShop) {
      toast.error('Select or create a Shop first');
      return;
    }
    let resolvedMs: number | null = null;
    if (armMode === 'scheduled') {
      resolvedMs = resolveTargetTimeMs(targetTimeInput);
      if (!resolvedMs) {
        toast.error('Enter a valid Drop Time in HH:MM (24-hour format)');
        return;
      }
    }

    setArmingBusy(true);
    try {
      await armDrop({
        shopId: selectedShop.id,
        armNow: armMode === 'now',
        targetTime: armMode === 'scheduled' ? targetTimeInput : null,
        targetTimeMs: resolvedMs,
        scheduledStartAt: resolvedMs ? new Date(resolvedMs).toISOString() : null,
        windowDurationMin,
        windowDurationMs: windowDurationMin * 60_000,
        dryRunMode: dryRun,
        dryRun,
        maxItemCap,
        unlimitedMode,
      });
    } finally {
      setArmingBusy(false);
    }
  };

  const handleDisarm = async () => {
    setArmingBusy(true);
    try {
      await disarmDrop();
    } finally {
      setArmingBusy(false);
    }
  };

  const handleToggleDryRun = (next: boolean) => {
    setDryRun(next);
    if (isActive) {
      void updateLivePolicy({ dryRunMode: next, dryRun: next });
    }
  };

  const handleChangeCap = (next: number) => {
    setMaxItemCap(next);
    if (isActive) {
      void updateLivePolicy({ maxItemCap: next });
    }
  };

  const handleToggleUnlimited = (next: boolean) => {
    setUnlimitedMode(next);
    if (isActive) {
      void updateLivePolicy({ unlimitedMode: next });
    }
  };

  const handleInspectLive = async () => {
    if (!selectedShop) {
      toast.error('Select a Shop first');
      return;
    }
    setInspectOpen(true);
    setInspectLoading(true);
    setInspectResult(null);
    try {
      const res = await api.inspectShop(selectedShop.id);
      setInspectResult(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to inspect live Shop posts');
    } finally {
      setInspectLoading(false);
    }
  };

  const filteredPosts = useMemo(() => {
    return feedPosts.filter((p) => {
      if (feedFilter === 'all') return true;
      if (feedFilter === 'actioned') {
        return (
          p.outcome === 'sent' ||
          p.outcome === 'dry_run' ||
          p.outcome === 'dry_run_sent' ||
          p.outcome === 'queued' ||
          p.outcome === 'pending'
        );
      }
      if (feedFilter === 'watching') {
        return p.outcome === 'watching_caption';
      }
      return p.outcome === 'skipped' || p.outcome === 'failed' || p.outcome === 'cancelled';
    });
  }, [feedPosts, feedFilter]);

  const watchingCount = useMemo(
    () => feedPosts.filter((p) => p.outcome === 'watching_caption').length,
    [feedPosts],
  );

  const stateBadgeVariant =
    dropStatus.state === 'SAFETY_HALT'
      ? 'solidDanger'
      : dropStatus.state === 'ARMED_BURST'
        ? dropStatus.dryRun
          ? 'solidWarn'
          : 'solidArmed'
        : dropStatus.state === 'PRE_WARM'
          ? 'warn'
          : dropStatus.state === 'SCHEDULED'
            ? 'info'
            : 'neutral';

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row gap-3.5 p-3.5 overflow-y-auto lg:overflow-hidden">
      {/* LEFT PANE: Drop Arming & CF Policy Console */}
      <div className="flex w-full lg:w-[412px] shrink-0 flex-col gap-2.5 lg:overflow-y-auto pr-0.5">
        {/* Countdown & State Strip */}
        <Panel
          className={cn(
            'p-3 space-y-2',
            dropStatus.state === 'ARMED_BURST' &&
              !dropStatus.dryRun &&
              'border-[var(--accent-armed-border)]',
            dropStatus.state === 'ARMED_BURST' &&
              dropStatus.dryRun &&
              'border-[var(--accent-warn-border)]',
            isSafetyHalt && 'border-[var(--accent-danger-border)]',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge variant={stateBadgeVariant}>
                <Radar className="h-3.5 w-3.5" />
                <span>{formatDropStateLabel(dropStatus.state)}</span>
              </Badge>
              {dropStatus.baselineCount ? (
                <span className="font-mono-tabular text-[11.5px] text-[var(--text-muted)]">
                  {dropStatus.baselineCount} baseline
                </span>
              ) : null}
            </div>
            <span className="font-mono-tabular text-[11.5px] text-[var(--text-muted)]">
              {settings.pollIntervalMs}ms ±{settings.pollJitterMs}ms
            </span>
          </div>

          <div className="flex items-baseline justify-between gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">
              {countdownInfo.label}
            </span>
            <span
              className={cn(
                'font-mono-tabular text-[26px] font-semibold leading-none tracking-tight',
                isSafetyHalt
                  ? 'text-[var(--accent-danger)]'
                  : dropStatus.state === 'ARMED_BURST'
                    ? dropStatus.dryRun
                      ? 'text-[var(--accent-warn)]'
                      : 'text-[var(--accent-armed)]'
                    : 'text-[var(--text-primary)]',
              )}
            >
              {countdownInfo.formatted}
            </span>
          </div>

          {/* Live Mechanical NumberFlow Counters */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
              <div className="text-[11px] text-[var(--text-muted)]">Detected</div>
              <div className="font-mono-tabular text-[17px] font-semibold text-[var(--text-primary)] leading-tight">
                <NumberFlow value={dropStatus.detectedCount} />
              </div>
            </div>
            <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
              <div className="text-[11px] text-[var(--text-muted)]">Queued</div>
              <div className="font-mono-tabular text-[17px] font-semibold text-[var(--text-primary)] leading-tight">
                <NumberFlow value={dropStatus.queuedCount} />
              </div>
            </div>
            <div
              className={cn(
                'rounded-[6px] border px-2.5 py-1.5',
                dropStatus.dryRun
                  ? 'border-[var(--accent-warn-border)] bg-[var(--accent-warn-soft)]'
                  : 'border-[var(--accent-armed-border)] bg-[var(--accent-armed-soft)]',
              )}
            >
              <div
                className={cn(
                  'text-[11px] font-medium',
                  dropStatus.dryRun
                    ? 'text-[var(--accent-warn)]'
                    : 'text-[var(--accent-armed)]',
                )}
              >
                {dropStatus.dryRun ? 'Dry-Run CF' : 'CF Sent'}
              </div>
              <div
                className={cn(
                  'font-mono-tabular text-[17px] font-semibold leading-tight',
                  dropStatus.dryRun
                    ? 'text-[var(--accent-warn)]'
                    : 'text-[var(--accent-armed)]',
                )}
              >
                <NumberFlow value={dropStatus.sentCount} />
                {!unlimitedMode ? (
                  <span className="ml-1 text-[11.5px] font-normal opacity-75">
                    / {maxItemCap}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </Panel>

        {/* Drop Window Target & Arm Controls */}
        <Panel className="p-3 space-y-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="cockpit-shop-select"
                className="text-[12px] font-medium text-[var(--text-primary)]"
              >
                Target Shop
              </label>
              {selectedShop ? (
                <div className="flex items-center gap-1.5 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                  <span>Cutoff &ge;{selectedShop.commentCountCutoff}</span>
                  {selectedShop.maxPriceThb ? (
                    <span>· Max {formatThb(selectedShop.maxPriceThb)}</span>
                  ) : null}
                </div>
              ) : null}
            </div>
            <select
              id="cockpit-shop-select"
              value={selectedShop?.id ?? ''}
              onChange={(e) => setSelectedShopId(e.target.value)}
              disabled={isActive}
              className="h-8 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12.5px] font-medium text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none disabled:opacity-60"
            >
              {shops.length === 0 ? (
                <option value="">No Shops loaded</option>
              ) : (
                shops.map((shop) => (
                  <option key={shop.id} value={shop.id}>
                    @{shop.handle.replace(/^@/, '')} — {shop.displayName}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Arm Mode Segmented Control: Schedule vs Arm Now */}
          <div className="grid grid-cols-2 gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
            <button
              type="button"
              disabled={isActive}
              onClick={() => setArmMode('scheduled')}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-[4px] py-1 text-[12px] font-medium transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed',
                armMode === 'scheduled'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              )}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>Drop Time</span>
            </button>
            <button
              type="button"
              disabled={isActive}
              onClick={() => setArmMode('now')}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-[4px] py-1 text-[12px] font-medium transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed',
                armMode === 'now'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              )}
            >
              <Zap className="h-3.5 w-3.5" />
              <span>Arm Now</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {armMode === 'scheduled' ? (
              <div className="space-y-1">
                <label
                  htmlFor="drop-time-input"
                  className="text-[11.5px] text-[var(--text-secondary)]"
                >
                  Drop Time (HH:MM)
                </label>
                <input
                  id="drop-time-input"
                  type="time"
                  value={targetTimeInput}
                  onChange={(e) => setTargetTimeInput(e.target.value)}
                  disabled={isActive}
                  className="h-8 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 font-mono-tabular text-[13px] font-medium text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none disabled:opacity-60"
                />
              </div>
            ) : (
              <div className="flex flex-col justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1">
                <span className="text-[11.5px] font-medium text-[var(--text-primary)]">
                  Immediate Burst
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Snapshots baseline now
                </span>
              </div>
            )}

            <div className="space-y-1">
              <span className="block text-[11.5px] text-[var(--text-secondary)]">
                Drop Window
              </span>
              <NumberStepper
                value={windowDurationMin}
                onValueChange={setWindowDurationMin}
                min={1}
                max={60}
                disabled={isActive}
                suffix="min"
                ariaLabel="Drop Window duration in minutes"
              />
            </div>
          </div>

          {/* Primary Arm / Disarm Action */}
          {isActive ? (
            <Button
              variant="secondary"
              size="md"
              onClick={handleDisarm}
              disabled={armingBusy}
              className="w-full font-semibold"
            >
              <Square className="h-4 w-4" />
              <span>Disarm Drop Window</span>
            </Button>
          ) : (
            <Button
              variant={dryRun ? 'warn' : 'primary'}
              size="md"
              onClick={handleArm}
              disabled={armingBusy || isSafetyHalt || !selectedShop}
              className="w-full font-semibold"
            >
              <Play className="h-4 w-4" />
              <span>
                {armMode === 'now'
                  ? dryRun
                    ? 'Arm Now (Dry-Run Mode)'
                    : 'Arm Drop Window Now'
                  : dryRun
                    ? `Schedule ${targetTimeInput} (Dry-Run)`
                    : `Arm for ${targetTimeInput} Drop`}
              </span>
            </Button>
          )}
        </Panel>

        {/* CF Policy Controls (Live-Editable While Armed) */}
        <Panel className="p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
              CF Policy Controls
            </span>
            {isActive ? (
              <Badge variant="info">Live-adjustable</Badge>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)]">
                CF no CC protection
              </span>
            )}
          </div>

          {/* Dry-Run Mode Switch (Amber) */}
          <div
            className={cn(
              'flex items-center justify-between gap-2.5 rounded-[7px] border px-2.5 py-2',
              dryRun
                ? 'border-[var(--accent-warn-border)] bg-[var(--accent-warn-soft)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]',
            )}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-primary)] leading-tight">
                <ShieldCheck
                  className={cn(
                    'h-3.5 w-3.5 shrink-0',
                    dryRun ? 'text-[var(--accent-warn)]' : 'text-[var(--text-muted)]',
                  )}
                />
                <span>Dry-Run Mode</span>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-tight mt-0.5">
                Live polling &amp; extraction without posting
              </p>
            </div>
            <StudioSwitch
              checked={dryRun}
              onCheckedChange={handleToggleDryRun}
              tone="warn"
              ariaLabel="Toggle Dry-Run Mode"
            />
          </div>

          {/* Max Item Cap Stepper */}
          <div
            className={cn(
              'flex items-center justify-between gap-2.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2',
              unlimitedMode && 'opacity-55',
            )}
          >
            <div className="min-w-0">
              <div
                className={cn(
                  'text-[12.5px] font-medium text-[var(--text-primary)] leading-tight',
                  unlimitedMode && 'line-through',
                )}
              >
                Max Item Cap
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-tight mt-0.5">
                {unlimitedMode
                  ? 'Overridden while Unlimited Mode is ON'
                  : 'Auto-disarms Drop Window at cap'}
              </p>
            </div>
            <NumberStepper
              value={maxItemCap}
              onValueChange={handleChangeCap}
              min={1}
              max={50}
              disabled={unlimitedMode}
              ariaLabel="Max Item Cap"
            />
          </div>

          {/* High-Contrast Crimson Unlimited Mode Switch */}
          <div
            className={cn(
              'flex items-center justify-between gap-2.5 rounded-[7px] border px-2.5 py-2 transition-colors duration-150',
              unlimitedMode
                ? 'border-[var(--accent-danger)] bg-[var(--accent-danger-soft)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]',
            )}
          >
            <div className="min-w-0">
              <div
                className={cn(
                  'flex items-center gap-1.5 text-[12.5px] font-semibold leading-tight',
                  unlimitedMode
                    ? 'text-[var(--accent-danger)]'
                    : 'text-[var(--text-primary)]',
                )}
              >
                <Flame
                  className={cn(
                    'h-3.5 w-3.5 shrink-0',
                    unlimitedMode
                      ? 'text-[var(--accent-danger)]'
                      : 'text-[var(--text-muted)]',
                  )}
                />
                <span>Unlimited Mode</span>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-tight mt-0.5">
                Override cap &amp; CF every eligible Drop Post
              </p>
            </div>
            <StudioSwitch
              checked={unlimitedMode}
              onCheckedChange={handleToggleUnlimited}
              tone="danger"
              ariaLabel="Toggle Unlimited Mode"
            />
          </div>

          {/* Quick Utility Row */}
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <Button
              variant="outline"
              size="xs"
              onClick={() => void handleInspectLive()}
              disabled={!selectedShop}
            >
              <ScanSearch className="h-3.5 w-3.5" />
              <span>Inspect Live Posts</span>
            </Button>
            <Button
              variant="outline"
              size="xs"
              onClick={() => setRunHistoryOpen(true)}
            >
              <History className="h-3.5 w-3.5" />
              <span>Run History</span>
            </Button>
          </div>
        </Panel>
      </div>

      {/* RIGHT PANE: Live Drop Telemetry Feed */}
      <Panel className="flex min-h-[380px] flex-1 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Live Drop Telemetry Feed
            </h2>
            {watchingCount > 0 ? (
              <Badge variant="info">
                <Eye className="h-3 w-3" />
                <span>{watchingCount} watching caption (15s)</span>
              </Badge>
            ) : null}
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
            {(
              [
                ['all', `All (${feedPosts.length})`],
                ['actioned', 'CF / Queued'],
                ['watching', 'Watching'],
                ['skipped', 'Skipped'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFeedFilter(key)}
                className={cn(
                  'rounded-[4px] px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 cursor-pointer',
                  feedFilter === key
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Feed Stream */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
          {filteredPosts.length === 0 ? (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] px-6 py-10 text-center">
              <Radar className="h-7 w-7 text-[var(--text-muted)] mb-2.5" />
              <p className="text-[14px] font-medium text-[var(--text-primary)]">
                {isActive
                  ? `Monitoring @${(dropStatus.shopHandle ?? selectedShop?.handle ?? '').replace(/^@/, '')} for new Drop Posts`
                  : 'Waiting for Drop Window telemetry'}
              </p>
              <p className="mt-1 max-w-md text-[12.5px] text-[var(--text-secondary)]">
                {isActive
                  ? 'Baseline posts are ignored. Newly published posts will stream here with extracted Reservation Codes, latency, and CF Policy verdicts.'
                  : 'Arm a Drop Window on the left (in Dry-Run or Live mode) or click "Inspect Live Posts" to preview a Shop profile.'}
              </p>
            </div>
          ) : (
            filteredPosts.map((post) => (
              <TelemetryPostCard
                key={`${post.runId ?? 'live'}-${post.postPk}`}
                post={post}
                commentCutoff={selectedShop?.commentCountCutoff}
              />
            ))
          )}
        </div>
      </Panel>

      {/* Supporting Drawers / Modals */}
      <RunHistoryDrawer />
      <InspectPostsModal
        open={inspectOpen}
        onOpenChange={setInspectOpen}
        result={inspectResult}
        loading={inspectLoading}
        commentCutoff={selectedShop?.commentCountCutoff}
      />
    </div>
  );
}

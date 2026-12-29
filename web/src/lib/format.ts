import type { DropState, PostActionOutcome } from '../types';

export function formatDropStateLabel(state: DropState): string {
  switch (state) {
    case 'IDLE':
      return 'Idle';
    case 'SCHEDULED':
      return 'Scheduled';
    case 'PRE_WARM':
      return 'Pre-Warm';
    case 'ARMED_BURST':
      return 'Armed Burst';
    case 'DISARMED':
      return 'Disarmed';
    case 'SAFETY_HALT':
      return 'Safety Halt';
    default:
      return state;
  }
}

export function formatSkipReason(reason?: string | null, cutoff?: number): string {
  if (!reason) return 'Skipped';
  switch (reason) {
    case 'not_drop_post':
      return 'Non-Drop Post';
    case 'sold':
      return 'Sold / Closed';
    case 'already_commented':
      return 'Already commented';
    case 'comment_cutoff':
      return cutoff ? `Comment count >= ${cutoff}` : 'Comment count cutoff';
    case 'price_above_ceiling':
      return 'Price > ceiling';
    case 'keyword_missing':
      return 'Include keyword missing';
    case 'keyword_excluded':
      return 'Keyword excluded';
    case 'cap_reached':
      return 'Max Item Cap reached';
    default:
      return reason.replace(/_/g, ' ');
  }
}

export function formatOutcomeLabel(outcome: PostActionOutcome): string {
  switch (outcome) {
    case 'sent':
      return 'CF Sent';
    case 'dry_run':
    case 'dry_run_sent':
      return 'Dry-Run CF';
    case 'pending':
      return 'Pending';
    case 'queued':
      return 'Queued';
    case 'watching_caption':
      return 'Watching Caption (15s)';
    case 'skipped':
      return 'Skipped';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    default:
      return outcome;
  }
}

export function formatCountdownMs(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalTenths = Math.floor(clamped / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${tenths}`;
  }
  return `${pad(minutes)}:${pad(seconds)}.${tenths}`;
}

export function formatThb(price: number | null | undefined): string {
  if (price === null || price === undefined || Number.isNaN(price)) return '—';
  return `฿${price.toLocaleString('en-US')}`;
}

export function formatTimeShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function parseIsoToMs(iso?: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/** Suggest a default HH:MM 5 minutes from now for quick Drop Window scheduling */
export function getDefaultDropTimeInput(minutesAhead = 5): string {
  const d = new Date(Date.now() + minutesAhead * 60_000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** Resolve an HH:MM string (local time) to next upcoming epoch ms */
export function resolveTargetTimeMs(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;

  const now = new Date();
  const target = new Date(now);
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= now.getTime() - 10_000) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

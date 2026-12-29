import {
  Activity,
  FlaskConical,
  Radio,
  SlidersHorizontal,
  Store,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { formatDropStateLabel } from '../../lib/format';
import { useAppStore } from '../../store/useAppStore';
import type { NavDestination } from '../../types';

const NAV_ITEMS: Array<{
  id: NavDestination;
  label: string;
  description: string;
  icon: typeof Activity;
}> = [
  {
    id: 'cockpit',
    label: 'Drop Cockpit',
    description: 'Arm window & live feed',
    icon: Activity,
  },
  {
    id: 'shops',
    label: 'Shops & Rules',
    description: 'Profiles & custom patterns',
    icon: Store,
  },
  {
    id: 'tester',
    label: 'Caption Tester',
    description: 'Thai/EN extraction trace',
    icon: FlaskConical,
  },
  {
    id: 'settings',
    label: 'Settings & Alerts',
    description: 'Cadence, Ollama & webhooks',
    icon: SlidersHorizontal,
  },
];

export function Sidebar() {
  const activeView = useAppStore((s) => s.activeView);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const dropStatus = useAppStore((s) => s.dropStatus);
  const sseConnected = useAppStore((s) => s.sseConnected);
  const shops = useAppStore((s) => s.shops);
  const selectedShopId = useAppStore((s) => s.selectedShopId);

  const activeShop =
    shops.find((s) => s.id === (dropStatus.shopId ?? selectedShopId)) ?? shops[0];

  const isArmed =
    dropStatus.state === 'ARMED_BURST' ||
    dropStatus.state === 'PRE_WARM' ||
    dropStatus.state === 'SCHEDULED';
  const isHalt = dropStatus.state === 'SAFETY_HALT';

  return (
    <aside className="flex h-full w-[240px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
      {/* Studio Brand Mark */}
      <div className="flex h-14 items-center gap-2.5 border-b border-[var(--border-hairline)] px-4">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--accent-armed)]">
          {/* Geometric porcelain kiln-bowl mark */}
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M3 8.5C3 12.6421 6.13401 16 10 16C13.866 16 17 12.6421 17 8.5H3Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path
              d="M7 16V17.5H13V16"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M6.5 5.25H13.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </div>
        <div className="min-w-0">
          <div className="truncate text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
            Psmile CF Bot
          </div>
          <div className="truncate text-[11.5px] text-[var(--text-muted)]">
            Local Drop Console
          </div>
        </div>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Main navigation" className="flex-1 space-y-1 p-3">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-[6px] border px-2.5 py-2 text-left cursor-pointer',
                'transition-colors duration-150 ease-out',
                active
                  ? 'border-[var(--accent-armed-border)] bg-[var(--accent-armed-soft)] text-[var(--accent-armed)]'
                  : 'border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]',
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div
                  className={cn(
                    'truncate text-[13px] font-medium leading-tight',
                    active ? 'text-[var(--accent-armed)]' : 'text-[var(--text-primary)]',
                  )}
                >
                  {item.label}
                </div>
                <div className="truncate text-[11.5px] text-[var(--text-muted)] leading-tight mt-0.5">
                  {item.description}
                </div>
              </div>
              {item.id === 'cockpit' && (isArmed || isHalt) ? (
                <span
                  className={cn(
                    'h-2 w-2 shrink-0 rounded-full',
                    isHalt
                      ? 'bg-[var(--accent-danger)]'
                      : dropStatus.dryRun
                        ? 'bg-[var(--accent-warn)]'
                        : 'bg-[var(--accent-armed)]',
                  )}
                />
              ) : null}
            </button>
          );
        })}
      </nav>

      {/* Bottom Operational Status Summary */}
      <div className="border-t border-[var(--border-hairline)] p-3">
        <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
              <Radio className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              Drop Window
            </span>
            <span
              className={cn(
                'font-mono-tabular text-[11.5px] font-semibold',
                isHalt
                  ? 'text-[var(--accent-danger)]'
                  : isArmed
                    ? dropStatus.dryRun
                      ? 'text-[var(--accent-warn)]'
                      : 'text-[var(--accent-armed)]'
                    : 'text-[var(--text-secondary)]',
              )}
            >
              {formatDropStateLabel(dropStatus.state)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span className="text-[var(--text-muted)]">Active Shop</span>
            <span className="truncate font-mono text-[11.5px] text-[var(--text-primary)]">
              {activeShop ? `@${activeShop.handle.replace(/^@/, '')}` : 'None'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span className="text-[var(--text-muted)]">CF Policy</span>
            <span
              className={cn(
                'font-mono-tabular text-[11.5px] font-medium',
                dropStatus.unlimitedMode
                  ? 'text-[var(--accent-danger)]'
                  : dropStatus.dryRun
                    ? 'text-[var(--accent-warn)]'
                    : 'text-[var(--text-primary)]',
              )}
            >
              {dropStatus.dryRun
                ? 'Dry-Run'
                : dropStatus.unlimitedMode
                  ? 'Unlimited'
                  : `Cap ${dropStatus.maxItemCap}`}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[11.5px]">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              {sseConnected ? (
                <Wifi className="h-3.5 w-3.5 text-[var(--accent-armed)]" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-[var(--accent-warn)]" />
              )}
              127.0.0.1:4180
            </span>
            <span
              className={cn(
                'font-medium',
                sseConnected ? 'text-[var(--accent-armed)]' : 'text-[var(--accent-warn)]',
              )}
            >
              {sseConnected ? 'Live' : 'Reconnecting'}
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}

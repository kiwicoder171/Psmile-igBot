import { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  LogIn,
  Moon,
  OctagonAlert,
  RefreshCw,
  ShieldAlert,
  Sun,
  UserX,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { useAppStore } from '../../store/useAppStore';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

const VIEW_TITLES = {
  cockpit: 'Drop Cockpit',
  shops: 'Shops & Rules',
  tester: 'Caption Tester',
  settings: 'Settings & Alerts',
} as const;

export function TopBar() {
  const activeView = useAppStore((s) => s.activeView);
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const session = useAppStore((s) => s.session);
  const dropStatus = useAppStore((s) => s.dropStatus);
  const launchLoginBrowser = useAppStore((s) => s.launchLoginBrowser);
  const focusBrowser = useAppStore((s) => s.focusBrowser);
  const refreshSession = useAppStore((s) => s.refreshSession);
  const triggerKillSwitch = useAppStore((s) => s.triggerKillSwitch);

  const [checkingSession, setCheckingSession] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [halting, setHalting] = useState(false);

  const handleCheck = async () => {
    setCheckingSession(true);
    try {
      await refreshSession(true);
    } finally {
      setCheckingSession(false);
    }
  };

  const handleLaunchOrFocus = async () => {
    setLaunching(true);
    try {
      if (session.state === 'logged_in' || session.browserOpen) {
        await focusBrowser();
      } else {
        await launchLoginBrowser();
      }
    } finally {
      setLaunching(false);
    }
  };

  const handleKillSwitch = async () => {
    setHalting(true);
    try {
      await triggerKillSwitch();
    } finally {
      setHalting(false);
    }
  };

  const isHalted = dropStatus.state === 'SAFETY_HALT';

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5">
      <div className="flex items-center gap-3 min-w-0">
        <h1 className="truncate text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
          {VIEW_TITLES[activeView]}
        </h1>
        {dropStatus.dryRun &&
        (dropStatus.state === 'ARMED_BURST' ||
          dropStatus.state === 'PRE_WARM' ||
          dropStatus.state === 'SCHEDULED') ? (
          <Badge variant="warn">Dry-Run Mode</Badge>
        ) : null}
        {dropStatus.unlimitedMode &&
        !dropStatus.dryRun &&
        (dropStatus.state === 'ARMED_BURST' ||
          dropStatus.state === 'PRE_WARM' ||
          dropStatus.state === 'SCHEDULED') ? (
          <Badge variant="solidDanger">Unlimited Mode</Badge>
        ) : null}
      </div>

      {/* Right Operational Controls */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Live Buyer Session Status Pill */}
        <div className="flex items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] pl-2.5 pr-1 py-1">
          <span className="text-[11.5px] font-medium text-[var(--text-muted)]">
            Buyer Session
          </span>
          {session.state === 'logged_in' ? (
            <Badge variant="armed">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Logged In{session.username ? ` @${session.username}` : ''}</span>
            </Badge>
          ) : session.state === 'checkpoint_required' ? (
            <Badge variant="danger">
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>Checkpoint Required</span>
            </Badge>
          ) : (
            <Badge variant="warn">
              <UserX className="h-3.5 w-3.5" />
              <span>Logged Out</span>
            </Badge>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={handleCheck}
            disabled={checkingSession}
            title="Re-check Buyer Session health"
            aria-label="Re-check Buyer Session health"
            className="h-6 w-6"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', checkingSession && 'animate-spin')} />
          </Button>
        </div>

        {/* Launch IG Login / Focus Browser */}
        <Button
          variant="outline"
          size="sm"
          onClick={handleLaunchOrFocus}
          disabled={launching}
        >
          {session.state === 'logged_in' || session.browserOpen ? (
            <>
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Focus Browser</span>
            </>
          ) : (
            <>
              <LogIn className="h-3.5 w-3.5" />
              <span>Launch IG Login</span>
            </>
          )}
        </Button>

        {/* Light / Dark Theme Toggle */}
        <Button
          variant="outline"
          size="icon"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to Porcelain Light' : 'Switch to Void Slate Dark'}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>

        <div className="mx-0.5 h-5 w-px bg-[var(--border-hairline)]" aria-hidden="true" />

        {/* Always-accessible Crimson Kill-Switch */}
        <Button
          variant="danger"
          size="sm"
          onClick={handleKillSwitch}
          disabled={halting}
          className="font-semibold tracking-tight px-3"
          title="Immediately stop polling and cancel all queued Reservation Comments"
        >
          <OctagonAlert className="h-4 w-4" />
          <span>{isHalted ? 'Halted' : 'Kill-Switch'}</span>
        </Button>
      </div>
    </header>
  );
}

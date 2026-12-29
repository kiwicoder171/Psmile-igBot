import { useState } from 'react';
import {
  ExternalLink,
  LogIn,
  RotateCcw,
  ShieldAlert,
  UserX,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Button } from '../ui/Button';

export function SafetyBanner() {
  const dropStatus = useAppStore((s) => s.dropStatus);
  const session = useAppStore((s) => s.session);
  const focusBrowser = useAppStore((s) => s.focusBrowser);
  const launchLoginBrowser = useAppStore((s) => s.launchLoginBrowser);
  const clearSafetyHalt = useAppStore((s) => s.clearSafetyHalt);
  const refreshSession = useAppStore((s) => s.refreshSession);

  const [busy, setBusy] = useState(false);

  const isSafetyHalt = dropStatus.state === 'SAFETY_HALT';
  const isCheckpoint = session.state === 'checkpoint_required';
  const isLoggedOut = session.state === 'logged_out';

  if (!isSafetyHalt && !isCheckpoint && !isLoggedOut) {
    return null;
  }

  const isUrgent = isSafetyHalt || isCheckpoint;

  const handleClear = async () => {
    setBusy(true);
    try {
      await clearSafetyHalt();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="alert"
      className={
        isUrgent
          ? 'flex shrink-0 items-center justify-between gap-3 border-b border-[var(--accent-danger-border)] bg-[var(--accent-danger-soft)] px-4 py-1.5'
          : 'flex shrink-0 items-center justify-between gap-3 border-b border-[var(--accent-warn-border)] bg-[var(--accent-warn-soft)] px-4 py-1.5'
      }
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {isUrgent ? (
          <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--accent-danger)]" />
        ) : (
          <UserX className="h-4 w-4 shrink-0 text-[var(--accent-warn)]" />
        )}
        <p className="truncate text-[12.5px] leading-snug">
          {isSafetyHalt ? (
            <>
              <span className="font-semibold text-[var(--accent-danger)]">
                Safety Halt Active:{' '}
              </span>
              <span className="text-[var(--text-primary)]">
                {dropStatus.haltSignal?.message ||
                  dropStatus.haltSignal?.reason ||
                  'Drop Window stopped. Resolve Instagram prompt in browser before clearing.'}
              </span>
            </>
          ) : isCheckpoint ? (
            <>
              <span className="font-semibold text-[var(--accent-danger)]">
                Checkpoint Required:{' '}
              </span>
              <span className="text-[var(--text-primary)]">
                {session.message ||
                  'Complete security check manually in the managed Chromium window.'}
              </span>
            </>
          ) : (
            <>
              <span className="font-semibold text-[var(--accent-warn)]">
                Buyer Session Logged Out:{' '}
              </span>
              <span className="text-[var(--text-primary)]">
                Sign in once inside the managed browser window to inspect Shops &amp; arm Drops. Passwords are never stored.
              </span>
            </>
          )}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {isUrgent ? (
          <Button variant="danger" size="xs" onClick={() => void focusBrowser()}>
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Focus Browser Window</span>
          </Button>
        ) : (
          <Button variant="warn" size="xs" onClick={() => void launchLoginBrowser()}>
            <LogIn className="h-3.5 w-3.5" />
            <span>Launch IG Login</span>
          </Button>
        )}

        <Button
          variant="outline"
          size="xs"
          onClick={() => void refreshSession(true)}
        >
          Check Session
        </Button>

        {isSafetyHalt ? (
          <Button
            variant="secondary"
            size="xs"
            onClick={handleClear}
            disabled={busy}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Clear Halt</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

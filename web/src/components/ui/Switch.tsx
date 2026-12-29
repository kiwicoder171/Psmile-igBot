import { Switch as BaseSwitch } from '@base-ui/react/switch';
import { cn } from '../../lib/cn';

export interface StudioSwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  tone?: 'armed' | 'warn' | 'danger';
  ariaLabel?: string;
  id?: string;
}

const activeTrackMap = {
  armed: 'data-[checked]:bg-[var(--accent-armed)] data-[checked]:border-[var(--accent-armed)]',
  warn: 'data-[checked]:bg-[var(--accent-warn)] data-[checked]:border-[var(--accent-warn)]',
  danger: 'data-[checked]:bg-[var(--accent-danger)] data-[checked]:border-[var(--accent-danger)]',
};

export function StudioSwitch({
  checked,
  onCheckedChange,
  disabled,
  tone = 'armed',
  ariaLabel,
  id,
}: StudioSwitchProps) {
  return (
    <BaseSwitch.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 cursor-pointer',
        'bg-[var(--bg-subtle)] border-[var(--border-strong)]',
        'transition-colors duration-150 ease-out',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-armed)]',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        activeTrackMap[tone],
      )}
    >
      <BaseSwitch.Thumb
        className={cn(
          'block h-3.5 w-3.5 rounded-full bg-white shadow-xs',
          'transition-transform duration-150 ease-out',
          'translate-x-0 data-[checked]:translate-x-4',
        )}
      />
    </BaseSwitch.Root>
  );
}

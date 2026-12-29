import { NumberField } from '@base-ui/react/number-field';
import { Minus, Plus } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface NumberStepperProps {
  value: number;
  onValueChange: (val: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  suffix?: string;
}

export function NumberStepper({
  value,
  onValueChange,
  min = 0,
  max = 999,
  step = 1,
  disabled,
  ariaLabel,
  className,
  suffix,
}: NumberStepperProps) {
  return (
    <NumberField.Root
      value={value}
      onValueChange={(next) => {
        if (typeof next === 'number' && !Number.isNaN(next)) {
          onValueChange(Math.min(max, Math.max(min, next)));
        }
      }}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      className={cn('inline-flex items-center', className)}
    >
      <NumberField.Group
        className={cn(
          'inline-flex h-8 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden',
          disabled && 'opacity-50',
        )}
      >
        <NumberField.Decrement
          aria-label={`Decrease ${ariaLabel ?? 'value'}`}
          className="flex h-full w-7 items-center justify-center border-r border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed"
        >
          <Minus className="h-3.5 w-3.5" />
        </NumberField.Decrement>
        <div className="flex items-center px-1.5">
          <NumberField.Input
            aria-label={ariaLabel}
            className="w-11 bg-transparent text-center font-mono-tabular text-[13px] font-medium text-[var(--text-primary)] focus:outline-none"
          />
          {suffix ? (
            <span className="pr-1 text-[11px] text-[var(--text-muted)] font-mono-tabular">
              {suffix}
            </span>
          ) : null}
        </div>
        <NumberField.Increment
          aria-label={`Increase ${ariaLabel ?? 'value'}`}
          className="flex h-full w-7 items-center justify-center border-l border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed"
        >
          <Plus className="h-3.5 w-3.5" />
        </NumberField.Increment>
      </NumberField.Group>
    </NumberField.Root>
  );
}

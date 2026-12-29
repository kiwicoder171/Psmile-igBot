import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/cn';

const badgeVariants = cva(
  [
    'inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-0.5',
    'text-[12px] font-medium leading-tight whitespace-nowrap',
  ],
  {
    variants: {
      variant: {
        neutral:
          'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-hairline)]',
        armed:
          'bg-[var(--accent-armed-soft)] text-[var(--accent-armed)] border-[var(--accent-armed-border)]',
        danger:
          'bg-[var(--accent-danger-soft)] text-[var(--accent-danger)] border-[var(--accent-danger-border)]',
        warn:
          'bg-[var(--accent-warn-soft)] text-[var(--accent-warn)] border-[var(--accent-warn-border)]',
        info:
          'bg-[var(--accent-info-soft)] text-[var(--accent-info)] border-[var(--accent-info-border)]',
        solidArmed: 'bg-[var(--accent-armed)] text-white border-transparent',
        solidDanger: 'bg-[var(--accent-danger)] text-white border-transparent',
        solidWarn: 'bg-[var(--accent-warn)] text-white border-transparent',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

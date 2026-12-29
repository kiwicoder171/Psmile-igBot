import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/cn';

const buttonVariants = cva(
  [
    'inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium',
    'rounded-[6px] border text-[13px] leading-none cursor-pointer select-none',
    'transition-colors duration-150 ease-out',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-armed)]',
    'disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none',
  ],
  {
    variants: {
      variant: {
        primary:
          'bg-[var(--accent-armed)] text-white border-transparent hover:bg-[var(--accent-armed-hover)]',
        secondary:
          'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]',
        outline:
          'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] hover:border-[var(--border-strong)]',
        ghost:
          'bg-transparent text-[var(--text-secondary)] border-transparent hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]',
        danger:
          'bg-[var(--accent-danger)] text-white border-transparent hover:bg-[var(--accent-danger-hover)]',
        dangerSoft:
          'bg-[var(--accent-danger-soft)] text-[var(--accent-danger)] border-[var(--accent-danger-border)] hover:opacity-90',
        warn:
          'bg-[var(--accent-warn)] text-white border-transparent hover:bg-[var(--accent-warn-hover)]',
        warnSoft:
          'bg-[var(--accent-warn-soft)] text-[var(--accent-warn)] border-[var(--accent-warn-border)] hover:opacity-90',
      },
      size: {
        xs: 'h-7 px-2 text-[12px]',
        sm: 'h-8 px-2.5 text-[12.5px]',
        md: 'h-9 px-3 text-[13px]',
        lg: 'h-10 px-4 text-[13.5px]',
        icon: 'h-8 w-8 p-0',
      },
    },
    defaultVariants: {
      variant: 'outline',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  ),
);

Button.displayName = 'Button';

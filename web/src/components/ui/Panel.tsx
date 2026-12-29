import * as React from 'react';
import { cn } from '../../lib/cn';

export function Panel({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

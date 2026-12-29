import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface StudioDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  variant?: 'drawer' | 'modal';
  widthClass?: string;
}

export function StudioDrawer({
  open,
  onOpenChange,
  title,
  description,
  children,
  variant = 'drawer',
  widthClass = 'max-w-[680px]',
}: StudioDrawerProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/45 animate-studio-fade" />
        <Dialog.Popup
          className={cn(
            'fixed z-50 flex flex-col border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xl focus:outline-none',
            variant === 'drawer'
              ? cn(
                  'top-0 right-0 bottom-0 w-full border-l animate-studio-drawer',
                  widthClass,
                )
              : cn(
                  'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-32px)] max-h-[85vh] rounded-[10px] border animate-studio-dialog',
                  widthClass,
                ),
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
            <div className="min-w-0">
              <Dialog.Title className="text-[15px] font-semibold text-[var(--text-primary)] leading-snug">
                {title}
              </Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close
              aria-label="Close"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

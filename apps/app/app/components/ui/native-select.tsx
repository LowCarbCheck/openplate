/**
 * The browser's own `<select>` in the shape of the other fields: the height, border and focus ring of
 * `Input`, and the brand chevron in place of the arrow each browser draws for itself.
 *
 * Native on purpose. A phone opens its own picker for it, and a plain form posts it with no script.
 * Text is 16px on a phone, because iOS zooms the page into a smaller field.
 */
import type { ComponentProps } from 'react';

import { BrandIcon } from '#app/components/brand-icons';
import { cn } from '#app/lib/utils';

export function NativeSelect({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <span className="relative block">
      <select
        {...props}
        data-slot="native-select"
        className={cn(
          'h-11 w-full min-w-0 appearance-none border border-input bg-transparent py-1 pl-3 pr-9 text-base text-foreground shadow-xs outline-none transition-[color,box-shadow] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-muted/40 md:h-9 md:text-sm',
          'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
          '[&>option]:bg-popover [&>option]:text-popover-foreground',
          className,
        )}
      >
        {children}
      </select>
      <BrandIcon
        name="chevron-down"
        className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  );
}

import * as React from 'react';

import { FIELD_CLASS } from '#app/lib/field-class';
import { cn } from '#app/lib/utils';

/** 44 px on a phone, 36 px from `md`. 16 px text on a phone, because iOS zooms the page into a smaller field. */
function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        FIELD_CLASS,
        'h-11 w-full px-3 py-1 text-base selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground md:h-9 md:text-sm',
        className,
      )}
      {...props}
    />
  );
}

export { Input };

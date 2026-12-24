import * as React from 'react';

import { FIELD_CLASS } from '#app/lib/field-class';
import { cn } from '#app/lib/utils';

/**
 * A field for more than one line, in the shape of `Input`. The height is the
 * caller's `rows`: a box that grows while a person types would push the page.
 */
function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(FIELD_CLASS, 'block w-full resize-y px-3 py-2 text-base leading-relaxed md:text-sm', className)}
      {...props}
    />
  );
}

export { Textarea };

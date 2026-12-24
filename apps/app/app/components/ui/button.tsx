import { CHOICE_PICKED_CLASS } from '#app/lib/choice-class';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '#app/lib/utils';

/**
 * A disabled FILLED button turns into a quiet grey one with words that still
 * read. Half-transparent teal measured 2.1:1 in light, and half-transparent red
 * was no better.
 */
const FILLED_DISABLED_CLASS = 'disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100';

const buttonVariants = cva(
  // `md:min-h-0`: a caller that asks for a 44 px target with `min-h-11` means a
  // thumb, so from `md` the size below decides alone and rows stay one height.
  // The gap is a variable for the same reason turned round: a caller's own
  // `gap-4` replaces the one class here, at every width.
  `inline-flex items-center justify-center gap-(--button-gap) [--button-gap:--spacing(2)] md:[--button-gap:--spacing(2.5)] whitespace-nowrap text-sm font-medium transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-60 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 aria-invalid:border-destructive-ink md:min-h-0 ${FOCUS_RING_CLASS}`,
  {
    variants: {
      variant: {
        default: `bg-primary text-primary-foreground hover:bg-primary/90 ${FILLED_DISABLED_CLASS}`,
        destructive: `bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:outline-destructive-ink dark:bg-destructive/60 dark:disabled:bg-muted ${FILLED_DISABLED_CLASS}`,
        // The door to something that cannot be taken back: red words in a red
        // hairline, so it is never mistaken for the quiet button beside it.
        // The filled `destructive` stays for the last step, in the dialog.
        'destructive-outline':
          'border border-destructive/40 bg-background text-destructive-ink hover:bg-destructive/10 focus-visible:outline-destructive-ink dark:bg-transparent',
        outline:
          'border border-muted-foreground/45 bg-background hover:bg-accent hover:text-accent-foreground dark:bg-muted/40 dark:hover:bg-muted/70',
        // The option that is set, in a row of buttons that switch something. Ink, like every picked chip.
        picked: `border ${CHOICE_PICKED_CLASS}`,
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      // ONE SCALE FROM `md`: 32, 36, 40 px, shared with every field, select and
      // switch (DESIGN.md section 6). `sm` is a row, `default` is a form, `lg`
      // is the one main action of a page. The icon grows with the step, 16, 20
      // and 24 px, and stands 10 px from the words. Below `md` every size is a
      // 44 px target or more, the floor a thumb needs.
      size: {
        default: "h-11 px-4 py-2 has-[>svg]:px-3 md:h-9 md:[&_svg:not([class*='size-'])]:size-5",
        sm: 'h-11 px-3 [--button-gap:--spacing(1.5)] has-[>svg]:px-2.5 md:h-8',
        lg: "h-12 px-6 has-[>svg]:px-4 md:h-10 md:[&_svg:not([class*='size-'])]:size-6",
        icon: "size-11 md:size-9 md:[&_svg:not([class*='size-'])]:size-5",
        'icon-sm': "size-11 md:size-8 md:[&_svg:not([class*='size-'])]:size-5",
        'icon-lg': "size-12 md:size-10 md:[&_svg:not([class*='size-'])]:size-6",
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : 'button';

  // `data-size` mirrors `ui/select`'s trigger: a size is the one thing about a
  // button a layout check needs to name, and reading it off the class list
  // would be reading the answer out of the question.
  return (
    <Comp
      data-slot="button"
      data-size={size ?? 'default'}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };

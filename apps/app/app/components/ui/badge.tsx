import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

const badgeVariants = cva(
  // INTER, IN SENTENCE CASE. A badge stands in a line beside a name, and a mono
  // tag there made two faces in one line (DESIGN.md section 4). Digits in it keep
  // one width, so a counter does not change the badge's size.
  `inline-flex items-center justify-center border px-2 py-0.5 text-xs font-medium tabular-nums w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none aria-invalid:border-destructive-ink transition-colors overflow-hidden ${FOCUS_RING_CLASS}`,
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground [a&]:hover:bg-primary/90',
        secondary: 'border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90',
        destructive:
          'border-transparent bg-destructive text-destructive-foreground [a&]:hover:bg-destructive/90 focus-visible:outline-destructive-ink dark:bg-destructive/60',
        outline: 'text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground',
        // DESIGN.md §3 carb-status "low" fill — the "you're on track" half of the
        // app's traffic-light colour language, exposed as a reusable variant
        // instead of every caller re-inlining the green recipe.
        success: 'border-transparent bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400',
        // Mirrors the amber "over goal" signal already used for the carb-goal bar
        // and habit strip (never red — see DESIGN.md §7/§9).
        warning: 'border-transparent bg-accent-amber-surface text-accent-amber',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'span';

  return <Comp data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };

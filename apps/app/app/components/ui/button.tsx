import { CHOICE_PICKED_CLASS } from '#app/lib/choice-class';
import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '#app/lib/utils';

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap text-sm font-medium transition-all cursor-pointer disabled:pointer-events-none disabled:opacity-60 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        // A disabled primary button turns into a quiet grey one with words that
        // still read. Half-transparent teal measured 2.1:1 in light.
        default:
          'bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100',
        destructive:
          'bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60',
        // The door to something that cannot be taken back: red words in a red
        // hairline, so it is never mistaken for the quiet button beside it.
        // The filled `destructive` stays for the last step, in the dialog.
        'destructive-outline':
          'border border-destructive/40 bg-background text-destructive-ink shadow-xs hover:bg-destructive/10 focus-visible:ring-destructive/20 dark:bg-transparent',
        outline:
          'border border-muted-foreground/45 bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-muted/40 dark:hover:bg-muted/70',
        // The option that is set, in a row of buttons that switch something. Ink, like every picked chip.
        picked: `border ${CHOICE_PICKED_CLASS} shadow-xs`,
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      // PHONE FIRST, DESKTOP UNCHANGED. Every size draws a 44 px target below
      // `md`, which is the floor a thumb needs, and falls back to the desktop
      // scale above it. The whole scale moved rather than the default alone:
      // `sm` and `icon-sm` are what dense rows reach for, and a 32 px button
      // beside a destructive one is where a mis-tap costs data.
      size: {
        default: 'h-11 px-4 py-2 has-[>svg]:px-3 md:h-9',
        sm: 'h-11 gap-1.5 px-3 has-[>svg]:px-2.5 md:h-8',
        lg: 'h-12 px-6 has-[>svg]:px-4 md:h-10',
        icon: 'size-11 md:size-9',
        'icon-sm': 'size-11 md:size-8',
        'icon-lg': 'size-12 md:size-10',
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

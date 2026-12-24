/**
 * One option in a small set: a toggle button that says whether it is picked in
 * `aria-pressed`, and paints it. Four screens drew this by hand with four
 * different heights; the height is the touch target, so it is decided once.
 */
import type { ComponentProps, ReactElement } from 'react';

import { CHOICE_IDLE_CLASS, CHOICE_PICKED_CLASS } from '#app/lib/choice-class';
import { cn } from '#app/lib/utils';

const CHIP_SIZE_CLASS = {
  md: 'min-h-11 px-3 py-2 text-sm',
  sm: 'min-h-10 px-3 py-1.5 text-[13px]',
} as const;

/**
 * @param isPressed - whether this option is picked.
 * @param size - `md` for the question a screen is about, `sm` for a long tag list.
 */
export function ChoiceChip({
  isPressed,
  size = 'md',
  className,
  ...props
}: ComponentProps<'button'> & { isPressed: boolean; size?: keyof typeof CHIP_SIZE_CLASS }): ReactElement {
  return (
    <button
      type="button"
      aria-pressed={isPressed}
      className={cn(
        'inline-flex items-center border text-left font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        CHIP_SIZE_CLASS[size],
        isPressed ?
          CHOICE_PICKED_CLASS
        : CHOICE_IDLE_CLASS,
        className,
      )}
      {...props}
    />
  );
}

/**
 * One option in a small set: a toggle button that says whether it is picked in
 * `aria-pressed`, and paints it. Four screens drew this by hand with four
 * different heights; the height is the touch target, so it is decided once.
 */
import type { ComponentProps, ReactElement } from 'react';

import { CHOICE_IDLE_CLASS, CHOICE_PICKED_CLASS } from '#app/lib/choice-class';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

/** Two heights under a thumb, one from `md`: 32 px, the small step of the control scale (DESIGN.md section 6). */
const CHIP_SIZE_CLASS = {
  md: 'min-h-11 px-3 py-2 text-sm md:min-h-8 md:py-1',
  sm: 'min-h-10 px-3 py-1.5 text-[13px] md:min-h-8 md:py-1 md:text-sm',
} as const;

/**
 * @param isPressed - whether this option is picked.
 * @param size - `md` for the question a screen is about, `sm` for a long tag list. They differ on a phone only.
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
        'inline-flex items-center border text-left font-medium transition-colors',
        FOCUS_RING_CLASS,
        CHIP_SIZE_CLASS[size],
        isPressed ? CHOICE_PICKED_CLASS : CHOICE_IDLE_CLASS,
        className,
      )}
      {...props}
    />
  );
}

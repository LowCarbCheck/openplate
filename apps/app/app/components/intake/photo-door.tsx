/**
 * The photo button: the camera, named in words, filled in the brand (M259, M260).
 *
 * ONE COMPONENT, TWO DOORS. The add sheet leads with it (`add-launcher.tsx`),
 * and so does every composer strip that owns its own camera: `/diary`,
 * `/dashboard` and `/pantry` (`intake-composer.tsx`). The operator asked for
 * the "same large button" on the strip after 0.48.0 put it in the sheet, so
 * the two draw this one element and cannot drift apart.
 *
 * LARGE ON A PHONE. The operator called the 44 px icon-only camera key "almost
 * hidden". So under a thumb the door is full width, 64 px tall (taller than
 * anything beside it), filled like the raised plus, square cornered like every
 * control in the app, with the camera glyph AND its name in words.
 *
 * THE MAIN ACTION ON A DESKTOP, which is 40 px, the top of the control scale
 * (DESIGN.md section 6). At 64 px beside 14 px text it read as a phone screen
 * stretched over a window (operator, 2026-12-24). The fill and the 24 px glyph
 * still make it the first thing to press.
 *
 * A BUTTON, NEVER A LINK. A navigation cannot open a camera: a browser only
 * honours a programmatic `input.click()` inside the gesture that asked for it.
 * The caller's `onClick` must call the capture hook's `capture()` first, with
 * nothing awaited before it, and the hidden input stays where the caller
 * renders it (`use-camera-capture.ts`). This component owns no camera.
 */
import type { ReactElement, Ref } from 'react';
import { BrandIcon } from '#app/components/brand-icons';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

interface PhotoDoorProps {
  /** The visible name: "Plate photo" where a meal is logged, "Photo" on the pantry. */
  label: string;
  /** Opens the camera. It must reach `capture()` synchronously, inside the tap. */
  onClick: () => void;
  /** The `data-slot` a check finds this door by, one per surface. */
  dataSlot: string;
  /** Extra classes, for the strip whose `row` layout gives the door its natural width from `md`. */
  className?: string;
  /**
   * The capture hook's `triggerRef`, where focus returns after a dismissed
   * camera. Left out where the hook's ref belongs to another element: the
   * sheet's door leaves it on the raised plus, which outlives the sheet.
   */
  ref?: Ref<HTMLButtonElement>;
}

export function PhotoDoor({ label, onClick, dataSlot, className, ref }: PhotoDoorProps): ReactElement {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      data-slot={dataSlot}
      className={cn(
        'flex min-h-16 w-full min-w-0 items-center justify-center gap-3 bg-primary text-primary-foreground px-4 text-base font-semibold shadow-sm transition-colors hover:bg-primary/90 active:bg-primary/85 motion-safe:active:scale-[0.99]',
        'md:min-h-10 md:gap-2.5 md:text-sm md:shadow-none',
        FOCUS_RING_CLASS,
        className,
      )}
    >
      <BrandIcon name="camera" className="size-6 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

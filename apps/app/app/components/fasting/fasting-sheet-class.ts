/**
 * The two sheets of `/fasting` (the care note and the end of a fast).
 *
 * On a phone they come up from the bottom edge, under the thumb. From `md` a
 * sheet as wide as the window would be a form of three fields across 1900 px,
 * so the same panel stands as a dialog: 512 px wide, in the middle, its top at
 * one fixed height.
 */
export const FASTING_SHEET_CLASS =
  'motion-reduce:transition-none motion-reduce:animate-none pb-[env(safe-area-inset-bottom)] md:top-[16vh] md:bottom-auto md:mx-auto md:max-w-lg md:border';

/** The sheet's title row and its body, 24 px in from the edge of the dialog. */
export const FASTING_SHEET_HEADER_CLASS = 'md:px-6 md:pt-6 md:pb-0';
export const FASTING_SHEET_BODY_CLASS = 'px-4 pb-4 md:px-6 md:pb-6';

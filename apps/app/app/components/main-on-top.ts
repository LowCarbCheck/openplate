/**
 * For a `PageSplit` whose side column is the smaller part of the story. Under
 * 1200 px of window the split puts the aside on top; with this class on the
 * split the main column stays there.
 */
export const MAIN_ON_TOP_CLASS = 'md:max-[75rem]:[&>[data-slot=page-split-aside]]:order-none';

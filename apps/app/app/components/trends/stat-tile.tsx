/**
 * One labelled figure in a row of stats: the recipe the weight card and the
 * range summary share.
 *
 * ── THE LADDER INSIDE A TILE ─────────────────────────────────────────────
 * A label, a figure and a note used to be 12px, 20px and 12px in one grey and
 * one case, so the label read as more of the same prose that sat around it.
 * The label now wears the section label recipe (`SECTION_EYEBROW_CLASS`, grey
 * capitals), which is what the rest of the app already means by "a name for
 * the thing below". The figure is the loudest thing in the tile, and a note
 * under it is quiet prose. Three tiers, three looks.
 *
 * ── A TILE HOLDS A FIGURE, NEVER A SENTENCE ──────────────────────────────
 * A sentence in the figure slot wrapped to five lines in a third of a card and
 * stretched the two tiles beside it to match. A stat that has no figure yet
 * does not get a tile: the caller says why in one line under the row.
 *
 * ── ONE COLUMN ON A PHONE, THREE FROM 560px ──────────────────────────────
 * Three tiles across a phone leave about 75px of content each, and a signed
 * figure with its unit does not fit that at 20px. So below 560px the tiles
 * stand under each other. The label is always on top, on a line of its own:
 * beside the figure it broke "Net carbs" in two and squeezed the note. On a
 * phone the note shares the figure's line, so three tiles stay short.
 *
 * ── NO BORDER ────────────────────────────────────────────────────────────
 * A tile always stands inside a card, and a bordered box in a bordered box is
 * two frames for one figure. A quiet fill marks it (DESIGN.md section 5).
 */
import type { HTMLAttributes, ReactNode } from 'react';

import { SECTION_EYEBROW_CLASS } from '#app/components/typography';
import { cn } from '#app/lib/utils';

/** The grid a run of tiles sits in. */
export const STAT_GRID_CLASS = 'grid grid-cols-1 gap-2 min-[560px]:grid-cols-3';

/**
 * A stat figure: the loudest thing in its tile, 24px from `lg`, and lined up
 * digit under digit. It stands alone with its unit, so both are in the mono
 * face. A mono space is as wide as a digit, so the gap before the unit is
 * pulled in. A third of a tablet's card has no room for "~1123 kcal" at 24px,
 * so there it keeps the phone's 20px.
 */
export const STAT_FIGURE_CLASS = 'text-xl font-semibold font-mono tabular-nums [word-spacing:-0.35em] lg:text-2xl';

/** The unit beside a figure, and the note under one. */
export const STAT_UNIT_CLASS = 'text-sm font-normal text-muted-foreground';
export const STAT_NOTE_CLASS = 'text-xs text-muted-foreground';

type StatTileProps = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
  /** What the figure measures, already translated. */
  label: string;
  /** The figure, and under it an optional note. */
  children: ReactNode;
};

/**
 * @param props - the label and the figure; anything else lands on the tile's own element.
 */
export function StatTile({ label, children, className, ...rest }: StatTileProps) {
  return (
    <div
      data-slot="stat-tile"
      className={cn('min-h-11 bg-muted/50 p-3 md:p-4', className)}
      {...rest}
    >
      <p className={cn(SECTION_EYEBROW_CLASS, 'mb-1')}>{label}</p>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 min-[560px]:block md:space-y-1">
        {children}
      </div>
    </div>
  );
}

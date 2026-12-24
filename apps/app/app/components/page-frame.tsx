/**
 * The one frame every page of the app stands in, and the columns inside it (DESIGN.md section 6, "The frame").
 *
 * WHO DRAWS WHAT. `AppWrapper` puts `PAGE_FRAME_CLASS` on the header's row and on the box around the page, so
 * the page title and the first line of the page start on the same x at every width. A page never draws the frame.
 * It opens with ONE `PageColumn` and, where it has a side column, puts a `PageSplit` inside:
 *
 *     // Forms, settings sub pages, legal text: a line of text stays readable, the rest of the frame is empty.
 *     <PageColumn width="reading" className="space-y-5 md:space-y-8">
 *       <PageIntro icon="mcp">...</PageIntro>
 *       <SettingsBlock />
 *     </PageColumn>
 *
 *     // Tables, Insights: the whole frame.
 *     <PageColumn width="full" className="space-y-4 md:space-y-8">...</PageColumn>
 *
 *     // A main column with a side column: the diary.
 *     <PageColumn width="full" className="space-y-6 md:space-y-8" {...swipeHandlers}>
 *       <StickySubheader>...</StickySubheader>
 *       <PageSplit
 *         aside={
 *           <>
 *             <DaySummary />
 *             <WeekStrip />
 *           </>
 *         }
 *         main={<Meals />}
 *       />
 *     </PageColumn>
 *
 * NEVER CENTRE AGAIN INSIDE THE FRAME. No `mx-auto` on a column from `md`: a page with a column of its own in the
 * middle is what gave the app three left edges.
 *
 * THE PHONE IS LEFT ALONE. Below `md` both widths are exactly `mx-auto max-w-2xl`, the wrapper every page had, so
 * moving a page onto these moves nothing there. Its own distances stay in the page's `className` (`space-y-5`)
 * and the desktop's 32 px go beside them (`md:space-y-8`).
 */
import type { ComponentProps, ReactElement, ReactNode } from 'react';

import { cn } from '#app/lib/utils';

/**
 * The frame: 1152 px of content (`max-w-6xl`), and beside it 16 px on a phone, 24 px from `md`, 32 px from `lg`.
 * The widest box is 76rem because the two gutters of 2rem are inside it.
 */
export const PAGE_FRAME_CLASS = 'mx-auto w-full max-w-[76rem] px-4 md:px-6 lg:px-8';

/** What each width is from `md`. Below it both are the phone's own column. */
const COLUMN_WIDTH_CLASS = {
  reading: 'md:mx-0 md:max-w-reading',
  full: 'md:mx-0 md:max-w-none',
} as const;

export interface PageColumnProps extends ComponentProps<'div'> {
  /** `reading` is 672 px at the left of the frame, or the frame where that is hardly wider. `full` is the frame. */
  width: keyof typeof COLUMN_WIDTH_CLASS;
}

/**
 * The page's outer element. It takes everything a `div` takes, a `data-slot` and touch handlers included.
 *
 * @param width - `reading` for text and forms, `full` for tables, Insights and a page with a `PageSplit`.
 * @param className - the page's rhythm, `space-y-6 md:space-y-8` for most pages.
 */
export function PageColumn({ width, className, ...props }: PageColumnProps): ReactElement {
  return (
    <div data-slot="page-column" {...props} className={cn('mx-auto max-w-2xl', COLUMN_WIDTH_CLASS[width], className)} />
  );
}

/**
 * Which column a phone draws first, and with `mixed`, neither: the two boxes dissolve below `md`, and what is in
 * them stands in one column in the order the page gives each part (`max-md:order-1`, `max-md:order-2`).
 */
export type PhoneOrder = 'aside-first' | 'main-first' | 'mixed';

export interface PageSplitProps extends Omit<ComponentProps<'div'>, 'children'> {
  /** The page's own subject, in the wide column. */
  main: ReactNode;
  /** What stands beside it, 340 px wide from 1200 px of window. A card in here pads 20 px there by itself. */
  aside: ReactNode;
  /** The phone's order, `aside-first` unless said otherwise. From `md` the aside is always on top or at the right. */
  phoneOrder?: PhoneOrder;
}

/**
 * A main column and a side column.
 *
 * From 1200 px of window they stand side by side, 32 px apart, and the side column is 340 px. From `md` to there
 * they are one column with the aside on top. On a phone they are one column in `phoneOrder`:
 *
 *     // The phone shows the meals first.
 *     <PageSplit phoneOrder="main-first" main={<Meals />} aside={<DaySummary />} />
 *
 *     // The phone puts a part of the main column between two parts of the aside.
 *     <PageSplit
 *       phoneOrder="mixed"
 *       aside={
 *         <>
 *           <WeekStrip className="max-md:order-1" />
 *           <Weight className="max-md:order-3" />
 *         </>
 *       }
 *       main={<Meals className="max-md:order-2" />}
 *     />
 *
 * THE DISTANCES ARE THE SPLIT'S. Both columns stack what they are given with the split's own gap: 24 px on a
 * phone, 32 px from `md`. So hand over the parts in a fragment and put no `space-y-*` around them. Another phone
 * distance is `className="gap-4 md:gap-8"`. The columns are flex columns, so a bare button in one would fill it:
 * give it `self-start`.
 *
 * @param main - the wide column.
 * @param aside - the side column.
 * @param phoneOrder - which of the two a phone draws first.
 */
export function PageSplit({
  main,
  aside,
  phoneOrder = 'aside-first',
  className,
  ...props
}: PageSplitProps): ReactElement {
  // THE DOCUMENT FOLLOWS THE PHONE, so there the keyboard and a screen reader meet the parts in the order they are
  // drawn. From `md` the grid and one `order` place them.
  const isMainFirst = phoneOrder === 'main-first';
  const columnClass = cn('flex min-w-0 flex-col gap-[inherit]', phoneOrder === 'mixed' && 'max-md:contents');

  const mainColumn = (
    <div
      key="main"
      data-slot="page-split-main"
      className={cn(columnClass, 'min-[75rem]:col-start-1 min-[75rem]:row-start-1')}
    >
      {main}
    </div>
  );
  const asideColumn = (
    <div
      key="aside"
      data-slot="page-split-aside"
      className={cn(
        columnClass,
        isMainFirst && 'md:max-[75rem]:-order-1',
        // `--card-pad` is every card's own padding (`app.css`), 24 px outside a side column.
        'min-[75rem]:col-start-2 min-[75rem]:row-start-1 min-[75rem]:[--card-pad:1.25rem]',
      )}
    >
      {aside}
    </div>
  );

  return (
    <div
      data-slot="page-split"
      {...props}
      className={cn(
        'flex flex-col gap-6 md:gap-8 min-[75rem]:grid min-[75rem]:grid-cols-[minmax(0,1fr)_21.25rem] min-[75rem]:items-start',
        className,
      )}
    >
      {isMainFirst ? [mainColumn, asideColumn] : [asideColumn, mainColumn]}
    </div>
  );
}

/**
 * The key under a macro bar: a dot, the macro's name and its figure.
 *
 * ONE KEY FOR EVERY MACRO BAR: the diary's "What you ate", the average day on Insights and its calorie split. Each of
 * the three had a grid of its own, so "Kohlenhydrate" broke in the middle of the word in one card and stood on two
 * lines in the next.
 *
 * FROM `md` it is one run of 12 px Inter that wraps between two macros and never inside one. A cell is as wide as its
 * words: with equal columns the longest name had the room of the shortest.
 *
 * ON A PHONE each card keeps the layout it was approved with (operator, 2026-12-24), so that part is the `phone` choice.
 *
 * SWITCHING THE BASIS MOVES NOTHING (DESIGN.md section 7). A cell also holds the figure of the other basis,
 * `invisible`, so it is as wide as the longer of the two; the phone's tiles have a width of their own and need none. A
 * macro with no share of its own on the chosen basis (the fibre by calories, whose energy is in the carb segment) keeps
 * its whole box the same way, and stands last. By grams it stands last too, but for the average day on a phone, which
 * was approved in the order of the bar.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import {
  DATA_ROW_CLASS,
  DATA_ROW_DOT_CLASS,
  DATA_ROW_LABEL_CLASS,
  DATA_ROW_VALUE_CLASS,
} from '#app/components/list-row';
import { MACRO_SWATCH_CLASS } from '#app/components/macro-ratio-bar';
import type { MacroShareKey } from '#app/lib/macro-ratio';
import type { MacroShareBasis } from '#app/lib/macro-share-basis';
import { cn } from '#app/lib/utils';

/** One macro of the key, with its finished figure on each basis. */
export interface MacroLegendEntry {
  macro: MacroShareKey;
  /** `null` where the bar draws no segment for this macro on that basis. */
  figures: Readonly<Record<MacroShareBasis, string | null>>;
}

/** The macro's name beside its dot. */
const MACRO_NAME_KEY = {
  carbs: 'diary.macros.carbs',
  fiber: 'diary.macros.fiber',
  protein: 'diary.macros.protein',
  fat: 'diary.macros.fat',
} satisfies Record<MacroShareKey, string>;

const OTHER_BASIS = { kcal: 'grams', grams: 'kcal' } satisfies Record<MacroShareBasis, MacroShareBasis>;

/** The class lists of the key's parts. */
interface LegendClasses {
  list: string;
  cell: string;
  dot: string;
  name: string;
  figure: string;
}

/** The one layout from `md`. */
const DESKTOP: LegendClasses = {
  list: 'md:flex md:flex-wrap md:gap-x-4 md:gap-y-1',
  cell: 'md:flex-none md:flex-nowrap md:gap-1.5 md:bg-transparent md:p-0',
  dot: 'md:size-2 md:rounded-full',
  name: 'md:font-normal md:whitespace-nowrap',
  figure: 'md:-ml-0.5 md:grid md:font-body md:text-xs md:font-normal md:whitespace-nowrap md:text-muted-foreground',
};

/**
 * The phone layouts: `tiles` is the diary's four filled boxes, `columns` the two columns of the average day, whose
 * first one may grow for a long name, and `line` the calorie split's one run of words.
 */
const PHONE = {
  tiles: {
    list: 'grid grid-cols-2 gap-2 @lg/ate:grid-cols-4',
    cell: cn(DATA_ROW_CLASS, 'min-w-0 flex-wrap gap-x-1.5 gap-y-0 p-2'),
    dot: cn(DATA_ROW_DOT_CLASS, 'size-2.5'),
    name: cn(DATA_ROW_LABEL_CLASS, 'min-w-0 break-words text-xs'),
    figure: cn(DATA_ROW_VALUE_CLASS, 'text-foreground'),
  },
  columns: {
    list: 'grid grid-cols-[minmax(max-content,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs text-muted-foreground sm:grid-cols-4',
    cell: 'inline-flex items-center gap-1.5',
    dot: 'size-2 shrink-0 rounded-full',
    name: '',
    figure: '-ml-0.5 grid whitespace-nowrap tabular-nums',
  },
  line: {
    list: 'flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground',
    cell: 'inline-flex items-center gap-1.5',
    dot: 'size-2.5 shrink-0',
    name: '',
    figure: '-ml-0.5 grid whitespace-nowrap tabular-nums',
  },
} satisfies Record<string, LegendClasses>;

/**
 * @param entries - the macros, in the order the bar draws its segments.
 * @param basis - the share the bar above draws.
 * @param phone - the layout below `md`.
 */
export function MacroLegend({
  entries,
  basis,
  phone,
}: {
  entries: readonly MacroLegendEntry[];
  basis: MacroShareBasis;
  phone: keyof typeof PHONE;
}): ReactElement {
  const { t } = useTranslation();
  const classes = PHONE[phone];
  return (
    <dl data-slot="macro-breakdown" data-basis={basis} className={cn(classes.list, DESKTOP.list)}>
      {entries.map(({ macro, figures }) => {
        const shown = figures[basis];
        const other = figures[OTHER_BASIS[basis]];
        return (
          <div
            key={macro}
            data-slot="macro-share-cell"
            data-macro={macro}
            className={cn(
              classes.cell,
              DESKTOP.cell,
              macro === 'fiber' && 'md:order-last',
              macro === 'fiber' && (phone === 'tiles' || shown === null) && 'order-last',
              shown === null && 'invisible',
            )}
          >
            <span className={cn(classes.dot, DESKTOP.dot, MACRO_SWATCH_CLASS[macro])} aria-hidden="true" />
            <dt className={cn(classes.name, DESKTOP.name)}>{t(MACRO_NAME_KEY[macro])}</dt>
            <dd className={cn(classes.figure, DESKTOP.figure)}>
              <span data-slot="macro-share" className="col-start-1 row-start-1">
                {shown ?? other}
              </span>
              {shown !== null && other !== null && other !== shown && (
                <span
                  aria-hidden="true"
                  className={cn('invisible col-start-1 row-start-1', phone === 'tiles' && 'max-md:hidden')}
                >
                  {other}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

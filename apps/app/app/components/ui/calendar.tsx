import { BrandIcon } from '#app/components/brand-icons';
import { useTranslation } from 'react-i18next';
import { DayPicker, type ChevronProps, type DayPickerProps } from 'react-day-picker';

import { cn } from '#app/lib/utils';
import { buttonVariants } from '#app/components/ui/button';
import { calendarLocale } from '#app/i18n/calendar-locale';

export type CalendarProps = DayPickerProps;

/**
 * v10's single `components.Chevron` renderer (it replaced v8's
 * `IconLeft`/`IconRight` pair). Defined at module scope — and referenced
 * through a module-scope `components` object — so react-day-picker sees the
 * same component identity on every render of `Calendar`.
 */
function CalendarChevron({ orientation, className, size }: ChevronProps) {
  return orientation === 'left' ?
      <BrandIcon name="chevron-left" className={cn('size-4', className)} size={size} />
    : <BrandIcon name="chevron-right" className={cn('size-4', className)} size={size} />;
}

const CALENDAR_COMPONENTS = { Chevron: CalendarChevron };

/**
 * How wide one column is on a phone.
 *
 * SEVEN COLUMNS CANNOT ALL BE 44 PX WIDE on a 320 px screen: 7 x 44 is 308
 * before any gutter, and the popover this sits in is sized by its content, so
 * a fixed 44 would push the picker past the narrowest phone the app promises
 * to fit. The height is the part of a tap target that is always affordable, so
 * that is pinned at 44 and the width takes whatever the row has, capped at 44
 * so a wide phone does not draw a stretched month. Above `md` the desktop
 * `w-9` takes over and this never applies.
 */
const CELL_WIDTH = 'w-[calc((100vw-3.5rem)/7)] max-w-11';

/**
 * The two month arrows. From `md` they are quiet 32 px keys on the caption's own
 * line, inside the picker's padding. They used to stand in the popover's corners,
 * because the nearest positioned box was the popover, not the months.
 */
const MONTH_ARROW_CLASS = cn(
  buttonVariants({ variant: 'outline', size: 'icon-sm' }),
  'bg-transparent opacity-50 hover:opacity-100 focus-visible:opacity-100',
  'md:border-transparent md:text-muted-foreground md:opacity-100 md:hover:text-foreground md:aria-disabled:opacity-50',
);

/**
 * shadcn-style wrapper around react-day-picker v10. v10 reworked the theming
 * API from v8's flat classname list to the `UI`/`DayFlag`/`SelectionState`
 * enum keys (see `react-day-picker`'s `UI.d.ts`) and replaced the old
 * `components={{ IconLeft, IconRight }}` pair with a single `components.Chevron`
 * renderer — the shadcn v8 snippet doesn't drop in as-is, so this mapping was
 * built directly against the installed v10.0.1 types rather than copied.
 * Selected day gets the app's teal primary; today gets a subtle ring rather
 * than a filled background, so "today" and "selected" stay visually distinct.
 *
 * THE LOCALE IS THE APP LANGUAGE BY DEFAULT, set here rather than at each call
 * site so that no picker can forget it: without one, react-day-picker draws
 * `Su Mo Tu` and an English month on every screen (M251 spec 01). A caller may
 * still pass its own `locale`, which wins because `props` is spread last.
 */
function Calendar({ className, classNames, showOutsideDays = true, ...props }: CalendarProps) {
  const { i18n } = useTranslation();
  return (
    <DayPicker
      locale={calendarLocale(i18n.language)}
      showOutsideDays={showOutsideDays}
      className={cn('p-1 md:p-3', className)}
      classNames={{
        months: 'flex flex-col sm:flex-row gap-2 md:relative',
        month: 'flex flex-col gap-4',
        month_caption: 'flex justify-center pt-1 relative items-center w-full min-h-11 md:min-h-8 md:pt-0',
        caption_label: 'text-sm font-medium',
        // `z-10`: the caption is a positioned box that comes later and lies over the arrows, so it took their taps.
        nav: 'flex items-center justify-between absolute inset-x-0 top-0 z-10',
        button_previous: MONTH_ARROW_CLASS,
        button_next: MONTH_ARROW_CLASS,
        month_grid: 'w-full border-collapse',
        weekdays: 'flex gap-0.5 md:gap-0',
        weekday: `text-muted-foreground ${CELL_WIDTH} text-xs font-normal md:w-9`,
        week: 'flex w-full mt-1.5 gap-0.5 md:mt-2 md:gap-0',
        day: 'relative p-0 text-center text-sm focus-within:relative focus-within:z-20',
        day_button: cn(
          buttonVariants({ variant: 'ghost' }),
          `h-11 ${CELL_WIDTH} p-0 font-normal tabular-nums aria-selected:opacity-100 md:h-9 md:w-9`,
        ),
        range_start: 'day-range-start',
        range_end: 'day-range-end',
        selected:
          '[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary [&>button]:hover:text-primary-foreground [&>button]:focus:bg-primary [&>button]:focus:text-primary-foreground',
        today: '[&>button]:ring-2 [&>button]:ring-primary/50 [&>button]:font-semibold',
        outside: 'text-muted-foreground opacity-50',
        disabled: 'text-muted-foreground opacity-40 line-through',
        hidden: 'invisible',
        ...classNames,
      }}
      components={CALENDAR_COMPONENTS}
      {...props}
    />
  );
}
Calendar.displayName = 'Calendar';

export { Calendar };

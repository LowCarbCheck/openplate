/**
 * The seven-day habit strip, one mark per day, oldest first, each linking to its
 * own `/diary?date=` view. Two-state (logged/none) until a carb ceiling is
 * set, then three-state (met/over/none) with an explanatory legend. Today is
 * ringed. Calm by design: a gap is just an empty dot, never a "broken streak".
 * Only the diary draws it.
 */
import { useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Figures } from '#app/components/figures';
import { Link } from '#app/components/link';
import type { HabitStripDay, HabitStripStatus } from '#app/models/habit-strip';
import { dateLabelLocale } from '#app/i18n/date-locale';
import { FOCUS_RING_INSET_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

/**
 * The narrow slice of i18next's `t` the label helper depends on, declared
 * locally rather than imported, the same convention `hero-stat.tsx` and
 * `macro-gaps.ts` follow.
 */
type Translate = (key: string, params?: Readonly<Record<string, string | number | boolean | Date>>) => string;

/**
 * The mark per state: a teal dot for met/logged, an amber SQUARE (never red) for
 * over, a hollow dot for none. The shape says "over" to an eye that does not
 * tell amber from teal.
 */
const HABIT_DOT_CLASS = {
  met: 'rounded-full bg-primary',
  logged: 'rounded-full bg-primary',
  over: 'bg-accent-amber',
  none: 'rounded-full border border-muted-foreground/60',
} satisfies Record<HabitStripStatus, string>;

/** Screen-reader suffix describing a day's dot state. */
function habitDayLabel(day: HabitStripDay, t: Translate): string {
  return t(`diary.habit.${day.status}`, { date: day.date });
}

/**
 * ON A PHONE THE STRIP LIES ON THE PAGE: seven links across the full width, 44 px
 * each, because at 18 px with no gap between them one of seven was a mis-tap. The
 * line that counts the days and the key stand under it.
 *
 * FROM `md` IT IS A CARD in the side column, like the day's summary beside it: the
 * count first, then the seven days, then the key. Where that card is as wide as
 * the page (a window under 1200 px), the words stand at the left and the days at
 * the right, so seven dots are not spread over 700 px.
 *
 * @param days - the seven days, oldest first.
 * @param loggedCount - how many of them hold an entry.
 * @param hasCeiling - whether a day can be over a goal, which is what the key explains.
 * @param className - where the page places it.
 */
export function HabitStrip({
  days,
  loggedCount,
  hasCeiling,
  className,
}: {
  days: HabitStripDay[];
  loggedCount: number;
  hasCeiling: boolean;
  className?: string;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const weekday = useMemo(
    () => new Intl.DateTimeFormat(dateLabelLocale(i18n.language), { timeZone: 'UTC', weekday: 'short' }),
    [i18n.language],
  );
  return (
    <section
      data-slot="habit-strip"
      className={cn('@container/week md:border md:bg-card md:p-(--card-pad)', className)}
    >
      <div className="flex flex-col gap-1.5 md:gap-3 md:@xl/week:flex-row md:@xl/week:items-center md:@xl/week:justify-between md:@xl/week:gap-8">
        <div className="flex w-full items-center md:order-2 md:-mx-1 md:w-auto md:@xl/week:w-96">
          {days.map((day) => (
            <Link
              key={day.date}
              to={`/diary?date=${day.date}`}
              data-slot="habit-day"
              title={day.date}
              aria-label={habitDayLabel(day, t)}
              className={cn(
                'flex min-h-11 grow basis-0 flex-col items-center justify-center gap-1.5 px-0.5 py-1 md:min-h-13 md:gap-2.5 md:transition-colors md:hover:bg-muted',
                FOCUS_RING_INSET_CLASS,
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'text-[11px] leading-none md:text-xs md:leading-none',
                  day.isToday ? 'font-semibold text-foreground' : 'text-muted-foreground',
                )}
              >
                {weekday.format(new Date(`${day.date}T00:00:00Z`))}
              </span>
              <span
                className={cn(
                  'h-2.5 w-2.5 transition-colors md:size-3',
                  HABIT_DOT_CLASS[day.status],
                  day.isToday && 'ring-2 ring-primary/40 ring-offset-1 ring-offset-background md:ring-offset-card',
                )}
              />
            </Link>
          ))}
        </div>
        {/* `contents` in the narrow card, so the days can stand between the count and the key. */}
        <div className="flex flex-col gap-1.5 md:contents md:@xl/week:flex md:@xl/week:gap-2">
          <span className="text-xs text-muted-foreground md:order-1 md:text-sm md:font-medium md:text-foreground">
            <Figures text={t('diary.habit.summary', { logged: loggedCount, total: days.length })} />
          </span>
          {hasCeiling && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground md:order-3 md:gap-x-4">
              <span className="inline-flex items-center gap-1 md:gap-1.5">
                <span className="h-2 w-2 rounded-full bg-primary" /> {t('diary.habit.underGoal')}
              </span>
              <span className="inline-flex items-center gap-1 md:gap-1.5">
                <span className="h-2 w-2 bg-accent-amber" /> {t('diary.habit.overGoal')}
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

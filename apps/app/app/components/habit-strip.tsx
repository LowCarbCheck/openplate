/**
 * The seven-day habit strip — one dot per day (oldest → today), each linking to
 * its own `/diary?date=` view. Two-state (logged/none) until a carb ceiling is
 * set, then three-state (met/over/none) with an explanatory legend. Today is
 * ringed. Calm by design — a gap is just an empty dot, never a "broken streak".
 *
 * Extracted from `diary.tsx`, where it was module-private, so `/dashboard`'s
 * week tile can render THE strip rather than a second copy of the same dots
 * (and a second, drifting `HABIT_DOT_CLASS` map).
 */
import { useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Figures } from '#app/components/figures';
import { Link } from '#app/components/link';
import type { HabitStripDay, HabitStripStatus } from '#app/models/habit-strip';
import { dateLabelLocale } from '#app/i18n/date-locale';
import { cn } from '#app/lib/utils';

/**
 * The narrow slice of i18next's `t` the label helper depends on, declared
 * locally rather than imported — the same convention `hero-stat.tsx` and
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

export function HabitStrip({
  days,
  loggedCount,
  hasCeiling,
  showLegend = true,
  emptyLabel,
  dense = false,
}: {
  days: HabitStripDay[];
  loggedCount: number;
  hasCeiling: boolean;
  /**
   * Whether to draw the under/over-goal legend under the dots. `/diary` keeps
   * it (it is where the meaning is taught); `/dashboard`'s glance tile turns it
   * off — the tile has no room for it, and repeating the lesson on a second
   * screen is the duplication the nav catalog exists to avoid.
   */
  showLegend?: boolean;
  /**
   * Replaces the "Logged 0 of the last 7 days" line on a device with nothing
   * logged in the window. `/diary` deliberately doesn't pass one — it has its
   * own empty states below the strip — while `/dashboard`'s week tile is the
   * whole surface, so a bare zero there is the only thing it would say.
   */
  emptyLabel?: string;
  /**
   * Narrow-column layout for `/dashboard`'s half-width week tile (~10rem of
   * content at 375 px). Two differences, both scoped to this flag so `/diary`'s
   * full-width strip renders byte-identically:
   *
   * - The dots spread across the full row (`grow` + `px-0.5`) instead of each
   *   carrying a fixed 4 px of horizontal padding. Seven fixed dots need 126 px
   *   and overflow the tile; growing them makes the row fit ANY width down to
   *   ~77 px, and the tap target gets WIDER, not narrower, because the free
   *   space is handed to the links rather than left as dead gutter.
   * - The "Logged N of the last 7 days" line moves under the dots instead of
   *   sitting beside them, which is the only place it fits in this column.
   *
   * A PHONE now gets the second of those two anyway, dense or not. Each dot is
   * a link to a day, and the mobile audit measured them at 18 by 18 px with no
   * gap between them: seven links that small, touching, are one mis-tap. The
   * row therefore spreads its dots across the full width below `md` and gives
   * each link the app's 44 px floor, which needs the whole row, so the summary
   * line moves under them. At `md` and up the strip is the old one, pointer
   * sized, and `dense` keeps the spread layout at every width.
   */
  dense?: boolean;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const weekday = useMemo(
    () => new Intl.DateTimeFormat(dateLabelLocale(i18n.language), { timeZone: 'UTC', weekday: 'short' }),
    [i18n.language],
  );
  return (
    <div className="space-y-1.5">
      <div className={cn('flex flex-col gap-1.5', !dense && 'md:flex-row md:items-center md:gap-3')}>
        <div className={cn('flex w-full items-center', !dense && 'md:w-auto')}>
          {days.map((day) => (
            <Link
              key={day.date}
              to={`/diary?date=${day.date}`}
              data-slot="habit-day"
              title={day.date}
              aria-label={habitDayLabel(day, t)}
              className={cn(
                'flex min-h-11 grow basis-0 flex-col items-center justify-center gap-1.5 px-0.5 py-1',
                !dense && 'md:min-h-0 md:min-w-9 md:grow-0 md:p-1',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'font-label text-[11px] leading-none',
                  day.isToday ? 'font-bold text-foreground' : 'text-muted-foreground',
                )}
              >
                {weekday.format(new Date(`${day.date}T00:00:00Z`))}
              </span>
              <span
                className={cn(
                  'h-2.5 w-2.5 transition-colors',
                  HABIT_DOT_CLASS[day.status],
                  day.isToday && 'ring-2 ring-primary/40 ring-offset-1 ring-offset-background',
                )}
              />
            </Link>
          ))}
        </div>
        <span className="text-xs text-muted-foreground">
          {loggedCount === 0 && emptyLabel !== undefined ?
            emptyLabel
          : <Figures text={t('diary.habit.summary', { logged: loggedCount, total: days.length })} />}
        </span>
      </div>
      {showLegend && hasCeiling && (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-primary" /> {t('diary.habit.underGoal')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 bg-accent-amber" /> {t('diary.habit.overGoal')}
          </span>
        </div>
      )}
    </div>
  );
}

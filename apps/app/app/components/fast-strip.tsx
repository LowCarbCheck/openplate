/**
 * The Overview page's fasting strip, present ONLY while a fast is scheduled
 * or running (M132). Deliberately the slimmest module on the page: the
 * Overview budget is one phone screen with no scroll and the shipped three
 * modules already spend it, so this costs ~73 px of scroll on a 375x667
 * phone and earns it by being the only time-sensitive fact on the screen.
 * That is why it sits ABOVE the glance row rather than below, the thing that
 * falls off the fold should be the thing that is not moving.
 *
 * Ticks at MINUTE resolution (60 s), because minutes are the smallest unit it
 * renders. The second-resolution countdown lives on `/fasting`, which is one
 * tap away through this very row.
 *
 * Not a `Card`: a `Card` would bring `p-6` plus a header/content split, and the
 * whole point is that this is ONE ROW. It borrows `Card`'s resting look
 * (`border bg-card`, no radius and no shadow, DESIGN.md section 5) so it reads as
 * a sibling of the tiles below without paying their padding.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';
import { Link } from '#app/components/link';
import { SECTION_EYEBROW_CLASS } from '#app/components/typography';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';
import { useCurrentFast } from '#app/hooks/use-current-fast';
import { useFeatureGate } from '#app/hooks/use-feature-gate';
import { formatFastDuration, formatFastOvertime, resolveFastTimeline } from '#app/models/fasting';
import type { LocalFast } from '#app/lib/local-store';

/** Minutes are the smallest unit this strip renders, so a faster tick buys nothing. */
const STRIP_TICK_MS = 60_000;

/** The row's inputs. The CALLER owns the clock, so the row is pure to render. */
export interface FastStripRowProps {
  /** The open fast. The caller decides visibility; there is no empty branch here. */
  fast: LocalFast;
  /** The clock reading every figure is derived against. */
  nowMs: number;
  /** The strip's place on the page, passed to the row. */
  className?: string;
}

/**
 * The row itself, prop-driven. Separate from {@link FastStrip} so it stays
 * renderable under `renderToStaticMarkup`, which can never run the hook's
 * effects, exactly as `FastChip` is separate from `FastChipSlot`.
 */
export function FastStripRow({ fast, nowMs, className }: FastStripRowProps): ReactElement {
  const { t } = useTranslation();
  const timeline = resolveFastTimeline(fast, nowMs);

  // Terminal statuses are unreachable here, `selectCurrentFast` only ever
  // returns an open fast, so this is a two-arm branch, not a switch with dead
  // arms.
  const isScheduled = timeline.status === 'scheduled';
  const eyebrow = isScheduled ? t('fasting.strip.scheduled') : t('fasting.strip.fasting');
  const elapsed = formatFastDuration(timeline.elapsedMs, t);
  const line =
    isScheduled ? t('fasting.strip.scheduledLine', { duration: formatFastDuration(timeline.startsInMs, t) })
    : timeline.hasReachedTarget ?
      t('fasting.strip.overtimeLine', { elapsed, overtime: formatFastOvertime(timeline.overtimeMs, t) })
    : t('fasting.strip.activeLine', { elapsed, remaining: formatFastDuration(timeline.remainingMs, t) });

  return (
    <Link
      to="/fasting"
      className={cn(
        'flex items-center gap-3 border bg-card px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-primary/5 md:px-(--card-pad) md:py-3',
        FOCUS_RING_CLASS,
        className,
      )}
    >
      <BrandIcon name="fasting" className="size-4 shrink-0 text-primary md:size-5" />
      <span className="min-w-0 flex-1">
        {/*
          The `SectionEyebrow` recipe, by its exported class string rather than
          the component, because that primitive renders a block-level `<p>` and
          this needs a `<span>` inside an anchor. Sharing the constant keeps a
          token change landing in both, which a hand-copied string did not: this
          span was still teal, at 11px with wide tracking, after the component
          went grey.
        */}
        <span className={cn('block', SECTION_EYEBROW_CLASS)}>{eyebrow}</span>
        <span className="block truncate text-sm font-medium tabular-nums">{line}</span>
      </span>
      <BrandIcon name="chevron-right" className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

/**
 * The strip's container: asks the device whether a fast is open and renders
 * nothing when none is.
 *
 * The page no longer decides this. `/dashboard` used to read the fasts table in
 * its own `clientLoader` and pass the row down, which meant a fast that started
 * or ended on `/fasting` only reached this row on the next navigation. The hook
 * re-reads on every write to the `fasts` table, so the strip appears and
 * disappears when the fast does, and the two surfaces that show a running fast
 * now share one implementation.
 */
export function FastStrip({ className }: { className?: string }): ReactElement | null {
  const { fast, nowMs } = useCurrentFast({ intervalMs: STRIP_TICK_MS });
  // The dashboard's row is the live chip's twin and is gated with it (M2/05).
  const { isOpen: isFastingOpen } = useFeatureGate('fasting', { isReady: fast !== null });
  if (fast === null || !isFastingOpen) return null;
  return <FastStripRow fast={fast} nowMs={nowMs} className={className} />;
}

/**
 * The header's fasting chip, present ONLY while a fast is scheduled or
 * running, on every route, as the app's one always-visible piece of live data.
 *
 * Why the header and not a page: a fast is the only fact in openplate that is
 * true while you are looking at some other screen. Putting it in the chrome is
 * what lets `/dashboard`'s `FastStrip` stay a dashboard concern rather than
 * becoming the only place the hours are visible.
 *
 * SIZE IS THE CONTRACT. The pill is `min-h-9` inside a `min-h-16` header, so it
 * cannot change the header's height. A stage label only appears from `md:` up,
 * where there is room for it.
 *
 * IT ARRIVES LATE, AND IT MUST MOVE NOTHING ALREADY DRAWN. A running fast is
 * read from the device after the first paint, so the pill comes a frame after
 * the avatar. It sits in `app-wrapper.tsx` as a SIBLING BEFORE the avatar
 * group, not inside it: the group is anchored to the header's right edge and
 * keeps its start edge, and the only thing that gives way is the page title,
 * which is the one box in the bar that can be shorter. Inside the group it
 * widened the group, and the group's left edge moved 68 px (the pill's 56 px
 * and the 12 px gap). Nothing is reserved for it: most people have no fast.
 * `tests/e2e/header-fast-chip-moves-nothing.spec.ts` reads it.
 *
 * Overtime is NOT amber. Fasting past the target is the normal, intended
 * outcome, and colouring it as a warning would turn a good outcome into an
 * alarm. The chip shows the elapsed figure and nothing else changes.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';

import { Link } from '#app/components/link';
import { useCurrentFast } from '#app/hooks/use-current-fast';
import { useFeatureGate } from '#app/hooks/use-feature-gate';
import { usePulseToday } from '#app/hooks/use-pulse-today';
import { othersFastingLine } from '#app/lib/pulse';
import { formatFastDuration, resolveFastTimeline } from '#app/models/fasting';
import { stageAt } from '#app/models/fasting-stages';
import type { LocalFast } from '#app/lib/local-store';

/** The chip's inputs. The PARENT owns the clock, so the chip is pure to render. */
export interface FastChipProps {
  /** The open fast. The caller decides visibility; there is no empty branch here. */
  fast: LocalFast;
  /** The clock reading every figure is derived against. */
  nowMs: number;
  /**
   * The fasting stage, e.g. "Fat burning", shown from `md:` up after a middle
   * dot. A STRING, not a stage id: the stage module is its own concern and the
   * chip should not grow an opinion about how stages are named.
   */
  stageLabel?: string;
  /**
   * How many OTHER people on this instance are fasting right now, or null when
   * there is no figure to name. It reaches the person through the `aria-label`
   * only: the pill has no room for a second sentence, and the count is company
   * rather than data, so it belongs where the whole state is already read out.
   */
  othersFasting?: number | null;
}

/**
 * The chip. Tokens only, never a colour literal: the brand teal is defined in
 * `openplate-brand` and reaches this file as `primary`.
 */
export function FastChip({ fast, nowMs, stageLabel, othersFasting = null }: FastChipProps): ReactElement {
  const { t } = useTranslation();
  const timeline = resolveFastTimeline(fast, nowMs);

  // Terminal statuses are unreachable here, `selectCurrentFast` only ever
  // returns an open fast, so this is a two-arm branch, not a switch with dead
  // arms.
  const isScheduled = timeline.status === 'scheduled';
  const duration = formatFastDuration(isScheduled ? timeline.startsInMs : timeline.elapsedMs, t);
  const text = isScheduled ? t('fasting.chip.startsIn', { duration }) : duration;
  const stateLabel =
    isScheduled ? t('fasting.chip.scheduledLabel', { duration }) : t('fasting.chip.activeLabel', { duration });
  // A second sentence, appended rather than woven in, so the state is read out
  // first and unchanged whether or not the instance has a figure to add.
  const label =
    othersFasting === null ? stateLabel : `${stateLabel} ${t('pulse.fasting.others', { count: othersFasting })}`;

  // `mr-1` tops the header row's 8 px gap up to the 12 px the chip has always kept
  // from the avatar, and `ml-auto` keeps it against the avatar group whatever the
  // title slot beside it does. `shrink-0` so the title truncates before this does.
  return (
    <Link
      to="/fasting"
      aria-label={label}
      className="ml-auto mr-1 inline-flex min-h-9 shrink-0 items-center gap-1.5 border border-primary/30 bg-primary/5 px-2.5 text-xs font-medium font-mono tabular-nums text-primary hover:bg-primary/10"
    >
      <BrandIcon name="fasting" className="size-3.5 shrink-0" />
      <span>{text}</span>
      {/* The `aria-label` on the anchor above already carries the whole
          sentence, so this is presentation only and needs no separator of its
          own for assistive tech. */}
      {stageLabel !== undefined && <span className="hidden md:inline">{`· ${stageLabel}`}</span>}
    </Link>
  );
}

/**
 * The chip's container: asks the device whether a fast is open and renders
 * nothing when none is. Separate from `FastChip` so the chip itself stays
 * prop-driven and testable under `renderToStaticMarkup`, which can never run
 * the hook's effects.
 */
export function FastChipSlot(): ReactElement | null {
  const { t } = useTranslation();
  const { fast, nowMs } = useCurrentFast();
  // THE LIVE CHIP IS PART OF FASTING, so a closed plan does not draw it (M2/05,
  // ADR-0024). The running fast itself stays on `/fasting`, where it can be
  // ended. Held from the first render in which a fast exists: this slot mounts
  // once per visit, at boot, long before there is anything to draw.
  const { isOpen: isFastingOpen } = useFeatureGate('fasting', { isReady: fast !== null });
  // Nothing is asked of the server while no fast is open, which is most of this
  // component's life on every route. See `use-pulse-today.ts` for why that is an
  // option on the hook and not a conditional call.
  const pulseToday = usePulseToday({ enabled: fast !== null && isFastingOpen });
  if (fast === null || !isFastingOpen) return null;

  // A SCHEDULED fast carries no stage: nothing has started, so there is
  // nothing happening in the body to name, and `stageAt(0)` would confidently
  // report "Digesting" about a fast that begins tonight.
  const timeline = resolveFastTimeline(fast, nowMs);
  const stageLabel = timeline.status === 'scheduled' ? undefined : t(stageAt(timeline.elapsedMs).nameKey);

  return <FastChip fast={fast} nowMs={nowMs} stageLabel={stageLabel} othersFasting={othersFastingLine(pulseToday)} />;
}

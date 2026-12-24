/**
 * "Your usual breakfast", under the intake input on `/add` and `/scan`
 * (M227/01).
 *
 * ── What it is for ───────────────────────────────────────────────────────
 *
 * Somebody who eats the same porridge every morning should not have to search
 * for it every morning. The section offers what this person normally eats AT
 * THIS TIME OF DAY. A tap opens a small dialog naming the offer and letting
 * the person adjust the portion (default 100%, exactly what was recorded);
 * confirming there is what logs it into today's slot. This replaced a bare
 * one-tap log after a product review: a habit is still one tap away, it is
 * just a tap on "confirm" instead of on the chip itself.
 *
 * ── It does not choose the slot ──────────────────────────────────────────
 *
 * The slot is a PROP, resolved by the screen that renders this: `/add` from
 * `mealTypeForTime`, `/scan` from `mealTypeForCapture`. The section is
 * deliberately NOT independently slot-selectable, it mirrors the default the
 * route already computed for a fresh log, so the offer and the entry it
 * produces can never disagree. A picker here would be a second answer to a
 * question the route has already answered. The confirm dialog inherits this:
 * it adjusts the PORTION and nothing else, on purpose, there is no slot
 * control inside it either.
 *
 * ── Empty renders nothing ────────────────────────────────────────────────
 *
 * No placeholder, no "nothing usual yet" panel. A person with no habit yet has
 * nothing to gain from a box telling them so, and the screen's real input sits
 * directly above.
 *
 * ── Presentational ───────────────────────────────────────────────────────
 *
 * Props only, no store read, no clock (the dialog's open/scale state is
 * local UI state, not a store read). The offers come from the route's loader
 * and the confirm tap posts back to the route's own action, which is where
 * the write lives (`#app/lib/usual-at-slot`).
 */
import { useId, useState, type ReactElement } from 'react';
import { useFetcher } from 'react-router';
import { useTranslation } from 'react-i18next';
import { displayFoodName } from '#app/lib/food-name';
import { Figures } from '#app/components/figures';
import { BrandIcon } from '#app/components/brand-icons';

import type { MealType } from '#types/enums';
import type { UsualAtSlotOffer } from '#app/lib/local-store';
import { LOG_USUAL_INTENT } from '#app/lib/usual-at-slot';
import { SectionEyebrow } from '#app/components/typography';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '#app/components/ui/alert-dialog';
import { Button } from '#app/components/ui/button';
import { Label } from '#app/components/ui/label';

/**
 * The percentages the confirm dialog's portion stepper offers, in display
 * order. 100 is always present: it is the default, and it is today's exact
 * recorded amount, unscaled.
 */
const SCALE_PERCENT_STEPS: readonly number[] = [50, 75, 100, 125, 150, 200];

/**
 * Moves one step along `SCALE_PERCENT_STEPS`, clamped at either end (same
 * shape as `pantry.recipes.tsx`'s `stepServings`, this dialog's nearest
 * sibling stepper).
 */
function stepScalePercent(current: number, direction: 1 | -1): number {
  const index = SCALE_PERCENT_STEPS.indexOf(current);
  const next = index === -1 ? SCALE_PERCENT_STEPS.indexOf(100) : index + direction;
  return SCALE_PERCENT_STEPS[Math.min(Math.max(next, 0), SCALE_PERCENT_STEPS.length - 1)] ?? current;
}

/**
 * One title per slot, rather than one title with the slot interpolated.
 *
 * Four whole sentences cost three extra keys and buy a translator the freedom
 * every language needs: a lowercased meal noun is correct in English and wrong
 * in German, and the article before it changes with the word in half of Europe.
 */
const USUAL_TITLE_KEYS = {
  breakfast: 'usual.title.breakfast',
  lunch: 'usual.title.lunch',
  dinner: 'usual.title.dinner',
  snack: 'usual.title.snack',
} satisfies Record<MealType, string>;

/**
 * One tapped offer: a chip that OPENS a confirm dialog (name, portion
 * stepper, cancel/add) rather than submitting straight away. The write
 * itself still travels as one `fetcher.submit` carrying the suggestion id,
 * the slot it was offered under and the dialog's chosen scale, the same
 * fields the old direct-submit form posted, plus `scalePercent`.
 */
function UsualOfferButton({ offer, slot }: { offer: UsualAtSlotOffer; slot: MealType }): ReactElement {
  const { t, i18n } = useTranslation();
  // A saved meal carries no translations (its name is the person's own), so
  // this reads the stored name for a bundle and the reader's language for a food.
  const offerName = displayFoodName(offer, i18n.language);
  const fetcher = useFetcher();
  const isLogging = fetcher.state !== 'idle';
  const isBundle = offer.kind === 'saved-meal';
  const [open, setOpen] = useState(false);
  const [scalePercent, setScalePercent] = useState<number>(100);
  const scaleOutputId = useId();

  /** Every close (Cancel, outside tap, Escape, or a confirmed tap) resets the stepper, so the next open always starts at 100%. */
  function handleOpenChange(next: boolean): void {
    setOpen(next);
    if (!next) setScalePercent(100);
  }

  function handleConfirm(): void {
    const form = new FormData();
    form.set('_intent', LOG_USUAL_INTENT);
    form.set('suggestionId', offer.id);
    // The slot the screen OFFERED under travels with the tap, so the entry
    // is filed where the person was told it would go, even if the clock
    // crosses a window boundary while the dialog is open.
    form.set('slot', slot);
    form.set('scalePercent', String(scalePercent));
    fetcher.submit(form, { method: 'post' });
  }

  return (
    <div data-slot="usual-offer" data-usual-kind={offer.kind}>
      <AlertDialog open={open} onOpenChange={handleOpenChange}>
        <AlertDialogTrigger asChild>
          {/* 44 px, the app's tap floor (M243 spec 05b). It was 40, and it only
              ever showed up as a failure when the clock happened to land in the
              same meal window as a habit, which is a flake the floor removes. */}
          {/* A FILLED CHIP, not a hairline one. It was `border-border bg-card`,
              which is the exact surface every recently
              logged food has on the same screen, so "the thing you reach for every
              morning" was drawn in the same material as "something you logged
              once three weeks ago" and had less of it. `bg-accent` is one step
              off the page in both themes (lighter than the card in dark, darker
              in light), so the shelf reads as raised without spending any of
              this screen's frozen teal budget (`tests/design-contract.ts`).
              FROM `md` IT IS THE DIARY'S QUICK ADD CHIP: the shelf stands in a side
              column there, away from the list, and the same offer looks the same
              on both screens. */}
          <button
            type="button"
            disabled={isLogging}
            className={cn(
              'inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 bg-accent px-3 py-1.5 text-left text-sm font-medium transition-colors hover:bg-accent/70 disabled:opacity-60 md:min-h-8 md:border md:border-muted-foreground/45 md:bg-card md:py-1 md:font-normal md:hover:border-primary/50 md:hover:bg-primary/5',
              FOCUS_RING_CLASS,
              isLogging && 'pulse-soft',
            )}
          >
            {isBundle ?
              <BrandIcon name="meal" className="h-4 w-4 shrink-0 text-primary md:text-muted-foreground" />
            : <BrandIcon name="repeat" className="h-4 w-4 shrink-0 text-primary md:text-muted-foreground" />}
            {/* THE NAME WRAPS, it is not cut (M243 spec 05b). It was held to 12 rem
                and ellipsed, which in the wider face hid 56 px of a 35 character
                food name: the offer is "log THIS again", so a person who cannot
                read which food it is has nothing to act on. The row already wraps,
                so a second line costs the layout nothing. */}
            <span className="min-w-0 break-words">{offerName}</span>
            {/* Only a bundle says how many rows it writes. For a single food the
                count is always one, and printing it would be noise. This is the
                ONE difference between the two chip shapes, together with the
                leading glyph, and it is deliberate: a saved meal writes several
                diary rows and a repeated food writes one, which is the fact a
                person needs before they tap. Plain text rather than
                `CHIP_NEUTRAL`: the pill itself is `bg-accent` now, and
                `bg-muted` sits two percent of lightness away from it, so the
                chip would have been a chip nobody could see. */}
            {isBundle && (
              <span className="shrink-0 text-xs font-normal text-muted-foreground">
                <Figures text={t('usual.itemCount', { count: offer.itemCount })} />
              </span>
            )}
          </button>
        </AlertDialogTrigger>
        <AlertDialogContent data-slot="usual-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{offerName}</AlertDialogTitle>
            {/* The bundle's item count, same copy the chip itself prints, so a
                person who opens the dialog straight from a screenshot still
                sees the same figure. A single food gets a plain instruction
                instead: there is nothing to count. */}
            <AlertDialogDescription>
              {isBundle ?
                <Figures text={t('usual.itemCount', { count: offer.itemCount })} />
              : t('usual.confirm.description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-1">
            <Label htmlFor={scaleOutputId}>{t('usual.confirm.portionLabel')}</Label>
            {/* Fixed steps, not free typing, the same shape
                `pantry.recipes.tsx`'s servings-eaten control uses: two 44 px
                icon buttons around a read-only figure, each with its own
                label, because a bare "+" is unreachable by anyone who is not
                looking at it. */}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label={t('usual.confirm.decrease')}
                onClick={() => setScalePercent((current) => stepScalePercent(current, -1))}
              >
                <BrandIcon name="minus" className="h-4 w-4" />
              </Button>
              <output id={scaleOutputId} className="w-16 text-center text-sm tabular-nums">
                {t('usual.confirm.percent', { percent: scalePercent })}
              </output>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label={t('usual.confirm.increase')}
                onClick={() => setScalePercent((current) => stepScalePercent(current, 1))}
              >
                <BrandIcon name="add" className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('usual.confirm.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirm}>{t('usual.confirm.add')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Renders the "Your usual <slot>" section, or nothing at all.
 *
 * @param slot - the meal slot the calling route resolved for now.
 * @param offers - `readUsualAtSlot`'s answer; an empty list renders nothing.
 * @param className - passed to the section wrapper.
 */
export function UsualAtSlot({
  slot,
  offers,
  className,
}: {
  slot: MealType;
  offers: readonly UsualAtSlotOffer[];
  className?: string;
}): ReactElement | null {
  const { t } = useTranslation();
  if (offers.length === 0) return null;

  return (
    <section className={cn('space-y-2 md:space-y-3', className)} data-slot="usual-at-slot" data-meal={slot}>
      {/* No rule from `md`, where the label beside it, over the recent foods, has none. */}
      <SectionEyebrow as="h2" trailingRule className="md:[&>span]:hidden">
        {t(USUAL_TITLE_KEYS[slot])}
      </SectionEyebrow>
      <div className="flex flex-wrap gap-2">
        {offers.map((offer) => (
          <UsualOfferButton key={offer.id} offer={offer} slot={slot} />
        ))}
      </div>
    </section>
  );
}

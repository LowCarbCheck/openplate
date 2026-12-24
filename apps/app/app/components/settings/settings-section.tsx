/**
 * The settings chrome, in one place: the inset container every settings
 * surface draws itself in, the labelled row list the hub is made of, and the
 * labelled block a settings sub-page is made of (M225).
 *
 * ── WHY ONE CLASS STRING AND NOT TWO ─────────────────────────────────────
 *
 * The hub was redesigned as a native phone-style inset grouped list, and the
 * sub-pages still wore the desktop `Card` chrome: `p-6` padding, a serif
 * title, a shadow. Two looks for one idea is a bug in one of them
 * (DESIGN.md §10.7), so `SETTINGS_INSET_CLASS` is the single recipe both
 * variants compose, and a test pins it once rather than per component.
 *
 * `SettingsGroup` is a list of destinations, so its container adds hairline
 * dividers and clips them at its edge; `SettingsSection` is one block of
 * content, so its container adds padding. A page that wants rows uses
 * `SettingsGroup`; there is deliberately no `variant` prop choosing between
 * them.
 *
 * NO ICON SLOT on either label. The hub shows an icon per ROW, because a row
 * is a thing you are scanning for; a sub-page heading is the thing you already
 * found.
 */
import type { ReactNode } from 'react';
import { BrandIcon, type BrandIconName } from '#app/components/brand-icons';

import { Figures } from '#app/components/figures';
import { IconTile } from '#app/components/icon-tile';
import { Link } from '#app/components/link';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#app/components/ui/collapsible';
import { PAGE_LEAD_CLASS, SECTION_EYEBROW_CLASS, SectionEyebrow } from '#app/components/typography';
import { FOCUS_RING_INSET_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

/**
 * The one inset-container recipe: both variants below compose it, nothing else
 * re-types it. It draws no radius, corners are square app-wide (DESIGN.md
 * section 5), because an inset group IS a card, one with rows in it instead
 * of a title.
 */
export const SETTINGS_INSET_CLASS = 'border bg-card';

/**
 * The padding inside the box: 16px on a phone, because the box carries rows,
 * fields and code that need the width, and the one card padding from `md`.
 */
export const SETTINGS_PAD_CLASS = 'px-4 py-4 md:p-(--card-pad)';

/**
 * One more subject in the same box: a hairline over it that runs to the card's
 * edges. The box around it uses `md:space-y-(--card-pad)`, so the air over and
 * under the line is the same.
 */
export const SETTINGS_PART_CLASS = 'border-t pt-4 md:-mx-(--card-pad) md:px-(--card-pad) md:pt-(--card-pad)';

/**
 * Words at the left and their one button at the right, from `lg`. Under that the
 * sidebar leaves the card 416px, and a long button left the words 130px of it,
 * so the button stands under the words. On a phone it also fills the row.
 */
export const SETTINGS_ACTION_ROW_CLASS =
  'space-y-2 md:space-y-3 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-x-6 lg:gap-y-3 lg:space-y-0';

/** A label and its box: 8px apart on a phone, the ladder's 12px from `md`. */
export const SETTINGS_STACK_CLASS = 'space-y-2 md:space-y-3';

/**
 * One settings destination. The whole row is the link (not a trailing "Open"
 * action) so the touch target is the full width, and the status line is
 * `null`, rather than a placeholder string, while the device read that
 * feeds it is still in flight, so the row never flashes a wrong value.
 */
export function SettingsRow({
  to,
  icon,
  title,
  status,
}: {
  to: string;
  icon: BrandIconName;
  title: string;
  status: string | null;
}) {
  return (
    <Link
      to={to}
      className={cn(
        'flex min-h-15 items-center gap-3.5 px-4 py-3 transition-colors hover:bg-muted/50 active:bg-muted/70 focus-visible:bg-muted/50 md:px-(--card-pad)',
        FOCUS_RING_INSET_CLASS,
      )}
    >
      {/* THE TILE IS BACK, AND IT IS NEUTRAL (operator, 2026-12-23). M243 spec
          03 took it away because the glyph on it was teal, so a hub of fifteen
          rows spent fifteen brand moments on decoration. The brand's own icons
          carry the brand in their shape, so the tile is a hairline square and
          the glyph is in the text colour: no teal is spent, and the rows are
          still scanned by shape before they are read. */}
      <IconTile name={icon} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium leading-tight md:text-sm">{title}</span>
        {/* `line-clamp-2`, not a single-line `truncate`: German subtitles are
            roughly a third longer than the English ones, and at 390px the
            "Data & backup" row lost most of its sentence to an ellipsis. Two
            lines fit every current subtitle in both languages. */}
        {status !== null && (
          <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-muted-foreground md:text-sm md:leading-snug">
            <Figures text={status} />
          </span>
        )}
      </span>
      <BrandIcon name="chevron-right" className="size-4 shrink-0 text-muted-foreground/60" />
    </Link>
  );
}

/**
 * A labelled group of rows, drawn as one inset list (the native iOS/Android
 * grouped-list pattern): one `SETTINGS_INSET_CLASS` container, rows separated
 * by hairline dividers, no border or radius on the row itself. The label is a
 * real heading, so the page keeps an outline.
 */
export function SettingsGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className={SETTINGS_STACK_CLASS}>
      <SectionEyebrow as="h2">{label}</SectionEyebrow>
      <div data-slot="settings-inset" className={cn(SETTINGS_INSET_CLASS, 'divide-y divide-border overflow-hidden')}>
        {children}
      </div>
    </section>
  );
}

/**
 * A labelled block of content on a settings sub-page: the same inset container
 * the hub's groups wear, with the label above it as a real heading and the
 * optional description under the label rather than inside the box.
 *
 * The description sits OUTSIDE the container on purpose: it explains what the
 * box is for, so it reads as a caption on the heading and the box keeps
 * holding only the controls.
 *
 * `label` is a string and not a `ReactNode`: it is a heading, and a heading
 * that can carry markup is a heading somebody will put an icon and a live
 * figure into.
 */
export function SettingsSection({
  label,
  description,
  children,
  contentClassName,
  repeatsPageTitle = false,
}: {
  label: string;
  description?: string;
  children: ReactNode;
  contentClassName?: string;
  /**
   * The label is the page's own title. From `md` the header says it 60px higher
   * up at 24px, so there it stays only for the outline and a screen reader, and
   * the description is the page's lead sentence.
   */
  repeatsPageTitle?: boolean;
}) {
  return (
    <section className={SETTINGS_STACK_CLASS}>
      <SectionEyebrow as="h2" className={cn(repeatsPageTitle && 'md:sr-only')}>
        {label}
      </SectionEyebrow>
      {description !== undefined && (
        // A caption on the label, so from `md` it stands 8px under it and 12px over the box.
        <p
          className={cn(
            repeatsPageTitle ? PAGE_LEAD_CLASS : 'text-sm text-muted-foreground md:-mt-1',
            'leading-relaxed',
          )}
        >
          <Figures text={description} />
        </p>
      )}
      <div
        data-slot="settings-inset"
        className={cn(SETTINGS_INSET_CLASS, SETTINGS_PAD_CLASS, 'space-y-4', contentClassName)}
      >
        {children}
      </div>
    </section>
  );
}

/** From `md` the trigger is a row of a list card: a question in Inter, the chevron at its end. */
const DISCLOSURE_ROW_CLASS =
  'md:min-h-12 md:justify-between md:gap-4 md:px-(--card-pad) md:py-3 md:font-sans md:text-sm md:font-medium md:normal-case md:tracking-normal md:text-foreground md:hover:bg-muted/50';

/**
 * The reference variant of {@link SettingsSection}: same inset box, same label,
 * but the label is the control that opens it, and it starts closed.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────────
 *
 * `/settings/ai` ended with about ten paragraphs of small grey prose under the
 * save button: what happens to a photo, what a scan costs, what to try when one
 * fails. All of it is true and none of it is what a first-time visitor came for,
 * and at equal weight it pushed the save button off the bottom of a phone. Prose
 * that answers a question nobody has asked yet is the definition of a thing to
 * put behind a disclosure.
 *
 * ── WHY THE HEADING IS THE TRIGGER ───────────────────────────────────────
 *
 * There is no "Show more" label anywhere below, on purpose. A second string
 * would have to be written, judged and bought in six languages to say what the
 * section's own heading already says, and a disclosure whose trigger is its
 * heading is the plainer control anyway. The `<h2>` stays a real heading so the
 * page keeps its outline; the `<button>` lives inside it, which is the nesting
 * the HTML allows (a heading may contain a button, never the other way round).
 *
 * ── THE BOX ONLY EXISTS WHILE IT IS OPEN ─────────────────────────────────
 *
 * No `forceMount` here, unlike the key fields on `/settings/ai`: this variant
 * carries reference text and never a form control, so nothing is lost by
 * leaving the DOM while closed, and a closed section costs the page no height
 * at all. Do not put a field in one.
 */
export function SettingsDisclosure({
  label,
  children,
  contentClassName,
}: {
  label: string;
  children: ReactNode;
  contentClassName?: string;
}) {
  return (
    <section className="space-y-2" data-slot="settings-disclosure">
      <Collapsible>
        <h2>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className={cn(
                SECTION_EYEBROW_CLASS,
                // `group`, because Radix writes `data-state` on the TRIGGER and
                // the chevron that has to turn is its child.
                'group flex min-h-11 w-full items-center gap-1.5 text-left transition-colors hover:text-foreground',
                DISCLOSURE_ROW_CLASS,
                FOCUS_RING_INSET_CLASS,
              )}
            >
              {label}
              <BrandIcon
                name="chevron-down"
                className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-180 md:size-4"
              />
            </button>
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent>
          <div
            data-slot="settings-inset"
            className={cn(
              SETTINGS_INSET_CLASS,
              SETTINGS_PAD_CLASS,
              'space-y-4 md:border-0 md:pt-0 md:max-w-prose',
              contentClassName,
            )}
          >
            {children}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

/** A run of disclosures: labels 20px apart on a phone, one card with hairline rows from `md`. */
export function SettingsDisclosureList({ children }: { children: ReactNode }) {
  return <div className="space-y-5 md:space-y-0 md:divide-y md:divide-border md:border md:bg-card">{children}</div>;
}

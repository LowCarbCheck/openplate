/**
 * The design contract of the lowcarbcheck restyle (M243), as names and numbers, in ONE place.
 *
 * WHY A MODULE AND NOT LITERALS IN EACH TEST. The restyle is a taste call that a person may
 * reverse: a face, a 28 px grid to a 32 px one, an 18 px card title back to 16.
 * If each test carried its own copy of `'Victor Mono Variable'` and `57`, a reversal would be
 * a hunt through a dozen files and the ones missed would fail for the wrong reason. Here it is
 * a one-line edit, and the tests that read it move together.
 *
 * WHAT DOES NOT LIVE HERE. The CSS itself. A number in this file is the number the tests
 * expect to find in the app, never a number the app reads.
 */

/** The structure face (titles, labels, wordmark, code, a figure that stands alone), as `@fontsource-variable/victor-mono` names it. */
export const VICTOR_MONO = 'Victor Mono Variable';

/** The reading face, as `@fontsource-variable/inter` names its family. */
export const INTER = 'Inter Variable';

/**
 * The local face a page is painted in until Victor Mono arrives, declared by `@font-face` in
 * `app/app.css` with Victor Mono's width and line metrics, so the swap moves nothing (M256 spec 03).
 */
export const VICTOR_MONO_FALLBACK = 'Victor Mono Fallback';

/** The same for Inter: a proportional local face with Inter's line box, so that swap moves no line. */
export const INTER_FALLBACK = 'Inter Fallback';

/**
 * The serif the wordmark used to be set in, until 2026-09-21. It is no longer loaded or named
 * anywhere in the app. It stays here so a control can force a family that is not the body's, and
 * so a check can say that nothing on a screen computes it any more.
 */
export const RETIRED_SERIF = 'Fraunces';

/** The one weight the wordmark is set in, as a computed `font-weight` reads: Victor Mono's lowest. */
export const WORDMARK_WEIGHT = '100';

/**
 * The stack the `body` font role declares, character for character, as `app/app.css` writes it.
 * The operator chose Inter for reading text on 2026-12-23: Inter, its metric-matched fallback,
 * then the device's sans.
 */
export const BODY_STACK = `'${INTER}', '${INTER_FALLBACK}', sans-serif`;

/** The stack the `prose` font role declares. Long-form reading is the same face as the body. */
export const PROSE_STACK = BODY_STACK;

/**
 * The structure stack. On 2026-12-23 the operator kept Victor Mono for titles, labels, figures,
 * the wordmark and code, and on 2026-12-24 narrowed the figures to those that stand alone. Each of
 * those roles declares this stack in full.
 */
export const MONO_STACK = `'${VICTOR_MONO}', '${VICTOR_MONO_FALLBACK}', ui-monospace, monospace`;

/** The stack the `title` font role declares: h1 to h3, card titles, the header page title. */
export const TITLE_STACK = MONO_STACK;

/** The stack the `label` font role declares: eyebrows and table headers. */
export const LABEL_STACK = MONO_STACK;

/** The stack the `brand` font role declares. The wordmark is told apart by weight and colour. */
export const BRAND_STACK = MONO_STACK;

/**
 * The section label's recipe, token by token: the label role, small, semibold, uppercase, lightly tracked and
 * muted grey. The eyebrow is grey on purpose, so `text-primary` is not in this list and the
 * tests assert its ABSENCE.
 */
export const SECTION_EYEBROW_TOKENS = [
  'font-label',
  'text-xs',
  'font-semibold',
  'uppercase',
  'tracking-wide',
  'text-muted-foreground',
] as const;

/** The hairline that trails a section label, drawn in the border colour. */
export const SECTION_EYEBROW_RULE_TOKEN = 'bg-border';

/** The card title's recipe: 18 px semibold, in the title role (`font-title`, 2026-12-23). */
export const CARD_TITLE_TOKENS = [
  'font-title',
  'text-lg',
  'font-semibold',
  'leading-tight',
  'tracking-tight',
  'text-balance',
] as const;

/**
 * The header page title on a phone: 18 px, weight 600, and it does not bend.
 *
 * The operator chose it on 2026-09-22 after a side by side comparison in a playground. Until then
 * it was 14 px, the largest size at which no title clipped harder in Victor Mono than it had in
 * Inter at 18 px, and a title barely larger than the body under it. That rule is gone with the
 * size: there is no Inter baseline any more and no floor to defend, because the size is fixed.
 *
 * FITTING IS A REQUIREMENT ON THE STRINGS. Victor Mono is a flat 0.6 em, so at this size every
 * character costs 10.8 px and the slot holds a fixed count of them. Every title that lands in the
 * slot must fit at `HEADER_TITLE_FIT_WIDTHS_PX` in all six languages, and one that does not is a
 * defect in its locale file, fixed by a shorter string. Never by a smaller size, a clamp or a
 * shrink to fit. `lcc-lineage-header-title.spec.ts` and `lcc-lineage-clip-sweep.spec.ts` hold it.
 */
export const HEADER_TITLE_PX = 18;

/** The two phone widths every header title must fit at: the one the app promises, and the design width. */
export const HEADER_TITLE_FIT_WIDTHS_PX = [360, 390] as const;

/** The bottom bar's fixed height: `h-14` (56 px) plus its 1 px top border. */
export const BOTTOM_BAR_HEIGHT_PX = 57;

/**
 * The default card title size, `text-lg`. Callers may still override it.
 *
 * It was 16 from M243 spec 03 until 2026-09-21, and that was a step BELOW what fourteen Insights
 * cards still set by hand, so one screen drew 16 px and 18 px titles over the same 14 px body and
 * no title stood clear of the text under it. The operator called the cards flat. 18 is the size
 * the title had before the face changed, and the overrides that said so are gone.
 */
export const CARD_TITLE_PX = 18;

/**
 * The smallest a card title may be over the text under it, as a ratio. A title 16 over a body 14 is
 * 1.14 and reads as more of the same; 18 over 14 is 1.29. The hierarchy check reads this, so a
 * future step down to 16 fails there and not in a reviewer's eye.
 */
export const CARD_TITLE_OVER_BODY_MIN_RATIO = 1.25;

/**
 * The graph paper's cell, and the alpha its hairlines are drawn at, in the two places it is drawn.
 *
 * THE PAGE GRID (`.surface-grid`, behind the landing fold) is drawn at `GRID_LINE_ALPHA`, seven
 * tenths. THE HERO PANEL (`.surface-brand`) is drawn at `HERO_GRID_LINE_ALPHA`, nine tenths, since
 * the operator chose the fading band on 2026-10-11: the same 28 px paper, a little stronger, but
 * only behind the head band. The paper is solid for the first `HERO_BAND_SOLID_PX` from the top of
 * the panel and is covered by an opaque `--card` layer from `HERO_BAND_FADE_END_PX` down, with a
 * linear fade between. Below that the panel is the plain card fill. A lower alpha was tried at
 * three tenths (M243 spec 04) and the paper simply vanished in both themes; what keeps the paper
 * off the hero's small text now is that it ends above the data, not a weaker line.
 * `tests/unit/lcc-lineage-foundation.test.ts` reads both out of `app.css`;
 * `tests/e2e/lcc-lineage-hero.spec.ts` reads what a browser paints on the hero.
 */
export const GRID_CELL_PX = 28;
export const GRID_LINE_ALPHA = 0.7;
export const HERO_GRID_LINE_ALPHA = 0.9;
export const HERO_BAND_SOLID_PX = 56;
export const HERO_BAND_FADE_END_PX = 170;

/**
 * EVERY CORNER IS SQUARE (operator decision, 2026-09-22), which retires the five-step radius
 * ladder M243 spec 03 wrote here. From M129/01 to M243 spec 03 one radius meant everything;
 * spec 03 answered that by giving each kind of object its own step, a data row at 4 px up to a
 * hero at 16 px, so a person could learn the ladder once and read a screen faster. The operator
 * called for zero everywhere instead, so the ladder is gone rather than flattened to a five-way
 * tie at the same number, which would have kept five names for one idea.
 *
 * THE ONE EXCEPTION IS A CIRCLE, drawn as `rounded-full`, and only when the shape genuinely is
 * one: an avatar, a dot, a round icon button, a switch's thumb and track, a spinner, a radio
 * indicator. `rounded-full` on anything else, a pill-shaped chip, a segmented control, a progress
 * bar's track, a search field, is squared along with everything that used to sit on the ladder.
 *
 * `app/app.css`'s `--radius` and every token derived from it are `0`, so a component that still
 * asks Tailwind's default scale for a rounded corner draws none.
 * `tests/e2e/square-corners.spec.ts` reads the COMPUTED `border-*-radius` of every visible element
 * on a real page and fails on anything above zero that is not a circle (width equal to height and
 * a radius at least half of it).
 */
export const SQUARE_CORNER_PX = 0;

/**
 * The padding a list row draws, `p-3`. It was `p-4` while the row was 16 px round; a row that is
 * now the same 8 px as a card would look loose at a card's padding.
 */
export const LIST_ROW_PADDING_PX = 12;

/**
 * THE TEAL BUDGET (M243 spec 05b): how many things on a screen may be painted in `--primary`.
 *
 * WHY A CEILING AND NOT A RULE. "Use the accent sparingly" has never stopped a single teal icon
 * from being added, because no one addition is the one that breaks the page. These are the
 * numbers each screen MEASURED on the build that shipped, frozen exactly, so the next feature
 * that wants the brand colour has to take it away from something else or move a line here on
 * purpose. LowCarbCheck spends its accent about three times a page; openplate spends more, and
 * what it spends it on is listed beside each number so a reader can judge whether it is earned.
 *
 * WHAT A NUMBER COUNTS. One ELEMENT inside `main` whose own text colour, background colour or a
 * border it actually draws resolves to the token, at any alpha above zero.
 * `tests/e2e/lcc-lineage-teal-budget.spec.ts` holds the reader, the three rules that keep it from
 * double counting, and the injection control that proves one more element breaks the ceiling.
 *
 * EVERY SCREEN PAYS TWO before it draws anything of its own: the wordmark in the header, and the
 * raised launcher in the bottom bar. `/settings` was exactly those two, the floor, until M259 put
 * a Settings row in the More sheet and so lit the More tab on the hub.
 *
 * A LINK WITH A TRAILING ICON COSTS TWO, because it paints two teal marks. That is not an
 * accident of the reader, it is what a person sees, and it is why the dashboard's two hand-off
 * links account for four of its twelve.
 *
 * THE BAR'S LIT TAB COSTS ONE, its icon. Its label is ink since 2026-12-24: 11 px of teal on the
 * tab's wash was under the contrast small text needs. That took one off every screen but
 * `/add/search`, where the launcher's own label is lit.
 *
 * WHAT THE BUDGET IS SPENT ON TODAY, after the decoration sweep that came with these numbers:
 *
 * | Screen       | Ceiling | What spends it                                                        |
 * | ------------ | ------- | --------------------------------------------------------------------- |
 * | `/settings`  |       3 | the wordmark, the launcher, and the bar's lit More tab. It was 2 until M259: the More sheet holds a Settings row now, and More is lit on the pages it holds, as on `/trends` |
 * | `/trends`    |       5 | the two, "Log weight", the switch on "Copy for my AI", and the bar's lit More tab. Since M258 More is lit on the pages it holds; it took the place of the Insights bar tab, which spent the same two |
 * | `/add/search`|       4 | the two, the "Set up AI" link, and the plus's label, lit on the add screens. The link waits for the AI read, so a walk that is faster than it reads 3. The plus's circle is already one of the two |
 * | `/diary`     |       8 | the two, the active tab, the strip's photo button, three links, the habit day's dot. The walk reads 7, because the header still holds the "logged" line over the wordmark. The vitamins and minerals block (2026-10-13) has a link into `/nutrients`, a text link like "What you ate"'s; its gap bars are neutral on purpose. The photo button took the filled camera key's place in M260 and costs the same one: its fill is teal, its glyph and label are not |
 * | `/dashboard` |      12 | the two, the strip's photo button (the camera key until M260, the same one), two hand-off links (four), the award mark, three data marks (an adherence cell, the streak legend dot and a ridge bar), and the bar's lit More tab. The More tab is lit since M258: Overview is a More tile, and the playground the operator chose from lights More on the pages it holds, so a person on Overview sees where they are |
 *
 * The dashboard is the one screen far above LowCarbCheck's three, and every one of its twelve
 * carries meaning: three are the traffic-light language this app is built on (DESIGN.md section 3),
 * four are two links, and the rest are the chrome every screen pays. The decoration that used to
 * sit beside them is gone: the composer's microphone and keyboard keys, four card-title icons, a
 * disclosure chevron, the glance tile's arrow and the "Just added" badge are all muted now, and
 * the chips on the review, add and settings screens are `bg-muted` (decision 3).
 */
export const TEAL_BUDGET_CEILING = {
  '/diary': 8,
  '/dashboard': 12,
  '/trends': 5,
  '/settings': 3,
  '/add/search': 4,
} as const;

/** A screen the teal budget is frozen for. */
export type TealBudgetScreen = keyof typeof TEAL_BUDGET_CEILING;

/**
 * A computed `font-family` stack that STARTS with `name`, written the way the browser writes
 * it: a family with a space is quoted (`"Victor Mono Variable", ...`) and a one-word family is
 * not (`Fraunces, serif`), so the quotes are optional here and the name must end at a comma or
 * at the end of the stack, which keeps `Fraunces` from matching `Fraunces Display`.
 *
 * @param name - the family name, without quotes.
 * @returns a pattern for `expect(...).toMatch`.
 */
export function familyStartsWith(name: string): RegExp {
  return new RegExp(`^"?${name}"?(?:,|$)`, 'u');
}

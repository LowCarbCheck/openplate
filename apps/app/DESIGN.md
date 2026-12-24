# openplate Design Language

Distilled from lowcarbcheck (`apps/remix-lcc`). openplate is a sibling product and shares the
family DNA: a neutral scale carrying all surfaces, a single **teal** brand accent, and a
traffic-light **carb-status color system** doing the semantic heavy lifting. The overall feel is
"trustworthy nutrition tool", clean, data-forward, slightly technical, never a playful consumer app.

openplate keeps its shadcn/Tailwind-4 CSS-variable architecture (LCC predates it); this document
maps LCC's literal-palette language onto openplate's semantic tokens. When adding UI, follow the
recipes here instead of inventing new ones.

## Lineage: what M243 took from lowcarbcheck.org, and what it refused

M243 pulled the family resemblance much closer, and it is worth naming both halves.

**Kept from LCC:** a monospace structure voice (titles, labels and figures), graph paper behind the hero, flat cards with a hairline,
a grey section label, and an accent spent a countable number of times per screen. M243 spec 03 also
kept a five-step radius ladder from LCC; the operator retired it on 2026-09-22 for square corners
everywhere, see §5.

**Refused on purpose:** LCC's emerald (openplate-brand owns the teal, and which teal wins is still
an open question for a person), its polychrome pastel chip rows, and its tinted section bands. Two
things a reader notices first are also out of scope: the raised round button in the bar, whose geometry
carries three documented clearances, and `public/landing/*`, whose screenshots still show the
pre-M243 look.

**Why the M129 choices were reversed, so a third flip needs a real argument.** M129 put the body in
Inter, bumped the dominant card radius to `rounded-2xl`, tinted the chrome with the brand hue, and
set every card title in the display serif over a wide-tracked teal label. The operator read that on
a phone, called the result generic and AI generated, and asked for lowcarbcheck.org's design
instead. M243 then set the whole app in Victor Mono. On 2026-12-23 the operator chose again: Inter
for reading text, and Victor Mono kept for titles, labels, figures, the wordmark and code. The
radius and the serif stay gone. Each of these was a taste call by the person who owns the product,
not a measurement. Anyone proposing one face for everything, a radius or serif card titles is
proposing to reverse that decision and owes an argument of the same kind. The seams are cheap on
purpose: each face is a role in `app/app.css` and every number the tests read is one file
(`tests/design-contract.ts`).

---

## 1. Principles

1. **The neutrals carry the chrome, teal carries the brand, traffic-light carries the data.** Almost
   everything is neutral. Teal appears only where attention belongs: primary CTAs, active nav,
   focus rings, links, progress. It is counted rather than judged by eye: §6 freezes a ceiling per
   screen. Green/amber/red appear only to communicate carb quality.
2. **Feedback is mandatory.** Every async action shows its state: pending buttons get a spinner,
   navigations get the top progress bar, mutations confirm with a status line, destructive actions get a
   real dialog (never `window.confirm`). Nothing the user triggers may look frozen.
3. **Data reads at a glance.** Macro numbers are compact, mono-spaced, and color-coded by carb
   status. A user should identify "low-carb" without reading a number.
4. **Dark mode is a first-class parallel palette**, not an inversion. Every recipe below has an
   explicit dark variant.
5. **Nothing is heavy, and nothing is round unless it is a circle.** Every corner is square (§5);
   `rounded-full` is drawn only on a shape that genuinely is a circle, an avatar, a dot, a switch, a
   spinner. A resting card has a hairline and no shadow, with the one sanctioned exception in §5.
   Information density stays compact. (M129/01 had put every card on `rounded-2xl`; M243 spec 03
   answered with a five-step radius ladder instead of one radius for everything; the operator
   squared every corner in the app on 2026-09-22, which is what §5 says now.)

---

## 2. Color tokens

Semantic tokens live in `app/app.css` as HSL triplets (shadcn convention). **M129 retired the
zinc neutrals**: every surface and hairline now sits on the brand's own hue (192°) at low chroma,
so the chrome, the page and the cards read as one teal-tinted family instead of a teal accent
dropped onto a cold grey app. Values below are the current ones — read `app/app.css` for the
per-token rationale comments.

| Token                  | Light                      | Dark                       | Usage                         |
| ---------------------- | -------------------------- | -------------------------- | ----------------------------- |
| `--background`         | `192 34% 96%` pale teal    | `192 22% 6.5%` teal-black  | page                          |
| `--foreground`         | `200 18% 8%`               | `180 12% 97%`              | text (18:1 / 17.7:1)          |
| `--card`               | `192 50% 98.5%`            | `192 18% 10%`              | card surfaces                 |
| `--muted` / `--accent` | `192 26% 93%`              | `192 16% 15%`              | hover surfaces, subdued fills |
| `--muted-foreground`   | `197 14% 38%`              | `190 12% 68%`              | secondary text (6:1 / 8.7:1)  |
| `--border`             | `192 22% 85%`              | `192 16% 19%`              | hairlines (1.3:1 on a card)   |
| `--input`              | `192 12% 53%`              | `192 10% 41%`              | the edge of a field (3:1)     |
| `--sidebar`            | `192 28% 87%`              | `192 18% 14.5%`            | the menu surface              |
| `--sidebar-accent`     | `192 50% 98.5%`            | `192 18% 25%`              | a row or tile lifted off it   |
| `--primary`            | `179 92% 25%`              | `172 70% 52%`              | CTAs, links, active nav       |
| `--primary-foreground` | `192 50% 98.5%`            | `187 90% 8%`               | text on primary               |
| `--destructive`        | `0 72% 45%`                | `0 70% 45%`                | delete/disconnect             |
| `--destructive-foreground` | `192 50% 98.5%`        | `180 12% 97%`              | text on destructive           |
| `--destructive-ink`    | `0 72% 42%`                | `2 88% 73%`                | red words on a card or page   |
| `--ring`               | same as `--primary`        | same as `--primary`        | focus rings                   |
| `--accent-amber`       | `32 94% 31%` ochre         | `38 94% 62%`               | "over goal" text and meter   |
| `--macro-carbs`        | `181 93% 32%`              | `172 70% 52%`              | ratio-bar fill / legend rule  |
| `--macro-protein`      | `26 90% 36%` orange        | `30 95% 65%`               | ratio-bar fill / legend rule  |
| `--macro-fat`          | `283 55% 44%` plum         | `283 80% 76%`              | ratio-bar fill / legend rule  |
| `--macro-fiber`        | `125 34% 38%`              | `125 34% 62%`              | ratio-bar fill / legend rule  |

`--accent-amber` and the `--macro-*` tokens are deliberately separate tokens with different
values. Amber means one thing, over a ceiling, so no macro wears amber or red: protein is orange
and fat is plum (M216). Protein, fat and fiber clear the 4.5:1 text floor on their own theme's
card; `--macro-carbs` is the mark teal and carries its own 3:1 floor (`macro-token-contrast.test.ts`).
Macro color is never the only cue, every macro figure is also named, ordered, and position-coded.

**No pure black and no pure white (owner, 2026-10-07).** No token, class or literal paints black or
white at full strength in either theme. Light: the lightest value is `192 50% 98.5%` (card, popover,
text on teal and on red); the darkest is the ink. Dark: the darkest is `--background`, the lightest
is the ink. The dark page was lifted off near-black on 2026-10-07 (4.5% to 6.5% lightness, card 8% to 10%). Every neutral carries hue 192 at low saturation. Exceptions, each named in the test's
allow list: shadows and scrims (black at an opacity), mask stops, the QR code, the mark's glyph and
the notification badge, and third-party logos. `tests/unit/pure-neutrals.test.ts` fails on a new
pure value. `192 50% 98.5%` is the darkest off-white that keeps `--macro-fiber` above 4.5:1 on the
card (4.53:1), so a darker card needs that floor re-read, never lowered.

Chart palette (from LCC, same value both modes): sky `#5899DA`, rose `#EE6868`, emerald `#19A979`,
grape `#945ECF`, navy `#2F6497`, orange `#FF9F40`, yellow `#FFD700`, brown `#8B4513`.

**Teal is a rationed ACCENT, never a rationed SURFACE (M243 spec 04).** M129 read the rule the other
way: three utilities painted a saturated `hsl(var(--primary) / …)` wash, and seven screens then read
as a tinted card on a tinted page. The three utilities keep their names and their jobs, and none of
them paints the brand hue any more. All three live in `app.css`, all three are token-only, never a
literal:

- `.surface-brand` is the one hero panel per screen. A flat `bg-card` fill on the border colour, with
  no shadow, and §5b's graph paper drawn behind its head band and faded out before the data. The
  paper is what marks the hero now that the fill is an ordinary card fill.
- `.surface-brand-soft` is a placeholder or empty-state panel, `bg-muted/40`, paired with
  `border-dashed` on the border colour at every call site.
- `.brand-glow` is the landing hero backdrop only, a muted radial, not a brand one.

Everything else keeps `bg-card`. Ordinary cards, list rows and inputs never get a brand fill.

**At most one hero per screen, named:** diary is the day summary; overview is "Today"; trends is
"This week"; nutrients is "Your log"; landing is the screenshot frame; the plan page is the usage hero, for a person with no
paid plan on a biller that sells tiers; fasting is whichever of the three state cards is on
screen (plan, scheduled, active), so the state changes and the count does not. The rule is "at
most one", because an empty diary on a phone and a first visit legitimately draw none. A second
`.surface-brand` on any of those screens is a bug, and it is a browser fact rather than a
convention: `tests/e2e/lcc-lineage-hero.spec.ts` counts the elements on each screen in both the
empty and the logged state, with a second-hero control that must go red. (Fasting is the one screen
whose hero IDENTITY is state-dependent, which is why it is spelled out: the fix for "two of these
states look unbranded" is not to give a second card a brand fill. `profile` no longer appears above
because that route is gone, it redirects to `/settings`.)

**Where the brand shows up outside a hero.** These are the only sanctioned brand-carrying
treatments on ordinary surfaces, all token-only, and every one of them is counted against the
screen's ceiling in §6:

| Surface | Treatment |
| --- | --- |
| Section labels (meal groups, chip rows, search-result groups, drill-down blocks) | `<SectionEyebrow>`, and it is NOT brand-carrying any more: `font-label text-xs font-semibold uppercase tracking-wide text-muted-foreground`, optional `trailingRule` hairline at `bg-border`. Exported as `SECTION_EYEBROW_CLASS` for the one inline copy (`fast-strip.tsx`). |
| Card titles, app-wide                                                            | `font-title text-lg font-semibold tracking-tight`, the `CardTitle` default with no per-card override. No serif, see §4.                                                                                                                                      |
| The wordmark in the header kicker                                                | `text-primary` on `<Wordmark>`, the product's own name.                                                                                                                                                                                                            |
| Active bottom-nav tab                                                            | `bg-primary/5`, the icon at `text-primary`, the word in ink, and an `after:` top rule at `bg-primary`. It never depends on hue alone.                                                                                                                                               |
| The one primary action per screen                                                | the default filled `Button`. One per screen, and a secondary action is never a second filled button.                                                                                                                                                               |
| Links                                                                            | `text-primary hover:underline underline-offset-4` in the app, `decoration-primary/30` under a landing secondary action.                                                                                                                                            |
| Interactive row/chip hover, and the just-added row                               | `hover:border-primary/40 hover:bg-primary/5`, and `border-primary/50 bg-primary/10` while an entry is freshly added. Hover is invisible on a phone and headless, so it costs nothing on the ceiling there.                                                         |
| The "logging to a past day" banner                                               | `border-primary/20 bg-primary/5` with a `text-primary` icon. Informational, never a warning, so no amber and no red.                                                                                                                                               |
| Landing screenshot frames                                                        | the hero frame's sanctioned `border-primary/55 shadow-2xl shadow-primary/20` (see §5), and `border-primary/25` with no shadow on every shot below it.                                                                                                              |
| An award a person holds                                                          | the brand fill on `award-tile.tsx`'s `default` variant.                                                                                                                                                                                                            |

Group subtotals are **no longer** on this list. A meal's net carbs, a nutrient's share of its
target and a bundle's item count were all a `bg-primary/10 text-primary` pill; they use
`CHIP_NEUTRAL` now (§6), and from `md` a meal's sum is plain words in its card's head. A number is a number, and spending the accent on arithmetic leaves
nothing to point at what a person should do.

---

## 2b. Day verdict chip (M129/06, regraded by the lens in M210)

The diary hero's novice-first verdict, one grade per day, chosen by the account's eating style.
The style (`app/lib/eating-style.ts`) carries a `lens`, and the lens decides which single chip the
day gets: `carb` renders the carb impact against the person's own net-carb ceiling, `kcal` renders
a three tier calorie verdict (within, near from 0.9 of the target, over above it), `protein`
renders two states against the floor (to go, met), and `none` renders no chip at all. The
arithmetic is `dayVerdict` in `app/lib/macro-gaps.ts`; the chips are `DayVerdictChip`,
`CarbImpactChip`, `KcalBudgetChip` and `ProteinChip` in `app/components/day-summary-details.tsx`.

- **A day with no goal is not graded.** The carb chip used to fall back to a documented 50 g
  reference for someone who had set no ceiling, which put a number in front of a person who had
  never seen it. M210 deleted that reference: a lens is either backed by a number the person set,
  or there is no verdict.
- Palette **tops out at amber and never reaches `--destructive`**, a day past its line describes the
  food, not the person, matching the over-goal meter and the squares of the habit strip. Protein never wears
  amber at all, since a floor cannot be exceeded.
- Tiers within a lens can share a hue, so **color is not the discriminator**: a three-bar level
  meter (1/2/3 lit) sits beside a label that states the tier in words.
- Distinct from section 3's traffic light, which grades a FOOD's per-100 g net carbs. This grades a
  DAY against a target. Don't merge them.

---

## 3. Carb-status traffic light (the signature pattern)

Net carbs per 100 g classify into three tiers (LCC's `getCarbStatus`):

| Status     | Threshold | Text                                   | Badge / tile fill                                                          |
| ---------- | --------- | -------------------------------------- | -------------------------------------------------------------------------- |
| `low`      | ≤ 5 g     | `text-green-700 dark:text-green-400`   | `bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400`     |
| `moderate` | ≤ 10 g    | `text-yellow-700 dark:text-yellow-400` | `bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400` |
| `high`     | > 10 g    | `text-red-700 dark:text-red-400`       | `bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400`             |

Implementation: one shared helper (`app/utils/carb-status.ts`) exporting `getCarbStatus(netCarbsPer100g)`
and the class-recipe maps. Never inline the thresholds elsewhere. Apply wherever per-100g food data
renders: curated match cards, per-food draft cards, food-log entries. Dot indicator variant:
`h-2 w-2 rounded-full bg-green-500|yellow-400|red-500`.

The green steps are not Tailwind's. `app/app.css` redefines `--color-green-*` as a quieter green at hue
156 to 166, so a "low" tag sits beside the teal without shouting over it.

---

## 4. Typography

**A screen asks for a ROLE, never for a face.** The roles are declared in the `@theme` block of
`app/app.css`. A taste reversal is then one line there instead of a sweep of the tree. Two faces are
split by what the text is for (operator, 2026-12-23): Inter is read, Victor Mono is structure.

| Role | Token | Face | What it draws |
| --- | --- | --- | --- |
| body | `--font-body` (`font-body`, on `<body>`) | Inter | paragraphs, descriptions, helper text, inputs and their labels, meal and food names, list rows, buttons, chips and badges, dialog text, alerts, settings rows, nav items, and every figure that stands in a line with one of them |
| prose | `--font-prose` (`font-prose`) | Inter | `.prose` and the legal pages |
| sans | `--font-sans` (`font-sans`) | Inter | Tailwind's own name, to opt out of a mono role |
| title | `--font-title` (`font-title`) | Victor Mono | h1 to h3 (a base rule), `CardTitle`, the header page title |
| label | `--font-label` (`font-label`) | Victor Mono | section eyebrows, small uppercase labels, `th` (a base rule) |
| mono | `--font-mono` (`font-mono`) | Victor Mono | a figure that stands alone with its unit (with `tabular-nums`), code, URLs, tokens |
| brand | `--font-brand`, and its alias `--font-display` (`font-display`) | Victor Mono | the `Wordmark` component, and nothing else |

The stacks, as `app/app.css` writes them:

- Inter (body, prose, sans): `'Inter Variable', 'Inter Fallback', sans-serif`
- Victor Mono (title, label, mono, brand): `'Victor Mono Variable', 'Victor Mono Fallback', ui-monospace, monospace`

`tests/unit/design-md-in-sync.test.ts` fails if a `--font-*` name is added to the `@theme` block and
this document does not learn it. `tests/unit/font-roles.test.ts` holds who asks for which role.

- **One line, one face** (operator, 2026-12-24). Two faces in one line read as two fonts by accident.
  A figure in a sentence, a meta line, a chip, a button, a legend, a select or a field is Inter, like
  its words. **A figure is Victor Mono only where it stands alone with its unit**: the hero number, a
  stat tile, the value column of a table or a row. Its unit then takes the same face. To decide,
  look at the line: is there a word in it that is not the unit? Then the line is Inter.
- **Reading text is Inter.** A monospace paragraph at 16px in a 358px column measures about 35
  characters per line, below the readable floor. The `Figures` component
  (`app/components/figures.tsx`) goes around a finished sentence, `<Figures text={t('...')} />`. It
  names no face and no weight: it gives the digits one width and never breaks a number from its unit.
- **A field that takes a number is Inter too.** A base rule in `app/app.css` reads
  `inputmode="numeric"`, `inputmode="decimal"` and `type="number"` and gives the digits one width, so
  no field asks for it and a figure does not jump while a person types.
- **Structure is Victor Mono, and nothing else is.** It carries the resemblance to lowcarbcheck.
  A button, an input, a chip, a badge, a label of a field and a description never ask for a mono role.
  A small tag beside a name ("Calculated", "Reference") is a `Badge` or a `CHIP_NEUTRAL`: Inter, in
  sentence case, never capitals.
- **A font swap moves nothing (M256 spec 03).** A page painted before a font file arrives is painted
  in the next face of the stack. Each face has a matched local fallback, declared as `@font-face` in
  `app/app.css` with `size-adjust` and line-metric overrides computed from the font files.
  `Victor Mono Fallback` is a fixed-width face the device already has, so every glyph is as wide as
  Victor Mono's. `Inter Fallback` is a proportional face (Arial, Liberation Sans, Roboto and others):
  its line box matches exactly and its line width closely. `root.tsx` preloads the `latin` file of
  both, Inter first. A narrower first face once wrapped a card description on the swap and pushed
  the card's content down 20 px. `tests/e2e/font-swap-moves-nothing.spec.ts` holds both files back
  and requires that no box moves. A word may drift by a few pixels along its own line, because no
  fallback has the width of every Inter letter. A new font file or a new face in a stack needs the same
  treatment: a matched local fallback, and that check. Ligatures are off app-wide
  (`font-variant-ligatures: none` on `body`): Victor Mono joins `->` and `<=` into one glyph, and
  people type exactly those into food names.
- **The wordmark is thin, in two colours, and it is one component.** The word "openplate" is set
  in the brand role (`--font-brand`, reached through `font-display`) by the `Wordmark` component and
  nowhere else. The recipe was decided by the operator on 2026-09-21, after judging it against the
  real fonts: Victor Mono at its lowest weight, 100, tracking `-0.03em`, "open" in brand teal and
  "plate" in the ink of the place it sits in. It was Fraunces, a display serif, from M129 until then.
  The role names the same Victor Mono the titles use, so the wordmark is told apart by weight
  and colour and no longer by a face of its own. It stays a role so that changing the face of the
  name is one line, and `tests/unit/wordmark-brand-role.test.ts` fails if the class appears anywhere
  else under `app/`. Monospace helps here: every letter is 0.6em wide at every weight, so Thin and
  Bold are the same width and no row around the word reflows.
- **Centred on the mark by its x-height.** Where the word sits in a row beside the mark, `Wordmark`
  takes `besideMark`, which lifts it by `0.08em` (1.4 px at 18). A flex row centres the line box, and
  the eye reads the middle of the lowercase letters, so without the lift the word hangs low.
  `tests/e2e/wordmark.spec.ts` measures it on a real page to within a pixel. The phone header's
  kicker and the landing heading have no mark beside them and do not take it.
- **Never the brand role on a live figure.** It is weight 100, a hairline, and it belongs to a name.
  **A figure in a column of its own is `font-mono tabular-nums`** (the hero figure, a stat tile, the value of
  a gap row or an entry row). A figure in a line of words is `tabular-nums` alone, through `Figures`.
- Fonts are **self-hosted**, Inter and Victor Mono via `@fontsource-variable/*` imports in
  `root.tsx`. There is no other font file: the 67 KB Fraunces file went with the serif. Never a Google Fonts CDN `<link>`
  (openplate is privacy-first and self-hosted, no third-party font beacons).
- Scale (plain Tailwind, applied consistently):
  - Header page title on a phone: `truncate text-lg font-semibold leading-tight tracking-tight md:text-2xl`,
    4px (`gap-1`) under the 12px wordmark kicker. 18px, and FIXED: the operator chose it on
    2026-09-22 after a playground comparison (it had been 14px since M243). Fitting is a
    requirement on the STRINGS. Every title must fit its slot at 360px and 390px in all six
    languages, which at 0.6em per character is about 21 characters at 360px and 24 at 390px. A
    title that does not fit is fixed by a shorter string, never by a smaller size, a clamp or a
    shrink to fit. From `md` it is 24px, alone in the bar. `HEADER_TITLE_PX` in
    `tests/design-contract.ts` holds the phone's size, and
    `tests/e2e/header-title-fit.ts` lists the strings still waiting to be shortened, a list that
    only shrinks.
  - Landing wordmark: `text-5xl sm:text-6xl`, the weight and the tracking come from `Wordmark`
  - Card title: `text-lg font-semibold leading-tight tracking-tight text-balance` (the `CardTitle`
    primitive's default; auth and onboarding screens override the size). It is 18px on every card.
    M243 had stepped it to 16px while fourteen Insights cards kept an explicit `text-lg`, so one
    screen drew both sizes over the same 14px body and no title stood clear of the text under it.
    On 2026-09-21 the operator called the cards flat, with no visual hierarchy. The default went
    back to 18px and the overrides were deleted. `CARD_TITLE_OVER_BODY_MIN_RATIO` in
    `tests/design-contract.ts` holds the gap, and `tests/e2e/lcc-lineage-hierarchy.spec.ts` measures
    it on a device that has data, which the empty-state read in `lcc-lineage-labels.spec.ts` never saw.
  - Body: `text-sm` (default). The lead sentence of a page is `PAGE_LEAD_CLASS` (`typography.tsx`): 14px on
    a phone and 16px from `md`, never smaller than the button beside it
  - Meta/labels/badges: `text-xs`; muted meta: `text-xs text-muted-foreground`
  - Figures that stand alone: hero 40px, stat 24px from `md` (20px on a phone), row 14px or 16px
- **A card reads in tiers, and each tier looks different, not just a little smaller.** At three
  nearby sizes, size alone does not separate a label from prose, so the tiers also differ
  in case, weight and grey: a title (18px, semibold, ink), a description or note (14px or 12px,
  muted, sentence case), a label (12px, semibold, muted, UPPERCASE: the section label recipe) and
  a figure (20px, 24px from `md`, semibold, `font-mono tabular-nums`, ink). A stat is a label over a figure with an optional
  note under it, and that is `StatTile` (`app/components/trends/stat-tile.tsx`): the weight card,
  the range summary and the fasting stats all use the same label. **A stat tile holds a figure,
  never a sentence.** A stat that has no figure yet gets no tile, and one quiet line under the row
  says why. A filter group is named by the same section label, from the legend it already had.
- Emphasis weight is `font-semibold`; `strong/b` renders 700.
- Numbers in macro grids stand alone, so they are in the mono role: `font-mono tabular-nums`.

---

## 5. Shape, elevation, spacing

**Every corner is square.** Operator decision, 2026-09-22. From M129/01 to M243 spec 03 one radius
meant everything, a card, a list row, a settings inset, a dialog, a textarea and a focus ring alike,
so the shape of a thing said nothing about what the thing was. Spec 03 answered that with a
five-step radius ladder, a data row at 4px up to a hero at 16px, so a person could learn the ladder
once and read a screen faster. The operator called for zero everywhere instead: not a five-way tie
at the same number, which would have kept five names for one idea, but no radius at all. `--radius`
in `app/app.css` is `0`, and every Tailwind radius utility it or Tailwind's own default scale feeds,
`rounded`, `rounded-sm/md/lg/xl/2xl/3xl`, a side or corner variant, an arbitrary `rounded-[…]`,
draws nothing.

`rounded-full` is the one exception, and it is not a step on any ladder: it is drawn only on a shape
that genuinely IS a circle, an avatar, a dot, a round icon button, a switch's thumb and track, a
spinner, a radio indicator. A pill-shaped chip, a segmented control, a progress bar's track, a
search field, all of which used `rounded-full` to fake a rounder corner than the ladder gave them,
draw none now either.

`tests/design-contract.ts` holds the number (`SQUARE_CORNER_PX`, zero) and the exception in one
place, which is where a reversal is a one-line edit. `tests/e2e/square-corners.spec.ts` reads the
COMPUTED `border-*-radius` of every visible element on a real page and fails on anything above zero
that is not a circle. A radius is never a test's way of FINDING an element: `Card` carries
`data-slot="card"` for that, because a selector like `div.rounded-2xl.bg-card` fails the day a taste
call moves and passes vacuously the day it moves and nobody notices.

- **One card** (operator, 2026-12-24): `border bg-card`, square, NO shadow at rest. The app had three
  kinds side by side: hairline, hairline with a shadow, and a bordered box in a bordered box. Hover
  changes the ground (next bullet), never the elevation. Only what floats has a shadow: a dialog, a
  sheet, a menu, a popover (`shadow-md` or `shadow-lg`). ONE card at rest is sanctioned to lift:
  the landing hero's screenshot frame, `border-primary/55 shadow-2xl shadow-primary/20` (and
  `dark:border-primary/40 dark:shadow-primary/10`), because it is a product photograph that has to
  lift off the page rather than a card the user can act on (M146). It is the same element as §2's
  single landing `.surface-brand`, so the exception cannot spread without breaking that rule first.
  The recommended tier card on the plan page may carry `shadow-md shadow-primary/20` beside its
  `border-2 border-primary` (owner, 2026-11-02). It is the one card on that screen, and only when
  the biller names it. A neutral card pays for its thinner border in its padding, so the two measure
  the same and a pick changes a colour, never a size.
- Interactive-card hover recipe: `transition-colors duration-300 hover:border-primary/40
  hover:bg-primary/5`. No `dark:` variant is needed, because `primary` is already per-theme, which
  the literal `teal-300`/`teal-600` pair it replaces was only ever emulating. (That pair is banned
  by §11 and four of them still exist, see §11. §2's hover row is the same recipe for rows and
  chips. Hover is invisible on a phone and under headless Chromium, so a layout or colour claim
  may never depend on it.)
- Page container: `mx-auto max-w-5xl px-4 md:px-6` for every public page, so the logo stands on one x from
  the landing to the terms. A page inside the app stands in the frame (see _The frame_ in section 6).
- **No box in a box.** Inside a card, parts are told apart by a hairline between rows or by a
  `bg-muted/50` fill with no border (`StatTile`, `DATA_ROW_CLASS`, the compact `EmptyPanel`).
- **The steps are 4, 8, 12, 16, 24, 32 and 48px**, and nothing between. From `md`: page header to
  content 32, section to section 32, label to its content 12, controls in one row 8, controls under
  each other 12, and at least 12 from a control to the next text. Under `md` sections stand 24 apart.
- **One card padding**, the `--card-pad` variable: 24px, read by `CardHeader`, `CardContent`,
  `CardFooter` and the rows of a list card, so every left edge in a column is one line. A side column
  sets `[--card-pad:1.25rem]` once, on itself, and all its cards follow. A settings inset
  (`SETTINGS_INSET_CLASS`) pads 16px on a phone: it carries rows, fields and code, which need the
  width. The label over either one starts at the edge of the box.

---

## 5b. Texture: the graph paper (M243)

The one piece of texture in the app, taken from lowcarbcheck.org's hero, and the cheapest thing
that stops a screen reading as a scaffolded template. It is a CSS utility in `app.css`, drawn from
tokens, with no image, no SVG and no new colour:

```css
.surface-grid {
  background-image:
    linear-gradient(to right, hsl(var(--border) / 0.7) 1px, transparent 1px),
    linear-gradient(to bottom, hsl(var(--border) / 0.7) 1px, transparent 1px);
  background-size: 28px 28px;
  background-position: -1px -1px;
}
```

- **`--border` is themed**, a pale teal-grey in light and a deep one in dark, so the paper reads in
  both themes from one declaration, with no second rule, no new token and no literal.
- **28px cells.** The original SVG stretches to about 128px at desktop width, which is far too
  coarse for a 390px column.
- **Two alphas, one cell.** The page grid (`.surface-grid`, behind the landing fold) is drawn at
  seven tenths. Three tenths was tried first, out of a worry about the 12px captions under the hero
  figures, and at three tenths the paper is simply not there in either theme. The hero panel is
  drawn at nine tenths (see the next bullet). The cell and the alphas are `GRID_CELL_PX`,
  `GRID_LINE_ALPHA` and `HERO_GRID_LINE_ALPHA` in `tests/design-contract.ts`.
- **The hero's paper is a fading band (operator decision, 2026-10-11).** The whole-panel paper read
  as generic, and on a data-heavy or an empty screen the eye got lost in it. The hero keeps the
  same 28px paper, a little stronger, but only behind its head band: fully visible for the first
  56px from the top and gone by 170px (`HERO_BAND_SOLID_PX`, `HERO_BAND_FADE_END_PX`). Below that
  the panel is the plain `--card` fill. What keeps the paper off the small text is that it ends
  above the data, not a weaker line. It is drawn by one more background layer, listed first so it
  paints on top of the two grid layers: a vertical gradient from clear to opaque `--card`. A
  `mask-image` on the panel was refused because it masks the panel's children too, and a
  pseudo-element because it needs positioning changes at every call site.
- **From `md` no horizontal line of the paper runs through or touches a line of text**, so each hero
  places its paper with `background-position`, and only the digits of a 40px lead figure, which are
  taller than a cell, may have a line behind them. `/fasting` has text of too many heights for one
  shift, so from `md` its card shows the paper only in the top corner that holds no words.

**Where it is drawn, and where it is NOT.** Two places only: inside the one hero panel
(`.surface-brand` declares its own copy, §2) and behind the landing hero section (`.surface-grid`
on the wrapper in `app/routes/index.tsx`). It is deliberately **not** on the app shell's `<main>`,
which was the first proposal: opaque cards would leave the paper visible only in 16px gutters and
behind the smallest grey text, which is noise rather than texture.
`tests/e2e/lcc-lineage-hero.spec.ts` asserts the dashboard's hero is the only element on that
screen painting a grid, with a second-hero control that must break both that claim and the count.

---

## 6. Component recipes

**Icons.** The icons come from `openplate-brand`, installed by `pnpm sync:brand-icons` into
`app/components/brand-icons.tsx`. A screen draws `<BrandIcon name="..." />`. The set is a 24 grid with
a stroke of 2, in `currentColor`. A product icon has a second tone: one soft shape, the same
`currentColor` at 0.18. Paper things (a page, the notebook, a card) carry the leaf corner of the mark,
two opposite corners as wide arcs. Arrows, ticks and the other system glyphs stay a plain line.
`fill-current` on an icon makes its soft shape solid, for a star that is switched on. Size: 20 px in
the navigation, in a tile and in a default button, 24 px in the main action and in an empty state, 16 px
only inside a line of 12 or 14 px text. `PlateGlyph` draws the mark itself in the same grammar, for an
empty state. There is no `lucide-react` and no second icon library. An icon is never edited by hand
here: change it in the brand repository and sync.

**The parts a page is built from** (2026-12-23). A new screen takes these before it draws its own:

- `PageIntro`: the first block of a sub page. The page's icon on graph paper, then one or two
  sentences that say what the page is for: 16 px from `md`, or 14 px under a card title.
- `IconTile`: a square with a hairline and one icon: 36 px in a row (`sm`, 20 px icon), 44 px in an
  empty list (`md`, 24 px icon), 64 px on an empty page (`lg`, 32 px icon). The icon is ink, never teal,
  so a page of rows spends none of the accent.
- `ScreenDoor` (`app/routes/dashboard.tsx`): a row that opens another screen: tile, title, one line,
  arrow. On a phone each is a card, two side by side from 640 px. From `md` the doors are one card with
  hairlines.
- `EmptyPanel`: where there is nothing yet, in two forms. `variant="page"` is the main column of an
  empty page, and **an empty page is a designed page**: it fills its column (352 px or more from `md`)
  with the plate or an icon tile, a title of 18 px (20 from `md`), one sentence, ONE main action
  (`action`, a `lg` button or the composer in its `row` layout) and a quieter second way
  (`secondary`). The default, compact form is for a list inside a card or a section: a tile and one
  sentence on a `bg-muted/50` fill, with no border.
- `ChoiceChip`, and `choiceChipClass` (`app/lib/choice-class.ts`) for a label or a button that is not
  one: one option in a set. **A picked option is INK, never teal.** Teal is the next thing to press,
  and a teal chip beside a teal button asked for two presses at once. An option that is not picked
  has the page colour and an edge stronger than a hairline. `Button` has the same look as its
  `picked` variant.
- A two to four way switch in a frame (kcal or g, Insights tabs, range, start now or later):
  `SEGMENTED_CLASS` on the frame and `segmentClass(isActive)` on each option
  (`app/lib/choice-class.ts`). The active option is INK, the page colour on `--foreground`. Never an
  outline, which reads as focus.

**One control scale from `md`: 32, 36, 40 px** (operator, 2026-12-24). A row of controls used to hold
heights of 36, 44 and 64 px side by side. Three heights are left, and controls in one row share one:

| Height | What takes it |
| --- | --- |
| 32 px | `Button` `sm` and `icon-sm`, `ChoiceChip`, one option in a switch, an icon button in a row |
| 36 px | `Button` `default` and `icon`, `Input`, `Select`, `NativeSelect`, a switch as a whole |
| 40 px | `Button` `lg` and `icon-lg`: the one main action of a page, with its field. The photo button and the text field of the composer are this pair |

Words in a control are 14 px at every step. The icon is 16, 20 and 24 px, 10 px from the words. **A
button is as wide as its words.** It fills its row on a phone, or in a column narrower than 360 px, and
nowhere else. On a phone every height is 44 px or more (see _Tap targets_), and a caller's `min-h-11`
on a `Button` holds only there.

**Focus.** A 2 px line in `--ring`, 2 px away from the control (`FOCUS_RING_CLASS`), or inside the edge
where a control touches its neighbour (`FOCUS_RING_INSET_CLASS`, both in `app/lib/focus-class.ts`). A
field turns its own edge into that line. A plain link in a text and a `summary` get it from a base rule in
`app/app.css`. Never a soft halo: at half strength it was 2.1:1 in light.

**Fields.** An input, a select and a text area (`Input`, `Select`, `NativeSelect`, `Textarea`) share
`FIELD_CLASS` (`app/lib/field-class.ts`): the card's own ground and a `--input` edge, which is 3:1 on the
card and the page in both themes, and no shadow. A hairline is a divider, not the edge of a thing to
type in. A field that is off has a quiet fill and words that still read.

**A list is one card with hairline rows** (operator, 2026-12-24), never a card per row. The recipe is in
`app/components/list-row.ts`: `LIST_CARD_CLASS` on the list, `LIST_CARD_ROW_CLASS` on each row, and
`LIST_CARD_ROW_LINK_CLASS` added on a row that opens something. Inside a `Card` with a header the list
takes `LIST_INSET_CLASS` instead, so its hairlines run to the card's edges and there is no second border.

**A list of editable lines** (the pantry) is ONE card with hairlines between the lines, never a card a
line. The column names stand once at the top from `md`. On a phone they are the hint in an empty
field, and every field keeps its own label for a screen reader. From `md` a line edits in place: its
fields draw no edge until the pointer is on the line, and the field with the cursor has the full edge
and the ring. A touch screen has no hover, so there the hairline is always drawn. The ways to add stand
in one toolbar over the list, a new line comes in at the top with the cursor in it, and the save button
stays at the lower edge of the window. `tests/e2e/pantry-and-photo-desktop.spec.ts` checks it.

**Marks that are not only a colour.** In the seven day strip an over-goal day is a square and an
under-goal day a circle. An empty day in the streak grid has a ring. The weekday names above them are
Inter. The dots on the quick-add chips have a key below them with the three limits.

**Insights has no doors.** Its first tab shows figures. The other tabs are the way to the rest, so no
card on it only repeats a tab.

**The overview is one board** (2026-12-24). From 1200 px it has the two columns of a `PageSplit`: today and
the doors at the left, the streak, the last seven days and the weight at the right, 32 px apart, and the
cards of a row end on one line. On a device with no food at all, `md` and up show one invitation and the
composer in the today card, not a page of zeros.

**The frame** (operator, 2026-12-24: "the wrapper conflicts"). One container holds the header's row and
the page: `PAGE_FRAME_CLASS` in `app/components/page-frame.tsx`, 1152 px of content (`max-w-6xl`) with 16
px beside it on a phone, 24 px from `md` and 32 px from `lg`. So the title and the page start on the same
x on every page, and the avatar ends on the frame's right edge. The title had stood at 333, a page at 440 or
505 and the dashboard at 280. `AppWrapper` draws the frame, a page never does.

**Column width.** A page opens with one `PageColumn`, always at the left of the frame, never centred in it:

- `width="reading"` (`max-w-reading`): 672 px, or the whole frame where less than 80 px would be left beside it, as at
  1024 px. Forms, settings sub pages, legal text.
- `width="full"`: the frame. The dashboard, Insights, the settings hub, Administration, tables, and every page with a
  `PageSplit`.
- `PageSplit` has a `main` and an `aside`. From 1200 px of window they stand side by side, 32 px apart, and
  the aside is 340 px. From `md` to there it is one column with the aside on top. A phone has the order of
  `phoneOrder`. The split stacks its parts itself (24 px apart, 32 px from `md`) and gives the cards in the
  aside their 20 px.

Below `md` all of it is `mx-auto max-w-2xl`, so nothing here moves a phone. An older page that still writes
that wrapper by hand is set to the left by `AppWrapper`. `tests/e2e/desktop-frame.spec.ts` measures the
edges at 1024, 1311, 1440 and 1920 px.

**The Back link.** From `md` a quiet line of text on the frame's left edge, 32 px under the header and 16 px
over the page, with no band. On a phone it stays a 44 px target in a band of its own.

**A bar that pins** (`StickySubheader`, the diary's toolbar). From `md` it is no box: the page's ground
behind one row of controls, over the frame's gutters too. The row rests 32 px under the header, goes up with
the page and stops 12 px under the header. What scrolls under it fades out over 12 px. On a phone it is the
bar that hangs on the header. The page around it uses `space-y-*`, not `gap-*`.

**The diary from `md`.** The toolbar holds the day at the left and, from `lg`, the composer at the right; under
`lg` the composer stands over the meals. Each meal is one card: its name and its sum in the head, then
hairline rows. The side column holds the day's figures (the hero), the week, and what the day was made of. An
empty day keeps that column with zeros, so the first entry moves nothing in it, and its panel holds the composer.
An entry opens as one card, with its actions in the side column from 1200 px and under the card below that.

**Adding food from `md`.** The switch between Search, Describe and Photo is a 36 px row, as wide as its words, in one
place on all three pages. The search field runs over the frame with "Log with AI" inside its right end, and the results are
one list card; from 1200 px the usual foods stand beside it. The photo box is a drop zone of one height, empty or with the
picture in it. The review of a scan keeps the meal, the sum and the log button in a side card that stays in view from
1200 px, and in a bar at the lower edge under that. Where nothing is usual at this meal there is no side column.

**The label check and the family vault from `md`.** The label check has the check in the main column and the watchlist at the
side. The vault has the name and the shared lists in the main column, and the members, the invitation and the member key at the side.

**Settings from `md`.** From 1200 px the hub is two columns of groups on the frame. The groups keep one order, down the first
column and then the second, and `splitHubColumns` cuts where the two are closest in height. A sub page is a reading column. One
with a second subject uses `SettingsSplit`, which is a `PageSplit` whose main part stays first at every width, because the
main part is what the person came to set. One question with a few answers (`option-list.tsx`) is one list in the card, with
hairlines to its edges and a radio mark in ink, not a box for each answer. A run of switches or of questions that open is one card with
hairline rows too (`SwitchCardList`, `SettingsDisclosureList`). On a phone each of these keeps its own box.

**Administration from `md`.** The header says the title once, for every tab. The figures are one card in four parts, over the
tabs. People, invitations, activity and reports are list cards whose rows run to the card's edges. One person and one report are a
split. A role, "New" and "Pending" are neutral badges, and only a suspended account is red.

**The sidebar.** A panel of 256 px with 12 px at each side, a rail of 60 px. A row is 36 px high with a 20 px
icon, 12 px and the word. The rail is one row button plus the same 12 px, so the mark and the icons stand on one
x in both states and a toggle moves none of them. The toggle is in the panel, not in the header: right of the
wordmark while it is open, under the mark on the rail, on the line the group's label had. On the rail every
icon has its name as a tooltip. A hairline has 12 px over and under it. The foot is one block: Settings, then
two lines of 32 px, the two links and the version. `tests/e2e/main-menu-surface.spec.ts` reads the places.

**The doors and the first run.** `/welcome`, sign in, sign up, the password pages, `/recover`, the invite pages and
`/offline` have no app frame. From `lg` they are two panes (`DoorShell`): the mark, the name and one sentence at the
left on the menu's ground, the question at the right on the page and not in a card, 352 px wide. Both panes start at 18 %
of the height, in every state, so an error never moves a title. The first run has the menu's own 256 px at the left with its
four steps, and one bar at the foot of the window that holds Continue, so the button has one place on every step.

**A page of text** (the legal pages) has 672 px of text at the left of its container. From `lg` a page with four sections
or more has them as links at the right, from the page's own headings.

**Buttons.** The shadcn variants, with `default` teal via `--primary`, no shadow, and the three sizes above.
Pending state (see §7) is built into `SubmitButton`. A disabled primary button is grey with words that
still read, not faded teal. `destructive-outline` opens something that cannot be taken back (dissolve
a household, revoke a token); the filled `destructive` is the last step, in the dialog. Red WORDS use
`text-destructive-ink`: the fill's red measures 2.9:1 on a dark card.

**A secret on the page.** A token opens as dots with a Show button beside it, in its own box and in
every block that carries it. The copy button always takes the real one.

**The teal budget, counted per screen (M243 spec 05b).** "Use the accent sparingly" has never
stopped a single teal icon from being added, because no one addition is the one that breaks the
page. `TEAL_BUDGET_CEILING` in `tests/design-contract.ts` freezes the number each screen measured
on the build that shipped: `/settings` 3, `/trends` 5, `/add/search` 4, `/diary` 8, `/dashboard`
12. A number counts one element inside `main` whose own text colour, background colour or drawn
border resolves to `--primary` at any alpha above zero, and
`tests/e2e/lcc-lineage-teal-budget.spec.ts` does the counting with an injection control that proves
one more element breaks the ceiling. Every screen pays two before it draws anything of its own, the
header wordmark and the raised launcher. `/settings` was exactly those two until M259 put Settings
in the More sheet, which lights the More tab there as it does on every page the sheet holds. The
next feature that wants the brand colour takes it away from something else, or moves a line in
that file on purpose.

**Rows.** Named surfaces in `app/components/list-row.ts`, because four lists used to draw the same idea
three ways:

- The list card and its rows, above.
- `DATA_ROW_CLASS` = `flex items-center gap-2 bg-muted/50 p-3`, a DATA row inside a panel that is
  already a card. It goes nowhere, so it has no border and a quieter fill. With
  `DATA_ROW_LABEL_CLASS`, `DATA_ROW_VALUE_CLASS` and `DATA_ROW_DOT_CLASS` (a dot, so still
  `rounded-full`) it is label, value, dot, and nothing else: no icon, no tile, no chevron. This is
  lowcarbcheck.org's signature row. From `md` the day's figures drop that fill and the dot: a word at the left, a
  figure at the right, a thin meter under them.
- Giving both the same surface is what made a screen read as boxes inside boxes.

**Settings rows** have an `IconTile`, a title, one line of status and a chevron. A settings row navigates, so
the chevron earns its place, and a hub of fifteen rows in six languages is scanned by shape before
it is read, so the glyph earns its place too. The tile is neutral and the glyph is ink: fifteen teal
tiles spent the whole screen's accent on decoration.
`SETTINGS_INSET_CLASS` (`border bg-card`) is the one container both the hub's groups and the
sub-page blocks compose.

**Badges/pills.** `px-2 py-0.5 text-xs font-medium` plus a color pair from §3, no radius: a chip
that used `rounded-full` to read as a pill is squared like everything else in §5. A NEUTRAL chip
uses `CHIP_NEUTRAL` (`bg-muted px-2 py-0.5 text-foreground tabular-nums`) and never a literal palette
pair; callers add their own `text-xs` and `font-medium`, because the size and the weight are the
caller's business and the fill and the ink are not. A chip and a badge are Inter in sentence case. A
filter chip is a `ChoiceChip`. In a row of filter chips only the ACTIVE one is filled, with ink like every picked option;
polychrome pastel chips were considered and refused.

**Food match card** (curated data from lowcarbcheck.org) — the richest element; model on LCC's
`FoodItem`:

- Thumbnail 48 px, 40 px from `md`, `object-cover bg-muted`, `loading="lazy"`; container clips
  (`overflow-hidden`).
- Title `line-clamp-2 text-sm font-medium`, never cut on one line; the source is a neutral chip.
- Net-carb badge colored by §3, at the right edge of the row from `md`; macro summary
  `text-xs text-muted-foreground`.
- Outbound link `text-xs text-primary hover:underline underline-offset-4`.
- Attribution (BLS etc.) stays `text-xs text-muted-foreground` — legally required, never drop it.

**Field errors:** one shared `<FieldError>` rendering
`text-sm text-red-600 dark:text-red-400` (never re-inline the red `<p>`).

**Inline alerts** — shadcn `Alert` pattern: `border p-4 text-sm` with icon; destructive:
`border-red-500/50 text-red-700 dark:text-red-400 [&>svg]:text-current bg-red-50 dark:bg-red-900/20`.
Use for action errors that must persist on screen (form-level failures).

**Nav.** The current row of the sidebar is lifted off the panel (`--sidebar-accent`) and its words are ink.
The bottom tab bar's active tab has a teal icon on `bg-primary/5` under an `after:` top rule at
`bg-primary`, and its word is ink too, so the state never depends on hue alone. A tab that is not lit is muted. It is one of the two
teal marks every screen pays for (see the budget above).

**The phone bottom bar** has three slots of equal width (M258): Diary, the raised plus, and More.
The plus is slot two of three, so its centre is the screen's centre. Diary comes from the one
catalog in `app-sidebar.tsx` (its `phone` field is `'tab'`), so the bar, the More sheet and the
sidebar cannot name a destination two ways. The plus and More are not destinations: a tap on the
plus opens the add sheet, and a tap on More opens the More sheet. A flat slot is an icon over an
11 px label, the size of the label under the plus. More takes the active treatment on the pages it
holds, so exactly one slot is lit on those pages; the plus lifts on the add screens. There is no
hamburger, and a long press on the plus does nothing a tap does not.

**The More sheet** rises from the bottom and holds one square tile per page the bar does not carry:
Overview, Insights, Pantry, Fasting, Nutrients and Goals. They run in the catalog's order reversed,
filled from the top left, so Overview, the most used, sits bottom right under the thumb. Above the
tiles, far from the thumb, is one full-width Settings row (M259): square cornered and bordered like
a tile, icon, label, and a chevron at the right end. It is a row and not a seventh tile, because
seven tiles in three columns leave two blank cells. The page on screen is the tile or row marked
with `aria-current` and the primary tint, and More is lit on those pages, the settings hub
included. Plan and Administration are not in it: on a phone they live in the avatar menu, which
also keeps its Settings row.

**The main menu has a surface of its own** (operator, 2026-12-24: "the background is the same as the
main wrappers making it hard to read"). The desktop sidebar, the More sheet and the avatar menu stand
on `--sidebar`, a deeper panel in the light theme and a raised one in the dark theme. A tile, the
current sidebar row and a focused menu item are lifted off it with `--sidebar-accent`. Wrap such a
panel in `.surface-menu`, which gives the shared pieces inside it (teal, quiet words, separators,
hover) values picked for this ground. The scrim behind a sheet is black at 60 percent.
`tests/unit/menu-surface-contrast.test.ts` holds the step between page, panel and tile at 1.2:1 and
the words at AA or better; `tests/e2e/main-menu-surface.spec.ts` reads the painted colours.

**The menu ends in two quiet links.** The project site and the source code stand under Settings in the
sidebar and under the tiles in the More sheet: `text-xs`, muted, a line icon and the name, no fill and
no border, in a 44 px target on a phone. On the collapsed rail they are two icons with a tooltip. One
list, `useProjectLinks`, feeds both menus.

**Two doors, one sheet.** The bar's More tab and the brand mark at the top left of the header open
the same sheet, one instance held by `MoreSheetProvider` in `more-sheet.tsx`, and it rises from the
bottom whichever door was tapped. Each door is a button that announces the dialog
(`aria-haspopup`, `aria-expanded`, `aria-controls` while open), and focus goes back to the door
that opened it on close. The mark's picture stays a 36 px square; its button pads it to a 44 px
target and gives the room back with a negative margin, so the header title and wordmark do not
move. `tests/e2e/menu-is-found.spec.ts` checks the bar labels, the tile labels and the Settings row
in six languages at 360 and 390 px, that no sheet moves the page from any door, and the circle's
centre; `tests/e2e/three-tab-bar.spec.ts` walks the bar, and `tests/e2e/mark-opens-more.spec.ts`
walks the mark.

**The add sheet leads with the photo** (M259). Its first door is a full-width button filled in the
brand like the raised plus, 64 px tall, a camera glyph and "Plate photo" in words: the one camera
in the sheet. The search row follows, then the composer strip in its words-only form, type and
speak.

**The strip leads with the same photo button** (M260). On `/diary`, `/dashboard` and `/pantry` the
composer strip draws that button above its type and speak row, and the row has no camera key: one
camera per strip, the same `PhotoDoor` component the sheet draws, so the two cannot drift. It is
the one prominent camera on those pages at every width, since the raised plus is phone only. The
pantry names it "Photo", because it photographs a shelf, not a plate. **From `md` the two are a 40 px
pair**, and the page picks how they stand: `layout="row"` puts the button, as wide as its words, before
the field, for a toolbar or any column of 360 px and up; the default `stacked` puts it over the field,
for a narrower column. On a phone both are the same column, 64 px button first. `tests/e2e/strip-photo-button.spec.ts`
checks it, the label in six languages at 360 px.

**The mark is the clean logo.** It carries no badge and no dots. The small round badge of M260 is gone
(operator, 2026-12-24: "awkward with the 3 dots"); the More tab is the door that says what it is.
`tests/e2e/mark-opens-more.spec.ts` checks it.

**Macro shares.** A macro share is by calories by default (protein and carbs at 4 kcal per gram, fat
at 9, fibre not a segment), in the diary's "What you ate", the Insights "An average day" and "Where
your calories come from". A two-option control (`MacroBasisToggle`, "kcal" and "g", both one fixed
width, the active one filled with ink and never teal, which would break `/trends`' ceiling) sits on the same row as the block title and switches the share to grams; the choice is a
device preference (`openplate:macro-share-basis`) that an erase keeps. The grid keeps its four cells
in both modes, and in calorie mode the fibre cell is `invisible`, so switching moves nothing.

**Tap targets.** 44px is the floor on a phone for anything a thumb touches: buttons, icon
buttons, switches, date-picker cells, filter chips, settings rows, footer links, a sheet's close
key. `tests/e2e/lcc-lineage-tap-targets.spec.ts` measures it per screen and carries exactly four
reasoned exceptions, each named in that file. From `md` the control scale above holds. A control that will not
fit is made to wrap rather than shrink: the update ribbon wraps its sentence and keeps its two
keys at 44px, instead of cutting the version number off the end.

---

## 7. Motion & feedback (non-negotiables)

- **Global progress bar** (LCC's `indeterminate` pattern, teal): fixed `top-0 h-1 z-50`; track
  `bg-primary/20`, runner `h-full w-1/3 bg-primary animate-indeterminate` with keyframe
  `from { translateX(-100%) } to { translateX(400%) }`, `1s ease-in-out infinite`. It must run
  during **both** `useNavigation().state !== 'idle'` **and** any non-idle `useFetchers()` — slow
  action POSTs (the AI vision call) live in `submitting`, not `loading`.
- **Pending buttons**: every submit button disables and shows the `loader` icon (`animate-spin`) + a
  progressive label ("Identifying…", "Saving…"). Use the shared `SubmitButton`; no bare text swaps.
- **Long AI operations** (plate identify, key verification): staged status copy driven by elapsed
  time — e.g. 0 s "Uploading photo…" → 2 s "Analyzing your plate…" → 8 s "Still working — complex
  plates take a moment…". Never leave a silent multi-second gap.
- **Statuses** (`HeaderStatus`, one at a time): the confirmation of every mutation that redirects or
  changes a list (logged foods, quick-add, delete, settings saved). There are no toasts. The status
  stands in the header in the title's place for four seconds, a warning for six, and an error until it
  is closed. It covers nothing and moves nothing, because the header keeps its height.
- **Destructive actions**: AlertDialog confirmation (`ConfirmAction`) with a destructive button and
  pending spinner — `window.confirm` is banned.
- **No layout shift (operator rule, 2026-09-22).** Nothing on a screen moves because the person
  typed, focused a field or picked an option, or because a line loaded or a status arrived. A line
  that can appear (a hint, an error, a preset's detail line, a count, a converted unit) has its box
  from the first paint: render it always and hide it with `invisible`, give its slot a one-line
  `min-h-*`, or place it where nothing sits below it. A lazy chunk or an image reserves its size in
  its fallback, as `WayToLogCard` does. Only an expansion the person asked for (a disclosure, a
  picked style revealing its own fields) may push content down, and never content above the tap
  point. Onboarding is stricter (owner report, 2026-10-01): a pick there moves nothing at all. Every
  answer a pick can reveal is drawn from the first paint and only shown or hidden: in fixed slots
  when two can show at once (`StyleFollowUpCell`), as layers of one grid cell when only one can
  (`reserveLayout` on `ReproductiveStatusFields`, `FirstFoodInstallReserve`). A hidden one is
  `invisible`, `inert`, `aria-hidden` and submits nothing.
  Check it in `tests/e2e/`: read `getBoundingClientRect().top` of the elements below the
  change before and after, and require a `layout-shift` `PerformanceObserver` total of 0. A
  screenshot alone proves nothing here.
  **A scrollbar is a layout shift too (operator report, 2026-10-11).** On a desktop with classic
  scrollbars, a route change from a page that scrolls to one that does not gave the bar's width back
  and moved everything centred by half of it. `html { scrollbar-gutter: stable }` in `app.css`
  keeps that width whether or not the page scrolls, so a page never gains or loses it. Radix's
  scroll lock (`body[data-scroll-locked]`) adds its own right margin the width of the bar, which
  the gutter would make a second helping, so `app.css` cancels it. A new overlay that locks the page
  needs nothing more. `tests/e2e/scrollbar-gutter-moves-nothing.spec.ts` guards both, at 1280px
  with real scrollbars, which the phone project and headless Chromium's default hide.
- **Radix enter/exit**: `tw-animate-css` data-state animations as shipped (fade/zoom/slide).
- **Micro-interactions**: `transition-colors` default; images in interactive cards
  `group-hover:scale-105 transition-transform duration-200`; arrow affordances
  `group-hover:translate-x-1`.
- **Add feedback (M129/03)** — logging a food is the app's core action, so it gets real feedback,
  all of it `motion-safe:`-gated:
  - the hero figure **counts** old → new over ~400ms (`useCountUp`), always from the value
    currently on screen and cancelling any in-flight tween — a second add continues, never
    restarts or stacks;
  - the meter under it moves with a width transition, and its `progress` element keeps the REAL value,
    never a frame;
  - **one status per action, not per row.** Every add path writes through the single
    `FOOD_ADDED_TOAST_ID`, so a four-item plate or four chip taps collapse into one updating line.
- **Celebrations are rationed to genuine firsts**: first food ever logged, first AI-identified
  plate, a full seven-day window. One `animate-celebrate` border pulse on the hero card plus a
  one-line note, banked in `localStorage` so it can never fire twice. No confetti library.
  Anything that could fire weekly is not a celebration.
- **Awards are a record, not a score (M235)**: this section previously banned badges and streaks.
  The app now tracks what a person completes. Follow these constraints across all surfaces under
  `app/components/gamification/`: show no points, no levels, no leaderboards, and no peer
  comparisons. Use no loss language. Never announce a broken streak, but show the lower count on
  the next screen load. Never revoke an award after an edit or a goal change. Use amber, never
  red. Show only one number per screen. The activity streak is that number on both the dashboard
  and Progress. Let users turn off the display in preferences, and maintain the underlying
  record.

---

## 8. Imagery

- Food/plate images: `aspect-video` on a phone (`object-cover`), square corners via container clip,
  placeholder backdrop `bg-muted`. Thumbnails at 40 to 64 px, no radius.
- The plate-photo preview (pre-upload) uses the same box, and from `md` the drop zone of one height; during
  identification it gets a `backdrop-blur` overlay with spinner + staged copy.
- Plate photos never reach our server. A copy stays on this device for a limited time
  (`app/lib/local-store/photos.ts`), and it is in no export and no sync.

---

## 9. Dark mode

Class-based (`.dark` on `<html>`), hand-rolled localStorage toggle (light/dark/system). Rules:
every new component ships both palettes; overlays must resolve the active theme (no
hardcoded `theme="light"` anywhere); status colors use the §3 dark pairs (`-900/30` fills, `-400`
text) — never raw `-100` fills in dark.

---

## 10. Voice

One register, everywhere: **warm, plainspoken, non-shaming, and literally true** — the Goals page
is the reference. Rules, in priority order:

1. **Never imply the user failed.** Over a goal is amber and factual ("12g over today"), never red,
   never an exclamation, never a negative remainder. A gap is a number, not a verdict. Copy
   describes the FOOD or the DATA, never the person.
2. **Never claim more than is true.** The honesty copy — photo retention, "your key, your
   provider", local-first storage — is load-bearing product truth. Rewrite it for warmth, never for
   comfort. The backup banner leads with the architecture ("Your diary only lives here — one
   device, no cloud."), not with what the user neglected to do.
3. **Sentence case, ordinary words.** No Title Case buttons, no operator jargon ("instance",
   "server logs", "invalid") in anything a normal user can reach. "Log in" everywhere — never
   "Login", never a second synonym.
4. **Confirmations end in a period and state the outcome** ("Goals saved.", "Entry updated.").
   The add status additionally reports the running total, because the number is the reason the user
   logged the food: `Added ⟨food⟩` / `To ⟨meal⟩ — Xg net carbs so far today.`
5. **Empty is not an error.** "Empty plate so far." — never "Nothing logged", never "No data".
6. **"Coming soon" is a dead end.** Say what isn't built, what works instead today, and how long
   the workaround takes.
7. **One phrasing per idea.** A sentence that appears on two screens is a bug in one of them (the
   duplicated "This step is entirely optional." lived on both `/scan` and AI settings until
   M129/03 kept it on `/scan` only).

### Hero framing

The main goal leads (carbs, calories or protein, as the person chose), with one meter under it. The
overview answers "how much is left?" and the diary answers "what did the day hold?", so they lead with
different figures. Each comes from one tested module and is never worked out again at a call site.

| state | overview (`app/lib/day-hero-lead.ts`) | diary (`app/lib/day-budget-rows.ts`) |
| --- | --- | --- |
| under a limit | what is left | what was eaten, "/ 50 g", and what is left in words |
| over a limit | the excess, amber | what was eaten, and the excess in words, amber |
| under a floor | what is still needed | what was eaten, and what is missing in words |
| a floor reached | what was eaten, with a check | the same |
| no target | what was eaten, no meter | the same |

The verdict chip stands beside it and grades the DAY in words (§2b), which is why it can stand over a
calorie hero.

## 11. Don'ts

- No new accent colors. The brand is an ACCENT and not a surface (§2), it is counted per screen
  (§6), and it is never a raw color literal in a component. The three `app.css` utilities in §2
  paint the hero, the empty panel and the landing backdrop, and none of them paints the brand hue.
- No `text-teal-*`/`bg-emerald-*`/`bg-zinc-*` literals in app code: every brand, macro and neutral
  value is a token. Colour literals belong in `app/app.css` and nowhere else.
  `tests/unit/design-tokens.test.ts` fails on the amber, neutral, teal and emerald families. It does
  not cover green, yellow and red: `app/utils/carb-status.ts` owns those for the carb status, and
  about twenty files still write one for a success or an error line. New code takes `destructive-ink`
  or the carb status recipe. The urine colours on the check-in screen are samples, not interface.
- No `font-display` or `font-brand` outside `app/components/wordmark.tsx`. The brand role is the
  product's name and nothing else (§4), and `tests/unit/wordmark-brand-role.test.ts` fails the
  build for any other file that writes either token.
- No radius anywhere, except `rounded-full` on a shape that is a circle by design (§5). No radius
  used as a SELECTOR in a test, either: find an element by its `data-slot`, never by
  `div.rounded-2xl.bg-card`.
- No thick left border to mark a block. A rule down the left edge of a card or a row is a template
  tell; `tests/unit/day-budget-rows-component.test.tsx` fails on any `border-l-*` in the budget
  rows, which is where it kept being reintroduced.
- No `window.confirm` / `window.alert`.
- No unlabeled spinners as page content — spinners attach to the thing that's pending.
- No Google Fonts / CDN assets — self-hosted only.
- No inline threshold logic for carb colors — always `app/utils/carb-status.ts`.
- No new one-off card/badge class combos when a recipe above fits.

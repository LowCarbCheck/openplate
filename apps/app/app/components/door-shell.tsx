/**
 * The page around one question that has no app frame yet: which door on `/welcome`, which password on `/sign-in`,
 * what this link is on `/join`.
 *
 * ON A PHONE THIS DRAWS NOTHING. Each page keeps its own `<main>` and its own card, passed in as classes.
 *
 * FROM `lg` IT IS TWO PANES. These pages were a phone's card in the middle of an empty window, and the first screen
 * of the product did not say what the product is. The left pane says it: the mark and the name at a size worth
 * looking at, one sentence, the way to the site and the source. It stands on the ground of the app's own menu, so
 * the first run (`onboarding.tsx`) and then the app take over with the same edge at the left. The right pane holds
 * the question, on the page and not in a card.
 *
 * ONE TOP LINE. The question starts at the same height on every one of these pages and in every state of them, and
 * the name at its left starts there too. Centred, a form that grows by an error line would move its own title.
 */
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { BrandIcon } from '#app/components/brand-icons';
import { PlateGlyph } from '#app/components/plate-glyph';
import { Wordmark } from '#app/components/wordmark';
import { useInstancePolicy } from '#app/hooks/use-public-config';
import { useProjectLinks } from '#app/hooks/use-project-links';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

/** Where both panes start. A share of the height, so a tall window does not leave the question at its top edge. */
const TOP_LINE_CLASS = 'lg:pt-[18vh]';

/**
 * The page's card inside the shell: a card on a phone, and from `lg` the pane's own text.
 *
 * 352 px wide there, which is where a button may still be as wide as its column (DESIGN.md section 6). Under the
 * title the first line of text stands 8 px down, and everything else 24 px.
 */
export const DOOR_CARD_CLASS =
  'w-full lg:max-w-88 lg:space-y-6 lg:[&>div:first-child]:space-y-2 lg:border-0 lg:bg-transparent lg:[--card-pad:0px] md:[&_input]:max-w-none';

/** The one question of the page, at the size of a page title from `lg`. */
export const DOOR_TITLE_CLASS = 'lg:text-2xl';

/** The main action of a door page: 44 px for a thumb, 40 px from `md`, as wide as its column. */
export const DOOR_ACTION_CLASS = 'h-11 w-full justify-center md:h-10';

function BrandPane({ hasDrawnMark }: { hasDrawnMark: boolean }): ReactElement {
  const { t } = useTranslation();
  const { serverHoldsTheDiary } = useInstancePolicy();
  const links = useProjectLinks();
  return (
    <aside
      data-slot="door-brand"
      className="surface-menu hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:block"
    >
      {/* The ground is as tall as the page. What stands on it stays in the window while a long form scrolls. */}
      <div className={cn('sticky top-0 flex h-screen flex-col overflow-hidden px-12 pb-10 xl:px-16', TOP_LINE_CLASS)}>
        <PlateGlyph className="pointer-events-none absolute -right-44 -bottom-32 size-[32rem] opacity-[0.07]" />
        <span className="relative flex items-center gap-4">
          {hasDrawnMark ?
            <PlateGlyph className="size-12 text-primary xl:size-14" />
          : <img src="/icons/icon-192.png?v=2" alt="" className="size-12 xl:size-14" />}
          <Wordmark besideMark className="text-5xl xl:text-6xl" />
        </span>
        <p className="relative mt-8 max-w-[26rem] text-lg leading-relaxed">
          {t(serverHoldsTheDiary ? 'landing.hero.taglineManaged' : 'landing.hero.tagline')}
        </p>
        <ul className="relative mt-auto flex gap-6 text-sm text-muted-foreground">
          {links.map(({ href, label, icon }) => (
            <li key={href}>
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  'flex items-center gap-2 transition-colors hover:text-sidebar-foreground',
                  FOCUS_RING_CLASS,
                )}
              >
                <BrandIcon name={icon} className="size-4" />
                {label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}

export interface DoorShellProps {
  /** The page's `<main>` as a phone draws it. */
  className: string;
  /** Draws the mark in the page and not from its picture file, for the page that is shown when that file is gone. */
  hasDrawnMark?: boolean;
  children: ReactNode;
}

export function DoorShell({ className, hasDrawnMark = false, children }: DoorShellProps): ReactElement {
  return (
    <div className="bg-background text-foreground lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <BrandPane hasDrawnMark={hasDrawnMark} />
      <main
        className={cn(
          className,
          'lg:mx-0 lg:flex lg:max-w-none lg:flex-col lg:items-center lg:justify-start lg:gap-0 lg:px-12 lg:pb-16',
          TOP_LINE_CLASS,
        )}
      >
        {children}
      </main>
    </div>
  );
}

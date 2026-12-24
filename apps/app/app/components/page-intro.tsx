/**
 * The band that opens a tool screen: the screen's icon on graph paper, and one
 * plain paragraph that says what the screen does.
 *
 * It never repeats the screen's name. The header already carries it as the
 * page's `h1`, and a card that says it again is the first thing a person has to
 * skip. The paper is a cell of its own, so no sentence sits on ruled lines.
 *
 * FROM `md` the paragraph is the page's lead sentence, 16 px, or the 14 px text
 * under a card title when there is one. The paper is three squares wide and
 * drawn from its middle, so the icon stands inside a square whatever the height.
 */
import type { ReactElement, ReactNode } from 'react';

import { BrandIcon, type BrandIconName } from '#app/components/brand-icons';
import { cn } from '#app/lib/utils';

/**
 * @param icon - the screen's own icon, the same one its door wears.
 * @param title - an optional one-line statement above the paragraph.
 * @param children - the paragraph, and under it a link or a control.
 */
export function PageIntro({
  icon,
  title,
  children,
  className,
  ...props
}: {
  icon: BrandIconName;
  title?: string;
  children: ReactNode;
  className?: string;
  'data-slot'?: string;
}): ReactElement {
  return (
    <div data-slot="page-intro" {...props} className={cn('flex border bg-card md:min-h-21', className)}>
      <div className="surface-brand flex w-16 shrink-0 items-center justify-center border-r sm:w-24 md:w-[83px] md:[background-position:0_0,center,center]">
        <BrandIcon name={icon} className="size-7 text-primary sm:size-8" />
      </div>
      <div
        className={cn(
          'min-w-0 flex-1 space-y-1 px-4 py-3.5 text-sm leading-relaxed text-muted-foreground sm:px-5 sm:py-4 md:flex md:flex-col md:justify-center md:p-6',
          title === undefined && 'md:text-base md:leading-relaxed',
        )}
      >
        {title !== undefined && (
          <p className="text-[15px] font-semibold leading-snug text-foreground md:font-title md:text-lg md:leading-tight md:tracking-tight">
            {title}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}

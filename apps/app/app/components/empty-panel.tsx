/**
 * Where a list or a page has nothing yet (DESIGN.md section 6, "An empty page
 * is a designed page"). Two forms, one per place it stands in:
 *
 * - `page`: the main column of a page that has no content yet. The plate (or an
 *   icon tile), a title, one sentence, the ONE main action, and the second way
 *   as a quieter control. It is a card and fills its column, so the page keeps
 *   its shape when the first entry arrives.
 * - `compact`, the default: a list inside a card or a section. A tile and one
 *   sentence on a quiet fill. No border, because a card around it has one.
 *   Straight on the page, where no card stands around it, it is the card
 *   itself: `className="border bg-card"`.
 *
 * Empty is not an error: say what will stand here and how to start it.
 */
import type { ReactElement, ReactNode } from 'react';

import type { BrandIconName } from '#app/components/brand-icons';
import { IconTile } from '#app/components/icon-tile';
import { PlateGlyph } from '#app/components/plate-glyph';
import { cn } from '#app/lib/utils';

interface EmptyPanelBaseProps {
  /** The sentence. */
  children: ReactNode;
  /** The one main action: a `lg` button, or the composer in its `row` layout. */
  action?: ReactNode;
  /** The second way, a quieter control: an outline or link button. */
  secondary?: ReactNode;
  className?: string;
}

export type EmptyPanelProps = EmptyPanelBaseProps &
  (
    | {
        variant?: 'compact';
        /** What would be listed here. */
        icon: BrandIconName;
        title?: string;
        titleAs?: 'h2' | 'h3';
      }
    | {
        variant: 'page';
        /** What the page is about. Left out, the plate is drawn: the page is about food. */
        icon?: BrandIconName;
        title: string;
        titleAs?: 'h2' | 'h3';
      }
  );

/** Buttons stand beside each other and wrap; a full width action (the composer) takes a line of its own. */
const ACTIONS_CLASS = 'flex flex-wrap items-center gap-x-2 gap-y-3';

export function EmptyPanel(props: EmptyPanelProps): ReactElement {
  if (props.variant === 'page') return <PageEmptyPanel {...props} />;
  const { icon, title, titleAs: Title = 'h3', children, action, secondary, className } = props;
  const hasActions = action !== undefined || secondary !== undefined;
  return (
    <div data-slot="empty-panel" className={cn('flex items-center gap-3.5 bg-muted/50 p-4 md:gap-4', className)}>
      <IconTile name={icon} size="md" className="bg-card" />
      <div className="min-w-0 flex-1 text-sm leading-relaxed">
        {title !== undefined && <Title className="font-body font-semibold">{title}</Title>}
        <p className="text-muted-foreground">{children}</p>
        {hasActions && (
          <div className={cn(ACTIONS_CLASS, 'mt-3')}>
            {action}
            {secondary}
          </div>
        )}
      </div>
    </div>
  );
}

function PageEmptyPanel({
  icon,
  title,
  titleAs: Title = 'h2',
  children,
  action,
  secondary,
  className,
}: Extract<EmptyPanelProps, { variant: 'page' }>): ReactElement {
  const hasActions = action !== undefined || secondary !== undefined;
  return (
    <section
      data-slot="empty-panel"
      className={cn(
        'flex flex-col gap-6 border bg-card px-(--card-pad) py-8 md:min-h-88 md:flex-row md:items-center md:gap-8 md:px-12 md:py-12',
        className,
      )}
    >
      {icon === undefined ?
        <PlateGlyph className="size-20 shrink-0 text-primary md:size-32" />
      : <IconTile name={icon} size="lg" />}
      <div className="min-w-0 flex-1">
        <Title className="text-lg font-semibold tracking-tight text-balance md:text-xl">{title}</Title>
        <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-muted-foreground md:text-base">{children}</p>
        {hasActions && (
          <div className={cn(ACTIONS_CLASS, 'mt-6')}>
            {action}
            {secondary}
          </div>
        )}
      </div>
    </section>
  );
}

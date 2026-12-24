/**
 * A line icon on a square tile: the one way this app gives an icon a ground.
 *
 * NEUTRAL on purpose. The tile is quiet and the glyph is in the text colour, so
 * a settings hub of fifteen rows spends none of its teal budget on decoration
 * (DESIGN.md section 6). The box has a fixed size, so rows line up whatever
 * glyph they carry.
 */
import type { ReactElement } from 'react';

import { BrandIcon, type BrandIconName } from '#app/components/brand-icons';
import { cn } from '#app/lib/utils';

const TILE_SIZE_CLASS = {
  sm: { tile: 'size-9', icon: 'size-5' },
  md: { tile: 'size-11', icon: 'size-6' },
  lg: { tile: 'size-16', icon: 'size-8' },
} as const;

/**
 * @param name - the brand icon to draw.
 * @param size - `sm` for a row in a list, `md` for an empty list, `lg` for a page with nothing on it yet.
 */
export function IconTile({
  name,
  size = 'sm',
  className,
}: {
  name: BrandIconName;
  size?: keyof typeof TILE_SIZE_CLASS;
  className?: string;
}): ReactElement {
  const { tile, icon } = TILE_SIZE_CLASS[size];
  return (
    <span
      data-slot="icon-tile"
      className={cn('flex shrink-0 items-center justify-center border border-border bg-muted/50 text-foreground', tile, className)}
    >
      <BrandIcon name={name} className={icon} />
    </span>
  );
}

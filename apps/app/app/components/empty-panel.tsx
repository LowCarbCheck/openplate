/**
 * An empty list, said plainly: an icon tile, one sentence, and the way on when
 * there is one. The dashed hairline says "placeholder" (DESIGN.md section 2).
 */
import type { ReactElement, ReactNode } from 'react';

import type { BrandIconName } from '#app/components/brand-icons';
import { IconTile } from '#app/components/icon-tile';

/**
 * @param icon - what would be listed here.
 * @param children - the sentence.
 * @param action - an optional link or button under the sentence.
 */
export function EmptyPanel({
  icon,
  children,
  action,
}: {
  icon: BrandIconName;
  children: ReactNode;
  action?: ReactNode;
}): ReactElement {
  return (
    <div
      data-slot="empty-panel"
      className="surface-brand-soft flex items-center gap-3.5 border border-dashed border-border p-4"
    >
      <IconTile name={icon} size="md" className="bg-background" />
      <div className="min-w-0 space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>{children}</p>
        {action}
      </div>
    </div>
  );
}

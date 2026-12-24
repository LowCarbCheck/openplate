/**
 * "Nothing here yet" inside a settings card.
 *
 * On a phone it is one grey line. From `md` a grey line alone in a wide card
 * reads as a load that failed, so it stands on a quiet ground beside its icon.
 */
import type { ReactElement, ReactNode } from 'react';

import type { BrandIconName } from '#app/components/brand-icons';
import { IconTile } from '#app/components/icon-tile';

export function SettingsEmpty({ icon, children }: { icon: BrandIconName; children: ReactNode }): ReactElement {
  return (
    <div data-slot="settings-empty" className="md:flex md:items-center md:gap-4 md:bg-muted/50 md:p-4">
      <IconTile name={icon} size="md" className="hidden bg-card md:flex" />
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

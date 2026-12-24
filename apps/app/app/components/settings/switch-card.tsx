/**
 * One switch of a settings page: icon, name, a sentence, and the switch.
 *
 * On a phone it is a card of its own. From `md` a run of them stands in a
 * `SwitchCardList` and is one card with hairline rows, because three cards for
 * three switches read as three subjects.
 */
import type { ReactElement, ReactNode } from 'react';

import { BrandIcon, type BrandIconName } from '#app/components/brand-icons';
import { SETTINGS_INSET_CLASS, SETTINGS_PAD_CLASS } from '#app/components/settings/settings-section';
import { Label } from '#app/components/ui/label';
import { cn } from '#app/lib/utils';

export interface SwitchCardProps {
  /** The id of the switch, which the name labels. */
  htmlFor: string;
  icon: BrandIconName;
  label: string;
  /** The switch itself, so its state stays with the caller. */
  control: ReactNode;
  /** An anchor a link can jump to. */
  id?: string;
  className?: string;
  /** The sentence, and a line that can appear below it. */
  children: ReactNode;
}

export function SwitchCard({ htmlFor, icon, label, control, id, className, children }: SwitchCardProps): ReactElement {
  return (
    <div
      id={id}
      data-slot="settings-inset"
      className={cn(SETTINGS_INSET_CLASS, SETTINGS_PAD_CLASS, 'space-y-3 md:space-y-1', className)}
    >
      <div className="flex min-h-11 items-center justify-between gap-4 md:min-h-0">
        <Label htmlFor={htmlFor} className="flex items-center gap-2 text-sm font-medium md:gap-3">
          <BrandIcon name={icon} className="h-5 w-5" />
          {label}
        </Label>
        {control}
      </div>
      {/* From `md` the sentence starts under the name, not under the icon. */}
      <div className="space-y-3 text-sm text-muted-foreground md:max-w-prose md:space-y-1 md:pl-8">{children}</div>
    </div>
  );
}

/** The run: three cards 20px apart on a phone, one card with hairlines from `md`. */
export function SwitchCardList({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="space-y-5 md:space-y-0 md:border md:bg-card md:*:border-x-0 md:*:border-t-0 md:*:last:border-b-0">
      {children}
    </div>
  );
}

/**
 * A settings page with a second subject: the frame, a main part and a side column.
 *
 * It is `PageSplit` with one change. Under 1200px a split puts its aside on top,
 * because on the diary the aside is the day's answer. Here the main part is what
 * the person came to set, so it stays first at every width, and the single
 * column keeps the reading width of the other settings pages.
 */
import type { ReactElement } from 'react';

import { PageColumn, PageSplit, type PageColumnProps, type PageSplitProps } from '#app/components/page-frame';
import { cn } from '#app/lib/utils';

/** Puts the aside back under the main part between `md` and 1200px. */
const MAIN_STAYS_FIRST_CLASS = 'md:max-[75rem]:[&>[data-slot=page-split-aside]]:order-1';

/** The full frame from 1200px, the reading width below it. For a page of several splits. */
export function SettingsSplitPage({ className, ...props }: Omit<PageColumnProps, 'width'>): ReactElement {
  return <PageColumn width="full" className={cn('md:max-[75rem]:max-w-reading', className)} {...props} />;
}

/** One split inside a {@link SettingsSplitPage}. */
export function SettingsSplitRow({ phoneOrder = 'main-first', className, ...props }: PageSplitProps): ReactElement {
  return (
    <PageSplit
      phoneOrder={phoneOrder}
      // 20px apart on a phone, as every settings page.
      className={cn('gap-5 md:gap-8', MAIN_STAYS_FIRST_CLASS, className)}
      {...props}
    />
  );
}

/** The usual case: the whole page is one split. */
export function SettingsSplit(props: PageSplitProps): ReactElement {
  return (
    <SettingsSplitPage>
      <SettingsSplitRow {...props} />
    </SettingsSplitPage>
  );
}

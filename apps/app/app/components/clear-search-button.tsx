/**
 * The button that empties a search box, in the brand's own icon.
 *
 * Chrome and Safari draw a cross of their own inside `type="search"`, in their
 * own blue and at their own size, and Firefox draws none. The browser's one is
 * hidden for the whole app (`app/app.css`) and this takes its place, so the box
 * looks the same everywhere. It is always in the layout and only `invisible`
 * while the box is empty, so nothing moves on the first letter.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { BrandIcon } from '#app/components/brand-icons';
import { cn } from '#app/lib/utils';

/**
 * @param isEmpty - whether the box has nothing in it, which hides the button.
 * @param onClear - empties the box. The caller puts the focus back in it.
 */
export function ClearSearchButton({ isEmpty, onClear }: { isEmpty: boolean; onClear: () => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      data-slot="clear-search"
      aria-label={t('add.search.clear')}
      onClick={onClear}
      className={cn(
        'absolute right-0 top-0 flex size-11 items-center justify-center text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        isEmpty && 'invisible',
      )}
    >
      <BrandIcon name="close" className="size-4" />
    </button>
  );
}

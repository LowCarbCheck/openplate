/**
 * Copies one value and says so for two seconds.
 *
 * Both words are always in the DOM, stacked in one grid cell, so the button is
 * as wide as the longer one from the first paint and "Copied" moves nothing
 * (DESIGN.md section 7).
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { BrandIcon } from '#app/components/brand-icons';
import { Button } from '#app/components/ui/button';
import { cn } from '#app/lib/utils';

const CONFIRMATION_MS = 2000;

/**
 * @param value - the text to copy.
 * @param label - what is copied, for a screen reader ("Copy Server URL").
 */
export function CopyButton({
  value,
  label,
  className,
}: {
  value: string;
  label: string;
  className?: string;
}): ReactElement {
  const { t } = useTranslation();
  const [isCopied, setIsCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // The browser refused the clipboard. The text stays selectable beside the button.
      return;
    }
    setIsCopied(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setIsCopied(false), CONFIRMATION_MS);
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-slot="copy-button"
      data-copied={isCopied}
      aria-label={`${t('mcpSettings.copy')}: ${label}`}
      className={cn('h-10 shrink-0', isCopied && 'border-primary text-primary', className)}
      onClick={() => void handleCopy()}
    >
      <BrandIcon name={isCopied ? 'check' : 'copy'} className="size-4" />
      <span className="grid" aria-live="polite">
        <span className={cn('col-start-1 row-start-1', isCopied && 'invisible')}>{t('mcpSettings.copy')}</span>
        <span className={cn('col-start-1 row-start-1', !isCopied && 'invisible')}>{t('mcpSettings.copied')}</span>
      </span>
    </Button>
  );
}

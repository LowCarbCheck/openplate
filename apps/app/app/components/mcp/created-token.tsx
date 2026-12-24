/**
 * The token the page has just made, shown once.
 *
 * It is a password, so it opens as dots: a person often does this with a screen
 * share or a colleague beside them. The copy button always takes the real one.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { BrandIcon } from '#app/components/brand-icons';
import { CopyButton } from '#app/components/copy-button';
import { Button } from '#app/components/ui/button';
import { maskToken } from '#app/lib/mcp/agent-setup';
import { cn } from '#app/lib/utils';

/**
 * @param token - the secret itself. It lives in the page's memory only.
 * @param isVisible - whether the person asked to see it.
 */
export function CreatedToken({
  token,
  isVisible,
  onVisibleChange,
}: {
  token: string;
  isVisible: boolean;
  onVisibleChange: (isVisible: boolean) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <div
      data-slot="mcp-created-token"
      className="space-y-3 border border-primary bg-primary/5 p-3.5 text-sm md:border-0 md:p-4"
    >
      <output className="flex items-start gap-2 leading-relaxed text-foreground">
        <BrandIcon name="check" className="mt-[3px] size-4 text-primary" />
        <span className="min-w-0">
          <strong className="font-semibold">{t('mcpSettings.tokens.createdNotice')}</strong>{' '}
          {t('mcpSettings.tokens.copyOnceWarning')}
        </span>
      </output>
      <code className="block min-h-10 border border-border bg-background px-3 py-2.5 font-mono md:border-0 text-xs leading-relaxed [overflow-wrap:anywhere]">
        {isVisible ? token : maskToken(token)}
      </code>
      {/* Always in the box, so showing the token moves nothing. */}
      <p className={cn('text-xs leading-relaxed text-muted-foreground', isVisible && 'invisible')}>
        {t('mcpSettings.guide.copyHasToken')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton value={token} label={t('mcpSettings.tokens.title')} />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-10"
          data-slot="mcp-token-reveal"
          aria-pressed={isVisible}
          onClick={() => onVisibleChange(!isVisible)}
        >
          <BrandIcon name={isVisible ? 'eye-off' : 'eye'} className="size-4" />
          {isVisible ? t('mcpSettings.tokens.hide') : t('mcpSettings.tokens.show')}
        </Button>
        <Button asChild variant="link" size="sm" className="h-10 px-2">
          <a href="#agent-setup">{t('mcpSettings.tokens.openGuide')}</a>
        </Button>
      </div>
    </div>
  );
}

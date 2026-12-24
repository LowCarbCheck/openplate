/**
 * What a token may do, as one row per permission: the plain words first, then
 * the code the agent's own error messages use.
 *
 * Reading is one thing and writing is another, so each row says which it is.
 * A person who has never heard of a scope can still pick the right ones.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { BrandIcon } from '#app/components/brand-icons';
import type { HouseholdMcpScope, PersonalMcpScope } from '#app/lib/sync/hosted-mcp-actions';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

const SCOPE_TEXT_KEYS = {
  'diary:read': 'mcpSettings.tokens.scopeWords.diaryRead',
  'diary:write': 'mcpSettings.tokens.scopeWords.diaryWrite',
  'checkins:read': 'mcpSettings.tokens.scopeWords.checkinsRead',
  'checkins:write': 'mcpSettings.tokens.scopeWords.checkinsWrite',
  'experiments:read': 'mcpSettings.tokens.scopeWords.experimentsRead',
  'experiments:write': 'mcpSettings.tokens.scopeWords.experimentsWrite',
  'pantry:read': 'mcpSettings.tokens.scopeWords.pantryRead',
  'pantry:write': 'mcpSettings.tokens.scopeWords.pantryWrite',
  'recipes:read': 'mcpSettings.tokens.scopeWords.recipesRead',
  'household:read': 'mcpSettings.tokens.scopeWords.householdRead',
} as const satisfies Record<PersonalMcpScope | HouseholdMcpScope, string>;

/**
 * @param scopes - the permissions of the chosen family, in the order they are drawn.
 * @param selected - the ones the token will carry.
 */
export function ScopeOptions({
  scopes,
  selected,
  onToggle,
}: {
  scopes: readonly (PersonalMcpScope | HouseholdMcpScope)[];
  selected: readonly string[];
  onToggle: (scope: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="grid gap-2 sm:grid-cols-2 md:gap-x-6 md:gap-y-0">
      {scopes.map((scope) => {
        const isSelected = selected.includes(scope);
        return (
          <button
            key={scope}
            type="button"
            aria-pressed={isSelected}
            data-slot={`mcp-scope-${scope}`}
            onClick={() => onToggle(scope)}
            className={cn(
              'flex min-h-14 items-start gap-2.5 border px-3 py-2.5 text-left transition-colors',
              FOCUS_RING_CLASS,
              isSelected ? 'border-primary bg-primary/5' : 'border-border bg-background hover:bg-muted/50',
              // Ten rows of a check list from `md`, not ten boxes in the card.
              'md:-mx-2 md:border-0 md:bg-transparent md:px-2 md:py-2 md:hover:bg-muted/50',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'mt-0.5 flex size-5 shrink-0 items-center justify-center border',
                isSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground',
              )}
            >
              {isSelected && <BrandIcon name="check" className="size-3.5" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium leading-snug text-foreground">{t(SCOPE_TEXT_KEYS[scope])}</span>
              <span className="block font-mono text-xs leading-relaxed text-muted-foreground">{scope}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

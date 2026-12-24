/**
 * Personal Label Check (`/label-check`, M7 Spec 07 Wave 1).
 *
 * Deterministic ingredient text checker running strictly on-device against:
 *   - the person's EU-14 allergens
 *   - their reproductive life phase
 *   - their custom ingredient watch-list (maltitol, sorbitol, inulin, etc.)
 *
 * STRICT TWO-STATE VERDICT: either matched terms are highlighted (`found`) or
 * the screen states plainly that nothing matched in the readable text and that
 * this is not a safety check (`none_found_unchecked`). There is never a green
 * "safe" badge.
 */
import { useState, type FormEvent, type ReactElement } from 'react';
import { useRevalidator } from 'react-router';
import type { Route } from './+types/label-check';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';

import { ChoiceChip } from '#app/components/choice-chip';
import { IconTile } from '#app/components/icon-tile';
import { Link } from '#app/components/link';
import { PageColumn, PageSplit } from '#app/components/page-frame';
import { PageIntro } from '#app/components/page-intro';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { Switch } from '#app/components/ui/switch';
import { Textarea } from '#app/components/ui/textarea';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { evaluateLabelText, SUGGESTED_LABEL_WATCH_TERMS } from '#app/lib/label-check';
import { readCachedHouseholdAllergies } from '#app/lib/sync/household-vault';
import {
  getLocalAllergens,
  getLocalBodyMetrics,
  getLocalLabelWatchList,
  putLocalLabelWatchList,
} from '#app/lib/local-store';
import { CHIP_NEUTRAL } from '#app/components/list-row';
import { cn } from '#app/lib/utils';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: metaTitle(metaLanguage(matches), 'meta.labelCheck') },
];

export const handle = {
  title: 'Label check',
  titleKey: 'labelCheck.title',
  backTo: '/pantry',
};

export async function loader() {
  return {};
}

export async function clientLoader() {
  const [allergens, bodyMetrics, watchList] = await Promise.all([
    getLocalAllergens(),
    getLocalBodyMetrics(),
    getLocalLabelWatchList(),
  ]);
  const cachedHousehold = readCachedHouseholdAllergies();
  return {
    allergens,
    reproductiveStatus: bodyMetrics.reproductiveStatus ?? null,
    watchList,
    householdName: cachedHousehold?.householdName ?? null,
    householdProfiles: cachedHousehold?.profiles ?? [],
  };
}
clientLoader.hydrate = true as const;

export function HydrateFallback(): ReactElement {
  const { t } = useTranslation();
  return (
    // From `md` it stands where the page's first line will stand, not in a centre of its own.
    <output
      className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground md:mx-0 md:py-0 md:text-left"
      aria-live="polite"
    >
      {t('labelCheck.loading')}
    </output>
  );
}

export default function LabelCheckRoute({ loaderData }: Route.ComponentProps): ReactElement {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  const { allergens, reproductiveStatus, watchList, householdName, householdProfiles } = loaderData;

  const [ingredientsText, setIngredientsText] = useState('');
  const [newTerm, setNewTerm] = useState('');
  const [includeHousehold, setIncludeHousehold] = useState(true);

  const hasText = ingredientsText.trim().length > 0;
  const verdict =
    hasText ?
      evaluateLabelText({
        ingredientsText,
        allergens,
        reproductiveStatus,
        watchList,
        householdProfiles: includeHousehold ? householdProfiles : [],
      })
    : null;

  async function saveWatchList(nextTerms: readonly string[]): Promise<void> {
    await putLocalLabelWatchList(nextTerms);
    await revalidator.revalidate();
  }

  async function handleAddCustomTerm(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const cleaned = newTerm.trim().toLowerCase();
    if (cleaned === '') return;
    await saveWatchList([...watchList, cleaned]);
    setNewTerm('');
  }

  async function handleToggleSuggested(term: string): Promise<void> {
    const exists = watchList.includes(term);
    const next = exists ? watchList.filter((item) => item !== term) : [...watchList, term];
    await saveWatchList(next);
  }

  async function handleRemoveTerm(term: string): Promise<void> {
    await saveWatchList(watchList.filter((item) => item !== term));
  }

  return (
    <PageColumn data-slot="label-check-page" width="full" className="space-y-6 md:space-y-8">
      <PageIntro icon="label-check">
        <p>{t('labelCheck.subtitle')}</p>
      </PageIntro>

      {/* The check, and beside it what the check looks for. Below 1200 px the list stands under the check. */}
      <PageSplit
        phoneOrder="main-first"
        className="md:max-[75rem]:[&>[data-slot=page-split-aside]]:order-none"
        main={
          <Card>
            <CardContent className="space-y-4 pt-6 md:pt-4">
              <div className="space-y-1.5">
                {/* The clear control shares the label's row and only hides, so typing
                the first letter moves nothing. */}
                <div className="flex min-h-9 items-center justify-between gap-3">
                  <Label htmlFor="label-ingredients">{t('labelCheck.inputLabel')}</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={cn('-mr-3 text-muted-foreground md:-mr-2.5', !hasText && 'invisible')}
                    onClick={() => setIngredientsText('')}
                  >
                    <BrandIcon name="close" className="size-4" />
                    {t('labelCheck.clear')}
                  </Button>
                </div>
                <Textarea
                  id="label-ingredients"
                  data-slot="label-ingredients-input"
                  rows={5}
                  value={ingredientsText}
                  placeholder={t('labelCheck.inputPlaceholder')}
                  onChange={(event) => setIngredientsText(event.target.value)}
                  className="py-2.5 md:min-h-44"
                />
              </div>

              {/* Reserved min-height box prevents layout shift when switching between idle, found, and none-found states. */}
              <div
                data-slot="label-check-verdict"
                aria-live="polite"
                className={cn(
                  'flex min-h-[96px] flex-col justify-center p-4',
                  verdict?.kind === 'found' ? 'bg-destructive/10' : 'bg-muted/50',
                )}
              >
                {verdict === null && (
                  <div className="flex items-center gap-3.5">
                    <IconTile name="label-check" size="md" className="bg-background" />
                    <p className="text-sm leading-relaxed text-muted-foreground">{t('labelCheck.idleNotice')}</p>
                  </div>
                )}

                {verdict?.kind === 'found' && (
                  <div className="space-y-2">
                    <p className="flex items-center gap-2 text-sm font-semibold text-destructive-ink">
                      <BrandIcon name="alert" className="h-4 w-4 shrink-0" />
                      {t('labelCheck.foundHeading')}
                    </p>
                    <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-foreground">
                      {verdict.matches.map((match) => (
                        <li key={`${match.source}-${match.memberLabel ?? 'self'}-${match.rule}-${match.matchedTerm}`}>
                          {match.memberLabel !== null ? `${match.memberLabel}: ` : ''}
                          {t('labelCheck.matchedRule', { rule: match.rule, term: match.matchedTerm })}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {verdict?.kind === 'none_found_unchecked' && (
                  <p className="flex items-start gap-2 text-sm font-medium leading-relaxed text-foreground">
                    <BrandIcon name="info" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    {t('labelCheck.noneFoundNotice')}
                  </p>
                )}
              </div>

              <p className="text-xs leading-relaxed text-muted-foreground">{t('labelCheck.disclaimer')}</p>
            </CardContent>
          </Card>
        }
        aside={
          <Card>
            <CardHeader>
              <CardTitle>{t('labelCheck.watchListHeading')}</CardTitle>
              <CardDescription>{t('labelCheck.watchListDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="flex items-center justify-between gap-4 border-b border-border pb-4 text-sm min-[75rem]:flex-col min-[75rem]:items-start min-[75rem]:gap-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">{t('labelCheck.profileAllergensLabel')}</p>
                  <p className="text-muted-foreground">
                    {allergens.length > 0 ?
                      allergens
                        .map((allergen) => t(`allergens.name.${allergen}`, { defaultValue: allergen }))
                        .join(', ')
                    : t('labelCheck.profileAllergensNone')}
                  </p>
                </div>
                <Link
                  to="/settings/profile"
                  className="shrink-0 text-sm font-medium text-primary underline-offset-4 hover:underline"
                >
                  {t('labelCheck.editAllergensLink')}
                </Link>
              </div>

              {householdProfiles.length > 0 && (
                <div data-slot="label-check-household-box" className="flex items-center gap-3 bg-muted/50 p-3 text-sm">
                  <IconTile name="household" className="bg-background" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <Label htmlFor="label-check-include-household" className="text-sm font-medium">
                      {t('labelCheck.householdToggleLabel', { name: householdName ?? t('household.title') })}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {householdProfiles.map((profile) => profile.label).join(', ')}
                    </p>
                    <Link
                      to="/household"
                      className="inline-block text-xs font-medium text-primary underline-offset-4 hover:underline"
                    >
                      {t('labelCheck.manageHouseholdLink')}
                    </Link>
                  </div>
                  <Switch
                    id="label-check-include-household"
                    data-slot="label-check-household-switch"
                    checked={includeHousehold}
                    onCheckedChange={setIncludeHousehold}
                  />
                </div>
              )}

              <form onSubmit={(event) => void handleAddCustomTerm(event)} className="flex gap-2">
                <Input
                  // Where the hint is longer than the field it ends in an ellipsis, not in half a word.
                  className="text-ellipsis"
                  value={newTerm}
                  placeholder={t('labelCheck.watchListPlaceholder')}
                  onChange={(event) => setNewTerm(event.target.value)}
                />
                <Button type="submit" variant="outline" className="shrink-0">
                  <BrandIcon name="add" className="h-4 w-4" />
                  {t('labelCheck.addTerm')}
                </Button>
              </form>

              {watchList.length > 0 && (
                <div data-slot="active-watch-list" className="flex flex-wrap gap-2">
                  {watchList.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => void handleRemoveTerm(term)}
                      className={cn(
                        CHIP_NEUTRAL,
                        FOCUS_RING_CLASS,
                        'inline-flex min-h-10 items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium transition-colors hover:bg-accent md:min-h-8 md:py-1 md:text-sm',
                      )}
                    >
                      <span>{term}</span>
                      <BrandIcon name="close" className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">{t('labelCheck.suggestedHeading')}</p>
                <div className="flex flex-wrap gap-2">
                  {SUGGESTED_LABEL_WATCH_TERMS.map((term) => {
                    const active = watchList.includes(term);
                    return (
                      <ChoiceChip
                        key={term}
                        size="sm"
                        isPressed={active}
                        onClick={() => void handleToggleSuggested(term)}
                      >
                        {term}
                      </ChoiceChip>
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>
        }
      />
    </PageColumn>
  );
}

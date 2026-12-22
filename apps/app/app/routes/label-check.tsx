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
import { AlertTriangle, Info, Plus, X } from 'lucide-react';

import { Link } from '#app/components/link';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { Switch } from '#app/components/ui/switch';
import {
  evaluateLabelText,
  SUGGESTED_LABEL_WATCH_TERMS,
} from '#app/lib/label-check';
import { readCachedHouseholdAllergies } from '#app/lib/sync/household-vault';
import {
  getLocalAllergens,
  getLocalBodyMetrics,
  getLocalLabelWatchList,
  putLocalLabelWatchList,
} from '#app/lib/local-store';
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
    <output className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground" aria-live="polite">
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
  const verdict = hasText
    ? evaluateLabelText({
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
    <div data-slot="label-check-page" className="mx-auto max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('labelCheck.title')}</CardTitle>
          <CardDescription>{t('labelCheck.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="label-ingredients">{t('labelCheck.inputLabel')}</Label>
            <textarea
              id="label-ingredients"
              data-slot="label-ingredients-input"
              rows={5}
              value={ingredientsText}
              placeholder={t('labelCheck.inputPlaceholder')}
              onChange={(event) => setIngredientsText(event.target.value)}
              className="flex w-full border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!hasText}
              onClick={() => setIngredientsText('')}
            >
              {t('labelCheck.clear')}
            </Button>
          </div>

          {/* Reserved min-height box prevents layout shift when switching between idle, found, and none-found states. */}
          <div
            data-slot="label-check-verdict"
            aria-live="polite"
            className={cn(
              'min-h-[120px] border p-4',
              verdict === null && 'border-border bg-muted/30',
              verdict?.kind === 'found' && 'border-destructive/50 bg-destructive/5',
              verdict?.kind === 'none_found_unchecked' && 'border-border bg-muted/40',
            )}
          >
            {verdict === null && <p className="text-sm text-muted-foreground">{t('labelCheck.idleNotice')}</p>}

            {verdict?.kind === 'found' && (
              <div className="space-y-2">
                <p className="flex items-center gap-2 text-sm font-semibold text-destructive">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {t('labelCheck.foundHeading')}
                </p>
                <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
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
              <div className="space-y-1.5">
                <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Info className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {t('labelCheck.noneFoundNotice')}
                </p>
              </div>
            )}
          </div>

          <p className="text-xs text-muted-foreground">{t('labelCheck.disclaimer')}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('labelCheck.watchListHeading')}</CardTitle>
          <CardDescription>{t('labelCheck.watchListDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-sm">
            <div>
              <span className="font-medium">{t('labelCheck.profileAllergensLabel')}: </span>
              <span className="text-muted-foreground">
                {allergens.length > 0 ? allergens.join(', ') : t('labelCheck.profileAllergensNone')}
              </span>
            </div>
            <Link to="/settings/profile" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
              {t('labelCheck.editAllergensLink')}
            </Link>
          </div>

          {householdProfiles.length > 0 && (
            <div
              data-slot="label-check-household-box"
              className="flex flex-wrap items-center justify-between gap-3 border border-border bg-muted/30 px-3 py-2.5 text-sm"
            >
              <div className="space-y-0.5">
                <Label htmlFor="label-check-include-household" className="text-sm font-medium">
                  {t('labelCheck.householdToggleLabel', { name: householdName ?? t('household.title') })}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {householdProfiles.map((profile) => profile.label).join(', ')}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Link to="/household" className="text-xs font-medium text-primary underline-offset-4 hover:underline">
                  {t('labelCheck.manageHouseholdLink')}
                </Link>
                <Switch
                  id="label-check-include-household"
                  data-slot="label-check-household-switch"
                  checked={includeHousehold}
                  onCheckedChange={setIncludeHousehold}
                />
              </div>
            </div>
          )}

          <form onSubmit={(event) => void handleAddCustomTerm(event)} className="flex gap-2">
            <Input
              value={newTerm}
              placeholder={t('labelCheck.watchListPlaceholder')}
              onChange={(event) => setNewTerm(event.target.value)}
            />
            <Button type="submit" variant="outline" className="shrink-0">
              <Plus className="h-4 w-4" aria-hidden="true" />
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
                  className="inline-flex min-h-9 items-center gap-1.5 border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                >
                  <span>{term}</span>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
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
                  <button
                    key={term}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void handleToggleSuggested(term)}
                    className={cn(
                      'min-h-9 border px-2.5 py-1 text-xs font-medium transition-colors',
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-muted',
                    )}
                  >
                    {term}
                  </button>
                );
              })}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

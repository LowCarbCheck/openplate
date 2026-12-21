/**
 * Wave 1 Insights additions: "Patterns worth testing" (Spec 05) and
 * "Copy for my AI" + printable 30-day summary / self-experiment doors
 * (Specs 04 & 06).
 *
 * Pure prop-driven presentation so `trends.tsx` supplies the local store data
 * once in its `clientLoader` and no effect inside this component ever shifts
 * layout after paint.
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Copy, FileText, FlaskConical } from 'lucide-react';

import { Link } from '#app/components/link';
import { SectionEyebrow } from '#app/components/typography';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import type { LocalStoreSnapshot } from '#app/lib/local-store';
import { buildCopyForMyAiDigest } from '#app/lib/ai-digest';
import type { PatternFinderResult } from '#app/lib/pattern-finder';

export interface PatternsAndAiCardsProps {
  patternResult: PatternFinderResult;
  digestSnapshot: Pick<LocalStoreSnapshot, 'foodLogs' | 'bodyCheckins' | 'pantryItems' | 'profile' | 'selfExperiments'>;
  today: string;
}

export function PatternsAndAiCards({
  patternResult,
  digestSnapshot,
  today,
}: PatternsAndAiCardsProps): ReactElement {
  const { t } = useTranslation();
  // Opt-in privacy default: stool, urine, and symptom check-ins stay OFF until toggled.
  const [includeCheckins, setIncludeCheckins] = useState(false);
  const [includePantry, setIncludePantry] = useState(true);
  const [copyStatus, setCopyStatus] = useState('');

  async function handleCopyForAi(): Promise<void> {
    const markdown = buildCopyForMyAiDigest({
      snapshot: digestSnapshot,
      endDayKey: today,
      windowDays: 30,
      includeCheckins,
      includePantry,
    });
    await navigator.clipboard.writeText(markdown);
    setCopyStatus(t('patterns.copiedAi'));
  }

  return (
    <div className="grid gap-6 @3xl:col-span-2 @3xl:grid-cols-2">
      <Card data-slot="patterns-worth-testing-card">
        <CardHeader>
          <CardTitle>{t('patterns.heading')}</CardTitle>
          <CardDescription>{patternResult.note}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {patternResult.suggestion !== null ? (
            <div className="space-y-3 border border-border bg-muted/40 p-3">
              <SectionEyebrow>{t('patterns.worthTestingBadge')}</SectionEyebrow>
              <p className="text-sm text-foreground">{patternResult.suggestion.prompt}</p>
              {patternResult.coverage === 'partial' && (
                <p className="text-xs text-muted-foreground">{t('patterns.partialCoverage')}</p>
              )}
              <Button asChild variant="outline" className="min-h-11">
                <Link
                  to={`/experiments?subject=${encodeURIComponent(patternResult.suggestion.signal)}&signal=${encodeURIComponent(patternResult.suggestion.signal)}`}
                >
                  <FlaskConical className="h-4 w-4" aria-hidden="true" />
                  {t('patterns.startExperiment')}
                </Link>
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {patternResult.checkedDays < 14
                ? t('patterns.insufficient', { count: patternResult.checkedDays })
                : t('patterns.noneStandingOut')}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/check-in">
                {t('checkIn.title')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/experiments">
                <FlaskConical className="h-4 w-4" aria-hidden="true" />
                {t('patterns.openExperiments')}
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card data-slot="copy-for-ai-card">
        <CardHeader>
          <CardTitle>{t('patterns.copyAiHeading')}</CardTitle>
          <CardDescription>{t('patterns.copyAiDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <button
              type="button"
              role="switch"
              aria-checked={includeCheckins}
              onClick={() => setIncludeCheckins((prev) => !prev)}
              className="flex min-h-11 w-full items-center justify-between gap-3 border border-border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/50"
            >
              <span>{t('patterns.includeCheckins')}</span>
              <span
                aria-hidden="true"
                className={
                  includeCheckins
                    ? 'inline-flex h-5 w-9 shrink-0 items-center justify-end rounded-full bg-foreground p-0.5 transition-colors'
                    : 'inline-flex h-5 w-9 shrink-0 items-center justify-start rounded-full bg-input p-0.5 transition-colors'
                }
              >
                <span className="h-4 w-4 rounded-full bg-background" />
              </span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={includePantry}
              onClick={() => setIncludePantry((prev) => !prev)}
              className="flex min-h-11 w-full items-center justify-between gap-3 border border-border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/50"
            >
              <span>{t('patterns.includePantry')}</span>
              <span
                aria-hidden="true"
                className={
                  includePantry
                    ? 'inline-flex h-5 w-9 shrink-0 items-center justify-end rounded-full bg-foreground p-0.5 transition-colors'
                    : 'inline-flex h-5 w-9 shrink-0 items-center justify-start rounded-full bg-input p-0.5 transition-colors'
                }
              >
                <span className="h-4 w-4 rounded-full bg-background" />
              </span>
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => void handleCopyForAi()}>
              <Copy className="h-4 w-4" aria-hidden="true" />
              {t('patterns.copyAiButton')}
            </Button>
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/summary">
                <FileText className="h-4 w-4" aria-hidden="true" />
                {t('patterns.openSummary')}
              </Link>
            </Button>
          </div>

          <output aria-live="polite" className="block min-h-5 text-xs text-muted-foreground">
            {copyStatus}
          </output>
        </CardContent>
      </Card>
    </div>
  );
}

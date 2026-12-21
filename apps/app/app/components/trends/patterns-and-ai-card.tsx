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
import { Switch } from '#app/components/ui/switch';
import { Label } from '#app/components/ui/label';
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
              <Button asChild size="sm" variant="outline">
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
            <Button asChild variant="outline" size="sm">
              <Link to="/check-in">
                {t('checkIn.title')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/experiments">
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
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
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="ai-digest-checkins" className="text-sm">
                {t('patterns.includeCheckins')}
              </Label>
              <Switch
                id="ai-digest-checkins"
                checked={includeCheckins}
                onCheckedChange={setIncludeCheckins}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="ai-digest-pantry" className="text-sm">
                {t('patterns.includePantry')}
              </Label>
              <Switch
                id="ai-digest-pantry"
                checked={includePantry}
                onCheckedChange={setIncludePantry}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void handleCopyForAi()}>
              <Copy className="h-4 w-4" aria-hidden="true" />
              {t('patterns.copyAiButton')}
            </Button>
            <Button asChild variant="outline">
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

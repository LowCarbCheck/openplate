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
import { BrandIcon } from '#app/components/brand-icons';
import { Figures } from '#app/components/figures';

import { Link } from '#app/components/link';
import { PageSplit } from '#app/components/page-frame';
import { SIDE_CARD_HEADER_CLASS, WIDE_CLASS } from '#app/components/trends/insights-grid';
import { SectionEyebrow } from '#app/components/typography';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { Switch } from '#app/components/ui/switch';
import type { LocalStoreSnapshot } from '#app/lib/local-store';
import { buildCopyForMyAiDigest } from '#app/lib/ai-digest';
import type { LagBucket, PatternFinderResult, PatternSuggestion } from '#app/lib/pattern-finder';

/** Days with a check-in the finder needs before its "nothing stood out" means something. */
const DAYS_TO_COMPARE = 14;

/** What each signal is called on the card. The finder's own sentence is English, for the digest and the agents. */
const SIGNAL_LABEL_KEYS = {
  polyols_sugar_alcohols: 'patterns.signals.polyols',
  dairy: 'patterns.signals.dairy',
  wheat_gluten: 'patterns.signals.wheat',
  alcohol: 'patterns.signals.alcohol',
  late_caffeine: 'patterns.signals.caffeine',
  low_fiber_or_hydration_day: 'patterns.signals.fiber',
} as const satisfies Record<PatternSuggestion['signal'], string>;

const WINDOW_LABEL_KEYS = {
  '0_12h': 'patterns.windows.short',
  '12_48h': 'patterns.windows.long',
} as const satisfies Record<LagBucket, string>;

/** One switch and its words. On a phone a box of its own, from `md` a line between hairlines, for a card holds no second box. */
const INCLUDE_ROW_CLASS =
  'flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 border border-border px-3 py-2 text-sm transition-colors hover:bg-muted/50 md:border-0 md:px-0 md:[&:not(:first-child)]:border-t';

/** "Druckbare 30-Tage-Zusammenfassung" is wider than a card on a 360 px phone, so these buttons are as tall as their words. */
const WRAP_BUTTON_CLASS = 'h-auto min-h-11 max-w-full whitespace-normal py-2.5 md:h-auto md:min-h-9 md:py-1.5';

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

  const patternsCard = (
    <Card data-slot="patterns-worth-testing-card" className="min-[75rem]:flex-1">
      <CardHeader className={SIDE_CARD_HEADER_CLASS}>
        <CardTitle>{t('patterns.heading')}</CardTitle>
        <CardDescription>{t('patterns.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {patternResult.suggestion !== null ? (
          <div className="space-y-3 bg-muted/50 p-3 md:p-4">
            <SectionEyebrow>{t('patterns.worthTestingBadge')}</SectionEyebrow>
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">{t(SIGNAL_LABEL_KEYS[patternResult.suggestion.signal])}</p>
              <p className="text-sm text-muted-foreground">
                <Figures text={t(WINDOW_LABEL_KEYS[patternResult.suggestion.bucket])} />
              </p>
            </div>
            <p className="text-sm text-foreground">
              <Figures
                text={t('patterns.counts', {
                  badExposed: patternResult.suggestion.badDaysExposed,
                  badTotal: patternResult.suggestion.badDaysTotal,
                  normalExposed: patternResult.suggestion.normalDaysExposed,
                  normalTotal: patternResult.suggestion.normalDaysTotal,
                })}
              />
            </p>
            <p className="text-xs text-muted-foreground">{t('patterns.notCause')}</p>
            {patternResult.coverage === 'partial' && (
              <p className="text-xs text-muted-foreground">{t('patterns.partialCoverage')}</p>
            )}
            <Button asChild variant="outline" className={WRAP_BUTTON_CLASS}>
              <Link
                to={`/experiments?subject=${encodeURIComponent(patternResult.suggestion.signal)}&signal=${encodeURIComponent(patternResult.suggestion.signal)}`}
              >
                <BrandIcon name="experiments" />
                {t('patterns.startExperiment')}
              </Link>
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {patternResult.checkedDays < DAYS_TO_COMPARE
              ? <Figures text={t('patterns.insufficient', { count: patternResult.checkedDays })} />
              : t('patterns.noneStandingOut')}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" className={WRAP_BUTTON_CLASS}>
            <Link to="/check-in">
              {t('checkIn.title')}
              <BrandIcon name="arrow-right" />
            </Link>
          </Button>
          <Button asChild variant="outline" className={WRAP_BUTTON_CLASS}>
            <Link to="/experiments">
              <BrandIcon name="experiments" />
              {t('patterns.openExperiments')}
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );

  const copyCard = (
    <Card data-slot="copy-for-ai-card" className="min-[75rem]:flex-1">
      <CardHeader>
        <CardTitle>{t('patterns.copyAiHeading')}</CardTitle>
        <CardDescription><Figures text={t('patterns.copyAiDescription')} /></CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2 md:space-y-0 md:border-y">
          <label className={INCLUDE_ROW_CLASS}>
            {t('patterns.includeCheckins')}
            <Switch checked={includeCheckins} onCheckedChange={setIncludeCheckins} />
          </label>
          <label className={INCLUDE_ROW_CLASS}>
            {t('patterns.includePantry')}
            <Switch checked={includePantry} onCheckedChange={setIncludePantry} />
          </label>
        </div>

        {/* The message has its box from the first paint: under the buttons on a phone, beside them from `md`. */}
        <div className="space-y-4 md:flex md:flex-wrap md:items-center md:gap-x-4 md:gap-y-2 md:space-y-0">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className={WRAP_BUTTON_CLASS} onClick={() => void handleCopyForAi()}>
              <BrandIcon name="copy" />
              <Figures text={t('patterns.copyAiButton')} />
            </Button>
            <Button asChild variant="outline" className={WRAP_BUTTON_CLASS}>
              <Link to="/summary">
                <BrandIcon name="clinician-brief" />
                <Figures text={t('patterns.openSummary')} />
              </Link>
            </Button>
          </div>
          <output
            aria-live="polite"
            className="block min-h-5 text-xs text-muted-foreground md:min-w-0 md:flex-1 md:basis-44"
          >
            {copyStatus}
          </output>
        </div>
      </CardContent>
    </Card>
  );

  // The digest stands in the main column and the pattern beside it. A phone reads the pattern first.
  return (
    <div className={WIDE_CLASS}>
      <PageSplit className="min-[75rem]:items-stretch" aside={patternsCard} main={copyCard} />
    </div>
  );
}

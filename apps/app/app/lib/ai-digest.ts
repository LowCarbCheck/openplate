/**
 * "Copy for my AI" 30-day markdown digest (M7 Spec 04, Wave 1).
 *
 * Pure builder turning the device's local diary into a compact, structured
 * markdown summary the person can paste into Claude, ChatGPT, Gemini, or a
 * local LLM on day 1 with zero server trust.
 */
import type { LocalStoreSnapshot } from '#app/lib/local-store/schema';
import { buildPrintableThirtyDaySummary, summarizeSelfExperiment } from './self-experiments';
import { findPatternWorthTesting } from './pattern-finder';

export interface AiDigestOptions {
  snapshot: Pick<
    LocalStoreSnapshot,
    'foodLogs' | 'bodyCheckins' | 'pantryItems' | 'profile' | 'selfExperiments'
  >;
  endDayKey: string;
  windowDays?: number;
  includeCheckins?: boolean;
  includePantry?: boolean;
}

/**
 * Renders a concise, privacy-controlled markdown digest of recent meals,
 * pantry items, allergies/watch-list, optional check-ins, and active
 * self-experiments ready to copy into any AI chat client.
 */
export function buildCopyForMyAiDigest({
  snapshot,
  endDayKey,
  windowDays = 30,
  includeCheckins = true,
  includePantry = true,
}: AiDigestOptions): string {
  const checkins = includeCheckins ? (snapshot.bodyCheckins ?? []) : [];
  const summary = buildPrintableThirtyDaySummary({
    foodLogs: snapshot.foodLogs,
    bodyCheckins: checkins,
    endDayKey,
    windowDays,
  });

  const lines: string[] = [
    `# openplate Personal Digest (${summary.fromDayKey} to ${summary.toDayKey})`,
    '',
    'This is my personal record exported from openplate. Treat all notes as descriptive wellness tracking, not medical diagnosis.',
    '',
    '## Profile and constraints',
  ];

  const profile = snapshot.profile;
  lines.push(
    `- Daily targets: ${profile?.goalKcalTarget ?? 'unset'} kcal, ${profile?.goalNetCarbsCeilingG ?? 'unset'} g net carbs, ${profile?.goalProteinFloorG ?? 'unset'} g protein`,
  );
  lines.push(`- Allergens: ${profile?.allergens && profile.allergens.length > 0 ? profile.allergens.join(', ') : 'none listed'}`);
  lines.push(`- Ingredient watch-list: ${profile?.labelWatchList && profile.labelWatchList.length > 0 ? profile.labelWatchList.join(', ') : 'none listed'}`);
  if (profile?.reproductiveStatus && profile.reproductiveStatus !== 'none') {
    lines.push(`- Life phase: ${profile.reproductiveStatus}`);
  }

  lines.push('', '## Averages across logged days');
  lines.push(`- Logged meal days: ${summary.daysWithMeals} of ${windowDays}`);
  lines.push(`- Avg per logged day: ${summary.avgKcalPerLoggedDay} kcal, ${summary.avgNetCarbsGPerLoggedDay} g net carbs, ${summary.avgProteinGPerLoggedDay} g protein, ${summary.avgFiberGPerLoggedDay} g fiber`);

  if (includeCheckins) {
    lines.push('', '## Digestion, urine, and symptom check-in summary');
    lines.push(`- Days with check-ins: ${summary.daysWithCheckins}`);
    lines.push(
      `- Stool ease counts: effortless ${summary.stoolEaseCounts.effortless}, normal ${summary.stoolEaseCounts.normal}, straining ${summary.stoolEaseCounts.straining}, painful ${summary.stoolEaseCounts.painful}, none ${summary.stoolEaseCounts.none}`,
    );
    lines.push(
      `- Urine color counts: clear ${summary.urineColorCounts.clear}, pale ${summary.urineColorCounts.pale}, yellow ${summary.urineColorCounts.yellow}, amber ${summary.urineColorCounts.amber}, dark ${summary.urineColorCounts.dark}`,
    );
    lines.push(
      `- Urine smell counts: normal ${summary.urineSmellCounts.normal}, strong ${summary.urineSmellCounts.strong}, unusual ${summary.urineSmellCounts.unusual}`,
    );
    const pattern = findPatternWorthTesting({ foodLogs: snapshot.foodLogs, bodyCheckins: checkins });
    if (pattern.suggestion !== null) {
      lines.push(`- Pattern worth testing: ${pattern.suggestion.prompt}`);
    }
  }

  const activeExperiments = (snapshot.selfExperiments ?? []).filter((entry) => entry.status === 'active');
  if (activeExperiments.length > 0) {
    lines.push('', '## Active self-experiments');
    for (const experiment of activeExperiments) {
      const tally = summarizeSelfExperiment({ experiment, bodyCheckins: checkins });
      lines.push(`- ${tally.shareCardLine}`);
    }
  }

  if (includePantry && snapshot.pantryItems.length > 0) {
    lines.push('', '## Current pantry');
    for (const item of snapshot.pantryItems.slice(0, 60)) {
      const qty = item.amount !== null && item.unit !== null ? ` (${item.amount} ${item.unit})` : '';
      lines.push(`- ${item.name}${qty}`);
    }
  }

  lines.push('', '## Daily log (most recent 14 days with activity)');
  const recentDays = summary.days.slice(-14);
  const logsByDay = new Map<string, string[]>();
  for (const log of snapshot.foodLogs) {
    if (log.dayKey < summary.fromDayKey || log.dayKey > summary.toDayKey) continue;
    const list = logsByDay.get(log.dayKey) ?? [];
    list.push(`${log.name} (${Math.round(log.quantityGrams)}g)`);
    logsByDay.set(log.dayKey, list);
  }
  for (const row of recentDays) {
    const foods = (logsByDay.get(row.dayKey) ?? []).join(', ');
    const checkPart =
      includeCheckins && row.checkinCount > 0
        ? ` | Check-in: Bristol [${row.bristolValues.join(',') || '-'}], ease [${row.stoolEases.join(',') || '-'}], urine [${row.urineColors.join(',') || '-'}/${row.urineSmells.join(',') || '-'}], tags [${row.tags.join(',') || 'none'}]`
        : '';
    lines.push(
      `- ${row.dayKey}: ${row.kcal} kcal, ${row.netCarbsG}g net carbs, ${row.proteinG}g protein, ${row.fiberG}g fiber. Foods: ${foods || 'none'}${checkPart}`,
    );
  }

  return lines.join('\n');
}

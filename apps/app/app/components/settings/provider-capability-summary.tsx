/**
 * ONE SHORT LINE under a connected provider that says what its server does not
 * do, in a box that is there before the line is.
 *
 * ── THE BOX IS RESERVED, THE LINE IS NOT ────────────────────────────────
 *
 * The line arrives when the endpoint's `/models` answers, a moment after the
 * page has drawn, and the form under it must not move for it (DESIGN.md
 * section 7). So the slot has a fixed height from the first paint, five lines
 * of the 12 px text (`min-h-20`), and three from `lg`, where the longest answer
 * of the six languages needs no more. The sentence fills it.
 *
 * An endpoint with nothing missing leaves the same box, so two providers' pages
 * are the same height. On a phone it stays empty. From `md` it was a hole of
 * 110 px in the middle of a card, so there one quiet line says that the server
 * answered and named nothing.
 *
 * ── THE WORDS ARE THE TRANSLATORS' ──────────────────────────────────────
 *
 * The line opens with ONE sentence: the one listing the tasks the server does
 * not run (a `{{tasks, list}}` placeholder, formatted by i18next in the
 * reader's language), or, for a server that runs every task and falls short
 * only elsewhere, the lead sentence. One whole sentence follows for each other
 * shortfall. They are joined with a space, never built from English
 * fragments. Which keys apply is `summarizeCapabilities`' answer.
 */
import { useTranslation } from 'react-i18next';

import {
  capabilityTaskKey,
  summarizeCapabilities,
  CAPABILITY_LEAD_KEY,
  CAPABILITY_TASKS_KEY,
} from '#app/lib/ai/capability-summary';
import type { ProviderCapabilitiesState } from '#app/components/add/use-provider-capabilities';

/**
 * @param capabilities - what the endpoint said, or the full default.
 * @param settled - `false` while the endpoint has not answered, and then the box says nothing.
 */
export function ProviderCapabilitySummary({ capabilities, settled }: ProviderCapabilitiesState) {
  const { t } = useTranslation();
  const summary = summarizeCapabilities(capabilities);
  const sentences: string[] = [];
  if (summary !== null) {
    // THE TASKS SENTENCE OPENS THE LINE when there is one: it names the
    // server itself, so a lead in front of it would only spend a line. The
    // lead stands in for it when every task runs.
    sentences.push(
      summary.tasks.length > 0 ?
        t(CAPABILITY_TASKS_KEY, { tasks: summary.tasks.map((task) => t(capabilityTaskKey(task))) })
      : t(CAPABILITY_LEAD_KEY),
    );
    for (const key of summary.sentenceKeys) sentences.push(t(key));
  }
  return (
    <div data-slot="provider-capability-summary" className="min-h-20 text-xs text-muted-foreground lg:min-h-12">
      {sentences.length > 0 && <p>{sentences.join(' ')}</p>}
      {settled && summary === null && <p className="max-md:hidden">{t('settingsAi.capabilities.nothingNamed')}</p>}
    </div>
  );
}

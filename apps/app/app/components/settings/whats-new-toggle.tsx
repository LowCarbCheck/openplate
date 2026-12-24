/**
 * The switch that shows or hides the "What's new" card and its row in About.
 *
 * ── WHAT IT SHOWS ────────────────────────────────────────────────────────
 *
 * The EFFECTIVE state, not the stored one. An administrator who never touched
 * it sees the switch on, because that is what their screens do; a member sees it
 * off. Flipping it stores an explicit choice, which then wins over the role in
 * both directions (`#app/lib/whats-new-visibility`).
 *
 * ── WHY IT MOVES NOTHING ─────────────────────────────────────────────────
 *
 * The row is the same box in every state: the label, the switch and one
 * description line are always drawn. Only the switch's `checked` changes, so an
 * administrator's role arriving a moment after the page flips a thumb and
 * shifts no layout.
 *
 * Preferences is the home for it because that page is reachable signed out, and
 * the card has to be switchable by the people it is hidden from.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { SwitchCard } from '#app/components/settings/switch-card';
import { Switch } from '#app/components/ui/switch';
import { useWhatsNewVisible } from '#app/hooks/use-whats-new-visible';
import { setWhatsNewVisible } from '#app/lib/whats-new-visibility';

/**
 * The switch, with its label and one line of explanation.
 *
 * @returns the settings row.
 */
export function WhatsNewToggle(): ReactElement {
  const { t } = useTranslation();
  const isVisible = useWhatsNewVisible();

  return (
    <SwitchCard
      htmlFor="whats-new-visible"
      icon="star"
      label={t('preferences.whatsNew.label')}
      control={<Switch id="whats-new-visible" checked={isVisible} onCheckedChange={setWhatsNewVisible} />}
    >
      <p>{t('preferences.whatsNew.description')}</p>
    </SwitchCard>
  );
}

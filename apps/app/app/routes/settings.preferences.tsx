/**
 * settings.preferences.tsx — how the app looks and what language it speaks.
 *
 * Both settings on this page are DEVICE preferences, not account data: they
 * are written to localStorage (plus a cookie for the language, so the server
 * can render the first paint in the right language). Nothing here submits to
 * a server, which is why the route has no action and no loader — it is the
 * local-first invariant applied to preferences (see
 * `app/i18n/language-prefs.ts`).
 */
import type { MetaFunction } from 'react-router';
import { BrandIcon } from '#app/components/brand-icons';
import { useTranslation } from 'react-i18next';

import { AwardsVisibilityToggle } from '#app/components/gamification/awards-visibility-toggle';
import { AnalyticsOptOutToggle } from '#app/components/settings/analytics-opt-out-toggle';
import { WhatsNewToggle } from '#app/components/settings/whats-new-toggle';
import { ThemeSelector } from '#app/components/theme-selector';
import { PageColumn } from '#app/components/page-frame';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { SETTINGS_INSET_CLASS, SETTINGS_STACK_CLASS, SettingsSection } from '#app/components/settings/settings-section';
import { SwitchCardList } from '#app/components/settings/switch-card';
import { SectionEyebrow } from '#app/components/typography';
import { FOCUS_RING_INSET_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_LABELS,
  SUPPORTED_LANGUAGES,
  isLanguageCode,
  selectLanguage,
  type LanguageCode,
} from '#app/i18n/language-prefs';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { trackPreferenceChanged } from '#app/lib/matomo-events';

export { RouteErrorBoundary as ErrorBoundary };

// Title via the pure `meta-title` seam, with the language read off the ROOT
// loader through `matches` — never the i18next singleton (see `meta-title.ts`
// for why that would leak one visitor's language into another's <title>).
export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.preferences') }];

export const handle = {
  titleKey: 'preferences.title',
  title: 'Preferences',
  backTo: '/settings',
};

/**
 * One language: a row in the inset list on a phone, a cell in a grid of three
 * from `md`, where six rows of one word each were 288px of empty line. The
 * hairlines come from the container (M225).
 */
function LanguageRow({ code, isActive }: { code: LanguageCode; isActive: boolean }) {
  return (
    <button
      type="button"
      onClick={() => {
        // Before the call, not after: `selectLanguage` reloads the document,
        // and a push queued behind that reload may never be sent. Its two
        // writes cannot fail, so this is still only counted on a real change.
        if (!isActive) trackPreferenceChanged('language');
        selectLanguage(code);
      }}
      aria-current={isActive ? 'true' : undefined}
      className={cn(
        'flex min-h-12 w-full items-center justify-between gap-3 bg-card px-4 py-3 text-left text-sm transition-colors md:min-h-11 md:px-(--card-pad) md:py-2 md:hover:bg-muted',
        FOCUS_RING_INSET_CLASS,
        isActive ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {/* The language is named in its own language, never translated. */}
      <span lang={code}>{LANGUAGE_LABELS[code]}</span>
      {isActive && <BrandIcon name="check" className="h-4 w-4 shrink-0" />}
    </button>
  );
}

export default function SettingsPreferences() {
  const { t, i18n } = useTranslation();
  const raw = i18n.resolvedLanguage ?? i18n.language;
  const active: LanguageCode = isLanguageCode(raw) ? raw : DEFAULT_LANGUAGE;

  return (
    <PageColumn width="reading" className="space-y-5 md:space-y-8">
      <SettingsSection label={t('preferences.theme.title')} description={t('preferences.theme.description')}>
        <ThemeSelector />
      </SettingsSection>

      {/* Choices in a list, so no padding of their own. From `md` the hairlines
          are the container's own ground in a 1px gap: a grid of three has lines
          in two directions, and `divide-y` draws only one. */}
      <section className={SETTINGS_STACK_CLASS}>
        {/* "Display language", not "Language": naming the setting precisely
            draws the line against the food-data language, which this does not
            change. */}
        <SectionEyebrow as="h2">{t('preferences.language.title')}</SectionEyebrow>
        <div
          data-slot="settings-inset"
          className={cn(
            SETTINGS_INSET_CLASS,
            'divide-y divide-border overflow-hidden md:grid md:grid-cols-3 md:gap-px md:divide-y-0 md:bg-border',
          )}
        >
          {SUPPORTED_LANGUAGES.map((code) => (
            <LanguageRow key={code} code={code} isActive={code === active} />
          ))}
        </div>
        <p className="px-4 text-xs text-muted-foreground md:px-0">{t('preferences.language.reloadNote')}</p>
      </section>

      <SwitchCardList>
        {/*
        The streak and the awards switch (M235/06). The odd one out on this
        page: the theme and the language are DEVICE preferences, and this one
        rides the synced profile row, because "I do not want a streak" is a
        thing a person means about the app rather than about the phone in their
        hand. It lives here and not on `/awards` because the switch hides the
        only door to that screen.
      */}
        <AwardsVisibilityToggle />

        {/* The release note card and its row in About: off for a member, on for an
          administrator, and this switch writes an explicit answer either way. */}
        <WhatsNewToggle />

        {/* Visit counting (2026-09-28): the way to object to it, reachable signed out. */}
        <AnalyticsOptOutToggle />
      </SwitchCardList>
    </PageColumn>
  );
}

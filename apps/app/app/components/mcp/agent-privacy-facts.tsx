/**
 * What an agent can and cannot do, in plain facts, for the way in that is
 * picked in the guide above. Each one is enforced in code
 * (`hosted-mcp-client.ts`, the core server's scope check and Write Inbox, the
 * local bridge, which asks only the food database), so none of them is a promise
 * about somebody's good intentions.
 *
 * THE KEY: an agent never gets it, and that is all the page says for it. A core
 * server holds the sealed recovery code (`apps/core/PROTOCOL.md` section 9.2),
 * so "no server can open your diary" would be false.
 *
 * BY WAY IN, because a person who runs the offline program has no Agent View
 * and no token, and four sentences about both only raised the question.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { BrandIcon, type BrandIconName } from '#app/components/brand-icons';
import { SettingsSection } from '#app/components/settings/settings-section';
import type { AgentSource } from '#app/lib/mcp/agent-setup';

interface Fact {
  icon: BrandIconName;
  text: string;
}

const KEY_FACT: Fact = { icon: 'key', text: 'mcpSettings.facts.key' };
const PROVIDER_FACT: Fact = { icon: 'globe', text: 'mcpSettings.facts.provider' };

const FACTS_BY_SOURCE = {
  public: [KEY_FACT, { icon: 'search', text: 'mcpSettings.facts.lookup' }],
  vault: [
    KEY_FACT,
    { icon: 'lock', text: 'mcpSettings.facts.recovery' },
    { icon: 'eye', text: 'mcpSettings.facts.agentView' },
    PROVIDER_FACT,
    { icon: 'shield', text: 'mcpSettings.facts.checkins' },
    { icon: 'household', text: 'mcpSettings.facts.tokens' },
    { icon: 'undo', text: 'mcpSettings.facts.writes' },
  ],
  local: [
    KEY_FACT,
    { icon: 'terminal', text: 'mcpSettings.facts.bridge' },
    { icon: 'search', text: 'mcpSettings.facts.bridgeLookup' },
    { icon: 'shield', text: 'mcpSettings.facts.bridgeCheckins' },
    PROVIDER_FACT,
  ],
} as const satisfies Record<AgentSource, readonly Fact[]>;

/** The words in these sentences that a person types or ticks, the same in every language: set as code, never broken. */
const CODE_WORDS = /(--include-checkins|checkins:read)/u;

/** @param source - the way in that is picked in the guide. */
export function AgentPrivacyFacts({ source }: { source: AgentSource }): ReactElement {
  const { t } = useTranslation();
  return (
    <SettingsSection label={t('mcpSettings.facts.title')}>
      <ul data-slot="agent-privacy-facts" data-source={source} className="space-y-3">
        {FACTS_BY_SOURCE[source].map((fact) => (
          <li key={fact.icon} className="flex items-start gap-3 text-sm leading-relaxed text-foreground/90">
            <BrandIcon name={fact.icon} className="mt-px size-5 text-primary" />
            <span className="min-w-0">
              {t(fact.text)
                .split(CODE_WORDS)
                .map((part) =>
                  CODE_WORDS.test(part) ?
                    <code key={part} className="whitespace-nowrap font-mono text-[13px] text-foreground">
                      {part}
                    </code>
                  : part,
                )}
            </span>
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

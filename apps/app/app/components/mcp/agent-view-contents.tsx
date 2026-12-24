/**
 * What the agent view always holds, one line for each kind of data (`/settings/mcp`).
 *
 * The server can read this copy, so the page names every field that leaves the
 * device. The list follows `buildPublishedPayload` in
 * `#app/lib/mcp/agent-view-choice`: a new field there is a new word here. The
 * parts a person has to turn on are not in it. Each has a switch below the list
 * that names its own fields (`agent-view-options.tsx`).
 */
import { useId, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandIcon, type BrandIconName } from '#app/components/brand-icons';
import { Figures } from '#app/components/figures';

interface AgentViewContentsProps {
  /** Whether the shared pantry stands in the copy in place of the person's own. */
  isPantryShared: boolean;
}

/** The list, under its own small heading. */
export function AgentViewContents({ isPantryShared }: AgentViewContentsProps): ReactElement {
  const { t } = useTranslation();
  const titleId = useId();
  /** The parts of the copy, in the order the page lists them. The pantry line keeps its place, whoever's it is. */
  const parts = [
    { icon: 'diary', text: t('mcpSettings.agentView.contents.meals') },
    {
      icon: 'pantry',
      text: isPantryShared
        ? t('mcpSettings.agentView.contents.sharedPantry')
        : t('mcpSettings.agentView.contents.pantry'),
    },
    { icon: 'experiments', text: t('mcpSettings.agentView.contents.experiments') },
  ] as const satisfies ReadonlyArray<{ icon: BrandIconName; text: string }>;
  return (
    <div data-slot="mcp-agent-view-contents" className="space-y-2">
      <p id={titleId} className="text-sm font-medium text-foreground">
        {t('mcpSettings.agentView.contents.title')}
      </p>
      <ul aria-labelledby={titleId} className="space-y-1.5">
        {parts.map(({ icon, text }) => (
          <li key={icon} className="flex items-start gap-2.5 text-sm leading-relaxed text-muted-foreground">
            <BrandIcon name={icon} className="mt-[3px] size-4 shrink-0" />
            <span className="min-w-0">
              <Figures text={text} />
            </span>
          </li>
        ))}
      </ul>
      {/* Two kinds of token, and neither reads the whole list above. */}
      <p data-slot="mcp-agent-view-readers" className="text-xs leading-relaxed text-muted-foreground">
        {t('mcpSettings.agentView.contents.readers', {
          diary: t('mcpSettings.tokens.familyPersonal'),
          family: t('mcpSettings.tokens.familyHousehold'),
        })}
      </p>
    </div>
  );
}

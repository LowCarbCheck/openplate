/**
 * The parts of the agent view a person has to turn on (`/settings/mcp`).
 *
 * The server can read the copy, so check-ins, family profiles and what other
 * adults share are each a switch, off by default, with the fields it adds
 * written under it. A switch changes nothing by itself: the copy changes when
 * the person publishes, and the last line says so while the two differ.
 */
import { useId, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { Figures } from '#app/components/figures';
import { Label } from '#app/components/ui/label';
import { NativeSelect } from '#app/components/ui/native-select';
import { Switch } from '#app/components/ui/switch';
import { takesFromHousehold, type AgentViewChoice } from '#app/lib/mcp/agent-view-choice';
import type { HouseholdSummary } from '#app/lib/sync/engine/client/http-client';
import { cn } from '#app/lib/utils';

interface AgentViewOptionsProps {
  choice: AgentViewChoice;
  /** The family vaults this account is in. With none, only the check-ins are offered. */
  households: readonly Pick<HouseholdSummary, 'id' | 'name'>[];
  /** Whether a published copy holds something else than the switches say. */
  isCopyDifferent: boolean;
  onChange: (choice: AgentViewChoice) => void;
}

export function AgentViewOptions({
  choice,
  households,
  isCopyDifferent,
  onChange,
}: AgentViewOptionsProps): ReactElement {
  const { t } = useTranslation();
  const titleId = useId();
  return (
    <fieldset aria-labelledby={titleId} data-slot="mcp-agent-view-options" className="min-w-0 space-y-2 md:space-y-0">
      <p id={titleId} className="text-sm font-medium text-foreground md:pb-2">
        {t('mcpSettings.agentView.optionsTitle')}
      </p>
      <OptionRow
        id="mcp-include-checkins"
        label={t('mcpSettings.agentView.includeCheckinsLabel')}
        hint={t('mcpSettings.agentView.includeCheckinsHint')}
        isOn={choice.includesCheckins}
        onToggle={(includesCheckins) => onChange({ ...choice, includesCheckins })}
      />
      {households.length > 0 && (
        <>
          <OptionRow
            id="mcp-include-family-profiles"
            label={t('mcpSettings.agentView.includeProfilesLabel')}
            hint={t('mcpSettings.agentView.includeProfilesHint')}
            isOn={choice.includesFamilyProfiles}
            onToggle={(includesFamilyProfiles) => onChange({ ...choice, includesFamilyProfiles })}
          />
          <OptionRow
            id="mcp-include-shared-pantry"
            label={t('mcpSettings.agentView.includeSharedLabel')}
            hint={t('mcpSettings.agentView.includeSharedHint')}
            isOn={choice.includesSharedPantry}
            onToggle={(includesSharedPantry) => onChange({ ...choice, includesSharedPantry })}
          />
        </>
      )}
      {households.length > 1 && (
        <div className="space-y-1.5 pt-1 md:border-t md:py-4">
          <Label htmlFor="mcp-agent-view-household">{t('mcpSettings.agentView.householdField')}</Label>
          <NativeSelect
            id="mcp-agent-view-household"
            className="md:max-w-80"
            aria-describedby="mcp-agent-view-household-hint"
            value={String(choice.householdId ?? '')}
            disabled={!takesFromHousehold(choice)}
            onChange={(event) => onChange({ ...choice, householdId: Number(event.target.value) })}
          >
            {households.map((household) => (
              <option key={household.id} value={String(household.id)}>
                {household.name}
              </option>
            ))}
          </NativeSelect>
          <p id="mcp-agent-view-household-hint" className="text-xs leading-relaxed text-muted-foreground">
            {t('mcpSettings.agentView.householdHint')}
          </p>
        </div>
      )}
      {/* Always in the layout, so a switch moves nothing below it. */}
      <p
        data-slot="mcp-agent-view-differs"
        className={cn('pt-1 text-sm leading-relaxed text-accent-amber', !isCopyDifferent && 'invisible')}
      >
        {t('mcpSettings.agentView.copyDiffers')}
      </p>
    </fieldset>
  );
}

function OptionRow({
  id,
  label,
  hint,
  isOn,
  onToggle,
}: {
  id: string;
  label: string;
  hint: string;
  isOn: boolean;
  onToggle: (isOn: boolean) => void;
}): ReactElement {
  return (
    <div className="flex items-center justify-between gap-4 border border-border bg-background px-3.5 py-3 md:border-x-0 md:border-b-0 md:bg-transparent md:px-0">
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">
          <Figures text={hint} />
        </p>
      </div>
      <Switch
        id={id}
        data-slot={`${id}-switch`}
        aria-describedby={`${id}-hint`}
        checked={isOn}
        onCheckedChange={onToggle}
      />
    </div>
  );
}

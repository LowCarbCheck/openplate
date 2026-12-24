/** The last calls an agent made on the hosted endpoint: which tool, on what, how it ended and when. */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { Badge } from '#app/components/ui/badge';
import { browserTimezone, formatInstant } from '#app/lib/format-instant';
import type { HostedMcpAuditWireEntry } from '#app/lib/sync/engine/client/http-client';

const OUTCOME_LABEL_KEYS = {
  ok: 'mcpSettings.audit.outcomes.ok',
  denied: 'mcpSettings.audit.outcomes.denied',
  error: 'mcpSettings.audit.outcomes.error',
} as const satisfies Record<HostedMcpAuditWireEntry['outcome'], string>;

/** @param entries - the calls to show, newest first as the server answers them. */
export function ActivityLogList({ entries }: { entries: readonly HostedMcpAuditWireEntry[] }): ReactElement {
  const { t, i18n } = useTranslation();
  const timezone = browserTimezone();
  return (
    <ul className="divide-y divide-border border border-border md:-mx-(--card-pad) md:border-x-0 md:-my-(--card-pad) md:border-y-0">
      {entries.map((entry) => (
        <li key={entry.id} className="flex items-center gap-3 px-3.5 py-3 text-sm md:px-(--card-pad)">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="break-all font-mono text-[13px] font-medium text-foreground">{entry.toolName}</p>
            <p className="text-xs text-muted-foreground">
              {entry.scopeFamily === 'household'
                ? t('mcpSettings.tokens.familyHousehold')
                : t('mcpSettings.tokens.familyPersonal')}
              {' · '}
              <span className="tabular-nums">
                {formatInstant(entry.createdAt, { timezone, language: i18n.language })}
              </span>
            </p>
          </div>
          <Badge variant={entry.outcome === 'ok' ? 'secondary' : 'destructive'}>
            {t(OUTCOME_LABEL_KEYS[entry.outcome])}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

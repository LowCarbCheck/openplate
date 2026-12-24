/**
 * The Write Inbox: what an agent wants to add, as a person reads it. The
 * payload is never printed raw; an entry the app cannot read says so.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import type { BrandIconName } from '#app/components/brand-icons';
import { IconTile } from '#app/components/icon-tile';
import { Button } from '#app/components/ui/button';
import { formatDayLabel } from '#app/lib/format-day-label';
import { browserTimezone, formatInstant } from '#app/lib/format-instant';
import { formatMeasureIn } from '#app/lib/format-macro-number';
import type { HostedMcpInboxWireItem } from '#app/lib/sync/engine/client/http-client';
import { readInboxItem } from '#app/lib/sync/hosted-mcp-client';

const KIND_ICONS = {
  meal: 'meal',
  pantry: 'pantry',
  body_checkin: 'check-in',
  experiment_day: 'experiments',
} as const satisfies Record<HostedMcpInboxWireItem['kind'], BrandIconName>;

const KIND_LABEL_KEYS = {
  meal: 'mcpSettings.inbox.kinds.meal',
  pantry: 'mcpSettings.inbox.kinds.pantry',
  body_checkin: 'mcpSettings.inbox.kinds.body_checkin',
  experiment_day: 'mcpSettings.inbox.kinds.experiment_day',
} as const satisfies Record<HostedMcpInboxWireItem['kind'], string>;

/** The entry's own words: foods with their weight, pantry names, or nothing more than its day. */
function InboxContent({ item }: { item: HostedMcpInboxWireItem }): ReactElement | null {
  const { t, i18n } = useTranslation();
  const readable = readInboxItem(item);
  if (readable.status === 'unreadable') {
    return <p className="text-muted-foreground">{t('mcpSettings.inbox.unreadable')}</p>;
  }
  if (readable.status === 'body_checkin') return null;
  if (readable.status === 'pantry') return <p className="leading-relaxed">{readable.names.join(', ')}</p>;
  return (
    <ul className="space-y-0.5">
      {readable.foods.map((food) => (
        <li key={food.position} className="flex flex-wrap items-baseline gap-x-2">
          <span>{food.name}</span>
          <span className="text-[13px] tabular-nums text-muted-foreground">
            {formatMeasureIn(i18n.language, food.grams, 'g')}
            {food.kcal === null ? '' : ` · ${formatMeasureIn(i18n.language, food.kcal, 'kcal')}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The day an entry is for, when it names one. */
function readDayKey(item: HostedMcpInboxWireItem): string | null {
  const readable = readInboxItem(item);
  return 'dayKey' in readable ? readable.dayKey : null;
}

/**
 * @param items - the queued writes, oldest first as the server answers them.
 * @param isBusy - whether another request is running.
 * @param onDismiss - drops one entry without adding it.
 */
export function WriteInboxList({
  items,
  isBusy,
  onDismiss,
}: {
  items: readonly HostedMcpInboxWireItem[];
  isBusy: boolean;
  onDismiss: (itemId: string) => void;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const timezone = browserTimezone();
  return (
    <ul className="divide-y divide-border border border-border md:-mx-(--card-pad) md:border-x-0 md:-mt-(--card-pad) md:border-t-0">
      {items.map((item) => {
        const dayKey = readDayKey(item);
        return (
          <li key={item.id} className="flex items-start gap-3 p-3.5 text-sm md:px-(--card-pad) md:py-4">
            <IconTile name={KIND_ICONS[item.kind]} />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium text-foreground">
                {t(KIND_LABEL_KEYS[item.kind])}
                {dayKey !== null && (
                  <span className="ml-2 text-[13px] font-normal tabular-nums text-muted-foreground">
                    {formatDayLabel(dayKey, i18n.language)}
                  </span>
                )}
              </p>
              <InboxContent item={item} />
              <p className="text-xs tabular-nums text-muted-foreground">
                {formatInstant(item.createdAt, { timezone, language: i18n.language })}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-mr-2 h-10 text-muted-foreground md:h-8"
              disabled={isBusy}
              onClick={() => onDismiss(item.id)}
            >
              {t('mcpSettings.inbox.dismiss')}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * An instant as a day and a clock time in the reader's own zone and language:
 * "Wed 23 Dec, 7:40 PM". For a log line, where both halves matter.
 */
import { formatClockTime } from '#app/lib/format-clock-time';
import { formatDayLabel } from '#app/lib/format-day-label';
import { todayInTimezone } from '#app/lib/user-days';

/**
 * @param iso - an ISO timestamp from a server.
 * @param options - the IANA `timezone` to read it in and the active `language`.
 */
export function formatInstant(iso: string, { timezone, language }: { timezone: string; language: string }): string {
  const at = new Date(iso);
  const day = formatDayLabel(todayInTimezone(timezone, at), language);
  return `${day}, ${formatClockTime(at.getTime(), { timezone, language })}`;
}

/** The zone this browser runs in. */
export function browserTimezone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

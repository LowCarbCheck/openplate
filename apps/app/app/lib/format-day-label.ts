/**
 * Human day label ("Sat 12 Jul") for a `YYYY-MM-DD` calendar date. Pure — no DB,
 * no React. Used by the /add and /scan "logging to <day>" context banners and
 * their success toasts when the user logs to a day other than today.
 *
 * A calendar date's weekday is timezone-invariant (2026-07-12 is a Sunday
 * everywhere), so the parts are read in UTC and never shifted by the runtime
 * zone — no time-zone argument is needed.
 *
 * The label IS user-facing text, so it follows the active UI language: a
 * German UI rendering "Sat 12 Jul" is the same bug as an untranslated string.
 * The language is an explicit parameter rather than a read of the i18next
 * singleton, so this module stays pure and `node:test`-importable.
 */
import { DEFAULT_LANGUAGE } from '#app/i18n/language-prefs';
import { dateLabelLocale } from '#app/i18n/date-locale';

/** Matches a bare `YYYY-MM-DD` calendar date. */
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * One formatter per locale, built lazily and kept forever. `Intl.DateTimeFormat`
 * construction is the expensive part (locale data resolution) and this runs on
 * every diary render, so a per-call `new` would be a real cost — the previous
 * module-level singleton existed for exactly that reason. The key space is the
 * supported-language list, so this cannot grow unboundedly.
 */
const FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

/** Abbreviated weekday + day + abbreviated month, in the locale's own field order. */
function dayLabelFormatter(locale: string): Intl.DateTimeFormat {
  const cached = FORMATTER_CACHE.get(locale);
  if (cached) return cached;

  const formatter = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  FORMATTER_CACHE.set(locale, formatter);
  return formatter;
}

/**
 * Formats a `YYYY-MM-DD` calendar date as a compact day label — "Sat 12 Jul"
 * in English, "Sa., 12. Juli" in German.
 *
 * @param date - the calendar date as `YYYY-MM-DD`.
 * @param language - the active UI language; defaults to English.
 * @returns the human-readable day label.
 * @throws if `date` is not a `YYYY-MM-DD` string.
 */
export function formatDayLabel(date: string, language: string = DEFAULT_LANGUAGE): string {
  const match = DATE_PATTERN.exec(date);
  if (!match) throw new Error(`Invalid date (expected YYYY-MM-DD): ${date}`);
  const instant = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return dayLabelFormatter(dateLabelLocale(language)).format(instant);
}

/** One "24 Dec 2026" formatter per locale, for the same reason `FORMATTER_CACHE` exists. */
const DATED_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

/** Day, abbreviated month and year, in the locale's own field order. */
function datedDayFormatter(locale: string): Intl.DateTimeFormat {
  const cached = DATED_FORMATTER_CACHE.get(locale);
  if (cached) return cached;

  const formatter = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', dateStyle: 'medium' });
  DATED_FORMATTER_CACHE.set(locale, formatter);
  return formatter;
}

/**
 * A `YYYY-MM-DD` calendar date with its year: "24 Dec 2026". For a day that is
 * not one of this year's, and for a date that says which build or release this is.
 *
 * @param date - the calendar date as `YYYY-MM-DD`.
 * @param language - the active UI language; defaults to English.
 * @returns the date with its year.
 * @throws if `date` is not a `YYYY-MM-DD` string.
 */
export function formatDatedDay(date: string, language: string = DEFAULT_LANGUAGE): string {
  const match = DATE_PATTERN.exec(date);
  if (!match) throw new Error(`Invalid date (expected YYYY-MM-DD): ${date}`);
  const instant = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return datedDayFormatter(dateLabelLocale(language)).format(instant);
}

/**
 * A day of the person's own record: "Thu 24 Dec" in this year, "24 Dec 2025"
 * before it, because a weekday says nothing about a day a year ago.
 *
 * @param date - the calendar date as `YYYY-MM-DD`.
 * @param options - `today`, the person's own calendar day, and the active `language`.
 */
export function formatRecordDay(date: string, { today, language }: { today: string; language: string }): string {
  const isThisYear = date.slice(0, 4) === today.slice(0, 4);
  return isThisYear ? formatDayLabel(date, language) : formatDatedDay(date, language);
}

/** One weekday-name formatter per locale, for the same reason `FORMATTER_CACHE` exists. */
const WEEKDAY_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

/** The weekday written out in full, in the locale's own spelling. */
function weekdayNameFormatter(locale: string): Intl.DateTimeFormat {
  const cached = WEEKDAY_FORMATTER_CACHE.get(locale);
  if (cached) return cached;

  const formatter = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' });
  WEEKDAY_FORMATTER_CACHE.set(locale, formatter);
  return formatter;
}

/**
 * The full weekday name of a `YYYY-MM-DD` calendar date: "Friday" in English,
 * "Freitag" in German. For a sentence that names a day without its date, such
 * as "3 entries from Friday".
 *
 * Read in UTC for the reason `formatDayLabel` gives: a calendar date's weekday
 * is the same everywhere, so no time zone is needed.
 *
 * @param date - the calendar date as `YYYY-MM-DD`.
 * @param language - the active UI language; defaults to English.
 * @returns the weekday name.
 * @throws if `date` is not a `YYYY-MM-DD` string.
 */
export function formatWeekdayName(date: string, language: string = DEFAULT_LANGUAGE): string {
  const match = DATE_PATTERN.exec(date);
  if (!match) throw new Error(`Invalid date (expected YYYY-MM-DD): ${date}`);
  const instant = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return weekdayNameFormatter(dateLabelLocale(language)).format(instant);
}

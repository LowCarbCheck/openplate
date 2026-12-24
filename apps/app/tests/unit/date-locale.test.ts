/**
 * Unit tests for `app/i18n/date-locale.ts` — the UI-language → BCP-47
 * formatting-tag seam every DISPLAY formatter in the app goes through, and for
 * `app/lib/format-day-label.ts`, its first consumer.
 *
 * The two English tags differ on purpose (`en-GB` for dates, `en-US` for
 * clocks) and that is exactly the kind of decision a future edit would
 * "simplify" away, so it is pinned here rather than left to a comment.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { clockLocale, dateLabelLocale, formatNumericDate, numberLocale } from '../../app/i18n/date-locale';
import { formatDatedDay, formatDayLabel, formatRecordDay, formatWeekdayName } from '../../app/lib/format-day-label';

describe('dateLabelLocale', () => {
  it('keeps English day labels in day-before-month order (en-GB)', () => {
    assert.equal(dateLabelLocale('en'), 'en-GB');
  });

  it('maps German to de-DE', () => {
    assert.equal(dateLabelLocale('de'), 'de-DE');
  });
});

describe('clockLocale', () => {
  it('keeps English clocks on the 12-hour convention (en-US)', () => {
    assert.equal(clockLocale('en'), 'en-US');
  });

  it('maps German to de-DE, which is 24-hour', () => {
    assert.equal(clockLocale('de'), 'de-DE');
  });
});

describe('locale fallbacks', () => {
  // The language cookie is not httpOnly, so these inputs are user-writable. A
  // tampered or stale value must degrade to English, never throw — a bad
  // cookie cannot be allowed to blank the diary.
  for (const bad of ['pt', 'de-CH', '', 'not-a-language'] as const) {
    it(`falls back to the English tags for ${JSON.stringify(bad)}`, () => {
      assert.equal(dateLabelLocale(bad), 'en-GB');
      assert.equal(clockLocale(bad), 'en-US');
      assert.equal(numberLocale(bad), 'en-US');
    });
  }

  it('falls back for null and undefined', () => {
    assert.equal(dateLabelLocale(null), 'en-GB');
    assert.equal(clockLocale(undefined), 'en-US');
  });
});

describe('formatDayLabel', () => {
  it('renders the established English label when no language is given', () => {
    assert.equal(formatDayLabel('2026-07-12'), 'Sun 12 Jul');
  });

  it('renders a German label for a German UI', () => {
    const label = formatDayLabel('2026-07-12', 'de');
    assert.notEqual(label, formatDayLabel('2026-07-12'));
    assert.match(label, /12/);
    // German abbreviates Sunday as "So" and July as "Juli" — the point is that
    // no English weekday/month name survives into a German page.
    assert.match(label, /So/);
    assert.match(label, /Jul/);
    assert.doesNotMatch(label, /Sun/);
  });

  it('reads the date in UTC, so the label never shifts with the runtime zone', () => {
    // 2026-01-01 is a Thursday everywhere; a zone-shifted read would say Wed.
    assert.equal(formatDayLabel('2026-01-01'), 'Thu 1 Jan');
  });

  it('reuses one formatter per locale rather than building one per call', () => {
    // Same output on repeat calls is the observable half; the cache itself is
    // an implementation detail, but a broken cache key would show up here.
    assert.equal(formatDayLabel('2026-07-12', 'de'), formatDayLabel('2026-07-12', 'de'));
    assert.equal(formatDayLabel('2026-07-12', 'en'), 'Sun 12 Jul');
  });

  it('throws on a malformed date regardless of language', () => {
    assert.throws(() => formatDayLabel('12/07/2026', 'de'), /Invalid date/);
  });
});

/** Two forms of a date and no third: the weekday in this year, the year everywhere else. */
describe('formatRecordDay and formatDatedDay', () => {
  it('writes a day of this year like the diary does, and an older day with its year', () => {
    const today = '2026-12-24';
    assert.equal(formatRecordDay('2026-12-24', { today, language: 'en' }), 'Thu 24 Dec');
    assert.equal(formatRecordDay('2025-12-24', { today, language: 'en' }), '24 Dec 2025');
    // CONTROL: the year is read from `today`, so the same day turns over with it.
    assert.equal(formatRecordDay('2026-12-24', { today: '2027-01-01', language: 'en' }), '24 Dec 2026');
  });

  it('follows the UI language, and never shifts with the runtime zone', () => {
    assert.equal(formatDatedDay('2026-01-01', 'de'), '01.01.2026');
    assert.equal(formatDatedDay('2026-01-01', 'en'), '1 Jan 2026');
  });

  it('throws on a malformed date', () => {
    assert.throws(() => formatDatedDay('24/12/2026'), /Invalid date/);
  });
});

describe('formatWeekdayName', () => {
  it('writes the weekday out in full, in the UI language', () => {
    // 2026-09-09 is a Wednesday everywhere.
    assert.equal(formatWeekdayName('2026-09-09'), 'Wednesday');
    assert.equal(formatWeekdayName('2026-09-09', 'de'), 'Mittwoch');
    // CONTROL: the language is read, and a different date gives a different day.
    assert.notEqual(formatWeekdayName('2026-09-09', 'de'), formatWeekdayName('2026-09-09', 'en'));
    assert.equal(formatWeekdayName('2026-09-11'), 'Friday');
  });

  it('reads the date in UTC, so the name never shifts with the runtime zone', () => {
    assert.equal(formatWeekdayName('2026-01-01'), 'Thursday');
  });

  it('throws on a malformed date', () => {
    assert.throws(() => formatWeekdayName('09/09/2026'), /Invalid date/);
  });
});

describe('formatNumericDate', () => {
  // Noon UTC, so the calendar day is the 23rd in every time zone on earth.
  const instant = '2026-09-23T12:00:00.000Z';

  it('writes a German date the German way', () => {
    assert.equal(formatNumericDate(instant, 'de'), '23.9.2026');
  });

  it('writes an English date day first, like every English day label', () => {
    assert.equal(formatNumericDate(instant, 'en'), '23/09/2026');
  });

  it('control: the two languages really do differ, so neither assertion above is the runtime default twice', () => {
    assert.notEqual(formatNumericDate(instant, 'de'), formatNumericDate(instant, 'en'));
  });
});

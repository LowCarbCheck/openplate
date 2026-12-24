/**
 * `SlotShareCard`, "Meals across the day", rendered to static markup with the
 * shipped English catalog. A segment brings its own 2 px seam, so a meal with no
 * share of the day must not be drawn: it was nothing but a seam, and the row
 * ended 2 px short of the others for each one.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { withI18n } from './trends-i18n-harness';
import { SlotShareCard } from '../../app/components/trends/slot-share-card';
import { TooltipProvider } from '../../app/components/ui/tooltip';
import type { SlotShareBucket } from '../../app/lib/slot-stats';

/** The meals drawn in one day's bar, in order. */
function mealsDrawn(shares: SlotShareBucket): string[] {
  const card = createElement(SlotShareCard, {
    rows: [{ date: '2026-07-13', hasLogs: true, shares }],
    isWeekly: false,
    metric: 'net-carbs',
  });
  const html = renderToStaticMarkup(withI18n(createElement(TooltipProvider, null, card)));
  return [...html.matchAll(/data-slot="slot-share-segment" data-meal="(\w+)"/g)].map((match) => match[1] ?? '');
}

describe('SlotShareCard', () => {
  it('leaves out a meal with no share of the day', () => {
    assert.deepEqual(mealsDrawn({ breakfast: 40, lunch: 0, dinner: 60, snack: 0, noSlot: 0 }), ['breakfast', 'dinner']);
  });

  it('draws all five when each has a share (control)', () => {
    assert.deepEqual(mealsDrawn({ breakfast: 20, lunch: 20, dinner: 20, snack: 20, noSlot: 20 }), [
      'breakfast',
      'lunch',
      'dinner',
      'snack',
      'noSlot',
    ]);
  });
});

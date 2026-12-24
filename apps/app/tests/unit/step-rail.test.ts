/**
 * The list of the first run's steps at the left of a wide window (`app/components/onboarding/step-rail.tsx`).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { StepRail } from '../../app/components/onboarding/step-rail';
import { ONBOARDING_STEPS, type OnboardingStep } from '../../app/lib/onboarding';
import { withI18n } from './trends-i18n-harness';

function rows(step: OnboardingStep): string[] {
  const markup = renderToStaticMarkup(withI18n(createElement(StepRail, { step })));
  return markup.match(/<li\b[\s\S]*?<\/li>/g) ?? [];
}

describe('StepRail', () => {
  it('draws the four steps and marks the one the person is on', () => {
    for (const step of ONBOARDING_STEPS) {
      const current = rows(step).map((row) => /aria-current="step"/.test(row));
      assert.deepEqual(
        current,
        ONBOARDING_STEPS.map((candidate) => candidate === step),
      );
    }
  });

  it('prints no raw key', () => {
    assert.doesNotMatch(rows('focus').join(''), /settings\.|goals\.|profile\.|launcher\./);
  });
});

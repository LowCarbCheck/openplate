import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLabelText } from '../../app/lib/label-check';

describe('Label Check Wave 2 household allergy evaluation and privacy isolation', () => {
  it('flags shared household allergens and dependent child profiles by label', () => {
    const verdict = evaluateLabelText({
      ingredientsText: 'Roasted peanuts, dark chocolate, cane sugar, sesame oil',
      allergens: [],
      householdProfiles: [
        { label: 'Leo (dependent)', allergens: ['peanuts'] },
        { label: 'Partner', allergens: ['sesame'], reproductiveStatus: 'pregnant' },
      ],
    });
    assert.equal(verdict.kind, 'found');
    assert.ok(
      verdict.matches.some(
        (m) => m.source === 'household_allergen' && m.rule === 'peanuts' && m.memberLabel === 'Leo (dependent)',
      ),
    );
    assert.ok(
      verdict.matches.some(
        (m) => m.source === 'household_allergen' && m.rule === 'sesame' && m.memberLabel === 'Partner',
      ),
    );
  });

  it('NEGATIVE CONTROL: household evaluation accepts only allergen/life-phase summaries, never private check-ins or watch-lists', () => {
    const verdict = evaluateLabelText({
      ingredientsText: 'Water, maltitol, oat fiber',
      allergens: [],
      watchList: [],
      householdProfiles: [{ label: 'Partner', allergens: ['peanuts'] }],
    });
    assert.equal(verdict.kind, 'none_found_unchecked');
    assert.equal(verdict.matches.length, 0);
  });
});

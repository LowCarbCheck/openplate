import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLabelText, LABEL_CHECK_NONE_FOUND_SUMMARY } from '../../app/lib/label-check';

describe('Label Check deterministic ingredient evaluator (Spec 07)', () => {
  it('catches EU-14 allergens across languages without false positives inside unrelated words', () => {
    const deMilk = evaluateLabelText({
      ingredientsText: 'Wasser, Haferflocken, Vollmilchpulver, Salz',
      allergens: ['milk'],
    });
    assert.equal(deMilk.kind, 'found');
    assert.ok(deMilk.matches.some((m) => m.source === 'allergen' && m.rule === 'milk'));

    // Word-boundary control: German "ei" (egg) must NOT match inside "weizen" or "protein".
    const proteinNoEgg = evaluateLabelText({
      ingredientsText: 'Water, pea protein isolate, sunflower oil, salt',
      allergens: ['eggs'],
    });
    assert.equal(proteinNoEgg.kind, 'none_found_unchecked');
    assert.equal(proteinNoEgg.summary, LABEL_CHECK_NONE_FOUND_SUMMARY);
  });

  it('catches reproductive life-phase rules and custom polyol watch-list terms', () => {
    const verdict = evaluateLabelText({
      ingredientsText: 'Cocoa mass, sweetener: maltitol, inulin, raw milk cream, espresso extract',
      allergens: ['milk'],
      reproductiveStatus: 'pregnant',
      watchList: ['maltitol', 'inulin'],
    });
    assert.equal(verdict.kind, 'found');
    const rules = new Set(verdict.matches.map((m) => `${m.source}:${m.rule}`));
    assert.ok(rules.has('allergen:milk'));
    assert.ok(rules.has('life_phase:raw-dairy'));
    assert.ok(rules.has('life_phase:caffeine'));
    assert.ok(rules.has('watch_list:maltitol'));
    assert.ok(rules.has('watch_list:inulin'));
  });

  it('NEGATIVE CONTROL: never emits a safe status even for clean or empty ingredient text', () => {
    for (const text of ['', '   ', 'Water, sea salt, organic spinach']) {
      const verdict = evaluateLabelText({
        ingredientsText: text,
        allergens: ['peanuts', 'gluten'],
        watchList: ['maltitol'],
      });
      assert.equal(verdict.kind, 'none_found_unchecked');
      assert.notEqual(String(verdict.kind), 'safe');
      assert.match(verdict.summary, /not a safety check/i);
    }
  });
});

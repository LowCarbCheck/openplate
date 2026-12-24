/**
 * The figures and the ingredient lines of one recipe card (`/pantry/recipes`).
 *
 * THE BUGS THIS PINS. A target with nothing left read "24 of 0 left", which
 * looks like a mistake in the sum. And an ingredient printed the provider's
 * own unit token, "3 piece", in every language.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { RecipeCard } from '../../app/routes/pantry.recipes';
import type { Remaining, RemainingDay } from '../../app/lib/remaining-day';
import { withI18n } from './trends-i18n-harness';

/** A target of 90 g with this much left of it. */
function withLeft(remaining: number): Remaining {
  return { target: 90, consumed: 90 - remaining, remaining, source: 'goal' };
}

const DAY: RemainingDay = {
  kcal: null,
  protein: withLeft(0),
  netCarbs: null,
  fat: null,
  fiber: withLeft(12),
  slot: 'dinner',
  share: 1,
  emphasis: ['balanced'],
  lens: 'none',
};

/** The card for one recipe with `amount` eggs. */
function markupOfCard(amount: number): string {
  return renderToStaticMarkup(
    withI18n(
      createElement(RecipeCard, {
        recipe: {
          title: 'Omelette',
          servings: 1,
          servingGrams: 250,
          ingredients: [{ name: 'Eggs', amount, unit: 'piece', fromPantry: true }],
          steps: ['Cook.'],
          perServing: { kcal: 300, proteinG: 24, carbsG: 2, fiberG: 3, fatG: 20 },
          whyItFits: 'Quick.',
          prepMinutes: null,
        },
        day: DAY,
        isLogging: false,
        onLog: () => undefined,
      }),
    ),
  );
}

/** Its words. */
function textOfCard(amount: number): string {
  return markupOfCard(amount).replace(/<[^>]*>/gu, ' ').replace(/\s+/gu, ' ');
}

describe('RecipeCard', () => {
  it('says a target with nothing left is reached, and never "of 0 left"', () => {
    const text = textOfCard(3);
    assert.ok(text.includes('goal reached'), text);
    assert.ok(!text.includes('of 0 left'), text);
    // CONTROL: a target with something left still says how much.
    assert.ok(text.includes('of 12 left'), text);
  });

  it('draws the arrow of the folded steps, or a phone reads a heading with nothing under it', () => {
    const summary = /<summary[^>]*>(.*?)<\/summary>/su.exec(markupOfCard(3))?.[1] ?? '';
    assert.ok(summary.includes('Steps'), summary);
    assert.match(summary, /<svg[^>]*group-open:rotate-180/u);
  });

  it('writes the amount of an ingredient in words, one and many', () => {
    assert.ok(textOfCard(3).includes('Eggs, 3 pieces'), textOfCard(3));
    assert.ok(textOfCard(1).includes('Eggs, 1 piece '), textOfCard(1));
  });
});

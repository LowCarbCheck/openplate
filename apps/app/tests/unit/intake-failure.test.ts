/**
 * What an intake screen says after a failed provider call, and whether it
 * offers the call again (`app/lib/ai/intake-failure.ts`).
 *
 * THE BUG THIS PINS: an answer that did not match the expected shape reached
 * the person as the validator's own sentence, "Vision provider response did
 * not match the expected recipe shape". So the errors here are made by the
 * real validators and never by hand: a validator that stopped putting the
 * parse failure in `cause` fails this file.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { describeIntakeFailure } from '../../app/lib/ai/intake-failure';
import { VisionProviderError, VisionProviderFailure } from '../../app/services/vision';
import { validatePantryIdentification } from '../../app/services/vision/pantry-schema';
import { validateRecipeProposals } from '../../app/services/vision/recipe-schema';

const COPY = { failed: 'It did not work.', unreadable: 'The answer could not be read.' };

/** The provider error a validator throws. Anything else it throws, or nothing, fails the test. */
function thrownBy(run: () => object): VisionProviderError {
  try {
    run();
  } catch (cause) {
    assert.ok(cause instanceof VisionProviderError);
    return cause;
  }
  assert.fail('the validator accepted an empty answer');
}

describe('describeIntakeFailure', () => {
  it('gives an answer of the wrong shape a sentence for a person, and a second try', () => {
    for (const cause of [
      thrownBy(() => validateRecipeProposals({})),
      thrownBy(() => validatePantryIdentification({}, 'en')),
    ]) {
      assert.deepEqual(describeIntakeFailure(cause, COPY), { message: COPY.unreadable, canRetry: true });
    }
  });

  it('CONTROL: a connection that is set up wrong keeps its own sentence, and no second try', () => {
    const cause = new VisionProviderError('Set a model first.');
    assert.deepEqual(describeIntakeFailure(cause, COPY), { message: 'Set a model first.', canRetry: false });
  });

  it('offers the paid call again only where waiting can help', () => {
    const canRetry = (cause: VisionProviderFailure) => describeIntakeFailure(cause, COPY).canRetry;
    assert.equal(canRetry(new VisionProviderFailure('transient', 'Busy.')), true);
    assert.equal(canRetry(new VisionProviderFailure('rate-limit', 'Too many.')), true);
    assert.equal(canRetry(new VisionProviderFailure('auth', 'Key refused.')), false);
  });

  it('gives an error that is no provider error the sentence of the screen', () => {
    assert.deepEqual(describeIntakeFailure(new Error('socket hang up'), COPY), {
      message: COPY.failed,
      canRetry: true,
    });
  });
});

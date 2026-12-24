/**
 * WHAT AN INTAKE SCREEN SAYS WHEN ITS PROVIDER CALL FAILED, and whether the
 * same call can work a second time.
 *
 * AN ANSWER THAT DID NOT PARSE IS THE COMMON CASE, and its error is written for
 * a developer: "Vision provider response did not match the expected recipe
 * shape", in English, on every screen. The validators throw a plain
 * `VisionProviderError` and put the parse failure in `cause`, so that is how it
 * is told apart, never by its sentence. A connection that is set up wrong is
 * the same class with no `cause`, and its message names the setting to change.
 *
 * A RETRY IS OFFERED ONLY WHERE IT CAN HELP. It costs one paid call, and a key
 * the provider refused is refused again.
 *
 * Pure: the two sentences come in already translated.
 */
import { VisionProviderError, VisionProviderFailure, type VisionFailureCause } from '#app/services/vision';

export interface IntakeFailure {
  message: string;
  canRetry: boolean;
}

/** The refusals that pass on their own. Every other one needs a change first. */
const PASSING_CAUSES: ReadonlySet<VisionFailureCause> = new Set(['transient', 'rate-limit', 'genuinely-no-food']);

export function describeIntakeFailure(cause: unknown, copy: { failed: string; unreadable: string }): IntakeFailure {
  if (!(cause instanceof VisionProviderError)) return { message: copy.failed, canRetry: true };
  if (cause instanceof VisionProviderFailure) {
    const isEmptyAnswer = cause.failureCause === 'genuinely-no-food';
    return {
      message: isEmptyAnswer ? copy.unreadable : cause.message,
      canRetry: PASSING_CAUSES.has(cause.failureCause),
    };
  }
  if (cause.cause !== undefined) return { message: copy.unreadable, canRetry: true };
  return { message: cause.message, canRetry: false };
}

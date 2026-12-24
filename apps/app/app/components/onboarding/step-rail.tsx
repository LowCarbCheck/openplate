/**
 * The four steps of the first run, as the list a wide window has room for.
 *
 * It stands where the app's own menu will stand once the last step is done: the
 * same ground, the same 256 px, the same row. The step a person is on is lifted
 * like the page they are on is lifted there, and a finished step has a check.
 *
 * NOT LINKS. A step saves when it is answered, and the flow goes one way. A row
 * that looks like the menu but does nothing on a click would be a broken door,
 * so there is no hover on it.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { BrandIcon } from '#app/components/brand-icons';
import { ONBOARDING_STEPS, onboardingStepNumber } from '#app/lib/onboarding';
import type { OnboardingStep } from '#app/lib/onboarding';
import { cn } from '#app/lib/utils';

/** What each step is about, in one or two words the app already uses for the same thing elsewhere. */
const STEP_NAME_KEY = {
  focus: 'settings.style.title',
  weight: 'goals.weight.title',
  body: 'profile.title',
  'first-food': 'launcher.sheetTitle',
} as const satisfies Record<OnboardingStep, string>;

/** @param step - the step on screen. */
export function StepRail({ step, className }: { step: OnboardingStep; className?: string }): ReactElement {
  const { t } = useTranslation();
  const current = onboardingStepNumber(step);

  return (
    <ol data-slot="onboarding-step-rail" className={cn('space-y-1', className)}>
      {ONBOARDING_STEPS.map((stepId) => {
        const position = onboardingStepNumber(stepId);
        const isCurrent = position === current;
        return (
          <li
            key={stepId}
            aria-current={isCurrent ? 'step' : undefined}
            className={cn(
              'flex h-9 items-center gap-3 p-2 text-sm',
              isCurrent ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'text-muted-foreground',
            )}
          >
            <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center tabular-nums">
              {position < current ?
                <BrandIcon name="check" className="size-4" />
              : position}
            </span>
            <span className="truncate">{t(STEP_NAME_KEY[stepId])}</span>
          </li>
        );
      })}
    </ol>
  );
}

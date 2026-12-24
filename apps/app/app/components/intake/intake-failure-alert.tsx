/**
 * The alert an intake screen shows when a provider call did not produce a
 * result, lifted out of `/scan`'s `UploadForm` (M233/02).
 *
 * ── It is deliberately thin ──────────────────────────────────────────────
 *
 * It owns the SHAPE of the alert and nothing else: the warning icon, that the
 * headline sits above the body, and where the second try stands. Every decision
 * about WHAT to say stays with the caller, because the callers do not know the
 * same things. `/scan` has a typed `VisionFailureCause`, a plans door, an
 * allowance date and a per-attempt credit line, and composes a body out of all
 * four; `/pantry` has a message. Pulling that reasoning in here would give this
 * component a `failureCause` prop that one caller always leaves undefined, and
 * a body one caller always overrides.
 *
 * THE ICON SAYS "WARNING", not what was sent. It used to be the subject, a
 * camera or a letter T, and a camera beside "That did not work" read as a
 * button that takes a photo.
 */
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';

import { Alert, AlertDescription, AlertTitle } from '#app/components/ui/alert';
import { Button } from '#app/components/ui/button';

export function IntakeFailureAlert({
  title,
  children,
  onRetry,
}: {
  title: string;
  /** The body. A string, or the composed fragment `/scan` builds from a typed cause. */
  children: ReactNode;
  /** Sends the same intake again. Left out where a second try cannot help. */
  onRetry?: () => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <Alert className="bg-card [&>svg+div]:translate-y-0">
      <BrandIcon name="alert" className="size-5" />
      <AlertTitle className="leading-5">{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
      {onRetry !== undefined && (
        <div className="mt-3">
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            {t('errors.tryAgain')}
          </Button>
        </div>
      )}
    </Alert>
  );
}

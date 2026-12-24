import { useSyncServerUrl } from '#app/hooks/use-public-config';
import { useSyncSession } from '#app/components/sync-status';
import { resolveAvatarLabel, type AvatarLabel } from '#app/lib/avatar-name';

/**
 * What the header says about who is here, read by the two that must agree: the
 * avatar button that draws the name, and the fast chip beside it, which waits
 * for the name (`fast-chip.tsx`).
 */
export function useAvatarLabel(): AvatarLabel {
  const session = useSyncSession();
  const hasSyncServer = useSyncServerUrl() !== null;
  return resolveAvatarLabel({
    displayName: session.account?.displayName ?? null,
    isResuming: session.isResuming,
    hasSyncServer,
  });
}

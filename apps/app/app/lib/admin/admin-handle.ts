/**
 * The page title of every screen of the operator's area.
 *
 * The header takes the title from the LEAF route alone, so the one on the
 * layout was never read and all eight screens were called "openplate" there.
 * Each leaf exports this. No `backTo`: the area is a place in the sidebar and
 * in the avatar menu, not a page below another one.
 */
import type { BaseHandle } from '#types/base';

export const ADMIN_HANDLE = { titleKey: 'admin.title', title: 'Administration' } satisfies BaseHandle;

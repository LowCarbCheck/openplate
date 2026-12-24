/**
 * The two quiet links out of the app that stand at the foot of the main menu:
 * the project site and the source code (operator, 2026-12-24, in place of the
 * X profile).
 *
 * ONE LIST FOR BOTH MENUS. The desktop sidebar and the phone's More sheet draw
 * them in their own markup, and neither writes an address or a label itself, so
 * the two menus cannot come to disagree. Both labels are proper nouns, so no
 * catalog carries them.
 */
import type { BrandIconName } from '#app/components/brand-icons';
import { PROJECT_SITE_HOST, REPO_URL } from '#app/lib/brand';
import { useProjectSiteUrl } from '#app/hooks/use-project-site-url';

/** One way out of the app. */
export interface ProjectLink {
  href: string;
  label: string;
  icon: BrandIconName;
}

/** @returns the site, in the reader's language, then the repository. */
export function useProjectLinks(): readonly ProjectLink[] {
  const siteUrl = useProjectSiteUrl('/');
  return [
    { href: siteUrl, label: PROJECT_SITE_HOST, icon: 'globe' },
    { href: REPO_URL, label: 'GitHub', icon: 'github' },
  ];
}

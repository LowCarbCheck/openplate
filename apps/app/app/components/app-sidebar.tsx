import * as React from 'react';
import { BrandIcon, type BrandIconName } from '#app/components/brand-icons';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarGroupLabel,
  SidebarSeparator,
  SidebarTrigger,
} from '#app/components/ui/sidebar';
import { useLocation } from 'react-router';
import { Link } from '#app/components/link';
import { Wordmark } from '#app/components/wordmark';
import { useSyncSession } from '#app/components/sync-status';
import { AppBuildStamp } from '#app/components/build-stamp';
import { useProjectLinks } from '#app/hooks/use-project-links';
import { PLAN_PAGE_HREF } from '#app/lib/plans/plans-door';
import { useTranslation } from 'react-i18next';

/**
 * Where a destination sits in the sidebar: with the day-to-day destinations,
 * or in the visually separated footer group that carries configuration
 * (Settings).
 */
export type NavigationGroup = 'primary' | 'footer';

export type NavigationItem = {
  /** Catalog key, not a literal label, see the catalog comment for why. */
  labelKey: string;
  to: string;
  icon: BrandIconName;
  group: NavigationGroup;
  /**
   * Where a `primary` destination lives on a phone (M258). The desktop sidebar
   * ignores it and draws every entry.
   *
   * - `'tab'`: a flat tab of its own in the bottom bar. Diary is the only one.
   * - `'plus'`: behind the bar's raised plus, whose add sheet reaches it. Add
   *   and Scan, the two ways food comes in.
   * - absent: a tile in the More sheet, which is every other page.
   *
   * A `footer` entry (Settings) has no `phone` field: on a phone it is a
   * full-width row at the top of the More sheet since M259, above the tiles,
   * and a row in the avatar menu.
   *
   * One field on the entry, not a second list in `bottom-nav.tsx`, so the bar,
   * the More sheet and the sidebar cannot drift into two labels or two
   * addresses for one destination, and a page cannot be in the bar and in the
   * sheet at once.
   */
  phone?: 'tab' | 'plus';
};

/**
 * Personal food-tracker navigation. Shares labels/hrefs with the phone's bottom
 * bar and More sheet for every destination they have in common: a laptop user
 * used to see "Scan Plate"/"Add food"/"AI Settings" here while a phone user on
 * the same account saw "Scan"/"Add"/"Goals" for the same destinations, same
 * app, two different maps.
 *
 * Each nav surface has exactly one job, and all of them read this catalog:
 *
 * - **Bottom bar** (`BottomNav`, phone): three slots (M258). The one entry
 *   whose `phone` is `'tab'` (Diary), the raised plus that opens the add
 *   sheet (the two `'plus'` entries, Add and Scan, are what that sheet
 *   reaches), and More.
 * - **More sheet** (`more-sheet.tsx`, phone): every other `primary` entry, as
 *   tiles, under one full-width row per `footer` entry, which is Settings
 *   (M259). Two doors open it, the bar's More tab and the header's brand mark.
 *   Plan and Administration are not in it; on a phone they live in the avatar
 *   menu (`avatar-menu.tsx`), which carries Settings too.
 * - **Sidebar** (desktop): the complete map, every `primary` entry, then a
 *   separated `footer` group. Unchanged by M258.
 *
 * Since M129/05 every nav carries catalog KEYS rather than literal labels, so a
 * wording change lands in one catalog entry and all of them move together.
 * Label drift is now only possible by using different keys for the same
 * destination, which is exactly what the unit test pins.
 * Exported so a unit test can assert keys/hrefs never drift apart again
 * without rendering anything: a data-only assertion is the right shape for a
 * label/href check, and it costs no router harness.
 */
export const personalNavigationItems: NavigationItem[] = [
  // The app home (M134). A More tile, and the one nearest the thumb: the
  // sheet reverses this order, so the first entry here lands bottom right.
  { labelKey: 'nav.dashboard', to: '/dashboard', icon: 'overview', group: 'primary' },
  // The bar's one flat tab: the day is what a person opens the app for.
  { labelKey: 'nav.diary', to: '/diary', icon: 'diary', group: 'primary', phone: 'tab' },
  // `/add/search` specifically (ADR-0019), not bare `/add`: `activeNavigationHref`
  // matches this exactly or one level under it, so the row lights up on the
  // database search and stays dark on `/add/photo`, a sibling rather than a
  // child of it. On a phone, the plus reaches it and `/add/photo` below.
  { labelKey: 'nav.add', to: '/add/search', icon: 'add', group: 'primary', phone: 'plus' },
  { labelKey: 'nav.scan', to: '/add/photo', icon: 'camera', group: 'primary', phone: 'plus' },
  // The pantry (M233/02), placed directly after Scan because it is the second
  // thing the camera is for: the same composer, pointed at a shelf instead of
  // a plate.
  //
  // Then the fasting timer (M132): a fast is something you start once and then
  // watch, not a several-times-a-day tap. The catalog reads as the
  // doing-surfaces (Overview, Diary, Add, Scan, Pantry, Fasting) then the
  // reviewing and target-setting ones (Insights, Nutrients, Goals).
  { labelKey: 'nav.pantry', to: '/pantry', icon: 'pantry', group: 'primary' },
  { labelKey: 'nav.fasting', to: '/fasting', icon: 'fasting', group: 'primary' },
  // Insights. It was the bar's second slot for one release (0.46.0); with three
  // slots it is a More tile, one tap further away, which is the cost the
  // operator accepted for a calmer bar.
  { labelKey: 'nav.trends', to: '/trends', icon: 'trends', group: 'primary' },
  // The nutrient screen (M135/06), a reviewing surface beside Insights, which
  // is what it is a sibling of.
  { labelKey: 'nav.nutrients', to: '/nutrients', icon: 'nutrients', group: 'primary' },
  { labelKey: 'nav.goals', to: '/settings/nutrition', icon: 'goals', group: 'primary' },
  // The settings HUB, not one setting: this row used to point straight at
  // Preferences, which made theme/language look like the only settings the
  // app has and left AI, sync and backups reachable only from the retired
  // profile page. The hub lists all of them with their current values.
  { labelKey: 'nav.settings', to: '/settings', icon: 'settings', group: 'footer' },
];

/**
 * The administrator entry, deliberately OUTSIDE `personalNavigationItems`.
 * The catalog is static: it is filtered into the phone's bar and More sheet and
 * pinned by a unit test, while this row appears only for an account whose role
 * is `admin`. It still lives here, as one shared object, because the avatar
 * menu and the sidebar have to render the same label and the same href, two
 * literals in two files is the drift the catalog comment above exists to
 * prevent.
 */
export const adminNavigationItem: NavigationItem = {
  labelKey: 'nav.admin',
  to: '/admin',
  icon: 'shield-check',
  group: 'footer',
};

/**
 * The plan page's entry (M250), OUTSIDE `personalNavigationItems` for the
 * admin row's reason: the catalog is static, and this entry exists only for a
 * signed-in person on an instance whose FRESH handshake says a biller stands
 * behind it (`hasPlanNavigationEntry`). One shared object, so the avatar menu
 * and the sidebar draw one label and one address. It sits directly above
 * Settings in both.
 */
export const planNavigationItem: NavigationItem = {
  labelKey: 'nav.plan',
  to: PLAN_PAGE_HREF,
  icon: 'plan',
  group: 'footer',
};

/**
 * The catalog the active row is chosen from: with the plan entry while it is
 * drawn, so on `/settings/plan` the plan row lights up and the settings row,
 * the shorter match, does not.
 */
export function activeCatalog(showsPlanEntry: boolean): readonly NavigationItem[] {
  return showsPlanEntry ? [...personalNavigationItems, planNavigationItem] : personalNavigationItems;
}

/** The day-to-day destinations, in catalog order: the top block of the sidebar. */
export const primaryNavigationItems: NavigationItem[] = personalNavigationItems.filter(
  (item) => item.group === 'primary',
);

/** The separated configuration group at the bottom of the sidebar. */
export const footerNavigationItems: NavigationItem[] = personalNavigationItems.filter(
  (item) => item.group === 'footer',
);

/**
 * The bottom bar's flat tabs, in catalog order (see `NavigationItem.phone`).
 * Derived rather than re-listed, so the bar cannot label a destination
 * differently from the sidebar.
 */
export const barTabNavigationItems: NavigationItem[] = personalNavigationItems.filter((item) => item.phone === 'tab');

/**
 * The More sheet's tiles: every `primary` destination the bar does not carry,
 * neither as a tab nor behind the plus. The sheet draws the `footer` group,
 * Settings, as a row above them (M259); that row is not a tile, so it is not
 * in this list.
 *
 * REVERSED, so the most used page is nearest the thumb (the operator's
 * choice, "most used near thumb"). The sheet fills its grid from the top left,
 * so the catalog's first page, Overview, is the last tile and sits bottom
 * right, and Goals, the last, sits top left.
 */
export const moreSheetNavigationItems: NavigationItem[] = primaryNavigationItems
  .filter((item) => item.phone === undefined)
  .toReversed();

/**
 * Pages with no row of their own, and the row each one is reached from. Without
 * this, `/check-in` lit nothing at all, and a person on a phone saw a bar that
 * did not know where they were.
 */
const PAGE_OWNERS = new Map([
  ['/check-in', '/dashboard'],
  ['/label-check', '/dashboard'],
  ['/catch-up', '/dashboard'],
  ['/experiments', '/trends'],
  ['/summary', '/trends'],
  ['/awards', '/trends'],
  ['/household', '/settings'],
  ['/foods', '/settings'],
  ['/meals', '/settings'],
  ['/shared', '/settings'],
]);

/** The address to match against the rows: the page itself, or the row that owns it. */
function owningPath(pathname: string): string {
  const firstSegment = `/${pathname.split('/')[1] ?? ''}`;
  return PAGE_OWNERS.get(firstSegment) ?? pathname;
}

/**
 * Which nav item (if any) the current URL belongs to: the LONGEST matching
 * href wins, and a page without a row counts as the page it is reached from.
 *
 * A plain `startsWith` per item breaks now that the catalog carries both
 * `/settings` (the hub) and `/settings/nutrition`: on the targets page both rows
 * would match and both would highlight, which tells the user nothing. Pure
 * and exported so the sidebar, the phone's bar and its More sheet share one
 * rule, and so it is testable without a router.
 *
 * @param pathname - the current `location.pathname`.
 * @returns the winning item's `to`, or `null` when the URL is outside the catalog.
 */
export function activeNavigationHref(
  pathname: string,
  items: readonly NavigationItem[] = personalNavigationItems,
): string | null {
  const path = owningPath(pathname);
  return items.reduce<string | null>((best, item) => {
    const isMatch = path === item.to || path.startsWith(item.to + '/');
    if (!isMatch) return best;
    return best === null || item.to.length > best.length ? item.to : best;
  }, null);
}

/**
 * The mark and the word, the way to the app's home.
 *
 * THE MARK NEVER MOVES. It stands over the column of icons, in a box as wide as
 * a row button on the rail, and the word is cut off by the link's own edge when
 * the panel narrows. The word stays in the document, so the link has a name on
 * the rail too.
 */
function Logo() {
  return (
    <Link
      // The in-app brand mark points at the app home, not at the diary.
      to="/dashboard"
      className="mr-11 flex h-9 min-w-0 items-center gap-2 overflow-hidden pl-1 outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:mr-0"
    >
      <img src="/icons/icon-192.png?v=2" alt="" className="size-7 shrink-0" />
      <Wordmark besideMark className="text-lg text-sidebar-foreground" />
    </Link>
  );
}

/** One sidebar row, shared by the primary group and the footer group. */
function NavigationRow({ item, isActive }: { item: NavigationItem; isActive: boolean }) {
  const { t } = useTranslation();

  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={isActive} tooltip={t(item.labelKey)}>
        <Link to={item.to}>
          <BrandIcon name={item.icon} />
          <span>{t(item.labelKey)}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * The project site and the source code, under Settings. They lead out of the
 * app, so they are quieter than a destination: small, muted, and side by side
 * on one line. On the collapsed icon rail they stack as two icons, each named
 * by its tooltip, because `SidebarMenuButton` clips the label there. The second
 * one takes the line the version leaves, so the foot keeps its height and
 * Settings keeps its place. External anchors, so a plain `<a>` and not the
 * router's `Link`.
 */
export function SidebarProjectLinks() {
  const links = useProjectLinks();
  return (
    <SidebarMenu
      data-slot="sidebar-project-links"
      className="flex-row gap-0 group-data-[collapsible=icon]:flex-col"
    >
      {links.map(({ href, label, icon }) => (
        <SidebarMenuItem key={href}>
          <SidebarMenuButton asChild size="sm" tooltip={label} className="text-muted-foreground">
            <a href={href} target="_blank" rel="noopener noreferrer">
              <BrandIcon name={icon} />
              <span>{label}</span>
            </a>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
}

export interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
  /** Whether the plan entry is drawn, decided once in the shell (`usePlanNavigationEntry`). */
  showsPlanEntry: boolean;
}

export function AppSidebar({ showsPlanEntry, ...props }: AppSidebarProps) {
  // The superadmin groups that used to sit above and below the tracker nav
  // went with `/super/*` and the account system itself (M128 spec 03), so the
  // catalog below is one flat list of the app's own destinations. The one
  // session read left is the sync session, and only to decide whether to show
  // the administrator row: `/admin` shows everybody else a card saying they
  // are not an administrator, so this is discoverability, not access control.
  const location = useLocation();
  const { t } = useTranslation();
  const session = useSyncSession();
  const activeHref = activeNavigationHref(location.pathname, activeCatalog(showsPlanEntry));
  // Matched against the admin entry alone, so the catalog's own winner is
  // untouched: `/admin` is outside the catalog and would otherwise never win.
  const adminActiveHref = activeNavigationHref(location.pathname, [adminNavigationItem]);

  return (
    <Sidebar collapsible="icon" {...props}>
      {/* Same brand-tinted hairline the app header closes with (see
          `app-wrapper.tsx`): at `md`+ these two rules sit at the same `y` and
          meet in the middle of the screen, so an untinted one here would show
          up as a colour break halfway across the chrome. */}
      <SidebarHeader className="relative h-16 shrink-0 justify-center gap-0 border-b border-primary/20 px-3 py-0">
        <Logo />
        {/* ONE BUTTON WITH TWO PLACES, not one per state: a second button would
            take the focus away from a keyboard that has just pressed the first.
            Open, it ends the brand's line. On the rail it is the first item,
            36 px high over the line where the group's label was, so no row
            makes room for it. */}
        <SidebarTrigger className="absolute right-3 top-3.5 z-10 text-muted-foreground hover:text-sidebar-foreground group-data-[collapsible=icon]:left-3 group-data-[collapsible=icon]:right-auto group-data-[collapsible=icon]:top-[4.75rem]" />
      </SidebarHeader>
      {/* The label stands above the box that scrolls, not in it: on the rail its
          line is where the toggle is, and that must not scroll away. */}
      <div className="shrink-0 px-3 pt-3">
        <SidebarGroupLabel>{t('nav.groupYourDay')}</SidebarGroupLabel>
      </div>
      <SidebarContent className="gap-0">
        <SidebarGroup className="px-3 pb-3 pt-1">
          <SidebarMenu>
            {primaryNavigationItems.map((item) => (
              <NavigationRow key={item.to} item={item} isActive={activeHref === item.to} />
            ))}
          </SidebarMenu>
        </SidebarGroup>
        {/* THE ADMINISTRATION ROW, DIRECTLY UNDER THE LIST (2026-10-02). The
            role is read after the first paint, so this row arrives late, and
            it used to sit in the footer. The footer is anchored to the bottom
            of the rail, so a row added to it grew it upward: the footer's top
            edge and the bottom of this box moved 49 px, a layout shift the
            browser reports at 1280 px even with the What's new card off.
            Here the row takes the empty space between the list and the plan
            entry instead. This box is top-anchored, so the row grows
            downward into room that was already there, and the plan entry
            below it is `mt-auto`, bottom-anchored, so it gives up that
            room instead of being pushed. The two late rows sit at opposite
            ends of the same free space, so neither arriving first moves the
            other. The cost is a window so short that the list has no free
            space left: there the rail scrolls, as it already does for the
            plan entry. */}
        {session.account?.role === 'admin' && (
          <SidebarGroup data-nav-entry="admin" className="px-3 pb-3 pt-0">
            <SidebarSeparator className="mx-0 mb-3" />
            <SidebarMenu>
              <NavigationRow item={adminNavigationItem} isActive={adminActiveHref === adminNavigationItem.to} />
            </SidebarMenu>
          </SidebarGroup>
        )}
        {/* THE PLAN ENTRY, AT THE FOOT OF THE LIST, directly above the rule
            over Settings (M250). It is known only after the session and a
            fresh handshake, so it arrives after the first paint, and it must
            not move anything when it does. This group is the LAST child of a
            box whose height the rail fixes, pushed down by `mt-auto` into
            space that was empty: the list above keeps its place, and the
            footer below is a different box that never learns of it. Put in
            the footer instead, it grew the footer upward, and the footer's
            own top edge moving is a layout shift the browser reports. */}
        {showsPlanEntry && (
          <SidebarGroup data-nav-entry="plan" className="mt-auto px-3 pb-3 pt-0">
            <SidebarMenu>
              <NavigationRow item={planNavigationItem} isActive={activeHref === planNavigationItem.to} />
            </SidebarMenu>
          </SidebarGroup>
        )}
      </SidebarContent>
      {/* Settings is configuration, not a destination you visit daily, so it
          sits below a rule at the bottom of the rail rather than as a sixth
          equal row. On a phone it is in the avatar menu, and a row at the top
          of the More sheet (M259).

          ONE BLOCK, TWO QUIET LINES UNDER IT: the two links, then the build,
          each 32 px high and starting under the icon of the row above. */}
      <SidebarFooter className="gap-0 px-3 pb-2 pt-0">
        <SidebarSeparator className="mx-0 mb-3" />
        <SidebarMenu>
          {footerNavigationItems.map((item) => (
            <NavigationRow key={item.to} item={item} isActive={activeHref === item.to} />
          ))}
        </SidebarMenu>
        <SidebarProjectLinks />
        {/* Which build this is, readable without navigating. Hidden on the
            collapsed icon rail, where there is no room for a version string and
            the whole row would render as unreadable clipped text. */}
        <div className="flex h-8 items-center px-2 group-data-[collapsible=icon]:hidden">
          <AppBuildStamp className="whitespace-nowrap" />
        </div>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/**
 * avatar-menu.tsx — the header's top-right control, at every breakpoint.
 *
 * An OPEN instance has no account to put in a menu (AGENTS.md), so this is not
 * an account menu there: it is about the DEVICE. It answers "whose diary is this,
 * is it safe, and how does it look" without leaving the page. The label at the
 * top names the device, or the signed-in account by its display name (the
 * button says the same, `resolveAvatarLabel` in `app/lib/avatar-name.ts`),
 * the theme row switches appearance in place, and the
 * foot carries the ACCOUNT STRIP (`avatar-account-strip.tsx`), which is where
 * the email, the sync state and the allowance all live now.
 *
 * THE LANGUAGE STRIP THAT USED TO SIT UNDER THE THEME (M230) IS GONE (M257).
 * The operator's own words, from a phone screenshot of the German menu: it
 * "can safely be put into another setting section, no need to put that into
 * the overlay right away". The language choice now lives only on
 * `/settings/preferences`, which already offered it through the same
 * `selectLanguage` mechanism.
 *
 * THAT PREMISE IS NOW CONDITIONAL (M201). `INSTANCE_MODE=managed` gives an
 * instance accounts, and on one of those this menu is the menu a person
 * already uses to leave, so the absence of a sign-out sent them three
 * navigations deep into the Danger Zone of `/settings/account` to find one.
 * The device-only reading still holds wherever the policy says so, and the
 * question to ask is `useInstancePolicy()`, never the mode name; see
 * `app/config/instance-policy.ts`.
 *
 * So the menu now carries an ACCOUNT DOOR, and there are four states of it,
 * decided in `resolveAvatarMenuDoor` rather than by `&&`s in the JSX below:
 * signed in (the way out), signed out on an instance that requires an account
 * (the way in), signed out on an open instance with a core server (also the
 * way in), and no core server at all (nothing). The "make one" row was the
 * only one that ever existed, and it was shown in every case: a managed
 * instance offered "Create account" to somebody who cannot create one,
 * because accounts there come from an invitation an administrator sends. That
 * is the same false promise the public header carried, and
 * `resolveAvatarMenuDoor` documents why `requiresAccount` and "is sync
 * configured" are not the same question.
 *
 * M215 SPEC 02 CUT THE MENU DOWN AGAIN. Two mid-menu rows both read as
 * "account" and both went to `/settings/account`: the sync row and the
 * "Create account" row. Both are gone. One row opens `/settings`, one strip
 * at the foot opens `/settings/account`, and that is the whole account
 * surface here.
 *
 * Why a menu and not the plain `/settings` link it briefly was: sync status and
 * the theme both belong in the chrome. Sync is the only thing in the app whose
 * health a user might want to check at a glance, and the theme is the one
 * preference people flip mid-task (a bright room, a dark bedroom) — making
 * either a two-navigation trip through the settings hub is why they went
 * unnoticed. Everything else stays in the hub, which remains the map: exactly
 * one plain "Settings" shortcut leads there.
 *
 * The nav surfaces each have one job (see `app-sidebar.tsx`'s catalog comment):
 * the phone's bar and its More sheet = the pages, the sidebar = the whole map,
 * and this = the device, its state, and its configuration.
 *
 * M258 GAVE IT THE CONFIGURATION ROWS. The phone's navigation drawer ended
 * with Settings, Plan and Administration, and the operator found Settings
 * "closest to the thumb" odd. With the drawer gone, those three live here on a
 * phone, and only here: the More sheet carries pages, not configuration. They
 * are catalog items (`footerNavigationItems`, `planNavigationItem`,
 * `adminNavigationItem`), so this menu and the sidebar draw one label and one
 * address for each, and they appear on the same rules the sidebar uses: Plan
 * by the shell's `usePlanNavigationEntry`, Administration by the session's
 * `admin` role. Settings is there on every instance, open ones included,
 * where this is the device menu.
 */
import { useState } from 'react';
import { Link } from '#app/components/link';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';

import { Avatar, AvatarFallback } from './ui/avatar';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { THEME_OPTIONS, useThemePreference, type Theme } from './theme-selector';
import { AvatarAccountStrip } from './avatar-account-strip';
import { useSyncSession } from './sync-status';
import { useAvatarLabel } from '#app/hooks/use-avatar-label';
import { useInstancePolicy, useSyncServerUrl } from '#app/hooks/use-public-config';
import { resolveAvatarMenuDoor, type AvatarMenuDoor } from '#app/lib/sync/sync-menu-state';
import { openSignOutDialog } from '#app/lib/sync/sign-out-progress';
import { adminNavigationItem, footerNavigationItems, planNavigationItem, type NavigationItem } from './app-sidebar';
import { cn } from '#app/lib/utils';

/** Narrows Radix's `string` callback value back to a theme. */
function isTheme(value: string): value is Theme {
  return THEME_OPTIONS.some((option) => option.value === value);
}

/**
 * The account door: the rows the menu offers about the account, if any
 * (M201 spec 02 and 03).
 *
 * ONE ROW NOW, or none. It used to be two whenever an open instance let
 * anybody make an account: "Sign in", then "Create account" pointing at
 * `/settings/account`. M215 spec 02 folded the second into the footer strip,
 * which opens that same page and says why somebody would go there. Signing in
 * stays a row of its own because `/sign-in` is a different destination.
 *
 * Which state applies comes from `resolveAvatarMenuDoor`, so it stays a tested
 * decision rather than a chain of conditions in this file. Each row is a plain
 * menu item, none is styled as a danger action, and the sign-out one is the
 * whole reason this component exists.
 *
 * Exported for `tests/unit/avatar-menu-door.test.ts`, which renders it.
 */
export function AccountDoor({ door }: { door: AvatarMenuDoor }) {
  if (door === 'none') return null;
  if (door === 'sign-out') return <SignOutRow />;

  // BOTH signed-out doors render the same ONE row now. Creating an account
  // used to be a second row here, pointing at `/settings/account`; M215 spec
  // 02 folded that job into the footer strip, which already opens that page
  // and now also says WHY somebody would go there ("Abgemeldet"). The
  // distinction the resolver draws still matters to the rest of the app, so
  // the door type is unchanged and only this file stopped drawing two rows.
  return <SignInRow />;
}

/**
 * The way out, which opens the shared confirm dialog `/settings/account` also
 * opens. The dialog is not rendered here: it is mounted once in `root.tsx`, so
 * it survives the session this row disappears with. Focus is the dialog's
 * business too: when it closes, focus goes back to the avatar button this row's
 * menu was opened from (`returnFocusAfterSignOutDialog`), and the menu itself
 * needs no guard to keep out of the dialog's way.
 */
function SignOutRow() {
  const { t } = useTranslation();

  return (
    <DropdownMenuItem onSelect={() => openSignOutDialog()} className="cursor-pointer py-2">
      <BrandIcon name="log-out" className="h-4 w-4 shrink-0" />
      <span>{t('signOut.menuItem')}</span>
    </DropdownMenuItem>
  );
}

/** The way back in, on every instance that has accounts at all. */
function SignInRow() {
  const { t } = useTranslation();

  return (
    <DropdownMenuItem asChild className="cursor-pointer py-2">
      <Link to="/sign-in">
        <BrandIcon name="log-in" className="h-4 w-4 shrink-0" />
        <span>{t('signIn.title')}</span>
      </Link>
    </DropdownMenuItem>
  );
}

/** One configuration row: a catalog destination, drawn as a menu item. */
function NavigationMenuRow({ item }: { item: NavigationItem }) {
  const { t } = useTranslation();

  return (
    <DropdownMenuItem asChild className="cursor-pointer py-2">
      <Link to={item.to}>
        <BrandIcon name={item.icon} className="h-4 w-4 shrink-0" />
        <span>{t(item.labelKey)}</span>
      </Link>
    </DropdownMenuItem>
  );
}

/** Which configuration rows the menu draws, besides Settings, which it always draws. */
export interface AvatarNavigationRowsProps {
  /** The plan entry, on the shell's `usePlanNavigationEntry` answer. */
  showsPlan: boolean;
  /** The administrator entry, for an account whose role is `admin`. */
  isAdmin: boolean;
}

/**
 * The configuration rows (M258): Administration, Plan and Settings, in the
 * sidebar's order, with Plan directly above Settings as the owner asked for it
 * (M250).
 *
 * Exported for `tests/unit/avatar-menu-door.test.ts`, which renders it.
 */
export function AvatarNavigationRows({ showsPlan, isAdmin }: AvatarNavigationRowsProps) {
  return (
    <>
      {isAdmin && <NavigationMenuRow item={adminNavigationItem} />}
      {showsPlan && <NavigationMenuRow item={planNavigationItem} />}
      {footerNavigationItems.map((item) => (
        <NavigationMenuRow key={item.to} item={item} />
      ))}
    </>
  );
}

/**
 * The theme choice as a segmented row at the foot of the menu.
 *
 * KEYBOARD: these are real Radix `RadioItem`s, so the group keeps menu
 * semantics — Radix's roving focus walks items in DOM order with Up/Down
 * whatever the visual layout, and Left/Right stay reserved for sub-menus. A
 * horizontal strip of plain `<button>`s would have looked identical and been
 * unreachable by keyboard, which is why the layout here is CSS only and the
 * elements are unchanged.
 *
 * `preventDefault` on select is what keeps the menu OPEN: switching theme is
 * something you do to LOOK at the page behind the menu, and closing on each
 * try makes comparing light and dark a three-click loop.
 */
function ThemeRow() {
  const { t } = useTranslation();
  const { theme, hydrated, selectTheme } = useThemePreference();

  return (
    <DropdownMenuRadioGroup
      // Before hydration nothing is marked selected — showing `system` as
      // active would be a guess, and a wrong one for most users.
      value={hydrated ? theme : ''}
      onValueChange={(value) => {
        if (isTheme(value)) selectTheme(value);
      }}
      className="flex gap-1 bg-muted/40 p-1"
    >
      {THEME_OPTIONS.map((option) => {
        return (
          <DropdownMenuRadioItem
            key={option.value}
            value={option.value}
            onSelect={(event) => event.preventDefault()}
            className={cn(
              // The primitive's first child is its absolutely-positioned dot
              // indicator; a segmented cell says "selected" with the whole
              // filled cell instead, so the dot — and the `pl-8` reserved for
              // it — go away.
              '[&>span:first-child]:hidden',
              'flex-1 cursor-pointer flex-col justify-center gap-1 py-2 pl-2 pr-2 text-[11px] font-medium',
              // The picked option is ink, never teal (DESIGN.md section 2).
              'text-muted-foreground data-[state=checked]:bg-foreground data-[state=checked]:text-background',
              'data-[state=checked]:focus:bg-foreground data-[state=checked]:focus:text-background',
            )}
          >
            <BrandIcon name={option.icon} className="h-4 w-4" />
            <span>{t(option.labelKey)}</span>
          </DropdownMenuRadioItem>
        );
      })}
    </DropdownMenuRadioGroup>
  );
}

export interface AvatarMenuProps {
  /** Whether the plan entry is drawn, decided once in the shell (`usePlanNavigationEntry`). */
  showsPlanEntry: boolean;
}

export function AvatarMenu({ showsPlanEntry }: AvatarMenuProps) {
  const { t } = useTranslation();
  const session = useSyncSession();
  const isAdmin = session.account?.role === 'admin';
  /**
   * The configuration rows as they stood when the menu OPENED. Plan arrives
   * after a session and a fresh handshake, and Administration after the
   * session, and either one arriving while the menu is open would push
   * Settings and the theme row down under the finger reaching for them. The
   * answer is read again at the next open, as the phone drawer did (M250).
   */
  const [rowsWhileOpen, setRowsWhileOpen] = useState<AvatarNavigationRowsProps>({
    showsPlan: false,
    isAdmin: false,
  });
  // `null` unless the operator set `CORE_URL`; on every other instance
  // the sync row vanishes entirely (AGENTS.md).
  const syncServerUrl = useSyncServerUrl();
  // `requiresAccount`, not the mode name: the question is whether a person
  // needs an account to use this instance at all, and a self-hoster who turned
  // sync on for themselves does not.
  const { requiresAccount } = useInstancePolicy();
  const door = resolveAvatarMenuDoor({
    hasSyncServer: syncServerUrl !== null,
    hasSession: session.account !== null,
    requiresAccount,
  });

  // THE ACCOUNT'S NAME, or "This device" (owner report, 2026-09-30). The
  // rules, the email cut and the silent reopening window, are
  // `resolveAvatarLabel`'s. The menu's own label says "This device" in that
  // window, as the door under it already treats it as signed out.
  const avatarLabel = useAvatarLabel();
  const menuLabel = avatarLabel.kind === 'name' ? avatarLabel.name : t('chrome.thisDevice');
  const buttonWords = avatarLabel.kind === 'pending' ? '' : menuLabel;
  const triggerLabel =
    avatarLabel.kind === 'name' ?
      t('chrome.accountMenuLabel', { name: avatarLabel.name })
    : t('chrome.deviceMenuLabel');

  const onOpenChange = (isOpen: boolean): void => {
    if (isOpen) setRowsWhileOpen({ showsPlan: showsPlanEntry, isAdmin });
  };

  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        {/* Below `sm` the trigger shrinks to the avatar circle alone, so the
            aria-label carries the meaning regardless of whether the text
            shows. `pr-2 -mr-2` cancels the ghost button's default `px-4`
            right padding so this trigger sits the same visual distance from
            the header's right edge as the brand mark sits from the left
            edge. Otherwise the default size's
            16px right padding stacks on top of the header's own `px-4`.
            Right to left and reversed back, for the reason `app-wrapper.tsx`
            gives at the box around it. */}
        <Button
          variant="ghost"
          data-slot="avatar-menu-trigger"
          className="flex flex-row-reverse items-center gap-2 pr-2 -mr-2 [direction:rtl]"
          aria-label={triggerLabel}
        >
          {/* THE NAME'S BOX IS AS WIDE AS ITS WORDS, AND `w-40` UNTIL IT HAS
              THEM. It sits LEFT of the circle, whose place is fixed, so the
              words end beside the circle whatever their length. A box of one
              fixed width left a hole of 85 px between the fast chip and "This
              device". The account's name arrives after the header is drawn, on
              an instance with a core server only: until then the empty box
              holds the most a name may take, so its arrival can only give the
              page title room, never take it. Nothing visible stands left of the
              box in that time, because the fast chip waits for the name too
              (`FastChipSlot`). `max-w-40` and `truncate` end a long name in
              an ellipsis, and `h-5` keeps the empty box a box.

              NO NAME BETWEEN `md` AND `lg`: the sidebar leaves the header 464
              px there, and the page title needs them. The circle carries the
              name for a screen reader, and the menu says it first.

              `key` BECAUSE THE WORDS ARE NEW, NOT MOVED. Right-aligned text
              that is replaced in place starts at another x, and Chrome
              records that as a layout shift of the old text node, although
              nothing a person was reading moved: the old words are gone.
              A new node for new words (a rename, a sign-out on this page)
              is what the screen shows. `tests/e2e/avatar-shows-name.spec.ts`
              reads the box, the circle and the shift total across the
              session's arrival. */}
          <span
            key={buttonWords}
            data-slot="avatar-menu-name"
            className={cn(
              'hidden h-5 max-w-40 shrink-0 truncate text-right text-sm [direction:ltr] sm:block md:max-lg:hidden',
              avatarLabel.kind === 'pending' && 'w-40',
            )}
          >
            {buttonWords}
          </span>
          <Avatar data-slot="avatar-menu-circle" className="h-7 w-7">
            <AvatarFallback className="text-sm">
              <BrandIcon name="user" className="h-4 w-4" />
            </AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      {/* `md:mr-2` takes back the button's own `-mr-2`, so the menu ends on the
          frame's right edge, under the circle and in line with the cards. */}
      <DropdownMenuContent
        align="end"
        className="surface-menu w-64 md:mr-2 border-sidebar-border bg-sidebar text-sidebar-foreground shadow-lg"
      >
        {/* WHO THIS IS: the account's name, or the device when there is no
            name to show. The email used to sit under this label as well; the
            footer strip carries it now, and printing the same address twice
            in a 16rem menu is noise, not identity. */}
        <DropdownMenuLabel className="py-2">
          <span data-slot="avatar-menu-label" className="block truncate">
            {menuLabel}
          </span>
        </DropdownMenuLabel>

        <AccountDoor door={door} />

        <DropdownMenuSeparator />
        <AvatarNavigationRows showsPlan={rowsWhileOpen.showsPlan} isAdmin={rowsWhileOpen.isAdmin} />

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="py-1 text-xs font-medium text-muted-foreground">
          {t('preferences.theme.title')}
        </DropdownMenuLabel>
        <ThemeRow />

        {/* THE ACCOUNT, AT THE FOOT. Not a row among rows: one strip that
            names who is signed in, how sync is doing and what the allowance
            is, and opens `/settings/account` when tapped. It renders nothing
            at all on an instance with no core server. */}
        <AvatarAccountStrip />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

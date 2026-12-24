import { ProgressBar } from './progress-bar';
import * as React from 'react';
import { Link } from '#app/components/link';
import { Trans, useTranslation } from 'react-i18next';
import { APP_NAME, PROJECT_SITE_HOST, REPO_LICENSE_URL, REPO_URL } from '#app/lib/brand';
import { BUILD, formatBuildLabel } from '#app/lib/build-info';
import { BuildStamp } from '#app/components/build-stamp';
import { Wordmark } from '#app/components/wordmark';
import { cn } from '#app/lib/utils';
import { useHasLegalPages, useInstancePolicy } from '#app/hooks/use-public-config';
import { AccountDoor } from '#app/components/account-door';
import { Button } from './ui/button';
import { HeaderStatus } from './header-status';
import { useProjectSiteUrl } from '#app/hooks/use-project-site-url';

/**
 * One footer destination's classes.
 *
 * The six links were 20px tall on a 28px pitch, a row of words where a mis-tap
 * opens the wrong document (SET-13). `min-h-11` turns each one into a 44px
 * target without changing a word, a colour or the layout around them; the grid
 * blockifies the `inline-flex`, so each link fills its own column and a finger
 * landing anywhere on that column hits the link it can read. `md:min-h-0`
 * leaves the pointer row the 20px band it has always been.
 */
const FOOTER_LINK_CLASS = 'inline-flex min-h-11 items-center transition-colors hover:text-foreground md:min-h-0';

/**
 * The chrome every public page wears: header, content, footer.
 *
 * ── One container, three places ──────────────────────────────────────────
 *
 * The header used to be full-bleed (`px-4` straight on the `<header>`) while
 * the content sat in a centred `max-w-3xl` container. On anything wider than
 * the container that put the wordmark hard against the viewport edge and the
 * first word of the page several hundred pixels to its right — two left edges
 * on one screen. The width is now computed ONCE here and applied to all three
 * regions, so the logo, the page and the footer share a single left edge at
 * every breakpoint.
 *
 * ── `wide` ───────────────────────────────────────────────────────────────
 *
 * `max-w-3xl` is DESIGN.md §5's page container, and it is right for the app's
 * focused single-column pages and for the legal pages, which are prose. The
 * LANDING page is not prose: it is a hero screenshot, a three-column step row
 * and a two-column feature grid, all of which were being squeezed into a
 * reading measure. `wide` swaps the container to `max-w-5xl` for that one
 * route. Hero COPY still caps itself at a reading measure inside it — a wide
 * container is not permission to set a 1024px-long sentence.
 *
 * ── `showDoors` ──────────────────────────────────────────────────────────
 *
 * The account door on a managed `/` (`routes/account-door-page.tsx`) draws the
 * doors the handshake allows in the page itself, so the header's pair would be
 * the same doors twice on one screen. That page passes `false`, and it is the
 * only caller that does: every other public page keeps its header doors.
 */
export default function PublicWrapper({
  children,
  showLogo = true,
  showDoors = true,
  wide = false,
}: {
  children: React.ReactNode;
  showLogo?: boolean;
  /** `false` on the managed account door only, which draws its doors in the page. See the component doc. */
  showDoors?: boolean;
  /** The landing route only — see the component doc. */
  wide?: boolean;
}) {
  const { t } = useTranslation();
  const { headerOffersSignIn, serverHoldsTheDiary, frontDoorIsTheAccountDoor } = useInstancePolicy();
  const hasLegalPages = useHasLegalPages();
  const projectSiteHref = useProjectSiteUrl('/');
  const container = cn('container mx-auto w-full px-4', wide ? 'max-w-5xl' : 'max-w-3xl');

  return (
    // `overflow-x-clip` rather than `overflow-x-hidden`: it clips a decorative
    // overhang without making this element a scroll container, so `position:
    // sticky` inside a page still works. This is the LAYOUT-level guard; the
    // section that actually overhangs (the landing hero's backdrop) clips
    // itself too, so a stray horizontal scrollbar can't come back by a route
    // forgetting one of them.
    <div className="flex min-h-screen flex-col overflow-x-clip pt-16">
      <ProgressBar />
      {/* `bg-background/98 backdrop-blur-md`, up from `/80 backdrop-blur-sm`.
          At 80% a 36px section heading scrolling under this bar stayed legible
          THROUGH it — two overlapping texts, the page's and the header's, for
          the length of the scroll. The blur is kept (it is what makes the bar
          feel like glass rather than a slab) and only the veil is thickened,
          which is the part that was doing the hiding. Pages also carry
          `scroll-mt-*` on their sections so an anchored heading lands below
          this 64px band rather than under it. */}
      <header className="fixed left-0 right-0 top-0 z-50 h-16 border-b bg-background/98 backdrop-blur-md">
        <div className={cn(container, 'flex h-full items-center justify-between')}>
          {/* The wordmark's box is also this chrome's NOTIFICATION SLOT, the
              same trade `app-wrapper.tsx`'s header makes with its title block.
              A public page had no host at all before this, so anything it
              published went nowhere (see `#app/lib/status`). While a message is
              up it takes this box and the logo steps aside for those seconds;
              `min-w-0 flex-1` lets the row truncate inside the box instead of
              growing it, and the controls opposite are `shrink-0`, so the
              sign-in door does not move by a pixel and the bar stays `h-16`. */}
          <div className="flex min-w-0 flex-1 items-center">
            <HeaderStatus>
              {/* ON A PHONE, THE WORD STEPS ASIDE WHEN TWO CONTROLS NEED THE
                  ROOM (M250/09). The managed header carries two, and at their
                  natural widths the row needs 396 px in English and 468 px in
                  Spanish, so on a 360 or 390 px phone the word was squeezed
                  and painted over the access button. `max-sm:sr-only` keeps
                  the word as the link's name for a screen reader and draws
                  the mark alone; from `sm` up nothing changes. The open
                  header has one control and fits, so it keeps the word.
                  `tests/e2e/landing-fits-a-phone.spec.ts` is the guard. */}
              {showLogo && (
                <a href="/" className="flex items-center gap-3 font-medium transition-opacity hover:opacity-80">
                  <img src="/icons/icon-192.png?v=2" alt="" className="h-6 w-6" />
                  <Wordmark
                    besideMark
                    className={cn('text-lg text-foreground', headerOffersSignIn && 'max-sm:sr-only')}
                  />
                </a>
              )}
            </HeaderStatus>
          </div>
          {/* Was an account menu / "Log in" button. M128 spec 03 deleted it
            because this app had no accounts at all, and the one thing a
            visitor on a public page wants from this corner is the way INTO the
            tracker, so that is what it became.

            THAT PREMISE IS NOW CONDITIONAL (M201). `INSTANCE_MODE=managed`
            gives an instance accounts, and on one of those the deletion is
            wrong: the corner offers a button that silently redirects to
            `/welcome` and the page never says the words "sign in". The
            decision above still holds wherever `headerOffersSignIn` is false,
            which is every open instance and the self-host default. The
            question is `useInstancePolicy().headerOffersSignIn`, never the
            mode name; see `app/config/instance-policy.ts`.

            What that conditional buys, in this corner (M201 spec 03): a
            sign-in link where the button used to redirect, and beside it the
            answer for a visitor holding no invite. Neither one renders on an
            open instance, where there is nothing to sign in to and the offer
            would be the mirror image of the same fault. */}
          {/* The door page draws these two doors in the page itself (`showDoors`). */}
          {showDoors && (
            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              {/* The source icon left this corner in M201/03. It was the SECOND
                  copy of a link the footer already carries as a labelled word,
                  and the row is one 16px band: on a managed instance the space
                  is spent on the two controls a visitor actually needs, and an
                  open instance keeps the one it always had. The footer's Source
                  link is untouched and is now the only one on the page. */}
              {/* "Sign up" on an open instance, the invite-only dialog on any
                  other (M253/02). `AccountDoor` reads the handshake and draws
                  nothing until it has answered. */}
              {headerOffersSignIn && <AccountDoor />}
              {/* `md:h-10` keeps the pointer-sized box this corner has always
                  drawn. The phone height comes from the `sm` size itself now
                  (44px below `md`), which is what the hand-written `h-10` here
                  used to be for and was quietly capping at 40.

                  The destination changes WITH the label, the same trade the
                  landing page's mid-page call to action already made: on a
                  managed instance `/dashboard` bounces to `/welcome`, so a button
                  named for a destination is a redirect wearing that name. Naming
                  the real door is what makes the label true. */}
              {/* `px-3` below `sm`, the size's own padding: with the word gone
                  the managed row still needs 362 px in Spanish at `px-4`, two
                  more than a 360 px phone has. */}
              <Button asChild variant="outline" size="sm" className="px-3 sm:px-4 md:h-10">
                <Link to={headerOffersSignIn ? '/sign-in' : '/dashboard'}>
                  {headerOffersSignIn ? t('chrome.signIn') : t('chrome.openTracker')}
                </Link>
              </Button>
            </div>
          )}
        </div>
      </header>
      {/* The page's one landmark for its main content. Every public route gets
          it from here rather than remembering to emit its own. */}
      <main className={cn(container, 'flex-1 py-12 md:py-16')}>{children}</main>
      <footer className="border-t bg-background/80 backdrop-blur-sm">
        <div
          className={cn(
            container,
            'flex flex-col items-center justify-between gap-4 py-6 text-sm text-muted-foreground sm:flex-row sm:gap-6',
          )}
        >
          {/* Attribution + the promise about the diary as ONE sentence, one
              catalog entry: the "by X" clause and the tagline sit either side
              of a comma in English and in German, and a translator needs the
              whole line to reorder it. `<Trans>` carries the inline link so
              the anchor can move within the sentence per language; the domain
              itself is a proper noun and stays untranslated.

              THE PROMISE FOLLOWS THE MODE (M196/02). The open tagline ends "a
              food tracker that stays on your device", which is false on an
              instance whose account keeps an encrypted copy on the operator's
              server, and this line is on EVERY public page. The managed twin
              claims what is still true there, that only this person can read
              it. The question is `serverHoldsTheDiary`, never the mode name;
              see `app/config/instance-policy.ts`.

              A plain do-follow anchor on purpose — this is a real credit to
              the project openplate came out of, not a paid or untrusted link,
              so there is no `rel="nofollow"` here. `noopener` still applies
              because it opens in a new tab. */}
          <span className="text-center sm:text-left">
            <Trans
              i18nKey={serverHoldsTheDiary ? 'chrome.footerTaglineManaged' : 'chrome.footerTagline'}
              values={{ appName: APP_NAME }}
              components={{
                lcc: (
                  <a
                    href="https://lowcarbcheck.org"
                    target="_blank"
                    rel="noopener"
                    className="font-medium underline underline-offset-4 transition-colors hover:text-foreground"
                  >
                    {/* `<Trans>` replaces this with the linked run from the
                        catalog entry; it is the fallback if the key is missing. */}
                    lowcarbcheck.org
                  </a>
                ),
              }}
            />
          </span>
          {/* Five links. `flex-wrap` used to break them 4 + 1, leaving one word
              orphaned on its own line under a full row — so on a phone they are
              an explicit TWO-COLUMN grid (a deliberate short column, not a
              stray), and from `sm` up a right-aligned row. Labels are one word
              each where they can be: the long forms ("Source code", "MIT
              licence") stay on the `title`, where there is room for them.

              THE ROW WRAPS from `sm` up (M266 design, step 2). It was
              `flex-nowrap` while it held five links; with the three app links,
              the five legal ones and the two statutory labels it needs about
              700 px in German, the container gives it 736 px minus the
              tagline, and a flex item that cannot wrap cannot shrink. So from
              640 px to about 1000 px the row ran past the screen and the outer
              `overflow-x-clip` cut off the imprint and both statutory buttons
              (measured 2026-09-29, `tests/e2e/managed-way-back.spec.ts`). A
              wrapping row shrinks beside the tagline and breaks onto a second
              line instead, still right-aligned. */}
          <nav className="grid w-full grid-cols-2 gap-x-5 gap-y-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:justify-end">
            {/* THE WAY BACK TO THE PROJECT SITE (M266 design, step 2), in the
                reader's language, where the front page is the account door.
                The pitch left that `/` for openplate.de, so every public page
                of such an instance says where it went; a reader who came for
                the imprint had no way home. An open instance's landing is the
                whole pitch, and a self-hoster's instance is nobody's
                storefront, so it draws none. The label is the site's own
                name, a proper noun, so it has no catalog entry. On a phone it
                takes the grid's first row alone, which keeps the eight links
                under it in even pairs. Same tab: it is home, not a detour. */}
            {frontDoorIsTheAccountDoor && (
              <a
                href={projectSiteHref}
                data-slot="footer-project-site"
                className={cn(FOOTER_LINK_CLASS, 'col-span-2 sm:col-span-1')}
              >
                {PROJECT_SITE_HOST}
              </a>
            )}
            {/* Provenance, where a reader looks for it: the repository as a
                real labelled link, and the licence next to it. Both are plain
                external anchors (not the in-app `Link`) and both stay muted
                like the rest of this row. */}
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener"
              title={t('chrome.source')}
              className={FOOTER_LINK_CLASS}
            >
              {t('chrome.sourceShort')}
            </a>
            <a
              href={REPO_LICENSE_URL}
              target="_blank"
              rel="noopener"
              title={t('chrome.licence')}
              className={FOOTER_LINK_CLASS}
            >
              {t('chrome.licenceShort')}
            </a>
            {/* The theme and language controls left the header (M129/05) and
                now live in Preferences — this is how a visitor who never
                signs in still reaches them. */}
            <Link to="/settings/preferences" className={FOOTER_LINK_CLASS}>
              {t('chrome.preferences')}
            </Link>
            {/* THE FIVE LEGAL LINKS, drawn only where the mounted content
                folder has the pages (M246, `useHasLegalPages`). With no
                `CONTENT_DIR` each of them would be a 404, so the row keeps
                its three app links and nothing else. */}
            {hasLegalPages && (
              <>
                <Link to="/privacy" className={FOOTER_LINK_CLASS}>
                  {t('chrome.privacy')}
                </Link>
                <Link to="/terms" className={FOOTER_LINK_CLASS}>
                  {t('chrome.terms')}
                </Link>
                {/* Section 5 DDG requires the imprint to be reachable from every
                    page ("leicht erkennbar, unmittelbar erreichbar"), so it belongs
                    in the footer rather than only at a known URL. */}
                <Link to="/imprint" className={FOOTER_LINK_CLASS}>
                  {t('chrome.imprint')}
                </Link>
                {/* § 312k BGB (M214/09): the cancellation button, reachable
                    without signing in, carrying nothing else on it. Absatz 6
                    makes a missing button the more expensive outcome, it voids
                    the notice-period term for every customer who cannot find
                    one. */}
                <Link to="/kuendigung" className={FOOTER_LINK_CLASS}>
                  {t('chrome.cancelContract')}
                </Link>
                {/* § 356a BGB (M214/09): the electronic withdrawal function, set
                    apart as a bordered pill so it reads as its own control
                    rather than an eighth word in this row. A plain outline, not
                    a thick left border. */}
                <Link
                  to="/widerrufen"
                  className={cn(FOOTER_LINK_CLASS, 'border border-border px-3 md:min-h-0 md:py-0.5')}
                >
                  {t('chrome.withdrawContract')}
                </Link>
              </>
            )}
          </nav>
        </div>
        {/* The build, on the public chrome too: a visitor reporting something
            from the landing page or the privacy text can name the build without
            opening the tracker.

            A SECOND ROW rather than a third item in the row above. That row is a
            `justify-between` pair whose two halves are tuned against each other
            (see the five-link note), and a third child would redistribute both.
            This is also the correct reading order: the version is the least
            important thing in the footer.

            No update marker here, deliberately. The public pages are read by
            people who may never open the tracker, and an update prompt on a
            marketing page is addressed to nobody. */}
        <div className={cn(container, 'flex justify-center pb-6 sm:justify-end')}>
          <BuildStamp label={formatBuildLabel(BUILD)} hasUpdate={false} />
        </div>
      </footer>
    </div>
  );
}

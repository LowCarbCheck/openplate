import { type RouteConfig, route, layout, index } from '@react-router/dev/routes';

/**
 * The whole route tree, accountless (M128 spec 03). There is no login,
 * registration, session, or superadmin route left in this app: the tracker is
 * device-local and every visitor gets the full product on first load. Accounts
 * moved out entirely, the standalone `openplate-core` service owns identity
 * for the optional E2EE-sync feature and is reached directly at its own origin
 * (M128 spec 04), never through this server.
 */
export default [
  // =============================================================================
  // Top-level routes (outside every layout)
  // =============================================================================
  route('/healthcheck', 'routes/healthcheck.ts'),
  // Wave 1 public zero-account Streamable HTTP MCP endpoint (M7 Spec 04).
  route('/api/mcp', 'routes/api.mcp.ts'),

  // PWA share target server fallback: when the service worker isn't active yet,
  // a shared photo POSTs here and gets bounced into the photo flow (`/add/photo`).
  // Top-level so it isn't gated by the personal-chrome layout.
  route('/share-target', 'routes/share-target.ts'),

  // OpenRouter OAuth PKCE callback (M127/02), CLIENT-ONLY (no loader/action;
  // see the route file's header doc). Top-level, outside every layout, so it
  // never depends on a layout loader that doesn't apply to it.
  route('/oauth/openrouter/callback', 'routes/oauth.openrouter.callback.tsx'),

  // ONE join link (M181/05, narrowed to one service in M192): where an invite
  // lands. CLIENT-ONLY for the same reason the OAuth callback is, no invite
  // may reach this server, and top-level so it depends on no layout loader
  // and no onboarding gate: someone arriving from an invite may never have
  // opened this app before. The token rides in the URL FRAGMENT, which no
  // browser sends anywhere, so there is nothing here a loader could read even
  // if one existed.
  route('/join', 'routes/join.tsx'),

  // Clinician onboarding: where a clinician's connect link lands (M160/08).
  // CLIENT-ONLY and top-level for the same two reasons as `/join` above,
  // plus a third that is specific to it, the payload rides in the URL
  // FRAGMENT, which no browser sends to any server, so there is nothing a
  // loader here could read. `openplate-core` ADR-0002 prohibition 1: the
  // server never stores, serves or endorses a share public key.
  route('/connect-clinician', 'routes/connect-clinician.tsx'),

  // Joining a study: where a study's join link lands (M163/02). Same shape as
  // `/connect-clinician` and for the same reason, the study's contribution
  // key rides in the URL FRAGMENT, so no loader could read it and no server
  // ever sees it. `openplate-core` ADR-0003: the fingerprint that authenticates
  // that key is typed from the study's printed consent document, never shown.
  route('/join-study', 'routes/join-study.tsx'),

  // The study console (M163/03): the RESEARCHER's side. CLIENT-ONLY and top
  // level for the same reasons `/join-study` is, plus one that is its own ,
  // this screen signs into the STUDY's account, not this device's, and the
  // study's private key is unwrapped in the browser. It sits outside
  // `_personal` deliberately: that layout runs the onboarding gate and mounts
  // the diary's `SyncController`, and a researcher opening the console may
  // have no diary here at all. See `.adr/0008-the-study-console-lives-in-openplate.md`.
  route('/study', 'routes/study._index.tsx'),

  // The first screen on a device that holds nothing (M183 spec 02): "Start" or
  // "I already have an account". TOP-LEVEL and client-only, and it has to be ,
  // `_personal.tsx`'s onboarding gate is what redirects here, so a route nested
  // inside that layout would be redirected away from itself in a loop. Exactly
  // the position `/recover` is in below, for exactly the same reason. The
  // device hint it reads (the remembered sign-in name) lives in the browser,
  // so there is nothing here for a loader to do either.
  route('/welcome', 'routes/welcome.tsx'),

  // The door back in for somebody who already has an account (M183 spec 03):
  // email, password, and a link to `/forgot`. TOP-LEVEL and client-only for
  // the same two reasons `/welcome` above is, `_personal.tsx`'s gate
  // redirects here, so nesting it inside that layout would redirect it away
  // from itself in a loop, and everything it touches (the remembered address,
  // the password, the pulled diary) belongs to the browser and to the sync
  // service's own origin, never to this server.
  route('/sign-in', 'routes/sign-in.tsx'),

  // "I have forgotten my password" (M192/05). One field, and one answer
  // whether or not the address has an account, the service returns `202`
  // either way so that this form cannot be used to ask whether somebody is a
  // member of the organization, and the screen has to match. Top-level and
  // client-only for the same reasons `/sign-in` is.
  route('/forgot', 'routes/forgot.tsx'),

  // "Sign up" on an instance with open sign-up (M253/02). One field, one
  // letter, and one answer whatever is true about the address. Top-level and
  // client-only for the same reasons `/forgot` is; on an invite-only instance
  // it says so and links back to sign in.
  route('/sign-up', 'routes/sign-up.tsx'),

  // Where the mailed reset link lands (M192/05). The token rides in the URL
  // FRAGMENT, which no browser sends to any server, so there is nothing here a
  // loader could read even if one existed, the same rule `/join` follows, and
  // the same `join-link.ts` grammar reads both.
  route('/reset', 'routes/reset.tsx'),

  // Local-data recovery (M123 spec 01): where `_personal.tsx`'s gate sends a
  // device whose store has been wiped but whose `firstDataAt` marker survives.
  // TOP-LEVEL and client-only, it must sit outside `_personal`, whose gate is
  // what redirects here, and the backup file it reads never leaves the browser.
  route('/recover', 'routes/recover.tsx'),

  // A temporary review page for component variants (dev only). Its
  // `clientLoader` answers 404 in a production build, and it is top-level so it
  // depends on no layout loader and no onboarding gate.
  route('/dev/playground', 'routes/dev.playground.tsx'),

  // Legacy path redirects (the /log → /diary and /log/plate → /add/photo
  // rename, /profile → /settings once the profile card-hub became the
  // settings hub, and the /add, /scan, /describe → /add/* hub nesting,
  // ADR-0019). /scan and /describe forward their query string: /scan?shared=1
  // in particular is the PWA share target's landing address, and an installed
  // app keeps running its old service worker (and so keeps sending that exact
  // URL) until it next updates.
  route('/log', 'routes/redirects/legacy-log.tsx'),
  route('/log/plate', 'routes/redirects/legacy-log-plate.tsx'),
  route('/profile', 'routes/redirects/legacy-profile.tsx'),
  route('/scan', 'routes/redirects/legacy-scan.tsx'),
  route('/describe', 'routes/redirects/legacy-describe.tsx'),

  // =============================================================================
  // Public chrome (landing, legal, onboarding)
  // =============================================================================
  layout('routes/_public.tsx', { id: '_public' }, [
    index('routes/index.tsx'),

    // THE CONTENT PAGES (M246). Every route from here to `/widerrufen/bestaetigt`
    // reads its text from the mounted content folder, `<CONTENT_DIR>/<lang>/<slug>.md`,
    // in its loader (`#app/lib/content`, `docs/content.md`). None of the prose is in
    // this repository. With `CONTENT_DIR` unset each one answers 404 and no link
    // to them is drawn; a file that breaks the format answers 503.
    route('/terms', 'routes/legal/terms.tsx'),
    route('/privacy', 'routes/legal/privacy.tsx'),
    // The website's own privacy text (openplate.de), served here so the site
    // itself carries no legal prose (M246 spec 05 links to it).
    route('/privacy/website', 'routes/legal/privacy-website.tsx'),
    // Section 5 DDG provider identification. Public and unauthenticated on
    // purpose, an imprint behind a login does not discharge the duty.
    route('/imprint', 'routes/legal/imprint.tsx'),

    // The statutory withdrawal instruction and model withdrawal form (Anlage 1
    // and Anlage 2 zu Artikel 246a § 1 Absatz 2 EGBGB). Always registered, not
    // gated on whether this deployment sells anything: the terms link here in
    // every copy a reader may have saved. Only a missing file makes it a 404.
    route('/withdrawal', 'routes/legal/withdrawal.tsx'),

    // The § 312k BGB cancellation button, `Verträge hier kündigen` (M214/09).
    // Always registered, not gated on `plans`, for the same reason
    // `/withdrawal` above is not: Absatz 6 makes the missing button the more
    // expensive outcome, it voids the notice-period term for every customer.
    route('/kuendigung', 'routes/legal/kuendigung.tsx'),
    route('/kuendigung/bestaetigt', 'routes/legal/kuendigung-bestaetigt.tsx'),

    // The § 356a BGB electronic withdrawal function, `Vertrag widerrufen`
    // (M214/09). Same no-gate rule as `/kuendigung` above, and it is the
    // function the `/withdrawal` page names.
    route('/widerrufen', 'routes/legal/widerrufen.tsx'),
    route('/widerrufen/bestaetigt', 'routes/legal/widerrufen-bestaetigt.tsx'),

    // Service-worker offline fallback: precached at install, served for failed
    // navigations. Always cacheable, never gated.
    route('/offline', 'routes/offline.tsx'),

    // Full-screen flow, no personal chrome (no sidebar/bottom-nav), writes
    // entirely to the on-device primary store.
    route('/onboarding', 'routes/onboarding.tsx'),

    // WHAT USED TO BE HERE: `/reset-passphrase` and `/verify-email`, the two
    // landing pages for the core server's emails (M128 spec 04). M181 deleted
    // the mailer, both endpoints and both routes, an account is a handle plus
    // a passphrase, and a lost passphrase is recovered on `/settings/sync`
    // with the recovery code the user already holds.

    // Catch-all: unmatched URLs get 404 inside the layout
    route('*', 'routes/$.tsx'),
  ]),

  // =============================================================================
  // Personal food tracker, the app itself. No middleware and no session: every
  // visitor is this device's owner (M128 spec 03).
  // =============================================================================
  layout('routes/_personal.tsx', { id: '_personal' }, [
    // The app home (M134): a glance at today plus the shortcuts into the
    // logging loop. `/diary` remains today's DETAIL; `/trends` remains the
    // history. This route composes both from existing models and owns no
    // data of its own.
    route('/dashboard', 'routes/dashboard.tsx'),
    // The morning catch-up (M223 spec 02). The words a push notification
    // carries, rendered in the app: both come out of `#app/models/catch-up`,
    // so a tap can never land on a page that says something else. Client-only
    // like every tracker surface.
    route('/catch-up', 'routes/catch-up.tsx'),
    route('/diary', 'routes/diary.tsx'),
    route('/diary/entry/:id', 'routes/diary.entry.$id.tsx'),
    // The intake hub (ADR-0019): three sibling screens for the three real ways
    // a food reaches the diary, nested under one address. The layout renders
    // only an `<Outlet/>`; there is no hub SCREEN, the bar's raised plus and
    // the add sheet its tap opens already serve that purpose.
    route('/add', 'routes/add.tsx', [
      // Bare `/add` redirects to `/add/search`, the single most used of the
      // three, so the tree has no anonymous "the parent" slot.
      index('routes/add._index.tsx'),
      // The database search, the portion step and manual entry. This is what
      // `/add` used to be, whole.
      route('search', 'routes/add.search.tsx'),
      // The meal composer (M203): a message box, and nothing else. `search`
      // above is the database SEARCH, and the two are different screens on
      // purpose: the launcher's "Type" and "Speak" rows used to open the
      // search form, which handed somebody who wanted to write a sentence a
      // field that wants one noun. Client-only like every tracker surface:
      // `?date=` and `?speak=1` are read off the URL and the words go to
      // `/add/photo` in a module slot, so there is nothing here for a loader
      // to do.
      route('describe', 'routes/add.describe.tsx'),
      // Camera, photo library, the OS share sheet, or AI-drafted text from
      // `describe` above; owns the single review-and-confirm screen every one
      // of those paths ends on. This is what `/scan` used to be, whole.
      route('photo', 'routes/add.photo.tsx'),
    ]),
    route('/trends', 'routes/trends.tsx'),
    // The record (M235/06): the explorer badges, the activity streak awards and
    // the on-plan family. Reached from the streak card on `/trends` and from
    // nowhere else, deliberately: it is a page a person visits when they are
    // curious, not a tab competing with the logging loop. Client-only like
    // every tracker surface, the awards are on-device.
    route('/awards', 'routes/awards.tsx'),
    // "Your foods" (M123/07 item 5): lists/edits/deletes personal custom
    // foods, hosting the same list `/add/search`'s "Your foods" sheet already
    // used (see `foods.tsx`'s header for why it isn't a re-implementation).
    route('/foods', 'routes/foods.tsx'),
    // Saved meals (M123/07 item 1): a named, reusable bundle of foods, saved
    // from the diary and re-logged from here.
    route('/meals', 'routes/meals.tsx'),
    // The pantry (M233/02): what is in the fridge, captured by photographing a
    // shelf or by writing a list, and kept on the device. Client-only like
    // every tracker surface, and for the same two reasons `/add/photo` is: the
    // provider call is the browser's own (BYOK) and the list lives in the
    // on-device primary store, so there is nothing for a server loader to do.
    route('/pantry', 'routes/pantry.tsx'),
    // Recipes from the pantry (M233/04): two or three things to cook next,
    // fitted to what is still open in today's targets, one tap to log one
    // serving. Client-only for the same two reasons `/pantry` is, plus a
    // third: the day it reasons about is the on-device diary.
    route('/pantry/recipes', 'routes/pantry.recipes.tsx'),
    // The nutrient screen (M135/06). Client-only like every tracker surface:
    // the log and the body metrics are on-device, and the published reference
    // intakes come from the `/api/nutrients` resource route below.
    route('/nutrients', 'routes/nutrients.tsx'),
    // The fasting timer (M132). Client-only like every tracker surface: fasts
    // live in the on-device primary store and their status is derived from
    // timestamps, so there is nothing for a server loader to do.
    route('/fasting', 'routes/fasting.tsx'),
    // Daily gut, urine, and personal symptom check-ins (M7 Spec 02).
    route('/check-in', 'routes/check-in.tsx'),
    // Deterministic ingredient Label Check and custom watch-list (M7 Spec 07).
    route('/label-check', 'routes/label-check.tsx'),
    // Printable descriptive 30-day personal summary (M7 Spec 06).
    route('/summary', 'routes/summary.tsx'),
    // Generic N=1 self-experiments (M7 Spec 06).
    route('/experiments', 'routes/experiments.tsx'),
    // Shared Family Vault (M7 Spec 03, ADR-0011). 404s unless CORE_URL is set.
    route('/household', 'routes/household.tsx'),
    // The one-time consent to health data (2026-09-28). Where the consent gate
    // in this layout's loader sends an account that never agreed to the
    // wording its instance asks for. INSIDE the layout, so the header and the
    // way to sign out stay on screen; exempt from the consent gate (it is the
    // gate's destination) and from the plan gate, so it is asked before the
    // plan page. See `#app/lib/health-consent/consent-gate`.
    route('/consent', 'routes/consent.tsx'),
    // The settings hub: compact rows with live status, one per destination
    // below. Replaced the old `/profile` card hub (which now redirects here).
    route('/settings', 'routes/settings._index.tsx'),
    route('/settings/ai', 'routes/settings.ai.tsx'),
    // App preferences (theme + language), M129/05. Under `_personal` rather
    // than `_public` so it wears the app chrome.
    route('/settings/preferences', 'routes/settings.preferences.tsx'),
    // Push notifications, on a page of their own (M223 spec 04). It states why
    // notifications are or are not available here BEFORE it offers a switch,
    // because a switch the platform will refuse is worse than no switch.
    route('/settings/notifications', 'routes/settings.notifications.tsx'),
    // The body facts and the weigh-in log (M215 spec 03): height, sex, birth
    // year, the weight log with its unit toggle, and a row to the life phase.
    route('/settings/profile', 'routes/settings.profile.tsx'),
    // The eating style and the four targets (M215 spec 03). The two pages were
    // one route called `/settings/goals`, which asked "how tall are you" and
    // "how many carbs a day" under a single title.
    route('/settings/nutrition', 'routes/settings.nutrition.tsx'),
    // The fasting ROUTINE: the usual window and the usual start hour (M216).
    // `/fasting` runs the timer; these two are preferences that outlive any one
    // fast, so they sit in settings beside the eating targets.
    route('/settings/fasting', 'routes/settings.fasting.tsx'),
    // The address those two pages used to share. Kept as a REDIRECT to the
    // targets, for the same reason `/settings/sync` below is kept: it is in
    // bookmarks and in every release note before M215, and a 404 there would
    // read as "the feature was removed".
    route('/settings/goals', 'routes/settings.goals.tsx'),
    // Pregnancy and breastfeeding, on a page of their own (M215 spec 01). It
    // used to be a fieldset inside the body metrics card on the page above,
    // where nobody looking for it had a reason to go.
    route('/settings/life-phase', 'routes/settings.life-phase.tsx'),
    // Export/import + the device-local photo cache, the old profile page's
    // "Your data" and "Photos on this device" cards, given their own page.
    route('/settings/data', 'routes/settings.data.tsx'),
    // The account: who am I, what am I called, change my password, sign out,
    // delete me (M192/05). 404s unless `CORE_URL` is set, on an
    // instance with no server there are no accounts, so this is not a page.
    route('/settings/account', 'routes/settings.account.tsx'),
    // The plan (M213 spec 05). TWO gates, both answering 404: no
    // `CORE_URL` means no account to sell a plan to, and a handshake
    // without `plans` means the core server's own `/v1/plans` subtree answers
    // 404, so this page says exactly what that service says. The biller sends
    // a browser back here after a checkout and after the portal, so the
    // address is also a return target and is spelled once, in
    // `#app/lib/plans/plans-door`.
    route('/settings/plan', 'routes/settings.plan.tsx'),
    // The address the account page used to live at. Kept as a REDIRECT because
    // it is in bookmarks and in every release note before M192; a 404 there
    // would read as "the feature was removed".
    route('/settings/sync', 'routes/settings.sync.tsx'),
    // Clinician sharing, the patient's side (M160/05). 404s unless
    // `CORE_URL` is set, for the same reason `/settings/sync` does, a
    // share is a third wrap of the sync DEK, so with no sync there is nothing
    // here to be a page about. When the SERVER has `SYNC_SHARING` off it
    // renders one honest sentence instead: that tree answers the ordinary 404
    // to everybody, and the client reads it as "absent", never as an error.
    route('/settings/sharing', 'routes/settings.sharing.tsx'),
    // Hosted MCP Agent View, Write Inbox, and scoped tokens (M7 Spec 04, ADR-0012).
    // 404s unless CORE_URL is set.
    route('/settings/mcp', 'routes/settings.mcp.tsx'),
    // Research contributions, the contributor's side (M161/05). Same sync
    // gate as the two rows above, for the same reason, a contribution is
    // pushed to the core server, so with no sync there is nothing here to be
    // a page about. When the SERVER has no research lane it renders one
    // honest sentence instead (ADR-0003 prohibition 9).
    route('/settings/research', 'routes/settings.research.tsx'),
    // Clinician sharing, the grantee's side (M160/05). NO LOADER on either
    // route: the patient's blob is pulled and decrypted in the browser, and
    // `settings.data.tsx`'s rule, the diary lives on the device, has to hold
    // for somebody else's diary too, or it was never a rule.
    route('/shared', 'routes/shared._index.tsx'),
    route('/shared/:grantorAccountId', 'routes/shared.$grantorAccountId.tsx'),
    // Provenance: version, licence and the source repository (M146 spec 01).
    // Ungated, it is true on every instance, including a self-hoster's.
    route('/settings/about', 'routes/settings.about.tsx'),
    // The release notes this build ships with, reached from the About page.
    // No loader and no network: the notes are an i18n namespace in the bundle
    // (ADR-0018), so this page works offline like every other settings page.
    route('/settings/whats-new', 'routes/settings.whats-new.tsx'),
    // The administration console (M192/06). 404s unless `CORE_URL` is
    // set, like every account screen: an instance with no server has nobody to
    // administer. The layout renders the not-an-administrator card for
    // everybody else, so being ROUTABLE here is not being allowed here.
    // Three tabs under one layout (M201): people at the index, invitations and
    // activity beside it, and one person at `people/:id`. The detail is a ROUTE
    // rather than a state on the list because the row is a link: the back
    // button, a second tab and a shared address all have to work.
    route('/admin', 'routes/admin.tsx', [
      index('routes/admin._index.tsx'),
      route('invitations', 'routes/admin.invitations.tsx'),
      route('activity', 'routes/admin.activity.tsx'),
      route('people/:id', 'routes/admin.people.$id.tsx'),
      route('invite', 'routes/admin.invite.tsx'),
      // The instance's own settings (M234 spec 07), the one field on the
      // handshake an administrator can change without a redeploy. A tab rather
      // than a row on a list, because it is about the instance and not about
      // whoever is on screen.
      route('settings', 'routes/admin.settings.tsx'),
      // Reported estimates (M200 spec 06). A SECOND gate on top of the
      // layout's: both routes 404 on an instance whose server accepts no
      // reports, because the service answers 404 on that whole subtree and an
      // empty queue here would tell an operator the feature merely sleeps.
      // The queue and one report are two routes for the reason people/:id is
      // one: the figures arrive only on the detail read, and an address for
      // one report has to survive a reload and a colleague.
      route('feedback', 'routes/admin.feedback.tsx'),
      route('feedback/:id', 'routes/admin.feedback.$id.tsx'),
    ]),
    // Resource route: server-proxied LCC food-name lookup for the client-side
    // photo flow (M117/02), see app/routes/api.food-matches.ts.
    route('/api/food-matches', 'routes/api.food-matches.ts'),
    // Resource route: server-proxied LCC nutrient/reference-intake read for
    // `/nutrients` (M135/06), see app/routes/api.nutrients.ts.
    route('/api/nutrients', 'routes/api.nutrients.ts'),
    // Relays food proposals to LowCarbCheck when backfill is on (M251/04),
    // see app/routes/api.food-proposals.ts.
    route('/api/food-proposals', 'routes/api.food-proposals.ts'),
    // Resource route: the vitamins and minerals of foods old diary entries
    // name by LowCarbCheck slug (the micronutrient backfill, 2026-10-13), see
    // app/routes/api.food-micronutrients.ts.
    route('/api/food-micronutrients', 'routes/api.food-micronutrients.ts'),
  ]),
] satisfies RouteConfig;

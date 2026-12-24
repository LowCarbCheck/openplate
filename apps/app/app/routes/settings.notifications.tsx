/**
 * settings.notifications.tsx: the one page that says what will arrive, and why
 * it cannot.
 *
 * Most push settings pages fail before permission is ever asked, because they
 * offer a switch the platform will refuse. This page states the reason FIRST.
 * The five availability states are ordered from most to least fundamental
 * (`pushAvailability` in `#app/lib/push` owns that order), and only the last
 * one draws a switch.
 *
 * ── The preview is the honest part ───────────────────────────────────────
 *
 * Before a person agrees to a daily notification they see tomorrow morning's
 * ACTUAL sentence, rendered by the same pure module the service worker will
 * read, so nobody agrees to a surprise. The lines arrive as a prop, so the
 * card renders in a test without a device store.
 *
 * The lines come from `buildCatchUp` in `#app/models/catch-up`, over the input
 * `loadCatchUpInput()` reads off this device, which is the same pair the
 * `/catch-up` page and the service worker's record use. There is no second
 * sentence written here: a preview that could disagree with the notification
 * would be worse than no preview at all.
 *
 * ── Nothing on this page is a form post ──────────────────────────────────
 *
 * Turning push on is a permission prompt, a `pushManager.subscribe` and a PUT,
 * none of which a route action can do: they are browser calls that only exist
 * in the tab. So the page drives `#app/lib/push` directly and reports through
 * the header status channel, and there is no `clientAction` here at all.
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Route } from './+types/settings.notifications';

import { InstallAffordanceAction } from '#app/components/install-card';
import { PageColumn } from '#app/components/page-frame';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { ActivityMailSetting } from '#app/components/settings/activity-mail-setting';
import { useSyncSession } from '#app/components/sync-status';
import { Button } from '#app/components/ui/button';
import { SettingsSection } from '#app/components/settings/settings-section';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { Switch } from '#app/components/ui/switch';
import { useInstallAffordance } from '#app/hooks/use-install-affordance';
import type { InstallAffordanceControls } from '#app/hooks/use-install-affordance';
import { useFeatureGate } from '#app/hooks/use-feature-gate';
import { useServerInstance } from '#app/hooks/use-server-instance';
import { FeatureGate } from '#app/components/plans/feature-gate';
import { loadCatchUpInput } from '#app/lib/catch-up-input';
import { buildCatchUp } from '#app/models/catch-up';
import { isIosDevice, isRunningStandalone } from '#app/lib/pwa-install';
import {
  DEFAULT_PUSH_PREFS,
  disablePush,
  enablePush,
  isPushDisabledByUser,
  pushAvailability,
  PushSetupError,
  readPushEnvironment,
  readPushPrefs,
  rememberedEndpoint,
  updatePushSchedule,
} from '#app/lib/push';
import type { PushAvailability, PushBlockedReason, PushPrefs } from '#app/lib/push';
import { publishStatus } from '#app/lib/status';
import { isActivityMailControlShown } from '#app/lib/sync/activity-mail';
import { setSyncActivityMail } from '#app/lib/sync/sync-actions';
import { toLanguageCode } from '#app/i18n/language-prefs';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
// The SAME formatter the fasting routine uses for a minute of the day, because
// this is also the `value` of an `<input type="time">`, which accepts exactly
// one format regardless of the reader's locale. A second spelling here would
// let the hub and this page disagree about what "08:00" means.
import { formatRoutineMinute } from './settings.fasting';

export { RouteErrorBoundary as ErrorBoundary };

// Title via the pure `meta-title` seam, with the language read off the ROOT
// loader through `matches`, never the i18next singleton.
export const meta: Route.MetaFunction = ({ matches }) => [
  { title: metaTitle(metaLanguage(matches), 'meta.notifications') },
];

export const handle = {
  title: 'Notifications',
  titleKey: 'settings.notifications.title',
  backTo: '/settings',
};

//////////////////////////////////////////////////////////////////////////////
// Constants
//////////////////////////////////////////////////////////////////////////////

/** Minutes in one hour, so the time field's arithmetic reads as arithmetic. */
const MINUTES_PER_HOUR = 60;

/** The shape a native `<input type="time">` submits: "08:00", always zero-padded, always 24 h. */
const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

/** One sentence per availability state, named once so the page and its test agree. */
export const AVAILABILITY_KEYS = {
  unsupported: 'settings.notifications.state.unsupported',
  'needs-install': 'settings.notifications.state.needsInstall',
  blocked: 'settings.notifications.state.blocked',
  'server-off': 'settings.notifications.state.serverOff',
  ready: 'settings.notifications.state.ready',
} satisfies Record<PushAvailability, string>;

/**
 * One sentence per REASON an attempt gave up, which is the five states above
 * plus the two outcomes that are not states.
 *
 * Written out entry by entry rather than spread from {@link AVAILABILITY_KEYS},
 * so a reason added to the union without a sentence fails to compile here
 * instead of rendering a key at a person.
 */
export const REASON_KEYS = {
  unsupported: 'settings.notifications.state.unsupported',
  'needs-install': 'settings.notifications.state.needsInstall',
  blocked: 'settings.notifications.state.blocked',
  'server-off': 'settings.notifications.state.serverOff',
  dismissed: 'settings.notifications.state.dismissed',
  'signed-out': 'settings.notifications.state.signedOut',
} satisfies Record<PushBlockedReason, string>;

/**
 * How many dismissals it takes before the page stops saying "tap again".
 *
 * Chrome's QUIET NOTIFICATION UI resolves `default` without ever drawing a
 * dialog, so a person told to tap again can tap forever and see nothing. One
 * unanswered attempt is explainable; a second one means the browser has
 * stopped asking, and the only way through is the site settings.
 */
const DISMISSALS_BEFORE_SITE_SETTINGS = 1;

/**
 * The sentence a failed attempt gets, which for a dismissal depends on how
 * many times this page has already been dismissed.
 *
 * PURE, and it takes the count rather than reading it, so both escalation
 * steps are pinned without a browser.
 *
 * @param reason - why the attempt gave up.
 * @param priorDismissals - how many dismissals this page has already seen.
 * @returns the catalog key to publish.
 */
export function reasonKey(reason: PushBlockedReason, priorDismissals: number): string {
  if (reason === 'dismissed' && priorDismissals >= DISMISSALS_BEFORE_SITE_SETTINGS) {
    return 'settings.notifications.state.dismissedAgain';
  }
  return REASON_KEYS[reason];
}

/**
 * What the page's availability becomes after a failed attempt, or `null` when
 * it must not change at all.
 *
 * A DISMISSED PROMPT AND AN ENDED SESSION LEAVE THE SWITCH ON SCREEN. Both are
 * things the person fixes and retries, so overwriting `ready` with them would
 * take away the control they need to try again. The four real states are
 * environment facts, and the page adopts them.
 *
 * @param reason - why the attempt gave up.
 * @returns the state to show, or null to leave the page as it was.
 */
export function availabilityAfterFailure(reason: PushBlockedReason): PushAvailability | null {
  if (reason === 'dismissed') return null;
  if (reason === 'signed-out') return null;
  return reason;
}

/** The app's translator, narrowed to what this module asks of it. */
type Translate = (key: string, params?: Readonly<Record<string, string | number | boolean | Date>>) => string;

//////////////////////////////////////////////////////////////////////////////
// Pure helpers (shared with the settings hub, which prints the same state)
//////////////////////////////////////////////////////////////////////////////

/**
 * The hub row's status line: what would arrive, in one phrase.
 *
 * Four answers and no fifth: off, the catch-up alone, the fast target alone,
 * or both. A device with push on and BOTH kinds unticked reads as off, which
 * is the truth about what will arrive.
 *
 * `null` while the device read is in flight, so the row never flashes a wrong
 * value, exactly as the fasting row does.
 *
 * @param facts - whether this device is registered, its two kinds, and the translator.
 * @returns the status line, or null while unknown.
 */
export function notificationsRowStatus({
  enabled,
  prefs,
  t,
}: {
  /** Whether this device holds a registration. `undefined` while the read is in flight. */
  enabled: boolean | undefined;
  prefs: PushPrefs;
  t: Translate;
}): string | null {
  if (enabled === undefined) return null;
  if (!enabled) return t('settings.hub.notifications.off');

  const catchUp = prefs.catchUpMinute;
  if (catchUp !== null && prefs.fastTargetEnabled) {
    return t('settings.hub.notifications.both', { time: formatRoutineMinute(catchUp) });
  }
  if (catchUp !== null) return t('settings.hub.notifications.catchUp', { time: formatRoutineMinute(catchUp) });
  if (prefs.fastTargetEnabled) return t('settings.hub.notifications.fastTarget');
  return t('settings.hub.notifications.off');
}

/**
 * A "HH:MM" from a native time input as minutes after local midnight, or
 * `null` when it is not a time at all.
 *
 * @param value - the field's value.
 * @returns the minute, or null.
 */
export function parseTimeInput(value: string): number | null {
  const match = TIME_PATTERN.exec(value.trim());
  if (match === null) return null;
  const minute = Number(match[1]) * MINUTES_PER_HOUR + Number(match[2]);
  return minute >= 0 && minute < 24 * MINUTES_PER_HOUR ? minute : null;
}

//////////////////////////////////////////////////////////////////////////////
// Loader
//////////////////////////////////////////////////////////////////////////////

/** No server work: everything on this page is a browser fact or a device preference. */
export async function loader() {
  return {};
}

//////////////////////////////////////////////////////////////////////////////
// Components
//////////////////////////////////////////////////////////////////////////////

/**
 * The one sentence a state gets, plus the install affordance for the iPhone
 * case.
 *
 * Presentational: it takes the state and the install controls as props rather
 * than reading either, so all five states render in one test without a phone.
 */
export function AvailabilityNotice({
  availability,
  install,
}: {
  availability: PushAvailability;
  /** The install hook's own return shape, or null on every state that has nothing to install. */
  install: InstallAffordanceControls | null;
}) {
  const { t } = useTranslation();

  return (
    <div className="space-y-3">
      {/* `data-slot` is what the browser tier measures this sentence by, in every
          language (`tests/e2e/notification-badge.spec.ts`). */}
      <p data-slot="push-availability" className="text-sm text-muted-foreground">
        {t(AVAILABILITY_KEYS[availability])}
      </p>
      {availability === 'needs-install' && install !== null && (
        <InstallAffordanceAction affordance={install.affordance} promptInstall={install.promptInstall} />
      )}
    </div>
  );
}

/**
 * Tomorrow morning's actual text, or the line that says there is none yet.
 *
 * An EMPTY preview is never a fabricated sentence: a catch-up with nothing in
 * it is never sent (M223 spec 02), so a preview with nothing in it says so.
 */
export function CatchUpPreview({ previewLines }: { previewLines: readonly string[] }) {
  const { t } = useTranslation();

  return (
    // `data-slot` so the browser tier can count the previews on screen in any
    // language: there must be exactly one, whichever branch drew it.
    <div data-slot="catch-up-preview" className="border bg-muted/40 p-3 md:border-0 md:bg-muted/50 md:px-4">
      <p className="text-xs font-medium">{t('settings.notifications.catchUp.preview')}</p>
      {previewLines.length === 0 && (
        <p className="mt-1 text-sm text-muted-foreground">{t('settings.notifications.catchUp.previewEmpty')}</p>
      )}
      {previewLines.map((line) => (
        <p key={line} className="mt-1 text-sm">
          {line}
        </p>
      ))}
    </div>
  );
}

/**
 * The two kinds and the save button. Rendered only once the master switch is
 * on, because every control here describes something that would arrive.
 *
 * THE CAP LINE USED TO BE THE LAST THING IN HERE. "At most two a day" is a
 * promise about the whole feature, not about the state of one switch, and a
 * person reading "your browser settings block notifications" is exactly the
 * person deciding whether it is worth going to fix them. It is the page's own
 * closing line now (see the page below), so it is true and present in every
 * state instead of only in the one state that had plenty to say already.
 */
export function NotificationKinds({
  prefs,
  previewLines,
  isSaving,
  isFastingOpen = true,
  onChange,
  onSave,
}: {
  prefs: PushPrefs;
  previewLines: readonly string[];
  isSaving: boolean;
  /** `false` swaps the fast target box for the closed-feature note (M2/05). The stored tick is kept. */
  isFastingOpen?: boolean;
  onChange: (next: PushPrefs) => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const catchUpMinute = prefs.catchUpMinute;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <input
            id="catch-up-enabled"
            type="checkbox"
            className="h-5 w-5 accent-primary"
            checked={catchUpMinute !== null}
            onChange={(event) =>
              onChange({
                ...prefs,
                catchUpMinute: event.target.checked ? DEFAULT_PUSH_PREFS.catchUpMinute : null,
              })
            }
          />
          <Label htmlFor="catch-up-enabled">{t('settings.notifications.catchUp.label')}</Label>
        </div>

        {catchUpMinute !== null && (
          <div className="space-y-3 pl-8">
            <div className="space-y-2">
              <Label htmlFor="catch-up-time">{t('settings.notifications.catchUp.time')}</Label>
              <Input
                id="catch-up-time"
                type="time"
                className="w-40 md:w-32"
                value={formatRoutineMinute(catchUpMinute)}
                onChange={(event) => {
                  const minute = parseTimeInput(event.target.value);
                  if (minute === null) return;
                  onChange({ ...prefs, catchUpMinute: minute });
                }}
              />
            </div>
            <CatchUpPreview previewLines={previewLines} />
          </div>
        )}
      </div>

      <FeatureGate feature="fasting" isOpen={isFastingOpen}>
        <div className="flex items-center gap-3">
          <input
            id="fast-target-enabled"
            type="checkbox"
            className="h-5 w-5 accent-primary"
            checked={prefs.fastTargetEnabled}
            onChange={(event) => onChange({ ...prefs, fastTargetEnabled: event.target.checked })}
          />
          <Label htmlFor="fast-target-enabled">{t('settings.notifications.fastTarget.label')}</Label>
        </div>
      </FeatureGate>

      <Button type="button" onClick={onSave} disabled={isSaving}>
        {t(isSaving ? 'settings.notifications.saving' : 'settings.notifications.save')}
      </Button>
    </div>
  );
}

//////////////////////////////////////////////////////////////////////////////
// The page
//////////////////////////////////////////////////////////////////////////////

export default function SettingsNotifications() {
  const { t, i18n } = useTranslation();
  const install = useInstallAffordance();
  const instance = useServerInstance();
  const fastingGate = useFeatureGate('fasting');
  const session = useSyncSession();
  const [isActivityMailSaving, setIsActivityMailSaving] = useState(false);

  // `null` until the browser facts are readable: `isSecureContext`,
  // `PushManager` and the permission are all window reads, and a server render
  // has none of them. Rendering nothing beats rendering "unsupported" at a
  // person whose browser supports it perfectly well.
  const [availability, setAvailability] = useState<PushAvailability | null>(null);
  const [prefs, setPrefs] = useState<PushPrefs>(DEFAULT_PUSH_PREFS);
  const [isOn, setIsOn] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // How many times THIS page has watched the permission question go
  // unanswered. Reset by a successful enable, so a person who allows
  // notifications later is not still being sent to the site settings.
  const [dismissals, setDismissals] = useState(0);
  const [previewLines, setPreviewLines] = useState<string[]>([]);

  const instancePush = instance?.push === true;

  // WHETHER THE KINDS PANEL IS ON SCREEN, named once because two things below
  // are decided by it and a reader should not have to spot that they agree.
  const showsKinds = availability === 'ready' && isOn;
  // The preview lives INSIDE the kinds panel when that panel is drawn, so the
  // standalone copy is for every other state: blocked, unsupported, not
  // installed, this instance sends none, or simply not turned on yet. Never
  // both at once, and never before the browser facts are readable.
  const showsStandalonePreview = availability !== null && !showsKinds;

  // The environment read, as a function rather than as the body of one effect:
  // a person who leaves for the browser's own settings, allows notifications
  // there and comes back must find the page already agreeing with them, not a
  // stale "blocked" that only a reload clears.
  const readAvailability = useCallback((): void => {
    if (globalThis.window === undefined) return;
    const environment = readPushEnvironment({
      isIos: isIosDevice({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints }),
      isStandalone: isRunningStandalone({
        displayModeStandalone: window.matchMedia('(display-mode: standalone)').matches,
        // SAFETY: `navigator.standalone` is an iOS-only, non-standard property
        // missing from lib.dom's `Navigator`; the widened type only adds it as
        // optional, and `=== true` treats its absence as "not standalone".
        iosStandalone: (window.navigator as Navigator & { standalone?: boolean }).standalone === true,
      }),
      instancePush,
    });
    setAvailability(pushAvailability(environment));
  }, [instancePush]);

  useEffect(() => {
    readAvailability();
    setPrefs(readPushPrefs());
    setIsOn(rememberedEndpoint() !== null && !isPushDisabledByUser());
  }, [readAvailability]);

  // Three ways back: the tab becoming visible again, the window regaining
  // focus, and, where the browser has it, the permission itself changing while
  // the page is open. The third is the exact one; the first two are what
  // Safari, which has no permission status to listen to, leaves us.
  useEffect(() => {
    if (globalThis.window === undefined) return;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') readAvailability();
    };
    const onFocus = () => readAvailability();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);

    let status: PermissionStatus | null = null;
    let isCancelled = false;
    void (async () => {
      try {
        // SAFETY: lib.dom declares `navigator.permissions` as always present,
        // but it is absent in several browsers this app runs in, so the read
        // is widened to admit the absence rather than trusting the type.
        const permissions = navigator.permissions as Permissions | undefined;
        if (permissions === undefined) return;
        const result = await permissions.query({ name: 'notifications' });
        if (isCancelled) return;
        status = result;
        result.addEventListener('change', onFocus);
      } catch {
        // A browser that refuses the query keeps the two events above, which
        // are enough. Ignored by design.
      }
    })();

    return () => {
      isCancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      if (status !== null) status.removeEventListener('change', onFocus);
    };
  }, [readAvailability]);

  // Tomorrow morning's ACTUAL lines, off this device's last three days. A
  // separate effect because it is asynchronous and language-dependent, while
  // the reads above are synchronous browser facts.
  useEffect(() => {
    let isCancelled = false;
    void (async () => {
      const input = await loadCatchUpInput({ t, locale: i18n.language });
      if (!isCancelled) setPreviewLines(buildCatchUp(input).lines);
    })();
    return () => {
      isCancelled = true;
    };
  }, [t, i18n.language]);

  const handleToggle = useCallback(
    async (next: boolean): Promise<void> => {
      setIsSaving(true);
      try {
        if (!next) {
          await disablePush();
          setIsOn(false);
          publishStatus({ text: t('settings.notifications.toast.off'), tone: 'success' });
          return;
        }
        await enablePush(prefs);
        setIsOn(true);
        setDismissals(0);
        publishStatus({ text: t('settings.notifications.toast.on'), tone: 'success' });
      } catch (caught) {
        // A refusal has a sentence of its own, and it is the SAME sentence the
        // state machine would have shown, so a person who denied the browser
        // prompt reads "blocked" rather than a generic failure.
        if (caught instanceof PushSetupError) {
          const nextAvailability = availabilityAfterFailure(caught.reason);
          if (nextAvailability !== null) setAvailability(nextAvailability);
          publishStatus({ text: t(reasonKey(caught.reason, dismissals)), tone: 'error' });
          if (caught.reason === 'dismissed') setDismissals(dismissals + 1);
          return;
        }
        publishStatus({ text: t('settings.notifications.toast.failed'), tone: 'error' });
      } finally {
        setIsSaving(false);
      }
    },
    [dismissals, prefs, t],
  );

  // THE REMINDER EMAILS are the account's, kept on the service, so this is a
  // PATCH and never a device write. The switch follows the view that comes
  // back (`setSyncActivityMail` publishes it), and a refusal leaves it where
  // it was and says so in the header status.
  const handleActivityMail = useCallback(
    async (next: boolean): Promise<void> => {
      setIsActivityMailSaving(true);
      try {
        await setSyncActivityMail({ activityMail: next, language: toLanguageCode(i18n.language) });
        publishStatus({
          text: t(next ? 'activityMail.settings.toast.on' : 'activityMail.settings.toast.off'),
          tone: 'success',
        });
      } catch {
        publishStatus({ text: t('activityMail.settings.toast.failed'), tone: 'error' });
      } finally {
        setIsActivityMailSaving(false);
      }
    },
    [i18n.language, t],
  );
  const accountActivityMail = session.account?.activityMail === true;
  const isActivityMailShownNow = isActivityMailControlShown({
    hasAccount: session.account !== null,
    instanceOffers: instance?.activityMail === true,
    accountOptedIn: accountActivityMail,
  });
  // LATCHED FOR THE VISIT. An account that opted in on an instance that has
  // since switched the feature off is shown the switch because it said yes; the
  // moment it says no, the rule above would take the switch away under the
  // finger that just turned it off, and the page would jump. Once drawn, it
  // stays until the person leaves.
  const [hasShownActivityMail, setHasShownActivityMail] = useState(false);
  if (isActivityMailShownNow && !hasShownActivityMail) setHasShownActivityMail(true);
  const isActivityMailShown = isActivityMailShownNow || hasShownActivityMail;

  const handleSave = useCallback(async (): Promise<void> => {
    setIsSaving(true);
    try {
      // A device that is already registered PATCHes; one that is not PUTs, so
      // saving is also the way a person who turned the switch on and then
      // changed a kind gets a row at all.
      if (isOn) await updatePushSchedule(prefs);
      else await enablePush(prefs);
      setIsOn(true);
      setDismissals(0);
      publishStatus({ text: t('settings.notifications.toast.saved'), tone: 'success' });
    } catch (caught) {
      if (caught instanceof PushSetupError) {
        const next = availabilityAfterFailure(caught.reason);
        if (next !== null) setAvailability(next);
        publishStatus({ text: t(reasonKey(caught.reason, dismissals)), tone: 'error' });
        if (caught.reason === 'dismissed') setDismissals(dismissals + 1);
        return;
      }
      publishStatus({ text: t('settings.notifications.toast.failed'), tone: 'error' });
    } finally {
      setIsSaving(false);
    }
  }, [dismissals, isOn, prefs, t]);

  return (
    /**
     * `min-h-full` and a column, so the page reaches the bottom of the screen
     * in the states that have almost nothing to say.
     *
     * A BLOCKED BROWSER LEFT THIS PAGE 166 PX TALL in a content area of 735 on
     * a 390 x 844 phone: one grey sentence at the top and bare background for
     * the rest of it. Four of the five availability states are like that, and
     * they are the states a person is most likely to arrive in.
     *
     * The fix is not to centre the section — no other settings page centres,
     * and the ready-and-on state is taller than the screen anyway. It is to
     * put the page's closing line at the BOTTOM of the filled column, and to
     * say the thing this page exists to say (what would actually arrive) in
     * the states that never got to show it. When the content outgrows the
     * area, `mt-auto` has no free space left and everything behaves as before.
     */
    <PageColumn
      width="reading"
      data-slot="notifications-page"
      className="flex min-h-full flex-col gap-5 md:min-h-0 md:gap-8"
    >
      <SettingsSection
        label={t('settings.notifications.title')}
        description={t('settings.notifications.lead')}
        repeatsPageTitle
        contentClassName="space-y-6"
      >
        {availability !== null && (
          <AvailabilityNotice availability={availability} install={availability === 'needs-install' ? install : null} />
        )}

        {availability === 'ready' && (
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="push-master">{t('settings.notifications.master')}</Label>
            <Switch
              id="push-master"
              checked={isOn}
              disabled={isSaving}
              onCheckedChange={(next) => void handleToggle(next)}
            />
          </div>
        )}

        {showsKinds && (
          <NotificationKinds
            prefs={prefs}
            previewLines={previewLines}
            isSaving={isSaving}
            isFastingOpen={fastingGate.isOpen}
            onChange={setPrefs}
            onSave={() => void handleSave()}
          />
        )}

        {/* WHAT THEY WOULD BE GETTING. This page's whole argument is that
            nobody should agree to a notification without reading it first, and
            until now the only reader who ever saw one was the reader who had
            already agreed. Somebody whose browser blocks notifications is the
            person weighing up a trip to their browser settings, and this is
            the sentence that decides it. It is the same component and the same
            lines the kinds panel draws, over the same device read, so the two
            cannot disagree. */}
        {showsStandalonePreview && <CatchUpPreview previewLines={previewLines} />}
      </SettingsSection>

      {isActivityMailShown && (
        <ActivityMailSetting
          isOn={accountActivityMail}
          isSaving={isActivityMailSaving}
          onChange={(next) => void handleActivityMail(next)}
        />
      )}

      {/* The promise that closes the page, in every state. `mt-auto` is what
          makes a two-sentence page end at the bottom of the screen rather than
          a third of the way down it. */}
      <p
        data-slot="notifications-cap"
        className="mt-auto pt-2 text-xs text-muted-foreground md:-mt-4 md:pt-0 md:text-sm"
      >
        {t('settings.notifications.cap')}
      </p>
    </PageColumn>
  );
}

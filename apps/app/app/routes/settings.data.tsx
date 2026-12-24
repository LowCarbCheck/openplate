/**
 * settings.data.tsx — "Data & backup" (`/settings/data`).
 *
 * Everything the user can do with their own copy of their diary: download it
 * (CSV or the lossless JSON backup), restore one onto this device, bring a
 * YAZIO diary over (`#import-yazio`, M254/02) or take it back
 * (`#remove-yazio`, M254/05), and manage the device-local plate-photo cache. Lifted out of the old `/profile` page
 * unchanged in behaviour — the anchors it was deep-linked by (`#your-data`
 * from the backup nudge banner, `#import-backup` from the diary's empty
 * state) travelled with it and must keep working.
 *
 * NO SERVER LOADER, by design: the diary lives on the device (AGENTS.md,
 * local-first), so the export is built in the browser from the primary store
 * and never round-trips through the server.
 */
import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { Route } from './+types/settings.data';
import { useTranslation } from 'react-i18next';
import { publishStatus } from '#app/lib/status';
import { BrandIcon } from '#app/components/brand-icons';
import { Figures } from '#app/components/figures';
import { Link } from '#app/components/link';

import { buildCopyForMyAiDigest } from '#app/lib/ai-digest';
import { buildLogsCsv, type ExportLogInput } from '#app/lib/export-format';
import { trackBackupExported, trackBackupImported, trackCsvExported } from '#app/lib/matomo-events';
import { noteActivity } from '#app/lib/gamification/record';
import {
  exportBackup,
  getLocalProfileGoals,
  listLocalBodyCheckinsInRange,
  listLocalFoodLogs,
  listLocalFoodLogsInRange,
  listLocalPantryItems,
  listLocalSelfExperiments,
  localFoodLogToSnapshot,
  markExported,
  resolveLocalTimezone,
  restoreBackup,
  serializeBackup,
} from '#app/lib/local-store';
import { shiftDate, todayInTimezone } from '#app/lib/user-days';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { PhotoCacheCard } from '#app/components/photo-cache-card';
import { useInstancePolicy } from '#app/hooks/use-public-config';
import { Button } from '#app/components/ui/button';
import {
  SETTINGS_ACTION_ROW_CLASS,
  SETTINGS_PART_CLASS,
  SettingsSection,
} from '#app/components/settings/settings-section';
import { SettingsSplit } from '#app/components/settings/settings-split';
import { YazioImportSection } from '#app/components/settings/yazio-import-section';
import { YazioRemoveSection } from '#app/components/settings/yazio-remove-section';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { cn } from '#app/lib/utils';

export { RouteErrorBoundary as ErrorBoundary };

// Title via the pure `meta-title` seam, with the language read off the ROOT
// loader through `matches` — never the i18next singleton (see `meta-title.ts`
// for why that would leak one visitor's language into another's <title>).
export const meta: Route.MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.data') }];

export const handle = {
  title: 'Data & backup',
  titleKey: 'settings.data.title',
  backTo: '/settings',
};

////////////////////////////////////////////////////////////////////////////////
// Client-side downloads (M117/03: "your data" now lives on this device)
////////////////////////////////////////////////////////////////////////////////

/** Triggers a browser download of `body` as a file named `filename`. Browser-only. */
function downloadBlob({ filename, contentType, body }: { filename: string; contentType: string; body: string }): void {
  const blob = new Blob([body], { type: contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Maps a local food log to the pure CSV builder's row shape (id/foodId travel through opaquely, never rendered). */
function toExportLogInput(log: Awaited<ReturnType<typeof listLocalFoodLogs>>[number]): ExportLogInput {
  return {
    id: log.id,
    loggedAt: new Date(log.loggedAt),
    name: log.name,
    quantityGrams: log.quantityGrams,
    carbs: log.macros.carbs,
    fiber: log.macros.fiber,
    sugars: log.macros.sugars,
    polyols: log.macros.polyols,
    protein: log.macros.protein,
    fat: log.macros.fat,
    kcal: log.macros.kcal,
    mealType: log.mealType,
    source: log.source,
    aiEstimated: log.aiEstimated,
    curatedSource: log.curatedSource,
    foodId: log.foodId,
    logBatchId: log.logBatchId,
    // Reuse THE shared projection rather than re-deriving the per-100g → per-
    // serving scaling here: this is the same figure the diary and trends read,
    // so the CSV can't disagree with the app about a curated entry's carbs.
    netCarbs: localFoodLogToSnapshot(log).netCarbs,
    // Threaded through so `computeExportNetCarbs`'s compute-from-parts
    // fallback (used when `netCarbs` above is absent, e.g. a hand-typed
    // EU-panel entry) picks the right formula instead of double-subtracting
    // fibre — see spec 13 (M123).
    carbBasis: log.carbBasis,
  };
}

/** Builds and downloads the diary CSV from the on-device primary store. */
async function downloadDiaryCsv(): Promise<void> {
  const logs = await listLocalFoodLogs();
  const csv = buildLogsCsv(logs.map(toExportLogInput));
  const profile = await getLocalProfileGoals();
  const date = todayInTimezone(resolveLocalTimezone(profile));
  downloadBlob({ filename: `openplate-diary-${date}.csv`, contentType: 'text/csv;charset=utf-8', body: csv });
  // After the download, so a failure above is not counted as a success. The
  // event carries no row count — that is a measure of the diary, not of the
  // feature (see `matomo-events.ts`).
  trackCsvExported();
}

/**
 * Builds and downloads the full schema-versioned local backup (the same
 * lossless envelope `app/lib/local-store/backup.ts` round-trips through
 * import — M117/01's local-first backup story) and stamps the last-export
 * instant so the backup-nudge (spec 08) sees a fresh date.
 */
async function downloadEverythingJson(): Promise<void> {
  const envelope = await exportBackup();
  await markExported();
  const json = serializeBackup(envelope);
  const date = envelope.exportedAt.slice(0, 10);
  downloadBlob({
    filename: `openplate-backup-${date}.json`,
    contentType: 'application/json;charset=utf-8',
    body: json,
  });
  // The local-first safety net. If this stays rare, the backup nudge is not
  // working — which is the whole reason this event is worth having.
  trackBackupExported();
  // Recorded, but it never makes a day ACTIVE: `backup.export` is the one
  // signal `SIGNAL_COUNTS_TOWARD_ACTIVE` answers false for, because the app
  // asks for a backup itself and must not hand out a streak day for obeying.
  await noteActivity({ signal: 'backup.export', now: Date.now() });
}

/**
 * Restores a previously exported openplate backup onto this device
 * (M117/08 item 2 — the diary's empty state links here). Upsert semantics
 * (`restoreBackup`, spec 01): existing rows with matching ids are
 * overwritten, everything else is added, so this is safe to run into either
 * a fresh device or one that already has some data.
 */
function ImportBackupSection() {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false);

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = ''; // allow re-selecting the same file if a retry is needed
    if (!file) return;

    setIsImporting(true);
    try {
      const json = await file.text();
      await restoreBackup(json);
      trackBackupImported();
      publishStatus({ text: t('settings.data.importSuccess'), tone: 'success' });
    } catch {
      publishStatus({ text: t('settings.data.importError'), tone: 'error' });
    } finally {
      setIsImporting(false);
    }
  }

  // `scroll-mt-20`: the diary links here by hash, and the pinned app header
  // (see `app-wrapper.tsx`) would otherwise cover the heading.
  return (
    <div id="import-backup" className={cn('scroll-mt-20', SETTINGS_PART_CLASS, SETTINGS_ACTION_ROW_CLASS)}>
      <div className="space-y-2 md:space-y-1">
        <p className="text-sm font-medium">{t('settings.data.importHeading')}</p>
        <p className="text-xs text-muted-foreground md:text-sm">{t('settings.data.importDescription')}</p>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void handleFileChange(event)}
      />
      <Button
        type="button"
        variant="outline"
        className="w-full sm:w-auto"
        disabled={isImporting}
        onClick={() => fileInputRef.current?.click()}
      >
        <BrandIcon name="upload" />
        {isImporting ? t('settings.data.importing') : t('settings.data.importButton')}
      </Button>
    </div>
  );
}

function DownloadButtons() {
  const { t } = useTranslation();
  const [isDownloading, setIsDownloading] = useState<'csv' | 'json' | null>(null);

  const handleDownload = (kind: 'csv' | 'json', run: () => Promise<void>) => {
    setIsDownloading(kind);
    void run().finally(() => setIsDownloading(null));
  };

  return (
    // One under the other beside the open sidebar of a tablet: in French the two are wider than the card there. Not a
    // wrap, because the shorter "Preparing" would move them back into one row while the file is made.
    <div className="flex flex-col gap-2 sm:flex-row md:max-lg:flex-col md:max-lg:items-start">
      <Button
        type="button"
        variant="outline"
        className="w-full sm:w-auto"
        disabled={isDownloading !== null}
        onClick={() => handleDownload('csv', downloadDiaryCsv)}
      >
        <BrandIcon name="download" />
        {isDownloading === 'csv' ? t('settings.data.preparing') : t('settings.data.downloadCsv')}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="w-full sm:w-auto"
        disabled={isDownloading !== null}
        onClick={() => handleDownload('json', downloadEverythingJson)}
      >
        <BrandIcon name="download" />
        {isDownloading === 'json' ? t('settings.data.preparing') : t('settings.data.downloadJson')}
      </Button>
    </div>
  );
}

/** The German label is longer than the side column, so a label may take a second line and the button grows with it. */
const SHARE_BUTTON_CLASS =
  'h-auto min-h-11 w-full max-w-full whitespace-normal text-left sm:w-auto md:h-auto md:min-h-9 md:py-1.5 min-[75rem]:w-full min-[75rem]:justify-start';

function CopyForMyAiSection() {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  async function handleCopy(): Promise<void> {
    const profile = await getLocalProfileGoals();
    const today = todayInTimezone(resolveLocalTimezone(profile));
    const fromDate = shiftDate(today, -29);
    const [foodLogs, bodyCheckins, pantryItems, selfExperiments] = await Promise.all([
      listLocalFoodLogsInRange({ fromDate, toDate: today }),
      listLocalBodyCheckinsInRange({ fromDate, toDate: today }),
      listLocalPantryItems(),
      listLocalSelfExperiments(),
    ]);
    const markdown = buildCopyForMyAiDigest({
      snapshot: { profile, foodLogs, bodyCheckins, pantryItems, selfExperiments },
      endDayKey: today,
      windowDays: 30,
      includeCheckins: false,
      includePantry: true,
    });
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
  }

  // From 1200px this stands in the narrow side column, so the two buttons go
  // back under each other and share its width.
  return (
    <SettingsSection label={t('settings.data.share.heading')} description={t('settings.data.share.description')}>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap min-[75rem]:flex-col min-[75rem]:flex-nowrap">
        <Button
          type="button"
          variant="outline"
          className={SHARE_BUTTON_CLASS}
          onClick={() => void handleCopy()}
        >
          <BrandIcon name="copy" />
          {copied ? t('settings.data.share.copied') : t('settings.data.share.copyAi')}
        </Button>
        <Button asChild variant="outline" className={SHARE_BUTTON_CLASS}>
          <Link to="/summary">
            <BrandIcon name="clinician-brief" />
            <Figures text={t('settings.data.share.openSummary')} />
          </Link>
        </Button>
      </div>
    </SettingsSection>
  );
}

export default function SettingsData() {
  const { t } = useTranslation();
  // The card's description is a claim about WHERE the diary is (M196 class).
  // "Your diary lives on this device" is the whole truth on an open instance
  // and half of it on a managed one, where the account also keeps an
  // end-to-end-encrypted copy on the operator's server. The download offer
  // below is identical either way; only the sentence above it changes.
  const { serverHoldsTheDiary } = useInstancePolicy();

  return (
    <SettingsSplit
      main={
        // `scroll-mt-20`: the backup nudge banner links here by hash, and the
        // pinned app header (see `app-wrapper.tsx`) would otherwise cover it.
        // The anchor is a wrapper rather than the section itself, so the id
        // travels with the heading and not with the box under it.
        <div id="your-data" className="scroll-mt-20">
          <SettingsSection
            label={t('settings.data.exportTitle')}
            description={t(serverHoldsTheDiary ? 'settings.data.descriptionManaged' : 'settings.data.description')}
            contentClassName="md:space-y-(--card-pad)"
          >
            <div className="space-y-4 md:space-y-3">
              <DownloadButtons />
              <div className="space-y-4 text-xs text-muted-foreground md:space-y-1 md:text-sm">
                <p>{t('settings.data.photosNote')}</p>
                <p>{t('settings.data.keysNote')}</p>
              </div>
            </div>
            <ImportBackupSection />
            <YazioImportSection />
          </SettingsSection>
        </div>
      }
      aside={
        <>
          <CopyForMyAiSection />

          <PhotoCacheCard />

          {/* LAST ON THE PAGE, on purpose. It appears only after a store read
              finds imported rows, so it must sit where nothing is below it:
              anywhere higher, its arrival would push the blocks under it down
              (DESIGN.md section 7). */}
          <YazioRemoveSection />
        </>
      }
    />
  );
}

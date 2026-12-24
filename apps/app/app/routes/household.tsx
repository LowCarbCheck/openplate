/**
 * Shared Family Vault (`/household`, M7 Spec 03, ADR-0011).
 *
 * Manages an end-to-end encrypted household vault separate from every adult's
 * personal diary blob:
 *  - Shared pantry / fridge items
 *  - Shared family recipes
 *  - Shared shopping list
 *  - Household allergy & life-phase matrix (including parent-owned dependent
 *    child profiles with zero child accounts or emails)
 *  - Adult member management (up to 6 adults) with typed fingerprint
 *    verification and mandatory `H_DEK` rotation on member removal
 *
 * Personal food logs, weight entries, fasts, and daily stool, urine, or
 * symptom check-ins never enter this vault.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { MetaFunction } from 'react-router';
import { BrandIcon } from '#app/components/brand-icons';

import { CONFIG } from '#app/config';
import { ChoiceChip } from '#app/components/choice-chip';
import { EmptyPanel } from '#app/components/empty-panel';
import { Figures } from '#app/components/figures';
import { IconTile } from '#app/components/icon-tile';
import { Link } from '#app/components/link';
import { LIST_CARD_ROW_CLASS } from '#app/components/list-row';
import { PageColumn, PageSplit } from '#app/components/page-frame';
import { PageIntro } from '#app/components/page-intro';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { useSyncSession } from '#app/components/sync-status';
import { SettingsSection, SETTINGS_INSET_CLASS } from '#app/components/settings/settings-section';
import { SectionEyebrow } from '#app/components/typography';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '#app/components/ui/alert-dialog';
import { Badge } from '#app/components/ui/badge';
import { Button } from '#app/components/ui/button';
import { Input } from '#app/components/ui/input';
import { NativeSelect } from '#app/components/ui/native-select';
import { Label } from '#app/components/ui/label';
import { Switch } from '#app/components/ui/switch';
import { Textarea } from '#app/components/ui/textarea';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { formatMacroNumberIn } from '#app/lib/format-macro-number';
import { listLocalPantryItems, type ReproductiveStatus } from '#app/lib/local-store';
import { randomUuid } from '#app/lib/uuid';
import { ALLERGENS, type Allergen } from '#app/services/vision/schema';
import { CHOICE_IDLE_CLASS, CHOICE_PICKED_CLASS } from '#app/lib/choice-class';
import { FOCUS_RING_INSET_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';
import { describeErrorForUser } from '#app/lib/sync/error-text';
import type { HouseholdSummary } from '#app/lib/sync/engine/client/http-client';
import {
  createNewHousehold,
  dissolveHouseholdVault,
  inviteHouseholdMember,
  loadHouseholds,
  openHouseholdVault,
  removeHouseholdMemberAndRotate,
  saveHouseholdVault,
  transferHouseholdOwner,
  type OpenedHouseholdVault,
} from '#app/lib/sync/household-actions';
import type { HouseholdVaultPayload } from '#app/lib/sync/household-vault';
import { ensureShareIdentity, readShareIdentity, type ShareIdentityView } from '#app/lib/sync/share-actions';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.household') }];

export const handle = {
  titleKey: 'household.title',
  title: 'Family vault',
  backTo: '/settings',
};

/** @throws a 404 Response on an instance with no core server configured. */
export function loader() {
  if (CONFIG.sync.syncServerUrl === null) throw new Response('Not Found', { status: 404 });
  return { householdRouteEnabled: true };
}

type HouseholdTab = 'pantry' | 'recipes' | 'shopping' | 'allergies';

type HouseholdPageState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'unavailable' }
  | { status: 'error'; message: string }
  | { status: 'empty'; households: HouseholdSummary[] }
  | { status: 'ready'; households: HouseholdSummary[]; opened: OpenedHouseholdVault };

/**
 * A list inside a `SettingsSection` box: its hairlines run to the edges of the box, which is the one card, and the
 * rows' words start where the words over the list start.
 */
const VAULT_LIST_CLASS =
  'divide-y divide-border border-t [--row-pad:1rem] -mx-4 md:-mx-(--card-pad) md:[--row-pad:var(--card-pad)]';

/** From `md` to 1200 px the page is one column, and there the lists come before the members, as on a phone. */
const ASIDE_LAST_CLASS = 'md:max-[75rem]:[&>[data-slot=page-split-aside]]:order-none';

/** The list ends the box, so its last row stands on the edge of the card. */
const VAULT_LIST_LAST_CLASS = '-mb-4 md:-mb-(--card-pad)';

/** One more subject under such a list, in the same box: its hairline runs to the edges too. */
const VAULT_PART_CLASS = 'border-t -mx-4 px-4 pt-4 md:-mx-(--card-pad) md:px-(--card-pad) md:pt-(--card-pad)';

/** The list opens the box: the edge of the card is its first line. */
const VAULT_LIST_FIRST_CLASS = 'border-t-0 -mt-4 md:-mt-(--card-pad)';

export default function HouseholdRoute(): ReactElement {
  const { t, i18n } = useTranslation();
  const session = useSyncSession();
  const [state, setState] = useState<HouseholdPageState>({ status: 'loading' });
  const [identity, setIdentity] = useState<ShareIdentityView | null>(null);
  const [activeTab, setActiveTab] = useState<HouseholdTab>('pantry');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Create household form
  const [newHouseholdName, setNewHouseholdName] = useState('');

  // Pantry add form
  const [pantryName, setPantryName] = useState('');
  const [pantryAmount, setPantryAmount] = useState('');

  // Recipe add form
  const [recipeTitle, setRecipeTitle] = useState('');
  const [recipeIngredients, setRecipeIngredients] = useState('');
  const [recipeNotes, setRecipeNotes] = useState('');

  // Shopping add form
  const [shoppingItemName, setShoppingItemName] = useState('');

  // Allergy / dependent child profile form
  const [profileLabel, setProfileLabel] = useState('');
  const [profileIsDependent, setProfileIsDependent] = useState(true);
  const [profileAllergens, setProfileAllergens] = useState<Allergen[]>([]);
  const [profileLifePhase, setProfileLifePhase] = useState<ReproductiveStatus | ''>('');

  // Invite adult member form
  const [inviteAccountId, setInviteAccountId] = useState('');
  const [invitePublicKey, setInvitePublicKey] = useState('');
  const [inviteFingerprint, setInviteFingerprint] = useState('');
  const [inviteLabel, setInviteLabel] = useState('');

  const refresh = useCallback(
    async (selectedId?: number) => {
      if (session.isResuming) return;
      if (session.account === null) {
        setState({ status: 'signed-out' });
        return;
      }
      setErrorText(null);
      try {
        const [listRead, idView] = await Promise.all([loadHouseholds(), readShareIdentity()]);
        setIdentity(idView);
        if (listRead.status === 'unavailable') {
          setState({ status: 'unavailable' });
          return;
        }
        const households = listRead.value;
        if (households.length === 0) {
          setState({ status: 'empty', households: [] });
          return;
        }
        const target =
          (selectedId !== undefined ? households.find((item) => item.id === selectedId) : undefined) ?? households[0];
        if (target === undefined) {
          setState({ status: 'empty', households: [] });
          return;
        }
        const openedRead = await openHouseholdVault(target);
        if (openedRead.status === 'unavailable') {
          setState({ status: 'unavailable' });
          return;
        }
        setState({ status: 'ready', households, opened: openedRead.value });
      } catch (error) {
        setState({ status: 'error', message: describeErrorForUser(error, t('household.errors.memberFailed')) });
      }
    },
    [session.account, session.isResuming, t],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function copyText(key: string, value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField((current) => (current === key ? null : current)), 2000);
    } catch {
      // Ignore clipboard denials in restricted contexts.
    }
  }

  async function handleGenerateIdentity(): Promise<void> {
    setBusy(true);
    setErrorText(null);
    try {
      const created = await ensureShareIdentity();
      setIdentity(created);
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('household.errors.memberFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateHousehold(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = newHouseholdName.trim();
    if (trimmed === '') return;
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      const created = await createNewHousehold(trimmed);
      if (created.status === 'unavailable') {
        setState({ status: 'unavailable' });
        return;
      }
      setNewHouseholdName('');
      const idView = await readShareIdentity();
      setIdentity(idView);
      setFeedback(t('household.messages.created'));
      await refresh(created.value.household.id);
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('household.errors.memberFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function persistPayload(nextPayload: HouseholdVaultPayload, successMessage: string): Promise<void> {
    if (state.status !== 'ready') return;
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      const outcome = await saveHouseholdVault({
        household: state.opened.household,
        baseVersion: state.opened.blobVersion,
        keyVersion: state.opened.keyVersion,
        payload: nextPayload,
      });
      if (outcome.status === 'saved') {
        setState({
          ...state,
          opened: {
            ...state.opened,
            blobVersion: outcome.newVersion,
            keyVersion: outcome.keyVersion,
            payload: nextPayload,
          },
        });
        setFeedback(successMessage);
        return;
      }
      setErrorText(t('household.errors.conflict'));
      await refresh(state.opened.household.id);
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('household.errors.memberFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddPantryItem(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (state.status !== 'ready') return;
    const name = pantryName.trim();
    if (name === '') return;
    const parsedAmount = pantryAmount.trim() === '' ? null : Number(pantryAmount.trim());
    const safeAmount = parsedAmount !== null && Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : null;
    const now = Date.now();
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      pantryItems: [
        ...state.opened.payload.pantryItems,
        {
          id: randomUuid(),
          name,
          amount: safeAmount,
          unit: safeAmount === null ? null : 'g',
          category: 'other',
          source: 'manual',
          createdAt: now,
          updatedAt: now,
        },
      ],
      updatedAt: now,
    };
    setPantryName('');
    setPantryAmount('');
    await persistPayload(next, t('household.messages.saved'));
  }

  async function handleImportMyPantry(): Promise<void> {
    if (state.status !== 'ready') return;
    const localItems = await listLocalPantryItems();
    if (localItems.length === 0) {
      setFeedback(t('household.pantry.nothingToImport'));
      return;
    }
    const existingNames = new Set(state.opened.payload.pantryItems.map((item) => item.name.toLowerCase()));
    const fresh = localItems.filter((item) => !existingNames.has(item.name.toLowerCase()));
    if (fresh.length === 0) {
      setFeedback(t('household.pantry.nothingToImport'));
      return;
    }
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      pantryItems: [...state.opened.payload.pantryItems, ...fresh],
      updatedAt: Date.now(),
    };
    await persistPayload(next, t('household.pantry.importedCount', { count: fresh.length }));
  }

  async function handleRemovePantryItem(id: string): Promise<void> {
    if (state.status !== 'ready') return;
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      pantryItems: state.opened.payload.pantryItems.filter((item) => item.id !== id),
      updatedAt: Date.now(),
    };
    await persistPayload(next, t('household.messages.saved'));
  }

  async function handleAddRecipe(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (state.status !== 'ready') return;
    const title = recipeTitle.trim();
    if (title === '') return;
    const ingredients = recipeIngredients
      .split(/[\n,]/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const now = Date.now();
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      recipes: [
        ...state.opened.payload.recipes,
        {
          id: randomUuid(),
          title,
          ingredients,
          notes: recipeNotes.trim() || null,
          updatedAt: now,
        },
      ],
      updatedAt: now,
    };
    setRecipeTitle('');
    setRecipeIngredients('');
    setRecipeNotes('');
    await persistPayload(next, t('household.messages.saved'));
  }

  async function handleRemoveRecipe(id: string): Promise<void> {
    if (state.status !== 'ready') return;
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      recipes: state.opened.payload.recipes.filter((item) => item.id !== id),
      updatedAt: Date.now(),
    };
    await persistPayload(next, t('household.messages.saved'));
  }

  async function handleAddShoppingItem(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (state.status !== 'ready') return;
    const name = shoppingItemName.trim();
    if (name === '') return;
    const now = Date.now();
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      shoppingList: [...state.opened.payload.shoppingList, { id: randomUuid(), name, checked: false, updatedAt: now }],
      updatedAt: now,
    };
    setShoppingItemName('');
    await persistPayload(next, t('household.messages.saved'));
  }

  async function handleToggleShoppingItem(id: string): Promise<void> {
    if (state.status !== 'ready') return;
    const now = Date.now();
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      shoppingList: state.opened.payload.shoppingList.map((item) =>
        item.id === id ? { ...item, checked: !item.checked, updatedAt: now } : item,
      ),
      updatedAt: now,
    };
    await persistPayload(next, t('household.messages.saved'));
  }

  async function handleClearCheckedShopping(): Promise<void> {
    if (state.status !== 'ready') return;
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      shoppingList: state.opened.payload.shoppingList.filter((item) => !item.checked),
      updatedAt: Date.now(),
    };
    await persistPayload(next, t('household.messages.saved'));
  }

  function toggleProfileAllergen(allergen: Allergen): void {
    setProfileAllergens((prev) =>
      prev.includes(allergen) ? prev.filter((item) => item !== allergen) : [...prev, allergen],
    );
  }

  async function handleAddAllergyProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (state.status !== 'ready') return;
    const label = profileLabel.trim();
    if (label === '') return;
    const now = Date.now();
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      allergyProfiles: [
        ...state.opened.payload.allergyProfiles,
        {
          id: randomUuid(),
          label,
          isDependent: profileIsDependent,
          allergens: [...profileAllergens],
          reproductiveStatus: profileIsDependent || profileLifePhase === '' ? null : profileLifePhase,
        },
      ],
      updatedAt: now,
    };
    setProfileLabel('');
    setProfileAllergens([]);
    setProfileLifePhase('');
    await persistPayload(next, t('household.messages.saved'));
  }

  async function handleRemoveAllergyProfile(id: string): Promise<void> {
    if (state.status !== 'ready') return;
    const next: HouseholdVaultPayload = {
      ...state.opened.payload,
      allergyProfiles: state.opened.payload.allergyProfiles.filter((item) => item.id !== id),
      updatedAt: Date.now(),
    };
    await persistPayload(next, t('household.messages.saved'));
  }

  async function handleInviteMember(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (state.status !== 'ready') return;
    const accountId = Number(inviteAccountId.trim());
    if (!Number.isInteger(accountId) || accountId <= 0) {
      setErrorText(t('household.errors.invalidAccountId'));
      return;
    }
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      const outcome = await inviteHouseholdMember({
        household: state.opened.household,
        accountId,
        publicKeyBase64: invitePublicKey,
        typedFingerprint: inviteFingerprint,
        label: inviteLabel,
      });
      if (outcome.status === 'added') {
        setInviteAccountId('');
        setInvitePublicKey('');
        setInviteFingerprint('');
        setInviteLabel('');
        setFeedback(t('household.messages.memberAdded'));
        await refresh(state.opened.household.id);
        return;
      }
      if (outcome.status === 'fingerprint-mismatch') {
        setErrorText(t('household.errors.fingerprintMismatch'));
        return;
      }
      if (outcome.status === 'invalid-key') {
        setErrorText(t('household.errors.invalidKey'));
        return;
      }
      if (outcome.status === 'conflict') {
        setErrorText(t('household.errors.memberConflict', { reason: outcome.reason }));
        return;
      }
      setErrorText(t('household.errors.memberFailed'));
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('household.errors.memberFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(targetAccountId: number): Promise<void> {
    if (state.status !== 'ready') return;
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      const outcome = await removeHouseholdMemberAndRotate({
        household: state.opened.household,
        targetAccountId,
        currentPayload: state.opened.payload,
      });
      if (outcome.status === 'removed') {
        setFeedback(t('household.messages.memberRemoved', { keyVersion: outcome.newKeyVersion }));
        await refresh(state.opened.household.id);
        return;
      }
      if (outcome.status === 'missing-member-keys') {
        setErrorText(t('household.errors.missingMemberKeys', { ids: outcome.missingAccountIds.join(', ') }));
        return;
      }
      setErrorText(t('household.errors.memberFailed'));
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('household.errors.memberFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function handleTransferOwner(newOwnerAccountId: number): Promise<void> {
    if (state.status !== 'ready') return;
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      const outcome = await transferHouseholdOwner({
        householdId: state.opened.household.id,
        newOwnerAccountId,
      });
      if (outcome.status === 'transferred') {
        setFeedback(t('household.messages.ownerTransferred'));
        await refresh(state.opened.household.id);
        return;
      }
      setErrorText(t('household.errors.memberFailed'));
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('household.errors.memberFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function handleDissolve(): Promise<void> {
    if (state.status !== 'ready') return;
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      await dissolveHouseholdVault(state.opened.household.id);
      setFeedback(t('household.messages.dissolved'));
      await refresh();
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('household.errors.memberFailed')));
    } finally {
      setBusy(false);
    }
  }

  const hasCheckedShopping = state.status === 'ready' && state.opened.payload.shoppingList.some((item) => item.checked);

  return (
    <PageColumn data-slot="household-page" width="full" className="space-y-6 md:space-y-8">
      <PageIntro data-slot="household-privacy-notice" icon="household" title={t('household.privacy.title')}>
        <p>{t('household.privacy.body')}</p>
      </PageIntro>

      {feedback !== null && (
        <output
          data-slot="household-feedback"
          className="block border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm text-foreground"
          aria-live="polite"
        >
          {feedback}
        </output>
      )}

      {errorText !== null && (
        <div
          role="alert"
          data-slot="household-error"
          className="border border-destructive/50 bg-destructive/10 px-4 py-2.5 text-sm text-destructive-ink"
        >
          {errorText}
        </div>
      )}

      {state.status === 'loading' && (
        <div className={cn(SETTINGS_INSET_CLASS, 'flex min-h-[180px] items-center justify-center px-4 py-8')}>
          <BrandIcon name="loader" className="size-5 animate-spin text-muted-foreground" />
        </div>
      )}

      {state.status === 'signed-out' && (
        <div className="md:max-w-reading">
          <SettingsSection repeatsPageTitle label={t('household.title')} description={t('household.intro')}>
            <div className="space-y-3 md:space-y-4">
              <p className="text-sm text-muted-foreground">{t('household.needsSession')}</p>
              <Button
                asChild
                variant="outline"
                className="h-auto min-h-11 max-w-full whitespace-normal py-2.5 text-left md:min-h-9 md:py-1.5"
              >
                <Link to="/settings/account">{t('household.needsSessionCta')}</Link>
              </Button>
            </div>
          </SettingsSection>
        </div>
      )}

      {state.status === 'unavailable' && (
        <div className="md:max-w-reading">
          <SettingsSection repeatsPageTitle label={t('household.title')} description={t('household.intro')}>
            <p className="text-sm text-muted-foreground">{t('household.unavailable')}</p>
          </SettingsSection>
        </div>
      )}

      {state.status === 'error' && (
        <div className="md:max-w-reading">
          <SettingsSection repeatsPageTitle label={t('household.title')}>
            <div className="space-y-3 md:space-y-4">
              <p className="text-sm text-destructive-ink">{state.message}</p>
              <Button type="button" variant="outline" onClick={() => void refresh()}>
                {t('household.retry')}
              </Button>
            </div>
          </SettingsSection>
        </div>
      )}

      {state.status === 'empty' && (
        <PageSplit
          phoneOrder="main-first"
          className={ASIDE_LAST_CLASS}
          main={
            <SettingsSection label={t('household.create.title')} description={t('household.create.description')}>
              <form onSubmit={(event) => void handleCreateHousehold(event)} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="household-name">{t('household.create.nameLabel')}</Label>
                  <Input
                    id="household-name"
                    data-slot="household-name-input"
                    value={newHouseholdName}
                    maxLength={80}
                    placeholder={t('household.create.namePlaceholder')}
                    required
                    onChange={(event) => setNewHouseholdName(event.target.value)}
                  />
                </div>
                <Button
                  type="submit"
                  data-slot="household-create-submit"
                  className="h-auto min-h-11 max-w-full whitespace-normal py-2.5 md:min-h-9 md:py-1.5"
                  disabled={busy}
                >
                  <BrandIcon name="household" className="size-4 shrink-0" />
                  {t('household.create.submit')}
                </Button>
              </form>
            </SettingsSection>
          }
          aside={
            <MemberIdentitySection
              accountId={session.account?.id ?? null}
              identity={identity}
              busy={busy}
              copiedField={copiedField}
              onGenerate={() => void handleGenerateIdentity()}
              onCopy={copyText}
            />
          }
        />
      )}

      {state.status === 'ready' && (
        <PageSplit
          phoneOrder="main-first"
          className={ASIDE_LAST_CLASS}
          main={
            <>
              {/* A phone keeps the vault's name and its tabs in a box. From `md` they are the heading of this column. */}
              <div
                className={cn(
                  SETTINGS_INSET_CLASS,
                  'space-y-4 px-4 py-4 md:space-y-6 md:border-0 md:bg-transparent md:p-0',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-2">
                    <h2
                      data-slot="household-active-name"
                      className="text-xl font-semibold leading-tight tracking-tight text-foreground"
                    >
                      {state.opened.household.name}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">
                        {t('household.memberCount', {
                          count: state.opened.household.members.length,
                          max: state.opened.household.maxMembers,
                        })}
                      </Badge>
                      <Badge variant="outline">{t('household.keyVersion', { version: state.opened.keyVersion })}</Badge>
                      <Badge variant="outline">
                        {state.opened.household.myRole === 'owner' ?
                          t('household.roles.owner')
                        : t('household.roles.member')}
                      </Badge>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-10 md:h-8"
                    disabled={busy}
                    onClick={() => void refresh(state.opened.household.id)}
                  >
                    <BrandIcon name="refresh" className="size-4" />
                    {t('household.refresh')}
                  </Button>
                </div>

                {state.households.length > 1 && (
                  <div className="flex flex-wrap gap-2 border-t border-border pt-3 md:border-t-0 md:pt-0">
                    {state.households.map((item) => (
                      <Button
                        key={item.id}
                        type="button"
                        size="sm"
                        variant={item.id === state.opened.household.id ? 'picked' : 'outline'}
                        onClick={() => void refresh(item.id)}
                      >
                        {item.name}
                      </Button>
                    ))}
                  </div>
                )}

                <div
                  role="tablist"
                  data-slot="household-tabs"
                  className="grid grid-cols-2 gap-2 border-t border-border pt-3 sm:grid-cols-4 md:flex md:w-fit md:max-w-full md:gap-0 md:border md:bg-card md:p-px"
                >
                  {(
                    [
                      {
                        id: 'pantry',
                        icon: 'pantry',
                        label: t('household.tabs.pantry'),
                        count: state.opened.payload.pantryItems.length,
                      },
                      {
                        id: 'recipes',
                        icon: 'recipes',
                        label: t('household.tabs.recipes'),
                        count: state.opened.payload.recipes.length,
                      },
                      {
                        id: 'shopping',
                        icon: 'shopping-list',
                        label: t('household.tabs.shopping'),
                        count: state.opened.payload.shoppingList.length,
                      },
                      {
                        id: 'allergies',
                        icon: 'shield-alert',
                        label: t('household.tabs.allergies'),
                        count: state.opened.payload.allergyProfiles.length,
                      },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === tab.id}
                      data-slot={`household-tab-${tab.id}`}
                      onClick={() => setActiveTab(tab.id)}
                      // Four boxes in a grid on a phone, one switch in one frame from `md`, where the words need no icon.
                      className={cn(
                        'flex min-h-12 items-center gap-2 border px-3 py-2 text-left text-[13px] font-medium transition-colors',
                        'md:min-h-8 md:min-w-0 md:border-0 md:px-4 md:py-1 md:text-sm',
                        FOCUS_RING_INSET_CLASS,
                        activeTab === tab.id ?
                          CHOICE_PICKED_CLASS
                        : cn(CHOICE_IDLE_CLASS, 'md:bg-transparent md:text-muted-foreground md:hover:text-foreground'),
                      )}
                    >
                      <BrandIcon name={tab.icon} className="size-[18px] md:hidden" />
                      <span className="min-w-0 flex-1 truncate">{tab.label}</span>
                      <span className="text-xs tabular-nums opacity-80">{tab.count}</span>
                    </button>
                  ))}
                </div>
              </div>

              {activeTab === 'pantry' && (
                <SettingsSection label={t('household.pantry.title')} description={t('household.pantry.description')}>
                  <div className="space-y-4 md:space-y-6">
                    <form
                      onSubmit={(event) => void handleAddPantryItem(event)}
                      className="flex flex-col gap-2 sm:flex-row"
                    >
                      <Input
                        data-slot="household-pantry-name"
                        value={pantryName}
                        placeholder={t('household.pantry.namePlaceholder')}
                        onChange={(event) => setPantryName(event.target.value)}
                        className="sm:flex-1"
                      />
                      <Input
                        value={pantryAmount}
                        inputMode="decimal"
                        placeholder={t('household.pantry.amountPlaceholder')}
                        onChange={(event) => setPantryAmount(event.target.value)}
                        className="sm:w-28"
                      />
                      <Button type="submit" data-slot="household-pantry-add" className="shrink-0" disabled={busy}>
                        <BrandIcon name="add" className="size-4" />
                        {t('household.pantry.add')}
                      </Button>
                    </form>

                    {/* The second way to fill the list, so it stands closer to the first than to the list. */}
                    <div className="flex md:-mt-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 md:h-8"
                        disabled={busy}
                        onClick={() => void handleImportMyPantry()}
                      >
                        {t('household.pantry.importLocal')}
                      </Button>
                    </div>

                    {state.opened.payload.pantryItems.length === 0 ?
                      <EmptyPanel icon="pantry">{t('household.pantry.empty')}</EmptyPanel>
                    : <ul data-slot="household-pantry-list" className={cn(VAULT_LIST_CLASS, VAULT_LIST_LAST_CLASS)}>
                        {state.opened.payload.pantryItems.map((item) => (
                          <li key={item.id} className={cn(LIST_CARD_ROW_CLASS, 'py-1.5 text-sm md:py-1.5')}>
                            <span className="min-w-0 flex-1 font-medium">{item.name}</span>
                            {item.amount !== null && (
                              <span className="shrink-0 tabular-nums text-muted-foreground">
                                {formatMacroNumberIn(i18n.language, item.amount)}
                                {item.unit === null ? '' : ` ${item.unit}`}
                              </span>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={t('household.removeItem', { name: item.name })}
                              disabled={busy}
                              onClick={() => void handleRemovePantryItem(item.id)}
                            >
                              <BrandIcon name="trash" className="size-4 text-muted-foreground md:size-5" />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    }
                  </div>
                </SettingsSection>
              )}

              {activeTab === 'recipes' && (
                <SettingsSection label={t('household.recipes.title')} description={t('household.recipes.description')}>
                  <div className="space-y-4 md:space-y-6">
                    <form onSubmit={(event) => void handleAddRecipe(event)} className="space-y-3 md:space-y-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="recipe-title">{t('household.recipes.titleLabel')}</Label>
                        <Input
                          id="recipe-title"
                          data-slot="household-recipe-title"
                          value={recipeTitle}
                          placeholder={t('household.recipes.titlePlaceholder')}
                          required
                          onChange={(event) => setRecipeTitle(event.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="recipe-ingredients">{t('household.recipes.ingredientsLabel')}</Label>
                        <Textarea
                          id="recipe-ingredients"
                          data-slot="household-recipe-ingredients"
                          rows={3}
                          value={recipeIngredients}
                          placeholder={t('household.recipes.ingredientsPlaceholder')}
                          onChange={(event) => setRecipeIngredients(event.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="recipe-notes">{t('household.recipes.notesLabel')}</Label>
                        <Input
                          id="recipe-notes"
                          value={recipeNotes}
                          placeholder={t('household.recipes.notesPlaceholder')}
                          onChange={(event) => setRecipeNotes(event.target.value)}
                        />
                      </div>
                      <Button type="submit" data-slot="household-recipe-add" disabled={busy}>
                        <BrandIcon name="add" className="size-4" />
                        {t('household.recipes.add')}
                      </Button>
                    </form>

                    {state.opened.payload.recipes.length === 0 ?
                      <EmptyPanel icon="recipes">{t('household.recipes.empty')}</EmptyPanel>
                    : <ul data-slot="household-recipes-list" className={cn(VAULT_LIST_CLASS, VAULT_LIST_LAST_CLASS)}>
                        {state.opened.payload.recipes.map((recipe) => (
                          <li
                            key={recipe.id}
                            className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-(--row-pad) py-3.5 text-sm"
                          >
                            <IconTile name="recipes" />
                            <p className="text-[15px] font-medium text-foreground md:text-sm">{recipe.title}</p>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={t('household.removeItem', { name: recipe.title })}
                              disabled={busy}
                              onClick={() => void handleRemoveRecipe(recipe.id)}
                            >
                              <BrandIcon name="trash" className="size-4 text-muted-foreground md:size-5" />
                            </Button>
                            {recipe.ingredients.length > 0 && (
                              <p className="col-span-full leading-relaxed text-muted-foreground md:col-span-1 md:col-start-2">
                                {recipe.ingredients.join(', ')}
                              </p>
                            )}
                            {recipe.notes !== null && (
                              <p className="col-span-full leading-relaxed text-foreground md:col-span-1 md:col-start-2">
                                {recipe.notes}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    }
                  </div>
                </SettingsSection>
              )}

              {activeTab === 'shopping' && (
                <SettingsSection
                  label={t('household.shopping.title')}
                  description={t('household.shopping.description')}
                >
                  <div className="space-y-4 md:space-y-6">
                    <form onSubmit={(event) => void handleAddShoppingItem(event)} className="flex gap-2">
                      <Input
                        data-slot="household-shopping-input"
                        value={shoppingItemName}
                        placeholder={t('household.shopping.placeholder')}
                        onChange={(event) => setShoppingItemName(event.target.value)}
                      />
                      <Button type="submit" data-slot="household-shopping-add" className="shrink-0" disabled={busy}>
                        <BrandIcon name="add" className="size-4" />
                        {t('household.shopping.add')}
                      </Button>
                    </form>

                    {state.opened.payload.shoppingList.length === 0 ?
                      <EmptyPanel icon="shopping-list">{t('household.shopping.empty')}</EmptyPanel>
                    : <>
                        <ul
                          data-slot="household-shopping-list"
                          // The list is the end of the card until a checked item brings the button under it.
                          className={cn(VAULT_LIST_CLASS, hasCheckedShopping ? 'border-b' : VAULT_LIST_LAST_CLASS)}
                        >
                          {state.opened.payload.shoppingList.map((item) => (
                            <li key={item.id} className={cn(LIST_CARD_ROW_CLASS, 'py-1.5 text-sm md:py-1.5')}>
                              <label className="flex min-h-9 flex-1 cursor-pointer items-center gap-3">
                                <input
                                  type="checkbox"
                                  checked={item.checked}
                                  disabled={busy}
                                  onChange={() => void handleToggleShoppingItem(item.id)}
                                  className="size-4 accent-primary"
                                />
                                <span className={cn(item.checked && 'text-muted-foreground line-through')}>
                                  {item.name}
                                </span>
                              </label>
                            </li>
                          ))}
                        </ul>
                        {hasCheckedShopping && (
                          <div className="flex">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => void handleClearCheckedShopping()}
                            >
                              {t('household.shopping.clearChecked')}
                            </Button>
                          </div>
                        )}
                      </>
                    }
                  </div>
                </SettingsSection>
              )}

              {activeTab === 'allergies' && (
                <SettingsSection
                  label={t('household.allergies.title')}
                  description={t('household.allergies.description')}
                >
                  <div className="space-y-5">
                    <form onSubmit={(event) => void handleAddAllergyProfile(event)} className="space-y-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="allergy-profile-label">{t('household.allergies.nameLabel')}</Label>
                        <Input
                          id="allergy-profile-label"
                          data-slot="household-allergy-name"
                          value={profileLabel}
                          maxLength={60}
                          placeholder={t('household.allergies.namePlaceholder')}
                          required
                          onChange={(event) => setProfileLabel(event.target.value)}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-4 bg-muted/50 px-3 py-3 md:p-4">
                        <div className="space-y-0.5">
                          <Label htmlFor="allergy-profile-dependent" className="text-sm font-medium">
                            {t('household.allergies.dependentLabel')}
                          </Label>
                          <p className="text-xs text-muted-foreground">{t('household.allergies.dependentHint')}</p>
                        </div>
                        <Switch
                          id="allergy-profile-dependent"
                          data-slot="household-allergy-dependent"
                          checked={profileIsDependent}
                          onCheckedChange={setProfileIsDependent}
                        />
                      </div>

                      <div className="space-y-2">
                        <p className="text-sm font-medium">{t('household.allergies.allergensLabel')}</p>
                        <div className="flex flex-wrap gap-2">
                          {ALLERGENS.map((allergen) => {
                            const active = profileAllergens.includes(allergen);
                            return (
                              <ChoiceChip
                                key={allergen}
                                size="sm"
                                isPressed={active}
                                data-slot={`household-allergen-${allergen}`}
                                onClick={() => toggleProfileAllergen(allergen)}
                              >
                                {t(`allergens.name.${allergen}`, { defaultValue: allergen })}
                              </ChoiceChip>
                            );
                          })}
                        </div>
                      </div>

                      {!profileIsDependent && (
                        <div className="space-y-1.5">
                          <Label htmlFor="allergy-life-phase">{t('household.allergies.lifePhaseLabel')}</Label>
                          <NativeSelect
                            id="allergy-life-phase"
                            value={profileLifePhase}
                            onChange={(event) => {
                              const v = event.target.value;
                              setProfileLifePhase(v === 'pregnant' || v === 'lactating' ? v : '');
                            }}
                          >
                            <option value="">{t('household.allergies.lifePhaseNone')}</option>
                            <option value="pregnant">{t('household.allergies.lifePhasePregnant')}</option>
                            <option value="lactating">{t('household.allergies.lifePhaseLactating')}</option>
                          </NativeSelect>
                        </div>
                      )}

                      <Button type="submit" data-slot="household-allergy-add" disabled={busy}>
                        <BrandIcon name="add" className="size-4" />
                        {t('household.allergies.add')}
                      </Button>
                    </form>

                    <div>
                      {state.opened.payload.allergyProfiles.length === 0 ?
                        <EmptyPanel icon="child" className="mb-5 md:mb-6">
                          {t('household.allergies.empty')}
                        </EmptyPanel>
                      : <ul data-slot="household-allergies-list" className={VAULT_LIST_CLASS}>
                          {state.opened.payload.allergyProfiles.map((profile) => (
                            <li
                              key={profile.id}
                              className="flex items-start justify-between gap-3 px-(--row-pad) py-3.5 text-sm"
                            >
                              <IconTile name={profile.isDependent ? 'child' : 'account'} />
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[15px] font-medium text-foreground md:text-sm">
                                    {profile.label}
                                  </span>
                                  {profile.isDependent && (
                                    <Badge variant="secondary">{t('household.allergies.dependentBadge')}</Badge>
                                  )}
                                </div>
                                <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                                  {profile.allergens.length === 0 && t('household.allergies.noAllergens')}
                                  {profile.allergens.map((allergen) => (
                                    <Badge key={allergen} variant="outline">
                                      {t(`allergens.name.${allergen}`, { defaultValue: allergen })}
                                    </Badge>
                                  ))}
                                </div>
                              </div>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={t('household.removeItem', { name: profile.label })}
                                disabled={busy}
                                onClick={() => void handleRemoveAllergyProfile(profile.id)}
                              >
                                <BrandIcon name="trash" className="size-4 text-muted-foreground md:size-5" />
                              </Button>
                            </li>
                          ))}
                        </ul>
                      }

                      <div className={VAULT_PART_CLASS}>
                        <Link
                          to="/label-check"
                          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                        >
                          {t('household.allergies.openLabelCheck')}
                        </Link>
                      </div>
                    </div>
                  </div>
                </SettingsSection>
              )}
            </>
          }
          aside={
            <>
              <SettingsSection
                label={t('household.members.title')}
                description={t('household.members.description', { max: state.opened.household.maxMembers })}
              >
                <div data-slot="household-members">
                  <ul className={cn(VAULT_LIST_CLASS, VAULT_LIST_FIRST_CLASS, 'last:-mb-4 md:last:-mb-(--card-pad)')}>
                    {state.opened.household.members.map((member) => {
                      const isSelf = member.accountId === session.account?.id;
                      const canManage = state.opened.household.myRole === 'owner' && !isSelf;
                      return (
                        <li
                          key={member.accountId}
                          className="flex flex-wrap items-center gap-3 px-(--row-pad) py-3 text-sm md:py-4"
                        >
                          <IconTile name="account" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium">
                                <Figures text={t('household.members.accountLabel', { id: member.accountId })} />
                                {isSelf ? ` (${t('household.members.you')})` : ''}
                              </span>
                              <Badge variant={member.role === 'owner' ? 'secondary' : 'outline'}>
                                {member.role === 'owner' ? t('household.roles.owner') : t('household.roles.member')}
                              </Badge>
                            </div>
                            <p className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                              <BrandIcon name="key" className="size-3.5" />
                              {member.recipientKeyFingerprint.slice(0, 14)}
                            </p>
                          </div>

                          {canManage && (
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => void handleTransferOwner(member.accountId)}
                              >
                                {t('household.members.makeOwner')}
                              </Button>
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <Button
                                    type="button"
                                    variant="destructive"
                                    size="sm"
                                    // One red bar a member is too loud beside the lists: from `md` it is the red outline.
                                    className="md:border md:border-destructive/40 md:bg-background md:text-destructive-ink md:hover:bg-destructive/10 dark:md:bg-transparent"
                                    disabled={busy}
                                  >
                                    {t('household.members.removeAndRotate')}
                                  </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>{t('household.members.removeDialogTitle')}</AlertDialogTitle>
                                    <AlertDialogDescription>
                                      {t('household.members.removeDialogBody', {
                                        id: member.accountId,
                                        nextVersion: state.opened.keyVersion + 1,
                                      })}
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>{t('household.cancel')}</AlertDialogCancel>
                                    <AlertDialogAction onClick={() => void handleRemoveMember(member.accountId)}>
                                      {t('household.members.removeAndRotate')}
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>

                  {state.opened.household.myRole === 'owner' &&
                    state.opened.household.members.length < state.opened.household.maxMembers && (
                      <form
                        onSubmit={(event) => void handleInviteMember(event)}
                        className={cn(
                          VAULT_PART_CLASS,
                          'space-y-3 pb-4 last:pb-0 md:space-y-4 md:pb-(--card-pad) md:last:pb-0',
                        )}
                      >
                        <h3 className="text-[15px] font-semibold text-foreground md:text-lg md:tracking-tight">
                          {t('household.invite.title')}
                        </h3>
                        <p className="text-sm leading-relaxed text-muted-foreground">
                          <Figures text={t('household.invite.description')} />
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2 md:gap-4 min-[75rem]:grid-cols-1">
                          <div className="space-y-1.5">
                            <Label htmlFor="invite-account-id">{t('household.invite.accountIdLabel')}</Label>
                            <Input
                              id="invite-account-id"
                              className="tabular-nums"
                              inputMode="numeric"
                              value={inviteAccountId}
                              placeholder="42"
                              required
                              onChange={(event) => setInviteAccountId(event.target.value)}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="invite-label">{t('household.invite.labelField')}</Label>
                            <Input
                              id="invite-label"
                              value={inviteLabel}
                              placeholder={t('household.invite.labelPlaceholder')}
                              onChange={(event) => setInviteLabel(event.target.value)}
                            />
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="invite-public-key">{t('household.invite.publicKeyLabel')}</Label>
                          <Input
                            id="invite-public-key"
                            // The key is code, the hint that stands in for it is a sentence.
                            className="font-mono placeholder:font-body md:text-[13px]"
                            value={invitePublicKey}
                            placeholder={t('household.invite.publicKeyPlaceholder')}
                            required
                            onChange={(event) => setInvitePublicKey(event.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5 bg-muted/50 p-3.5 md:p-4">
                          <Label htmlFor="invite-fingerprint" className="flex items-center gap-2">
                            <BrandIcon name="shield-check" className="size-4 text-primary" />
                            <Figures text={t('household.invite.fingerprintLabel')} />
                          </Label>
                          <Input
                            id="invite-fingerprint"
                            className="h-12 bg-background font-mono text-base tracking-widest md:h-9 md:text-sm"
                            value={inviteFingerprint}
                            placeholder="ABCD-EFGH-JKLM"
                            required
                            onChange={(event) => setInviteFingerprint(event.target.value)}
                          />
                        </div>
                        {/* Longer than the side column in German, so from `md` its words may take a second line. */}
                        <Button
                          type="submit"
                          variant="outline"
                          disabled={busy}
                          className="md:h-auto md:min-h-9 md:max-w-full md:py-1.5 md:text-left md:whitespace-normal"
                        >
                          <BrandIcon name="user-plus" className="size-4" />
                          {t('household.invite.submit')}
                        </Button>
                      </form>
                    )}

                  {state.opened.household.myRole === 'owner' && (
                    <div className={VAULT_PART_CLASS}>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button type="button" variant="destructive-outline" size="sm" disabled={busy}>
                            {t('household.dissolve.button')}
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>{t('household.dissolve.title')}</AlertDialogTitle>
                            <AlertDialogDescription>{t('household.dissolve.body')}</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                            <AlertDialogAction onClick={() => void handleDissolve()}>
                              {t('household.dissolve.confirm')}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  )}
                </div>
              </SettingsSection>

              <MemberIdentitySection
                accountId={session.account?.id ?? null}
                identity={identity}
                busy={busy}
                copiedField={copiedField}
                onGenerate={() => void handleGenerateIdentity()}
                onCopy={copyText}
              />
            </>
          }
        />
      )}
    </PageColumn>
  );
}

function MemberIdentitySection({
  accountId,
  identity,
  busy,
  copiedField,
  onGenerate,
  onCopy,
}: {
  accountId: number | null;
  identity: ShareIdentityView | null;
  busy: boolean;
  copiedField: string | null;
  onGenerate: () => void;
  onCopy: (key: string, value: string) => Promise<void>;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <SettingsSection label={t('household.identity.title')} description={t('household.identity.description')}>
      {
        identity === null ?
          <Button type="button" variant="outline" disabled={busy} onClick={onGenerate}>
            <BrandIcon name="key" className="size-4" />
            {t('household.identity.generate')}
          </Button>
          // Three facts to copy, as the rows of this one card.
        : <div className={cn(VAULT_LIST_CLASS, VAULT_LIST_FIRST_CLASS, VAULT_LIST_LAST_CLASS, 'text-sm')}>
            <div className="flex flex-wrap items-end justify-between gap-3 px-(--row-pad) py-3.5 md:py-4">
              <div className="min-w-0 space-y-1">
                <SectionEyebrow>{t('household.identity.fingerprint')}</SectionEyebrow>
                <p className="font-mono text-xl font-semibold leading-tight tracking-wider sm:text-2xl md:text-xl">
                  {identity.fingerprintDisplay}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 md:h-8"
                onClick={() => void onCopy('fingerprint', identity.fingerprintDisplay)}
              >
                <BrandIcon name={copiedField === 'fingerprint' ? 'check' : 'copy'} className="size-4" />
                {copiedField === 'fingerprint' ? t('household.copied') : t('household.copy')}
              </Button>
            </div>
            {accountId !== null && (
              <div className="flex min-h-12 items-center justify-between gap-2 px-(--row-pad) py-2">
                <span className="text-muted-foreground">{t('household.identity.accountId')}</span>
                <span className="text-base font-semibold tabular-nums md:text-sm">{accountId}</span>
              </div>
            )}
            <div className="flex min-h-12 items-center justify-between gap-3 px-(--row-pad) py-2 md:py-3">
              <div className="min-w-0 flex-1">
                <p className="text-muted-foreground">{t('household.identity.publicKey')}</p>
                <p className="truncate font-mono text-xs">{identity.publicKeyBase64}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 md:h-8"
                onClick={() => void onCopy('publicKey', identity.publicKeyBase64)}
              >
                <BrandIcon name={copiedField === 'publicKey' ? 'check' : 'copy'} className="size-4" />
                {copiedField === 'publicKey' ? t('household.copied') : t('household.copy')}
              </Button>
            </div>
          </div>

      }
    </SettingsSection>
  );
}

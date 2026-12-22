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
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBasket,
  Trash2,
  UserPlus,
  Users,
  UtensilsCrossed,
} from 'lucide-react';

import { CONFIG } from '#app/config';
import { Link } from '#app/components/link';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { useSyncSession } from '#app/components/sync-status';
import { SettingsSection, SETTINGS_INSET_CLASS } from '#app/components/settings/settings-section';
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
import { Label } from '#app/components/ui/label';
import { Switch } from '#app/components/ui/switch';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { listLocalPantryItems, type ReproductiveStatus } from '#app/lib/local-store';
import { randomUuid } from '#app/lib/uuid';
import { ALLERGENS, type Allergen } from '#app/services/vision/schema';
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

export default function HouseholdRoute(): ReactElement {
  const { t } = useTranslation();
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
      shoppingList: [
        ...state.opened.payload.shoppingList,
        { id: randomUuid(), name, checked: false, updatedAt: now },
      ],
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

  return (
    <div data-slot="household-page" className="mx-auto max-w-2xl space-y-6">
      <div
        data-slot="household-privacy-notice"
        className={cn(SETTINGS_INSET_CLASS, 'flex items-start gap-3 px-4 py-3.5 text-sm')}
      >
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium text-foreground">{t('household.privacy.title')}</p>
          <p className="text-muted-foreground">{t('household.privacy.body')}</p>
        </div>
      </div>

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
          className="border border-destructive/50 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
        >
          {errorText}
        </div>
      )}

      {state.status === 'loading' && (
        <div className={cn(SETTINGS_INSET_CLASS, 'flex min-h-[180px] items-center justify-center px-4 py-8')}>
          <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      )}

      {state.status === 'signed-out' && (
        <SettingsSection label={t('household.title')} description={t('household.intro')}>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t('household.needsSession')}</p>
            <Button asChild variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal py-2.5 text-left">
              <Link to="/settings/account">{t('household.needsSessionCta')}</Link>
            </Button>
          </div>
        </SettingsSection>
      )}

      {state.status === 'unavailable' && (
        <SettingsSection label={t('household.title')} description={t('household.intro')}>
          <p className="text-sm text-muted-foreground">{t('household.unavailable')}</p>
        </SettingsSection>
      )}

      {state.status === 'error' && (
        <SettingsSection label={t('household.title')}>
          <div className="space-y-3">
            <p className="text-sm text-destructive">{state.message}</p>
            <Button type="button" variant="outline" className="h-11" onClick={() => void refresh()}>
              {t('household.retry')}
            </Button>
          </div>
        </SettingsSection>
      )}

      {state.status === 'empty' && (
        <>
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
                  onChange={(event) => setNewHouseholdName(event.target.value)}
                />
              </div>
              <Button
                type="submit"
                data-slot="household-create-submit"
                className="h-auto min-h-11 max-w-full whitespace-normal py-2.5"
                disabled={busy || newHouseholdName.trim() === ''}
              >
                <Users className="size-4 shrink-0" aria-hidden="true" />
                {t('household.create.submit')}
              </Button>
            </form>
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
      )}

      {state.status === 'ready' && (
        <>
          <div className={cn(SETTINGS_INSET_CLASS, 'space-y-4 px-4 py-4')}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <h1 data-slot="household-active-name" className="text-lg font-semibold text-foreground">
                  {state.opened.household.name}
                </h1>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">
                    {t('household.memberCount', {
                      count: state.opened.household.members.length,
                      max: state.opened.household.maxMembers,
                    })}
                  </Badge>
                  <Badge variant="outline">
                    {t('household.keyVersion', { version: state.opened.keyVersion })}
                  </Badge>
                  <Badge variant="outline">
                    {state.opened.household.myRole === 'owner'
                      ? t('household.roles.owner')
                      : t('household.roles.member')}
                  </Badge>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10"
                disabled={busy}
                onClick={() => void refresh(state.opened.household.id)}
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                {t('household.refresh')}
              </Button>
            </div>

            {state.households.length > 1 && (
              <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                {state.households.map((item) => (
                  <Button
                    key={item.id}
                    type="button"
                    size="sm"
                    variant={item.id === state.opened.household.id ? 'default' : 'outline'}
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
              className="grid grid-cols-2 gap-2 border-t border-border pt-3 sm:grid-cols-4"
            >
              {(
                [
                  { id: 'pantry', label: t('household.tabs.pantry'), count: state.opened.payload.pantryItems.length },
                  { id: 'recipes', label: t('household.tabs.recipes'), count: state.opened.payload.recipes.length },
                  {
                    id: 'shopping',
                    label: t('household.tabs.shopping'),
                    count: state.opened.payload.shoppingList.length,
                  },
                  {
                    id: 'allergies',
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
                  className={cn(
                    'flex min-h-11 items-center justify-between gap-2 border px-3 py-2 text-left text-xs font-medium transition-colors',
                    activeTab === tab.id
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background text-foreground hover:bg-muted',
                  )}
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-[11px] opacity-80">{tab.count}</span>
                </button>
              ))}
            </div>
          </div>

          {activeTab === 'pantry' && (
            <SettingsSection label={t('household.pantry.title')} description={t('household.pantry.description')}>
              <div className="space-y-4">
                <form onSubmit={(event) => void handleAddPantryItem(event)} className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    data-slot="household-pantry-name"
                    value={pantryName}
                    placeholder={t('household.pantry.namePlaceholder')}
                    onChange={(event) => setPantryName(event.target.value)}
                    className="flex-1"
                  />
                  <Input
                    value={pantryAmount}
                    inputMode="decimal"
                    placeholder={t('household.pantry.amountPlaceholder')}
                    onChange={(event) => setPantryAmount(event.target.value)}
                    className="sm:w-28"
                  />
                  <Button type="submit" data-slot="household-pantry-add" className="h-11 shrink-0 sm:h-10" disabled={busy}>
                    <Plus className="size-4" aria-hidden="true" />
                    {t('household.pantry.add')}
                  </Button>
                </form>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9"
                    disabled={busy}
                    onClick={() => void handleImportMyPantry()}
                  >
                    {t('household.pantry.importLocal')}
                  </Button>
                </div>

                {state.opened.payload.pantryItems.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('household.pantry.empty')}</p>
                ) : (
                  <ul data-slot="household-pantry-list" className="divide-y divide-border border border-border">
                    {state.opened.payload.pantryItems.map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                        <span>
                          <span className="font-medium">{item.name}</span>
                          {item.amount !== null && (
                            <span className="ml-2 text-xs text-muted-foreground">
                              {item.amount}
                              {item.unit ?? ''}
                            </span>
                          )}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t('household.removeItem', { name: item.name })}
                          disabled={busy}
                          onClick={() => void handleRemovePantryItem(item.id)}
                        >
                          <Trash2 className="size-4 text-muted-foreground" aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </SettingsSection>
          )}

          {activeTab === 'recipes' && (
            <SettingsSection label={t('household.recipes.title')} description={t('household.recipes.description')}>
              <div className="space-y-4">
                <form onSubmit={(event) => void handleAddRecipe(event)} className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="recipe-title">{t('household.recipes.titleLabel')}</Label>
                    <Input
                      id="recipe-title"
                      data-slot="household-recipe-title"
                      value={recipeTitle}
                      placeholder={t('household.recipes.titlePlaceholder')}
                      onChange={(event) => setRecipeTitle(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="recipe-ingredients">{t('household.recipes.ingredientsLabel')}</Label>
                    <textarea
                      id="recipe-ingredients"
                      data-slot="household-recipe-ingredients"
                      rows={3}
                      value={recipeIngredients}
                      placeholder={t('household.recipes.ingredientsPlaceholder')}
                      onChange={(event) => setRecipeIngredients(event.target.value)}
                      className="flex w-full border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                  <Button
                    type="submit"
                    data-slot="household-recipe-add"
                    className="h-11"
                    disabled={busy || recipeTitle.trim() === ''}
                  >
                    <UtensilsCrossed className="size-4" aria-hidden="true" />
                    {t('household.recipes.add')}
                  </Button>
                </form>

                {state.opened.payload.recipes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('household.recipes.empty')}</p>
                ) : (
                  <ul data-slot="household-recipes-list" className="space-y-3">
                    {state.opened.payload.recipes.map((recipe) => (
                      <li key={recipe.id} className="space-y-1.5 border border-border bg-background p-3.5 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-medium text-foreground">{recipe.title}</p>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={t('household.removeItem', { name: recipe.title })}
                            disabled={busy}
                            onClick={() => void handleRemoveRecipe(recipe.id)}
                          >
                            <Trash2 className="size-4 text-muted-foreground" aria-hidden="true" />
                          </Button>
                        </div>
                        {recipe.ingredients.length > 0 && (
                          <p className="text-xs text-muted-foreground">{recipe.ingredients.join(', ')}</p>
                        )}
                        {recipe.notes !== null && <p className="text-xs text-foreground">{recipe.notes}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </SettingsSection>
          )}

          {activeTab === 'shopping' && (
            <SettingsSection label={t('household.shopping.title')} description={t('household.shopping.description')}>
              <div className="space-y-4">
                <form onSubmit={(event) => void handleAddShoppingItem(event)} className="flex gap-2">
                  <Input
                    data-slot="household-shopping-input"
                    value={shoppingItemName}
                    placeholder={t('household.shopping.placeholder')}
                    onChange={(event) => setShoppingItemName(event.target.value)}
                  />
                  <Button type="submit" data-slot="household-shopping-add" className="h-11 shrink-0 sm:h-10" disabled={busy}>
                    <ShoppingBasket className="size-4" aria-hidden="true" />
                    {t('household.shopping.add')}
                  </Button>
                </form>

                {state.opened.payload.shoppingList.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('household.shopping.empty')}</p>
                ) : (
                  <>
                    <ul data-slot="household-shopping-list" className="divide-y divide-border border border-border">
                      {state.opened.payload.shoppingList.map((item) => (
                        <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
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
                    {state.opened.payload.shoppingList.some((item) => item.checked) && (
                      <div className="flex justify-end">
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
                )}
              </div>
            </SettingsSection>
          )}

          {activeTab === 'allergies' && (
            <SettingsSection label={t('household.allergies.title')} description={t('household.allergies.description')}>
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
                      onChange={(event) => setProfileLabel(event.target.value)}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 border border-border bg-background px-3 py-3">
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
                    <p className="text-xs font-medium text-muted-foreground">{t('household.allergies.allergensLabel')}</p>
                    <div className="flex flex-wrap gap-2">
                      {ALLERGENS.map((allergen) => {
                        const active = profileAllergens.includes(allergen);
                        return (
                          <button
                            key={allergen}
                            type="button"
                            aria-pressed={active}
                            data-slot={`household-allergen-${allergen}`}
                            onClick={() => toggleProfileAllergen(allergen)}
                            className={cn(
                              'min-h-9 border px-2.5 py-1 text-xs font-medium transition-colors',
                              active
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-background text-foreground hover:bg-muted',
                            )}
                          >
                            {t(`allergens.name.${allergen}`, { defaultValue: allergen })}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {!profileIsDependent && (
                    <div className="space-y-1.5">
                      <Label htmlFor="allergy-life-phase">{t('household.allergies.lifePhaseLabel')}</Label>
                      <select
                        id="allergy-life-phase"
                        value={profileLifePhase}
                        onChange={(event) => {
                          const v = event.target.value;
                          setProfileLifePhase(v === 'pregnant' || v === 'lactating' ? v : '');
                        }}
                        className="flex h-10 w-full border border-input bg-background px-3 py-2 text-sm text-foreground"
                      >
                        <option value="">{t('household.allergies.lifePhaseNone')}</option>
                        <option value="pregnant">{t('household.allergies.lifePhasePregnant')}</option>
                        <option value="lactating">{t('household.allergies.lifePhaseLactating')}</option>
                      </select>
                    </div>
                  )}

                  <Button
                    type="submit"
                    data-slot="household-allergy-add"
                    className="h-11"
                    disabled={busy || profileLabel.trim() === ''}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    {t('household.allergies.add')}
                  </Button>
                </form>

                {state.opened.payload.allergyProfiles.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('household.allergies.empty')}</p>
                ) : (
                  <ul data-slot="household-allergies-list" className="space-y-2.5">
                    {state.opened.payload.allergyProfiles.map((profile) => (
                      <li
                        key={profile.id}
                        className="flex items-start justify-between gap-3 border border-border bg-background p-3.5 text-sm"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-foreground">{profile.label}</span>
                            {profile.isDependent && (
                              <Badge variant="secondary">{t('household.allergies.dependentBadge')}</Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {profile.allergens.length > 0
                              ? profile.allergens.join(', ')
                              : t('household.allergies.noAllergens')}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t('household.removeItem', { name: profile.label })}
                          disabled={busy}
                          onClick={() => void handleRemoveAllergyProfile(profile.id)}
                        >
                          <Trash2 className="size-4 text-muted-foreground" aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="border-t border-border pt-3">
                  <Link
                    to="/label-check"
                    className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {t('household.allergies.openLabelCheck')}
                  </Link>
                </div>
              </div>
            </SettingsSection>
          )}

          <SettingsSection
            label={t('household.members.title')}
            description={t('household.members.description', { max: state.opened.household.maxMembers })}
          >
            <div data-slot="household-members" className="space-y-5">
              <ul className="divide-y divide-border border border-border">
                {state.opened.household.members.map((member) => {
                  const isSelf = member.accountId === session.account?.id;
                  const canManage = state.opened.household.myRole === 'owner' && !isSelf;
                  return (
                    <li
                      key={member.accountId}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 text-sm"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">
                            {t('household.members.accountLabel', { id: member.accountId })}
                            {isSelf ? ` (${t('household.members.you')})` : ''}
                          </span>
                          <Badge variant={member.role === 'owner' ? 'default' : 'outline'}>
                            {member.role === 'owner' ? t('household.roles.owner') : t('household.roles.member')}
                          </Badge>
                        </div>
                        <p className="font-mono text-xs text-muted-foreground">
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
                              <Button type="button" variant="destructive" size="sm" disabled={busy}>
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
                    className="space-y-3 border-t border-border pt-4"
                  >
                    <p className="text-sm font-medium text-foreground">{t('household.invite.title')}</p>
                    <p className="text-xs text-muted-foreground">{t('household.invite.description')}</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="invite-account-id">{t('household.invite.accountIdLabel')}</Label>
                        <Input
                          id="invite-account-id"
                          inputMode="numeric"
                          value={inviteAccountId}
                          placeholder="42"
                          onChange={(event) => setInviteAccountId(event.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="invite-label">{t('household.invite.labelField')}</Label>
                        <Input
                          id="invite-label"
                          value={inviteLabel}
                          placeholder={t('household.invite.labelPlaceholder')}
                          onChange={(event) => setInviteLabel(event.target.value)}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="invite-public-key">{t('household.invite.publicKeyLabel')}</Label>
                      <Input
                        id="invite-public-key"
                        value={invitePublicKey}
                        placeholder={t('household.invite.publicKeyPlaceholder')}
                        onChange={(event) => setInvitePublicKey(event.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="invite-fingerprint">{t('household.invite.fingerprintLabel')}</Label>
                      <Input
                        id="invite-fingerprint"
                        value={inviteFingerprint}
                        placeholder="ABCD-EFGH-JKLM"
                        onChange={(event) => setInviteFingerprint(event.target.value)}
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="outline"
                      className="h-11"
                      disabled={
                        busy ||
                        inviteAccountId.trim() === '' ||
                        invitePublicKey.trim() === '' ||
                        inviteFingerprint.trim() === ''
                      }
                    >
                      <UserPlus className="size-4" aria-hidden="true" />
                      {t('household.invite.submit')}
                    </Button>
                  </form>
                )}

              {state.opened.household.myRole === 'owner' && (
                <div className="border-t border-border pt-4">
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button type="button" variant="outline" size="sm" disabled={busy}>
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
      )}
    </div>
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
      {identity === null ? (
        <Button type="button" variant="outline" className="h-11" disabled={busy} onClick={onGenerate}>
          <KeyRound className="size-4" aria-hidden="true" />
          {t('household.identity.generate')}
        </Button>
      ) : (
        <div className="space-y-3 text-sm">
          {accountId !== null && (
            <div className="flex items-center justify-between gap-2 border border-border bg-background px-3 py-2">
              <span className="text-xs text-muted-foreground">{t('household.identity.accountId')}</span>
              <span className="font-mono font-medium">{accountId}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 border border-border bg-background px-3 py-2">
            <div>
              <p className="text-xs text-muted-foreground">{t('household.identity.fingerprint')}</p>
              <p className="font-mono text-sm font-semibold">{identity.fingerprintDisplay}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void onCopy('fingerprint', identity.fingerprintDisplay)}
            >
              {copiedField === 'fingerprint' ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <Copy className="size-4" aria-hidden="true" />
              )}
              {copiedField === 'fingerprint' ? t('household.copied') : t('household.copy')}
            </Button>
          </div>
          <div className="flex items-center justify-between gap-2 border border-border bg-background px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted-foreground">{t('household.identity.publicKey')}</p>
              <p className="truncate font-mono text-xs">{identity.publicKeyBase64}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void onCopy('publicKey', identity.publicKeyBase64)}
            >
              {copiedField === 'publicKey' ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <Copy className="size-4" aria-hidden="true" />
              )}
              {copiedField === 'publicKey' ? t('household.copied') : t('household.copy')}
            </Button>
          </div>
        </div>
      )}
    </SettingsSection>
  );
}

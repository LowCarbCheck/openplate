/**
 * AI agents and MCP (`/settings/mcp`, M7 Spec 04, ADR-0012).
 *
 * The page opens on EVERY instance, signed in or not, because two of the three
 * ways to connect need neither an account nor a core server: the guide
 * (`components/mcp/agent-setup-guide.tsx`) is always here. What hangs on an
 * account appears under it.
 *
 * Manages, for a signed-in account on a core server with `MCP_ENABLED`:
 *  - Plaintext Agent View opt-in (check-ins, family profiles and the shared
 *    pantry and recipes OFF by default; master diary encryption key never
 *    leaves the device)
 *  - Scoped MCP token creation & revocation with strict separation between
 *    personal tokens and household tokens (anti prompt-injection boundary)
 *  - Write Inbox review, merge into local TinyBase store, and one-tap undo
 *  - Tool call audit log
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLoaderData, type MetaFunction } from 'react-router';
import { BrandIcon } from '#app/components/brand-icons';

import { CONFIG } from '#app/config';
import { ChoiceChip } from '#app/components/choice-chip';
import { EmptyPanel } from '#app/components/empty-panel';
import { Figures } from '#app/components/figures';
import { IconTile } from '#app/components/icon-tile';
import { Link } from '#app/components/link';
import { ActivityLogList } from '#app/components/mcp/activity-log-list';
import { AgentPrivacyFacts } from '#app/components/mcp/agent-privacy-facts';
import { AgentSetupGuide, type VaultReadiness } from '#app/components/mcp/agent-setup-guide';
import { AgentViewContents } from '#app/components/mcp/agent-view-contents';
import { AgentViewOptions } from '#app/components/mcp/agent-view-options';
import {
  hasSameContents,
  readPublishedContents,
  startingChoice,
  type AgentViewChoice,
} from '#app/lib/mcp/agent-view-choice';
import type { AgentSource } from '#app/lib/mcp/agent-setup';
import { CreatedToken } from '#app/components/mcp/created-token';
import { ScopeOptions } from '#app/components/mcp/scope-options';
import { WriteInboxList } from '#app/components/mcp/write-inbox-list';
import { PageIntro } from '#app/components/page-intro';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { SettingsSection, SETTINGS_INSET_CLASS } from '#app/components/settings/settings-section';
import { SettingsSplitPage, SettingsSplitRow } from '#app/components/settings/settings-split';
import { useSyncSession } from '#app/components/sync-status';
import { Badge } from '#app/components/ui/badge';
import { Button } from '#app/components/ui/button';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { usePageOrigin } from '#app/hooks/use-page-origin';
import { useSyncServerUrl } from '#app/hooks/use-public-config';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { browserTimezone, formatInstant } from '#app/lib/format-instant';
import { cn } from '#app/lib/utils';
import { describeErrorForUser } from '#app/lib/sync/error-text';
import type { CreatedHostedMcpToken, HouseholdSummary } from '#app/lib/sync/engine/client/http-client';
import { loadHouseholds } from '#app/lib/sync/household-actions';
import type { InboxMergeResult } from '#app/lib/sync/hosted-mcp-client';
import {
  applyHostedInboxItems,
  dismissHostedInboxItem,
  HOUSEHOLD_MCP_SCOPES,
  loadHostedMcpState,
  mintHostedMcpToken,
  PERSONAL_MCP_SCOPES,
  publishHostedAgentView,
  removeHostedAgentView,
  revokeHostedMcpToken,
  undoAppliedHostedInbox,
  type HostedMcpState,
  type HouseholdMcpScope,
  type PersonalMcpScope,
} from '#app/lib/sync/hosted-mcp-actions';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.mcp') }];

export const handle = {
  titleKey: 'mcpSettings.title',
  title: 'AI agents (MCP)',
  backTo: '/settings',
};

/** The address the operator gave this instance: what the guide prints until the browser knows its own. */
export function loader() {
  return { appUrl: CONFIG.app.url };
}

/**
 * What a new token opens until the person ticks more. Reading only: an agent
 * that may also write is a second decision, and check-ins are never preset.
 * A family token finds the family's own data only when the agent view includes
 * it, so the switch there is the consent.
 */
const READ_ONLY_SCOPES = {
  personal: ['diary:read'],
  household: ['pantry:read', 'recipes:read', 'household:read'],
} satisfies { personal: PersonalMcpScope[]; household: HouseholdMcpScope[] };

/**
 * What a diary token can be given here. Core also takes `experiments:write`, but
 * `mergeMcpWriteInbox` cannot add a drafted experiment day yet: the draft would
 * wait in the inbox as an entry openplate cannot read. Offer it with that merge.
 */
const OFFERED_PERSONAL_SCOPES = PERSONAL_MCP_SCOPES.filter((scope) => scope !== 'experiments:write');

type McpPageState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'unavailable' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: HostedMcpState; households: HouseholdSummary[] };

/** What the vault still needs before an agent can read it. The first paint is honest about not knowing yet. */
function readVaultReadiness(state: McpPageState): VaultReadiness {
  if (state.status === 'signed-out') return { status: 'signed-out' };
  if (state.status === 'unavailable') return { status: 'unavailable' };
  if (state.status !== 'ready') return { status: 'ready', hasAgentView: false, hasToken: false };
  return {
    status: 'ready',
    hasAgentView: state.data.agentView !== null,
    hasToken: state.data.tokens.some((token) => token.revokedAt === null),
  };
}

/** What the published copy holds, or null when there is none. */
function readPublishedChoice(state: McpPageState): AgentViewChoice | null {
  if (state.status !== 'ready' || state.data.agentView === null) return null;
  return readPublishedContents(state.data.agentView);
}

export default function SettingsMcpRoute(): ReactElement {
  const { t, i18n } = useTranslation();
  const session = useSyncSession();
  const syncServerUrl = useSyncServerUrl();
  const [state, setState] = useState<McpPageState>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  /** The switches as the person left them, or null while they still show what is published. */
  const [draftChoice, setDraftChoice] = useState<AgentViewChoice | null>(null);

  // Token creation form (hard split: personal vs household, never mixed)
  const [tokenLabel, setTokenLabel] = useState('');
  const [scopeFamily, setScopeFamily] = useState<'personal' | 'household'>('personal');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(READ_ONLY_SCOPES.personal);
  const [createdToken, setCreatedToken] = useState<CreatedHostedMcpToken | null>(null);
  const [isTokenVisible, setIsTokenVisible] = useState(false);

  // One-tap undo for the most recent Write Inbox merge
  /** The way in the person picked by hand, or null while the page still chooses for them. */
  const [pickedSource, setPickedSource] = useState<AgentSource | null>(null);
  const [lastMerge, setLastMerge] = useState<InboxMergeResult | null>(null);

  const households = state.status === 'ready' ? state.households : [];
  const published = readPublishedChoice(state);
  const choice = draftChoice ?? startingChoice({ published, householdIds: households.map((item) => item.id) });

  const { appUrl } = useLoaderData<typeof loader>();
  const pageOrigin = usePageOrigin();

  const refresh = useCallback(async () => {
    if (session.isResuming) return;
    if (session.account === null) {
      setState({ status: 'signed-out' });
      return;
    }
    setErrorText(null);
    try {
      const [mcpRead, householdsRead] = await Promise.all([loadHostedMcpState(), loadHouseholds()]);
      if (mcpRead.status === 'unavailable') {
        setState({ status: 'unavailable' });
        return;
      }
      const joined = householdsRead.status === 'available' ? householdsRead.value : [];
      setState({ status: 'ready', data: mcpRead.value, households: joined });
    } catch (error) {
      setState({ status: 'error', message: describeErrorForUser(error, t('mcpSettings.retry')) });
    }
  }, [session.account, session.isResuming, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function handleFamilyChange(nextFamily: 'personal' | 'household'): void {
    setScopeFamily(nextFamily);
    setSelectedScopes(READ_ONLY_SCOPES[nextFamily]);
  }

  function toggleScope(scope: string): void {
    setSelectedScopes((prev) => (prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope]));
  }

  async function handlePublishAgentView(): Promise<void> {
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      const household = households.find((item) => item.id === choice.householdId) ?? null;
      const res = await publishHostedAgentView({ choice, household });
      if (res.status === 'unavailable') {
        setState({ status: 'unavailable' });
        return;
      }
      if (res.status === 'household-unavailable') {
        setErrorText(t('mcpSettings.agentView.householdUnavailable'));
        return;
      }
      setFeedback(t('mcpSettings.agentView.publishedNotice'));
      await refresh();
      setDraftChoice(null);
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('mcpSettings.retry')));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAgentView(): Promise<void> {
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      await removeHostedAgentView();
      setFeedback(t('mcpSettings.agentView.deletedNotice'));
      await refresh();
      setDraftChoice(null);
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('mcpSettings.retry')));
    } finally {
      setBusy(false);
    }
  }

  async function handleMintToken(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (tokenLabel.trim() === '' || selectedScopes.length === 0) return;
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    setCreatedToken(null);
    setIsTokenVisible(false);
    try {
      // The copy holds one family vault and a token reads the copy, so the token names that one.
      // A second question here could only be answered wrong.
      const householdId = scopeFamily === 'household' ? (published?.householdId ?? choice.householdId) : null;
      const result = await mintHostedMcpToken({
        label: tokenLabel,
        scopes: selectedScopes,
        householdId,
      });
      if (result.status === 'created') {
        setCreatedToken(result.token);
        setTokenLabel('');
        await refresh();
        return;
      }
      if (result.status === 'scope-mix-forbidden') {
        setErrorText(t('mcpSettings.tokens.scopeMixError'));
        return;
      }
      if (result.status === 'unavailable') {
        setState({ status: 'unavailable' });
        return;
      }
      setErrorText(result.message);
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('mcpSettings.retry')));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeToken(tokenId: string): Promise<void> {
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      await revokeHostedMcpToken(tokenId);
      setFeedback(t('mcpSettings.tokens.revokedNotice'));
      await refresh();
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('mcpSettings.retry')));
    } finally {
      setBusy(false);
    }
  }

  async function handleMergeAllInbox(): Promise<void> {
    if (state.status !== 'ready' || state.data.inbox.length === 0) return;
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      const merged = await applyHostedInboxItems(state.data.inbox);
      setLastMerge(merged);
      setFeedback(t('mcpSettings.inbox.mergedNotice', { count: merged.appliedInboxIds.length }));
      await refresh();
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('mcpSettings.retry')));
    } finally {
      setBusy(false);
    }
  }

  async function handleUndoLastMerge(): Promise<void> {
    if (lastMerge === null) return;
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      await undoAppliedHostedInbox(lastMerge);
      setLastMerge(null);
      setFeedback(t('mcpSettings.inbox.undoneNotice'));
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('mcpSettings.retry')));
    } finally {
      setBusy(false);
    }
  }

  async function handleDismissInboxItem(itemId: string): Promise<void> {
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      await dismissHostedInboxItem(itemId);
      await refresh();
    } catch (error) {
      setErrorText(describeErrorForUser(error, t('mcpSettings.retry')));
    } finally {
      setBusy(false);
    }
  }

  // A person who has just made a token came here to use it, so the guide turns
  // to the vault by itself, until they pick a way in with their own hand.
  const agentSource = pickedSource ?? (createdToken === null ? 'public' : 'vault');
  const language = i18n.language;
  const timezone = browserTimezone();
  const canCreate = tokenLabel.trim() !== '' && selectedScopes.length > 0;
  const availableScopes = scopeFamily === 'personal' ? OFFERED_PERSONAL_SCOPES : HOUSEHOLD_MCP_SCOPES;

  return (
    <SettingsSplitPage data-slot="mcp-settings-page" className="space-y-6 md:space-y-8">
      <PageIntro icon="mcp">
        <p>{t('mcpSettings.intro')}</p>
      </PageIntro>

      <SettingsSplitRow
        className="gap-6 md:gap-8"
        aside={<AgentPrivacyFacts source={agentSource} />}
        main={
          <AgentSetupGuide
            origin={pageOrigin ?? appUrl}
            syncServerUrl={syncServerUrl}
            vault={readVaultReadiness(state)}
            source={agentSource}
            onSourceChange={setPickedSource}
            freshToken={createdToken?.token ?? null}
            isTokenVisible={isTokenVisible}
          />
        }
      />

      {feedback !== null && (
        <output
          data-slot="mcp-feedback"
          className="block border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm text-foreground"
          aria-live="polite"
        >
          {feedback}
        </output>
      )}

      {lastMerge !== null && (
        <div
          data-slot="mcp-undo-banner"
          className="flex flex-wrap items-center justify-between gap-3 border border-border bg-card px-4 py-3 text-sm"
        >
          <span>{t('mcpSettings.inbox.undoPrompt')}</span>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void handleUndoLastMerge()}>
            <BrandIcon name="undo" className="size-4" />
            {t('mcpSettings.inbox.undoButton')}
          </Button>
        </div>
      )}

      {errorText !== null && (
        <div
          role="alert"
          data-slot="mcp-error"
          className="border border-destructive/50 bg-destructive/10 px-4 py-2.5 text-sm text-destructive-ink"
        >
          {errorText}
        </div>
      )}

      {syncServerUrl !== null && state.status === 'loading' && (
        <div className={cn(SETTINGS_INSET_CLASS, 'flex min-h-[180px] items-center justify-center px-4 py-8')}>
          <BrandIcon name="loader" className="size-5 animate-spin text-muted-foreground" />
        </div>
      )}

      {syncServerUrl !== null && state.status === 'signed-out' && (
        <SettingsSection label={t('mcpSettings.tokens.title')}>
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-muted-foreground">{t('mcpSettings.needsSession')}</p>
            <div className="flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap">
              <Button asChild className="h-auto min-h-11 max-w-full whitespace-normal py-2.5 text-left">
                <Link to="/settings/account">{t('mcpSettings.needsSessionCta')}</Link>
              </Button>
              <Button asChild variant="ghost" className="h-auto min-h-11 max-w-full whitespace-normal py-2.5 text-left">
                <Link to="/settings/data">{t('mcpSettings.copyDigestLink')}</Link>
              </Button>
            </div>
          </div>
        </SettingsSection>
      )}

      {syncServerUrl !== null && state.status === 'unavailable' && (
        <EmptyPanel icon="server-off" className="md:border md:bg-card">
          {t('mcpSettings.unavailable')}
        </EmptyPanel>
      )}

      {state.status === 'error' && (
        <SettingsSection label={t('mcpSettings.title')} repeatsPageTitle>
          <div className="space-y-3">
            <p className="text-sm text-destructive-ink">{state.message}</p>
            <Button type="button" variant="outline" onClick={() => void refresh()}>
              {t('mcpSettings.retry')}
            </Button>
          </div>
        </SettingsSection>
      )}

      {state.status === 'ready' && (
        <>
          {/* Everything from here on belongs to one of the three ways in, so it
              carries that way's name. It stays on the page whatever is picked
              above: a person who comes back to revoke a token must find it. */}
          <h2 className="pt-4 text-lg font-semibold leading-tight tracking-tight md:mb-5">
            {t('mcpSettings.vaultAccess')}
          </h2>

          <SettingsSplitRow
            className="gap-6 md:gap-8"
            main={
              <div className="space-y-6 md:space-y-8">
                <SettingsSection
                  label={t('mcpSettings.agentView.title')}
                  description={t('mcpSettings.agentView.description')}
                >
                  <div id="agent-view" data-slot="mcp-agent-view-card" className="scroll-mt-24 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium">{t('mcpSettings.agentView.statusLabel')}</span>
                      {state.data.agentView === null ?
                        <Badge variant="outline">{t('mcpSettings.agentView.notPublished')}</Badge>
                      : <Badge variant="secondary">
                          {t('mcpSettings.agentView.publishedAt', {
                            date: formatInstant(state.data.agentView.updatedAt, { timezone, language }),
                          })}
                        </Badge>
                      }
                    </div>

                    <AgentViewContents isPantryShared={choice.includesSharedPantry} />

                    <AgentViewOptions
                      choice={choice}
                      households={households}
                      isCopyDifferent={published !== null && !hasSameContents(published, choice)}
                      onChange={setDraftChoice}
                    />

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        data-slot="mcp-publish-view"
                        className="h-auto min-h-11 max-w-full whitespace-normal py-2.5"
                        disabled={busy}
                        onClick={() => void handlePublishAgentView()}
                      >
                        <BrandIcon name="refresh" className="size-4 shrink-0" />
                        {state.data.agentView === null ?
                          t('mcpSettings.agentView.publish')
                        : t('mcpSettings.agentView.refresh')}
                      </Button>
                      {state.data.agentView !== null && (
                        <Button
                          type="button"
                          variant="destructive-outline"
                          data-slot="mcp-delete-view"
                          className="h-auto min-h-11 max-w-full whitespace-normal py-2.5"
                          disabled={busy}
                          onClick={() => void handleDeleteAgentView()}
                        >
                          <BrandIcon name="trash" className="size-4 shrink-0" />
                          {t('mcpSettings.agentView.delete')}
                        </Button>
                      )}
                    </div>
                  </div>
                </SettingsSection>

                <SettingsSection
                  label={t('mcpSettings.tokens.title')}
                  description={t('mcpSettings.tokens.description')}
                >
                  <div id="agent-tokens" data-slot="mcp-tokens-card" className="scroll-mt-24 space-y-5">
                    <form onSubmit={(event) => void handleMintToken(event)} className="space-y-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="mcp-token-label">{t('mcpSettings.tokens.labelField')}</Label>
                        <Input
                          id="mcp-token-label"
                          data-slot="mcp-token-label-input"
                          value={tokenLabel}
                          maxLength={80}
                          placeholder={t('mcpSettings.tokens.labelPlaceholder')}
                          className="md:max-w-80"
                          onChange={(event) => setTokenLabel(event.target.value)}
                        />
                      </div>

                      <div className="space-y-2">
                        <p className="text-sm font-medium">{t('mcpSettings.tokens.familyLabel')}</p>
                        <div className="grid grid-cols-2 gap-2 md:flex">
                          <ChoiceChip
                            data-slot="mcp-family-personal"
                            isPressed={scopeFamily === 'personal'}
                            className="gap-2"
                            onClick={() => handleFamilyChange('personal')}
                          >
                            <BrandIcon name="diary" className="size-[18px]" />
                            {t('mcpSettings.tokens.familyPersonal')}
                          </ChoiceChip>
                          <ChoiceChip
                            data-slot="mcp-family-household"
                            isPressed={scopeFamily === 'household'}
                            className="gap-2"
                            onClick={() => handleFamilyChange('household')}
                          >
                            <BrandIcon name="household" className="size-[18px]" />
                            {t('mcpSettings.tokens.familyHousehold')}
                          </ChoiceChip>
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {t('mcpSettings.tokens.familyBoundaryHint')}
                        </p>
                      </div>

                      <div className="space-y-2">
                        <p className="text-sm font-medium">{t('mcpSettings.tokens.scopesLabel')}</p>
                        <ScopeOptions scopes={availableScopes} selected={selectedScopes} onToggle={toggleScope} />
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <Button type="submit" data-slot="mcp-create-token-submit" disabled={busy || !canCreate}>
                          <BrandIcon name="key" className="size-4" />
                          {t('mcpSettings.tokens.createButton')}
                        </Button>
                        {/* Always in the layout, so typing a name moves nothing. */}
                        <p className={cn('min-w-0 text-[13px] text-muted-foreground', canCreate && 'invisible')}>
                          {t('mcpSettings.tokens.createNeeds')}
                        </p>
                      </div>
                    </form>

                    {createdToken !== null && (
                      <CreatedToken
                        token={createdToken.token}
                        isVisible={isTokenVisible}
                        onVisibleChange={setIsTokenVisible}
                      />
                    )}

                    {state.data.tokens.length === 0 ?
                      <EmptyPanel icon="key">{t('mcpSettings.tokens.empty')}</EmptyPanel>
                    : <ul
                        data-slot="mcp-tokens-list"
                        className="divide-y divide-border border border-border md:-mx-(--card-pad) md:-mb-(--card-pad) md:border-x-0 md:border-b-0"
                      >
                        {state.data.tokens.map((token) => (
                          <li
                            key={token.id}
                            className={cn(
                              'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 p-3.5 text-sm sm:grid-cols-[auto_minmax(0,1fr)_auto] md:px-(--card-pad) md:py-4',
                              token.revokedAt !== null && 'opacity-60',
                            )}
                          >
                            <IconTile name={token.scopeFamily === 'household' ? 'household' : 'key'} />
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-foreground">{token.label}</span>
                                <Badge variant={token.scopeFamily === 'household' ? 'secondary' : 'outline'}>
                                  {token.scopeFamily === 'household' ?
                                    t('mcpSettings.tokens.familyHousehold')
                                  : t('mcpSettings.tokens.familyPersonal')}
                                </Badge>
                                {token.revokedAt !== null && (
                                  <Badge variant="destructive">{t('mcpSettings.tokens.revoked')}</Badge>
                                )}
                              </div>
                              <p className="font-mono text-xs leading-relaxed text-muted-foreground">
                                {token.scopes.join(', ')}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {token.lastUsedAt === null ?
                                  t('mcpSettings.tokens.neverUsed')
                                : <Figures
                                    text={t('mcpSettings.tokens.lastUsed', {
                                      date: formatInstant(token.lastUsedAt, { timezone, language }),
                                    })}
                                  />
                                }
                              </p>
                            </div>
                            {token.revokedAt === null && (
                              <Button
                                type="button"
                                variant="destructive-outline"
                                size="sm"
                                // Under the details on a phone: beside them it took a third of the row,
                                // and the date and the list of rights broke into short lines.
                                className="col-start-2 justify-self-start sm:col-start-3"
                                disabled={busy}
                                onClick={() => void handleRevokeToken(token.id)}
                              >
                                {t('mcpSettings.tokens.revoke')}
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    }
                  </div>
                </SettingsSection>
              </div>
            }
            aside={
              <div className="space-y-6 md:space-y-8">
                <SettingsSection label={t('mcpSettings.inbox.title')} description={t('mcpSettings.inbox.description')}>
                  <div data-slot="mcp-write-inbox-card" className="space-y-4">
                    {state.data.inbox.length === 0 ?
                      <EmptyPanel icon="inbox">{t('mcpSettings.inbox.empty')}</EmptyPanel>
                    : <>
                        <WriteInboxList
                          items={state.data.inbox}
                          isBusy={busy}
                          onDismiss={(itemId) => void handleDismissInboxItem(itemId)}
                        />
                        <Button
                          type="button"
                          data-slot="mcp-merge-inbox"
                          disabled={busy}
                          onClick={() => void handleMergeAllInbox()}
                        >
                          <BrandIcon name="check" className="size-4" />
                          <Figures text={t('mcpSettings.inbox.mergeAll', { count: state.data.inbox.length })} />
                        </Button>
                      </>
                    }
                  </div>
                </SettingsSection>

                <SettingsSection label={t('mcpSettings.audit.title')} description={t('mcpSettings.audit.description')}>
                  <div data-slot="mcp-audit-card">
                    {state.data.audit.length === 0 ?
                      <EmptyPanel icon="history">{t('mcpSettings.audit.empty')}</EmptyPanel>
                    : <ActivityLogList entries={state.data.audit.slice(0, 20)} />}
                  </div>
                </SettingsSection>

                <div className="flex justify-end">
                  <Button type="button" variant="ghost" size="sm" onClick={() => void refresh()} disabled={busy}>
                    <BrandIcon name="refresh" className="size-4" />
                    {t('mcpSettings.refreshAll')}
                  </Button>
                </div>
              </div>
            }
          />
        </>
      )}
    </SettingsSplitPage>
  );
}

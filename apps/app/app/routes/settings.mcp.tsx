/**
 * Hosted MCP & AI Connections (`/settings/mcp`, M7 Spec 04, ADR-0012).
 *
 * Manages:
 *  - Plaintext Agent View opt-in (digestion/urine/symptom check-ins OFF by
 *    default; master diary encryption key never leaves the device)
 *  - Scoped MCP token creation & revocation with strict separation between
 *    personal tokens and household tokens (anti prompt-injection boundary)
 *  - Write Inbox review, merge into local TinyBase store, and one-tap undo
 *  - Tool call audit log
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { MetaFunction } from 'react-router';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Plug,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Undo2,
} from 'lucide-react';

import { CONFIG } from '#app/config';
import { Link } from '#app/components/link';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { SettingsSection, SETTINGS_INSET_CLASS } from '#app/components/settings/settings-section';
import { useSyncSession } from '#app/components/sync-status';
import { Badge } from '#app/components/ui/badge';
import { Button } from '#app/components/ui/button';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { Switch } from '#app/components/ui/switch';
import { useSyncServerUrl } from '#app/hooks/use-public-config';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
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
} from '#app/lib/sync/hosted-mcp-actions';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.mcp') }];

export const handle = {
  titleKey: 'mcpSettings.title',
  title: 'AI & MCP connections',
  backTo: '/settings',
};

/** @throws a 404 Response on an instance with no core server configured. */
export function loader() {
  if (CONFIG.sync.syncServerUrl === null) throw new Response('Not Found', { status: 404 });
  return { mcpRouteEnabled: true };
}

type McpPageState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'unavailable' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: HostedMcpState; households: HouseholdSummary[] };

export default function SettingsMcpRoute(): ReactElement {
  const { t } = useTranslation();
  const session = useSyncSession();
  const syncServerUrl = useSyncServerUrl();
  const [state, setState] = useState<McpPageState>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Agent View form (check-ins strictly OFF by default)
  const [includeCheckins, setIncludeCheckins] = useState(false);

  // Token creation form (hard split: personal vs household, never mixed)
  const [tokenLabel, setTokenLabel] = useState('');
  const [scopeFamily, setScopeFamily] = useState<'personal' | 'household'>('personal');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['diary:read', 'diary:write']);
  const [selectedHouseholdId, setSelectedHouseholdId] = useState<string>('');
  const [createdToken, setCreatedToken] = useState<CreatedHostedMcpToken | null>(null);

  // One-tap undo for the most recent Write Inbox merge
  const [lastMerge, setLastMerge] = useState<InboxMergeResult | null>(null);

  const endpointUrl = syncServerUrl ? `${syncServerUrl.replace(/\/+$/, '')}/mcp` : '/mcp';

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
      const households = householdsRead.status === 'available' ? householdsRead.value : [];
      setIncludeCheckins(mcpRead.value.agentView?.includesCheckins ?? false);
      if (households.length > 0 && selectedHouseholdId === '') {
        const first = households[0];
        if (first) setSelectedHouseholdId(String(first.id));
      }
      setState({ status: 'ready', data: mcpRead.value, households });
    } catch (error) {
      setState({ status: 'error', message: describeErrorForUser(error, t('mcpSettings.retry')) });
    }
  }, [session.account, session.isResuming, selectedHouseholdId, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function handleFamilyChange(nextFamily: 'personal' | 'household'): void {
    setScopeFamily(nextFamily);
    setSelectedScopes(
      nextFamily === 'personal' ? ['diary:read', 'diary:write'] : ['pantry:read', 'recipes:read', 'household:read'],
    );
  }

  function toggleScope(scope: string): void {
    setSelectedScopes((prev) => (prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope]));
  }

  async function copyText(key: string, value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 2000);
    } catch {
      // Ignore clipboard denials.
    }
  }

  async function handlePublishAgentView(): Promise<void> {
    setBusy(true);
    setFeedback(null);
    setErrorText(null);
    try {
      const res = await publishHostedAgentView({ includeCheckins });
      if (res.status === 'unavailable') {
        setState({ status: 'unavailable' });
        return;
      }
      setFeedback(t('mcpSettings.agentView.publishedNotice'));
      await refresh();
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
      setIncludeCheckins(false);
      setFeedback(t('mcpSettings.agentView.deletedNotice'));
      await refresh();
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
    try {
      const householdId =
        scopeFamily === 'household' && selectedHouseholdId !== '' ? Number(selectedHouseholdId) : null;
      const result = await mintHostedMcpToken({
        label: tokenLabel,
        scopes: selectedScopes,
        householdId,
      });
      if (result.status === 'created') {
        setCreatedToken(result.token);
        setTokenLabel('');
        setFeedback(t('mcpSettings.tokens.createdNotice'));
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

  const availableScopes = scopeFamily === 'personal' ? PERSONAL_MCP_SCOPES : HOUSEHOLD_MCP_SCOPES;

  return (
    <div data-slot="mcp-settings-page" className="mx-auto max-w-2xl space-y-6">
      <div className={cn(SETTINGS_INSET_CLASS, 'flex items-start gap-3 px-4 py-3.5 text-sm')}>
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium text-foreground">{t('mcpSettings.disclosure.title')}</p>
          <p className="text-muted-foreground">{t('mcpSettings.disclosure.body')}</p>
        </div>
      </div>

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
            <Undo2 className="size-4" aria-hidden="true" />
            {t('mcpSettings.inbox.undoButton')}
          </Button>
        </div>
      )}

      {errorText !== null && (
        <div
          role="alert"
          data-slot="mcp-error"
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
        <SettingsSection label={t('mcpSettings.title')} description={t('mcpSettings.intro')}>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t('mcpSettings.needsSession')}</p>
            <div className="flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap">
              <Button asChild variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal py-2.5 text-left">
                <Link to="/settings/account">{t('mcpSettings.needsSessionCta')}</Link>
              </Button>
              <Button asChild variant="ghost" className="h-auto min-h-11 max-w-full whitespace-normal py-2.5 text-left">
                <Link to="/settings/data">{t('mcpSettings.copyDigestLink')}</Link>
              </Button>
            </div>
          </div>
        </SettingsSection>
      )}

      {state.status === 'unavailable' && (
        <SettingsSection label={t('mcpSettings.title')} description={t('mcpSettings.intro')}>
          <p className="text-sm text-muted-foreground">{t('mcpSettings.unavailable')}</p>
        </SettingsSection>
      )}

      {state.status === 'error' && (
        <SettingsSection label={t('mcpSettings.title')}>
          <div className="space-y-3">
            <p className="text-sm text-destructive">{state.message}</p>
            <Button type="button" variant="outline" className="h-11" onClick={() => void refresh()}>
              {t('mcpSettings.retry')}
            </Button>
          </div>
        </SettingsSection>
      )}

      {state.status === 'ready' && (
        <>
          <SettingsSection label={t('mcpSettings.endpoint.title')} description={t('mcpSettings.endpoint.description')}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <code className="min-w-0 max-w-full truncate border border-border bg-background px-3 py-2 font-mono text-xs text-foreground">
                {endpointUrl}
              </code>
              <Button type="button" variant="outline" size="sm" onClick={() => void copyText('endpoint', endpointUrl)}>
                {copiedKey === 'endpoint' ? (
                  <Check className="size-4" aria-hidden="true" />
                ) : (
                  <Copy className="size-4" aria-hidden="true" />
                )}
                {copiedKey === 'endpoint' ? t('mcpSettings.copied') : t('mcpSettings.copy')}
              </Button>
            </div>
          </SettingsSection>

          <SettingsSection
            label={t('mcpSettings.agentView.title')}
            description={t('mcpSettings.agentView.description')}
          >
            <div data-slot="mcp-agent-view-card" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">{t('mcpSettings.agentView.statusLabel')}</span>
                {state.data.agentView === null ? (
                  <Badge variant="outline">{t('mcpSettings.agentView.notPublished')}</Badge>
                ) : (
                  <Badge variant="secondary">
                    {t('mcpSettings.agentView.publishedAt', {
                      date: state.data.agentView.updatedAt.slice(0, 16).replace('T', ' '),
                    })}
                  </Badge>
                )}
              </div>

              <div className="flex items-center justify-between gap-4 border border-border bg-background px-3.5 py-3">
                <div className="space-y-0.5">
                  <Label htmlFor="mcp-include-checkins" className="text-sm font-medium">
                    {t('mcpSettings.agentView.includeCheckinsLabel')}
                  </Label>
                  <p className="text-xs text-muted-foreground">{t('mcpSettings.agentView.includeCheckinsHint')}</p>
                </div>
                <Switch
                  id="mcp-include-checkins"
                  data-slot="mcp-include-checkins-switch"
                  checked={includeCheckins}
                  onCheckedChange={setIncludeCheckins}
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  data-slot="mcp-publish-view"
                  className="h-auto min-h-11 max-w-full whitespace-normal py-2.5"
                  disabled={busy}
                  onClick={() => void handlePublishAgentView()}
                >
                  <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
                  {state.data.agentView === null
                    ? t('mcpSettings.agentView.publish')
                    : t('mcpSettings.agentView.refresh')}
                </Button>
                {state.data.agentView !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    data-slot="mcp-delete-view"
                    className="h-auto min-h-11 max-w-full whitespace-normal py-2.5"
                    disabled={busy}
                    onClick={() => void handleDeleteAgentView()}
                  >
                    <Trash2 className="size-4 shrink-0" aria-hidden="true" />
                    {t('mcpSettings.agentView.delete')}
                  </Button>
                )}
              </div>
            </div>
          </SettingsSection>

          <SettingsSection label={t('mcpSettings.tokens.title')} description={t('mcpSettings.tokens.description')}>
            <div data-slot="mcp-tokens-card" className="space-y-5">
              <form onSubmit={(event) => void handleMintToken(event)} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="mcp-token-label">{t('mcpSettings.tokens.labelField')}</Label>
                  <Input
                    id="mcp-token-label"
                    data-slot="mcp-token-label-input"
                    value={tokenLabel}
                    maxLength={80}
                    placeholder={t('mcpSettings.tokens.labelPlaceholder')}
                    onChange={(event) => setTokenLabel(event.target.value)}
                  />
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">{t('mcpSettings.tokens.familyLabel')}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      data-slot="mcp-family-personal"
                      aria-pressed={scopeFamily === 'personal'}
                      onClick={() => handleFamilyChange('personal')}
                      className={cn(
                        'min-h-11 border px-3 py-2 text-left text-sm font-medium transition-colors',
                        scopeFamily === 'personal'
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-foreground hover:bg-muted',
                      )}
                    >
                      {t('mcpSettings.tokens.familyPersonal')}
                    </button>
                    <button
                      type="button"
                      data-slot="mcp-family-household"
                      aria-pressed={scopeFamily === 'household'}
                      onClick={() => handleFamilyChange('household')}
                      className={cn(
                        'min-h-11 border px-3 py-2 text-left text-sm font-medium transition-colors',
                        scopeFamily === 'household'
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-foreground hover:bg-muted',
                      )}
                    >
                      {t('mcpSettings.tokens.familyHousehold')}
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground">{t('mcpSettings.tokens.familyBoundaryHint')}</p>
                </div>

                {scopeFamily === 'household' && state.households.length > 0 && (
                  <div className="space-y-1.5">
                    <Label htmlFor="mcp-household-select">{t('mcpSettings.tokens.householdField')}</Label>
                    <select
                      id="mcp-household-select"
                      value={selectedHouseholdId}
                      onChange={(event) => setSelectedHouseholdId(event.target.value)}
                      className="flex h-10 w-full border border-input bg-background px-3 py-2 text-sm text-foreground"
                    >
                      {state.households.map((item) => (
                        <option key={item.id} value={String(item.id)}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">{t('mcpSettings.tokens.scopesLabel')}</p>
                  <div className="flex flex-wrap gap-2">
                    {availableScopes.map((scope) => {
                      const active = selectedScopes.includes(scope);
                      return (
                        <button
                          key={scope}
                          type="button"
                          aria-pressed={active}
                          data-slot={`mcp-scope-${scope}`}
                          onClick={() => toggleScope(scope)}
                          className={cn(
                            'min-h-9 border px-2.5 py-1 font-mono text-xs font-medium transition-colors',
                            active
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border bg-background text-foreground hover:bg-muted',
                          )}
                        >
                          {scope}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Button
                  type="submit"
                  data-slot="mcp-create-token-submit"
                  className="h-11"
                  disabled={busy || tokenLabel.trim() === '' || selectedScopes.length === 0}
                >
                  <KeyRound className="size-4" aria-hidden="true" />
                  {t('mcpSettings.tokens.createButton')}
                </Button>
              </form>

              {createdToken !== null && (
                <div
                  data-slot="mcp-created-token"
                  className="space-y-2 border border-primary bg-primary/10 p-3.5 text-sm"
                >
                  <p className="font-medium text-foreground">{t('mcpSettings.tokens.copyOnceWarning')}</p>
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <code className="min-w-0 flex-1 truncate bg-background px-2.5 py-1.5 font-mono text-xs">
                      {createdToken.token}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void copyText('new-token', createdToken.token)}
                    >
                      {copiedKey === 'new-token' ? (
                        <Check className="size-4" aria-hidden="true" />
                      ) : (
                        <Copy className="size-4" aria-hidden="true" />
                      )}
                      {copiedKey === 'new-token' ? t('mcpSettings.copied') : t('mcpSettings.copy')}
                    </Button>
                  </div>
                </div>
              )}

              {state.data.tokens.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('mcpSettings.tokens.empty')}</p>
              ) : (
                <ul data-slot="mcp-tokens-list" className="divide-y divide-border border border-border">
                  {state.data.tokens.map((token) => (
                    <li key={token.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 text-sm">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">{token.label}</span>
                          <Badge variant={token.scopeFamily === 'household' ? 'secondary' : 'outline'}>
                            {token.scopeFamily === 'household'
                              ? t('mcpSettings.tokens.familyHousehold')
                              : t('mcpSettings.tokens.familyPersonal')}
                          </Badge>
                          {token.revokedAt !== null && (
                            <Badge variant="destructive">{t('mcpSettings.tokens.revoked')}</Badge>
                          )}
                        </div>
                        <p className="font-mono text-xs text-muted-foreground">{token.scopes.join(', ')}</p>
                      </div>
                      {token.revokedAt === null && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleRevokeToken(token.id)}
                        >
                          {t('mcpSettings.tokens.revoke')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </SettingsSection>

          <SettingsSection label={t('mcpSettings.inbox.title')} description={t('mcpSettings.inbox.description')}>
            <div data-slot="mcp-write-inbox-card" className="space-y-4">
              {state.data.inbox.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('mcpSettings.inbox.empty')}</p>
              ) : (
                <>
                  <ul className="divide-y divide-border border border-border">
                    {state.data.inbox.map((item) => (
                      <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 text-sm">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <Badge variant="outline">{item.kind}</Badge>
                            <span className="text-xs text-muted-foreground">
                              {item.createdAt.slice(0, 16).replace('T', ' ')}
                            </span>
                          </div>
                          <p className="max-w-md truncate font-mono text-xs text-muted-foreground">
                            {JSON.stringify(item.payload)}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleDismissInboxItem(item.id)}
                        >
                          {t('mcpSettings.inbox.dismiss')}
                        </Button>
                      </li>
                    ))}
                  </ul>
                  <Button
                    type="button"
                    data-slot="mcp-merge-inbox"
                    className="h-11"
                    disabled={busy}
                    onClick={() => void handleMergeAllInbox()}
                  >
                    <Download className="size-4" aria-hidden="true" />
                    {t('mcpSettings.inbox.mergeAll', { count: state.data.inbox.length })}
                  </Button>
                </>
              )}
            </div>
          </SettingsSection>

          <SettingsSection label={t('mcpSettings.audit.title')} description={t('mcpSettings.audit.description')}>
            <div data-slot="mcp-audit-card">
              {state.data.audit.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('mcpSettings.audit.empty')}</p>
              ) : (
                <ul className="divide-y divide-border border border-border text-xs">
                  {state.data.audit.slice(0, 20).map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span className="font-mono font-medium text-foreground">{entry.toolName}</span>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">{entry.scopeFamily}</Badge>
                        <Badge variant={entry.outcome === 'ok' ? 'secondary' : 'destructive'}>{entry.outcome}</Badge>
                        <span className="text-muted-foreground">{entry.createdAt.slice(0, 16).replace('T', ' ')}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </SettingsSection>

          <div className="flex justify-end">
            <Button type="button" variant="ghost" size="sm" onClick={() => void refresh()} disabled={busy}>
              <Plug className="size-4" aria-hidden="true" />
              {t('mcpSettings.refreshAll')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * "Connect your AI agent": what to click and what to paste, for five AI apps
 * and three ways in (M7 Spec 04).
 *
 * Two choices and one result. What the agent may reach (01 public, 02 the
 * vault, 03 a file on the computer), then which app, then numbered steps with
 * the exact text to copy, filled in with this instance's own addresses and,
 * when the page has just made one, the person's own token.
 *
 * ALWAYS ON THE PAGE. Two of the three ways need no account, so a person who is
 * signed out, or whose instance has no core server, still gets a working guide.
 */
import { Fragment, useId, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { BrandIcon, type BrandIconName } from '#app/components/brand-icons';
import { Figures, FIGURE_CLASS } from '#app/components/figures';
import { CopyButton } from '#app/components/copy-button';
import { Link } from '#app/components/link';
import { OPTION_LIST_CLASS, optionRowClass, RadioMark } from '#app/components/settings/option-list';
import { SETTINGS_INSET_CLASS, SETTINGS_STACK_CLASS } from '#app/components/settings/settings-section';
import { SectionEyebrow } from '#app/components/typography';
import { Label } from '#app/components/ui/label';
import { Switch } from '#app/components/ui/switch';
import {
  AGENT_CLIENT_NAMES,
  agentClientLabel,
  AGENT_CLIENTS,
  buildAgentSetup,
  publicMcpUrl,
  vaultMcpUrl,
  type AgentClient,
  type AgentSetup,
  type AgentSource,
  type SetupBlock,
  type SetupStep,
  isReachableFromTheCloud,
  maskToken,
  TOKEN_PLACEHOLDER,
} from '#app/lib/mcp/agent-setup';
import { CHOICE_IDLE_CLASS, CHOICE_PICKED_CLASS } from '#app/lib/choice-class';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

/** Where the person stands with the vault: what is still missing before an agent can read it. */
export type VaultReadiness =
  | { status: 'signed-out' }
  | { status: 'unavailable' }
  | { status: 'ready'; hasAgentView: boolean; hasToken: boolean };

const SOURCE_ICONS = {
  public: 'globe',
  vault: 'privacy',
  local: 'terminal',
} as const satisfies Record<AgentSource, BrandIconName>;

const SOURCE_TEXT_KEYS = {
  public: {
    title: 'mcpSettings.guide.sources.public.title',
    tag: 'mcpSettings.guide.sources.public.tag',
    body: 'mcpSettings.guide.sources.public.body',
    tryIt: 'mcpSettings.guide.tryIt.public',
  },
  vault: {
    title: 'mcpSettings.guide.sources.vault.title',
    tag: 'mcpSettings.guide.sources.vault.tag',
    body: 'mcpSettings.guide.sources.vault.body',
    tryIt: 'mcpSettings.guide.tryIt.vault',
  },
  local: {
    title: 'mcpSettings.guide.sources.local.title',
    tag: 'mcpSettings.guide.sources.local.tag',
    body: 'mcpSettings.guide.sources.local.body',
    tryIt: 'mcpSettings.guide.tryIt.local',
  },
} as const satisfies Record<AgentSource, { title: string; tag: string; body: string; tryIt: string }>;

const STEP_TEXT_KEYS = {
  inAppChoose: 'mcpSettings.guide.steps.inAppChoose',
  openThenChoose: 'mcpSettings.guide.steps.openThenChoose',
  pasteServerUrl: 'mcpSettings.guide.steps.pasteServerUrl',
  confirmNoSignIn: 'mcpSettings.guide.steps.confirmNoSignIn',
  addHeader: 'mcpSettings.guide.steps.addHeader',
  nameAndUrl: 'mcpSettings.guide.steps.nameAndUrl',
  noAuthCreate: 'mcpSettings.guide.steps.noAuthCreate',
  openFile: 'mcpSettings.guide.steps.openFile',
  pasteBlock: 'mcpSettings.guide.steps.pasteBlock',
  saveRestart: 'mcpSettings.guide.steps.saveRestart',
  openTerminal: 'mcpSettings.guide.steps.openTerminal',
  runCommand: 'mcpSettings.guide.steps.runCommand',
  exportBackup: 'mcpSettings.guide.steps.exportBackup',
  getCode: 'mcpSettings.guide.steps.getCode',
  pasteWithPaths: 'mcpSettings.guide.steps.pasteWithPaths',
  pasteFromMenu: 'mcpSettings.guide.steps.pasteFromMenu',
  runWithPaths: 'mcpSettings.guide.steps.runWithPaths',
} as const satisfies Record<SetupStep['key'], string>;

const BLOCK_LABEL_KEYS = {
  serverUrl: 'mcpSettings.guide.blocks.serverUrl',
  authHeader: 'mcpSettings.guide.blocks.authHeader',
  terminal: 'mcpSettings.guide.blocks.terminal',
  config: 'mcpSettings.guide.blocks.config',
  anyAgent: 'mcpSettings.guide.blocks.anyAgent',
} as const satisfies Record<SetupBlock['id'], string>;

/** One way in, as a card that is also a radio button. */
function SourceCard({
  source,
  isSelected,
  onSelect,
}: {
  source: AgentSource;
  isSelected: boolean;
  onSelect: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const keys = SOURCE_TEXT_KEYS[source];
  return (
    <label
      data-slot={`agent-source-${source}`}
      className={cn(optionRowClass(isSelected), 'p-3.5 md:py-4', !isSelected && 'max-md:bg-background')}
    >
      <input
        type="radio"
        name="agent-source"
        value={source}
        checked={isSelected}
        onChange={onSelect}
        className="sr-only"
      />
      <RadioMark isPicked={isSelected} className="hidden md:flex" />
      <BrandIcon name={SOURCE_ICONS[source]} className="size-6 shrink-0 md:size-5" />
      <span className="min-w-0 flex-1 space-y-1 md:space-y-0.5">
        <span className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <span className="text-[15px] font-semibold leading-snug text-foreground md:text-sm">{t(keys.title)}</span>
          <span className="text-xs font-medium text-muted-foreground">{t(keys.tag)}</span>
        </span>
        <span className="block text-sm leading-relaxed text-muted-foreground">{t(keys.body)}</span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border',
          isSelected ? 'border-foreground bg-foreground text-background' : 'border-muted-foreground',
          'md:hidden',
        )}
      >
        {isSelected && <BrandIcon name="check" className="size-3.5" />}
      </span>
    </label>
  );
}

/** A piece of a text, and the character it starts at, which names it: the same word can stand twice in a line. */
interface TextPiece {
  start: number;
  text: string;
}

/**
 * Gives each piece of a split text its place in that text.
 *
 * @param pieces - the pieces, in order.
 * @param gap - how many characters the split removed between two pieces.
 */
function placePieces({ pieces, gap }: { pieces: readonly string[]; gap: number }): TextPiece[] {
  let start = 0;
  return pieces.map((text) => {
    const piece = { start, text };
    start += text.length + gap;
    return piece;
  });
}

/**
 * One line of a block. It wraps on a phone, and what wraps starts two characters
 * further in than the line, so it reads as the rest of that line and not as a
 * new one. A word moves to the next line whole; it breaks inside only when it is
 * wider than the box, and then after a slash if it has one. The line keeps its own spaces and its line break, so a
 * person who selects the text by hand copies the same text as the button.
 */
function CodeLine({ line, isLast }: { line: string; isLast: boolean }): ReactElement {
  const indent = line.length - line.trimStart().length;
  const hang = `${indent + 2}ch`;
  return (
    <span className="block" style={{ paddingLeft: hang, textIndent: `-${hang}` }}>
      {placePieces({ pieces: line.split(/( +)/u), gap: 0 }).map(({ start, text }) =>
        text.trim() === '' ? text : (
          <span key={start} className="inline-block max-w-full indent-0">
            {placePieces({ pieces: text.split(/(?<=[/])(?=[^/])/u), gap: 0 }).map((piece) => (
              <Fragment key={piece.start}>
                {piece.start > 0 && <wbr />}
                {piece.text}
              </Fragment>
            ))}
          </span>
        ),
      )}
      {!isLast && '\n'}
    </span>
  );
}

/**
 * The text to paste, on a dark ground in both themes, under a bar that names it and copies it.
 *
 * @param hiddenToken - a token to show as dots, or null. The button copies the real text either way.
 */
function CopyBlock({ block, hiddenToken }: { block: SetupBlock; hiddenToken: string | null }): ReactElement {
  const { t } = useTranslation();
  const label = block.file ?? t(BLOCK_LABEL_KEYS[block.id]);
  const shownText = hiddenToken === null ? block.text : block.text.replaceAll(hiddenToken, maskToken(hiddenToken));
  const lines = placePieces({ pieces: shownText.split('\n'), gap: 1 });
  const lastStart = lines.at(-1)?.start;
  return (
    <div data-slot="agent-copy-block" data-block={block.id} className="border border-border md:border-0">
      <div className="flex items-center justify-between gap-3 bg-muted/50 py-1.5 pl-3.5 pr-1.5">
        <span className="min-w-0 truncate font-mono text-xs font-medium text-foreground">{label}</span>
        <CopyButton value={block.text} label={label} />
      </div>
      {/* A long line wraps, so a phone shows all of it (`CodeLine`). */}
      <pre className="whitespace-pre-wrap bg-foreground px-3.5 py-3 font-mono text-xs leading-relaxed text-background [overflow-wrap:anywhere] dark:bg-background dark:text-foreground">
        <code>
          {lines.map(({ start, text }) => (
            <CodeLine key={start} line={text} isLast={start === lastStart} />
          ))}
        </code>
      </pre>
    </div>
  );
}

/** One numbered sentence, with the names of other apps' menus set apart from the words around them. */
function StepText({ step }: { step: SetupStep }): ReactElement {
  return (
    <Trans
      i18nKey={STEP_TEXT_KEYS[step.key]}
      values={step.values}
      shouldUnescape
      components={{
        name: <strong className="font-semibold text-foreground" />,
        // A block of its own, so a path moves to the next line whole. It breaks inside only when it is wider than the line.
        file: <code className="inline-block max-w-full font-mono text-[13px] text-foreground [overflow-wrap:anywhere]" />,
        figure: <span className={FIGURE_CLASS} />,
        backup: (
          <Link to="/settings/data" className="font-medium text-primary underline underline-offset-4">
            {/* Replaced by the linked run from the catalog entry. */}
            backup
          </Link>
        ),
      }}
    />
  );
}

/**
 * The stand-in for a token, as the block below prints it. It ignores the words
 * the catalog has inside the tag: the angle brackets in the real text would be
 * read as a tag there.
 */
function TokenPlaceholder(): ReactElement {
  return <code className="whitespace-nowrap font-mono text-[13px] font-medium text-foreground">{TOKEN_PLACEHOLDER}</code>;
}

/**
 * What to do with the token in the blocks below it: put it in, or know that the
 * copy button already does. Either way the text is a password from then on.
 */
function TokenNote({ isPlaceholder, isHidden }: { isPlaceholder: boolean; isHidden: boolean }): ReactElement {
  const { t } = useTranslation();
  return (
    <Note icon="key" data-slot="agent-token-hint">
      {isPlaceholder ?
        <Trans i18nKey="mcpSettings.guide.replaceToken" components={{ token: <TokenPlaceholder /> }} />
      : isHidden ?
        t('mcpSettings.guide.copyHasToken')
      : t('mcpSettings.guide.textHoldsToken')}{' '}
      {t('mcpSettings.guide.tokenIsSecret')}
    </Note>
  );
}

/** A line under the steps: an icon and a sentence, quieter than the steps themselves, or amber when a step will fail. */
function Note({
  icon,
  tone = 'quiet',
  children,
  ...props
}: {
  icon: BrandIconName;
  tone?: 'quiet' | 'warning';
  children: ReactNode;
  'data-slot'?: string;
}): ReactElement {
  return (
    <p
      {...props}
      className={cn(
        'flex items-start gap-2 text-sm leading-relaxed',
        tone === 'warning' ? 'bg-accent-amber-surface px-3 py-2.5 text-accent-amber' : 'text-muted-foreground',
      )}
    >
      <BrandIcon name={icon} className="mt-[3px] size-4" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/**
 * What the vault still needs, as two links down the page, each with its state in
 * a word. They were boxes once, and a box asks to be ticked.
 */
function VaultChecklist({ vault }: { vault: VaultReadiness }): ReactElement {
  const { t } = useTranslation();
  if (vault.status === 'signed-out') {
    return (
      <Note icon="key">
        {t('mcpSettings.needsSession')}{' '}
        <Link to="/settings/account" className="font-medium text-primary underline underline-offset-4">
          {t('mcpSettings.needsSessionCta')}
        </Link>
      </Note>
    );
  }
  if (vault.status === 'unavailable') return <Note icon="info">{t('mcpSettings.unavailable')}</Note>;
  const items = [
    {
      id: 'view',
      icon: 'eye',
      isDone: vault.hasAgentView,
      href: '#agent-view',
      text: t('mcpSettings.guide.vault.publishView'),
    },
    {
      id: 'token',
      icon: 'key',
      isDone: vault.hasToken,
      href: '#agent-tokens',
      text: t('mcpSettings.guide.vault.createToken'),
    },
  ] as const;
  return (
    <ul data-slot="agent-vault-checklist" className="grid gap-2 sm:grid-cols-2">
      {items.map((item) => (
        <li key={item.id}>
          <a
            href={item.href}
            data-done={item.isDone}
            className="flex min-h-14 items-center gap-2.5 border border-border bg-background px-3 py-2 transition-colors hover:bg-muted/50 md:border-0 md:bg-muted/50 md:hover:bg-muted"
          >
            <BrandIcon name={item.icon} className="size-5 text-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium leading-snug text-primary underline underline-offset-4">
                {item.text}
              </span>
              <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                {item.isDone && <BrandIcon name="check" className="size-3.5 text-primary" />}
                {item.isDone ? t('mcpSettings.guide.vault.done') : t('mcpSettings.guide.vault.todo')}
              </span>
            </span>
            <BrandIcon name="arrow-down" className="size-4 text-muted-foreground" />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The numbered steps, the text to copy, and the first question to ask. */
function SetupSteps({
  setup,
  appName,
  source,
  hiddenToken,
}: {
  setup: Extract<AgentSetup, { status: 'ready' }>;
  /** What the picked app is called, for the lines that say what it does. */
  appName: string;
  source: AgentSource;
  hiddenToken: string | null;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="space-y-4">
      {/* Before the steps, because the last of them saves or runs the text. */}
      {source === 'vault' && (
        <TokenNote isPlaceholder={setup.hasTokenPlaceholder === true} isHidden={hiddenToken !== null} />
      )}
      <ol className="space-y-3">
        {setup.steps.map((step, index) => (
          <li
            key={step.key}
            className="flex items-start gap-3 text-[15px] leading-relaxed text-foreground/90 md:text-sm md:leading-relaxed"
          >
            <span aria-hidden="true" className="font-medium tabular-nums text-muted-foreground">
              {index + 1}.
            </span>
            <span className="min-w-0 flex-1">
              <StepText step={step} />
            </span>
          </li>
        ))}
      </ol>
      <div className="space-y-3">
        {setup.blocks.map((block) => (
          <CopyBlock key={block.id} block={block} hiddenToken={hiddenToken} />
        ))}
      </div>
      <div className="space-y-2">
        {setup.needsHeaderField === true && <Note icon="info">{t('mcpSettings.guide.headerFieldMissing', { section: 'Request headers' })}</Note>}
        {setup.callsFromTheCloud && <Note icon="globe">{t('mcpSettings.guide.callsFromTheCloud', { app: appName })}</Note>}
        <Note icon="feedback">
          {t('mcpSettings.guide.tryIt.lead')}{' '}
          <span className="font-medium text-foreground">
            <Figures text={t(SOURCE_TEXT_KEYS[source].tryIt)} />
          </span>
        </Note>
      </div>
    </div>
  );
}

/** The numbered steps and the blocks to copy, or the plain reason this pair does not work. */
function SetupPanel({
  setup,
  appName,
  source,
  isReachable,
  hasOfflineWay,
  hiddenToken,
}: {
  setup: AgentSetup;
  appName: string;
  source: AgentSource;
  /** Whether an app that calls from its maker's servers can open the address the blocks carry. */
  isReachable: boolean;
  /** Whether the same app can read the same data from a backup file, with no address at all. */
  hasOfflineWay: boolean;
  hiddenToken: string | null;
}): ReactElement {
  const { t } = useTranslation();
  if (setup.status === 'unsupported') {
    return (
      <div
        className="surface-brand-soft space-y-3 border border-dashed border-border p-4 md:border-0"
        data-slot="agent-unsupported"
      >
        <p className="text-sm leading-relaxed text-muted-foreground">
          {source === 'vault' ?
            t('mcpSettings.guide.unsupported.chatgptVault')
          : t('mcpSettings.guide.unsupported.chatgptLocal')}
        </p>
        <Link
          to="/settings/data"
          className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {t('mcpSettings.copyDigestLink')}
        </Link>
      </div>
    );
  }
  const steps = <SetupSteps setup={setup} appName={appName} source={source} hiddenToken={hiddenToken} />;
  if (!setup.callsFromTheCloud || isReachable) return steps;
  // FOLDED, not removed. The steps cannot work from this address, but a person
  // who opens the app through a tunnel reads them here and pastes another one.
  return (
    <div className="space-y-4">
      <Note icon="alert" tone="warning" data-slot="agent-address-warning">
        {t('mcpSettings.guide.addressIsLocal', { app: appName })}
        {hasOfflineWay &&
          ` ${t('mcpSettings.guide.offlineInstead', { app: appName, choice: t(SOURCE_TEXT_KEYS.local.title) })}`}
      </Note>
      <details
        data-slot="agent-folded-steps"
        className="group border border-border px-3.5 md:border-x-0 md:border-b-0 md:px-0 md:pt-2"
      >
        <summary className="flex min-h-11 cursor-pointer list-none md:min-h-9 items-center justify-between gap-3 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
          {t('mcpSettings.guide.showStepsAnyway')}
          <BrandIcon name="chevron-down" className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="pb-3.5 pt-1.5">{steps}</div>
      </details>
    </div>
  );
}

/**
 * The guide.
 *
 * @param origin - this instance's own address, for the public endpoint.
 * @param syncServerUrl - the core server's address, or null when the instance has none (then there is no vault card).
 * @param source - the way in that is picked. The page holds it, because the facts under the guide follow it.
 * @param onSourceChange - raised when the person picks another way in.
 * @param vault - what the person still has to do before the vault answers.
 * @param freshToken - the token the page has just created, or null. It is shown once and kept in memory only.
 * @param isTokenVisible - whether the person asked to see that token. Until then every block shows dots.
 */
export function AgentSetupGuide({
  origin,
  syncServerUrl,
  source,
  onSourceChange,
  vault,
  freshToken,
  isTokenVisible,
}: {
  origin: string;
  syncServerUrl: string | null;
  source: AgentSource;
  onSourceChange: (source: AgentSource) => void;
  vault: VaultReadiness;
  freshToken: string | null;
  isTokenVisible: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const id = useId();
  const [pickedClient, setPickedClient] = useState<AgentClient | null>(null);
  const [isTokenFilledIn, setIsTokenFilledIn] = useState(true);

  const sources: AgentSource[] = syncServerUrl === null ? ['public', 'local'] : ['public', 'vault', 'local'];
  // The app shown first is one that works here: the first two call from the
  // internet, and an address on a home network is closed to them.
  const client = pickedClient ?? (isReachableFromTheCloud(publicMcpUrl(origin)) ? 'claude' : 'cursor');
  const url = source === 'vault' && syncServerUrl !== null ? vaultMcpUrl(syncServerUrl) : publicMcpUrl(origin);
  const setup = buildAgentSetup({ client, source, url, token: isTokenFilledIn ? freshToken : null });

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = AGENT_CLIENTS[(index + step + AGENT_CLIENTS.length) % AGENT_CLIENTS.length];
    if (next === undefined) return;
    setPickedClient(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  }

  return (
    <section id="agent-setup" data-slot="agent-setup-guide" className={cn(SETTINGS_STACK_CLASS, 'scroll-mt-24')}>
      <SectionEyebrow as="h2">{t('mcpSettings.guide.title')}</SectionEyebrow>
      <div className={cn(SETTINGS_INSET_CLASS, 'divide-y divide-border')}>
        <fieldset className="space-y-3 p-4 md:space-y-4 md:p-(--card-pad)">
          <legend className="float-left mb-3 w-full text-[15px] font-semibold text-foreground md:mb-4">
            {t('mcpSettings.guide.sourceQuestion')}
          </legend>
          <div className={cn(OPTION_LIST_CLASS, 'clear-both gap-2.5 md:last:-mb-(--card-pad) md:last:border-b-0')}>
            {sources.map((candidate) => (
              <SourceCard
                key={candidate}
                source={candidate}
                isSelected={candidate === source}
                onSelect={() => onSourceChange(candidate)}
              />
            ))}
          </div>
          {source === 'vault' && <VaultChecklist vault={vault} />}
          {source === 'vault' && <Note icon="self-host">{t('mcpSettings.guide.serverReadsView')}</Note>}
          {source !== 'public' && <Note icon="eye">{t('mcpSettings.guide.providerReads')}</Note>}
        </fieldset>

        <div className="space-y-4 p-4 md:space-y-5 md:p-(--card-pad)">
          <p id={`${id}-client`} className="text-[15px] font-semibold text-foreground">
            {t('mcpSettings.guide.clientQuestion')}
          </p>
          <div role="tablist" aria-labelledby={`${id}-client`} className="flex flex-wrap gap-2">
            {AGENT_CLIENTS.map((candidate, index) => {
              const isSelected = candidate === client;
              return (
                <button
                  key={candidate}
                  id={`${id}-tab-${candidate}`}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  aria-controls={`${id}-panel`}
                  tabIndex={isSelected ? 0 : -1}
                  data-slot={`agent-client-${candidate}`}
                  onClick={() => setPickedClient(candidate)}
                  onKeyDown={(event) => handleTabKey(event, index)}
                  className={cn(
                    'min-h-11 border px-3 py-2 text-sm font-medium transition-colors md:min-h-8 md:py-1',
                    FOCUS_RING_CLASS,
                    isSelected ? CHOICE_PICKED_CLASS : CHOICE_IDLE_CLASS,
                  )}
                >
                  {agentClientLabel({ client: candidate, source })}
                </button>
              );
            })}
          </div>
          {source === 'vault' && freshToken !== null && (
            <div className="flex items-center justify-between gap-4 border border-primary/40 bg-primary/5 px-3.5 py-3 md:border-0 md:bg-muted/50">
              <Label htmlFor={`${id}-fill`} className="text-sm font-medium leading-snug">
                {t('mcpSettings.guide.fillToken')}
              </Label>
              <Switch
                id={`${id}-fill`}
                data-slot="agent-fill-token"
                checked={isTokenFilledIn}
                onCheckedChange={setIsTokenFilledIn}
              />
            </div>
          )}
          <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${client}`} data-slot="agent-setup-panel">
            <SetupPanel
              appName={AGENT_CLIENT_NAMES[client]}
              setup={setup}
              source={source}
              isReachable={isReachableFromTheCloud(url)}
              hasOfflineWay={source === 'vault' && buildAgentSetup({ client, source: 'local', url, token: null }).status === 'ready'}
              hiddenToken={isTokenVisible ? null : freshToken}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

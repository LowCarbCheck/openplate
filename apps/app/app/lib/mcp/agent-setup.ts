/**
 * What a person has to do in each AI app to connect it to openplate, as data.
 *
 * Pure: every address, token and path comes in as a value, and the words live
 * in the translation catalogs. `tests/unit/mcp-agent-setup.test.ts` parses every
 * block this module writes, because a config a person pastes has to be right
 * the first time.
 *
 * ── WHERE THE STEPS COME FROM ────────────────────────────────────────────
 *
 * Each app's own documentation, read on 2026-12-23: Claude (custom connectors,
 * request headers), ChatGPT (custom MCP server), Cursor (`mcp.json`), Goose
 * (`config.yaml`, `streamable_http`) and OpenClaw (`openclaw mcp add`).
 * Menu names of other apps are values here and never catalog text, so a
 * translator cannot rename a button in somebody else's product.
 *
 * ── TWO THINGS THAT ARE NOT OFFERED, ON PURPOSE ──────────────────────────
 *
 * ChatGPT accepts no sign-in or OAuth, never a fixed bearer token, so it cannot
 * open the vault, and it cannot start a program on a computer either. The guide
 * says so instead of printing steps that fail.
 *
 * The local bridge runs from the source code. There is no `openplate-mcp`
 * package on npm, so a guide that said `npx openplate-mcp` would fail today, and
 * would run a stranger's program on a backup file the day somebody else took
 * the name.
 */
import { REPO_URL } from '#app/lib/brand';

/** What the agent may reach. */
export type AgentSource = 'public' | 'vault' | 'local';

export const AGENT_CLIENTS = ['claude', 'chatgpt', 'cursor', 'goose', 'openclaw'] as const;
export type AgentClient = (typeof AGENT_CLIENTS)[number];

/** Product names, the same in every language. */
export const AGENT_CLIENT_NAMES = {
  claude: 'Claude Desktop',
  chatgpt: 'ChatGPT',
  cursor: 'Cursor',
  goose: 'Goose',
  openclaw: 'OpenClaw',
} as const satisfies Record<AgentClient, string>;

/**
 * The name on an app's tab. Offline, the last one also stands for every other agent that starts
 * a program on the computer (stdio), because only that way in has a block for them.
 */
export function agentClientLabel({ client, source }: { client: AgentClient; source: AgentSource }): string {
  if (client === 'openclaw' && source === 'local') return `${AGENT_CLIENT_NAMES.openclaw} / stdio`;
  return AGENT_CLIENT_NAMES[client];
}

/** Stands where the token goes until the page has a real one. Never a value a server would accept. */
export const TOKEN_PLACEHOLDER = '<paste-your-scoped-token>';

/** The two paths only the reader knows. A config file does not expand `~`, so they are written out in full. */
export const REPO_PATH_PLACEHOLDER = '/path/to/openplate';
export const BACKUP_PATH_PLACEHOLDER = '/path/to/openplate-backup.json';

/** The name the connection gets in every app. */
const SERVER_NAME = 'openplate';

export type SetupStepKey =
  | 'inAppChoose'
  | 'openThenChoose'
  | 'pasteServerUrl'
  | 'confirmNoSignIn'
  | 'addHeader'
  | 'nameAndUrl'
  | 'noAuthCreate'
  | 'openFile'
  | 'pasteBlock'
  | 'saveRestart'
  | 'openTerminal'
  | 'runCommand'
  | 'exportBackup'
  | 'getCode'
  | 'pasteWithPaths'
  | 'pasteFromMenu'
  | 'runWithPaths';

/** One numbered step: a catalog sentence and the names it is filled with. */
export interface SetupStep {
  key: SetupStepKey;
  values?: Record<string, string>;
}

/** One thing to copy. `file` names the file the text belongs in and is the block's label when it is set. */
export interface SetupBlock {
  id: 'serverUrl' | 'authHeader' | 'terminal' | 'config' | 'anyAgent';
  file?: string;
  text: string;
}

export type AgentSetup =
  | {
      status: 'ready';
      steps: SetupStep[];
      blocks: SetupBlock[];
      /** The app calls the address from its maker's servers, so a home network address does not work. */
      callsFromTheCloud: boolean;
      /** The text carries `TOKEN_PLACEHOLDER`, so the page says that the reader has to replace it. */
      hasTokenPlaceholder?: boolean;
      /** The app's maker gives the header field to some accounts only, so the steps can stop at the last one. */
      needsHeaderField?: boolean;
    }
  | { status: 'unsupported' };

const CURSOR_FILE = '~/.cursor/mcp.json';
const GOOSE_FILE = '~/.config/goose/config.yaml';
const CLAUDE_DESKTOP_FILE = 'claude_desktop_config.json';

/** The command that starts the local bridge, as a program and its arguments. */
const BRIDGE_COMMAND = 'pnpm';
const BRIDGE_ARGS = [
  '--silent',
  '--dir',
  `${REPO_PATH_PLACEHOLDER}/apps/app`,
  'mcp',
  '--backup',
  BACKUP_PATH_PLACEHOLDER,
];

/** The same command on one line, for an agent that takes a program instead of a config block. */
const BRIDGE_LINE = [BRIDGE_COMMAND, ...BRIDGE_ARGS].join(' ');

const GET_THE_CODE = [`git clone ${REPO_URL}`, 'cd openplate/apps/app', 'pnpm install'].join('\n');

/** One server in the config file every client but Goose reads: an address, or a program to start. */
type McpServerEntry = { url: string; headers?: { Authorization: string } } | { command: string; args: string[] };

function clientJson(server: McpServerEntry): string {
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: server } }, null, 2);
}

/** A JSON config for an address: the header is only there when there is a token to send. */
function remoteJson({ url, token }: { url: string; token: string | null }): string {
  return clientJson(token === null ? { url } : { url, headers: { Authorization: `Bearer ${token}` } });
}

const LOCAL_JSON = clientJson({ command: BRIDGE_COMMAND, args: BRIDGE_ARGS });

/** Goose keeps its extensions in YAML. JSON strings are valid YAML strings, so every value is quoted the JSON way. */
function gooseYaml(lines: string[]): string {
  return ['extensions:', `  ${SERVER_NAME}:`, ...lines.map((line) => `    ${line}`)].join('\n');
}

function gooseRemote({ url, token }: { url: string; token: string | null }): string {
  const headers =
    token === null ? ['headers: {}'] : ['headers:', `  Authorization: ${JSON.stringify(`Bearer ${token}`)}`];
  return gooseYaml([
    'type: streamable_http',
    `name: ${SERVER_NAME}`,
    'enabled: true',
    `uri: ${JSON.stringify(url)}`,
    ...headers,
    'timeout: 300',
  ]);
}

const GOOSE_LOCAL = gooseYaml([
  'type: stdio',
  `name: ${SERVER_NAME}`,
  'enabled: true',
  `cmd: ${BRIDGE_COMMAND}`,
  'args:',
  ...BRIDGE_ARGS.map((arg) => `  - ${JSON.stringify(arg)}`),
  'timeout: 300',
]);

function openclawRemote({ url, token }: { url: string; token: string | null }): string {
  const lines = [`openclaw mcp add ${SERVER_NAME}`, `  --url ${url}`, '  --transport streamable-http'];
  if (token !== null) lines.push(`  --header "Authorization=Bearer ${token}"`);
  return lines.join(' \\\n');
}

const OPENCLAW_LOCAL = [
  `openclaw mcp add ${SERVER_NAME}`,
  `  --command ${BRIDGE_COMMAND}`,
  ...BRIDGE_ARGS.map((arg) => `  --arg ${arg}`),
].join(' \\\n');

/** The steps and blocks for an app that reads a file. */
function fileSetup({ file, app, text }: { file: string; app: string; text: string }): AgentSetup {
  return {
    status: 'ready',
    steps: [
      { key: 'openFile', values: { file } },
      { key: 'pasteBlock', values: { name: SERVER_NAME } },
      { key: 'saveRestart', values: { app } },
    ],
    blocks: [{ id: 'config', file, text }],
    callsFromTheCloud: false,
  };
}

/** The steps for the local bridge in an app that reads a file. */
function localFileSetup({
  file,
  place,
  pasteStep = 'pasteWithPaths',
  app,
  text,
}: {
  file: string;
  place: string;
  /** `pasteFromMenu` when `place` is a menu of the app that leads to the file, not the file itself. */
  pasteStep?: 'pasteWithPaths' | 'pasteFromMenu';
  app: string;
  text: string;
}): AgentSetup {
  return {
    status: 'ready',
    steps: [{ key: 'exportBackup' }, { key: 'getCode' }, { key: pasteStep, values: { place, name: 'openplate', app } }],
    blocks: [
      { id: 'terminal', text: GET_THE_CODE },
      { id: 'config', file, text },
    ],
    callsFromTheCloud: false,
  };
}

function localSetup(client: AgentClient): AgentSetup {
  switch (client) {
    case 'claude':
      return localFileSetup({
        file: CLAUDE_DESKTOP_FILE,
        place: 'Settings > Developer > Edit Config',
        pasteStep: 'pasteFromMenu',
        app: AGENT_CLIENT_NAMES.claude,
        text: LOCAL_JSON,
      });
    case 'cursor':
      return localFileSetup({ file: CURSOR_FILE, place: CURSOR_FILE, app: AGENT_CLIENT_NAMES.cursor, text: LOCAL_JSON });
    case 'goose':
      return localFileSetup({ file: GOOSE_FILE, place: GOOSE_FILE, app: AGENT_CLIENT_NAMES.goose, text: GOOSE_LOCAL });
    case 'openclaw':
      return {
        status: 'ready',
        steps: [{ key: 'exportBackup' }, { key: 'getCode' }, { key: 'runWithPaths' }],
        blocks: [
          { id: 'terminal', text: GET_THE_CODE },
          { id: 'config', file: 'OpenClaw', text: OPENCLAW_LOCAL },
          { id: 'anyAgent', text: BRIDGE_LINE },
        ],
        callsFromTheCloud: false,
      };
    case 'chatgpt':
      return { status: 'unsupported' };
  }
}

function claudeRemote({ url, token }: { url: string; token: string | null }): AgentSetup {
  const lastStep: SetupStep =
    token === null ?
      { key: 'confirmNoSignIn', values: { option: 'No sign-in', action: 'Add' } }
    : { key: 'addHeader', values: { section: 'Request headers', header: 'authorization', action: 'Add' } };
  const blocks: SetupBlock[] = [{ id: 'serverUrl', text: url }];
  if (token !== null) blocks.push({ id: 'authHeader', text: `Bearer ${token}` });
  return {
    status: 'ready',
    steps: [
      {
        key: 'inAppChoose',
        values: {
          app: AGENT_CLIENT_NAMES.claude,
          place: 'Customize > Connectors',
          action: 'Add > Add custom connector',
        },
      },
      { key: 'pasteServerUrl', values: { action: 'Continue' } },
      lastStep,
    ],
    blocks,
    callsFromTheCloud: true,
    needsHeaderField: token !== null,
  };
}

function chatgptRemote({ url, token }: { url: string; token: string | null }): AgentSetup {
  if (token !== null) return { status: 'unsupported' };
  return {
    status: 'ready',
    steps: [
      { key: 'openThenChoose', values: { place: 'chatgpt.com/plugins', action: '+ > Add custom MCP server' } },
      { key: 'nameAndUrl', values: { name: SERVER_NAME } },
      { key: 'noAuthCreate', values: { option: 'No authentication', action: 'Create as a plugin' } },
    ],
    blocks: [{ id: 'serverUrl', text: url }],
    callsFromTheCloud: true,
  };
}

function remoteSetup({
  client,
  url,
  token,
}: {
  client: AgentClient;
  url: string;
  token: string | null;
}): AgentSetup {
  switch (client) {
    case 'claude':
      return claudeRemote({ url, token });
    case 'chatgpt':
      return chatgptRemote({ url, token });
    case 'cursor':
      return fileSetup({ file: CURSOR_FILE, app: AGENT_CLIENT_NAMES.cursor, text: remoteJson({ url, token }) });
    case 'goose':
      return fileSetup({ file: GOOSE_FILE, app: AGENT_CLIENT_NAMES.goose, text: gooseRemote({ url, token }) });
    case 'openclaw':
      return {
        status: 'ready',
        steps: [{ key: 'openTerminal', values: { app: 'OpenClaw' } }, { key: 'runCommand' }],
        blocks: [{ id: 'terminal', text: openclawRemote({ url, token }) }],
        callsFromTheCloud: false,
      };
  }
}

/** Names and address blocks that only mean something on one computer or one home network. */
const LOCAL_HOST_PATTERN =
  /^(?:localhost|.+\.local|.+\.localhost|127\..+|10\..+|192\.168\..+|172\.(?:1[6-9]|2\d|3[01])\..+|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\..+|\[.+\])$/;

/**
 * Whether an app that calls from its maker's servers can open the address.
 *
 * It needs `https`, and a host the internet knows: a name with a dot in it that
 * is not a home network address. An IPv6 literal counts as local, because no
 * such app takes one.
 */
export function isReachableFromTheCloud(url: string): boolean {
  if (!url.startsWith('https://')) return false;
  const { hostname } = new URL(url);
  return hostname.includes('.') && !LOCAL_HOST_PATTERN.test(hostname);
}

/** A token as the page shows it: the fixed prefix, then dots. The copy button always takes the real one. */
export function maskToken(token: string): string {
  const prefix = /^[a-z]+_[a-z]+_/.exec(token)?.[0] ?? '';
  return `${prefix}${'•'.repeat(16)}`;
}

/** The public endpoint of this instance. */
export function publicMcpUrl(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/api/mcp`;
}

/** The hosted endpoint of the instance's core server. */
export function vaultMcpUrl(syncServerUrl: string): string {
  return `${syncServerUrl.replace(/\/+$/, '')}/mcp`;
}

/**
 * The steps and the text to copy for one app and one source.
 *
 * @param client - the app the person uses.
 * @param source - what the agent may reach.
 * @param url - the endpoint for `public` and `vault`; not read for `local`.
 * @param token - the person's scoped token, or null to print the placeholder. Read for `vault` only.
 */
export function buildAgentSetup({
  client,
  source,
  url,
  token,
}: {
  client: AgentClient;
  source: AgentSource;
  url: string;
  token: string | null;
}): AgentSetup {
  if (source === 'local') return localSetup(client);
  if (source === 'public') return remoteSetup({ client, url, token: null });
  const setup = remoteSetup({ client, url, token: token ?? TOKEN_PLACEHOLDER });
  if (setup.status === 'unsupported' || token !== null) return setup;
  return { ...setup, hasTokenPlaceholder: true };
}

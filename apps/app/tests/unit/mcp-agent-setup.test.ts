/**
 * What `/settings/mcp` tells a person to paste, for every app and every source.
 *
 * A config that is wrong by one bracket fails in somebody else's app, with
 * somebody else's error message, so every JSON block is parsed here and every
 * other block is read line by line.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  AGENT_CLIENTS,
  BACKUP_PATH_PLACEHOLDER,
  TOKEN_PLACEHOLDER,
  agentClientLabel,
  buildAgentSetup,
  isReachableFromTheCloud,
  maskToken,
  publicMcpUrl,
  vaultMcpUrl,
  type AgentClient,
  type AgentSource,
} from '../../app/lib/mcp/agent-setup';

const PUBLIC_URL = 'https://food.example.test/api/mcp';
const VAULT_URL = 'https://core.example.test/mcp';
const TOKEN = 'opl_mcp_example';

/** Every block of one setup as one text, or a failure when the app cannot be connected that way. */
function textOf({
  client,
  source,
  token = null,
}: {
  client: AgentClient;
  source: AgentSource;
  token?: string | null;
}): string {
  const setup = buildAgentSetup({ client, source, url: source === 'public' ? PUBLIC_URL : VAULT_URL, token });
  if (setup.status === 'unsupported') assert.fail(`${client} has no steps for ${source}`);
  return setup.blocks.map((block) => block.text).join('\n');
}

describe('the two addresses', () => {
  it('are built from this instance, with one slash', () => {
    assert.equal(publicMcpUrl('https://food.example.test/'), PUBLIC_URL);
    assert.equal(vaultMcpUrl('https://core.example.test'), VAULT_URL);
  });
});

describe('an address an app in the cloud can open', () => {
  it('has https and a name the internet knows', () => {
    assert.ok(isReachableFromTheCloud(PUBLIC_URL));
    assert.ok(isReachableFromTheCloud('https://food.example.test:8443/api/mcp'));
  });

  it('is not http, one computer, or a home or tailnet network', () => {
    for (const url of [
      'http://food.example.test/api/mcp',
      'https://localhost:3000/api/mcp',
      'https://openplate/api/mcp',
      'https://nas.local/api/mcp',
      'https://192.168.1.20/api/mcp',
      'https://10.0.0.5/api/mcp',
      'https://172.16.4.1/api/mcp',
      'https://100.101.102.103/api/mcp',
      'https://[fd7a::1]/api/mcp',
    ]) {
      assert.equal(isReachableFromTheCloud(url), false, url);
    }
    // Control: the neighbours of those private ranges are public.
    assert.ok(isReachableFromTheCloud('https://172.32.4.1/api/mcp'));
    assert.ok(isReachableFromTheCloud('https://100.63.1.1/api/mcp'));
  });
});

describe('a token on the page', () => {
  it('shows its prefix and dots, and none of the secret', () => {
    const shown = maskToken('op_mcp_s3cr3tvalue');
    assert.match(shown, /^op_mcp_•+$/u);
    assert.equal(maskToken('op_mcp_a').length, shown.length, 'the length of the secret does not show either');
    assert.match(maskToken('no-prefix'), /^•+$/u);
  });
});

describe('which app can reach what', () => {
  it('offers the public endpoint to every app', () => {
    for (const client of AGENT_CLIENTS) assert.ok(textOf({ client, source: 'public' }).includes(PUBLIC_URL), client);
  });

  it('says no for ChatGPT where it has no way to send a token or start a program', () => {
    for (const source of ['vault', 'local'] as const) {
      const setup = buildAgentSetup({ client: 'chatgpt', source, url: VAULT_URL, token: TOKEN });
      assert.equal(setup.status, 'unsupported', source);
    }
  });

  it('gives two or three numbered steps everywhere, and four at most for the local way', () => {
    for (const client of AGENT_CLIENTS) {
      for (const source of ['public', 'vault', 'local'] as const) {
        const setup = buildAgentSetup({ client, source, url: VAULT_URL, token: null });
        if (setup.status === 'unsupported') continue;
        const most = source === 'local' ? 4 : 3;
        assert.ok(setup.steps.length >= 2 && setup.steps.length <= most, `${client}/${source}: ${setup.steps.length}`);
      }
    }
  });
});

describe('the token', () => {
  const withToken = AGENT_CLIENTS.filter((client) => client !== 'chatgpt');

  it('is the placeholder until there is one, and the real one after that', () => {
    for (const client of withToken) {
      const before = textOf({ client, source: 'vault' });
      assert.ok(before.includes(TOKEN_PLACEHOLDER), client);
      const after = textOf({ client, source: 'vault', token: TOKEN });
      assert.ok(after.includes(`Bearer ${TOKEN}`), client);
      assert.ok(!after.includes(TOKEN_PLACEHOLDER), client);
    }
  });

  it('says when the text still holds the placeholder, and only then', () => {
    for (const client of withToken) {
      const flagOf = (source: 'public' | 'vault', token: string | null): boolean => {
        const setup = buildAgentSetup({ client, source, url: VAULT_URL, token });
        if (setup.status === 'unsupported') assert.fail(`${client} has no steps for ${source}`);
        return setup.hasTokenPlaceholder === true;
      };
      assert.equal(flagOf('vault', null), true, client);
      assert.equal(flagOf('vault', TOKEN), false, client);
      assert.equal(flagOf('public', null), false, client);
    }
  });

  it('is never printed where it is not needed', () => {
    for (const client of withToken) {
      for (const source of ['public', 'local'] as const) {
        const text = textOf({ client, source, token: TOKEN });
        assert.ok(!text.includes(TOKEN) && !text.includes('Bearer'), `${client}/${source}`);
      }
    }
  });
});

describe('the JSON an app reads', () => {
  it('parses, and names the address and the header for Cursor', () => {
    assert.deepEqual(JSON.parse(textOf({ client: 'cursor', source: 'public' })), {
      mcpServers: { openplate: { url: PUBLIC_URL } },
    });
    assert.deepEqual(JSON.parse(textOf({ client: 'cursor', source: 'vault', token: TOKEN })), {
      mcpServers: { openplate: { url: VAULT_URL, headers: { Authorization: `Bearer ${TOKEN}` } } },
    });
  });

  it('starts the local bridge with a clean stdout, on the backup file the person names', () => {
    const setup = buildAgentSetup({ client: 'claude', source: 'local', url: '', token: null });
    if (setup.status === 'unsupported') assert.fail('Claude Desktop starts local servers');
    const config = setup.blocks.find((block) => block.text.startsWith('{'));
    assert.deepEqual(JSON.parse(config?.text ?? ''), {
      mcpServers: {
        openplate: {
          command: 'pnpm',
          // `--silent`: pnpm prints a banner without it, and stdout is the protocol.
          args: ['--silent', '--dir', '/path/to/openplate/apps/app', 'mcp', '--backup', BACKUP_PATH_PLACEHOLDER],
        },
      },
    });
  });
});

describe('the command for an agent that is not in the list', () => {
  it('is named on the tab in the one way that has it', () => {
    assert.equal(agentClientLabel({ client: 'openclaw', source: 'local' }), 'OpenClaw / stdio');
    for (const source of ['public', 'vault'] as const) {
      assert.equal(agentClientLabel({ client: 'openclaw', source }), 'OpenClaw');
      const setup = buildAgentSetup({ client: 'openclaw', source, url: PUBLIC_URL, token: null });
      if (setup.status === 'unsupported') assert.fail('OpenClaw opens an address');
      assert.equal(setup.blocks.some((block) => block.id === 'anyAgent'), false);
    }
  });

  it('is the plain program with its arguments, with nothing of OpenClaw in it', () => {
    const setup = buildAgentSetup({ client: 'openclaw', source: 'local', url: '', token: null });
    if (setup.status === 'unsupported') assert.fail('OpenClaw starts local servers');
    const line = setup.blocks.find((block) => block.id === 'anyAgent')?.text;
    assert.equal(line, `pnpm --silent --dir /path/to/openplate/apps/app mcp --backup ${BACKUP_PATH_PLACEHOLDER}`);
  });
});

describe('the YAML Goose reads', () => {
  it('nests one extension, two spaces a level', () => {
    assert.equal(
      textOf({ client: 'goose', source: 'vault', token: TOKEN }),
      [
        'extensions:',
        '  openplate:',
        '    type: streamable_http',
        '    name: openplate',
        '    enabled: true',
        `    uri: "${VAULT_URL}"`,
        '    headers:',
        `      Authorization: "Bearer ${TOKEN}"`,
        '    timeout: 300',
      ].join('\n'),
    );
  });
});

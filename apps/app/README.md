# openplate

An open-source, self-hosted food tracker with **BYOK (bring-your-own-key) AI plate
identification**. Snap a photo of your plate. Your own AI provider (OpenRouter, Mistral, any
OpenAI-compatible endpoint, or Anthropic) estimates the macros. On a copy you run yourself, it is
your key, your provider, and your data. A hosted instance with accounts differs in two ways: the
operator provides the AI, and the operator keeps a recovery key that can open your diary
([docs/sync.md](docs/sync.md#encryption-and-what-the-operator-holds)).

**A copy you run needs no account.** No sign-up, no login, and no password. Open the app and start
logging.
Your diary lives in your browser's own IndexedDB on the device you use, and the app server has
no database at all: one stateless container, no required secrets, nothing to provision. Optional
encrypted sync between devices is a separate service you can ignore forever.

## Try it without installing anything

**<https://openplate.lowcarbcheck.org>** runs this code. There is nothing to sign up for:
open it and start logging, the same as a local install.

It is a demo instance, so treat it as one: no uptime promise, no support, and nothing there
is backed up for you. Your diary lives in that browser's storage, and clearing the browser
clears it. Self-hosting is the equally supported option, and it is the one below.

## Quickstart

You need Docker with its Compose plugin. See [Docker's install guide](https://docs.docker.com/engine/install/),
or on Ubuntu 24.04 run `sudo apt install docker.io docker-compose-v2`. Keep the file in a permanent folder,
because every later command runs from there:

```bash
mkdir -p ~/openplate && cd ~/openplate
curl -O https://raw.githubusercontent.com/LowCarbCheck/openplate/main/docker/compose.yml
docker compose -f compose.yml up -d
```

> **Open it as `http://localhost:3000` on that machine, or over HTTPS.** From another device,
> `http://<its address>:3000` shows the diary. App installation, offline use and the one-click
> OpenRouter connect do not work there. [docs/self-hosting.md](docs/self-hosting.md#https) has the
> fix.

That is the whole setup: one container, no database, no `.env` step, no secret to generate.
The app is reachable at `http://localhost:3000`.

Upgrading is `docker compose -f compose.yml pull && docker compose -f compose.yml up -d`. There is no server-side state to
migrate or lose.

The app notifies you when updates are available. Every six hours, the server
fetches `https://openplate.de/latest.json`. It displays the newest release under
**Settings > About**, along with your current version and commit. The server
sends this request, not a browser. The request contains only your server's IP
address and a User-Agent with the openplate version, platform, and arch. The
project counts unique daily requesting addresses and retains only those totals.
Set `UPDATE_CHECK=off` to disable the check and the counter. The About page will
show that checks are disabled, and the server will send no requests. Details in
[docs/configuration.md](docs/configuration.md#the-release-check).

### Pick a language

openplate ships English, German, French, Italian, Spanish, and Turkish. A visitor who has
not chosen a language sees English. Put `DEFAULT_UI_LANGUAGE=de` in the `.env` beside the compose
file and run `docker compose -f compose.yml up -d` to start them in German instead.

```bash
echo "DEFAULT_UI_LANGUAGE=de" >> .env
```

It is a starting language, not a lock: whatever you set, anyone can switch in
Settings and their choice sticks. An unsupported code fails the boot rather than
falling back, so a typo is loud instead of serving the wrong language forever.

This is the interface only. It does not translate food names or AI replies.

### Add sync

If you also want encrypted sync across devices,
[`docker/topologies/compose.core.yml`](../../docker/topologies/compose.core.yml) brings up the app, the
[openplate-core](https://github.com/LowCarbCheck/openplate/tree/main/apps/core) service, and the Postgres that
sync (and only sync) needs:

```bash
mkdir -p ~/openplate && cd ~/openplate
curl -O https://raw.githubusercontent.com/LowCarbCheck/openplate/main/docker/topologies/compose.core.yml
echo "SERVER_SECRET=$(openssl rand -hex 32)" >> .env
echo "ADMIN_TOKEN=$(openssl rand -hex 32)" >> .env
# The URLs a BROWSER will use. Skip these two only for a localhost trial.
echo "PUBLIC_APP_URL=https://openplate.example.com" >> .env
echo "PUBLIC_SYNC_URL=https://sync.example.com" >> .env
docker compose -f compose.core.yml up -d
```

> **Accounts need HTTPS.** Signing in, signing up, and opening an invitation fail on plain
> `http://<LAN address>`. Nobody can sign up on their own either. You mint the first
> invitation on the server with `ADMIN_TOKEN`. Both steps are in
> [docs/self-hosting.md](docs/self-hosting.md#create-the-first-account).

There are two larger shapes as well: self-hosted AI, and everything at once.
[`docker/topologies/README.md`](../../docker/topologies/README.md) is the one-page map of all four setups.
Each file's header lists the `.env` lines it needs.

Full walkthrough, including a path with no Docker at all:
[docs/self-hosting.md](docs/self-hosting.md) and [docs/sync.md](docs/sync.md).

## Using it

1. Open the app and go through the short onboarding: there is nothing to sign up for.
2. Go to **Settings → AI** and connect an AI provider with your own API key. The fastest path
   is **Connect with OpenRouter** (one-click OAuth, no key to copy-paste). The key is stored
   only in that browser and is sent to nobody but the provider you chose.
3. Use **Scan Plate** to upload a photo and get an AI-estimated macro breakdown, or **Add** to
   log entries manually.
4. **Profile → Your data** downloads a full JSON backup and imports one. Your diary lives on
   this device, so that file is how you move it and how you keep it safe. Plate photos stay on
   the device that took them: they are never exported or synced.

## The components

Run any subset. Only the first one is required.

| Component                                                                     | What it is                                                                                    | Needed?                                                          |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **openplate** (this repo)                                                     | The app. Accountless, local-first, stateless, boots with no required secrets.                 | Yes, it is the product.                                         |
| **[openplate-core](https://github.com/LowCarbCheck/openplate/tree/main/apps/core)**          | An account service whose first feature is encrypted sync. Stores an email address, the encrypted diary, and an escrowed recovery code that lets a password reset return the diary ([docs/sync.md](docs/sync.md#encryption-and-what-the-operator-holds)). It also backs the optional research console at `/study` ([docs/sync.md](docs/sync.md)), which stays dark unless the core server sets `SYNC_RESEARCH=true` (off by default). | No. Everything works without it.                                 |
| **[openplate-inference](https://github.com/LowCarbCheck/openplate/tree/main/apps/inference)**| A self-hosted, OpenAI-compatible plate-photo endpoint: open-weight models, your own hardware. | No. BYOK cloud providers work without it.                        |
| ~~openplate-gateway~~                                                         | Archived 2026-09-04 (M192), merged into openplate-core: a managed instance's own account now carries the AI allowance, so the separate proxy is gone. | n/a |

The app also looks food names up at the [LowCarbCheck](https://lowcarbcheck.org) food
database, through its own server: names only, never a photo or a diary entry. Set
`FOOD_DB_API_KEY` if more than one person scans
([docs/configuration.md](docs/configuration.md#the-food-database-key)).

## Documentation

| Guide | What it covers |
| --- | --- |
| [**Architecture**](./docs/architecture.md) | The three programs and the food database, what each one holds, and how they compose |
| [**Self-hosting**](./docs/self-hosting.md) | Compose walkthroughs, the first account, running without Docker, first run, HTTPS, backups, upgrading |
| [**Configuration**](./docs/configuration.md) | The food database key, the Content-Security-Policy, analytics, managed instances, custom and instance-provided AI endpoints |
| [**Food database API**](./docs/food-database-api.md) | Experimental. The requests and answers a food database must give, so `FOOD_DB_API_URL` can point at a server other than lowcarbcheck.org |
| [**Environment variables**](./docs/environment-variables.md) | Every variable the app, the core server and the inference service read, with its default, and the settings that stop the boot |
| [**Sync**](./docs/sync.md) | Enabling sync across devices, the encryption, and the operator's escrowed recovery key |
| [**Topologies**](./docs/topologies.md) | What to run, from a browser-only install up to a self-hosted household |
| [**Family setup**](./docs/family-setup.md) | Sharing one AI bill across a household, with a spend limit and revocation per person |
| [**Content pages**](./docs/content.md) | The legal pages as markdown files you mount (`CONTENT_DIR`): the folder, the file format, what is refused, and the named sections of the two statutory button pages |
| [**Podman**](./docs/podman.md) | Running these compose files and containers under Podman instead of Docker: the `podman compose` vs. `podman-compose` distinction, and the rootless notes |
| [**Import from YAZIO**](./docs/import-from-yazio.md) | Bringing a YAZIO diary into openplate with the open-source `yazio-exporter` tool, and what does and does not come across |
| [**MCP server**](./docs/mcp.md) | Public zero-account MCP tools (`/api/mcp`), the local zero-knowledge MCP bridge, and non-diagnostic boundaries |

Repository-level specifications live at the root: [`.adr/`](.adr/) (architecture decision
records). Start with
[ADR-0006](.adr/0006-the-app-server-holds-no-accounts.md) for why this server has no
accounts. Also [`AGENTS.md`](AGENTS.md): coding guidelines for this repo;
[`CLAUDE.md`](CLAUDE.md) imports it. [`CONTRIBUTING.md`](CONTRIBUTING.md): how to send a
pull request. [`SECURITY.md`](SECURITY.md): reporting a vulnerability.

## Development

Requires Node.js 24 or newer and pnpm, on **Linux x64 or arm64**. There is no database to install
and no service to start alongside it.

The repo pins an exact pnpm in `package.json`'s `packageManager` field, so run `corepack
enable` first and let it fetch that version: a different global pnpm installs against a
lockfile it does not match. `pnpm-workspace.yaml` also restricts optional native packages to
Linux, so an install on macOS or Windows silently resolves none of them; build in a container
there.

```bash
corepack enable
git clone https://github.com/LowCarbCheck/openplate.git
cd openplate/apps/app
pnpm install
pnpm dev            # http://localhost:3000, nothing to provision first
```

```bash
pnpm typecheck      # react-router typegen && tsc
pnpm lint           # oxlint --max-warnings 0
pnpm test:unit      # node --test against tests/unit/**
pnpm test:integration # node --test against tests/integration/**
pnpm build          # react-router build (NODE_ENV=production)
pnpm start          # tsx ./server.ts (NODE_ENV=production)
```

### Seeding a test device

A fresh browser holds no diary, so every review of a screen starts on an empty app, and there
is no login on this server to sign in with. `pnpm seed:test-account` fixes both:

```bash
pnpm seed:test-account --diary-only          # just the diary file, no network at all
```

That writes `seed-diary.json`, a deterministic three-week diary with days over, at and under
the carb ceiling, days with nothing logged, entries in every meal slot and in none, typed
entries beside photographed ones, a weight series and goals. Open `/settings/data` on a device
and upload it. A fresh browser has to be walked past onboarding first, or `/settings/data` is
unreachable.

With an `openplate-core` instance running, the same command also creates an account you can
sign in as, and pushes the diary to it, so a fresh device pulls a populated diary on its first
sign-in:

```bash
ADMIN_TOKEN=... SEED_PASSPHRASE=... pnpm seed:test-account --url http://localhost:3000
```

`ADMIN_TOKEN` mints the invite and `SEED_PASSPHRASE` becomes the account's password. Neither
has a flag: a credential in argv is a credential in your shell history. The default target is
localhost and any other host needs `--allow-remote`, because **the account this creates is a
real account** on whatever instance you point it at, and nothing removes it for you. Delete it
when you are done, with `pnpm core-api accounts delete <id> --yes` in `openplate-core`.

`pnpm seed:test-account --help` lists the rest: `--weeks`, `--seed`, `--end-day`,
`--timezone`, `--out`, `--email`, `--no-push`.

Built with React Router v8, Express, and IndexedDB in the browser. Every environment variable
is optional tuning: copy `.env.example` to `.env` if you want to change one. The image is
built from `Dockerfile.pnpm`; its entrypoint just starts the server, with no migration or
provisioning step.

## License

openplate is open source under the [MIT License](LICENSE) (SPDX: `MIT`), as is
[openplate-core](https://github.com/LowCarbCheck/openplate/tree/main/apps/core). Run it, read it, change it,
fork it, redistribute it, host it for others, commercially or not, with no restrictions
beyond keeping the copyright and license notice attached to any copy you distribute.

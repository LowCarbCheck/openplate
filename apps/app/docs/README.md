# openplate documentation

openplate is a plate tracker: log what you eat, and optionally photograph it and let an AI
model estimate the macros. It is three separate programs, and **you run only the ones you
need**. The app is the product: it works alone, with no account, no database and no required
server secret, because your diary lives in your browser's own IndexedDB.
[openplate-core](https://github.com/LowCarbCheck/openplate/tree/main/apps/core) adds an account so a diary
can move between your devices, encrypted before it leaves them. On a managed instance the same
account carries an AI allowance, so an organization can share one AI bill with a quota per
person. [openplate-inference](https://github.com/LowCarbCheck/openplate/tree/main/apps/inference) adds a
photo-to-macros endpoint on your own hardware, so no cloud AI provider is involved at all.
Most people run the app and nothing else.

The app also looks food names up in the [LowCarbCheck](https://lowcarbcheck.org) food
database, through its own server. That is on by default and needs no setup;
[architecture.md](architecture.md#the-food-database-is-a-lookup-by-name-through-the-app-server)
says what it sends.

## The map

| Document | What is in it |
| --- | --- |
| [topologies.md](topologies.md) | **Start here.** What should I actually run? Five rungs and one variant, from "nothing" to "everything", with the compose file for each. |
| [self-hosting.md](self-hosting.md) | Running it: compose walkthroughs, first run, HTTPS, backups, upgrading. |
| [configuration.md](configuration.md) | The food database key, the Content-Security-Policy, analytics, managed instances, custom and instance-provided AI endpoints, the OpenRouter flow. |
| [food-database-api.md](food-database-api.md) | Experimental. The contract a food database must meet, so you can point `FOOD_DB_API_URL` at a server other than lowcarbcheck.org. |
| [environment-variables.md](environment-variables.md) | Every variable the app, the core server and the inference service read, with its default. The settings that stop the boot, and sign-up with a Turnstile captcha. |
| [sync.md](sync.md) | Turning on sync across devices, running the `/study` research console, what the CSV exports contain, and what the encryption does and does not hide. |
| [family-setup.md](family-setup.md) | Sharing one AI bill across a household, with a per-person spend limit and per-person revocation. Provider sub-keys first; a managed instance when your provider has none. |
| [architecture.md](architecture.md) | The layer picture: which component holds what, and which one is in the path of your diary, your photo and your food names. |

Decisions that constrain the code live in [`.adr/`](../.adr/). Start with
[ADR-0006](../.adr/0006-the-app-server-holds-no-accounts.md): why this server has no
accounts.

## The other two repos

Each service documents its own operation. Read those before you run it, not this page.

- **openplate-core**: [README](https://github.com/LowCarbCheck/openplate/tree/main/apps/core#readme) for
  running it, [PROTOCOL.md](https://github.com/LowCarbCheck/openplate/blob/main/apps/core/PROTOCOL.md)
  for the normative wire format and an honest list of the metadata the server does learn.
- **openplate-inference**: [README](https://github.com/LowCarbCheck/openplate/tree/main/apps/inference#readme)
  for the quickstart,
  [docs/hardware.md](https://github.com/LowCarbCheck/openplate/blob/main/apps/inference/docs/hardware.md)
  for whether your box can run it,
  [docs/runtimes.md](https://github.com/LowCarbCheck/openplate/blob/main/apps/inference/docs/runtimes.md)
  for pointing it at an Ollama, vLLM or llama.cpp you already run, and
  [docs/configuration.md](https://github.com/LowCarbCheck/openplate/blob/main/apps/inference/docs/configuration.md)
  for its environment variables.

openplate-gateway, the separate AI proxy that used to share one key across a household, was
merged into openplate-core in September 2026 (M192). Its repository is archived.
[architecture.md](architecture.md#history) has the history.

## Working on openplate itself

The repository root has one dev-shell flake for all three apps. Run `nix develop` there to get
Node 24 and pnpm 11 ([`flake.nix`](../../../flake.nix)). If you do not use Nix, install Node 24
or newer and pnpm yourself. You do not need to provision a database or start an external
service. The commands are in the
[README](../README.md#development).

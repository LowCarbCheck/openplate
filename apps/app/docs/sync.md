# Sync across devices

On your own instance, openplate is a local app by default: your diary lives in the browser's
IndexedDB on the device you use, and nothing leaves it until you point the app at a core
server. Moving that diary between devices is the one thing that needs an account, so it lives
in a separate service,
[openplate-core](https://github.com/LowCarbCheck/openplate/tree/main/apps/core), with its own image,
database and secrets.

On your own instance sync is optional. Unset, openplate loses no feature. On the hosted
service every account syncs, so the diary also has an encrypted copy on the server.

## What travels between your devices

Everything the sync engine calls an entity is merged per row, so a change made on one
device reaches the others and a deletion made on one device removes the row on the
others. As of this version that is your personal foods, your food log, your weight
entries, your profile and goals, your fasts, your pantry, your fasting routine, and the
activity marks and awards behind the streak. Your saved meals travel too, as a whole
list rather than row by row, which is the last part of the diary still waiting for a
per-row merge.

Your sharing and research keys travel as well, in a sealed part of the blob that your
own devices can open, and so can an operator who holds your recovery key (see
[Encryption, and what the operator holds](#encryption-and-what-the-operator-holds)). A clinician you
grant a diary to cannot read it.

Three things never travel, whatever you switch on:

- **Plate photos.** They live in a separate database on the device that took them, they
  are excluded from the sync payload and from every backup file, and they clear
  themselves out on a schedule you set.
- **Your AI provider key.** It lives in its own database on the device you entered it
  on, and it goes to nobody but the provider you chose.
- **The record of what you deleted.** Your device writes down the removals it performed
  so it can prove they were deliberate, and that list stays on the device. The removals
  themselves travel; the list does not.

## What it needs

- A running **openplate-core** instance: either the hosted one, your own, or any third-party
  server implementing [the protocol](https://github.com/LowCarbCheck/openplate/blob/main/apps/core/PROTOCOL.md).
  To run your own, use
  [`docker/topologies/compose.core.yml`](../../../docker/topologies/compose.core.yml): see
  [self-hosting.md](self-hosting.md) and [topologies.md](topologies.md).
- `CORE_URL` set on the app, pointing at that service.
- A secure page. Signing in derives your keys with the browser's Web Crypto API, which
  browsers only offer over `https://` or on `localhost`. See
  [self-hosting.md](self-hosting.md#https).
- An account. On your own instance sign-up is by invitation unless you set `OPEN_SIGNUP=true`,
  so you mint the first one yourself:
  [self-hosting.md](self-hosting.md#create-the-first-account).

## Turning it on

`CORE_URL` is the entire switch.

- **Unset** (the default): no sync interface renders anywhere, and no sync request ever
  leaves the app.
- **Set**: the sync screens appear and talk to that URL. Its origin is added to the
  production CSP's `connect-src` automatically: you do not need `CSP_CONNECT_EXTRA` for it.

Restart the app after changing it. Unset it again and the sync screens disappear and the app
stops reaching out. Your local diary is untouched either way.

**Adding a second device:** point it at the same `CORE_URL` and sign in with the same
email address and password you used on the first one. That is the whole procedure, and nothing
has to be copied off the first device.

It must be an address a **browser** can reach. The sync client runs in the page, so a compose
hostname like `http://core:3000` does not work: use the public URL your users' devices
resolve. A malformed value stops the boot on purpose, so a typo cannot look like "sync is
quietly off".

## The research console (`/study`)

The app always carries a `/study` route, and it is inert on an ordinary instance. It comes to
life only when the core server it talks to has `SYNC_RESEARCH=true`, which is **off by
default**: an instance you stand up without touching that flag runs no study, holds no study
graph, and offers nothing to enrol in. Read `openplate-core`'s `.env.example` before turning it
on: it makes the server hold health-adjacent personal data, which is a different undertaking
from holding an encrypted diary.

```mermaid
%% alt: The participant's device adds the diary up to one row per day and seals it for the study. openplate-core stores the sealed rows, and the study console opens them.
flowchart LR
  device["Participant's device"] -->|"daily totals, sealed"| core["openplate-core"]
  core -->|"sealed totals"| console["Study console"]
  console -->|"one row per day"| csv["CSV export"]
```

### Running a study on your own instance

1. **Enable the lane on `openplate-core`.** Set `SYNC_RESEARCH=true` on your core instance and
   set `CORE_URL` on the app. If participants should use AI meal or nutrition-label scanning,
   configure managed AI on the core server or let participants log via the food database and
   manual gram weights without AI.
2. **Create a dedicated study account.** Mint an invitation for the study account, open
   `/study` in the app, create the account there, and generate a study key. The console shows
   the study's account ID and its 12-character key fingerprint for your printed consent
   document. Never reuse a personal diary account as a study account.
3. **Derive the join link offline.** On the researcher's own machine, run `pnpm study:link` in
   `apps/app` with `CORE_URL` and `STUDY_PASSPHRASE` set:

   ```bash
   CORE_URL=https://api.example.org STUDY_PASSPHRASE=... pnpm study:link \
     --email study@example.org \
     --origin https://app.example.org \
     --label "Carb Validation Pilot"
   ```

   This prints the `/join-study#k=...&a=...&n=...` link (digital channel, carrying no
   fingerprint) and the 12-character fingerprint separately (for the printed consent sheet).
   Keep those two channels separate so a substituted key fails enrolment.
4. **Enrol and collect.** Each participant signs in, opens the join link, types the
   12-character fingerprint from the consent sheet, and submits a chosen calendar-day window
   under **Settings, Research studies**. For observational or non-low-carb studies (such as
   sports nutrition), tell participants to pick the **Just track** eating style during
   onboarding so daily carb ceilings and traffic-light verdicts stay off.
5. **Pull and export.** Open `/study`, sign into the study account, pick the date window, pull
   the cohort, and download the CSV. Withdrawn pseudonyms are purged before display and export.

### What the exports contain

Two export paths exist, and studies can choose whichever fits their protocol:

- **Pseudonymised cohort CSV (`/study`, tier `daily-intake:v1`).** One row per participant per
  calendar day in the requested window: `pseudonym`, `date`, `energyKcal`, `proteinG`,
  `carbsG`, `fatG`, `fiberG`, and `loggedEntryCount`. `carbsG` is normalized to total
  carbohydrates (fibre included) across EU/BLS (`available`) and US/FDC (`total`) foods, so
  available carbohydrates equal `carbsG - fiberG`. No food names, meal times, or photos leave
  the device. Contributions are **pseudonymised personal data, never anonymous**, because
  longitudinal daily intake totals can re-identify participants against auxiliary datasets.
- **Individual item-level CSV or JSON (Settings, Data & backup).** Each participant can
  export their own full diary locally (even with no sync account at all) and send it under a
  study code. The food-log CSV includes `logged_at`, `name`, `quantity_grams`, `carbs`,
  `fiber`, `sugars`, `polyols`, `protein`, `fat`, `kcal`, `net_carbs`, `meal`, `source`,
  `ai_estimated`, `curated_source`, and `carb_basis` (`available` for EU/BLS or `total` for
  US/FDC), which allows item-level auditing of weighed vs. AI-estimated entries.

## Encryption, and what the operator holds

Your password never leaves your browser. It is stretched with Argon2id and split by HKDF into
independent branches. Two branches stay on the device to unwrap the data key and your
private settings. A third branch goes to the service as the login credential. They are
cryptographic siblings, not parent and child, so holding one reveals nothing about the others. Your diary is encrypted on the device before
it is uploaded and stays encrypted in transit; the service stores opaque ciphertext, and what
it sees beside that is an email address plus the size and timing of your uploads.

**The operator holds a recovery key.** At signup the app generates a recovery code, wraps your
data key under it, and sends the code to the server, which keeps it sealed under a secret of
its own. That is what makes "forgot my password" return your diary rather than an empty
account: the reset link (mailed, or on an instance with no mail handed to you by the operator)
hands the code back to your browser, which uses it to unwrap the data key and re-wrap it under
the new password.

Stated plainly, because it is the trade this design makes: the operator of an instance can
restore, and therefore in principle read, a diary on it. On an instance you host yourself, you
are that operator. On an instance an organization runs for you, they already see every plate
photo that passes through their AI proxy, so this changes the promise less than it looks, and
it is what buys a password reset that does not lose your data.

Before M192 there was no escrow, and the cost was the other way round: a forgotten password
plus a lost recovery code meant the data was gone, to us and to you, and the app had to show
the code once and ask a person to keep it forever. Nobody does.

Plate photos are never part of a sync payload. They stay on the device that took them, they
are excluded from JSON exports, and on a managed instance the copy that reaches the AI proxy
is read once and the proxy does not store it. A photo that is sent along with a report of a
wrong estimate is kept by the operator for a limited time.

## Sharing a diary with a clinician

On an instance whose core server sets `SYNC_SHARING=true`, a person can let a clinician, such
as a dietitian, read their diary. The clinician sends the person a connect link. The person opens
it and types the twelve characters the clinician reads aloud, so a wrong key is caught before
anything is shared. The person then grants the share under **Settings → Sharing**: the app wraps the data key once more,
under the clinician's public key, and uploads that wrapped copy. The clinician's browser
unwraps it and shows the diary at `/shared`. The server stores the wrapped copy and never the
key to it. A share can be revoked at any time. A private compartment of the diary holds the
person's own sharing and research keys, and a clinician can never open it. Those keys are in
the JSON export too, unencrypted, so that a restored device can still open what was shared with
it; [self-hosting.md](self-hosting.md#backups) says what that means for the file.

The same screen holds the switch for the pulse, an optional instance-wide count of meals and
scans; [architecture.md](architecture.md#what-else-openplate-core-can-carry) says what it
sends.

## Sharing a kitchen with a household

When the core server sets `SYNC_HOUSEHOLDS=true`, up to six adult accounts can share
one household vault. The setting is **off by default**. Signed-in accounts create and manage
their encrypted family vault at `/household` (reached from **Settings > Family vault**), and
cached household allergy profiles are checked inside `/label-check`.

```mermaid
%% alt: Two adults each keep their own encrypted diary, and both open one household vault with a separate key.
flowchart LR
  diaryA["Diary of adult A"] ---|"own key"| a["Adult A"]
  a ---|"household key"| vault["Household vault"]
  vault ---|"household key"| b["Adult B"]
  b ---|"own key"| diaryB["Diary of adult B"]
```

- **What is in it.** Pantry and fridge items, recipes, a shopping list, and each
  person's allergies and life phase, children included. A child is an entry in the
  vault, never an account.
- **What is never in it.** Food logs, weight, fasts, and daily check-ins. Each
  diary keeps its own key. No member can open another member's diary.
- **What the server stores.** The vault as ciphertext, plus its key wrapped once
  for each member. The server can read the household name, who belongs to it, who
  owns it, when each person joined, and the size and time of the last write.
- **When an adult leaves.** Removing a person and replacing the key takes one
  request. The server deletes that person's wrapped key. It rejects the request
  unless it includes a new wrapped key for everyone who stays. From then on, it
  rejects writes made under the old key.

## What used to be here: the gateway

Until M192 a person could join a separate AI gateway from the same invite link, and that
connection travelled with the account inside the sealed compartment. There is no gateway any
more: the core server took over the AI proxy, so on an instance an organization runs, a
signed-in account with an allowance scans through the one server it already talks to, and no
connection step exists to carry anywhere. An instance you host yourself is unchanged: a key
you set up stays on the device you set it up on.

/**
 * `pnpm study:link` prints a study's `/join-study#...` link and consent-sheet
 * fingerprint from the researcher's own machine, without involving the server.
 *
 * The `/study` web console deliberately never renders the raw public key or a
 * shareable link (ADR-0003 prohibition 10, ADR-0008). This script is the
 * researcher's offline companion: it signs into the study account locally,
 * unwraps the study's owner-private compartment, and outputs the two channels
 * separately:
 *   1. The `/join-study#k=...&a=...&n=...` link (digital channel, no fingerprint).
 *   2. The 12-character fingerprint (to print separately in the consent document).
 *
 * Credentials come from the environment (`STUDY_PASSPHRASE`), never from argv.
 *
 * Usage:
 *   CORE_URL=https://api.example.org STUDY_PASSPHRASE=... pnpm study:link \
 *     --email study@example.org \
 *     --origin https://app.example.org \
 *     --label "Carb Validation Pilot" \
 *     [--generate]
 */
import { parseArgs } from 'node:util';
import { resolveCoreUrl } from '../app/config/core-url';
import { buildStudyLink } from '../app/lib/study-link';
import { deriveArgon2idHash } from '../app/lib/sync/engine/crypto/argon2';
import {
  closeStudyConsole,
  generateStudyKey,
  loadStudyIdentity,
  readStudyJoinMaterial,
  signInToStudy,
} from '../app/lib/sync/research/study-session';

interface StudyLinkCliArgs {
  coreUrl: string;
  email: string;
  origin: string;
  label: string | null;
  generate: boolean;
  passphrase: string;
}

function parseCli(): StudyLinkCliArgs {
  const { values } = parseArgs({
    options: {
      url: { type: 'string' },
      email: { type: 'string' },
      origin: { type: 'string' },
      label: { type: 'string' },
      generate: { type: 'boolean', default: false },
    },
    strict: true,
  });

  const coreUrl =
    values.url ??
    resolveCoreUrl({
      env: process.env,
      warn: (message) => process.stderr.write(`${message}\n`),
    }).raw ??
    'http://localhost:3000';
  const email = values.email?.trim() ?? '';
  const origin = (values.origin?.trim() ?? '').replace(/\/+$/, '');
  const label = values.label?.trim() || null;
  const passphrase = process.env.STUDY_PASSPHRASE ?? '';

  if (email === '') throw new Error('Missing required flag: --email <study-account-email>');
  if (origin === '') throw new Error('Missing required flag: --origin <https://app.example.org>');
  if (passphrase === '') throw new Error('Missing required environment variable: STUDY_PASSPHRASE');

  return { coreUrl, email, origin, label, generate: Boolean(values.generate), passphrase };
}

async function main(): Promise<void> {
  const { coreUrl, email, origin, label, generate, passphrase } = parseCli();

  try {
    await signInToStudy({
      serverUrl: coreUrl,
      email,
      passphrase,
      healthConsent: null,
      deriveHash: deriveArgon2idHash,
    });

    const identity = await loadStudyIdentity();
    if (identity.hasUnopenedCompartment) {
      throw new Error('Could not open the study compartment. Check STUDY_PASSPHRASE.');
    }

    if (identity.generationCount === 0) {
      if (!generate) {
        throw new Error('This study account holds no key yet. Generate one in /study or pass --generate.');
      }
      await generateStudyKey();
    }

    const material = await readStudyJoinMaterial();
    if (material === null) {
      throw new Error('Study key material is still unavailable after loading the compartment.');
    }

    const joinLink = buildStudyLink({
      origin,
      studyAccountId: material.accountId,
      publicKeyBase64: material.publicKeyBase64,
      label,
    });

    process.stdout.write(
      [
        `Study account ID : ${material.accountId}`,
        `Key generations  : ${material.generationCount}`,
        `Join link        : ${joinLink}`,
        `Consent print FP : ${material.fingerprint}`,
        '',
        'Share the join link digitally and print the 12-character fingerprint separately',
        'in your ethics-approved consent document. Never send both in the same channel.',
        '',
      ].join('\n'),
    );
  } finally {
    closeStudyConsole();
  }
}

await main();

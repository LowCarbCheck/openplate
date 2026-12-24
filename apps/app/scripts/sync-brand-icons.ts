/**
 * sync-brand-icons, install `openplate-brand`'s line icons as `app/components/brand-icons.tsx`.
 *
 * A DEVELOPER TOOL, run by hand, whose output is COMMITTED, for the reasons `sync-brand.ts` gives:
 * this app's image has no network at build time, and a build that reached GitHub for a picture could
 * fail for a reason that has nothing to do with the app.
 *
 *   pnpm sync:brand-icons                                                 # the brand repository at its highest tag
 *   OPENPLATE_BRAND_REPO=../../../openplate-brand pnpm sync:brand-icons   # a checkout beside this repository
 *   OPENPLATE_BRAND_REF=v0.2.0 pnpm sync:brand-icons                      # any ref
 *
 * ── WHAT IT WRITES ──
 * Two files, both committed. `app/components/brand-icons.tsx` is a React module, `BrandIcon`, with
 * each icon's drawing inlined, so a screen imports it like any component and ships no request for an
 * SVG file. `app/components/brand-icons.provenance.json` records where they came from: the ref, the
 * commit, whether that checkout had uncommitted changes, each icon's canonical file as received with
 * the sha256 the brand manifest published for it, and the sha256 of the module. The unit test
 * `tests/unit/brand-icons.test.ts` reads that back and fails on a hand edit.
 *
 * ── THE SAME THREE RULES AS THE MARK ──
 * It reads a ref, not a working copy, unless told otherwise. It verifies every icon's bytes against
 * `assets/MANIFEST.json` BEFORE it writes anything, so a damaged or hand-edited brand tree changes
 * nothing here. And it installs only the names in `BRAND_ICON_NAMES`, so an icon the brand adds for
 * the website does not arrive in this bundle unasked.
 *
 * ── A CHECKOUT WITH UNCOMMITTED CHANGES ──
 * Reading a local checkout is how a new icon is previewed before the brand repository commits it.
 * Its commit then does not hold the bytes, so the provenance would name a commit that cannot
 * reproduce them. The sync refuses that unless `OPENPLATE_BRAND_ALLOW_MODIFIED=1` is set, and then
 * records `"worktree": "modified"`, which the pre-push gate refuses. A preview can be built and
 * looked at; it cannot be pushed. Commit in the brand repository, then sync again.
 *
 * ── WHY THIS DOES NOT IMPORT `sync-brand.ts` ──
 * That file is a program, importing it runs it, and the duplicated part is thirty lines of git
 * plumbing.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { z } from 'zod';

import {
  BRAND_ICON_NAMES,
  type BrandIconsProvenance,
  parseShippedIcon,
  renderBrandIconsModule,
  sha256Text,
} from './lib/brand-icons';

/** SSH, because `openplate-brand` is private. See `sync-brand.ts`. */
const REPO = 'git@github.com:LowCarbCheck/openplate-brand.git';
const ENV_REPO = 'OPENPLATE_BRAND_REPO';
const ENV_REF = 'OPENPLATE_BRAND_REF';
const ENV_ALLOW_MODIFIED = 'OPENPLATE_BRAND_ALLOW_MODIFIED';

const MANIFEST = 'assets/MANIFEST.json';
const MODULE_FILE = 'app/components/brand-icons.tsx';
const PROVENANCE_FILE = 'app/components/brand-icons.provenance.json';

/** The part of `MANIFEST.json` this script reads. Decoded, so a ref that predates the icons says so. */
const ManifestSchema = z.object({
  producedBy: z.string().min(1),
  icons: z.record(
    z.string(),
    z.object({ file: z.string().min(1), meaning: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  ),
});

function fail(message: string): never {
  console.error(`sync-brand-icons: ${message}`);
  process.exit(1);
}

function git(args: string[], cwd?: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** `v1.2.3` as three numbers, or `null` for anything that is not a plain release tag. */
function version(tag: string): [number, number, number] | null {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** The highest semver tag the repository has, by sorting the tags. See `sync-brand.ts`. */
function highestTag(repo: string): string | null {
  const tags = git(['ls-remote', '--tags', '--refs', repo])
    .split('\n')
    .flatMap((line) => {
      const tag = /refs\/tags\/(?<tag>\S+)$/.exec(line)?.groups?.['tag'];
      return tag !== undefined && version(tag) !== null ? [tag] : [];
    })
    .toSorted((a, b) => {
      const [x, y] = [version(a) ?? [0, 0, 0], version(b) ?? [0, 0, 0]];
      return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
    });
  return tags[0] ?? null;
}

/** A shallow checkout of one ref, a branch, a tag or a commit id. See `sync-brand.ts`, `cloneAt`. */
function cloneAt(repo: string, ref: string, dir: string): void {
  if (!/^[0-9a-f]{40}$/.test(ref)) {
    execFileSync('git', ['clone', '--depth', '1', '--branch', ref, repo, dir], { stdio: 'inherit' });
    return;
  }
  execFileSync('git', ['init', '--quiet', dir], { stdio: 'inherit' });
  execFileSync('git', ['remote', 'add', 'origin', repo], { cwd: dir, stdio: 'inherit' });
  execFileSync('git', ['fetch', '--depth', '1', '--quiet', 'origin', ref], { cwd: dir, stdio: 'inherit' });
  execFileSync('git', ['checkout', '--quiet', 'FETCH_HEAD'], { cwd: dir, stdio: 'inherit' });
}

interface Tree {
  dir: string;
  scratch: boolean;
  ref: string;
}

/** The brand repository's tree, at the ref this run copies from. See `sync-brand.ts`, `brandTree`. */
function brandTree(): Tree {
  const repo = process.env[ENV_REPO] ?? REPO;
  const pinned = process.env[ENV_REF] ?? '';
  const local = existsSync(join(repo, '.git'));

  if (local && pinned === '') {
    const dir = resolve(repo);
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], dir);
    console.log(`sync-brand-icons: reading the checkout at ${dir} (${branch})`);
    return { dir, scratch: false, ref: branch };
  }

  const ref = pinned === '' ? (highestTag(repo) ?? fail(`${repo} has no vX.Y.Z tag to copy from.`)) : pinned;
  const dir = mkdtempSync(join(tmpdir(), 'openplate-brand-icons-'));
  console.log(`sync-brand-icons: cloning ${repo} at ${ref}`);
  cloneAt(repo, ref, dir);
  return { dir, scratch: true, ref };
}

/** Each allowlisted icon's file, read and weighed against the manifest, or a refusal naming them all. */
function receive(tree: Tree): Array<{ name: string; meaning: string; sha256: string; svg: string }> {
  const manifestPath = join(tree.dir, MANIFEST);
  if (!existsSync(manifestPath)) fail(`the brand repository at ${tree.ref} has no ${MANIFEST}.`);
  const parsed = ManifestSchema.safeParse(JSON.parse(readFileSync(manifestPath, 'utf8')));
  if (!parsed.success)
    fail(`${MANIFEST} at ${tree.ref} has no readable "icons" block. This ref predates the line icons.`);

  const missing = BRAND_ICON_NAMES.filter((name) => {
    const entry = parsed.data.icons[name];
    return entry === undefined || !existsSync(join(tree.dir, 'assets', entry.file));
  });
  if (missing.length > 0) {
    fail(`the brand repository at ${tree.ref} does not ship ${missing.join(', ')}. Nothing was written.`);
  }

  const received = BRAND_ICON_NAMES.map((name) => {
    // SAFETY: `missing` above is empty, so every allowlisted name has an entry.
    const entry = parsed.data.icons[name] as { file: string; meaning: string; sha256: string };
    const svg = readFileSync(join(tree.dir, 'assets', entry.file), 'utf8');
    return { name, meaning: entry.meaning, sha256: entry.sha256, svg };
  });

  const wrong = received.filter((icon) => sha256Text(icon.svg) !== icon.sha256).map((icon) => icon.name);
  if (wrong.length > 0) {
    fail(
      `${wrong.join(', ')} at ${tree.ref} ${wrong.length === 1 ? 'does' : 'do'} not match the sha256 in ${MANIFEST}. ` +
        'Nothing was written. That tree was hand edited or is damaged: run `pnpm check:icons` there.',
    );
  }

  const malformed = received.flatMap((icon) => {
    try {
      parseShippedIcon(icon.svg);
      return [];
    } catch (error) {
      return [`${icon.name}: ${error instanceof Error ? error.message : String(error)}`];
    }
  });
  if (malformed.length > 0)
    fail(`these icons break the drawing contract, so nothing was written:\n  ${malformed.join('\n  ')}`);
  return received;
}

const tree = brandTree();
try {
  const icons = receive(tree);
  const commit = git(['rev-parse', 'HEAD'], tree.dir);
  const modified = git(['status', '--porcelain'], tree.dir) !== '';
  if (modified && process.env[ENV_ALLOW_MODIFIED] !== '1') {
    fail(
      `the brand checkout at ${tree.dir} has uncommitted changes, so commit ${commit.slice(0, 12)} cannot reproduce ` +
        `what this would install. Commit there first, or set ${ENV_ALLOW_MODIFIED}=1 for a preview the pre-push gate refuses.`,
    );
  }

  const module = renderBrandIconsModule(icons);
  const provenance: BrandIconsProvenance = {
    producedBy: 'openplate-brand, scripts/ship.ts',
    repo: REPO,
    ref: tree.ref,
    commit,
    worktree: modified ? 'modified' : 'clean',
    generator: 'scripts/sync-brand-icons.ts',
    module: { file: MODULE_FILE, sha256: sha256Text(module) },
    icons: Object.fromEntries(
      icons.map((icon) => [icon.name, { meaning: icon.meaning, sha256: icon.sha256, svg: icon.svg }]),
    ),
  };

  const moduleTarget = resolve(MODULE_FILE);
  mkdirSync(dirname(moduleTarget), { recursive: true });
  writeFileSync(moduleTarget, module);
  writeFileSync(resolve(PROVENANCE_FILE), `${JSON.stringify(provenance, null, 2)}\n`);

  // Weighed again where it landed: the only check that catches a write that did not arrive whole.
  if (sha256Text(readFileSync(moduleTarget, 'utf8')) !== provenance.module.sha256) {
    fail(`${MODULE_FILE} did not write whole. Check it before you commit it.`);
  }

  console.log(`sync-brand-icons: ${icons.length} icons at ${tree.ref} (${commit.slice(0, 12)}), sha256 verified`);
  if (modified)
    console.log(
      `sync-brand-icons: PREVIEW from a modified checkout. The pre-push gate refuses it until you sync from a commit.`,
    );
} finally {
  if (tree.scratch) rmSync(tree.dir, { recursive: true, force: true });
}

/**
 * The brand line icon sync, against a fixture brand repository on disk.
 *
 * Run as a CHILD PROCESS, like the other sync tests, because the refusal IS the exit code and the
 * line the script prints. The fixture icons are tiny canonical files, one distinct line each, and
 * the fixture `MANIFEST.json` is BUILT from them, so a test that changes a byte cannot forget the
 * hash beside it, which is the failure the sha256 check exists to catch.
 *
 * Nothing touches the network and nothing writes into this repository: the source is a temporary
 * git repository and the working directory is another, which is where `app/components/` resolves.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';

import {
  BRAND_ICON_NAMES,
  type BrandIconsProvenance,
  CANONICAL_ROOT,
  renderBrandIconsModule,
  sha256Text,
} from '../../scripts/lib/brand-icons';

/** `--import tsx` as a URL, because the child's working directory has no `node_modules`. */
const TSX = import.meta.resolve('tsx');

/** A fixture repository's contents: repo-relative path to file body. */
type RepoFiles = Record<string, string>;

const scratches: string[] = [];

after(() => {
  for (const dir of scratches) rmSync(dir, { recursive: true, force: true });
});

function scratch(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `openplate-app-test-${prefix}-`));
  scratches.push(dir);
  return dir;
}

/** A git repository with one commit, so the sync can read a sha out of it. */
function repo(prefix: string, files: RepoFiles): string {
  const dir = scratch(prefix);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  const identity = ['-c', 'user.name=test', '-c', 'user.email=test@example.com'];
  for (const args of [
    ['init', '--quiet', '--initial-branch=main'],
    ['add', '-A'],
    [...identity, 'commit', '--quiet', '-m', 'fixture'],
  ]) {
    const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  return dir;
}

const SCRIPT = resolve(import.meta.dirname, '../../scripts/sync-brand-icons.ts');
const MODULE_FILE = 'app/components/brand-icons.tsx';
const PROVENANCE_FILE = 'app/components/brand-icons.provenance.json';

/** One canonical icon file, distinct per index. */
function canonical(index: number, extra = ''): string {
  return `${CANONICAL_ROOT}\n  <path d="M${index} 12h4"${extra}/>\n</svg>\n`;
}

/** The fixture's icons by name: every allowlisted one, plus whatever a case adds or replaces. */
function fixtureIcons(overrides: Record<string, string | null> = {}): Map<string, string> {
  const icons = new Map<string, string>(BRAND_ICON_NAMES.map((name, index) => [name, canonical(index + 1)]));
  for (const [name, svg] of Object.entries(overrides)) {
    if (svg === null) icons.delete(name);
    else icons.set(name, svg);
  }
  return icons;
}

/**
 * The fixture repository: the icons under `assets/icons/`, and the manifest beside them.
 * `lies` names icons whose published hash should not match their bytes.
 */
function brand(icons: Map<string, string> = fixtureIcons(), lies: string[] = []) {
  const files: RepoFiles = {};
  const entries: Record<string, { file: string; meaning: string; sha256: string }> = {};
  for (const [name, svg] of icons) {
    const file = `icons/${name}.svg`;
    files[`assets/${file}`] = svg;
    entries[name] = {
      file,
      meaning: `The fixture's ${name} icon.`,
      sha256: sha256Text(lies.includes(name) ? `${svg} ` : svg),
    };
  }
  const manifest = { producedBy: 'the brand icon sync test', icons: entries };
  files['assets/MANIFEST.json'] = JSON.stringify(manifest, null, 2);
  return files;
}

interface Run {
  status: number;
  output: string;
  /** The working directory the sync wrote into. */
  out: string;
}

function sync(options: { files?: RepoFiles; allowModified?: boolean; dirty?: boolean } = {}): Run {
  const source = repo('brand-icons', options.files ?? brand());
  if (options.dirty === true) writeFileSync(join(source, 'uncommitted.txt'), 'a change nobody committed');
  const out = scratch('brand-icons-out');
  const result = spawnSync('node', ['--import', TSX, SCRIPT], {
    cwd: out,
    encoding: 'utf8',
    env: {
      ...process.env,
      OPENPLATE_BRAND_REPO: source,
      OPENPLATE_BRAND_REF: '',
      OPENPLATE_BRAND_ALLOW_MODIFIED: options.allowModified === true ? '1' : '',
    },
  });
  return { status: result.status ?? -1, output: `${result.stdout}${result.stderr}`, out };
}

function provenanceOf(run: Run): BrandIconsProvenance {
  // SAFETY: written by the sync under test in exactly this shape; the assertions below read it.
  return JSON.parse(readFileSync(join(run.out, PROVENANCE_FILE), 'utf8')) as BrandIconsProvenance;
}

describe('the brand icon sync against a brand repository that ships the icons', () => {
  it('writes the module the generator produces, and a provenance that weighs it', () => {
    const run = sync();
    assert.equal(run.status, 0, run.output);
    const module = readFileSync(join(run.out, MODULE_FILE), 'utf8');
    const icons = [...fixtureIcons()].map(([name, svg]) => ({ name, svg }));
    assert.equal(module, renderBrandIconsModule(icons));

    const provenance = provenanceOf(run);
    assert.equal(provenance.module.sha256, sha256Text(module));
    assert.equal(provenance.worktree, 'clean');
    assert.match(provenance.commit, /^[0-9a-f]{40}$/);
    assert.deepEqual(Object.keys(provenance.icons), [...BRAND_ICON_NAMES]);
  });

  it('installs only the allowlisted names, whatever else the brand ships', () => {
    const run = sync({ files: brand(fixtureIcons({ 'app-only': canonical(99) })) });
    assert.equal(run.status, 0, run.output);
    assert.ok(!readFileSync(join(run.out, MODULE_FILE), 'utf8').includes('app-only'));
    assert.ok(!('app-only' in provenanceOf(run).icons));
  });
});

describe('the brand icon sync refuses, and writes nothing, when', () => {
  it('an icon does not match the sha256 its manifest publishes', () => {
    const run = sync({ files: brand(fixtureIcons(), ['pantry']) });
    assert.notEqual(run.status, 0);
    assert.match(run.output, /pantry/);
    assert.ok(!existsSync(join(run.out, MODULE_FILE)));
  });

  it('an allowlisted icon is missing upstream, naming it', () => {
    const run = sync({ files: brand(fixtureIcons({ fasting: null })) });
    assert.notEqual(run.status, 0);
    assert.match(run.output, /fasting/);
    assert.ok(!existsSync(join(run.out, MODULE_FILE)));
  });

  it('an icon paints with a colour, even when its hash matches', () => {
    const run = sync({ files: brand(fixtureIcons({ check: canonical(1, ' fill="red"') })) });
    assert.notEqual(run.status, 0);
    assert.match(run.output, /check: .*none or currentColor/);
    assert.ok(!existsSync(join(run.out, MODULE_FILE)));
  });

  it('an icon softens a shape at an opacity of its own', () => {
    const run = sync({ files: brand(fixtureIcons({ diary: canonical(1, ' fill="currentColor" fill-opacity="0.3"') })) });
    assert.notEqual(run.status, 0);
    assert.match(run.output, /diary: .*soft tone of the set/);
    assert.ok(!existsSync(join(run.out, MODULE_FILE)));
  });

  it('the manifest predates the line icons', () => {
    const run = sync({ files: { 'assets/MANIFEST.json': JSON.stringify({ producedBy: 'an older ship.ts' }) } });
    assert.notEqual(run.status, 0);
    assert.match(run.output, /predates the line icons/);
  });

  it('the brand checkout has uncommitted changes', () => {
    const run = sync({ dirty: true });
    assert.notEqual(run.status, 0);
    assert.match(run.output, /uncommitted changes/);
    assert.ok(!existsSync(join(run.out, MODULE_FILE)));
  });
});

describe('a preview from a modified checkout', () => {
  it('is written when asked for, and recorded as modified so the gate refuses it', () => {
    const run = sync({ dirty: true, allowModified: true });
    assert.equal(run.status, 0, run.output);
    assert.equal(provenanceOf(run).worktree, 'modified');
    assert.match(run.output, /PREVIEW/);
  });
});

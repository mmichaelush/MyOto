import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';

const checker = fileURLToPath(
  new URL('../../scripts/check-pr-files.mjs', import.meta.url),
);
let cwd;
let base;

const git = (...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const save = (path, contents) => writeFileSync(join(cwd, path), contents);
function commit() {
  git('add', '--all');
  git('commit', '-qm', 'test change');
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'myoto-guard-'));
  git('init', '-q');
  git('config', 'user.name', 'MyOto test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'core.autocrlf', 'false');
  git('commit', '--allow-empty', '-qm', 'base');
  base = git('rev-parse', 'HEAD');
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

const check = () =>
  spawnSync(process.execPath, [checker, base], { cwd, encoding: 'utf8' });

test('allows research prose, synthetic records, and aggregated tables', () => {
  save(
    'readme.md',
    '# Schema\nThe vin field belongs in the private warehouse.\n',
  );
  save('fixture.json', JSON.stringify({ plate: 'synthetic-demo', vin: null }));
  save('coverage.csv', 'model,period,count\nTest,2025,34\n');
  commit();

  expect(check().status).toBe(0);
});

test('rejects raw records, archives and credentials from earlier commits without printing content', () => {
  const example = 'fixture' + '-sensitive-value';
  save('capture.json', JSON.stringify({ mispar_manoa: example }));
  save('capture.csv', 'description,vin\n"one,two",EXAMPLE-VIN\n,ANOTHER-VIN\n');
  save('compressed.zip', Buffer.from('504b0506', 'hex'));
  save('renamed.bin', Buffer.from('504b0304', 'hex'));
  save('renamed-backup.bin', Buffer.from('MYOTO-WAREHOUSE-1\0'));
  save('leaked-note.md', 'example: ' + 'ghp_' + 'a'.repeat(36));
  commit();
  git(
    'rm',
    '-q',
    'capture.json',
    'capture.csv',
    'compressed.zip',
    'renamed.bin',
    'renamed-backup.bin',
    'leaked-note.md',
  );
  commit();

  const result = check();
  expect(result.status).toBe(1);
  expect(result.stderr.match(/vehicle-level data/g)).toHaveLength(2);
  expect(result.stderr).toContain('restricted data or credential path');
  expect(result.stderr).toContain('archive payload');
  expect(result.stderr).toContain('private warehouse backup');
  expect(result.stderr).toContain('suspected credential');
  expect(result.stderr).not.toContain(example);
  expect(result.stderr).not.toContain('capture.json');
}, 30000);

test('finds provider aliases in earlier structured files and not in prose', () => {
  const fieldNames = [
    'mispar_shilda',
    'misgeret',
    'bus_license_id',
    'MISPAR RECHEV',
  ];
  const fake = 'INVENTED' + '-PLACEHOLDER-FOR-TEST';
  save('nested.json', JSON.stringify({ list: [{ [fieldNames[0]]: fake }] }));
  save('nested.ndjson', JSON.stringify({ [fieldNames[1]]: fake }) + '\n');
  save('import.tsv', 'notes\t' + fieldNames[2] + '\n"line\nbreak"\t' + fake);
  save('old.csv', '\uFEFFnotes,"' + fieldNames[3] + '"\n"x,y","' + fake + '"');
  save('config.js', 'const labels = {"' + fieldNames[0] + '":"מספר שלדה"};');
  save('contract.json', JSON.stringify({ [fieldNames[1]]: { type: 'text' } }));
  commit();
  for (const file of ['nested.json', 'nested.ndjson', 'import.tsv', 'old.csv'])
    git('rm', '-q', file);
  commit();
  const result = check();
  expect(result.status).toBe(1);
  expect(result.stderr.match(/vehicle-level data/g)).toHaveLength(4);
  expect(result.stderr).not.toContain(fake);
});

test('accepts Astro template expressions and recognized identity labels without treating them as data', () => {
  save(
    'history.astro',
    '---\nconst entry = { kind: "demo" };\n---\n<li data-history-kind={entry.kind}>מספר רישוי</li>',
  );
  save(
    'labels.js',
    'const labels = {misgeret: "מספר שלדה", bus_license_id: filter};',
  );
  commit();
  expect(check().status).toBe(0);
});

function mergeReviewedBaseFixture(replacement, removeFromFinalBase = false) {
  git('switch', '-q', '-c', 'reviewed');
  // The fixture is deliberately non-real but the guard recognizes its field/value.
  const value = 'FICTIONAL' + '-UNIT-CHECK';
  const file = 'inherited.json';
  save(file, JSON.stringify({ ['mispar_' + 'shilda']: value }));
  commit();
  const parent = git('rev-parse', 'HEAD');
  if (removeFromFinalBase) {
    git('rm', '-q', file);
    commit();
  }
  const reviewed = git('rev-parse', 'HEAD');
  git('switch', '-q', '-c', 'topic', base);
  save('notes.md', 'Topic work.');
  commit();
  git('merge', '--no-ff', '--no-commit', parent);
  if (replacement) {
    save(file, JSON.stringify({ ['mispar_' + 'shilda']: value + '-CHANGED' }));
    git('add', file);
  }
  git('commit', '-qm', 'Integrate reviewed changes');
  return { reviewed, value };
}

test('accepts an unchanged blob imported at its exact path from the PR base', () => {
  const { reviewed } = mergeReviewedBaseFixture(false);
  expect(spawnSync(process.execPath, [checker, reviewed], { cwd }).status).toBe(
    0,
  );
});

test.each([
  [true, false, 'a merge resolution changes the recognized data'],
  [false, true, 'the reviewed base has removed the inherited path'],
])(
  'checks merge introductions despite an inherited path: %s %s %s',
  (replacement, removeFromFinalBase) => {
    const { reviewed, value } = mergeReviewedBaseFixture(
      replacement,
      removeFromFinalBase,
    );
    const result = spawnSync(process.execPath, [checker, reviewed], {
      cwd,
      encoding: 'utf8',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('vehicle-level data');
    expect(result.stderr).not.toContain(value);
    expect(result.stderr).not.toContain('inherited.json');
  },
);

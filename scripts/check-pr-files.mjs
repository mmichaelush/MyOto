import { execFileSync } from 'node:child_process';

const base = process.argv[2];
if (!/^[0-9a-f]{40}$/i.test(base ?? '')) {
  throw new Error('Pass the full base commit SHA.');
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const changedPaths = git(
  'diff',
  '--name-only',
  '-z',
  '--diff-filter=ACMRT',
  base,
  'HEAD',
  '--',
)
  .split('\0')
  .filter(Boolean);
const privatePath =
  /(?:^|\/)(?:\.env[^/]*|raw-data|snapshots|archives|private-data|research-data)(?:\/|$)|\.(?:sqlite3?|db|parquet|warc(?:\.gz)?|pem|pfx|key)$/i;
const maxBytes = 50 * 1024 * 1024;

for (const path of changedPaths) {
  if (privatePath.test(path)) {
    console.error(`Restricted data or credential path: ${path}`);
    process.exitCode = 1;
    continue;
  }

  const bytes = Number(git('cat-file', '-s', `HEAD:${path}`));
  if (bytes > maxBytes) {
    console.error(`File exceeds the 50 MiB PR limit: ${path} (${bytes} bytes)`);
    process.exitCode = 1;
  }
}

import { execFileSync } from 'node:child_process';
import { containsVehicleIdentifiers } from './vehicle-identifier-contract.mjs';

const [base, head = 'HEAD'] = process.argv.slice(2);
const sha = /^[0-9a-f]{40}$/i;
if (!sha.test(base ?? '') || (head !== 'HEAD' && !sha.test(head))) {
  throw new Error(
    'Pass the full base SHA and optionally the full PR head SHA.',
  );
}

const maxBytes = 50 * 1024 * 1024;
const git = (...args) =>
  execFileSync('git', args, { maxBuffer: maxBytes + 1024 * 1024 });
const lines = (...args) =>
  git(...args)
    .toString('utf8')
    .trim()
    .split('\n')
    .filter(Boolean);
const restrictedPath =
  /(?:^|\/)(?:\.env[^/]*|raw-data|snapshots|archives|private-data|research-data)(?:\/|$)|\.(?:sqlite3?|db|parquet|myotobak|warc(?:\.gz)?|pem|pfx|key|zip|gz|7z|rar|tar|bz2|xz|zst)$/i;
const archiveSignatures = [
  '504b0304',
  '504b0506',
  '504b0708',
  '1f8b08',
  '377abcaf271c',
  '526172211a07',
  '50415231',
  '53514c69746520666f726d6174203300',
];
const credentialPatterns = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{15,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk-(?:proj-)?[A-Za-z0-9_-]{24,})\b/,
  /\bhttps?:\/\/[^\s:@/]+:[^\s@/]+@[^\s/]+/,
  /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|passphrase)["']?\s*[:=]\s*["']([A-Za-z0-9+/_=.$!-]{12,})["']/i,
];
function inspectBlob(path, oid) {
  if (restrictedPath.test(path)) return 'restricted data or credential path';
  if (Number(git('cat-file', '-s', oid)) > maxBytes)
    return 'file exceeds 50 MiB';

  const blob = git('cat-file', 'blob', oid);
  if (blob.toString('utf8', 0, 18) === 'MYOTO-WAREHOUSE-1\0') {
    return 'private warehouse backup';
  }
  const signature = blob.subarray(0, 18).toString('hex');
  if (archiveSignatures.some((prefix) => signature.startsWith(prefix))) {
    return 'archive payload';
  }

  const content = blob.toString('utf8');
  if (credentialPatterns.some((pattern) => pattern.test(content)))
    return 'suspected credential';
  try {
    if (containsVehicleIdentifiers(path, content)) return 'vehicle-level data';
  } catch {
    // Parser exceptions can quote input. Do not print them in CI diagnostics.
    return 'unreadable structured data';
  }
  return undefined;
}

function isExactTreeBlob(tree, path, mode, oid) {
  const entries = git(
    '--literal-pathspecs',
    'ls-tree',
    '-z',
    '--full-tree',
    tree,
    '--',
    path,
  )
    .toString('utf8')
    .split('\0');
  return entries.includes(mode + ' blob ' + oid + '\t' + path);
}

// Scan the real PR head's complete introduced history, including files removed
// before its final tree. A first-parent merge diff also includes unchanged files
// imported from a PR base that does not descend from that first parent.
const introduced = new Set(lines('rev-list', `${base}..${head}`));
const seen = new Set();
for (const commit of introduced) {
  const [, ...parents] = git('rev-list', '--parents', '-n', '1', commit)
    .toString('utf8')
    .trim()
    .split(' ');
  // A parent of a reachable commit omitted from base..head is base-reachable.
  const inherited = parents
    .slice(1)
    .filter((parent) => !introduced.has(parent));
  const changes = git(
    'diff-tree',
    '--root',
    '--diff-merges=first-parent',
    '--no-commit-id',
    '-r',
    '--raw',
    '-z',
    '--no-abbrev',
    '--no-renames',
    '--diff-filter=ACMT',
    commit,
  )
    .toString('utf8')
    .split('\0');
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const [, mode, , oid] = changes[i].split(' ');
    const path = changes[i + 1];
    if (
      inherited.length &&
      inherited.some((parent) => isExactTreeBlob(parent, path, mode, oid)) &&
      isExactTreeBlob(base, path, mode, oid)
    )
      continue;
    const key = `${oid}:${path}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const reason = inspectBlob(path, oid);
    if (reason) {
      // A filename may itself contain private information.
      console.error(
        `${commit.slice(0, 12)} blob ${oid.slice(0, 12)}: ${reason}`,
      );
      process.exitCode = 1;
    }
  }
}

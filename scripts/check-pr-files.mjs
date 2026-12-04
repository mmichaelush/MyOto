import { execFileSync } from 'node:child_process';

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
];
const credentialPatterns = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{15,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk-(?:proj-)?[A-Za-z0-9_-]{24,})\b/,
  /\bhttps?:\/\/[^\s:@/]+:[^\s@/]+@[^\s/]+/,
  /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|passphrase)["']?\s*[:=]\s*["']([A-Za-z0-9+/_=.$!-]{12,})["']/i,
];
const identityField =
  'mispar[ _-]?(?:rechev|manoa)|shilda|vin(?:_normalized)?|plate(?:_number)?|license[ _-]?plate|engine[ _-]?(?:serial|number)|מספר רישוי|מספר שלדה|מספר מנוע';
const identityValue = new RegExp(
  `(?:^|,|\\{)\\s*"(?:${identityField})"\\s*:\\s*(?:"([^"\\\\]*)"|(-?\\d+))`,
  'gi',
);
const identityHeader = new RegExp(`^(?:${identityField})$`, 'i');
const sanitizedValue =
  /^(?:\s*|null|unknown|redacted|synthetic[-_][a-z0-9_-]+|0+)$/i;
// Retain empty cells and quoted delimiters so identity columns stay aligned.
const csvCell = /(?:"((?:[^"]|"")*)"|([^",;\t]*))(?:[,;\t]|$)/g;
const csvFields = (line) =>
  [...line.matchAll(csvCell)].map(([, quoted, plain]) =>
    (quoted ?? plain).trim(),
  );

function containsVehicleRows(path, content) {
  if (/\.(?:jsonl?|ndjson)$/i.test(path) || /^\s*[\[{]/.test(content)) {
    return [...content.matchAll(identityValue)].some(
      ([, quoted, numeric]) => !sanitizedValue.test(quoted ?? numeric),
    );
  }
  const text = content.replace(/^\uFEFF/, '');
  const header = text.split(/\r?\n/, 1)[0];
  const columns = csvFields(header)
    .map((field, i) => (identityHeader.test(field) ? i : -1))
    .filter((i) => i >= 0);
  return (
    columns.length > 0 &&
    text
      .split(/\r?\n/)
      .slice(1)
      .some((row) => {
        const fields = csvFields(row);
        return columns.some((i) => !sanitizedValue.test(fields[i] ?? ''));
      })
  );
}

function inspectBlob(path, oid) {
  if (restrictedPath.test(path)) return 'restricted data or credential path';
  if (Number(git('cat-file', '-s', oid)) > maxBytes)
    return 'file exceeds 50 MiB';

  const blob = git('cat-file', 'blob', oid);
  if (blob.toString('utf8', 0, 18) === 'MYOTO-WAREHOUSE-1\0') {
    return 'private warehouse backup';
  }
  const signature = blob.subarray(0, 8).toString('hex');
  if (archiveSignatures.some((prefix) => signature.startsWith(prefix))) {
    return 'archive payload';
  }

  const content = blob.toString('utf8');
  if (credentialPatterns.some((pattern) => pattern.test(content)))
    return 'suspected credential';
  if (containsVehicleRows(path, content)) return 'vehicle-level data';
  return undefined;
}

// GitHub checks out a synthetic merge commit for PR tests. Scan the real head's
// commits, including files added then removed before the final tree.
const seen = new Set();
for (const commit of lines('rev-list', `${base}..${head}`)) {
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
    const [, , , oid] = changes[i].split(' ');
    const path = changes[i + 1];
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

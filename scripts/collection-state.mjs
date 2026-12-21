import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  copyFile,
  link,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  statfs,
  unlink,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  assertOutsideGit,
  collectionRevisionTime,
  normalizedSourcePlan,
} from './collection-journal.mjs';

import { withPreservedCleanup } from './private-staging.mjs';
import { independentStorageVolumes } from './storage-topology.mjs';

const hashPattern = /^[a-f0-9]{64}$/;
const point = 'latest-complete.json';

export function collectionChanges(previous, currentSources) {
  const current = normalizedSourcePlan(currentSources);
  const earlier = new Map(
    (previous?.sources ?? []).map((source) => [source.key, source]),
  );
  const sources = current.map((source) => {
    const prior = earlier.get(source.key);
    if (
      prior?.resourceId === source.resourceId &&
      collectionRevisionTime(source.revision) <
        collectionRevisionTime(prior.revision)
    )
      throw Object.assign(
        new Error(
          'Provider source revision predates the current complete collection.',
        ),
        { code: 'MYOTO_SOURCE_REVISION_REGRESSED' },
      );
    const outcome = !prior
      ? 'bootstrap'
      : prior.resourceId === source.resourceId &&
          prior.revision === source.revision &&
          prior.expectedRows === source.expectedRows
        ? 'unchanged'
        : 'changed';
    return { ...source, outcome };
  });
  const removed = [...earlier.keys()].filter(
    (key) => !current.some((row) => row.key === key),
  );
  const outcome = !previous
    ? 'bootstrap'
    : removed.length || sources.some((source) => source.outcome !== 'unchanged')
      ? 'changed'
      : 'unchanged';
  return { outcome, sources, removed };
}

function peakOf({ volumeBytes, availableBytes }, parts) {
  if (
    ![volumeBytes, availableBytes, ...parts].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    ) ||
    !volumeBytes ||
    availableBytes > volumeBytes
  )
    throw new Error('Invalid capacity estimate.');

  const peakBytes = parts.reduce((sum, bytes) => sum + bytes, 0);
  if (!Number.isSafeInteger(peakBytes))
    throw new Error('Peak estimate is too large.');
  const reserveBytes = Math.ceil(volumeBytes * 0.3);
  return {
    peakBytes,
    availableBytes,
    reserveBytes,
    ready: availableBytes - peakBytes >= reserveBytes,
  };
}

export function collectionBudget({
  primary,
  backup,
  remainingJournalBytes,
  normalizedOutputBytes,
  encryptedOutputBytes,
  backupRestoreBytes,
  primaryPromotionCopyBytes = 0,
}) {
  const primaryPeak = peakOf(primary, [
    remainingJournalBytes,
    normalizedOutputBytes,
    encryptedOutputBytes,
    primaryPromotionCopyBytes,
  ]);
  const backupPeak = peakOf(backup, [encryptedOutputBytes, backupRestoreBytes]);
  return {
    ready: primaryPeak.ready && backupPeak.ready,
    primary: primaryPeak,
    backup: backupPeak,
  };
}

async function fingerprint(path, signal) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path, { signal })) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { sha256: hash.digest('hex'), bytes };
}
async function verifyFile(path, expected, signal) {
  const actual = await fingerprint(path, signal);
  if (actual.sha256 !== expected.sha256 || actual.bytes !== expected.bytes)
    throw new Error('Encrypted snapshot size or digest mismatch.');
}
async function writeDurable(path, data) {
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function syncDirectory(path) {
  // Windows does not support opening directory handles through this Node API.
  if (process.platform === 'win32') return;
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function privateSubdirectory(root, name) {
  const path = join(root, name);
  await mkdir(path, { recursive: true, mode: 0o700 });
  if ((await realpath(path)) !== path)
    throw new Error('Snapshot storage folders must not use redirected paths.');
  return path;
}
async function stage(path, put, verify) {
  try {
    await verify(path);
    return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const temporary = path + '.tmp-' + randomUUID();
  await withPreservedCleanup(
    async () => {
      await put(temporary);
      try {
        await link(temporary, path);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      await verify(path);
    },
    () =>
      unlink(temporary).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      }),
    'Immutable collection staging could not be removed.',
    'MYOTO_PROMOTION_STAGING_CLEANUP',
  );
}
function manifestDigest(details) {
  return createHash('sha256').update(JSON.stringify(details)).digest('hex');
}

function verifyManifest(value, expectedId = value.id) {
  const { id, ...details } = value;
  if (
    id !== expectedId ||
    !hashPattern.test(id) ||
    value.status !== 'complete' ||
    !Array.isArray(value.sources) ||
    !hashPattern.test(value.encrypted?.sha256) ||
    manifestDigest(details) !== id
  )
    throw new Error('Complete manifest checksum mismatch.');
}

export async function readLatestComplete(root) {
  let value;
  try {
    value = JSON.parse(await readFile(join(root, point), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  verifyManifest(value);
  return value;
}

export function assertRestoreEvidence(verification, manifest) {
  if (
    verification?.plaintextSha256 !== manifest.plaintextSha256 ||
    verification?.schemaVersion !== manifest.schemaVersion ||
    verification?.plaintextBytes !== manifest.plaintextBytes
  )
    throw new Error(
      'Restored snapshot did not match its plaintext checksum or schema.',
    );
}

async function validateRestore(path, manifest, verifyRestore) {
  assertRestoreEvidence(await verifyRestore(path, manifest), manifest);
}

async function defaultCapacity(root) {
  const { bsize, blocks, bavail } = await statfs(root);
  return { volumeBytes: bsize * blocks, availableBytes: bsize * bavail };
}

export async function inspectCollectionPlan({
  primary,
  backup,
  sources,
  estimates,
  inspectVolume,
  capacity = defaultCapacity,
}) {
  const [working, recovery] = await Promise.all([
    realpath(primary),
    realpath(backup),
  ]);
  assertOutsideGit(working);
  assertOutsideGit(recovery);
  const independentVolumes = await independentStorageVolumes(
    working,
    recovery,
    inspectVolume,
  );
  const budget = collectionBudget({
    ...estimates,
    // The staged GPG file remains live until the promoted copy is committed.
    primaryPromotionCopyBytes: estimates.encryptedOutputBytes,
    primary: await capacity(working),
    backup: await capacity(recovery),
  });
  const changes = collectionChanges(await readLatestComplete(working), sources);
  return {
    ready: independentVolumes && budget.ready && changes.sources.length > 0,
    independentVolumes,
    budget,
    changes,
  };
}

export class CollectionCommitUncertainError extends Error {
  code = 'MYOTO_COMMIT_UNCERTAIN';

  constructor(cause) {
    super(
      'The complete generation may be visible. Operator verification is required.',
      { cause },
    );
  }
}

export async function promoteCollection({
  primary,
  backup,
  ciphertext,
  receipt,
  capturedAt,
  plaintextSha256,
  plaintextBytes,
  schemaVersion,
  verifyRestore,
  signal,
  inspectVolume,
  capacity = defaultCapacity,
  syncPublishedPointer = syncDirectory,
}) {
  signal?.throwIfAborted();
  const sourcePlan = normalizedSourcePlan(receipt.sources);
  if (
    receipt.complete !== true ||
    !sourcePlan.length ||
    !Number.isSafeInteger(receipt.requests) ||
    receipt.requests < 1 ||
    !Number.isSafeInteger(receipt.payloadBytes) ||
    receipt.payloadBytes < 1 ||
    typeof capturedAt !== 'string' ||
    !capturedAt.endsWith('Z') ||
    !Number.isFinite(Date.parse(capturedAt)) ||
    !hashPattern.test(plaintextSha256) ||
    !Number.isSafeInteger(plaintextBytes) ||
    plaintextBytes < 1 ||
    !Number.isInteger(schemaVersion) ||
    schemaVersion < 1 ||
    typeof verifyRestore !== 'function'
  )
    throw new Error(
      'Collection requires an exact completion receipt and restore verification.',
    );

  const roots = await Promise.all([realpath(primary), realpath(backup)]);
  if (!(await independentStorageVolumes(...roots, inspectVolume)))
    throw new Error('Primary and backup must use distinct storage volumes.');

  for (const root of roots) assertOutsideGit(root);
  assertOutsideGit(dirname(await realpath(ciphertext)));

  const lockPath = join(roots[0], 'collection-promotion.lock');
  const lock = await open(lockPath, 'wx', 0o600);
  let published = false;
  let failed = false;
  try {
    const latest = await readLatestComplete(roots[0]);
    collectionChanges(latest, sourcePlan);
    const encrypted = await fingerprint(ciphertext);
    if (!encrypted.bytes) throw new Error('Encrypted snapshot is empty.');
    const budget = collectionBudget({
      primary: await capacity(roots[0]),
      backup: await capacity(roots[1]),
      remainingJournalBytes: 0,
      normalizedOutputBytes: 0,
      encryptedOutputBytes: encrypted.bytes,
      backupRestoreBytes: plaintextBytes,
    });
    if (!budget.ready)
      throw new Error('Storage headroom is below the required promotion peak.');
    const details = {
      status: 'complete',
      schemaVersion,
      capturedAt,
      sources: sourcePlan,
      requests: receipt.requests,
      payloadBytes: receipt.payloadBytes,
      encrypted,
      plaintextSha256,
      plaintextBytes,
    };
    const id = manifestDigest(details);
    const manifest = { id, ...details };
    if (
      latest &&
      latest.id !== id &&
      Date.parse(latest.capturedAt) >= Date.parse(capturedAt)
    )
      throw new Error(
        'Refusing to replace a newer or conflicting complete snapshot.',
      );

    for (const root of roots) {
      signal?.throwIfAborted();
      const objects = await privateSubdirectory(root, 'objects');
      await stage(
        join(objects, encrypted.sha256 + '.encrypted'),
        async (temporary) => {
          await copyFile(ciphertext, temporary);
          const handle = await open(temporary, 'r+');
          try {
            await handle.sync();
          } finally {
            await handle.close();
          }
        },
        (path) => verifyFile(path, encrypted),
      );
      await syncDirectory(objects);
    }
    const backupAsset = join(
      roots[1],
      'objects',
      encrypted.sha256 + '.encrypted',
    );
    await validateRestore(backupAsset, manifest, verifyRestore);
    await verifyFile(backupAsset, encrypted);

    for (const root of roots) {
      signal?.throwIfAborted();
      const manifests = await privateSubdirectory(root, 'manifests');
      const serialized = JSON.stringify(manifest) + '\n';
      await stage(
        join(manifests, id + '.json'),
        (path) => writeDurable(path, serialized),
        async (path) => {
          if ((await readFile(path, 'utf8')) !== serialized)
            throw new Error('Immutable snapshot manifest differs.');
        },
      );
      await syncDirectory(manifests);
      await syncDirectory(root);
    }
    const temporary = join(roots[0], point + '.tmp-' + randomUUID());
    try {
      await writeDurable(temporary, JSON.stringify(manifest) + '\n');
      // Atomic commit point: cancellation before this check keeps the prior baseline.
      signal?.throwIfAborted();
      await rename(temporary, join(roots[0], point));
      published = true;
      await syncPublishedPointer(roots[0]);
    } finally {
      // Before the visible commit, preserving the failure takes precedence.
      if (!published) await unlink(temporary).catch(() => {});
    }
    return manifest;
  } catch (error) {
    failed = true;
    if (published) throw new CollectionCommitUncertainError(error);
    throw error;
  } finally {
    try {
      await lock.close();
      await unlink(lockPath);
    } catch (error) {
      if (!failed) {
        if (published) throw new CollectionCommitUncertainError(error);
        throw error;
      }
    }
  }
}

export async function verifyCollectionCopyIntegrity({
  root,
  manifestId,
  signal,
}) {
  if (!hashPattern.test(manifestId))
    throw new Error('Invalid snapshot manifest ID.');
  const manifest = JSON.parse(
    await readFile(join(root, 'manifests', manifestId + '.json'), {
      encoding: 'utf8',
      signal,
    }),
  );
  verifyManifest(manifest, manifestId);
  const asset = join(root, 'objects', manifest.encrypted.sha256 + '.encrypted');
  await verifyFile(asset, manifest.encrypted, signal);
  return { manifest, asset };
}

export async function verifyCollectionBackupIntegrity({
  backup,
  manifestId,
  signal,
}) {
  return verifyCollectionCopyIntegrity({ root: backup, manifestId, signal });
}

export async function verifyCollectionBackup({
  backup,
  manifestId,
  verifyRestore,
}) {
  const { manifest, asset } = await verifyCollectionBackupIntegrity({
    backup,
    manifestId,
  });
  await validateRestore(asset, manifest, verifyRestore);
  return manifest;
}

if (import.meta.main) {
  const [flag, file, ...rest] = process.argv.slice(2);
  if (flag !== '--plan' || !file || rest.length)
    throw new Error(
      'Usage: node scripts/collection-state.mjs --plan local-plan.json',
    );
  const result = await inspectCollectionPlan(
    JSON.parse(await readFile(file, 'utf8')),
  );
  console.log(JSON.stringify(result));
  if (!result.ready) process.exitCode = 1;
}

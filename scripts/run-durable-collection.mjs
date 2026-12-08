import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  chmod,
  lstat,
  mkdtemp,
  open,
  opendir,
  readFile,
  realpath,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { captureEngineObservations } from './capture-engine-observations.mjs';
import { capturePrivateHistory } from './capture-private-history.mjs';
import { assertOutsideGit } from './collection-journal.mjs';
import {
  CollectionCommitUncertainError,
  assertRestoreEvidence,
  promoteCollection,
  readLatestComplete,
  verifyCollectionCopyIntegrity,
} from './collection-state.mjs';
import { independentStorageVolumes } from './storage-topology.mjs';
import resources from '../src/data/resources.json' with { type: 'json' };

const gpgEnvironment = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key !== 'SNAPSHOT_PASSPHRASE',
    ),
  );

export async function gpg(args, passphrase, home, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'gpg',
      [
        '--no-options',
        '--homedir',
        home,
        '--no-symkey-cache',
        '--batch',
        '--quiet',
        '--pinentry-mode',
        'loopback',
        '--passphrase-fd',
        '0',
        ...args,
      ],
      {
        env: gpgEnvironment(),
        stdio: ['pipe', 'ignore', 'ignore'],
        signal,
      },
    );
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error('Collection encryption or decryption failed.'));
    });
    child.stdin.on('error', reject);
    child.stdin.end(passphrase + '\n');
  });
}

const gpgFixture = Object.freeze({
  plaintext: 'MyOto synthetic GPG preflight v1\n',
  bytes: 33,
  sha256: '0f280405d89de659b038be9742789ece81df1b81a3e3f9eec959231fb9d7710b',
});
const execFileAsync = promisify(execFile);

export async function withPreservedCleanup(work, cleanup, message, code) {
  let failure;
  try {
    return await work();
  } catch (error) {
    failure = { error };
    throw error;
  } finally {
    try {
      await cleanup();
    } catch (cleanupError) {
      const errors = failure ? [failure.error, cleanupError] : [cleanupError];
      throw Object.assign(
        new AggregateError(errors, message, { cause: errors[0] }),
        {
          code,
        },
      );
    }
  }
}

export async function verifyCollectionGpg(
  parent,
  {
    signal,
    version = async () =>
      (
        await execFileAsync('gpg', ['--no-options', '--version'], {
          timeout: 10000,
          maxBuffer: 16384,
          env: gpgEnvironment(),
          signal,
        })
      ).stdout,
    crypt = gpg,
    removeStaging = (path) => rm(path, { recursive: true, force: true }),
  } = {},
) {
  signal?.throwIfAborted();
  const match = /^gpg \(GnuPG\) (\d+)\.(\d+)\.\d+\b/.exec(await version());
  if (!match || match[1] !== '2' || Number(match[2]) < 2)
    throw new Error('The collection runner requires GnuPG 2.2 or newer 2.x.');

  signal?.throwIfAborted();
  const staging = await mkdtemp(join(parent, 'gpg-probe-'));
  const plaintext = join(staging, 'fixture.txt');
  const ciphertext = join(staging, 'fixture.gpg');
  const restored = join(staging, 'restored.txt');
  const secret = randomBytes(24).toString('hex');
  return withPreservedCleanup(
    async () => {
      await writeFile(plaintext, gpgFixture.plaintext, { mode: 0o600 });
      const timeout = AbortSignal.timeout(10000);
      const probeSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      await crypt(
        [
          '--cipher-algo',
          'AES256',
          '--symmetric',
          '--output',
          ciphertext,
          plaintext,
        ],
        secret,
        staging,
        probeSignal,
      );
      await crypt(
        ['--output', restored, '--decrypt', ciphertext],
        secret,
        staging,
        probeSignal,
      );
      const bytes = await readFile(restored);
      if (
        bytes.length !== gpgFixture.bytes ||
        createHash('sha256').update(bytes).digest('hex') !== gpgFixture.sha256
      )
        throw new Error('The synthetic GPG fixture did not restore exactly.');
    },
    () => removeStaging(staging),
    'The synthetic GPG staging could not be removed.',
    'MYOTO_GPG_STAGING_CLEANUP',
  );
}

export async function collectionEvidence(fleet, output, expected) {
  const hash = createHash('sha256');
  let plaintextBytes = 0;
  for await (const value of createReadStream(output)) {
    plaintextBytes += value.length;
    hash.update(value);
  }
  if (fleet === 'private') {
    const db = new DatabaseSync(output, { readOnly: true });
    try {
      const capture = db
        .prepare(
          'SELECT observedAt, registryRevision, historyRevision FROM capture',
        )
        .all();
      const revisions = new Map(
        expected.sources.map((entry) => [entry.key, entry.revision]),
      );
      if (
        db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
        !db
          .prepare(
            'SELECT plate, vin, engine, odometer FROM observations LIMIT 1',
          )
          .get() ||
        capture.length !== 1 ||
        capture[0].observedAt !== expected.capturedAt ||
        capture[0].registryRevision !== revisions.get('private_cars_1') ||
        capture[0].historyRevision !== revisions.get('history_1')
      )
        throw new Error('Restored private snapshot failed its format check.');
    } finally {
      db.close();
    }
  } else {
    const contents = JSON.parse(await readFile(output, 'utf8'));
    if (
      contents.source !== resources.heavy.id ||
      contents.fetchedAt !== expected.capturedAt ||
      !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(contents.month ?? '') ||
      !Array.isArray(contents.rows) ||
      !contents.rows.length ||
      contents.rows.some(
        (row) =>
          row?.verified !== true ||
          typeof row.vin !== 'string' ||
          typeof row.plate !== 'string' ||
          typeof row.engine !== 'string',
      )
    )
      throw new Error('Restored heavy snapshot failed its format check.');
  }
  return {
    plaintextBytes,
    plaintextSha256: hash.digest('hex'),
    schemaVersion: 1,
  };
}

// A missing pointer is not sufficient evidence to initialize a new collection.
async function requirePristineArchive(primary, backup, signal) {
  const recovery = (cause) =>
    Object.assign(
      new Error(
        'The primary pointer is absent and archive evidence requires operator recovery.',
        { cause },
      ),
      { code: 'MYOTO_RECOVERY_REQUIRED' },
    );
  async function inspect(path) {
    try {
      return await lstat(path);
    } catch (error) {
      if (error.code !== 'ENOENT') throw recovery(error);
    }
  }
  // readLatestComplete treats ENOENT as absence, including a dangling symlink.
  if (await inspect(join(primary, 'latest-complete.json'))) throw recovery();
  for (const root of [primary, backup]) {
    for (const name of ['manifests', 'objects']) {
      signal?.throwIfAborted();
      const path = join(root, name);
      const info = await inspect(path);
      if (!info) continue;
      if (!info.isDirectory()) throw recovery();
      const directory = await opendir(path).catch((error) => {
        throw recovery(error);
      });
      try {
        if (await directory.read()) throw recovery();
      } catch (error) {
        if (error.code === 'MYOTO_RECOVERY_REQUIRED') throw error;
        throw recovery(error);
      } finally {
        await directory.close();
      }
    }
  }
}

async function requireNoStaleStaging(roots, signal, openStagingRoot) {
  for (const root of roots) {
    signal?.throwIfAborted();
    try {
      const directory = await openStagingRoot(root);
      let seen = 0;
      // Directory iteration closes on exit. Never inspect or follow a child entry.
      for await (const { name } of directory) {
        signal?.throwIfAborted();
        if (++seen > 4096 || /^(?:capture|restore)-staging-/i.test(name))
          throw new Error(
            'Protected staging is present or inspection is incomplete.',
          );
      }
      signal?.throwIfAborted();
    } catch (cause) {
      signal?.throwIfAborted();
      throw Object.assign(new Error(staleStagingWarning, { cause }), {
        code: 'MYOTO_STALE_STAGING',
      });
    }
  }
}

export async function runDurableCollection({
  fleet,
  planPath,
  passphrase,
  signal,
  captureHeavy = captureEngineObservations,
  capturePrivate = capturePrivateHistory,
  promote = promoteCollection,
  crypt = gpg,
  verifyGpg = crypt === gpg ? verifyCollectionGpg : undefined,
  openStagingRoot = opendir,
  removeRestoreStaging = (path) => rm(path, { recursive: true, force: true }),
  releaseRunLease = async ({ path, handle }) => {
    await handle.close();
    await unlink(path);
  },
  inspectVolume,
}) {
  if (
    !isAbsolute(planPath ?? '') ||
    !['heavy', 'private'].includes(fleet) ||
    typeof passphrase !== 'string' ||
    !passphrase ||
    /[\r\n\0]/.test(passphrase)
  )
    throw new Error('Invalid durable collection options.');
  signal?.throwIfAborted();
  const resolvedPlan = await realpath(planPath);
  assertOutsideGit(dirname(resolvedPlan));
  const plan = JSON.parse(await readFile(resolvedPlan, 'utf8'));
  if (
    !isAbsolute(plan.primary) ||
    !isAbsolute(plan.backup) ||
    plan.fleet !== fleet ||
    plan.checkpointPerGeneration !== true
  )
    throw new Error(
      'Expected a fleet-specific durable plan with generation checkpoints.',
    );
  const primary = await realpath(plan.primary);
  const backup = await realpath(plan.backup);
  assertOutsideGit(primary);
  assertOutsideGit(backup);
  if (!(await independentStorageVolumes(primary, backup, inspectVolume)))
    throw new Error(
      'Collection requires distinct approved primary and backup volumes.',
    );
  // Use the same fixed lock for both roles and acquire in deterministic order.
  // This covers metadata checks, capture, verification and promotion together.
  const locks = [];
  let temporary;
  let promoted = false;
  let failed = false;
  try {
    for (const root of [primary, backup].sort()) {
      const path = join(root, 'collection-run.lock');
      const handle = await open(path, 'wx', 0o600).catch((error) => {
        if (error.code === 'EEXIST')
          throw new Error(
            'Another collection run owns this storage volume root.',
          );
        throw error;
      });
      locks.push({ path, handle });
    }
    signal?.throwIfAborted();
    await requireNoStaleStaging([primary, backup], signal, openStagingRoot);
    const baseline = await readLatestComplete(primary);
    if (!baseline) await requirePristineArchive(primary, backup, signal);
    const expectedKeys =
      fleet === 'heavy' ? 'heavy' : 'history_1,private_cars_1';
    if (
      baseline &&
      baseline.sources
        .map((entry) => entry.key)
        .sort()
        .join(',') !== expectedKeys
    )
      throw new Error('Collection roots must be dedicated to a single fleet.');
    async function verifyPreviousCopy(root, isPrimary) {
      try {
        await verifyCollectionCopyIntegrity({
          root,
          manifestId: baseline?.id,
          signal,
        });
      } catch (cause) {
        signal?.throwIfAborted();
        const role = isPrimary ? 'primary' : 'independent backup';
        throw Object.assign(
          new Error(`Latest ${role} integrity check failed.`, { cause }),
          {
            code: isPrimary
              ? 'MYOTO_PRIMARY_INTEGRITY'
              : 'MYOTO_BACKUP_INTEGRITY',
          },
        );
      }
    }
    // A complete pointer is not proof that two good copies still exist.
    // Check both while holding the run locks, before staging or any source call.
    if (baseline) {
      await verifyPreviousCopy(primary, true);
      await verifyPreviousCopy(backup, false);
    }
    temporary = await mkdtemp(join(primary, 'capture-staging-'));
    await chmod(temporary, 0o700);
    if (verifyGpg) {
      try {
        await verifyGpg(temporary, { signal });
      } catch (cause) {
        throw new Error(
          'GPG capability preflight failed before any source request.',
          { cause },
        );
      }
    }
    signal?.throwIfAborted();
    const filename = fleet === 'private' ? 'current.sqlite' : 'current.json';
    const output = join(temporary, filename);
    const result =
      fleet === 'private'
        ? await capturePrivate({ path: output, resume: resolvedPlan, signal })
        : await captureHeavy({
            output,
            full: true,
            resume: resolvedPlan,
            signal,
          });
    signal?.throwIfAborted();
    if (result.status === 'unchanged') {
      if (!baseline) await verifyPreviousCopy(backup, false);
      return { status: 'unchanged' };
    }
    const handoff = JSON.parse(
      await readFile(output + '.receipt.json', 'utf8'),
    );
    const encrypted = join(temporary, 'snapshot.gpg');
    await crypt(
      ['--cipher-algo', 'AES256', '--symmetric', '--output', encrypted, output],
      passphrase,
      temporary,
    );
    signal?.throwIfAborted();
    const latest = await promote({
      ...handoff,
      primary,
      backup,
      inspectVolume,
      ciphertext: encrypted,
      signal,
      async verifyRestore(backupAsset, manifest) {
        signal?.throwIfAborted();
        const staging = await mkdtemp(join(backup, 'restore-staging-'));
        return withPreservedCleanup(
          async () => {
            await chmod(staging, 0o700);
            const path = join(staging, filename);
            await crypt(
              ['--output', path, '--decrypt', backupAsset],
              passphrase,
              staging,
            );
            signal?.throwIfAborted();
            const evidence = await collectionEvidence(fleet, path, manifest);
            // Verify before cleanup so a cleanup failure cannot hide a checksum failure.
            assertRestoreEvidence(evidence, manifest);
            return evidence;
          },
          () => removeRestoreStaging(staging),
          restoreStagingWarning,
          'MYOTO_RESTORE_STAGING_CLEANUP',
        );
      },
    });
    promoted = true;
    return { status: 'complete', manifest: latest.id };
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    const cleanup = [];
    try {
      if (temporary) await rm(temporary, { recursive: true, force: true });
    } catch (error) {
      cleanup.push(error);
    }
    const releases = await Promise.allSettled(
      locks.map(async (lock) => releaseRunLease(lock)),
    );
    for (const release of releases)
      if (release.status === 'rejected') cleanup.push(release.reason);
    // Keep the original failure, including a possible visible logical commit.
    if (!failed && cleanup.length) {
      if (promoted) throw new CollectionCommitUncertainError(cleanup[0]);
      throw cleanup[0];
    }
  }
}

const restoreStagingWarning =
  'Independent restore staging could not be removed. Stop and inspect the protected backup staging before retrying.';

const staleStagingWarning =
  'Protected collection staging remains or could not be verified. Collection stopped before accessing the source. Inspect both approved storage roots before retrying.';

export function collectionFailureMessage(error) {
  if (error?.code === 'MYOTO_STALE_STAGING') return staleStagingWarning;
  if (error?.code === 'MYOTO_RESTORE_STAGING_CLEANUP')
    return 'The pointer did not advance. ' + restoreStagingWarning;
  return error?.code === 'MYOTO_COMMIT_UNCERTAIN'
    ? 'A complete generation may already be visible. Stop and verify the pointer, both immutable copies and independent restore before retrying or handing off.'
    : error?.code === 'MYOTO_PRIMARY_INTEGRITY'
      ? 'Latest primary archive failed verification. Collection stopped; inspect both copies without replacing the current pointer.'
      : error?.code === 'MYOTO_BACKUP_INTEGRITY'
        ? 'Latest independent backup failed verification. Collection stopped; inspect the backup without replacing the current pointer.'
        : error?.code === 'MYOTO_RECOVERY_REQUIRED'
          ? 'The primary pointer is missing but archive history cannot be ruled out. Collection stopped; verify the backup and recover the pointer before retrying.'
          : error?.code === 'MYOTO_SOURCE_REVISION_REGRESSED'
            ? 'Provider revision predates the current collection. Collection stopped; verify the reported revision before retrying.'
            : 'Durable collection stopped without promoting partial data.';
}

if (import.meta.main) {
  const stop = new AbortController();
  const cancel = () => stop.abort(new Error('Collection interrupted.'));
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const [fleet, planPath] = process.argv.slice(2);
    const passphrase = process.env.SNAPSHOT_PASSPHRASE;
    delete process.env.SNAPSHOT_PASSPHRASE;
    const result = await runDurableCollection({
      fleet,
      planPath,
      passphrase,
      signal: stop.signal,
    });
    // Do not publish private paths, identifiers, data or low-level provider errors.
    console.log(JSON.stringify({ status: result.status }));
  } catch (error) {
    console.error(collectionFailureMessage(error));
    process.exitCode = stop.signal.aborted ? 130 : 1;
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}

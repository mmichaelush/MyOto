import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  link,
  open,
  readFile,
  realpath,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import resources from '../src/data/resources.json' with { type: 'json' };
import {
  assertOutsideGit,
  openBootstrapBudget,
  openCollectionJournal,
} from './collection-journal.mjs';
import { inspectCollectionPlan } from './collection-state.mjs';
import { independentStorageVolumes } from './storage-topology.mjs';

export const privateSources = {
  private_cars_1: {
    id: resources.private_cars_1.id,
    fields: [
      'mispar_rechev',
      'misgeret',
      'moed_aliya_lakvish',
      'tozeret_nm',
      'kinuy_mishari',
      'degem_manoa',
      'mivchan_acharon_dt',
    ],
  },
  history_1: {
    id: resources.history_1.id,
    fields: [
      'mispar_rechev',
      'rishum_rishon_dt',
      'mispar_manoa',
      'kilometer_test_aharon',
    ],
  },
};
const schemaVersion = 1;

export const sourceCountQuery = (id) => ({
  resource_id: id,
  limit: '0',
  include_total: 'true',
  total_estimation_threshold: '10000000',
});

async function readPrivatePlan(read, sourceProfile, reserveRequest) {
  const sources = [];
  for (const [key, { id }] of Object.entries(sourceProfile)) {
    const meta = await read('resource_show', { id }, reserveRequest);
    if (
      meta.id !== id ||
      typeof meta.last_modified !== 'string' ||
      !Number.isFinite(Date.parse(meta.last_modified))
    )
      throw new Error('Private source identity or revision is unavailable.');
    const count = await read(
      'datastore_search',
      sourceCountQuery(id),
      reserveRequest,
    );
    if (
      count.resource_id !== id ||
      count.total_was_estimated !== false ||
      !Number.isSafeInteger(count.total) ||
      count.total <= 0
    )
      throw new Error('Exact private source size is unavailable.');
    sources.push({
      key,
      resourceId: id,
      revision: meta.last_modified,
      expectedRows: count.total,
    });
  }
  return sources;
}

async function requirePrivatePath(path, root) {
  const directory = await realpath(dirname(path));
  const within = relative(root, directory);
  if (isAbsolute(within) || within === '..' || within.startsWith('..' + sep))
    throw new Error(
      'Output and checkpoint must be under the approved primary storage root.',
    );
  if ((await stat(directory)).dev !== (await stat(root)).dev)
    throw new Error(
      'Output and checkpoint must use the approved primary volume.',
    );
  assertOutsideGit(directory);
}

async function openPrivateJournal(checkpoint, options) {
  const lockPath = checkpoint + '.capture.lock';
  let lock;
  try {
    lock = await open(lockPath, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error('Private capture checkpoint is locked.');
    throw error;
  }
  const unlock = async () => {
    await lock.close();
    await unlink(lockPath);
  };
  let journal;
  try {
    journal = openCollectionJournal(checkpoint, options);
    return {
      journal,
      status: journal.status(),
      async close() {
        try {
          journal.close();
        } finally {
          await unlock();
        }
      },
    };
  } catch (error) {
    try {
      journal?.close();
    } finally {
      await unlock();
    }
    throw error;
  }
}

export async function openPrivateCaptureSession({
  file,
  planPath,
  read,
  pageSize,
  inspectPlan = inspectCollectionPlan,
  inspectVolume,
  profile = {
    adapter: 'private-history',
    sources: privateSources,
    schemaVersion,
  },
}) {
  const resolvedPlan = await realpath(planPath);
  assertOutsideGit(dirname(resolvedPlan));
  const plan = JSON.parse(await readFile(resolvedPlan, 'utf8'));
  if (
    !isAbsolute(plan.primary) ||
    !isAbsolute(plan.backup) ||
    !isAbsolute(plan.checkpoint) ||
    !Number.isSafeInteger(plan.requestLimit) ||
    plan.requestLimit < 1 ||
    (plan.requestLimitIncreaseFrom !== undefined &&
      (!Number.isSafeInteger(plan.requestLimitIncreaseFrom) ||
        plan.requestLimitIncreaseFrom < 1 ||
        plan.requestLimitIncreaseFrom >= plan.requestLimit)) ||
    !Number.isSafeInteger(plan.bootstrapRequestLimit) ||
    plan.bootstrapRequestLimit < 1 ||
    !Number.isSafeInteger(plan.payloadLimit) ||
    plan.payloadLimit < 1
  )
    throw new Error('Invalid private capture plan paths or limits.');
  const primary = await realpath(plan.primary);
  if (
    inspectPlan === inspectCollectionPlan &&
    !(await independentStorageVolumes(
      primary,
      await realpath(plan.backup),
      inspectVolume,
    ))
  )
    throw new Error('Private capture storage readiness gates failed.');
  let checkpoint = resolve(plan.checkpoint);
  await requirePrivatePath(file, primary);
  await requirePrivatePath(checkpoint, primary);
  const metadataPath = join(primary, 'source-discovery-allowance.sqlite');
  if (
    [file, file + '.receipt.json', checkpoint].includes(metadataPath) ||
    file === checkpoint ||
    file + '.receipt.json' === checkpoint
  )
    throw new Error('The capture and checkpoint paths must be different.');

  // Bootstrap a generation safely without resetting the allowance on restart.
  const bootstrap = openBootstrapBudget(metadataPath, {
    adapter: profile.adapter,
    limit: plan.bootstrapRequestLimit,
  });
  let sources;
  try {
    sources = await readPrivatePlan(
      read,
      profile.sources,
      bootstrap.reserveRequest,
    );
  } finally {
    bootstrap.close();
  }
  const readiness = await inspectPlan({ ...plan, sources, inspectVolume });
  if (!readiness.ready)
    throw new Error('Private capture storage readiness gates failed.');
  if (readiness.changes.outcome === 'unchanged') return { unchanged: true };
  if (plan.checkpointPerGeneration === true) {
    const version = createHash('sha256')
      .update(JSON.stringify(sources))
      .digest('hex');
    checkpoint += '.' + version + '.sqlite';
    if (file === checkpoint || file + '.receipt.json' === checkpoint)
      throw new Error('The capture and checkpoint paths must be different.');
  }

  const binding = JSON.stringify({
    adapter: profile.adapter,
    schemaVersion: profile.schemaVersion,
    pageSize,
    fields: Object.values(profile.sources).map(({ fields }) => fields),
  });
  const { journal, status, close } = await openPrivateJournal(checkpoint, {
    sources,
    requestLimit: plan.requestLimit,
    requestLimitIncreaseFrom: plan.requestLimitIncreaseFrom,
    payloadLimit: plan.payloadLimit,
    binding,
  });
  return {
    journal,
    close,
    capturedAt: status.startedAt,
    sourceByKey: new Map(status.sources.map((source) => [source.key, source])),
    async complete() {
      // A finalized journal can be re-exported after the same-revision bootstrap check.
      const current = status.complete
        ? sources
        : await readPrivatePlan(read, profile.sources, journal.reserveRequest);
      return journal.complete(current);
    },
  };
}

export async function writePrivateCaptureReceipt(file, capturedAt, receipt) {
  const hash = createHash('sha256');
  let plaintextBytes = 0;
  for await (const bytes of createReadStream(file)) {
    plaintextBytes += bytes.length;
    hash.update(bytes);
  }
  if (!plaintextBytes) throw new Error('Private capture output is empty.');
  const handoff = {
    receipt,
    capturedAt,
    plaintextSha256: hash.digest('hex'),
    plaintextBytes,
    schemaVersion,
  };
  const destination = file + '.receipt.json';
  const temporary = destination + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, JSON.stringify(handoff) + '\n', {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
    await link(temporary, destination);
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

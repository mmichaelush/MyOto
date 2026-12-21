import { createHash } from 'node:crypto';
import {
  chmod,
  mkdtemp,
  readFile,
  realpath,
  rm,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { assertOutsideGit } from './collection-journal.mjs';
import { assertPrivateDirectory } from './storage-topology.mjs';
import { verifyCollectionBackup } from './collection-state.mjs';
import { collectionEvidence, gpg } from './run-durable-collection.mjs';

function under(root, path) {
  const difference = relative(root, path);
  return (
    !difference ||
    (!isAbsolute(difference) &&
      difference !== '..' &&
      !difference.startsWith('..' + sep))
  );
}

// A handoff creates new private staging files, never opens or mutates the warehouse.
export async function prepareCollectionWarehouse({
  fleet,
  backupRoot,
  manifestId,
  outputRoot,
  license,
  passphrase,
  crypt = gpg,
  inspectCapacity = statfs,
}) {
  if (
    !['private', 'heavy'].includes(fleet) ||
    !isAbsolute(backupRoot ?? '') ||
    !isAbsolute(outputRoot ?? '') ||
    !/^[a-f0-9]{64}$/.test(manifestId ?? '') ||
    typeof license !== 'string' ||
    !license.trim() ||
    typeof passphrase !== 'string' ||
    !passphrase ||
    /[\r\n\0]/.test(passphrase)
  )
    throw new Error(
      'A fleet, private roots, verified manifest, and reviewed rights are required.',
    );
  const [backup, root] = await Promise.all([
    realpath(backupRoot),
    realpath(outputRoot),
  ]);
  assertOutsideGit(backup);
  assertOutsideGit(root);
  if (under(backup, root) || under(root, backup))
    throw new Error('Warehouse staging may not overlap the backup archive.');
  await assertPrivateDirectory(root);
  const folder = await mkdtemp(join(root, 'collection-handoff-'));
  try {
    await chmod(folder, 0o700);
    await assertPrivateDirectory(folder);
    const input = join(
      folder,
      fleet === 'private' ? 'source.sqlite' : 'source.json',
    );
    const manifest = await verifyCollectionBackup({
      backup,
      manifestId,
      async verifyRestore(ciphertext, metadata) {
        const { bavail, bsize, blocks } = await inspectCapacity(root, {
          bigint: true,
        });
        // Heavy JSON is restored and transformed into a compact array (approximately
        // one source-sized write). Keep conservative spare room for both files.
        const reserve =
          BigInt(metadata.plaintextBytes) * (fleet === 'private' ? 1n : 3n);
        if (!blocks || (bavail * bsize - reserve) * 10n < blocks * bsize * 3n)
          throw new Error(
            'Insufficient staging headroom for a warehouse handoff.',
          );
        await crypt(
          ['--output', input, '--decrypt', ciphertext],
          passphrase,
          folder,
        );
        return collectionEvidence(fleet, input, metadata);
      },
    });
    const expectedKeys =
      fleet === 'heavy' ? 'heavy' : 'history_1,private_cars_1';
    if (
      manifest.sources
        .map(({ key }) => key)
        .sort()
        .join(',') !== expectedKeys
    )
      throw new Error('Selected collection belongs to a different fleet.');
    let sourcePath = input;
    let expectedSha256 = manifest.plaintextSha256;
    if (fleet === 'heavy') {
      const { rows } = JSON.parse(await readFile(input, 'utf8'));
      const normalized = rows.map(
        ({ plate, vin, engine, vehicleMaker, vehicleModel, engineModel }) => ({
          plate,
          vin,
          engine,
          maker: vehicleMaker,
          model: vehicleModel,
          engineModel,
        }),
      );
      const json = JSON.stringify(normalized) + '\n';
      expectedSha256 = createHash('sha256').update(json).digest('hex');
      sourcePath = join(folder, 'warehouse-source.json');
      await writeFile(sourcePath, json, {
        flag: 'wx',
        mode: 0o600,
        flush: true,
      });
    }
    const sourceDescriptor = join(folder, 'warehouse-descriptor.json');
    const descriptor = {
      source: 'durable-' + fleet + '-collection',
      revision: manifest.id,
      observedAt: manifest.capturedAt,
      format: fleet === 'private' ? 'sqlite' : 'json',
      expectedSha256,
      license: license.trim(),
    };
    await writeFile(
      sourceDescriptor,
      JSON.stringify({
        ...descriptor,
        collection: {
          manifest: manifest.id,
          sources: manifest.sources,
          originalPlaintextSha256: manifest.plaintextSha256,
        },
      }) + '\n',
      { flag: 'wx', mode: 0o600, flush: true },
    );
    if (fleet === 'heavy') await rm(input);
    return { sourcePath, sourceDescriptor };
  } catch (error) {
    try {
      await rm(folder, { recursive: true, force: true });
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'Failed warehouse handoff left private staging behind.',
        { cause: error },
      );
    }
    throw error;
  }
}

if (import.meta.main) {
  const [fleet, backupRoot, manifestId, outputRoot, license] =
    process.argv.slice(2);
  const passphrase = process.env.SNAPSHOT_PASSPHRASE;
  delete process.env.SNAPSHOT_PASSPHRASE;
  try {
    const out = await prepareCollectionWarehouse({
      fleet,
      backupRoot,
      manifestId,
      outputRoot,
      license,
      passphrase,
    });
    // Paths are printed only by this explicit local CLI. Never call it in Actions.
    console.log(JSON.stringify(out));
  } catch {
    console.error('Verified warehouse handoff could not be staged.');
    process.exitCode = 1;
  }
}

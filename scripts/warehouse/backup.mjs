import {
  createCipheriv,
  createHash,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import {
  appendFile,
  link,
  lstat,
  mkdtemp,
  open,
  opendir,
  realpath,
  rm,
  rmdir,
  statfs,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { Transform } from 'node:stream';
import { backup, DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { assertOutsideGit } from '../collection-journal.mjs';
import { withPreservedCleanup } from '../private-staging.mjs';
import { assertPrivateDirectory } from '../storage-topology.mjs';
import { warehouseId, warehouseVersion } from './schema.mjs';

const signature = Buffer.from('MYOTO-WAREHOUSE-1\0');
const headerSize = signature.length + 16 + 12;
const tagSize = 16;

function cipherFor(header, passphrase, decrypt = false) {
  if (!passphrase) throw new Error('Set MYOTO_WAREHOUSE_PASSPHRASE');
  const salt = header.subarray(signature.length, signature.length + 16);
  const nonce = header.subarray(signature.length + 16);
  const key = scryptSync(passphrase, salt, 32);
  try {
    const factory = decrypt ? createDecipheriv : createCipheriv;
    const cipher = factory('aes-256-gcm', key, nonce);
    cipher.setAAD(header);
    return cipher;
  } finally {
    key.fill(0);
  }
}

async function staged(directory, names, action) {
  const root = await realpath(directory);
  await assertPrivateDirectory(root);
  const lease = join(root, '.warehouse-backup.lock');
  // A killed run leaves its lease/possibly plaintext behind. No PID-based
  // auto-break: an operator must first check the directory and the old run.
  const lock = await open(lease, 'wx', 0o600).catch((error) => {
    if (error.code === 'EEXIST')
      throw new Error(
        'Warehouse encrypted backup or restore lease already exists.',
      );
    throw error;
  });
  return withPreservedCleanup(
    async () => {
      const entries = await opendir(root);
      let seen = 0;
      for await (const item of entries) {
        if (++seen > 4096 || item.name.startsWith('.backup-'))
          throw new Error(
            'Warehouse backup staging requires operator inspection.',
          );
      }
      const folder = await mkdtemp(join(root, '.backup-'));
      return withPreservedCleanup(
        async () => {
          await assertPrivateDirectory(folder);
          return action(...names.map((name) => join(folder, name)));
        },
        async () => {
          for (const name of names)
            await rm(join(folder, name), { force: true });
          await rmdir(folder);
        },
        'Warehouse backup or restore staging could not be removed.',
        'MYOTO_WAREHOUSE_STAGING_CLEANUP',
      );
    },
    async () => {
      await lock.close();
      await unlink(lease);
    },
    'Warehouse encrypted backup or restore lease could not be released.',
    'MYOTO_WAREHOUSE_LEASE_CLEANUP',
  );
}

export function backupWarehouse(db, directory, output, passphrase) {
  return staged(
    directory,
    ['source', 'encrypted'],
    async (source, encrypted) => {
      const header = Buffer.concat([
        signature,
        randomBytes(16),
        randomBytes(12),
      ]);
      const cipher = cipherFor(header, passphrase);
      await backup(db, source);
      await writeFile(encrypted, header, { flag: 'wx', mode: 0o600 });
      await pipeline(
        createReadStream(source),
        createGzip(),
        cipher,
        createWriteStream(encrypted, { flags: 'a' }),
      );
      await appendFile(encrypted, cipher.getAuthTag());
      await link(encrypted, output);
    },
  );
}

function verifyRawObjects(db) {
  const chunks = db.prepare(
    'SELECT part, bytes FROM raw_chunk WHERE sha=? ORDER BY part',
  );
  for (const object of db
    .prepare('SELECT sha, bytes FROM raw_object')
    .iterate()) {
    const digest = createHash('sha256');
    let size = 0;
    let part = 0;
    for (const chunk of chunks.iterate(object.sha)) {
      if (chunk.part !== ++part)
        throw new Error('Restored warehouse raw chunks are incomplete');
      size += chunk.bytes.length;
      digest.update(chunk.bytes);
    }
    if (size !== object.bytes || digest.digest('hex') !== object.sha)
      throw new Error('Restored warehouse raw checksum mismatch');
  }
}

function restoreCapacityError() {
  return Object.assign(
    new Error('Insufficient headroom for the warehouse restore candidate.'),
    { code: 'MYOTO_WAREHOUSE_RESTORE_CAPACITY' },
  );
}

async function readStorageCapacity(directory, inspectCapacity, failure) {
  const { blocks, bsize, bavail } = await inspectCapacity(directory, {
    bigint: true,
  });
  if (
    typeof blocks !== 'bigint' ||
    typeof bsize !== 'bigint' ||
    typeof bavail !== 'bigint' ||
    blocks <= 0n ||
    bsize <= 0n ||
    bavail < 0n ||
    bavail > blocks
  )
    throw failure();
  const reserve = (blocks * bsize * 3n + 9n) / 10n;
  const room = bavail * bsize - reserve;
  if (room < bsize) throw failure();
  return { bsize, room };
}

function allocatedBytes(logical, blockSize) {
  return ((logical + blockSize - 1n) / blockSize) * blockSize;
}

async function writeBoundedCandidate(
  directory,
  candidate,
  stream,
  inspectCapacity,
  failure = restoreCapacityError,
) {
  const initial = await readStorageCapacity(
    directory,
    inspectCapacity,
    failure,
  );
  const handle = await open(candidate, 'wx', 0o600);
  let written = 0n;
  await withPreservedCleanup(
    async () => {
      for await (const chunk of stream) {
        const next = written + BigInt(chunk.byteLength);
        const current = await readStorageCapacity(
          directory,
          inspectCapacity,
          failure,
        );
        if (current.bsize !== initial.bsize) throw failure();
        const already = allocatedBytes(written, current.bsize);
        const allocated = allocatedBytes(next, current.bsize);
        if (allocated > initial.room || allocated - already > current.room)
          throw failure();
        for (let offset = 0; offset < chunk.byteLength;) {
          const { bytesWritten } = await handle.write(
            chunk,
            offset,
            chunk.byteLength - offset,
            null,
          );
          if (!bytesWritten)
            throw new Error('Warehouse candidate write made no progress.');
          offset += bytesWritten;
        }
        written = next;
      }
      await handle.sync();
    },
    () => handle.close(),
    'Warehouse candidate could not be closed.',
    'MYOTO_WAREHOUSE_CANDIDATE_CLEANUP',
  );
}

function verifyWarehouseFile(file) {
  // Read the self-contained file without creating WAL/SHM sidecars.
  const db = new DatabaseSync(
    pathToFileURL(file).href + '?mode=ro&immutable=1',
    { readOnly: true },
  );
  try {
    const schema = db.prepare('PRAGMA user_version').get().user_version;
    if (
      schema < 1 ||
      schema > warehouseVersion ||
      db.prepare('PRAGMA application_id').get().application_id !==
        warehouseId ||
      db.prepare('PRAGMA foreign_key_check').get() ||
      !db
        .prepare('PRAGMA quick_check')
        .all()
        .every((row) => row.quick_check === 'ok')
    )
      throw new Error('Restored warehouse failed integrity checks');
    verifyRawObjects(db);
    return (
      db.prepare('PRAGMA page_count').get().page_count *
      db.prepare('PRAGMA page_size').get().page_size
    );
  } finally {
    db.close();
  }
}

export function restoreWarehouse(
  directory,
  input,
  output,
  passphrase,
  { inspectCapacity = statfs } = {},
) {
  return staged(directory, ['candidate'], async (candidate) => {
    // The encrypted archive already occupies this filesystem; bavail accounts for it.
    await readStorageCapacity(directory, inspectCapacity, restoreCapacityError);
    const file = await open(input, 'r');
    await withPreservedCleanup(
      async () => {
        const { size } = await file.stat();
        const header = Buffer.alloc(headerSize);
        const tag = Buffer.alloc(tagSize);
        if (
          size <= headerSize + tagSize ||
          (await file.read(header, 0, headerSize, 0)).bytesRead !==
            headerSize ||
          !header.subarray(0, signature.length).equals(signature) ||
          (await file.read(tag, 0, tagSize, size - tagSize)).bytesRead !==
            tagSize
        )
          throw new Error('Invalid warehouse backup');
        const cipher = cipherFor(header, passphrase, true);
        cipher.setAuthTag(tag);
        await pipeline(
          file.createReadStream({
            start: headerSize,
            end: size - tagSize - 1,
            autoClose: false,
          }),
          cipher,
          createGunzip({ chunkSize: 128 * 1024 }),
          (source) =>
            writeBoundedCandidate(
              directory,
              candidate,
              source,
              inspectCapacity,
            ),
        );
      },
      () => file.close(),
      'Warehouse backup input could not be closed.',
      'MYOTO_WAREHOUSE_INPUT_CLEANUP',
    );
    verifyWarehouseFile(candidate);
    await link(candidate, output);
  });
}

function sealedCapacityError() {
  return Object.assign(
    new Error('Insufficient headroom for the encrypted warehouse backup.'),
    { code: 'MYOTO_WAREHOUSE_BACKUP_CAPACITY' },
  );
}

function sameImage(first, second) {
  return (
    first.isFile() &&
    second.isFile() &&
    first.ino !== 0n &&
    first.ino === second.ino &&
    first.dev === second.dev &&
    first.size === second.size &&
    first.ctimeNs === second.ctimeNs &&
    first.mtimeNs === second.mtimeNs
  );
}

async function assertNoDatabaseSidecars(path) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const exists = await lstat(path + suffix).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (exists)
      throw new Error('Sealed warehouse input must not have SQLite sidecars.');
  }
}

async function* authenticatedEnvelope(header, source, cipher) {
  yield header;
  yield* source;
  yield cipher.getAuthTag();
}

/** Explicitly supplied operator-approved single-file snapshot; no live DB copy. */
export async function backupSealedWarehouse(
  directory,
  input,
  output,
  passphrase,
  { expectedBytes, expectedSha256, inspectCapacity = statfs } = {},
) {
  if (
    !isAbsolute(directory ?? '') ||
    !isAbsolute(input ?? '') ||
    !isAbsolute(output ?? '') ||
    !/^[a-z0-9][a-z0-9._-]*\.sqlite$/i.test(basename(input)) ||
    !/^[a-z0-9][a-z0-9_-]*\.myotobak$/i.test(basename(output)) ||
    !Number.isSafeInteger(expectedBytes) ||
    expectedBytes < 512 ||
    typeof expectedSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(expectedSha256) ||
    !passphrase
  )
    throw new Error('Expected an approved sealed file and its exact evidence.');
  const root = await realpath(directory);
  assertOutsideGit(root);
  const snapshot = join(root, basename(input));
  if (
    (await realpath(dirname(input))) !== root ||
    (await realpath(dirname(output))) !== root
  )
    throw new Error(
      'Sealed backup paths must share the approved private root.',
    );

  return staged(root, ['encrypted'], async (encrypted) => {
    await assertNoDatabaseSidecars(snapshot);
    const initial = await lstat(snapshot, { bigint: true });
    if (!initial.isFile())
      throw new Error('Sealed warehouse input must be a regular file.');
    if (initial.size !== BigInt(expectedBytes))
      throw new Error(
        'Sealed warehouse input does not match its approved size.',
      );
    const file = await open(
      snapshot,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
    return withPreservedCleanup(
      async () => {
        if (!sameImage(initial, await file.stat({ bigint: true })))
          throw new Error('Sealed warehouse input changed before reading.');
        const header = Buffer.concat([
          signature,
          randomBytes(16),
          randomBytes(12),
        ]);
        const cipher = cipherFor(header, passphrase);
        const sha = createHash('sha256');
        let bytes = 0;
        const digest = new Transform({
          transform(chunk, _encoding, cb) {
            bytes += chunk.byteLength;
            sha.update(chunk);
            cb(null, chunk);
          },
        });
        await pipeline(
          file.createReadStream({
            start: 0,
            end: expectedBytes - 1,
            autoClose: false,
          }),
          digest,
          createGzip({ chunkSize: 128 * 1024 }),
          cipher,
          (source) =>
            writeBoundedCandidate(
              root,
              encrypted,
              authenticatedEnvelope(header, source, cipher),
              inspectCapacity,
              sealedCapacityError,
            ),
        );
        if (bytes !== expectedBytes || sha.digest('hex') !== expectedSha256)
          throw new Error(
            'Sealed warehouse bytes do not match approved evidence.',
          );
        const requireUnchanged = async () => {
          await assertNoDatabaseSidecars(snapshot);
          if (
            !sameImage(initial, await file.stat({ bigint: true })) ||
            !sameImage(initial, await lstat(snapshot, { bigint: true }))
          )
            throw new Error(
              'The sealed warehouse input changed while backing up.',
            );
        };
        await requireUnchanged();
        if (verifyWarehouseFile(snapshot) !== expectedBytes)
          throw new Error(
            'Sealed warehouse SQLite page geometry does not match.',
          );
        await requireUnchanged();
        // The encrypted stage and destination are on the same approved volume.
        // This atomic no-overwrite link does not claim directory crash durability.
        await link(encrypted, join(root, basename(output)));
      },
      () => file.close(),
      'Sealed warehouse source could not be closed.',
      'MYOTO_WAREHOUSE_SEALED_SOURCE_CLEANUP',
    );
  });
}

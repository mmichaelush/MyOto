import {
  createCipheriv,
  createHash,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  appendFile,
  link,
  mkdtemp,
  open,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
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
  const folder = await mkdtemp(join(directory, '.backup-'));
  try {
    return await action(...names.map((name) => join(folder, name)));
  } finally {
    for (const name of names) await rm(join(folder, name), { force: true });
    await rmdir(folder);
  }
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
      await writeFile(encrypted, header, { flag: 'wx' });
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

export function restoreWarehouse(directory, input, output, passphrase) {
  return staged(directory, ['candidate'], async (candidate) => {
    const file = await open(input, 'r');
    try {
      const { size } = await file.stat();
      const header = Buffer.alloc(headerSize);
      const tag = Buffer.alloc(tagSize);
      if (
        size <= headerSize + tagSize ||
        (await file.read(header, 0, headerSize, 0)).bytesRead !== headerSize ||
        !header.subarray(0, signature.length).equals(signature) ||
        (await file.read(tag, 0, tagSize, size - tagSize)).bytesRead !== tagSize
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
        createGunzip(),
        createWriteStream(candidate, { flags: 'wx' }),
      );
    } finally {
      await file.close();
    }
    const db = new DatabaseSync(candidate, { readOnly: true });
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
    } finally {
      db.close();
    }
    await link(candidate, output);
  });
}

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { openCollectionJournal } from '../../scripts/collection-journal.mjs';
import {
  collectionBudget,
  collectionChanges,
  inspectCollectionPlan,
  promoteCollection,
  readLatestComplete,
  verifyCollectionBackup,
} from '../../scripts/collection-state.mjs';

const source = {
  key: 'source-fixture',
  resourceId: 'fixture-resource',
  revision: '2026-12-03T01:00:00Z',
  expectedRows: 3,
};
const options = { sources: [source], requestLimit: 3, payloadLimit: 500 };
let directory;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'myoto-collection-fixture-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const page = (offset, ids, revision = source.revision) => ({
  key: source.key,
  revision,
  offset,
  records: ids.map((_id) => ({ _id })),
});

test('identifies bootstrap, unchanged and changed generations independently of archives', () => {
  expect(collectionChanges(undefined, [source]).outcome).toBe('bootstrap');
  expect(collectionChanges({ sources: [source] }, [source]).outcome).toBe(
    'unchanged',
  );
  expect(
    collectionChanges({ sources: [source] }, [{ ...source, expectedRows: 4 }])
      .outcome,
  ).toBe('changed');
  expect(collectionChanges({ sources: [source] }, [])).toMatchObject({
    outcome: 'changed',
    removed: [source.key],
  });
});

test('fails closed on a regressed same-resource CKAN revision without truncating precision', () => {
  const prior = { ...source, revision: '2026-12-03T01:00:00.123456' };
  const fields = { sources: [prior] };
  expect(() =>
    collectionChanges(fields, [
      { ...source, revision: '2026-12-03T02:00:00.123455+01:00' },
    ]),
  ).toThrow(/predates the current/);
  expect(
    collectionChanges(fields, [
      { ...source, revision: '2026-12-03T00:00:00.123457-01:00' },
    ]).outcome,
  ).toBe('changed');
  expect(collectionChanges(fields, [prior]).outcome).toBe('unchanged');
  expect(
    collectionChanges(fields, [{ ...source, resourceId: 'replacement' }])
      .outcome,
  ).toBe('changed');
});

test.each([
  '2026-12',
  '2026-02-30T00:00:00Z',
  '2026-12-03T01:00:00+01:67',
  '2026-12-03T01:00:00Z\n',
])(
  'rejects malformed provider metadata instead of ordering it (%s)',
  (revision) => {
    expect(() =>
      collectionChanges(undefined, [{ ...source, revision }]),
    ).toThrow(/invalid collection source revision/i);
  },
);

test('checks the concurrent peak and keeps the headroom on both volumes', () => {
  const inputs = {
    primary: { volumeBytes: 100, availableBytes: 64 },
    backup: { volumeBytes: 200, availableBytes: 100 },
    remainingJournalBytes: 12,
    normalizedOutputBytes: 12,
    encryptedOutputBytes: 10,
    backupRestoreBytes: 30,
  };
  expect(collectionBudget(inputs)).toMatchObject({
    ready: true,
    primary: { peakBytes: 34, reserveBytes: 30 },
    backup: { peakBytes: 40, reserveBytes: 60 },
  });
  expect(collectionBudget({ ...inputs, encryptedOutputBytes: 11 }).ready).toBe(
    false,
  );
});

test('a second fleet on the same physical pair must budget against fresh free space', () => {
  const measured = {
    primary: { volumeBytes: 100, availableBytes: 64 },
    backup: { volumeBytes: 100, availableBytes: 62 },
  };
  const heavy = {
    remainingJournalBytes: 12,
    normalizedOutputBytes: 12,
    encryptedOutputBytes: 10,
    backupRestoreBytes: 20,
  };
  const privateFleet = {
    remainingJournalBytes: 8,
    normalizedOutputBytes: 8,
    encryptedOutputBytes: 9,
    backupRestoreBytes: 20,
  };
  // Independent assessments of the same initial free space both pass.
  expect(collectionBudget({ ...measured, ...heavy }).ready).toBe(true);
  expect(collectionBudget({ ...measured, ...privateFleet }).ready).toBe(true);
  // The first fleet retained 10 bytes of ciphertext on each volume.
  const afterHeavy = {
    primary: { ...measured.primary, availableBytes: 54 },
    backup: { ...measured.backup, availableBytes: 52 },
  };
  expect(collectionBudget({ ...afterHeavy, ...privateFleet })).toMatchObject({
    ready: false,
    primary: { peakBytes: 25, reserveBytes: 30, ready: false },
    backup: { peakBytes: 29, reserveBytes: 30, ready: false },
  });
});

test('capture preflight counts a second primary ciphertext, but only one backup copy', async () => {
  const primary = join(directory, 'primary');
  const backup = join(directory, 'backup');
  await Promise.all([mkdir(primary), mkdir(backup)]);
  const plan = {
    primary,
    backup,
    sources: [source],
    estimates: {
      remainingJournalBytes: 12,
      normalizedOutputBytes: 12,
      encryptedOutputBytes: 10,
      backupRestoreBytes: 20,
    },
    inspectVolume: async (root) => ({ disk: root, aliases: [root] }),
  };

  const inspect = (free) =>
    inspectCollectionPlan({
      ...plan,
      capacity: async (root) => ({
        volumeBytes: 100,
        availableBytes: root === primary ? free : 60,
      }),
    });

  await expect(inspect(73)).resolves.toMatchObject({
    ready: false,
    independentVolumes: true,
    budget: {
      primary: { peakBytes: 44, reserveBytes: 30, ready: false },
      backup: { peakBytes: 30, reserveBytes: 30, ready: true },
    },
  });
  await expect(inspect(74)).resolves.toMatchObject({ ready: true });
});

test('the read-only plan surfaces a shared volume without writing a snapshot', async () => {
  const primary = join(directory, 'primary');
  const backup = join(directory, 'backup');
  await Promise.all([mkdir(primary), mkdir(backup)]);
  const result = await inspectCollectionPlan({
    primary,
    backup,
    sources: [source],
    inspectVolume: async () => ({ disk: 'same', aliases: ['same'] }),
    estimates: {
      remainingJournalBytes: 1,
      normalizedOutputBytes: 1,
      encryptedOutputBytes: 1,
      backupRestoreBytes: 1,
    },
  });
  expect(result).toMatchObject({
    ready: false,
    independentVolumes: false,
    changes: { outcome: 'bootstrap' },
  });
  expect(await readLatestComplete(primary)).toBeUndefined();
});

test('resumes journal pages atomically and does not reset the request allowance', () => {
  const path = join(directory, 'test.sqlite');
  const initial = openCollectionJournal(path, options);
  try {
    expect(initial.reserveRequest()).toBe(1);
    initial.commitPage(page(0, [10, 20]));
    expect(initial.reserveRequest()).toBe(2); // Simulate an interrupted next request.
  } finally {
    initial.close();
  }
  expect(() =>
    openCollectionJournal(path, {
      ...options,
      sources: [{ ...source, revision: '2026-12-04T01:00:00Z' }],
    }),
  ).toThrow('different revision');
  const resumed = openCollectionJournal(path, options);
  try {
    expect(resumed.status()).toMatchObject({
      requests: 2,
      sources: [{ nextOffset: 2, lastId: 20 }],
    });
    expect(() => resumed.complete([source])).toThrow('Incomplete');
    expect(() => resumed.commitPage(page(2, [20]))).toThrow(
      'strictly increasing',
    );
    expect(() => resumed.commitPage(page(2, [30], 'new-revision'))).toThrow(
      'revision changed',
    );
    expect(resumed.reserveRequest()).toBe(3);
    resumed.commitPage(page(2, [30]));
    expect(() => resumed.reserveRequest()).toThrow('request budget');
    expect([...resumed.pages(source.key)]).toEqual([
      [{ _id: 10 }, { _id: 20 }],
      [{ _id: 30 }],
    ]);
    expect(() => resumed.complete([{ ...source, expectedRows: 4 }])).toThrow(
      'expected counts changed',
    );
    expect(resumed.complete([source])).toMatchObject({
      complete: true,
      requests: 3,
      sources: [source],
    });
    expect(() => resumed.commitPage(page(2, [31]))).toThrow('already complete');
  } finally {
    resumed.close();
  }
});

test('discards a page atomically when it exceeds the payload budget', () => {
  const journal = openCollectionJournal(join(directory, 'tiny.sqlite'), {
    ...options,
    payloadLimit: 5,
  });
  try {
    journal.reserveRequest();
    expect(() => journal.commitPage(page(0, [1]))).toThrow('payload budget');
    expect(journal.status()).toMatchObject({
      requests: 1,
      payloadBytes: 0,
      sources: [{ nextOffset: 0 }],
    });
    expect([...journal.pages(source.key)]).toEqual([]);
  } finally {
    journal.close();
  }
});

test('refuses to create a journal in a Git checkout', () => {
  expect(() =>
    openCollectionJournal('synthetic-collection.sqlite', options),
  ).toThrow('outside a Git checkout');
});

async function encryptedFixture() {
  const primary = join(directory, 'primary');
  const backup = join(directory, 'backup');
  await Promise.all([mkdir(primary), mkdir(backup)]);
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const plaintext = Buffer.from(
    JSON.stringify({ schemaVersion: 1, rows: [10, 20, 30] }),
  );
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = join(directory, 'fixture.encrypted');
  await writeFile(
    ciphertext,
    Buffer.concat([
      cipher.update(plaintext),
      cipher.final(),
      cipher.getAuthTag(),
    ]),
  );
  return {
    primary,
    backup,
    ciphertext,
    receipt: {
      complete: true,
      requests: 3,
      payloadBytes: 32,
      sources: [source],
    },
    capturedAt: '2026-12-03T02:00:00Z',
    plaintextSha256: sha256(plaintext),
    plaintextBytes: plaintext.length,
    schemaVersion: 1,
    inspectVolume: async (path) => ({ disk: path, aliases: [path] }),
    capacity: async () => ({ volumeBytes: 10_000, availableBytes: 9_000 }),
    async verifyRestore(path) {
      const encoded = await readFile(path);
      const decrypt = createDecipheriv('aes-256-gcm', key, nonce);
      decrypt.setAuthTag(encoded.subarray(-16));
      const restored = Buffer.concat([
        decrypt.update(encoded.subarray(0, -16)),
        decrypt.final(),
      ]);
      const parsed = JSON.parse(restored);
      if (!Array.isArray(parsed.rows))
        throw new Error('Fixture schema is invalid.');
      return {
        plaintextSha256: sha256(restored),
        plaintextBytes: restored.length,
        schemaVersion: parsed.schemaVersion,
      };
    },
  };
}

test('promotes only a verified encrypted backup and preserves the old pointer on failure', async () => {
  const fixture = await encryptedFixture();
  await expect(
    promoteCollection({
      ...fixture,
      inspectVolume: async () => ({ disk: 'same', aliases: ['same'] }),
    }),
  ).rejects.toThrow('distinct storage volumes');
  await expect(
    promoteCollection({
      ...fixture,
      capacity: async () => ({ volumeBytes: 100, availableBytes: 30 }),
    }),
  ).rejects.toThrow('promotion peak');
  await expect(
    promoteCollection({
      ...fixture,
      receipt: { ...fixture.receipt, complete: false },
    }),
  ).rejects.toThrow('exact completion receipt');
  expect(await readLatestComplete(fixture.primary)).toBeUndefined();
  await expect(
    promoteCollection({ ...fixture, verifyRestore: async () => null }),
  ).rejects.toThrow('plaintext checksum or schema');
  expect(await readLatestComplete(fixture.primary)).toBeUndefined();
  const manifest = await promoteCollection(fixture);
  expect(await readLatestComplete(fixture.primary)).toEqual(manifest);
  expect((await promoteCollection(fixture)).id).toBe(manifest.id);
  expect(
    await verifyCollectionBackup({ ...fixture, manifestId: manifest.id }),
  ).toEqual(manifest);
  await expect(
    promoteCollection({
      ...fixture,
      capturedAt: '2026-12-04T02:00:00Z',
      verifyRestore: async () => null,
    }),
  ).rejects.toThrow('plaintext checksum or schema');
  expect(await readLatestComplete(fixture.primary)).toEqual(manifest);
  await writeFile(
    join(fixture.backup, 'objects', manifest.encrypted.sha256 + '.encrypted'),
    'damaged fixture',
  );
  await expect(
    verifyCollectionBackup({ ...fixture, manifestId: manifest.id }),
  ).rejects.toThrow('digest mismatch');
  expect(await readLatestComplete(fixture.primary)).toEqual(manifest);
}, 30000);

test('a later capture never advances the pointer to an older provider revision', async () => {
  const fixture = await encryptedFixture();
  const prior = await promoteCollection(fixture);
  const manifests = await readdir(join(fixture.backup, 'manifests'));
  let restores = 0;
  const revision = '2026-12-02T01:00:00Z';
  await expect(
    promoteCollection({
      ...fixture,
      capturedAt: '2026-12-04T02:00:00Z',
      receipt: { ...fixture.receipt, sources: [{ ...source, revision }] },
      async verifyRestore() {
        restores++;
        return fixture.verifyRestore(fixture.ciphertext);
      },
    }),
  ).rejects.toMatchObject({ code: 'MYOTO_SOURCE_REVISION_REGRESSED' });
  expect(restores).toBe(0);
  expect(await readLatestComplete(fixture.primary)).toEqual(prior);
  expect(await readdir(join(fixture.backup, 'manifests'))).toEqual(manifests);
  expect(await readdir(fixture.primary)).not.toContain(
    'collection-promotion.lock',
  );
});

test('refuses redirected artifact directories before creating a manifest', async () => {
  const fixture = await encryptedFixture();
  await symlink(fixture.backup, join(fixture.primary, 'objects'), 'junction');
  await expect(promoteCollection(fixture)).rejects.toThrow('redirected paths');
  expect(await readLatestComplete(fixture.primary)).toBeUndefined();
});

test('distinguishes a failed pre-commit restore from a failed post-rename directory sync', async () => {
  const fixture = await encryptedFixture();
  const prior = await promoteCollection(fixture);
  const capturedAt = '2026-12-04T02:00:00Z';
  let syncs = 0;
  const syncPublishedPointer = async () => {
    syncs++;
    throw new Error('fixture directory sync failure');
  };
  await expect(
    promoteCollection({
      ...fixture,
      capturedAt,
      syncPublishedPointer,
      verifyRestore: async () => null,
    }),
  ).rejects.toThrow('plaintext checksum or schema');
  expect(syncs).toBe(0);
  expect(await readLatestComplete(fixture.primary)).toEqual(prior);
  await expect(
    promoteCollection({ ...fixture, capturedAt, syncPublishedPointer }),
  ).rejects.toMatchObject({ code: 'MYOTO_COMMIT_UNCERTAIN' });
  expect(syncs).toBe(1);
  const visible = await readLatestComplete(fixture.primary);
  expect(visible.capturedAt).toBe(capturedAt);
  expect(visible.id).not.toBe(prior.id);
  for (const root of [fixture.primary, fixture.backup]) {
    expect((await readdir(join(root, 'manifests'))).sort()).toEqual(
      [prior.id, visible.id].map((id) => id + '.json').sort(),
    );
    expect(await readdir(join(root, 'objects'))).toEqual([
      visible.encrypted.sha256 + '.encrypted',
    ]);
  }
  expect(
    await verifyCollectionBackup({ ...fixture, manifestId: visible.id }),
  ).toEqual(visible);
  expect(await readdir(fixture.primary)).not.toContain(
    'collection-promotion.lock',
  );
});

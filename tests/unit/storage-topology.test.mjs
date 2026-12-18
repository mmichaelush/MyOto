import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  independentStorageVolumes,
  linuxDiskEvidence,
  windowsDiskEvidence,
} from '../../scripts/storage-topology.mjs';
import { withPreservedCleanup } from '../../scripts/private-staging.mjs';

const source = [{ fstype: 'ext4', 'maj:min': '253:8' }];
const disk = {
  type: 'disk',
  'maj:min': '8:0',
  tran: 'sata',
  serial: 'synthetic-disk-a',
};
const tree = (parent = disk) => [
  {
    type: 'crypt',
    'maj:min': '253:8',
    children: [{ type: 'part', children: [parent] }],
  },
];
const windows = {
  bareMetal: true,
  media: true,
  privateAcl: true,
  encrypted: true,
  disk: 1,
  bus: 'NVMe',
  unique: 'synthetic-unique-one',
  serial: 'synthetic-serial-one',
};

test('two encrypted mount aliases on one physical disk are not independent', async () => {
  const left = linuxDiskEvidence(source, tree());
  const right = linuxDiskEvidence(
    [{ ...source[0], 'maj:min': '253:9' }],
    [{ ...tree()[0], 'maj:min': '253:9' }],
  );
  assert.equal(
    await independentStorageVolumes('a', 'b', async (r) =>
      r === 'a' ? left : right,
    ),
    false,
  );
  const different = linuxDiskEvidence(
    source,
    tree({ ...disk, 'maj:min': '8:16', serial: 'synthetic-disk-b' }),
  );
  assert.equal(
    await independentStorageVolumes('a', 'b', async (r) =>
      r === 'a' ? left : different,
    ),
    true,
  );
});

test('rejects unencrypted, ambiguous, virtual and nonlocal Linux storage', () => {
  assert.throws(() => linuxDiskEvidence(source, [disk]), /Cannot prove/);
  assert.throws(() => linuxDiskEvidence(source, tree({ ...disk, tran: null })));
  assert.throws(() =>
    linuxDiskEvidence(source, tree({ ...disk, type: 'raid' })),
  );
  const branched = [{ ...tree()[0], children: [disk, disk] }];
  assert.throws(() => linuxDiskEvidence(source, branched), /Cannot prove/);
  assert.throws(() => linuxDiskEvidence([{ fstype: 'nfs' }], tree()));
});

test('Windows requires BitLocker, ACL and direct physical inventory; aliases are case-insensitive', async () => {
  const left = windowsDiskEvidence(windows);
  const right = windowsDiskEvidence({
    ...windows,
    disk: 2,
    unique: windows.unique.toUpperCase(),
  });
  assert.equal(
    await independentStorageVolumes('a', 'b', async (r) =>
      r === 'a' ? left : right,
    ),
    false,
  );
  for (const patch of [
    { bareMetal: false },
    { bareMetal: undefined },
    { privateAcl: false },
    { encrypted: false },
    { media: false },
    { bus: 'Spaces' },
    { serial: '' },
  ])
    assert.throws(() => windowsDiskEvidence({ ...windows, ...patch }));
});

test('cleanup failure retains original restore failure as cause and both errors', async () => {
  const restore = new Error('synthetic restore failed');
  const cleanup = new Error('synthetic cleanup failed');
  await assert.rejects(
    withPreservedCleanup(
      async () => {
        throw restore;
      },
      async () => {
        throw cleanup;
      },
      'Restore staging could not be removed.',
      'MYOTO_RESTORE_STAGING_CLEANUP',
    ),
    (failure) => {
      assert.equal(failure.cause, restore);
      assert.deepEqual(failure.errors, [restore, cleanup]);
      return true;
    },
  );
});

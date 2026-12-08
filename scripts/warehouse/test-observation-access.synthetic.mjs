import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openLocalObservations } from './observation-access.mjs';
import { openWarehouse, ingest } from './warehouse.mjs';

const vin = 'ZZZAB1234X5671234';
const plate = '00000091';
const consent = { localConsent: true };
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function fixture(t, evidenceSets) {
  const dir = await mkdtemp(join(tmpdir(), 'myoto-observation-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'warehouse.sqlite');
  const db = openWarehouse(path);
  const row = {
    vin,
    plate,
    odometer: 122,
    registrationDate: '2019-01',
    roadStartDate: '2019',
    testDate: '2020-03-04',
  };
  try {
    const sets = evidenceSets ?? [
      [
        'a',
        '2026-07-29T09+03:00',
        [row, { ...row, vin: null, odometer: 9999 }],
      ],
      [
        'b',
        '2026-12-01T10:30Z',
        [
          { ...row, odometer: 119, measurementDate: '2020-03' },
          { ...row, odometer: 125 },
          { ...row, odometer: 125, engine: 'SYNTHETIC-OTHER' },
          { ...row, odometer: null },
        ],
      ],
    ];
    for (const [revision, observedAt, rows] of sets) {
      const input = join(dir, revision + '.json');
      await writeFile(input, JSON.stringify(rows));
      await ingest(db, dir, input, {
        source: 'synthetic-registry',
        revision,
        observedAt,
        format: 'json',
      });
    }
  } finally {
    db.close();
  }
  const bytes = await readFile(path);
  return { dir, path, bytes, pin: digest(bytes) };
}

test('typed local observations preserve conflicts and never promote a stored date', async (t) => {
  const x = await fixture(t);
  const before = (await readdir(x.dir)).sort();
  const lookup = await openLocalObservations(x.dir, x.pin);
  const output = await lookup(vin, consent);
  assert.equal(output.observationCount, 4);
  assert.equal(output.snapshotCount, 2);
  assert.equal(output.conflictingSnapshotCount, 1);
  assert.equal(output.missingOdometerCount, 1);
  assert.equal(output.verifiedMeasurementCount, 0);
  assert.equal(output.unreviewedMeasurementClaimCount, 1);
  assert.equal(output.identity, 'qualified-vin-linkage');
  assert.equal(output.coverage, 'qualified-observations-only-not-test-history');
  assert.deepEqual(
    output.observations.map((o) => o.kilometers),
    [122, null, 119, 125],
  );
  assert.equal(output.observations[0].observed.value, '2026-07-29T09+03:00');
  assert.deepEqual(output.observations[0].reportedTest, {
    kind: 'source-reported-test',
    value: '2020-03-04',
    precision: 'day',
  });
  assert.equal(output.observations[0].firstRegistration.precision, 'month');
  assert.equal(output.observations[0].roadEntry.precision, 'year');
  assert.equal(
    output.observations[2].measurementClaim.kind,
    'explicit-measurement-field-unreviewed',
  );
  assert.ok(output.observations.every((o) => o.verifiedMeasurement === null));
  const serialized = JSON.stringify(output);
  for (const privateValue of [vin, plate, '9999', x.dir, 'SYNTHETIC-OTHER'])
    assert.ok(!serialized.includes(privateValue));
  assert.deepEqual(await readFile(x.path), x.bytes);
  assert.deepEqual((await readdir(x.dir)).sort(), before);
});

test('marks definite chronological contradictions without discarding source evidence', async (t) => {
  const row = { vin, plate };
  const x = await fixture(t, [
    [
      'review',
      '2020-03-24T10:00:00Z',
      [
        { ...row, odometer: 11, testDate: '2020-04' },
        {
          ...row,
          odometer: 12,
          testDate: '2019-12-31',
          registrationDate: '2020-01',
          roadStartDate: '2020-02',
          measurementDate: '2019-12',
        },
        {
          ...row,
          odometer: 13,
          testDate: '2020-03',
          registrationDate: '2020-03-24',
          roadStartDate: '2020-03-24',
        },
        {
          ...row,
          odometer: 14,
          testDate: '2020-03-24T13:00:00+03:00',
          registrationDate: '2020-03-24T10:00:00Z',
          roadStartDate: '2020-03-24T11:00:00+01:00',
        },
        { ...row, odometer: 15 },
      ],
    ],
  ]);
  const lookup = await openLocalObservations(x.dir, x.pin);
  const result = await lookup(vin, consent);
  assert.equal(result.observationCount, 5);
  assert.equal(result.chronologySuspectObservationCount, 2);
  assert.equal(result.verifiedMeasurementCount, 0);
  assert.deepEqual(
    result.observations.map((o) => [o.kilometers, o.chronologyReviewFlags]),
    [
      [11, ['futureProviderTestDate']],
      [
        12,
        [
          'providerTestBeforeRegistration',
          'providerTestBeforeRoadStart',
          'measurementBeforeRegistration',
          'measurementBeforeRoadStart',
        ],
      ],
      [13, []],
      [14, []],
      [15, []],
    ],
  );
  assert.equal(result.observations[0].reportedTest.value, '2020-04');
  assert.equal(result.observations[1].measurementClaim.value, '2019-12');
  assert.equal(
    result.observations[3].reportedTest.value,
    '2020-03-24T13:00:00+03:00',
  );
  assert.ok(result.observations.every((o) => o.verifiedMeasurement === null));
});

test('strict lookup still refuses malformed dates and future measurement claims', async (t) => {
  for (const [column, value] of [
    ['test_date', '2020-02-30'],
    ['measurement_date', '2027-01-01'],
  ]) {
    const x = await fixture(t);
    const db = new DatabaseSync(x.path);
    try {
      db.prepare(`UPDATE vehicle_state SET ${column}=? WHERE odometer=122`).run(
        value,
      );
    } finally {
      db.close();
    }
    const lookup = await openLocalObservations(
      x.dir,
      digest(await readFile(x.path)),
    );
    await assert.rejects(lookup(vin, consent), {
      message: 'Local observation evidence was refused.',
    });
  }
});

test('rejects missing consent and plate lookup without emitting identifiers', async (t) => {
  const x = await fixture(t);
  const lookup = await openLocalObservations(x.dir, x.pin);
  for (const [key, options] of [
    [vin, {}],
    [plate, consent],
    ['SECRET', consent],
  ]) {
    await assert.rejects(lookup(key, options), {
      message: 'Local observation evidence was refused.',
    });
  }
  const notFound = await lookup('ZZZAB1234X5671235', consent);
  assert.equal(notFound.identity, 'not-found');
  assert.equal(notFound.observationCount, 0);
  assert.equal(notFound.chronologySuspectObservationCount, 0);
});

test('fails closed on unpinned bytes, sidecars or invalid SQLite schema', async (t) => {
  const x = await fixture(t);
  await assert.rejects(openLocalObservations(x.dir, 'f'.repeat(64)));
  const lookup = await openLocalObservations(x.dir, x.pin);
  const sidecar = x.path + '-wal';
  await writeFile(sidecar, '');
  await assert.rejects(lookup(vin, consent));
  await assert.rejects(openLocalObservations(x.dir, x.pin));
  await rm(sidecar);
  const db = new DatabaseSync(x.path);
  db.exec('PRAGMA user_version=3');
  db.close();
  await assert.rejects(
    openLocalObservations(x.dir, digest(await readFile(x.path))),
  );
  await assert.rejects(lookup(vin, consent));
});

test('a spoofed v4 marker cannot substitute a view for a physical evidence table', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'myoto-observation-spoof-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'warehouse.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA application_id=1297698644;
    PRAGMA user_version=4;
    CREATE VIEW vehicle AS SELECT 'adversarial' AS vin;
  `);
  db.close();
  await assert.rejects(
    openLocalObservations(dir, digest(await readFile(path))),
    {
      message: 'Local observation evidence was refused.',
    },
  );
});

test('rejects a symbolic link even if it points at the approved bytes', async (t) => {
  const x = await fixture(t);
  const source = join(x.dir, 'closed-original.sqlite');
  await rename(x.path, source);
  try {
    await symlink(source, x.path, 'file');
  } catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') {
      t.skip('This Windows account cannot create file symlinks.');
      return;
    }
    throw error;
  }
  await assert.rejects(openLocalObservations(x.dir, x.pin), {
    message: 'Local observation evidence was refused.',
  });
});

test('strict tables with incomplete columns fail at open, not only at lookup', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'myoto-observation-incomplete-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'warehouse.sqlite');
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA application_id=1297698644; PRAGMA user_version=4');
    for (const name of [
      'vehicle',
      'vehicle_state',
      'evidence',
      'snapshot',
      'snapshot_part',
    ])
      db.exec(`CREATE TABLE ${name} (wrong TEXT) STRICT`);
  } finally {
    db.close();
  }
  await assert.rejects(
    openLocalObservations(dir, digest(await readFile(path))),
    {
      message: 'Local observation evidence was refused.',
    },
  );
});

test('refuses an otherwise valid snapshot inside a real Git checkout', async (t) => {
  const x = await fixture(t);
  execFileSync('git', ['init', '-q', x.dir]);
  await assert.rejects(openLocalObservations(x.dir, x.pin), {
    message: 'Local observation evidence was refused.',
  });
});

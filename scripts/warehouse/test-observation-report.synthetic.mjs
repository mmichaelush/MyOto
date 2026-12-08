import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openLocalObservations } from './observation-access.mjs';
import { localObservationReport } from './observation-report.mjs';
import { ingest, openWarehouse } from './warehouse.mjs';

const vin = 'ZZZAB1234X5671234';
const plate = '00000091';
const consent = { localConsent: true };

const originalRows = [
  { vin, plate, odometer: null },
  { vin, plate, odometer: 0, testDate: '2021', measurementDate: '2019-12' },
  { vin, plate, odometer: 23, registrationDate: '2020-01-02' },
];

async function fixture(t, partitions = [originalRows]) {
  const directory = await mkdtemp(join(tmpdir(), 'myoto-report-fixture-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'warehouse.sqlite');
  const input = join(directory, 'fixture.json');
  const db = openWarehouse(path);
  try {
    for (const [index, records] of partitions.entries()) {
      await writeFile(input, JSON.stringify(records));
      await ingest(db, directory, input, {
        source: 'fixture-private-alias-' + index,
        revision: 'fixture-private-revision-' + index,
        observedAt: '2020-03-24T10:00:00Z',
        format: 'json',
      });
    }
  } finally {
    db.close();
  }
  const pin = createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
  return {
    directory,
    pin,
    lookup: await openLocalObservations(directory, pin),
  };
}

test('formats actual synthetic reader evidence without arbitrary labels or identifiers', async (t) => {
  const { directory, pin, lookup } = await fixture(t);
  const raw = await lookup(vin, consent);
  raw.vin = vin;
  raw.observations[1].observed.plate = plate;
  const report = localObservationReport(raw);
  assert.equal(report.scope, 'source-observations-not-test-history');
  assert.equal(report.status, 'observations-found');
  assert.equal(report.summary.conflictingSnapshots, 1);
  assert.equal(report.summary.verifiedMeasurements, 0);
  assert.deepEqual(
    report.observations.map((row) => row.kilometers),
    [null, 0, 23],
  );
  const zero = report.observations[1];
  assert.deepEqual(zero.dates.measurementClaim, {
    role: 'explicit-measurement-field-unreviewed',
    value: '2019-12',
    precision: 'month',
  });
  assert.equal(zero.dates.reportedTest.precision, 'year');
  assert.equal(zero.dates.observed.role, 'snapshot-observation');
  assert.deepEqual(zero.chronologyReviewFlags, ['futureProviderTestDate']);
  assert.equal(report.observations[2].dates.firstRegistration.precision, 'day');
  const output = JSON.stringify(report);
  for (const privateValue of [vin, plate, directory, pin, 'fixture-private'])
    assert.ok(!output.includes(privateValue));
});

test('distinguishes snapshot partitions at one timestamp without exposing an identifier', async (t) => {
  const readings = [0, 10, 20].map((odometer) => ({ vin, plate, odometer }));
  for (const split of [1, 2]) {
    const { directory, pin, lookup } = await fixture(t, [
      readings.slice(0, split),
      readings.slice(split),
    ]);
    const raw = await lookup(vin, consent);
    assert.deepEqual(
      [...new Set(raw.observations.map((row) => row.snapshotOrdinal))],
      [1, 2],
    );
    assert.deepEqual(Object.keys(raw.observations[0]).sort(), [
      'chronologyReviewFlags',
      'firstRegistration',
      'kilometers',
      'measurementClaim',
      'observed',
      'reportedTest',
      'revision',
      'roadEntry',
      'snapshotOrdinal',
      'source',
      'verifiedMeasurement',
    ]);
    const report = localObservationReport(raw);
    const rows = [...report.observations].sort(
      (a, b) => a.kilometers - b.kilometers,
    );
    assert.equal(new Set(rows.map((row) => row.dates.observed.value)).size, 1);
    assert.equal(report.summary.conflictingSnapshots, 1);
    assert.equal(
      rows[0].snapshotOrdinal === rows[1].snapshotOrdinal,
      split === 2,
    );
    assert.equal(
      rows[1].snapshotOrdinal === rows[2].snapshotOrdinal,
      split === 1,
    );
    assert.deepEqual(
      rows.map((row) => row.snapshotConflict),
      [split === 2, true, split === 1],
    );
    const output = JSON.stringify(report);
    for (const privateValue of [vin, plate, directory, pin, 'fixture-private'])
      assert.ok(!output.includes(privateValue));
  }
});

test('empty approved lookup is not an assertion that the vehicle has no history', async (t) => {
  const { lookup } = await fixture(t);
  const report = localObservationReport(
    await lookup('ZZZAB1234X5671235', consent),
  );
  assert.equal(report.status, 'no-supported-observations');
  assert.equal(report.identity, 'not-found');
  assert.deepEqual(report.observations, []);
});

test('refuses malformed roles, dates, flags and promotions without reflecting input', async (t) => {
  const { lookup } = await fixture(t);
  const source = await lookup(vin, consent);
  const mutations = [
    (x) => (x.observations[0].observed.value = vin),
    (x) => (x.observations[0].observed.precision = 'day'),
    (x) => (x.observations[0].observed.kind = 'verified-measurement'),
    (x) => (x.observations[0].verifiedMeasurement = {}),
    (x) => (x.observations[0].chronologyReviewFlags = [plate]),
    (x) => {
      x.observations[1].chronologyReviewFlags = [];
      x.chronologySuspectObservationCount--;
    },
    (x) => {
      x.observations[0].chronologyReviewFlags = ['futureProviderTestDate'];
      x.chronologySuspectObservationCount++;
    },
    (x) => (x.observations[0].kilometers = -1),
    (x) => (x.conflictingSnapshotCount = 0),
    (x) => (x.snapshotCount = 2),
    (x) => (x.observations[0].snapshotOrdinal = 0),
    (x) => (x.observations[0].snapshotOrdinal = 2),
    (x) => (x.observations[0].snapshotOrdinal = 201),
    (x) => (x.observations[1].observed.value = '2020-03-25T10:00:00Z'),
    (x) => (x.schemaVersion = 'unverified-plate-pairs'),
  ];
  for (const mutate of mutations) {
    const copy = structuredClone(source);
    mutate(copy);
    assert.throws(() => localObservationReport(copy), {
      message: 'Unsupported local observation projection.',
    });
  }
});

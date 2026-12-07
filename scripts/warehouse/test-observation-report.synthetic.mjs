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

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'myoto-report-fixture-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'warehouse.sqlite');
  const input = join(directory, 'fixture.json');
  await writeFile(
    input,
    JSON.stringify([
      { vin, plate, odometer: null },
      { vin, plate, odometer: 0, testDate: '2021', measurementDate: '2019-12' },
      { vin, plate, odometer: 23, registrationDate: '2020-01-02' },
    ]),
  );
  const db = openWarehouse(path);
  try {
    await ingest(db, directory, input, {
      source: 'fixture-private-alias',
      revision: 'fixture-private-revision',
      observedAt: '2020-03-24T10:00:00Z',
      format: 'json',
    });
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
    (x) => (x.observations[0].kilometers = -1),
    (x) => (x.conflictingSnapshotCount = 3),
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

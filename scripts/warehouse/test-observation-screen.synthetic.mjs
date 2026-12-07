import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatLocalObservationScreen } from './observation-screen.mjs';

const observed = {
  kind: 'snapshot-observation',
  value: '2026-07-29T18:30:00Z',
  precision: 'timestamp',
};

function row(snapshotOrdinal, kilometers) {
  return {
    snapshotOrdinal,
    kilometers,
    observed,
    reportedTest: {
      kind: 'source-reported-test',
      value: '2026-07',
      precision: 'month',
    },
    firstRegistration: null,
    roadEntry: null,
    measurementClaim: null,
    verifiedMeasurement: null,
    chronologyReviewFlags: [],
    source: 'private-marker',
    revision: 'private-marker',
    plate: 'private-marker',
  };
}

function fixture() {
  return {
    schemaVersion: 'myoto-local-observations/1',
    coverage: 'qualified-observations-only-not-test-history',
    identity: 'qualified-vin-linkage',
    observationCount: 5,
    snapshotCount: 4,
    conflictingSnapshotCount: 1,
    missingOdometerCount: 1,
    unreviewedMeasurementClaimCount: 0,
    chronologySuspectObservationCount: 0,
    verifiedMeasurementCount: 0,
    observations: [
      row(1, 0),
      row(1, 11),
      row(2, null),
      row(3, 1_000_000),
      row(4, 1_000_001),
    ],
  };
}

test('retains evidence and keeps the verified-test panel separate', () => {
  const output = formatLocalObservationScreen(fixture());
  assert.equal((output.match(/צילום [1-4]/g) || []).length, 5);
  assert.match(output, /0 ק״מ \(אפס במקור\)/);
  assert.match(output, /ערך חסר/);
  assert.equal((output.match(/ערך חריג לבדיקה/g) || []).length, 1);
  assert.equal((output.match(/ערכים סותרים באותו צילום/g) || []).length, 2);
  assert.match(output, /תאריך טסט מדווח, לא מועד הקריאה: 2026-07/);
  assert.match(output, /טסטים עם מועד מדידה מאומת\nלא נמצא/);
  assert.doesNotMatch(output, /private-marker/);
});

test('does not present a claim or empty coverage as verified test history', () => {
  const empty = {
    ...fixture(),
    identity: 'not-found',
    observationCount: 0,
    snapshotCount: 0,
    conflictingSnapshotCount: 0,
    missingOdometerCount: 0,
    observations: [],
  };
  assert.match(
    formatLocalObservationScreen(empty),
    /לא נמצאו תצפיות כשירות בחיפוש המקומי הזה/,
  );
  assert.throws(
    () =>
      formatLocalObservationScreen({
        ...fixture(),
        verifiedMeasurementCount: 1,
      }),
    /Unsupported local observation projection/,
  );
});

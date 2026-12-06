import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { historyCoverage } from '../../scripts/warehouse/history.mjs';
import {
  delta,
  ingest,
  openWarehouse,
} from '../../scripts/warehouse/warehouse.mjs';

let dir;
let db;
const source = 'synthetic-register';
const beforeAt = '2026-09-01T00Z';
const afterAt = '2026-11-01T00Z';

const row = (i) => ({
  vin: 'ZZZAB1234X56' + String(70000 + i),
  plate: String(7000000 + i),
  engine: 'ENGINE-A',
  ownerKind: 'private',
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'myoto-history-pairs-'));
  db = openWarehouse(join(dir, 'warehouse.sqlite'));
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

async function ingestPair(before, after) {
  for (const [revision, observedAt, rows] of [
    ['before', beforeAt, before],
    ['after', afterAt, after],
  ]) {
    const path = join(dir, revision + '.json');
    await writeFile(path, JSON.stringify(rows));
    await ingest(db, dir, path, {
      source,
      revision,
      observedAt,
      format: 'json',
    });
  }
}

it('reports separate eligible exposures, genuine registry transitions and conflicts', async () => {
  const before = Array.from({ length: 27 }, (_, i) => row(i));
  before[23].plate = before[24].plate;
  const after = Array.from({ length: 27 }, (_, i) => ({
    ...row(i),
    engine: i < 6 ? 'ENGINE-B' : 'engine a',
    plate: i < 5 ? String(8000000 + i) : row(i).plate,
    ownerKind: i < 5 ? 'company' : 'private',
  }));
  after[21].ownerKind = null;
  after[22].plate = null;
  after[25].engine = null;
  after.push({ ...row(26), engine: 'ENGINE-C' });
  after.push({ vin: null, plate: 'SYNTHETIC-READING', odometer: 0 });
  await ingestPair(before, after);

  const report = historyCoverage(db, 1, 2);
  expect(report).toMatchObject({
    window: {
      earlier: { source, revision: 'before', observedAtEvidence: beforeAt },
      later: {
        source,
        revision: 'after',
        observedAtEvidence: afterAt,
        unresolvedRows: 1,
      },
    },
    linkedIdentityPairs: 27,
    ambiguousPairs: 1,
    comparableIdentityPairs: 26,
    engineSerial: {
      comparable: 25,
      observedChanges: 6,
      fraction: 6 / 25,
      missingFieldPairs: 1,
    },
    registrationPlate: {
      comparable: 23,
      observedChanges: 5,
      fraction: 5 / 23,
      conflictingAssignmentPairs: 2,
      missingFieldPairs: 1,
    },
    ownershipCategory: {
      comparable: 25,
      observedChanges: 5,
      fraction: 5 / 25,
      missingFieldPairs: 1,
    },
    documentedReplacements: { status: 'not-assessed', vehicles: null },
  });
  expect(delta(db, 1, 2)).toMatchObject({
    comparable: 26,
    engineChanges: 6,
    plateChanges: 6,
  });
  expect(JSON.stringify(report)).not.toMatch(/ENGINE-[ABC]|ZZZAB|7000024/);
  expect(() => historyCoverage(db, 2, 1)).toThrow(/ordered snapshots/);
});

it('counts only distinct qualified, independently documented vehicles, regardless of serial change', async () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(i));
  await ingestPair(rows, rows);
  const certificate = (sourceRow) => ({
    kind: 'documented-replacement',
    review: 'verified',
    partKey: 'primary',
    sourceRow,
    documentRef: 'local-synthetic-doc-' + sourceRow,
    eventDate: '2026-10',
  });
  const reviewed = [1, 2, 3, 4, 5].map(certificate);
  const output = historyCoverage(db, 1, 2, [
    ...reviewed,
    { ...reviewed[0], documentRef: 'local-synthetic-duplicate' },
    { ...certificate(6), eventDate: '2026-11' },
    { ...certificate(7), eventDate: '2026' },
    certificate(20),
  ]);
  expect(output.documentedReplacements).toEqual({
    status: 'reviewed-records-supplied',
    vehicles: 5,
    unqualifiedRecords: null,
  });
  expect(output.engineSerial).toMatchObject({
    comparable: 8,
    observedChanges: null,
    fraction: null,
  });
  expect(JSON.stringify(output)).not.toContain('local-synthetic');
  expect(
    historyCoverage(db, 1, 2, [reviewed[0]]).documentedReplacements.vehicles,
  ).toBeNull();
  expect(() =>
    historyCoverage(db, 1, 2, [{ ...reviewed[0], review: 'unverified' }]),
  ).toThrow(/Invalid reviewed replacement record/);
});

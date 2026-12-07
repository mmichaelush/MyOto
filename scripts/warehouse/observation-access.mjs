// Local-only reader for a reviewed, closed warehouse, not a network or CLI API.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { assertOutsideGit } from '../collection-journal.mjs';
import { standardVin } from '../vehicle-identity.mjs';
import {
  normalizedDate,
  observedInstant,
  measurementAfterObservation,
} from './dates.mjs';
import { evaluateChronology } from './quality.mjs';
import { warehouseId, warehouseVersion } from './schema.mjs';

const maximum = 200;
const identifier = /^[a-f0-9]{64}$/;
const alias = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/;
const revisions = /^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,79}$/;
const fixedError = () => new Error('Local observation evidence was refused.');
const tables = [
  'vehicle',
  'vehicle_state',
  'evidence',
  'snapshot',
  'snapshot_part',
];

const query = `
  SELECT DISTINCT snap.id AS snapshot, snap.source, snap.revision,
  coalesce(snap.observed_evidence, snap.observed) AS observedAt,
  state.odometer, state.test_date AS testDate,
  state.registration_date AS registrationDate,
  state.road_start_date AS roadStartDate,
  state.measurement_date AS measurementDate
  FROM main.vehicle v
  JOIN main.vehicle_state state ON state.vehicle=v.id
  JOIN main.evidence e ON e.state=state.id
  JOIN main.snapshot snap ON snap.id=e.snapshot AND snap.parts_sealed=1
  JOIN main.snapshot_part p ON p.snapshot=e.snapshot AND p.part_number=e.part_number
  WHERE v.vin=? AND v.identity_kind='standard-vin' AND v.identity_value=v.vin
  ORDER BY snap.observed, snap.id, state.odometer, state.test_date,
  state.registration_date, state.road_start_date, state.measurement_date
  LIMIT ?
`;

async function exists(path) {
  try {
    return await lstat(path, { bigint: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function fileState(path) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    if (await exists(path + suffix)) throw fixedError();
  }
  const stat = await exists(path);
  if (!stat?.isFile()) throw fixedError();
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
}

async function approvedFile(directory, pin) {
  if (typeof pin !== 'string' || !identifier.test(pin)) throw fixedError();
  const root = await realpath(directory);
  assertOutsideGit(root);
  const path = join(root, 'warehouse.sqlite');
  const state = await fileState(path);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex') !== pin || (await fileState(path)) !== state)
    throw fixedError();
  return { path, state };
}

function assertSchema(db) {
  if (
    db.prepare('PRAGMA application_id').get().application_id !== warehouseId ||
    db.prepare('PRAGMA user_version').get().user_version !== warehouseVersion
  )
    throw fixedError();
  const list = db.prepare('PRAGMA table_list').all();
  if (
    tables.some(
      (name) =>
        !list.some(
          (t) =>
            t.schema === 'main' &&
            t.name === name &&
            t.type === 'table' &&
            t.strict === 1,
        ),
    )
  )
    throw fixedError();
}

function stamp(kind, value) {
  if (value === null) return null;
  normalizedDate(value);
  return {
    kind,
    value,
    precision: value.includes('T')
      ? 'timestamp'
      : value.length === 4
        ? 'year'
        : value.length === 7
          ? 'month'
          : 'day',
  };
}

function project(rows) {
  const byWindow = new Map();
  const observations = rows.map((row) => {
    if (!alias.test(row.source) || !revisions.test(row.revision))
      throw fixedError();
    observedInstant(row.observedAt);
    if (measurementAfterObservation(row.measurementDate, row.observedAt))
      throw fixedError();
    if (
      row.odometer !== null &&
      (!Number.isSafeInteger(row.odometer) || row.odometer < 0)
    )
      throw fixedError();
    if (!byWindow.has(row.snapshot))
      byWindow.set(row.snapshot, {
        ordinal: byWindow.size + 1,
        readings: new Set(),
      });
    const window = byWindow.get(row.snapshot);
    if (row.odometer !== null) window.readings.add(row.odometer);
    return {
      snapshotOrdinal: window.ordinal,
      source: row.source,
      revision: row.revision,
      observed: stamp('snapshot-observation', row.observedAt),
      reportedTest: stamp('source-reported-test', row.testDate),
      firstRegistration: stamp(
        'source-first-registration',
        row.registrationDate,
      ),
      roadEntry: stamp('source-first-road-entry', row.roadStartDate),
      // Canonical intake preserves an explicit field. It does not itself
      // certify the source-to-measurement link for an individual reading.
      measurementClaim: stamp(
        'explicit-measurement-field-unreviewed',
        row.measurementDate,
      ),
      verifiedMeasurement: null,
      chronologyReviewFlags: evaluateChronology(row, row.observedAt).codes,
      kilometers: row.odometer,
    };
  });
  return {
    schemaVersion: 'myoto-local-observations/1',
    identity: rows.length ? 'qualified-vin-linkage' : 'not-found',
    observationCount: rows.length,
    snapshotCount: byWindow.size,
    conflictingSnapshotCount: [...byWindow.values()].filter(
      ({ readings }) => readings.size > 1,
    ).length,
    missingOdometerCount: observations.filter((o) => o.kilometers === null)
      .length,
    unreviewedMeasurementClaimCount: observations.filter(
      (o) => o.measurementClaim,
    ).length,
    verifiedMeasurementCount: 0,
    chronologySuspectObservationCount: observations.filter(
      (o) => o.chronologyReviewFlags.length,
    ).length,
    coverage: 'qualified-observations-only-not-test-history',
    observations,
  };
}

export async function openLocalObservations(directory, approvedSha256) {
  try {
    const { path, state } = await approvedFile(directory, approvedSha256);
    const url = pathToFileURL(path);
    url.search = 'mode=ro&immutable=1';
    const db = new DatabaseSync(url, { readOnly: true, allowExtension: false });
    // This handle lives only for a single lookup. Do not serve it or write to it.
    try {
      db.exec(
        'PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY',
      );
      assertSchema(db);
      db.prepare(query);
    } finally {
      db.close();
    }
    if ((await fileState(path)) !== state) throw fixedError();
    return async (vin, options = {}) => {
      try {
        if (options.localConsent !== true || !standardVin(vin))
          throw fixedError();
        if ((await fileState(path)) !== state) throw fixedError();
        const db = new DatabaseSync(url, {
          readOnly: true,
          allowExtension: false,
        });
        try {
          db.exec(
            'PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY',
          );
          assertSchema(db);
          const rows = db.prepare(query).all(standardVin(vin), maximum + 1);
          if (rows.length > maximum || (await fileState(path)) !== state)
            throw fixedError();
          return project(rows);
        } finally {
          db.close();
        }
      } catch {
        throw fixedError();
      }
    };
  } catch {
    throw fixedError();
  }
}

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, rm, rmdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readRows } from './read.mjs';
import { openSchema } from './schema.mjs';

function hash() {
  return createHash('sha256');
}

function normalize(row) {
  if (
    !row ||
    typeof row !== 'object' ||
    Array.isArray(row) ||
    !Object.hasOwn(row, 'vin')
  )
    throw new Error('Expected a record object');
  const text = (key) => {
    const value = row[key];
    if (value == null || value === '') return null;
    if (typeof value !== 'string' && !Number.isSafeInteger(value))
      throw new Error('Invalid field type');
    return String(value).trim() || null;
  };
  const vin = text('vin')?.toUpperCase();
  if (!vin || !/^[A-Z0-9-]{5,40}$/.test(vin)) return null;
  const distance = text('odometer');
  const odometer = distance === null ? null : Number(distance);
  if (
    distance !== null &&
    (!/^\d+$/.test(distance) || !Number.isSafeInteger(odometer))
  )
    throw new Error('Invalid odometer');
  const testDate = text('testDate');
  if (testDate !== null && !Number.isFinite(Date.parse(testDate)))
    throw new Error('Invalid test date');
  return {
    vin,
    plate: text('plate'),
    odometer,
    testDate,
    engine: text('engine'),
    ownerKind: text('ownerKind'),
    maker: text('maker'),
    model: text('model'),
    engineModel: text('engineModel'),
  };
}

export function openWarehouse(path) {
  const db = new DatabaseSync(path);
  try {
    openSchema(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function ingest(db, privateDirectory, input, descriptor) {
  const {
    source,
    revision,
    license = null,
    format,
    observedAt,
    expectedSha256,
  } = descriptor;
  if (
    ![source, revision, observedAt].every(
      (value) => typeof value === 'string' && value.trim(),
    ) ||
    !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(observedAt) ||
    !Number.isFinite(Date.parse(observedAt)) ||
    (expectedSha256 !== undefined && !/^[a-f0-9]{64}$/i.test(expectedSha256)) ||
    (license !== null && typeof license !== 'string') ||
    !['csv', 'json', 'jsonl', 'sqlite', 'parquet'].includes(format)
  )
    throw new Error('Invalid snapshot descriptor');
  const observed = new Date(observedAt).toISOString();
  const info = await stat(input);
  if (!info.isFile()) throw new Error('Expected a source file');
  if (format === 'sqlite') {
    const wal = await stat(input + '-wal').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (wal?.size)
      throw new Error('Use a completed standalone SQLite snapshot');
  }

  // Both the raw bytes and the adapter read from the same stable private copy.
  const staging = await mkdtemp(join(privateDirectory, '.ingest-'));
  try {
    const file = join(staging, 'source');
    await copyFile(input, file);
    const after = await stat(input);
    if (info.size !== after.size || info.mtimeMs !== after.mtimeMs)
      throw new Error('Source changed while staging');
    const digest = hash();
    let bytes = 0;
    for await (const chunk of createReadStream(file)) {
      digest.update(chunk);
      bytes += chunk.length;
    }
    const sha = digest.digest('hex');
    if (expectedSha256 !== undefined && sha !== expectedSha256.toLowerCase())
      throw new Error('Source checksum failed');

    db.exec('BEGIN IMMEDIATE');
    try {
      const seen = db
        .prepare(
          'SELECT sha, format, license FROM snapshot WHERE source=? AND revision=? AND observed=?',
        )
        .get(source, revision, observed);
      if (
        seen &&
        (seen.sha !== sha || seen.format !== format || seen.license !== license)
      )
        throw new Error('Snapshot provenance conflicts with a previous import');
      if (seen) {
        db.exec('COMMIT');
        return { status: 'unchanged' };
      }
      const added = db
        .prepare('INSERT INTO raw_object VALUES (?, ?) ON CONFLICT DO NOTHING')
        .run(sha, bytes);
      if (added.changes) {
        const putChunk = db.prepare('INSERT INTO raw_chunk VALUES (?, ?, ?)');
        let part = 0;
        for await (const chunk of createReadStream(file, {
          highWaterMark: 1024 * 1024,
        })) {
          putChunk.run(sha, ++part, chunk);
        }
      }
      const snapshot = db
        .prepare(
          'INSERT INTO snapshot(source,revision,observed,license,format,sha) VALUES (?,?,?,?,?,?)',
        )
        .run(source, revision, observed, license, format, sha).lastInsertRowid;
      const putVehicle = db.prepare(
        'INSERT INTO vehicle(vin) VALUES (?) ON CONFLICT DO NOTHING',
      );
      const getVehicle = db.prepare('SELECT id FROM vehicle WHERE vin=?');
      const putState = db.prepare(`
        INSERT INTO vehicle_state(vehicle,digest,plate,odometer,test_date,engine,owner_kind,maker,model,engine_model)
        VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING
      `);
      const getState = db.prepare(
        'SELECT id FROM vehicle_state WHERE vehicle=? AND digest=?',
      );
      const putEvidence = db.prepare('INSERT INTO evidence VALUES (?,?,?)');
      let rows = 0;
      let unresolved = 0;
      for await (const raw of readRows(file, format, observed)) {
        rows++;
        const record = normalize(raw);
        if (!record) {
          unresolved++;
          continue;
        }
        const { vin, ...state } = record;
        putVehicle.run(vin);
        const { id: vehicle } = getVehicle.get(vin);
        const fingerprint = hash().update(JSON.stringify(state)).digest('hex');
        putState.run(vehicle, fingerprint, ...Object.values(state));
        putEvidence.run(snapshot, rows, getState.get(vehicle, fingerprint).id);
      }
      db.prepare(
        'UPDATE snapshot SET input_rows=?, unresolved=? WHERE id=?',
      ).run(rows, unresolved, snapshot);
      db.exec('COMMIT');
      return { status: 'imported', rows, unresolved };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    // Only remove the generated input copy and its now-empty staging directory.
    await rm(join(staging, 'source'), { force: true });
    await rmdir(staging);
  }
}

export function coverage(db) {
  return db
    .prepare(
      `
    WITH observations AS (
      SELECT e.snapshot, s.vehicle, count(*) rows, count(DISTINCT s.id) states,
        max(s.odometer IS NOT NULL) has_odometer, max(s.engine IS NOT NULL) has_engine
      FROM evidence e JOIN vehicle_state s ON e.state=s.id GROUP BY e.snapshot,s.vehicle
    )
    SELECT p.id, p.source, p.revision, p.observed, p.input_rows AS inputRows, p.unresolved,
      count(o.vehicle) AS vehicles, coalesce(sum(o.has_odometer),0) AS odometerVehicles,
      coalesce(sum(o.has_engine),0) AS engineVehicles,
      count(CASE WHEN o.states > 1 THEN 1 END) AS conflictingVehicles,
      coalesce(sum(o.rows - o.states),0) AS duplicateRows
    FROM snapshot p LEFT JOIN observations o ON p.id=o.snapshot
    GROUP BY p.id ORDER BY p.observed, p.source, p.revision
  `,
    )
    .all();
}

export function delta(db, from, to) {
  const snapshot = db.prepare(
    'SELECT source, observed FROM snapshot WHERE id=?',
  );
  const previous = snapshot.get(from);
  const next = snapshot.get(to);
  if (
    !previous ||
    !next ||
    previous.source !== next.source ||
    previous.observed >= next.observed
  )
    throw new Error('Expected ordered snapshots of the same source');
  return db
    .prepare(
      `
    WITH a AS (
      SELECT s.vehicle, min(s.id) state, count(DISTINCT s.id) variants
      FROM evidence e JOIN vehicle_state s ON s.id=e.state WHERE e.snapshot=? GROUP BY s.vehicle
    ), b AS (
      SELECT s.vehicle, min(s.id) state, count(DISTINCT s.id) variants
      FROM evidence e JOIN vehicle_state s ON s.id=e.state WHERE e.snapshot=? GROUP BY s.vehicle
    )
    SELECT count(*) AS comparable,
      count(CASE WHEN a.state <> b.state THEN 1 END) AS changed,
      count(CASE WHEN s1.plate IS NOT NULL AND s2.plate IS NOT NULL AND s1.plate <> s2.plate THEN 1 END) AS plateChanges,
      count(CASE WHEN s1.engine IS NOT NULL AND s2.engine IS NOT NULL AND s1.engine <> s2.engine THEN 1 END) AS engineChanges
    FROM a JOIN b USING(vehicle) JOIN vehicle_state s1 ON s1.id=a.state
      JOIN vehicle_state s2 ON s2.id=b.state WHERE a.variants=1 AND b.variants=1
  `,
    )
    .get(from, to);
}

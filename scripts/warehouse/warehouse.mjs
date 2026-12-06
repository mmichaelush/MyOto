import { observedInstant } from './dates.mjs';
import { qualifyColumns, remapColumns } from './fields.mjs';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, rm, rmdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readRows } from './read.mjs';
import { openSchema } from './schema.mjs';
import {
  comparableState,
  normalize,
  qualifyIdentityPolicy,
  registerComparisons,
} from './normalize.mjs';

function hash() {
  return createHash('sha256');
}

export function openWarehouse(path) {
  const db = new DatabaseSync(path);
  try {
    openSchema(db);
    registerComparisons(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function ingest(db, privateDirectory, input, descriptor) {
  return ingestParts(
    db,
    privateDirectory,
    [
      {
        key: 'primary',
        path: input,
        format: descriptor.format,
        expectedSha256: descriptor.expectedSha256,
        columns: descriptor.columns,
      },
    ],
    descriptor,
  );
}

async function stagePart(folder, { path, format, expectedSha256 }) {
  const info = await stat(path);
  if (!info.isFile()) throw new Error('Expected a source file');
  if (format === 'sqlite') {
    const wal = await stat(path + '-wal').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (wal?.size)
      throw new Error('Use a completed standalone SQLite snapshot');
  }
  const file = join(folder, 'source');
  await copyFile(path, file);
  const after = await stat(path);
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
  return { file, sha, bytes };
}

export async function ingestParts(db, privateDirectory, parts, descriptor) {
  const { source, revision, license = null, observedAt } = descriptor;
  const identityPolicy = qualifyIdentityPolicy(descriptor.identityPolicy);
  if (
    ![source, revision, observedAt].every(
      (value) => typeof value === 'string' && value.trim(),
    ) ||
    !observedAt.includes('T') ||
    (license !== null && typeof license !== 'string')
  )
    throw new Error('Invalid snapshot descriptor');
  const observed = observedInstant(observedAt);
  const keys = new Set();
  if (!parts.length) throw new Error('Expected at least one source part');
  for (const { key, path, format, expectedSha256 } of parts) {
    if (
      typeof key !== 'string' ||
      !key.trim() ||
      keys.has(key) ||
      typeof path !== 'string' ||
      !path ||
      !['csv', 'json', 'jsonl', 'sqlite', 'parquet'].includes(format) ||
      (expectedSha256 !== undefined && !/^[a-f0-9]{64}$/i.test(expectedSha256))
    )
      throw new Error('Invalid source part descriptor');
    keys.add(key);
  }

  const staging = [];
  try {
    const prepared = [];
    for (const part of parts) {
      const folder = await mkdtemp(join(privateDirectory, '.ingest-'));
      staging.push(folder);
      prepared.push({
        ...part,
        ...(await stagePart(folder, part)),
        columns: qualifyColumns(part.columns),
      });
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = await loadSnapshot(
        db,
        observed,
        source,
        revision,
        license,
        prepared,
        observedAt,
        identityPolicy,
      );
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    for (const folder of staging) {
      // Only remove our generated copy and the now-empty staging directory.
      await rm(join(folder, 'source'), { force: true });
      await rmdir(folder);
    }
  }
}

async function loadSnapshot(
  db,
  observed,
  source,
  revision,
  license,
  parts,
  observedAt,
  identityPolicy,
) {
  const policy = identityPolicy ? JSON.stringify(identityPolicy) : null;
  const previous = db
    .prepare(
      'SELECT id, license, identity_policy, observed_evidence FROM snapshot WHERE source=? AND revision=? AND observed=?',
    )
    .get(source, revision, observed);
  if (previous) {
    const saved = db
      .prepare(
        'SELECT part_key, format, sha, columns FROM snapshot_part WHERE snapshot=? ORDER BY part_number',
      )
      .all(previous.id);
    if (
      previous.license !== license ||
      previous.identity_policy !== policy ||
      (previous.observed_evidence !== null &&
        previous.observed_evidence !== observedAt) ||
      saved.length !== parts.length ||
      saved.some(
        (part, index) =>
          part.part_key !== parts[index].key ||
          part.format !== parts[index].format ||
          part.sha !== parts[index].sha ||
          part.columns !== JSON.stringify(parts[index].columns),
      )
    )
      throw new Error('Snapshot provenance conflicts with a previous import');
    return { status: 'unchanged' };
  }

  const putObject = db.prepare(
    'INSERT INTO raw_object VALUES (?, ?) ON CONFLICT DO NOTHING',
  );
  const putChunk = db.prepare('INSERT INTO raw_chunk VALUES (?, ?, ?)');
  for (const { sha, bytes, file } of parts) {
    if (!putObject.run(sha, bytes).changes) continue;
    let part = 0;
    for await (const chunk of createReadStream(file, {
      highWaterMark: 1024 * 1024,
    }))
      putChunk.run(sha, ++part, chunk);
  }
  const { lastInsertRowid: id } = db
    .prepare(
      'INSERT INTO snapshot(source,revision,observed,license,format,sha,identity_policy,observed_evidence) VALUES (?,?,?,?,?,?,?,?)',
    )
    .run(
      source,
      revision,
      observed,
      license,
      parts[0].format,
      parts[0].sha,
      policy,
      observedAt,
    );
  const putPart = db.prepare(
    'INSERT INTO snapshot_part(snapshot,part_number,part_key,format,sha,columns) VALUES (?,?,?,?,?,?)',
  );
  const putVehicle = db.prepare(
    'INSERT INTO vehicle(vin,identity_kind,identity_scope,identity_value) VALUES (?,?,?,?) ON CONFLICT DO NOTHING',
  );
  const getVehicle = db.prepare('SELECT id FROM vehicle WHERE vin=?');
  const putState = db.prepare(`
      INSERT INTO vehicle_state(vehicle,digest,plate,odometer,test_date,engine,owner_kind,maker,model,engine_model,
                                  registration_date,road_start_date,measurement_date)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING
    `);
  const getState = db.prepare(
    'SELECT id FROM vehicle_state WHERE vehicle=? AND digest=?',
  );
  const putEvidence = db.prepare('INSERT INTO evidence VALUES (?,?,?,?,?)');
  const putUnresolved = db.prepare(
    'INSERT INTO unresolved_observation VALUES (?,?,?,?,?,?)',
  );
  let rows = 0;
  let unresolved = 0;
  for (const [index, part] of parts.entries()) {
    const partNumber = index + 1;
    putPart.run(
      id,
      partNumber,
      part.key,
      part.format,
      part.sha,
      JSON.stringify(part.columns),
    );
    let sourceRow = 0;
    for await (const raw of readRows(
      part.file,
      part.format,
      observed,
      part.columns,
    )) {
      rows++;
      sourceRow++;
      const { identity, identityHint, chassisHint, state } = normalize(
        part.format === 'parquet' ? raw : remapColumns(raw, part.columns),
        observedAt,
        source,
        identityPolicy,
      );
      if (!identity) {
        unresolved++;
        putUnresolved.run(
          id,
          rows,
          partNumber,
          sourceRow,
          identityHint || chassisHint ? 'invalid-vin' : 'missing-vin',
          JSON.stringify({ identityHint, chassisHint, ...state }),
        );
        continue;
      }
      putVehicle.run(
        identity.key,
        identity.kind,
        identity.scope,
        identity.value,
      );
      const { id: vehicle } = getVehicle.get(identity.key);
      const { registrationDate, roadStartDate, measurementDate, ...legacy } =
        state;
      const fingerprint = hash()
        .update(
          JSON.stringify(
            registrationDate || roadStartDate || measurementDate
              ? state
              : legacy,
          ),
        )
        .digest('hex');
      putState.run(vehicle, fingerprint, ...Object.values(state));
      putEvidence.run(
        id,
        rows,
        partNumber,
        sourceRow,
        getState.get(vehicle, fingerprint).id,
      );
    }
  }
  db.prepare(
    'UPDATE snapshot SET input_rows=?, unresolved=?, parts_sealed=1 WHERE id=?',
  ).run(rows, unresolved, id);
  return { status: 'imported', rows, unresolved };
}

export function coverage(db) {
  return db
    .prepare(
      `
    WITH observations AS (
      SELECT e.snapshot, s.vehicle, count(*) rows, count(DISTINCT ${comparableState}) states, count(DISTINCT s.id) exact_states,
        max(s.odometer IS NOT NULL) has_odometer, max(s.engine IS NOT NULL) has_engine
      FROM evidence e JOIN vehicle_state s ON e.state=s.id GROUP BY e.snapshot,s.vehicle
    )
    SELECT p.id, p.source, p.revision, p.observed, p.observed_evidence AS observedAtEvidence, input_rows AS inputRows, unresolved AS unresolvedRows, p.input_rows AS inputRows, p.unresolved,
      (SELECT count(*) FROM unresolved_observation u WHERE u.snapshot = p.id) AS unresolvedNormalized,
      count(o.vehicle) AS vehicles, coalesce(sum(o.has_odometer),0) AS odometerVehicles,
      coalesce(sum(o.has_engine),0) AS engineVehicles,
      count(CASE WHEN o.states > 1 THEN 1 END) AS conflictingVehicles,
      coalesce(sum(o.rows - o.exact_states),0) AS duplicateRows
    FROM snapshot p LEFT JOIN observations o ON p.id=o.snapshot
    GROUP BY p.id ORDER BY p.observed, p.source, p.revision
  `,
    )
    .all();
}

export const comparisonCtes = `
  WITH normalized AS (
    SELECT e.snapshot, s.vehicle, ${comparableState} AS signature,
      comparison_plate(s.plate) AS plate, comparison_engine(s.engine) AS engine,
      nullif(trim(s.owner_kind),'') AS owner_kind
    FROM evidence e JOIN vehicle_state s ON e.state=s.id
    WHERE e.snapshot IN (:from,:to)
  ), grouped AS (
    SELECT snapshot, vehicle, min(signature) signature, count(DISTINCT signature) variants,
      min(plate) plate, min(engine) engine, min(owner_kind) owner_kind
    FROM normalized GROUP BY snapshot, vehicle
  ), conflicting_plate AS (
    SELECT snapshot, plate FROM normalized WHERE plate IS NOT NULL
    GROUP BY snapshot, plate HAVING count(DISTINCT vehicle) > 1
  ), matched AS (
    SELECT a.vehicle, a.variants AS from_variants, b.variants AS to_variants,
      a.signature AS from_signature, b.signature AS to_signature,
      a.plate AS from_plate, b.plate AS to_plate, a.engine AS from_engine, b.engine AS to_engine,
      a.owner_kind AS from_owner, b.owner_kind AS to_owner,
      (x.plate IS NOT NULL OR y.plate IS NOT NULL) ambiguous_plate
    FROM grouped a JOIN grouped b USING(vehicle)
    LEFT JOIN conflicting_plate x ON x.snapshot=a.snapshot AND x.plate=a.plate
    LEFT JOIN conflicting_plate y ON y.snapshot=b.snapshot AND y.plate=b.plate
    WHERE a.snapshot=:from AND b.snapshot=:to
  )
`;

export function comparePair(db, from, to) {
  const snapshot = db.prepare(`
    SELECT id, source, revision, observed AS observedAt, observed_evidence AS observedAtEvidence, input_rows AS inputRows, unresolved AS unresolvedRows
    FROM snapshot WHERE id=? AND parts_sealed=1
  `);
  const earlier = snapshot.get(from);
  const later = snapshot.get(to);
  if (
    !earlier ||
    !later ||
    earlier.source !== later.source ||
    earlier.observedAt >= later.observedAt
  )
    throw new Error('Expected ordered snapshots of the same source');
  const counts = db
    .prepare(
      `
    ${comparisonCtes}, resolved AS (
      SELECT * FROM matched WHERE from_variants=1 AND to_variants=1
    )
    SELECT (SELECT count(*) FROM matched) AS linkedIdentityPairs,
      (SELECT count(*) FROM matched WHERE from_variants<>1 OR to_variants<>1) AS ambiguousPairs,
      count(*) AS comparable,
      count(CASE WHEN from_signature <> to_signature THEN 1 END) AS changed,
      count(CASE WHEN from_engine IS NOT NULL AND to_engine IS NOT NULL THEN 1 END) AS engineComparable,
      count(CASE WHEN from_engine <> to_engine THEN 1 END) AS engineChanges,
      count(CASE WHEN from_plate IS NOT NULL AND to_plate IS NOT NULL AND NOT ambiguous_plate THEN 1 END) AS plateComparable,
      count(CASE WHEN from_plate IS NOT NULL AND to_plate IS NOT NULL AND ambiguous_plate THEN 1 END) AS conflictingPlatePairs,
      count(CASE WHEN from_plate <> to_plate AND NOT ambiguous_plate THEN 1 END) AS plateChanges,
      count(CASE WHEN from_plate <> to_plate THEN 1 END) AS legacyPlateChanges,
      count(CASE WHEN from_owner IS NOT NULL AND to_owner IS NOT NULL THEN 1 END) AS ownerComparable,
      count(CASE WHEN from_owner <> to_owner THEN 1 END) AS ownerChanges
    FROM resolved
  `,
    )
    .get({ from, to });
  return { window: { earlier, later }, counts };
}

export function delta(db, from, to) {
  const {
    counts: { comparable, changed, legacyPlateChanges, engineChanges },
  } = comparePair(db, from, to);
  return {
    comparable,
    changed,
    plateChanges: legacyPlateChanges,
    engineChanges,
  };
}

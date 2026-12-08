import { chronologyQuality } from '../../scripts/warehouse/quality.mjs';
import { standardVin } from '../../scripts/vehicle-identity.mjs';
import { verifiedEngineRows } from '../../scripts/diff-vehicle-observations.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  backupSealedWarehouse,
  backupWarehouse,
  restoreWarehouse,
} from '../../scripts/warehouse/backup.mjs';
import {
  coverage,
  delta,
  ingest,
  ingestParts,
  openWarehouse,
} from '../../scripts/warehouse/warehouse.mjs';

let dir;
let db;
const observedAt = '2026-10-01T00:00:00Z';
const descriptor = {
  source: 'synthetic',
  revision: 'first',
  observedAt,
  format: 'json',
};
const fixtureRestoreCapacity = {
  inspectCapacity: async () => ({
    blocks: 10000n,
    bsize: 4096n,
    bavail: 9000n,
  }),
};

const row = {
  vin: 'ZZZAB1234X5678901',
  plate: 'SYNTHETIC-PLATE1',
  odometer: 100,
  engine: 'SYNTHETIC-MOTOR1',
};

async function fixture(name, contents) {
  const path = join(dir, name);
  await writeFile(path, contents);
  return path;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'myoto-warehouse-'));
  db = openWarehouse(join(dir, 'warehouse.sqlite'));
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe('local warehouse', () => {
  it('archives original bytes and deduplicates normalized states, retaining evidence', async () => {
    const payload = JSON.stringify([
      row,
      row,
      { vin: null, plate: 'SYNTHETIC-PLATE1' },
    ]);
    const input = await fixture('one.json', payload);
    expect(await ingest(db, dir, input, descriptor)).toEqual({
      status: 'imported',
      rows: 3,
      unresolved: 1,
    });
    expect(await ingest(db, dir, input, descriptor)).toEqual({
      status: 'unchanged',
    });
    expect(coverage(db)[0]).toMatchObject({
      vehicles: 1,
      odometerVehicles: 1,
      duplicateRows: 1,
      unresolved: 1,
    });
    expect(db.prepare('SELECT count(*) AS n FROM vehicle_state').get().n).toBe(
      1,
    );
    const raw = db
      .prepare('SELECT sha, bytes FROM raw_chunk ORDER BY part')
      .all();
    expect(Buffer.concat(raw.map((chunk) => chunk.bytes)).toString()).toBe(
      payload,
    );
    expect(raw[0].sha).toBe(createHash('sha256').update(payload).digest('hex'));
    expect(() => db.exec('DELETE FROM raw_chunk')).toThrow(/immutable/);
    expect(() =>
      db.exec(
        'INSERT INTO raw_chunk SELECT sha, part + 1, bytes FROM raw_chunk',
      ),
    ).toThrow(/sealed/);
    expect(() => db.exec('UPDATE snapshot SET source = source')).toThrow(
      /immutable/,
    );
    const different = await fixture(
      'different.json',
      JSON.stringify([{ ...row, odometer: 125 }]),
    );
    await expect(ingest(db, dir, different, descriptor)).rejects.toThrow(
      /provenance conflicts/,
    );
    expect(coverage(db)).toHaveLength(1);
  });

  it('preserves plate aliases by VIN and excludes conflicting comparisons without discarding observations', async () => {
    const before = await fixture(
      'one.json',
      JSON.stringify([row, { ...row, vin: 'ZZZAB1234X5678902' }]),
    );
    const after = await fixture(
      'two.json',
      JSON.stringify([
        { ...row, plate: 'SYNTHETIC-PLATE2', engine: 'SYNTHETIC-MOTOR2' },
        { ...row, vin: 'ZZZAB1234X5678902', odometer: 125 },
        { ...row, vin: 'ZZZAB1234X5678902', odometer: 150 },
      ]),
    );
    await ingest(db, dir, before, descriptor);
    await ingest(db, dir, after, {
      ...descriptor,
      revision: 'second',
      observedAt: '2026-11-01T00:00:00Z',
    });
    expect(coverage(db)[1].conflictingVehicles).toBe(1);
    expect(delta(db, 1, 2)).toEqual({
      comparable: 1,
      changed: 1,
      plateChanges: 1,
      engineChanges: 1,
    });
    expect(
      db.prepare('SELECT count(*) n FROM plate_history WHERE vehicle=1').get()
        .n,
    ).toBe(2);
  });

  it('rolls back the whole invalid capture and supports escaped multiline CSV and JSONL', async () => {
    const bad = await fixture(
      'bad.csv',
      'vin,odometer\nZZZAB1234X5678901,125\nZZZAB1234X5678902,oops',
    );
    await expect(
      ingest(db, dir, bad, { ...descriptor, format: 'csv' }),
    ).rejects.toThrow('Invalid odometer');
    expect(db.prepare('SELECT count(*) n FROM raw_object').get().n).toBe(0);
    expect(coverage(db)).toEqual([]);
    const csv = await fixture(
      'sample.csv',
      '\uFEFFvin,odometer,model\r\nZZZAB1234X5678901,125,"test,""model""\r\nmore"',
    );
    await ingest(db, dir, csv, { ...descriptor, format: 'csv' });
    expect(db.prepare('SELECT model FROM vehicle_state').get().model).toBe(
      'test,"model"\r\nmore',
    );
    const jsonl = await fixture('sample.jsonl', JSON.stringify(row) + '\n');
    await ingest(db, dir, jsonl, {
      ...descriptor,
      revision: 'second',
      format: 'jsonl',
    });
    expect(coverage(db)).toHaveLength(2);
  });

  it('reads a completed existing SQLite capture format and restores authenticated bytes', async () => {
    const sqlite = join(dir, 'capture.sqlite');
    const capture = new DatabaseSync(sqlite);
    capture.exec(
      'CREATE TABLE capture(observedAt TEXT); CREATE TABLE observations(vin,plate,odometer,testDate,engine,maker,model,engineModel);',
    );
    capture.prepare('INSERT INTO capture VALUES (?)').run(observedAt);
    capture
      .prepare('INSERT INTO observations(vin,plate,odometer) VALUES (?,?,?)')
      .run(row.vin, row.plate, row.odometer);
    capture.close();
    await ingest(db, dir, sqlite, { ...descriptor, format: 'sqlite' });

    const encrypted = join(dir, 'backup.myotobak');
    const restored = join(dir, 'restored.sqlite');
    const example = 'synthetic passphrase for backup test';
    await backupWarehouse(db, dir, encrypted, example);
    await expect(
      restoreWarehouse(
        dir,
        encrypted,
        restored,
        'wrong phrase',
        fixtureRestoreCapacity,
      ),
    ).rejects.toThrow();
    await restoreWarehouse(
      dir,
      encrypted,
      restored,
      example,
      fixtureRestoreCapacity,
    );
    await expect(
      restoreWarehouse(dir, encrypted, restored, example),
    ).rejects.toThrow();
    const copy = openWarehouse(restored);
    try {
      expect(coverage(copy)).toEqual(coverage(db));
      const bytes = copy
        .prepare('SELECT bytes FROM raw_chunk ORDER BY part')
        .all();
      expect(Buffer.concat(bytes.map((chunk) => chunk.bytes))).toEqual(
        await readFile(sqlite),
      );
    } finally {
      copy.close();
    }
  });
  it.skipIf(!process.env.MYOTO_DUCKDB)(
    'reads direct Parquet bytes and round-trips the archived source',
    async () => {
      const file = join(dir, 'capture.parquet');
      execFileSync(
        process.env.MYOTO_DUCKDB,
        [
          '-no-init',
          '-no-stdin',
          '-bail',
          '-c',
          `COPY (
        SELECT 'ZZZAB1234X5678901' AS registry_key, '000TEST1' AS vehicle_number, 0 AS odometer,
          DATE '2026-08-02' AS "testDate", 'unused' AS unrelated
      ) TO 'capture.parquet' (FORMAT PARQUET)`,
        ],
        { cwd: dir, stdio: 'ignore' },
      );
      const original = await readFile(file);
      const options = {
        ...descriptor,
        format: 'parquet',
        columns: {
          vin: 'registry_key',
          plate: 'vehicle_number',
          odometer: 'odometer',
          testDate: 'testDate',
        },
        expectedSha256: createHash('sha256').update(original).digest('hex'),
      };
      expect(await ingest(db, dir, file, options)).toEqual({
        status: 'imported',
        rows: 1,
        unresolved: 0,
      });
      expect(await ingest(db, dir, file, options)).toEqual({
        status: 'unchanged',
      });
      expect(
        db
          .prepare('SELECT plate, odometer, test_date FROM vehicle_state')
          .get(),
      ).toMatchObject({
        plate: '000TEST1',
        odometer: 0,
        test_date: '2026-08-02',
      });
      const archived = db
        .prepare('SELECT bytes FROM raw_chunk ORDER BY part')
        .all();
      expect(Buffer.concat(archived.map((chunk) => chunk.bytes))).toEqual(
        original,
      );

      execFileSync(
        process.env.MYOTO_DUCKDB,
        [
          '-no-init',
          '-no-stdin',
          '-bail',
          '-c',
          "COPY (SELECT 1 AS unknown WHERE FALSE) TO 'invalid.parquet' (FORMAT PARQUET)",
        ],
        { cwd: dir, stdio: 'ignore' },
      );
      await expect(
        ingest(db, dir, join(dir, 'invalid.parquet'), {
          ...options,
          revision: 'invalid',
          columns: undefined,
          expectedSha256: undefined,
        }),
      ).rejects.toThrow(/missing canonical identity fields/);
      expect(coverage(db)).toHaveLength(1);
    },
    15000,
  );
  it('rejects a backup whose archived bytes no longer match the source checksum', async () => {
    const input = await fixture('one.json', JSON.stringify([row]));
    await ingest(db, dir, input, descriptor);
    // Simulate source-page corruption after bypassing application immutability.
    db.exec(
      "DROP TRIGGER raw_chunk_no_update; UPDATE raw_chunk SET bytes = X'00'",
    );
    const encrypted = join(dir, 'altered.myotobak');
    const restore = join(dir, 'restored.sqlite');
    await backupWarehouse(db, dir, encrypted, 'synthetic passphrase');
    await expect(
      restoreWarehouse(
        dir,
        encrypted,
        restore,
        'synthetic passphrase',
        fixtureRestoreCapacity,
      ),
    ).rejects.toThrow(/raw checksum mismatch/);
    await expect(readFile(restore)).rejects.toHaveProperty('code', 'ENOENT');
  });

  it('keeps atomic multipart states and pending observations with per-part lineage', async () => {
    const dates = {
      registrationDate: '2024-01-01',
      roadStartDate: '2024-02-01',
      testDate: '2026-09-01',
      measurementDate: '2026-08-01',
    };
    const first = await fixture(
      'first.json',
      JSON.stringify([
        { ...row, ...dates },
        { plate: 'SYNTHETIC-UNMATCHED', odometer: 0, ...dates },
      ]),
    );
    const invalid = await fixture(
      'bad-part.csv',
      'vin,odometer\nZZZAB1234X5678901,bad',
    );
    const parts = [
      { key: 'file-a', format: 'json', path: first },
      { key: 'file-b', format: 'csv', path: invalid },
    ];
    await expect(ingestParts(db, dir, parts, descriptor)).rejects.toThrow(
      /Invalid odometer/,
    );
    expect(db.prepare('SELECT count(*) n FROM raw_object').get().n).toBe(0);
    expect(coverage(db)).toEqual([]);

    parts[1].path = await fixture(
      'second.csv',
      'vin,plate,odometer\nZZZAB1234X5678901,SYNTHETIC-PLATE1,102\n?,SYNTHETIC-MISMATCH,103',
    );
    expect(await ingestParts(db, dir, parts, descriptor)).toEqual({
      status: 'imported',
      rows: 4,
      unresolved: 2,
    });
    expect(await ingestParts(db, dir, parts, descriptor)).toEqual({
      status: 'unchanged',
    });
    await expect(
      ingestParts(db, dir, [...parts].reverse(), descriptor),
    ).rejects.toThrow(/provenance conflicts/);
    expect(coverage(db)[0]).toMatchObject({
      observed: '2026-10-01T00:00:00.000Z',
      unresolvedNormalized: 2,
      conflictingVehicles: 1,
    });
    expect(
      db
        .prepare(
          'SELECT registration_date, road_start_date, test_date, measurement_date FROM vehicle_state ORDER BY id',
        )
        .get(),
    ).toMatchObject({
      registration_date: dates.registrationDate,
      road_start_date: dates.roadStartDate,
      test_date: dates.testDate,
      measurement_date: dates.measurementDate,
    });
    const unresolved = db
      .prepare(
        `
      SELECT p.part_key, u.source_row, reason, normalized FROM unresolved_observation u
      JOIN snapshot_part p USING(snapshot, part_number) ORDER BY u.row_number
    `,
      )
      .all();
    expect(
      unresolved.map(({ part_key, source_row, reason }) => ({
        part_key,
        source_row,
        reason,
      })),
    ).toEqual([
      { part_key: 'file-a', source_row: 2, reason: 'missing-vin' },
      { part_key: 'file-b', source_row: 2, reason: 'invalid-vin' },
    ]);
    expect(JSON.parse(unresolved[0].normalized)).toMatchObject({
      odometer: 0,
      ...dates,
    });
    expect(() =>
      db.exec(
        "INSERT INTO snapshot_part SELECT snapshot, part_number + 2, 'late', format, sha, columns FROM snapshot_part",
      ),
    ).toThrow(/sealed/);
  });

  it('does not produce a delta event for equivalent formatting or lose genuine conflicts', async () => {
    const before = await fixture(
      'fmt-before.json',
      JSON.stringify([
        {
          ...row,
          plate: '00123456',
          engine: 'serial-12',
          testDate: '20260901',
        },
      ]),
    );
    const after = await fixture(
      'fmt-after.json',
      JSON.stringify([
        {
          ...row,
          plate: '12-34 56',
          engine: ' SERIAL 12 ',
          testDate: '2026-09-01',
        },
        { ...row, plate: '123456', engine: 'Serial12', testDate: '2026-09-01' },
      ]),
    );
    await ingest(db, dir, before, descriptor);
    await ingest(db, dir, after, {
      ...descriptor,
      revision: 'new',
      observedAt: '2026-11-01T00:00:00Z',
    });
    expect(delta(db, 1, 2)).toEqual({
      comparable: 1,
      changed: 0,
      plateChanges: 0,
      engineChanges: 0,
    });
    expect(coverage(db)[1].conflictingVehicles).toBe(0);
    expect(db.prepare('SELECT count(*) n FROM evidence').get().n).toBe(3);
  });

  it('migrates legacy snapshots with their existing primary source row ordinals', async () => {
    const path = join(dir, 'legacy.sqlite');
    const legacy = new DatabaseSync(path);
    legacy.exec(`
      PRAGMA application_id = 1297698644;
      PRAGMA user_version = 2;
      CREATE TABLE raw_object(sha TEXT PRIMARY KEY);
      INSERT INTO raw_object VALUES ('digest');
      CREATE TABLE raw_chunk(sha TEXT);
      CREATE TABLE snapshot(id INTEGER PRIMARY KEY, format TEXT, sha TEXT, unresolved INTEGER NOT NULL DEFAULT 0);
      INSERT INTO snapshot VALUES (1, 'json', 'digest', 0);
      CREATE TABLE vehicle(id INTEGER PRIMARY KEY, vin TEXT);
      INSERT INTO vehicle VALUES (1, 'ZZZAB1234X5678901'), (2, '00000000000000000');
      CREATE TABLE vehicle_state(id INTEGER PRIMARY KEY, vehicle INTEGER, plate TEXT,
        odometer INTEGER, test_date TEXT, engine TEXT, owner_kind TEXT, maker TEXT, model TEXT, engine_model TEXT);
      INSERT INTO vehicle_state(id, vehicle, odometer) VALUES (1, 1, 100), (2, 2, 300);
      CREATE TABLE evidence(snapshot INTEGER, row_number INTEGER, state INTEGER);
      INSERT INTO evidence VALUES (1, 5, 1), (1, 6, 2);
      CREATE INDEX evidence_state ON evidence(state,snapshot);
      CREATE VIEW plate_history AS SELECT 1;
      CREATE TRIGGER sealed_raw_chunk_no_insert BEFORE INSERT ON raw_chunk BEGIN SELECT 1; END;
    `);
    legacy.close();
    const migrated = openWarehouse(path);
    try {
      expect(migrated.prepare('PRAGMA user_version').get().user_version).toBe(
        4,
      );
      expect(
        migrated.prepare('SELECT part_key FROM snapshot_part').get().part_key,
      ).toBe('primary');
      expect(
        migrated.prepare('SELECT part_number, source_row FROM evidence').get(),
      ).toMatchObject({ part_number: 1, source_row: 5 });
      const migratedUnresolved = migrated
        .prepare(
          'SELECT normalized FROM unresolved_observation WHERE source_row=6',
        )
        .get();
      expect(JSON.parse(migratedUnresolved.normalized).odometer).toBe(300);
      expect(migrated.prepare('SELECT count(*) n FROM evidence').get().n).toBe(
        1,
      );
    } finally {
      migrated.close();
    }
  });
  it('rejects primary dummy identities in capture and warehouse and never promotes short VINs', async () => {
    const invalid = [
      '0'.repeat(17),
      'A'.repeat(17),
      '12345678901234567',
      'AB'.repeat(8) + 'A',
      'ZZZAB00000000X123',
      'CH-0061',
    ];
    const input = await fixture(
      'vin-check.json',
      JSON.stringify(invalid.map((vin) => ({ vin, odometer: 1 }))),
    );
    await ingest(db, dir, input, descriptor);
    expect(coverage(db)[0]).toMatchObject({
      vehicles: 0,
      unresolvedNormalized: invalid.length,
    });
    expect(invalid.map(standardVin)).toEqual(invalid.map(() => null));
    const captureRows = [...invalid, row.vin].map((vin) => ({
      vin,
      plate: '1234567',
      engine: 'ENGINE01',
      verified: true,
    }));
    expect([...verifiedEngineRows(captureRows).keys()]).toEqual([row.vin]);
  });

  it('promotes only typed and qualified historic chassis to identities in their own source namespace', async () => {
    const input = await fixture(
      'historic.json',
      JSON.stringify([
        { historicalChassis: 'CH-0061', plate: 'SYNTHETIC-A', odometer: 1 },
        { vin: 'CH-0062', plate: 'SYNTHETIC-B', odometer: 2 },
        { historicalChassis: 'AAA-AAA', plate: 'SYNTHETIC-C', odometer: 3 },
      ]),
    );
    await ingest(db, dir, input, descriptor);
    expect(coverage(db)[0]).toMatchObject({
      vehicles: 0,
      unresolvedNormalized: 3,
    });
    await expect(
      ingest(db, dir, input, {
        ...descriptor,
        revision: 'no-evidence',
        identityPolicy: { kind: 'historical-chassis' },
      }),
    ).rejects.toThrow(/documented source qualification/);
    const qualified = {
      ...descriptor,
      revision: 'qualified',
      identityPolicy: {
        kind: 'historical-chassis',
        evidenceRef: 'approved-source-schema',
      },
    };
    for (const source of ['archive-one', 'archive-two'])
      await ingest(db, dir, input, { ...qualified, source });
    expect(
      db
        .prepare(
          `
      SELECT identity_kind, identity_scope, identity_value FROM vehicle ORDER BY identity_scope
    `,
        )
        .all(),
    ).toEqual(
      ['archive-one', 'archive-two'].map((source) => ({
        identity_kind: 'historical-chassis',
        identity_scope: source,
        identity_value: 'CH0061',
      })),
    );
    expect(
      coverage(db)
        .filter(({ source }) => source.startsWith('archive-'))
        .map(({ vehicles, unresolvedNormalized }) => [
          vehicles,
          unresolvedNormalized,
        ]),
    ).toEqual([
      [1, 2],
      [1, 2],
    ]);
  });

  it('preserves date precision, rejects future measurements and checks calendar validity', async () => {
    const observations = [
      {
        ...row,
        registrationDate: '2016',
        roadStartDate: '2016-12',
        testDate: '2020-02-29',
        measurementDate: '2026-10-01T02+02:00',
      },
      { ...row, vin: 'ZZZAB1234X5678902', measurementDate: '2026-10' },
      { ...row, vin: 'ZZZAB1234X5678903', measurementDate: '2026' },
    ];
    const input = await fixture('precise.json', JSON.stringify(observations));
    await ingest(db, dir, input, descriptor);
    expect(
      db
        .prepare(
          'SELECT registration_date, road_start_date, test_date, measurement_date FROM vehicle_state ORDER BY id',
        )
        .all(),
    ).toMatchObject([
      {
        registration_date: '2016',
        road_start_date: '2016-12',
        test_date: '2020-02-29',
        measurement_date: '2026-10-01T02+02:00',
      },
      { measurement_date: '2026-10' },
      { measurement_date: '2026' },
    ]);

    for (const [index, value] of [
      '2027',
      '2026-11',
      '2026-10-02',
      '2026-10-01T03+02:00',
    ].entries()) {
      const future = await fixture(
        'future.json',
        JSON.stringify([{ ...row, measurementDate: value }]),
      );
      await expect(
        ingest(db, dir, future, { ...descriptor, revision: 'future-' + index }),
      ).rejects.toThrow(/after its observation/);
    }
    const invalid = await fixture(
      'invalid-date.json',
      JSON.stringify([{ ...row, testDate: '2026-02-30' }]),
    );
    await expect(
      ingest(db, dir, invalid, { ...descriptor, revision: 'invalid' }),
    ).rejects.toThrow(/Invalid calendar date/);
    expect(coverage(db)).toHaveLength(1);
  });
  it('flags suspicious date order without repairing, discarding or promoting the source evidence', async () => {
    const uncertain = {
      ...row,
      registrationDate: '2017-08',
      roadStartDate: '2016-12',
      testDate: '2017',
      measurementDate: '2017-08',
    };
    const contradictory = {
      ...row,
      registrationDate: '2017-08',
      roadStartDate: '2016-12',
      testDate: '2016-11',
      measurementDate: '2016-11-15',
    };
    const future = {
      ...row,
      vin: null,
      testDate: '2026-10-01T03+02:00',
    };
    const quiet = {
      ...row,
      vin: null,
      testDate: '2026-10-01T02:30+02:00',
    };
    const input = await fixture(
      'chronology.json',
      JSON.stringify([uncertain, contradictory, future, quiet]),
    );
    await ingest(db, dir, input, {
      ...descriptor,
      observedAt: '2026-10-01T00Z',
    });
    const [result] = chronologyQuality(db);
    expect(result).toMatchObject({
      evaluatedRows: 4,
      datedRows: 4,
      suspiciousRows: 2,
      counts: {
        futureProviderTestDate: 1,
        futureMeasurementDate: 0,
        providerTestBeforeRegistration: 1,
        providerTestBeforeRoadStart: 1,
        measurementBeforeRegistration: 1,
        measurementBeforeRoadStart: 1,
      },
    });
    expect(coverage(db)[0].conflictingVehicles).toBe(1);
    expect(
      db.prepare('SELECT test_date FROM vehicle_state ORDER BY id').all(),
    ).toEqual([{ test_date: '2017' }, { test_date: '2016-11' }]);
    const cli = JSON.parse(
      execFileSync(
        process.execPath,
        ['scripts/warehouse/cli.mjs', 'quality', dir],
        {
          encoding: 'utf8',
        },
      ),
    );
    expect(cli).toEqual([result]);
    expect(JSON.stringify(cli)).not.toMatch(/SYNTHETIC|ZZZAB|2016-11/);
  });

  it('checks future measurements against the complete evidenced observation hour', async () => {
    const input = await fixture(
      'within-hour.json',
      JSON.stringify([{ ...row, measurementDate: '2026-10-01T00:59:59Z' }]),
    );
    const hour = { ...descriptor, observedAt: '2026-10-01T00Z' };
    await ingest(db, dir, input, hour);
    expect(coverage(db)[0].observedAtEvidence).toBe(hour.observedAt);
    const outside = await fixture(
      'outside-hour.json',
      JSON.stringify([{ ...row, measurementDate: '2026-10-01T01Z' }]),
    );
    await expect(
      ingest(db, dir, outside, { ...hour, revision: 'outside-hour' }),
    ).rejects.toThrow(/after its observation/);
    expect(coverage(db)).toHaveLength(1);
  });
});

it('SQLite backup refuses stale leases and abandoned plaintext staging before opening input', async () => {
  const archive = join(dir, 'synthetic.myotobak');
  const target = join(dir, 'synthetic.sqlite');
  const lease = join(dir, '.warehouse-backup.lock');
  await writeFile(lease, '', { flag: 'wx', mode: 0o600 });
  await expect(
    restoreWarehouse(dir, archive, target, 'synthetic'),
  ).rejects.toThrow('lease already exists');
  await rm(lease);
  await mkdir(join(dir, '.backup-abandoned-synthetic'), { mode: 0o700 });
  await expect(
    restoreWarehouse(dir, archive, target, 'synthetic'),
  ).rejects.toThrow('staging requires operator inspection');
  await expect(readFile(target)).rejects.toMatchObject({ code: 'ENOENT' });
});

it.skipIf(process.platform === 'win32')(
  'SQLite restore rejects a staging root exposed to other local users',
  async () => {
    await chmod(dir, 0o755);
    await expect(
      restoreWarehouse(
        dir,
        join(dir, 'missing.myotobak'),
        join(dir, 'restored.sqlite'),
        'synthetic',
      ),
    ).rejects.toThrow('not private');
  },
);

it('limits restored SQLite bytes rather than trusting the compressed archive size', async () => {
  const encrypted = join(dir, 'bounded.myotobak');
  const restored = join(dir, 'bounded.sqlite');
  const passphrase = 'synthetic bound test';
  await backupWarehouse(db, dir, encrypted, passphrase);
  const archiveBytes = BigInt((await stat(encrypted)).size);
  const pageCount = BigInt(db.prepare('PRAGMA page_count').get().page_count);
  const pageSize = BigInt(db.prepare('PRAGMA page_size').get().page_size);
  const actualPlaintext = pageCount * pageSize;
  expect(archiveBytes).toBeLessThan(actualPlaintext);
  const limit = (archiveBytes + actualPlaintext) / 2n;
  expect(archiveBytes).toBeLessThan(limit);
  await expect(
    restoreWarehouse(dir, encrypted, restored, passphrase, {
      inspectCapacity: async () => ({
        blocks: limit * 10n,
        bsize: 1n,
        bavail: limit * 4n,
      }),
    }),
  ).rejects.toMatchObject({ code: 'MYOTO_WAREHOUSE_RESTORE_CAPACITY' });
  await expect(stat(restored)).rejects.toMatchObject({ code: 'ENOENT' });
  await restoreWarehouse(
    dir,
    encrypted,
    restored,
    passphrase,
    fixtureRestoreCapacity,
  );
  expect((await stat(restored)).size).toBe(Number(actualPlaintext));
});

it('does not promote a candidate whose synthetic authentication tag is invalid', async () => {
  const encrypted = join(dir, 'auth-check.myotobak');
  const restored = join(dir, 'auth-check.sqlite');
  const passphrase = 'synthetic tag test';
  await backupWarehouse(db, dir, encrypted, passphrase);
  const bytes = await readFile(encrypted);
  bytes[bytes.length - 1] ^= 1;
  await writeFile(encrypted, bytes);
  await expect(
    restoreWarehouse(
      dir,
      encrypted,
      restored,
      passphrase,
      fixtureRestoreCapacity,
    ),
  ).rejects.toThrow(/authenticate|auth tag/i);
  await expect(stat(restored)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('checks live reserve again before writing a restore chunk', async () => {
  const encrypted = join(dir, 'live-cap.myotobak');
  const restored = join(dir, 'live-cap.sqlite');
  const passphrase = 'synthetic reserve test';
  await backupWarehouse(db, dir, encrypted, passphrase);
  let probes = 0;
  await expect(
    restoreWarehouse(dir, encrypted, restored, passphrase, {
      inspectCapacity: async () => ({
        blocks: 10000n,
        bsize: 4096n,
        bavail: ++probes <= 2 ? 9000n : 3000n,
      }),
    }),
  ).rejects.toMatchObject({ code: 'MYOTO_WAREHOUSE_RESTORE_CAPACITY' });
  expect(probes).toBe(3);
  await expect(stat(restored)).rejects.toMatchObject({ code: 'ENOENT' });
});

async function sealedWarehouseFixture() {
  const path = join(dir, 'sealed.sqlite');
  const sealed = openWarehouse(path);
  sealed.close();
  const bytes = await readFile(path);
  return {
    path,
    bytes,
    options: {
      ...fixtureRestoreCapacity,
      expectedBytes: bytes.length,
      expectedSha256: createHash('sha256').update(bytes).digest('hex'),
    },
  };
}

it('creates an authenticated backup directly from an approved sealed SQLite file', async () => {
  const seal = await sealedWarehouseFixture();
  const output = join(dir, 'sealed.myotobak');
  const restored = join(dir, 'sealed-restored.sqlite');
  const phrase = 'synthetic sealed producer';
  await backupSealedWarehouse(dir, seal.path, output, phrase, seal.options);
  await restoreWarehouse(dir, output, restored, phrase, fixtureRestoreCapacity);
  expect(await readFile(restored)).toEqual(seal.bytes);
  expect(await readFile(seal.path)).toEqual(seal.bytes);
});

it('fails closed on an unexpected seal, sidecar or backup reserve', async () => {
  const seal = await sealedWarehouseFixture();
  const output = join(dir, 'sealed-blocked.myotobak');
  const phrase = 'synthetic sealed rejection';
  await expect(
    backupSealedWarehouse(dir, seal.path, output, phrase, {
      ...seal.options,
      expectedSha256: '0'.repeat(64),
    }),
  ).rejects.toThrow('do not match approved evidence');
  await writeFile(seal.path + '-wal', '', { flag: 'wx', mode: 0o600 });
  await expect(
    backupSealedWarehouse(dir, seal.path, output, phrase, seal.options),
  ).rejects.toThrow('must not have SQLite sidecars');
  await rm(seal.path + '-wal');
  await expect(
    backupSealedWarehouse(dir, seal.path, output, phrase, {
      ...seal.options,
      inspectCapacity: async () => ({
        blocks: 100n,
        bsize: 4096n,
        bavail: 30n,
      }),
    }),
  ).rejects.toMatchObject({ code: 'MYOTO_WAREHOUSE_BACKUP_CAPACITY' });
  await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' });
});

it.skipIf(process.platform === 'win32')(
  'rejects a redirected sealed SQLite path even when its target has the approved hash',
  async () => {
    const seal = await sealedWarehouseFixture();
    const redirected = join(dir, 'redirected.sqlite');
    const output = join(dir, 'redirected.myotobak');
    await symlink(seal.path, redirected);
    await expect(
      backupSealedWarehouse(
        dir,
        redirected,
        output,
        'synthetic redirected',
        seal.options,
      ),
    ).rejects.toThrow('must be a regular file');
    await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' });
  },
);

it('checks the sealed input metadata again after streaming and before publishing', async () => {
  const seal = await sealedWarehouseFixture();
  const output = join(dir, 'seal-change.myotobak');
  let changed = false;
  await expect(
    backupSealedWarehouse(dir, seal.path, output, 'synthetic seal change', {
      ...seal.options,
      async inspectCapacity() {
        if (!changed) {
          changed = true;
          const historical = new Date('2001-01-01T00:00:00Z');
          await utimes(seal.path, historical, historical);
        }
        return fixtureRestoreCapacity.inspectCapacity();
      },
    }),
  ).rejects.toThrow('changed while backing up');
  await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('reports a failed sealed backup CLI without logging private paths or the secret', () => {
  const script = fileURLToPath(
    new URL('../../scripts/warehouse/backup-sealed.mjs', import.meta.url),
  );
  const phrase = 'synthetic CLI secret';
  let failure;
  try {
    execFileSync(
      process.execPath,
      [
        script,
        dir,
        'missing.sqlite',
        'should-not-exist.myotobak',
        '4096',
        '0'.repeat(64),
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, MYOTO_WAREHOUSE_PASSPHRASE: phrase },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
  } catch (error) {
    failure = error;
  }
  expect(failure?.status).toBe(1);
  expect(failure?.stdout).toBe('');
  expect(failure?.stderr).toMatch(/Sealed warehouse backup failed/);
  expect(failure?.stderr).not.toContain(dir);
  expect(failure?.stderr).not.toContain(phrase);
});

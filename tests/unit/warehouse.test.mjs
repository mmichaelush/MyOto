import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  backupWarehouse,
  restoreWarehouse,
} from '../../scripts/warehouse/backup.mjs';
import {
  coverage,
  delta,
  ingest,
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
const row = {
  vin: 'SYNTHETIC-A',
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
      JSON.stringify([row, { ...row, vin: 'SYNTHETIC-B' }]),
    );
    const after = await fixture(
      'two.json',
      JSON.stringify([
        { ...row, plate: 'SYNTHETIC-PLATE2', engine: 'SYNTHETIC-MOTOR2' },
        { ...row, vin: 'SYNTHETIC-B', odometer: 125 },
        { ...row, vin: 'SYNTHETIC-B', odometer: 150 },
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
      'vin,odometer\nSYNTHETIC-A,125\nSYNTHETIC-B,oops',
    );
    await expect(
      ingest(db, dir, bad, { ...descriptor, format: 'csv' }),
    ).rejects.toThrow('Invalid odometer');
    expect(db.prepare('SELECT count(*) n FROM raw_object').get().n).toBe(0);
    expect(coverage(db)).toEqual([]);
    const csv = await fixture(
      'sample.csv',
      '\uFEFFvin,odometer,model\r\nSYNTHETIC-A,125,"test,""model""\r\nmore"',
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
      restoreWarehouse(dir, encrypted, restored, 'wrong phrase'),
    ).rejects.toThrow();
    await restoreWarehouse(dir, encrypted, restored, example);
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
});

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';

test('compares dated snapshots in the same month without exposing vehicle identifiers', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myoto-private-history-'));
  try {
    const capture = (day, isLater) => {
      const path = join(directory, day + '.sqlite');
      const db = new DatabaseSync(path);
      try {
        db.exec(`
          CREATE TABLE capture (month TEXT, observedAt TEXT);
          CREATE TABLE observations (
            plate INTEGER, vin TEXT, maker TEXT, model TEXT, engineModel TEXT,
            testDate TEXT, engine TEXT, odometer INTEGER
          );
        `);
        db.prepare('INSERT INTO capture VALUES (?, ?)').run(
          '2026-11',
          `2026-11-${day}T08:00:00Z`,
        );
        const add = db.prepare(
          'INSERT INTO observations VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        );
        for (let index = 0; index < 25; index++) {
          add.run(
            100000 + index,
            `ZZZGM0000X${5000000 + index}`,
            'Example',
            'Sedan',
            'MODEL-A',
            '2026-10-15',
            isLater && index < 5 ? 'CD0456' : 'AB0123',
            50_000,
          );
        }
      } finally {
        db.close();
      }
      return path;
    };
    const before = capture('24', false);
    const after = capture('25', true);
    const output = join(directory, 'summary.json');
    execFileSync(process.execPath, [
      'scripts/compare-private-history.mjs',
      before,
      after,
      output,
    ]);
    const json = readFileSync(output, 'utf8');
    expect(JSON.parse(json)).toMatchObject({
      fromDate: '2026-11-24T08:00:00Z',
      toDate: '2026-11-25T08:00:00Z',
      comparable: 25,
      changed: 5,
      byModel: [{ engineModel: 'MODEL-A', changed: 5, observedKm: 50_000 }],
    });
    expect(json).not.toMatch(/ZZZGM0000X|CD0456|AB0123|100000/);

    const local = JSON.parse(
      execFileSync(
        process.execPath,
        [
          'scripts/inspect-private-history.mjs',
          '--report',
          '100000',
          after,
          before,
        ],
        { encoding: 'utf8' },
      ),
    );
    expect(local.readings).toMatchObject([
      { testDate: '2026-10-15', kilometers: 50_000 },
    ]);
    expect(local.engineChanges).toHaveLength(1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('qualifies consecutive local engine windows without altering the report export', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myoto-engine-windows-'));
  const vin = 'ZZZGM0000X5679876';
  const first = 'AB0123';
  const second = 'CD0456';
  const third = 'EF0789';
  const dates = ['24', '25', '26', '27'].map(
    (day) => `2026-11-${day}T08:00:00Z`,
  );
  let index = 0;
  const capture = (date, values, identity = vin) => {
    const path = join(directory, `${index++}.sqlite`);
    const db = new DatabaseSync(path);
    try {
      db.exec(`
        CREATE TABLE capture (month TEXT, observedAt TEXT);
        CREATE TABLE observations (
          plate INTEGER, vin TEXT, maker TEXT, model TEXT, engineModel TEXT,
          testDate TEXT, engine TEXT, odometer INTEGER
        );
      `);
      db.prepare('INSERT INTO capture VALUES (?, ?)').run('2026-11', date);
      const add = db.prepare(
        'INSERT INTO observations VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const serial of values)
        add.run(
          100000,
          identity,
          'Example',
          'Sedan',
          'MODEL-A',
          '2026-10-15',
          serial,
          50_000,
        );
      return path;
    } finally {
      db.close();
    }
  };
  const inspect = (paths, options = []) =>
    execFileSync(
      process.execPath,
      ['scripts/inspect-private-history.mjs', ...options, '100000', ...paths],
      { encoding: 'utf8' },
    );
  try {
    for (const [values, pattern] of [
      [[first, first, first], 'stable'],
      [[first, second, second], 'one-observed-change'],
      [[first, first, second], 'one-observed-change'],
      [[first, second, first], 'returned-earlier-value'],
      [[first, second, third], 'two-observed-changes'],
      [[first, null, second], 'insufficient'],
      [[first, '123456', second], 'insufficient'],
      [[first, 'AAAAAA', second], 'insufficient'],
    ]) {
      const paths = values.map((value, slot) => capture(dates[slot], [value]));
      const raw = inspect(paths.toReversed());
      const local = JSON.parse(raw);
      expect(local.engineChanges).toHaveLength(
        {
          stable: 0,
          'one-observed-change': 1,
          'returned-earlier-value': 2,
          'two-observed-changes': 2,
          insufficient: 0,
        }[pattern],
      );
      expect(local.engineEvidence).toEqual({
        schema: 1,
        status: 'evaluated',
        windows: [{ observedAt: dates.slice(0, 3), pattern }],
      });
      expect(raw).not.toMatch(/100000|ZZZGM0000X5679876|AB0123|CD0456|EF0789/);
      expect(JSON.parse(inspect(paths.slice(0, 2))).engineEvidence).toEqual({
        schema: 1,
        status: 'insufficient-snapshots',
        windows: [],
      });
      expect(Object.keys(JSON.parse(inspect(paths, ['--report'])))).toEqual([
        'schema',
        'plate',
        'vehicleKey',
        'vehicle',
        'readings',
        'engineChanges',
      ]);
    }

    const a = capture(dates[0], [first]);
    const b = capture(dates[1], []);
    const c = capture(dates[2], [first]);
    const d = capture(dates[3], [second]);
    expect(
      JSON.parse(inspect([d, b, a, c])).engineEvidence.windows.map(
        (item) => item.pattern,
      ),
    ).toEqual(['insufficient', 'insufficient']);
    expect(JSON.parse(inspect([d, b, a, c])).engineChanges).toEqual([
      {
        from: dates[2],
        to: dates[3],
        previousModel: 'MODEL-A',
        currentModel: 'MODEL-A',
      },
    ]);
    expect(JSON.parse(inspect([d, b, a])).engineChanges).toEqual([]);
    expect(JSON.parse(inspect([d, b, a], ['--report'])).engineChanges).toEqual(
      [],
    );

    const duplicate = capture(dates[0].replace('Z', '.000Z'), []);
    const invalid = JSON.parse(inspect([a, duplicate, d]));
    expect(invalid.engineEvidence).toEqual({
      schema: 1,
      status: 'invalid-snapshot-chronology',
      windows: [],
    });
    expect(invalid.engineChanges).toEqual([]);

    const ambiguous = capture(dates[1], [second, first]);
    const conflicted = JSON.parse(inspect([a, ambiguous, c]));
    expect(conflicted.engineEvidence.windows[0].pattern).toBe('insufficient');
    expect(conflicted.engineChanges).toEqual([]);
    expect(JSON.parse(inspect([ambiguous]))).toMatchObject({
      vehicle: null,
      readings: [],
      engineChanges: [],
    });
    expect(
      JSON.parse(inspect([a, ambiguous, c], ['--report'])).engineChanges,
    ).toEqual([]);

    const differentVin = capture(dates[1], [second], 'ZZZGM0000X5679877');
    expect(JSON.parse(inspect([a, differentVin, c]))).toMatchObject({
      vehicle: null,
      readings: [],
      engineChanges: [],
      engineEvidence: { schema: 1, status: 'mixed-identity', windows: [] },
    });
    expect(() => inspect([a, differentVin, c], ['--report'])).toThrow(
      /different vehicle identities/,
    );

    const unknown = dates
      .slice(0, 3)
      .map((date, i) => capture(date, [i === 1 ? second : first], 'UNKNOWN'));
    const unqualified = JSON.parse(inspect(unknown));
    expect(unqualified.engineEvidence.windows[0].pattern).toBe('insufficient');
    expect(unqualified.engineChanges).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

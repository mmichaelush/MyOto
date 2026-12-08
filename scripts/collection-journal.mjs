import { closeSync, lstatSync, openSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Preserve CKAN sub-millisecond ordering; timezone-less CKAN timestamps are UTC.
export function collectionRevisionTime(revision) {
  const parsed =
    typeof revision === 'string' &&
    /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,9}))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(
      revision,
    );
  if (!parsed || parsed[0] !== revision)
    throw new Error('Invalid collection source revision.');
  const [, date, time, fraction = '', zone = 'Z'] = parsed;
  const localUtc = Date.parse(date + 'T' + time + 'Z');
  const instant = Date.parse(date + 'T' + time + zone);
  if (
    !Number.isFinite(instant) ||
    !Number.isFinite(localUtc) ||
    new Date(localUtc).toISOString().slice(0, 10) !== date
  )
    throw new Error('Invalid collection source revision.');
  return BigInt(instant) * 1_000_000n + BigInt(fraction.padEnd(9, '0'));
}

export function normalizedSourcePlan(sources) {
  const keys = new Set();
  return sources
    .map(({ key, resourceId, revision, expectedRows }) => {
      if (
        typeof key !== 'string' ||
        !key ||
        keys.has(key) ||
        typeof resourceId !== 'string' ||
        !resourceId ||
        !Number.isSafeInteger(expectedRows) ||
        expectedRows < 1
      )
        throw new Error('Invalid collection source plan.');
      collectionRevisionTime(revision);
      keys.add(key);
      return { key, resourceId, revision, expectedRows };
    })
    .sort((a, b) => a.key.localeCompare(b.key, 'en'));
}

export function assertOutsideGit(directory) {
  const result = spawnSync('git', ['-C', directory, 'rev-parse', '--git-dir'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 128 || !result.stderr.includes('not a git repository'))
    throw new Error('Collection storage must be outside a Git checkout.');
}

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// Metadata requests precede discovery of the source generation. Their allowance
// belongs to the approved volume root and adapter, so retries cannot escape it by
// restarting or selecting a different generation checkpoint.
export function openBootstrapBudget(path, { adapter, limit }) {
  if (!adapter || !Number.isSafeInteger(limit) || limit < 1)
    throw new Error('Invalid collection metadata allowance.');
  assertOutsideGit(realpathSync(dirname(path)));
  try {
    closeSync(openSync(path, 'wx', 0o600));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  if (!lstatSync(path).isFile())
    throw new Error('The metadata allowance must use a private regular file.');
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS metadata_allowance (
        adapter TEXT PRIMARY KEY, requests INTEGER NOT NULL DEFAULT 0
      );
    `);
    db.prepare(
      'INSERT OR IGNORE INTO metadata_allowance (adapter) VALUES (?)',
    ).run(adapter);
    const reserve = db.prepare(`
      UPDATE metadata_allowance SET requests = requests + 1
      WHERE adapter = ? AND requests < ?
    `);
    return {
      reserveRequest() {
        if (reserve.run(adapter, limit).changes !== 1)
          throw new Error(
            'Private capture metadata request allowance exhausted.',
          );
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

// This journal may contain source records. Keep it on an approved encrypted volume.
export function openCollectionJournal(
  path,
  { sources, requestLimit, requestLimitIncreaseFrom, payloadLimit, binding },
) {
  const planned = normalizedSourcePlan(sources);
  if (
    !planned.length ||
    !Number.isSafeInteger(requestLimit) ||
    requestLimit < 1 ||
    (requestLimitIncreaseFrom !== undefined &&
      (!Number.isSafeInteger(requestLimitIncreaseFrom) ||
        requestLimitIncreaseFrom < 1 ||
        requestLimitIncreaseFrom >= requestLimit)) ||
    !Number.isSafeInteger(payloadLimit) ||
    payloadLimit < 1
  )
    throw new Error('Invalid collection limits.');

  assertOutsideGit(realpathSync(dirname(path)));
  const checkpoint = lstatSync(path, { throwIfNoEntry: false });
  if (checkpoint?.isSymbolicLink())
    throw new Error('Collection checkpoint must not be a symlink.');
  if (requestLimitIncreaseFrom !== undefined && !checkpoint)
    throw new Error(
      'A request-limit increase requires an existing checkpoint.',
    );
  try {
    closeSync(openSync(path, 'wx', 0o600));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const db = new DatabaseSync(path);
  const plan = JSON.stringify({
    sources: planned,
    requestLimit,
    payloadLimit,
    binding,
  });
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL');
    transaction(db, () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS collection (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          plan TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0,
          payloadBytes INTEGER NOT NULL DEFAULT 0, complete INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS collection_timing (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), startedAt TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS collection_source (
          key TEXT PRIMARY KEY, nextOffset INTEGER NOT NULL DEFAULT 0,
          lastId INTEGER NOT NULL DEFAULT -1
        );
        CREATE TABLE IF NOT EXISTS collection_page (
          key TEXT NOT NULL, offset INTEGER NOT NULL, rows TEXT NOT NULL,
          PRIMARY KEY (key, offset)
        );
      `);
      db.prepare('INSERT OR IGNORE INTO collection_timing VALUES (1, ?)').run(
        new Date().toISOString(),
      );
      const existing = db.prepare('SELECT plan FROM collection').get()?.plan;
      if (existing && existing !== plan) {
        const prior =
          requestLimitIncreaseFrom === undefined
            ? undefined
            : JSON.stringify({
                sources: planned,
                requestLimit: requestLimitIncreaseFrom,
                payloadLimit,
                binding,
              });
        if (existing !== prior)
          throw new Error(
            'Checkpoint belongs to a different revision, count, budget or adapter binding.',
          );
        if (db.prepare('SELECT complete FROM collection').get().complete)
          throw new Error(
            'Cannot increase the request limit of a sealed checkpoint.',
          );
        // Change only the explicit cumulative cap. Preserve all charged attempts,
        // pages, cursors and original capture time under this same transaction.
        db.prepare('UPDATE collection SET plan = ?').run(plan);
      }
      if (!existing) {
        if (requestLimitIncreaseFrom !== undefined)
          throw new Error(
            'A request-limit increase requires an existing checkpoint.',
          );
        db.prepare(
          'INSERT INTO collection (singleton, plan) VALUES (1, ?)',
        ).run(plan);
        for (const source of planned)
          db.prepare('INSERT INTO collection_source (key) VALUES (?)').run(
            source.key,
          );
      }
    });
  } catch (error) {
    db.close();
    throw error;
  }

  const readState = () =>
    db.prepare('SELECT requests, payloadBytes, complete FROM collection').get();
  const cursor = (key) =>
    db
      .prepare('SELECT nextOffset, lastId FROM collection_source WHERE key = ?')
      .get(key);
  function requireOpen() {
    const state = readState();
    if (state.complete) throw new Error('Collection is already complete.');
    return state;
  }

  return {
    status() {
      return {
        ...readState(),
        startedAt: db.prepare('SELECT startedAt FROM collection_timing').get()
          .startedAt,
        sources: planned.map((source) => ({
          ...source,
          ...cursor(source.key),
        })),
      };
    },
    reserveRequest() {
      // Charge before every provider attempt, including retries. A crash spends the reservation.
      return transaction(db, () => {
        const { requests } = requireOpen();
        if (requests >= requestLimit)
          throw new Error('Collection request budget exhausted.');
        db.prepare('UPDATE collection SET requests = requests + 1').run();
        return requests + 1;
      });
    },
    commitPage({ key, revision, offset, records }) {
      return transaction(db, () => {
        const state = requireOpen();
        const source = planned.find((entry) => entry.key === key);
        if (!source || source.revision !== revision)
          throw new Error('Source revision changed.');
        const { nextOffset, lastId } = cursor(key);
        if (
          offset !== nextOffset ||
          !Array.isArray(records) ||
          records.length === 0 ||
          records.length > source.expectedRows - nextOffset
        )
          throw new Error('Unexpected page offset or row count.');
        let newLast = lastId;
        for (const row of records) {
          if (!Number.isSafeInteger(row?._id) || row._id <= newLast)
            throw new Error(
              'Page rows must have strictly increasing source IDs.',
            );
          newLast = row._id;
        }
        const payload = JSON.stringify(records);
        const bytes = Buffer.byteLength(payload);
        if (bytes > payloadLimit - state.payloadBytes)
          throw new Error('Collection payload budget exhausted.');
        db.prepare('INSERT INTO collection_page VALUES (?, ?, ?)').run(
          key,
          offset,
          payload,
        );
        db.prepare(
          'UPDATE collection_source SET nextOffset = ?, lastId = ? WHERE key = ?',
        ).run(offset + records.length, newLast, key);
        db.prepare('UPDATE collection SET payloadBytes = payloadBytes + ?').run(
          bytes,
        );
      });
    },
    *pages(key) {
      for (const { rows } of db
        .prepare(
          'SELECT rows FROM collection_page WHERE key = ? ORDER BY offset',
        )
        .iterate(key))
        yield JSON.parse(rows);
    },
    complete(currentSources) {
      return transaction(db, () => {
        const state = readState();
        if (
          JSON.stringify(normalizedSourcePlan(currentSources)) !==
          JSON.stringify(planned)
        )
          throw new Error(
            'Source revisions or expected counts changed before completion.',
          );
        if (
          planned.some(
            ({ key, expectedRows }) => cursor(key).nextOffset !== expectedRows,
          )
        )
          throw new Error('Incomplete source coverage.');
        if (!state.complete)
          db.prepare('UPDATE collection SET complete = 1').run();
        return {
          complete: true,
          requests: state.requests,
          payloadBytes: state.payloadBytes,
          sources: planned,
        };
      });
    },
    close() {
      db.close();
    },
  };
}

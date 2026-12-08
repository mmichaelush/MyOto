import { open, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { standardVin } from './vehicle-identity.mjs';
import { normalizeEngineCode } from '../src/domain/engine-code.ts';
import {
  openPrivateCaptureSession,
  privateSources,
  sourceCountQuery,
  writePrivateCaptureReceipt,
} from './private-capture-session.mjs';

const registry = privateSources.private_cars_1.id;
const history = privateSources.history_1.id;

function privateReader(fetcher, wait, signal) {
  return async function read(action, parameters, reserveRequest) {
    const url = new URL(action, 'https://data.gov.il/api/3/action/');
    url.search = new URLSearchParams(parameters);
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      reserveRequest?.();
      try {
        const timeout = AbortSignal.timeout(45000);
        const response = await fetcher(url, {
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          redirect: 'error',
        });
        if (!response.ok)
          throw new Error(`${action} returned HTTP ${response.status}`);
        const body = await response.json();
        if (body.success !== true || !body.result)
          throw new Error('Unexpected CKAN response');
        return body.result;
      } catch (error) {
        signal?.throwIfAborted();
        if (attempt === 2) throw error;
        await wait(1500 * 2 ** attempt);
      }
    }
  };
}

async function revision(read, source) {
  const { last_modified } = await read('resource_show', { id: source });
  if (!last_modified || !Number.isFinite(Date.parse(last_modified)))
    throw new Error('Source revision is unavailable');
  return last_modified;
}

async function scan(
  db,
  key,
  consume,
  { check, pageSize, read, wait, session, onProgress, signal },
) {
  const { id, fields } = privateSources[key];
  const stored = session?.sourceByKey.get(key);
  const projection = ['_id', ...fields];
  const total =
    stored?.expectedRows ??
    (await read('datastore_search', sourceCountQuery(id)).then(
      ({ total, total_was_estimated }) => {
        if (!Number.isSafeInteger(total) || total <= 0 || total_was_estimated)
          throw new Error('Exact source size is unavailable');
        return total;
      },
    ));
  const target = check ? Math.min(total, pageSize) : total;
  let offset = 0;
  let lastId = -1;

  function processPage(records, limit, newlyFetched) {
    if (!Array.isArray(records) || records.length !== limit)
      throw new Error(`Incomplete registry page at offset ${offset}`);
    let greatest = lastId;
    for (const row of records) {
      if (
        !Number.isSafeInteger(row?._id) ||
        row._id <= greatest ||
        fields.some((field) => !Object.hasOwn(row, field))
      )
        throw new Error('Unexpected registry projection or row order');
      greatest = row._id;
    }
    if (stored && newlyFetched) {
      session.journal.commitPage({
        key,
        revision: stored.revision,
        offset,
        records: records.map((row) =>
          Object.fromEntries(projection.map((field) => [field, row[field]])),
        ),
      });
    }
    db.exec('BEGIN');
    try {
      for (const row of records)
        if (/^\d{4,8}$/.test(String(row.mispar_rechev))) consume(row);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    lastId = greatest;
    offset += limit;
  }

  if (stored) {
    for (const records of session.journal.pages(key))
      processPage(records, Math.min(pageSize, target - offset), false);
    if (offset !== stored.nextOffset || lastId !== stored.lastId)
      throw new Error(
        'Private capture checkpoint does not match committed pages.',
      );
  }
  while (offset < target) {
    if (offset) await wait(900);
    const limit = Math.min(pageSize, target - offset);
    const result = await read(
      'datastore_search',
      {
        resource_id: id,
        fields: projection.join(','),
        sort: '_id asc',
        include_total: 'false',
        limit: String(limit),
        offset: String(offset),
      },
      session?.journal.reserveRequest,
    );
    if (stored && result.resource_id !== id)
      throw new Error(
        'Private source page identity did not match the checkpoint.',
      );
    signal?.throwIfAborted();
    const shouldReport = offset % (20 * pageSize) === 0;
    processPage(result.records, limit, true);
    if (shouldReport && onProgress)
      onProgress(`Scanned ${id}: ${offset}/${target}`);
  }
  return target;
}

const digits = (value) =>
  String(value ?? '')
    .toUpperCase()
    .replace(/[\s-]/g, '');
const safeText = (value) =>
  typeof value === 'string' ? value.trim().slice(0, 140) : '';
const normalizedMonth = (value) =>
  String(value ?? '')
    .replace(/^(\d{4})-(\d)$/, '$1-0$2')
    .match(/^\d{4}-(?:0[1-9]|1[0-2])(?=$|-)/)?.[0] ?? '';

export async function capturePrivateHistory({
  path,
  check = false,
  resume,
  fetcher = fetch,
  wait = setTimeout,
  pageSize = 50000,
  inspectPlan,
  inspectVolume,
  onProgress,
  signal,
}) {
  if (
    !path ||
    (check && resume) ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1
  )
    throw new Error('Invalid private capture options.');
  const file = check ? ':memory:' : resolve(path);
  const read = privateReader(fetcher, wait, signal);
  let ownsFile = false;
  let session;
  let db;
  try {
    if (resume) {
      session = await openPrivateCaptureSession({
        file,
        planPath: resume,
        read,
        pageSize,
        inspectPlan,
        inspectVolume,
      });
      if (session.unchanged) return { status: 'unchanged' };
    }
    if (!check) {
      const handle = await open(file, 'wx', 0o600);
      ownsFile = true;
      await handle.close();
    }
    const captured = session?.capturedAt ?? new Date().toISOString();
    const month = new Intl.DateTimeFormat('sv-SE', {
      year: 'numeric',
      month: '2-digit',
      timeZone: 'Asia/Jerusalem',
    }).format(new Date(captured));
    const scanOptions = {
      check,
      pageSize,
      read,
      wait,
      session,
      onProgress,
      signal,
    };

    db = new DatabaseSync(file);
    // The capture is disposable until both source scans and the integrity check finish.
    db.exec('PRAGMA journal_mode = MEMORY; PRAGMA cache_size = -65536;');
    const start = session
      ? [
          session.sourceByKey.get('private_cars_1').revision,
          session.sourceByKey.get('history_1').revision,
        ]
      : await Promise.all([revision(read, registry), revision(read, history)]);
    db.exec(`
    CREATE TABLE vehicle (
      plate INTEGER PRIMARY KEY, vin TEXT, registration TEXT, maker TEXT,
      model TEXT, engineModel TEXT, testDate TEXT, ambiguous INTEGER DEFAULT 0
    );
    CREATE TABLE reading (
      plate INTEGER PRIMARY KEY, registration TEXT, engine TEXT,
      odometer INTEGER, ambiguous INTEGER DEFAULT 0
    );
  `);
    const insertVehicle =
      db.prepare(`INSERT INTO vehicle VALUES (?, ?, ?, ?, ?, ?, ?, 0)
    ON CONFLICT(plate) DO UPDATE SET ambiguous = 1`);
    const insertReading = db.prepare(`INSERT INTO reading VALUES (?, ?, ?, ?, 0)
    ON CONFLICT(plate) DO UPDATE SET ambiguous = 1`);
    const registryRows = await scan(
      db,
      'private_cars_1',
      (row) => {
        const vin =
          typeof row.misgeret === 'string'
            ? standardVin(digits(row.misgeret))
            : null;
        insertVehicle.run(
          Number(row.mispar_rechev),
          vin,
          normalizedMonth(row.moed_aliya_lakvish),
          safeText(row.tozeret_nm),
          safeText(row.kinuy_mishari),
          normalizeEngineCode(row.degem_manoa) ?? null,
          /^\d{4}-\d{2}-\d{2}$/.test(row.mivchan_acharon_dt)
            ? row.mivchan_acharon_dt
            : null,
        );
      },
      scanOptions,
    );
    const historyRows = await scan(
      db,
      'history_1',
      (row) => {
        const serial = digits(row.mispar_manoa);
        const mileage = row.kilometer_test_aharon;
        insertReading.run(
          Number(row.mispar_rechev),
          normalizedMonth(row.rishum_rishon_dt),
          /^[A-Z0-9]{5,30}$/.test(serial) && !/^(.)\1+$/.test(serial)
            ? serial
            : null,
          Number.isSafeInteger(mileage) && mileage > 0 && mileage <= 2_000_000
            ? mileage
            : null,
        );
      },
      scanOptions,
    );
    if (!session) {
      const end = await Promise.all([
        revision(read, registry),
        revision(read, history),
      ]);
      if (start.some((revision, index) => revision !== end[index]))
        throw new Error('Registry revision changed during capture');
    }
    db.exec(`
    CREATE TABLE observations AS
      SELECT v.plate, v.vin, v.maker, v.model, v.engineModel, v.testDate, r.engine, r.odometer
      FROM vehicle v JOIN reading r ON v.plate = r.plate
      WHERE NOT v.ambiguous AND NOT r.ambiguous AND v.vin IS NOT NULL
        AND v.registration <> '' AND v.registration = r.registration
        AND (r.engine IS NOT NULL OR r.odometer IS NOT NULL);
    DELETE FROM observations WHERE vin IN (
      SELECT vin FROM observations GROUP BY vin HAVING count(*) <> 1
    );
    CREATE UNIQUE INDEX observations_vehicle ON observations(vin, plate);
    DROP TABLE vehicle;
    DROP TABLE reading;
    CREATE TABLE capture (month TEXT, observedAt TEXT, registryRevision TEXT, historyRevision TEXT);
  `);
    db.prepare('INSERT INTO capture VALUES (?, ?, ?, ?)').run(
      month,
      captured,
      ...start,
    );
    const { linked } = db
      .prepare('SELECT count(*) AS linked FROM observations')
      .get();
    if (!check && !linked) throw new Error('No verified private observations');
    if (!check) {
      db.exec('VACUUM');
      if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok')
        throw new Error('Private snapshot integrity check failed');
    }
    db.close();
    db = undefined;
    if (session) {
      const receipt = await session.complete();
      await writePrivateCaptureReceipt(file, captured, receipt);
    }
    return { month, registryRows, historyRows, linked };
  } catch (error) {
    db?.close();
    if (ownsFile) await rm(file, { force: true });
    throw error;
  } finally {
    await session?.close?.();
  }
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { check: { type: 'boolean' }, resume: { type: 'string' } },
  });
  if (positionals.length !== 1 || (values.check && values.resume))
    throw new Error(
      'Usage: node scripts/capture-private-history.mjs output.sqlite [--resume local-plan.json] | :memory: --check',
    );
  const summary = await capturePrivateHistory({
    path: positionals[0],
    ...values,
  });
  console.log(JSON.stringify(summary));
}

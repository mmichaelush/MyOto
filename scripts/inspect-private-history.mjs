import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { standardVin } from './vehicle-identity.mjs';

const args = process.argv.slice(2);
const reportExport = args[0] === '--report';
const [plate, ...paths] = reportExport ? args.slice(1) : args;
if (!/^\d{4,8}$/.test(plate ?? '') || !paths.length)
  throw new Error(
    'Usage: node scripts/inspect-private-history.mjs [--report] plate snapshot.sqlite [snapshot.sqlite ...]',
  );

const snapshots = paths.map((path) => {
  if (!statSync(path).isFile()) throw new Error('Expected a snapshot file');
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const capture = db.prepare('SELECT month, observedAt FROM capture').get();
    if (!Number.isFinite(Date.parse(capture?.observedAt)))
      throw new Error('Invalid snapshot date');
    const query = db.prepare(`
      SELECT vin, maker, model, engineModel, engine, odometer, testDate
      FROM observations WHERE plate = ?
      LIMIT 2
    `);
    const matches = reportExport
      ? [query.get(Number(plate))].filter(Boolean)
      : query.all(Number(plate));
    return { capture, row: matches[0], ambiguous: matches.length > 1 };
  } finally {
    db.close();
  }
});
const rows = snapshots.flatMap(({ capture, row }) =>
  row ? [{ ...capture, ...row }] : [],
);
if (new Set(rows.map((row) => Date.parse(row.observedAt))).size !== rows.length)
  throw new Error('Use distinct snapshot dates');
if (new Set(rows.map((row) => row.vin)).size > 1)
  throw new Error(
    'The plate belongs to different vehicle identities across the snapshots',
  );

const chronology = rows.sort(
  (a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt),
);
let lastEngine;
let lastReading;
const readings = [];
const engineChanges = [];
for (const row of chronology) {
  if (
    Number.isSafeInteger(row.odometer) &&
    (!row.testDate ||
      row.testDate !== lastReading?.testDate ||
      row.odometer !== lastReading.odometer)
  ) {
    readings.push({
      observedAt: row.observedAt,
      ...(row.testDate && { testDate: row.testDate }),
      kilometers: row.odometer,
      difference: lastReading ? row.odometer - lastReading.odometer : null,
    });
    lastReading = row;
  }
  if (row.engine) {
    if (lastEngine && row.engine !== lastEngine.engine)
      engineChanges.push({
        from: lastEngine.observedAt,
        to: row.observedAt,
        previousModel: lastEngine.engineModel,
        currentModel: row.engineModel,
      });
    lastEngine = row;
  }
}
function captureInstant(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value))
    return null;
  const time = Date.parse(value);
  const canonical = value.includes('.') ? value : value.replace('Z', '.000Z');
  return Number.isFinite(time) && new Date(time).toISOString() === canonical
    ? time
    : null;
}

function engineFormat(serial) {
  // Use only already-normalized serials accepted by the capture tool.
  return typeof serial === 'string' &&
    /^[A-Z0-9]{5,30}$/.test(serial) &&
    !/^(.)\1+$/.test(serial)
    ? serial.replace(/[A-Z]/g, 'A').replace(/[0-9]/g, '0')
    : null;
}

function classifyEngineWindow(slots) {
  const identity = slots[0].row?.vin;
  const format = engineFormat(slots[0].row?.engine);
  if (
    !identity ||
    standardVin(identity) !== identity ||
    !format ||
    slots.some(
      ({ row, ambiguous }) =>
        ambiguous ||
        row?.vin !== identity ||
        engineFormat(row?.engine) !== format,
    )
  )
    return 'insufficient';
  const [first, middle, last] = slots.map(({ row }) => row.engine);
  if (first === middle && middle === last) return 'stable';
  if (first === last) return 'returned-earlier-value';
  if (first === middle || middle === last) return 'one-observed-change';
  return 'two-observed-changes';
}

function localEngineEvidence(supplied) {
  const times = supplied.map(({ capture }) =>
    captureInstant(capture.observedAt),
  );
  if (
    times.some((time) => time === null) ||
    new Set(times).size !== times.length
  )
    return { schema: 1, status: 'invalid-snapshot-chronology', windows: [] };
  if (supplied.length < 3)
    return { schema: 1, status: 'insufficient-snapshots', windows: [] };
  const ordered = [...supplied].sort(
    (a, b) =>
      Date.parse(a.capture.observedAt) - Date.parse(b.capture.observedAt),
  );
  return {
    schema: 1,
    status: 'evaluated',
    windows: ordered.slice(2).map((_, index) => {
      const slots = ordered.slice(index, index + 3);
      return {
        observedAt: slots.map(({ capture }) => capture.observedAt),
        pattern: classifyEngineWindow(slots),
      };
    }),
  };
}

const latest = chronology.at(-1);
console.log(
  JSON.stringify(
    {
      ...(reportExport &&
        latest && {
          schema: 1,
          plate: Number(plate),
          vehicleKey: createHash('sha256').update(latest.vin).digest('hex'),
        }),
      vehicle: latest ? { maker: latest.maker, model: latest.model } : null,
      readings,
      engineChanges,
      ...(!reportExport && { engineEvidence: localEngineEvidence(snapshots) }),
    },
    null,
    2,
  ),
);

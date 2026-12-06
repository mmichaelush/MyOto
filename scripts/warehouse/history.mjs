import { measurementAfterObservation, normalizedDate } from './dates.mjs';
import { comparePair } from './warehouse.mjs';
import { comparableState } from './normalize.mjs';

const disclosure = { minimumPairs: 20, minimumCell: 5 };

function observedMetric(comparable, observedChanges) {
  const { minimumPairs, minimumCell } = disclosure;
  const show =
    comparable >= minimumPairs &&
    (observedChanges === 0 || observedChanges >= minimumCell) &&
    (observedChanges === comparable ||
      comparable - observedChanges >= minimumCell);
  return {
    comparable,
    observedChanges: show ? observedChanges : null,
    fraction: show ? observedChanges / comparable : null,
  };
}

function insideWindow(date, { earlier, later }) {
  const start = earlier.observedAtEvidence ?? earlier.observedAt;
  const end = later.observedAtEvidence ?? later.observedAt;
  if (date.includes('T'))
    return (
      measurementAfterObservation(date, start) &&
      measurementAfterObservation(end, date)
    );
  // A date without a clock is only counted if its whole calendar period is interior.
  return date > start.slice(0, date.length) && date < end.slice(0, date.length);
}

function documentedCoverage(db, from, to, window, certificates) {
  if (certificates === undefined)
    return { status: 'not-assessed', vehicles: null };
  if (!Array.isArray(certificates))
    throw new Error('Expected an array of reviewed replacement records');
  const resolve = db.prepare(`
    SELECT target.vehicle,
      (SELECT count(DISTINCT ${comparableState}) FROM evidence e JOIN vehicle_state s ON s.id=e.state
        WHERE e.snapshot=:from AND s.vehicle=target.vehicle) AS from_variants,
      (SELECT count(DISTINCT ${comparableState}) FROM evidence e JOIN vehicle_state s ON s.id=e.state
        WHERE e.snapshot=:to AND s.vehicle=target.vehicle) AS to_variants
    FROM evidence e JOIN snapshot_part p USING(snapshot, part_number)
    JOIN vehicle_state target ON target.id=e.state
    WHERE e.snapshot=:to AND p.part_key=:partKey AND e.source_row=:sourceRow
  `);

  const vehicles = new Set();
  let unqualifiedRecords = 0;
  for (const record of certificates) {
    if (
      record?.kind !== 'documented-replacement' ||
      record.review !== 'verified' ||
      typeof record.partKey !== 'string' ||
      !record.partKey.trim() ||
      !Number.isSafeInteger(record.sourceRow) ||
      record.sourceRow < 1 ||
      typeof record.documentRef !== 'string' ||
      !record.documentRef.trim() ||
      typeof record.eventDate !== 'string'
    )
      throw new Error('Invalid reviewed replacement record');
    const date = normalizedDate(record.eventDate);
    const match = resolve.get({
      from,
      to,
      partKey: record.partKey,
      sourceRow: record.sourceRow,
    });
    if (
      !insideWindow(date, window) ||
      !match ||
      match.from_variants !== 1 ||
      match.to_variants !== 1
    ) {
      unqualifiedRecords++;
      continue;
    }
    vehicles.add(match.vehicle);
  }
  const count = vehicles.size;
  const reported = count === 0 || count >= disclosure.minimumCell;
  return {
    status: 'reviewed-records-supplied',
    vehicles: reported ? count : null,
    unqualifiedRecords:
      unqualifiedRecords >= disclosure.minimumCell || unqualifiedRecords === 0
        ? unqualifiedRecords
        : null,
  };
}

// This is an aggregate of a matched two-snapshot cohort, never of the whole fleet.
export function historyCoverage(db, from, to, certificates) {
  const { window, counts } = comparePair(db, from, to);
  return {
    window,
    linkedIdentityPairs: counts.linkedIdentityPairs,
    ambiguousPairs: counts.ambiguousPairs,
    comparableIdentityPairs: counts.comparable,
    engineSerial: {
      ...observedMetric(counts.engineComparable, counts.engineChanges),
      missingFieldPairs: counts.comparable - counts.engineComparable,
    },
    registrationPlate: {
      ...observedMetric(counts.plateComparable, counts.plateChanges),
      conflictingAssignmentPairs: counts.conflictingPlatePairs,
      missingFieldPairs:
        counts.comparable -
        counts.plateComparable -
        counts.conflictingPlatePairs,
    },
    ownershipCategory: {
      ...observedMetric(counts.ownerComparable, counts.ownerChanges),
      missingFieldPairs: counts.comparable - counts.ownerComparable,
    },
    documentedReplacements: documentedCoverage(
      db,
      from,
      to,
      window,
      certificates,
    ),
    disclosure,
  };
}

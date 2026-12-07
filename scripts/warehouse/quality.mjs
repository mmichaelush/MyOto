import { definitelyLater, normalizedDate } from './dates.mjs';

const issueCodes = [
  'invalidLegacyDate',
  'futureProviderTestDate',
  'futureRegistrationDate',
  'futureRoadStartDate',
  'futureMeasurementDate',
  'providerTestBeforeRegistration',
  'providerTestBeforeRoadStart',
  'measurementBeforeRegistration',
  'measurementBeforeRoadStart',
];

function legacyDate(value) {
  try {
    return normalizedDate(value);
  } catch {
    return undefined;
  }
}

// Review chronology at the declared precision. A flag is not a deletion or
// proof of the actual event date. Legacy invalid fields never drive ordering.
export function evaluateChronology(row, observed) {
  const dates = [
    row.testDate,
    row.registrationDate,
    row.roadStartDate,
    row.measurementDate,
  ].map(legacyDate);
  const codes = dates.includes(undefined) ? ['invalidLegacyDate'] : [];
  const [testDate, registrationDate, roadStartDate, measurementDate] =
    dates.map((date) => date ?? null);
  if (definitelyLater(testDate, observed)) codes.push('futureProviderTestDate');
  if (definitelyLater(registrationDate, observed))
    codes.push('futureRegistrationDate');
  if (definitelyLater(roadStartDate, observed))
    codes.push('futureRoadStartDate');
  if (definitelyLater(measurementDate, observed))
    codes.push('futureMeasurementDate');
  if (definitelyLater(registrationDate, testDate))
    codes.push('providerTestBeforeRegistration');
  if (definitelyLater(roadStartDate, testDate))
    codes.push('providerTestBeforeRoadStart');
  if (definitelyLater(registrationDate, measurementDate))
    codes.push('measurementBeforeRegistration');
  if (definitelyLater(roadStartDate, measurementDate))
    codes.push('measurementBeforeRoadStart');
  return { dated: dates.some(Boolean), codes };
}

export function chronologyQuality(db) {
  const snapshots = db
    .prepare(
      'SELECT id AS snapshot, coalesce(observed_evidence, observed) AS observed FROM snapshot WHERE parts_sealed = 1 ORDER BY snapshot.observed, id',
    )
    .all();
  const linked = db.prepare(`
    SELECT s.test_date AS testDate, s.registration_date AS registrationDate,
      s.road_start_date AS roadStartDate, s.measurement_date AS measurementDate
    FROM evidence e JOIN vehicle_state s ON s.id = e.state
    WHERE e.snapshot = ?
  `);
  const unresolved = db.prepare(`
    SELECT json_extract(normalized, '$.testDate') AS testDate,
      json_extract(normalized, '$.registrationDate') AS registrationDate,
      json_extract(normalized, '$.roadStartDate') AS roadStartDate,
      json_extract(normalized, '$.measurementDate') AS measurementDate
    FROM unresolved_observation WHERE snapshot = ?
  `);
  return snapshots.map(({ snapshot, observed }) => {
    const counts = Object.fromEntries(issueCodes.map((code) => [code, 0]));
    let suspiciousRows = 0;
    let evaluatedRows = 0;
    let datedRows = 0;
    for (const rows of [
      linked.iterate(snapshot),
      unresolved.iterate(snapshot),
    ]) {
      for (const row of rows) {
        evaluatedRows++;
        const { dated, codes } = evaluateChronology(row, observed);
        if (dated) datedRows++;
        if (codes.length) suspiciousRows++;
        for (const code of codes) counts[code]++;
      }
    }
    return { snapshot, evaluatedRows, datedRows, suspiciousRows, counts };
  });
}

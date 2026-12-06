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
        let suspicious = false;
        const flag = (code) => {
          suspicious = true;
          counts[code]++;
        };
        let invalid = false;
        for (const key of Object.keys(row)) {
          try {
            row[key] = normalizedDate(row[key]);
          } catch {
            invalid = true;
            row[key] = null;
          }
        }
        if (invalid) flag('invalidLegacyDate');
        const { testDate, registrationDate, roadStartDate, measurementDate } =
          row;
        if (testDate || registrationDate || roadStartDate || measurementDate)
          datedRows++;

        if (definitelyLater(testDate, observed)) flag('futureProviderTestDate');
        if (definitelyLater(registrationDate, observed))
          flag('futureRegistrationDate');
        if (definitelyLater(roadStartDate, observed))
          flag('futureRoadStartDate');
        if (definitelyLater(measurementDate, observed))
          flag('futureMeasurementDate');
        if (definitelyLater(registrationDate, testDate))
          flag('providerTestBeforeRegistration');
        if (definitelyLater(roadStartDate, testDate))
          flag('providerTestBeforeRoadStart');
        if (definitelyLater(registrationDate, measurementDate))
          flag('measurementBeforeRegistration');
        if (definitelyLater(roadStartDate, measurementDate))
          flag('measurementBeforeRoadStart');
        if (suspicious) suspiciousRows++;
      }
    }
    return { snapshot, evaluatedRows, datedRows, suspiciousRows, counts };
  });
}

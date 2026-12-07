// A local presentation projection, not a second read path or a public payload.
import { normalizedDate } from './dates.mjs';

const dateRoles = [
  ['observed', 'snapshot-observation'],
  ['reportedTest', 'source-reported-test'],
  ['firstRegistration', 'source-first-registration'],
  ['roadEntry', 'source-first-road-entry'],
  ['measurementClaim', 'explicit-measurement-field-unreviewed'],
];
const chronologyFlags = new Set([
  'invalidLegacyDate',
  'futureProviderTestDate',
  'futureRegistrationDate',
  'futureRoadStartDate',
  'futureMeasurementDate',
  'providerTestBeforeRegistration',
  'providerTestBeforeRoadStart',
  'measurementBeforeRegistration',
  'measurementBeforeRoadStart',
]);
const maximum = 200;
const refuse = () => new Error('Unsupported local observation projection.');

function count(value, limit) {
  if (!Number.isSafeInteger(value) || value < 0 || value > limit)
    throw refuse();
  return value;
}

function projectDate(stamp, role) {
  if (stamp === null && role !== 'snapshot-observation') return null;
  if (
    !stamp ||
    stamp.kind !== role ||
    typeof stamp.value !== 'string' ||
    stamp.value.length > 29
  )
    throw refuse();
  const value = normalizedDate(stamp.value);
  const precision = value.includes('T')
    ? 'timestamp'
    : value.length === 4
      ? 'year'
      : value.length === 7
        ? 'month'
        : 'day';
  if (
    value !== stamp.value ||
    precision !== stamp.precision ||
    (role === 'snapshot-observation' && precision !== 'timestamp')
  )
    throw refuse();
  return { role, value, precision };
}

export function localObservationReport(result) {
  try {
    if (
      result?.schemaVersion !== 'myoto-local-observations/1' ||
      result.coverage !== 'qualified-observations-only-not-test-history' ||
      result.verifiedMeasurementCount !== 0 ||
      !Array.isArray(result.observations) ||
      result.observations.length > maximum
    )
      throw refuse();
    const n = result.observations.length;
    const identity = n ? 'qualified-vin-linkage' : 'not-found';
    if (result.identity !== identity || result.observationCount !== n)
      throw refuse();
    const snapshots = count(result.snapshotCount, n);
    if (n && !snapshots) throw refuse();
    const conflictingSnapshots = count(
      result.conflictingSnapshotCount,
      Math.min(snapshots, n - snapshots),
    );
    const observations = Array.from(result.observations, (row) => {
      if (
        row.verifiedMeasurement !== null ||
        !Array.isArray(row.chronologyReviewFlags) ||
        row.chronologyReviewFlags.length > chronologyFlags.size ||
        ![...row.chronologyReviewFlags].every((flag) =>
          chronologyFlags.has(flag),
        ) ||
        new Set(row.chronologyReviewFlags).size !==
          row.chronologyReviewFlags.length
      )
        throw refuse();
      return {
        source: 'sealed-warehouse-snapshot',
        kilometers:
          row.kilometers === null
            ? null
            : count(row.kilometers, Number.MAX_SAFE_INTEGER),
        dates: Object.fromEntries(
          dateRoles.map(([key, role]) => [key, projectDate(row[key], role)]),
        ),
        chronologyReviewFlags: [...row.chronologyReviewFlags],
      };
    });
    const summary = {
      observations: n,
      snapshots,
      conflictingSnapshots,
      missingOdometer: observations.filter((row) => row.kilometers === null)
        .length,
      unreviewedMeasurementClaims: observations.filter(
        (row) => row.dates.measurementClaim,
      ).length,
      chronologySuspectObservations: observations.filter(
        (row) => row.chronologyReviewFlags.length,
      ).length,
      verifiedMeasurements: 0,
    };
    if (
      summary.missingOdometer !== result.missingOdometerCount ||
      summary.unreviewedMeasurementClaims !==
        result.unreviewedMeasurementClaimCount ||
      summary.chronologySuspectObservations !==
        result.chronologySuspectObservationCount
    )
      throw refuse();
    return {
      schemaVersion: 'myoto-local-observation-report/1',
      status: n ? 'observations-found' : 'no-supported-observations',
      identity,
      scope: 'source-observations-not-test-history',
      summary,
      observations,
    };
  } catch {
    throw refuse();
  }
}

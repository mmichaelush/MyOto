import { historicalChassis, standardVin } from '../vehicle-identity.mjs';
import {
  dateComparisonKey,
  measurementAfterObservation,
  normalizedDate,
} from './dates.mjs';

export function qualifyIdentityPolicy(policy) {
  if (policy == null) return null;
  if (
    policy.kind !== 'historical-chassis' ||
    typeof policy.evidenceRef !== 'string' ||
    !policy.evidenceRef.trim()
  )
    throw new Error(
      'Historical chassis identity requires documented source qualification',
    );
  return { kind: policy.kind, evidenceRef: policy.evidenceRef.trim() };
}

export function normalize(row, observed, source, identityPolicy) {
  if (!row || typeof row !== 'object' || Array.isArray(row))
    throw new Error('Expected a record object');
  const text = (key) => {
    const value = row[key];
    if (value == null || value === '') return null;
    if (typeof value !== 'string' && !Number.isSafeInteger(value))
      throw new Error('Invalid field type');
    return String(value).trim() || null;
  };
  const hint = text('vin');
  const vin = standardVin(row.vin);
  const chassisHint = text('historicalChassis');
  const chassis = identityPolicy
    ? historicalChassis(row.historicalChassis)
    : null;
  const identity = vin
    ? { key: vin, kind: 'standard-vin', scope: null, value: vin }
    : chassis
      ? {
          key: JSON.stringify(['historical-chassis', source, chassis]),
          kind: 'historical-chassis',
          scope: source,
          value: chassis,
        }
      : null;

  const distance = text('odometer');
  const odometer = distance === null ? null : Number(distance);
  if (
    distance !== null &&
    (!/^\d+$/.test(distance) || !Number.isSafeInteger(odometer))
  )
    throw new Error('Invalid odometer');

  // Keep legacy capture test dates at their existing precision.
  const rawTest = text('testDate');
  const testDate =
    rawTest?.replace(/^(\d{4}-\d{2}-\d{2})[ T]00:00:00(?:\.0+)?$/, '$1') ??
    null;
  const measurementDate = normalizedDate(text('measurementDate'));
  if (measurementAfterObservation(measurementDate, observed))
    throw new Error('Measurement date is after its observation');
  return {
    identity,
    identityHint: hint,
    chassisHint,
    state: {
      plate: text('plate'),
      odometer,
      testDate: normalizedDate(testDate),
      engine: text('engine'),
      ownerKind: text('ownerKind'),
      maker: text('maker'),
      model: text('model'),
      engineModel: text('engineModel'),
      registrationDate: normalizedDate(text('registrationDate')),
      roadStartDate: normalizedDate(text('roadStartDate')),
      measurementDate,
    },
  };
}

function comparisonPlate(value) {
  if (value === null) return null;
  const compact = value.replace(/[\s-]/g, '');
  return /^\d+$/.test(compact)
    ? compact.replace(/^0+(?=\d)/, '')
    : value.toUpperCase();
}

function comparisonEngine(value) {
  return value?.toUpperCase().replace(/[\s-]/g, '') || null;
}

export function registerComparisons(db) {
  for (const [name, compare] of Object.entries({
    comparison_plate: comparisonPlate,
    comparison_engine: comparisonEngine,
    comparison_date: dateComparisonKey,
  }))
    db.function(name, { deterministic: true }, compare);
}

export const comparableState = `json_array(
  comparison_plate(s.plate), s.odometer, comparison_date(s.test_date),
  comparison_engine(s.engine), s.owner_kind, s.maker, s.model, s.engine_model,
  comparison_date(s.registration_date), comparison_date(s.road_start_date), comparison_date(s.measurement_date)
)`;

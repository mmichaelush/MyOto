const dateOnly = /^\d{4}-\d{2}-\d{2}$/;

export function normalizedDate(value) {
  if (value === null) return null;
  // An explicit day remains a day. Only offset-bearing timestamps become UTC.
  const day = value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  if (dateOnly.test(day)) {
    const parsed = new Date(day + 'T00:00:00Z');
    if (
      !Number.isFinite(parsed.valueOf()) ||
      parsed.toISOString().slice(0, 10) !== day
    )
      throw new Error('Invalid calendar date');
    return day;
  }
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value))
    throw new Error('Expected a date or timestamp with an explicit timezone');
  normalizedDate(value.slice(0, 10));
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf())) throw new Error('Invalid timestamp');
  return parsed.toISOString();
}

export function normalize(row) {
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
  const sourceVin = hint?.toUpperCase();
  const standard = sourceVin?.replace(/[\s-]/g, '');
  const vin = /^[A-HJ-NPR-Z0-9]{17}$/.test(standard ?? '')
    ? standard
    : /^[A-Z0-9-]{5,40}$/.test(sourceVin ?? '')
      ? sourceVin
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
  return {
    vin,
    identityHint: hint,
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
      measurementDate: normalizedDate(text('measurementDate')),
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

function comparisonDate(value) {
  try {
    return normalizedDate(value);
  } catch {
    // Older warehouses may contain a value which the new adapter rejects.
    return value;
  }
}

export function registerComparisons(db) {
  for (const [name, compare] of Object.entries({
    comparison_plate: comparisonPlate,
    comparison_engine: comparisonEngine,
    comparison_date: comparisonDate,
  }))
    db.function(name, { deterministic: true }, compare);
}

export const comparableState = `json_array(
  comparison_plate(s.plate), s.odometer, comparison_date(s.test_date),
  comparison_engine(s.engine), s.owner_kind, s.maker, s.model, s.engine_model,
  s.registration_date, s.road_start_date, s.measurement_date
)`;

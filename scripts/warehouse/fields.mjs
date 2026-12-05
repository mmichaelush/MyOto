export const inputFields = [
  'vin',
  'historicalChassis',
  'plate',
  'odometer',
  'testDate',
  'engine',
  'ownerKind',
  'maker',
  'model',
  'engineModel',
  'registrationDate',
  'roadStartDate',
  'measurementDate',
];

export function qualifyColumns(columns) {
  if (columns == null) return null;
  if (
    typeof columns !== 'object' ||
    Array.isArray(columns) ||
    !Object.keys(columns).length ||
    Object.entries(columns).some(
      ([field, source]) =>
        !inputFields.includes(field) ||
        typeof source !== 'string' ||
        !source.trim() ||
        source.includes('\0'),
    )
  )
    throw new Error('Invalid canonical source column map');
  return Object.fromEntries(
    inputFields
      .filter((field) => Object.hasOwn(columns, field))
      .map((field) => [field, columns[field]]),
  );
}

export function remapColumns(row, columns) {
  if (!columns) return row;
  if (
    !row ||
    typeof row !== 'object' ||
    Array.isArray(row) ||
    Object.values(columns).some((source) => !Object.hasOwn(row, source))
  )
    throw new Error('Missing mapped source columns');
  return Object.fromEntries(
    Object.entries(columns).map(([field, source]) => [field, row[source]]),
  );
}

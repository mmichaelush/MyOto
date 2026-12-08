import type { Make } from '../data/catalog';

export type CoverageCounts = {
  tuples: number;
  fuelKnown: number;
  fuelUnknown: number;
  propulsionKnown: number;
  propulsionUnknown: number;
  driveKnown: number;
  driveUnknown: number;
  safetyKnown: number;
  safetyMissing: number;
  safetyLevels: number[];
  automatic: number;
  nonAutomatic: number;
  transmissionMissing: number;
};

export const safetyLevels = Object.freeze(
  Array.from({ length: 9 }, (_, level) => level),
);

function emptyCounts(): CoverageCounts {
  return {
    tuples: 0,
    fuelKnown: 0,
    fuelUnknown: 0,
    propulsionKnown: 0,
    propulsionUnknown: 0,
    driveKnown: 0,
    driveUnknown: 0,
    safetyKnown: 0,
    safetyMissing: 0,
    safetyLevels: safetyLevels.map(() => 0),
    automatic: 0,
    nonAutomatic: 0,
    transmissionMissing: 0,
  };
}

function hasCatalogLabel(value: unknown) {
  if (typeof value !== 'string') return false;
  const label = value.trim().replace(/\s+/g, ' ');
  return label !== '' && label !== 'לא ידוע קוד';
}

export function specificationCoverage(makes: readonly Make[]) {
  const total = emptyCounts();
  const groups = new Map<
    string,
    CoverageCounts & { year: number; type: string }
  >();
  const recordKeys = new Set<string>();
  for (const make of makes) {
    for (const model of make.models) {
      for (const record of model.records) {
        if (recordKeys.has(record.id)) {
          throw new Error('Duplicate model-year key in catalog snapshot');
        }
        recordKeys.add(record.id);
        const { year, type } = record;
        if (!Number.isSafeInteger(year) || year < 1 || !/^[A-Z]+$/.test(type)) {
          throw new Error(
            'Invalid production year or type in catalog snapshot',
          );
        }
        if (!record.variants.length) continue;
        const key = `${year}/${type}`;
        let row = groups.get(key);
        if (!row) {
          row = { year, type, ...emptyCounts() };
          groups.set(key, row);
        }
        for (const [, fuel, , transmission, extra] of record.variants) {
          const safety = extra?.safety;
          for (const target of [row, total]) {
            target.tuples++;
            target[hasCatalogLabel(fuel) ? 'fuelKnown' : 'fuelUnknown']++;
            target[
              hasCatalogLabel(extra?.propulsion)
                ? 'propulsionKnown'
                : 'propulsionUnknown'
            ]++;
            target[
              hasCatalogLabel(extra?.drive) ? 'driveKnown' : 'driveUnknown'
            ]++;
            if (
              typeof safety === 'number' &&
              Number.isInteger(safety) &&
              safety >= 0 &&
              safety <= 8
            ) {
              target.safetyKnown++;
              target.safetyLevels[safety]++;
            } else {
              target.safetyMissing++;
            }
            if (transmission === 1) target.automatic++;
            else if (transmission === 0) target.nonAutomatic++;
            else target.transmissionMissing++;
          }
        }
      }
    }
  }
  return {
    total,
    groups: [...groups.values()].sort(
      (a, b) => b.year - a.year || a.type.localeCompare(b.type, 'en'),
    ),
  };
}

export const coverageHeader = [
  'production_year',
  'vehicle_type_code',
  'specification_tuples',
  'safety_known',
  'safety_missing',
  ...safetyLevels.map((level) => `safety_level_${level}`),
  'transmission_automatic',
  'transmission_non_automatic_flag',
  'transmission_missing',
  'snapshot_fetched_at',
  'source_updated_at',
  'source_url',
  'catalog_counts_updated_at',
  'catalog_counts_source_url',
] as const;

export const coverageHeaderV2 = [
  'production_year',
  'vehicle_type_code',
  'specification_tuples',
  'safety_known',
  'safety_missing',
  ...safetyLevels.map((level) => `safety_level_${level}`),
  'transmission_automatic',
  'transmission_non_automatic_flag',
  'transmission_missing',
  'fuel_known',
  'fuel_unknown_or_missing',
  'propulsion_known',
  'propulsion_unknown_or_missing',
  'drive_known',
  'drive_unknown_or_missing',
  'snapshot_fetched_at',
  'source_updated_at',
  'source_url',
  'catalog_counts_updated_at',
  'catalog_counts_source_url',
] as const;

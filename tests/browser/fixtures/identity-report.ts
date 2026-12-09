import {
  modelSources,
  primary,
  resources,
  type SourceId,
} from '../../../src/data/sources';
import type { OfflineRegistryHandler } from './offline-registry';

type Scenario = {
  selector: string;
  registration: Record<string, unknown>[];
  equipment?: 'none' | 'confirmed' | 'unavailable';
  onSpecification?: (source: SourceId) => void;
};

export function identityReportFixtures({
  selector,
  registration,
  equipment = 'none',
  onSpecification,
}: Scenario) {
  const registry = new Map<string, OfflineRegistryHandler>();
  for (const source of [
    ...primary,
    ...modelSources,
    'private_cars_2',
    'history_1',
    'history_2',
    'disabledPermit',
    'safetyDiscount',
    'filters',
    'busFleet',
    'anchors',
    'recall',
  ] as const) {
    registry.set(resources[source].id, (query) => {
      if (
        query.get('offset') !== '0' ||
        query.get('limit') !== '50' ||
        query.get('sort') !== '_id asc'
      )
        throw new Error('Unexpected report paging');
      if (modelSources.some((key) => key === source)) onSpecification?.(source);
      const lookup = JSON.parse(query.get('filters') ?? 'null');
      if (source === 'private_cars_1') {
        if (
          !lookup ||
          Object.keys(lookup).length !== 1 ||
          lookup.mispar_rechev !== Number(selector)
        )
          throw new Error('Unexpected registry fixture selector');
        return {
          records: registration.map((record, i) => ({
            ...record,
            _id: i + 1,
            mispar_rechev: lookup.mispar_rechev,
          })),
          total: registration.length,
        };
      }
      if (source === 'cme') {
        if (
          !lookup ||
          Object.keys(lookup).length !== 1 ||
          lookup.mispar_tzama !== Number(selector)
        )
          throw new Error('Unexpected equipment fixture selector');
        if (equipment === 'unavailable') return { status: 400 };
        if (equipment === 'confirmed')
          return {
            records: [
              {
                _id: 1,
                mispar_tzama: lookup.mispar_tzama,
                mispar_shilda: 'synthetic-qa-cme-a',
                shilda_totzar_en_nm: 'QA equipment',
              },
            ],
            total: 1,
          };
      }
      return { records: [], total: 0 };
    });
  }
  return registry;
}

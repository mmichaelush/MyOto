import snapshot from './engine-catalog.json?raw';
import { catalog } from './catalog';
import { engineSlug } from '../domain/engine-code';

type RetiredGroup = [
  year: string,
  engineMaker: string,
  vehicleMaker: string,
  vehicleModel: string,
  rows: number,
];

type EngineSnapshot = {
  schema: number;
  retired?: [code: string, groups: RetiredGroup[]][];
  updatedAt: string;
  fetchedAt: string;
  population: number;
  sampled: number;
  skipped: number;
  entries: [code: string, variants: [key: string, observations: number][]][];
};

export const engineSnapshot: EngineSnapshot = JSON.parse(snapshot);
const variantCandidates = catalog.makes.flatMap((make) =>
  make.models.flatMap((model) =>
    model.records.map((row) => [row.id, { make, model, row }] as const),
  ),
);
const variantIndex = new Map<string, (typeof variantCandidates)[number][1]>();
const ambiguousVariants = new Set<string>();
for (const [key, variant] of variantCandidates) {
  if (ambiguousVariants.has(key)) continue;
  if (variantIndex.has(key)) {
    // The key no longer identifies exactly one catalog record.
    variantIndex.delete(key);
    ambiguousVariants.add(key);
  } else variantIndex.set(key, variant);
}

const activeByCode = new Map(engineSnapshot.entries);
const retiredByCode = new Map(engineSnapshot.retired ?? []);
export const engines = [
  ...new Set([...activeByCode.keys(), ...retiredByCode.keys()]),
]
  .sort((a, b) => a.localeCompare(b, 'en'))
  .map((code) => {
    const variants = activeByCode.get(code) ?? [];
    const retired = retiredByCode.get(code) ?? [];
    return {
      code,
      id: engineSlug(code),
      variants,
      retired,
      observed: variants.reduce((total, [, count]) => total + count, 0),
      retiredCount: retired.reduce((total, group) => total + group[4], 0),
    };
  });

type Engine = (typeof engines)[number];
const byVariant = new Map<string, Map<Engine, number>>();
for (const engine of engines) {
  for (const [key, observed] of engine.variants) {
    if (!variantIndex.has(key)) continue;
    const indexed = byVariant.get(key) ?? new Map<Engine, number>();
    indexed.set(engine, (indexed.get(engine) ?? 0) + observed);
    byVariant.set(key, indexed);
  }
}

export function engineCodesForKeys(keys: Iterable<string>) {
  return engineObservationsForKeys(keys).map(({ engine }) => engine);
}

export function engineObservationsForKeys(keys: Iterable<string>) {
  const observed = new Map<Engine, number>();
  for (const key of new Set(keys)) {
    for (const [engine, amount] of byVariant.get(key) ?? [])
      observed.set(engine, (observed.get(engine) ?? 0) + amount);
  }
  return [...observed]
    .map(([engine, count]) => ({ engine, count }))
    .sort((a, b) => a.engine.code.localeCompare(b.engine.code, 'en'));
}

export function engineModels(engine: (typeof engines)[number]) {
  const models = new Map<
    string,
    {
      make: string;
      model: string;
      modelKey: string;
      volumes: number[];
      volumePartial: boolean;
      path: string;
      year: number;
      observed: number;
    }
  >();
  let unlinked = 0;
  for (const [key, observed] of engine.variants) {
    const match = variantIndex.get(key);
    if (!match) {
      unlinked += observed;
      continue;
    }
    const { make, model, row } = match;
    const path = [make.id, model.id, row.year].join('/') + '/';
    const entry = models.get(path) ?? {
      make: make.name,
      model: model.name,
      modelKey: make.id + '/' + model.id,
      volumes: [],
      volumePartial: false,
      path,
      year: row.year,
      observed: 0,
    };
    entry.observed += observed;
    // Join exact variant IDs, and never attribute ambiguous variant specs to one code.
    if (byVariant.get(key)?.size !== 1 || !row.variants.length) {
      entry.volumePartial = true;
    } else {
      for (const [, , cc] of row.variants) {
        if (cc && cc > 0 && Number.isSafeInteger(cc)) {
          if (!entry.volumes.includes(cc)) entry.volumes.push(cc);
        } else entry.volumePartial = true;
      }
    }
    models.set(path, entry);
  }
  return {
    unlinked,
    rows: [...models.values()]
      .map((row) => ({ ...row, volumes: row.volumes.sort((a, b) => a - b) }))
      .sort(
        (a, b) =>
          b.year - a.year ||
          b.observed - a.observed ||
          a.path.localeCompare(b.path),
      ),
  };
}

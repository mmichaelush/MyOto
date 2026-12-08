import { expect, test } from 'vitest';
import { catalog } from '../../src/data/catalog';
import {
  engineCodesForKeys,
  engineModels,
  engineSnapshot,
  engines,
} from '../../src/data/engine-catalog';
import {
  auditModelEngineLinks,
  compareApplicationRouteLinks,
} from '../../scripts/audit-model-engine-links.mjs';

test('both actual catalog helpers expose the same model-year and engine routes', () => {
  const forward = new Set<string>();
  for (const make of catalog.makes)
    for (const model of make.models) {
      const byYear = new Map<number, string[]>();
      for (const { id, year } of model.records) {
        if (!byYear.has(year)) byYear.set(year, []);
        byYear.get(year)!.push(id);
      }
      for (const [year, ids] of byYear)
        for (const engine of engineCodesForKeys(ids))
          forward.add(
            JSON.stringify([`${make.id}/${model.id}/${year}/`, engine.id]),
          );
    }

  const inverse = new Set<string>();
  for (const engine of engines.filter(({ observed }) => observed > 0))
    for (const { path } of engineModels(engine).rows)
      inverse.add(JSON.stringify([path, engine.id]));
  const result = compareApplicationRouteLinks(forward, inverse);
  const source = auditModelEngineLinks(catalog, engineSnapshot);
  expect(result.agreement).toBe(source.sourceJoin.distinctModelYearCodePairs);
  expect(result.agreement).toBeGreaterThan(0);
  expect(result.forwardOnly).toBe(0);
  expect(result.inverseOnly).toBe(0);
  console.log(JSON.stringify(result));
});

test('application consistency detects a missing inverse or forward link', () => {
  expect(
    compareApplicationRouteLinks(new Set(['a', 'b']), new Set(['b', 'c'])),
  ).toEqual({
    forwardPairs: 2,
    inversePairs: 2,
    agreement: 1,
    forwardOnly: 1,
    inverseOnly: 1,
  });
});

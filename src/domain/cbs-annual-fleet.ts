import {
  annualElectricHybridTrend,
  annualFleetFlows,
  annualFleetAgeAndTransfer,
  annualStockByType,
} from '../data/cbs-annual-fleet';

const stockLabels = [
  'בנזין',
  'סולר',
  'היברידי (רגיל ונטען יחד)',
  'גז',
  'חשמלי',
] as const;
const trendLabels = [
  'חשמלי',
  'היברידי רגיל',
  'היברידי נטען (פלאג־אין)',
] as const;
type Cell = number | null;
function sum(cells: readonly Cell[]) {
  return cells.reduce<number>((result, cell) => result + (cell ?? 0), 0);
}

function buildView(
  denominator: number,
  labels: readonly string[],
  counts: readonly Cell[],
) {
  if (
    !Number.isSafeInteger(denominator) ||
    denominator <= 0 ||
    counts.length !== labels.length
  )
    throw new Error('Invalid annual fleet denominator or row.');
  if (
    counts.some(
      (value) => value !== null && (!Number.isSafeInteger(value) || value < 0),
    )
  )
    throw new Error('Invalid published annual fleet cell.');
  const shown = sum(counts);
  if (shown > denominator)
    throw new Error('CBS counts exceed the eligible total.');
  return {
    denominator,
    shown,
    remainder: denominator - shown,
    rows: labels.map((label, index) => ({
      label,
      count: counts[index],
      share: counts[index] === null ? null : counts[index] / denominator,
    })),
  };
}

export function annualStockViews(
  source: ReadonlyArray<
    readonly [string, string, number, Cell, Cell, Cell, Cell, Cell]
  > = annualStockByType,
) {
  const [national, ...types] = source;
  if (
    !national ||
    national[0] !== 'all' ||
    new Set(source.map(([id]) => id)).size !== source.length
  )
    throw new Error('Missing or repeated CBS vehicle-type group.');
  if (
    !national
      .slice(2)
      .every(
        (count, index) =>
          sum(types.map((row) => row[index + 2] as Cell)) === count,
      )
  )
    throw new Error(
      'CBS vehicle-type cells do not reconcile with the national row.',
    );

  return source.map(([id, name, denominator, ...counts]) => {
    const view = buildView(denominator, stockLabels, counts);
    if (view.remainder !== 0)
      throw new Error('CBS propulsion cells do not reconcile within type.');
    return { id, name, ...view };
  });
}

export function annualTrendViews() {
  return annualElectricHybridTrend.map(([year, total, ...counts]) => ({
    year,
    ...buildView(total, trendLabels, counts),
  }));
}

type FleetFlow = {
  year: number;
  opening: number;
  added: number;
  removed: number;
  net: number;
  closing: number;
  edition: string;
  publishedAt: string;
  url: string;
};

export function annualFleetFlowViews(
  source: readonly FleetFlow[] = annualFleetFlows,
) {
  return source.map((row, index) => {
    const { year, opening, added, removed, net, closing } = row;
    const prior = source[index - 1];
    if (
      ![year, opening, added, removed, net, closing].every(
        Number.isSafeInteger,
      ) ||
      opening <= 0 ||
      closing <= 0 ||
      added < 0 ||
      removed < 0 ||
      added - removed !== net ||
      opening + net !== closing ||
      (prior && (year !== prior.year + 1 || opening !== prior.closing))
    )
      throw new Error('Annual CBS fleet movements do not reconcile.');
    return { ...row, growth: net / opening };
  });
}

export function annualFleetAgeAndTransferViews() {
  return annualFleetAgeAndTransfer.map(
    ([id, stock2024, age2024, age2025, transferred]) => {
      const [, name, stock2025] = annualStockByType.find(
        ([type]) => type === id,
      )!;
      return {
        id,
        name,
        stock2024,
        stock2025,
        age2024,
        age2025,
        transferred,
        transferShare: transferred / stock2025,
      };
    },
  );
}

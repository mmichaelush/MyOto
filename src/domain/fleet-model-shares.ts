import type { Make } from '../data/catalog';

export const modelShareLimit = 10;
export const modelShareMinimumCell = 10;
export const modelShareMinimumDenominator = 100;
export const modelShareTypes = ['P', 'M'] as const;
type ModelShareType = (typeof modelShareTypes)[number];

type ModelCount = { key: string; label: string; active: number };
type ModelShareRow = ModelCount & {
  kind: 'model' | 'other';
  share: number | null;
};

function safeTotal(a: number, b: number) {
  const total = a + b;
  if (!Number.isSafeInteger(b) || b < 0 || !Number.isSafeInteger(total))
    throw new RangeError('Invalid active model count.');
  return total;
}

export function fleetModelShares(makes: readonly Make[]) {
  const models = { P: [] as ModelCount[], M: [] as ModelCount[] };
  const denominators = { P: 0, M: 0 };
  const seen = new Set<string>();
  for (const make of makes) {
    for (const model of make.models) {
      const key = make.id + '/' + model.id;
      if (seen.has(key)) throw new RangeError('Duplicate canonical model.');
      seen.add(key);
      const sums = { P: 0, M: 0 };
      for (const record of model.records) {
        if (record.type === 'P' || record.type === 'M') {
          sums[record.type] = safeTotal(sums[record.type], record.active);
        }
      }
      for (const type of modelShareTypes) {
        denominators[type] = safeTotal(denominators[type], sums[type]);
        if (sums[type] > 0)
          models[type].push({
            key,
            label: make.name + ' ' + model.name,
            active: sums[type],
          });
      }
    }
  }
  return modelShareTypes.map((type) => {
    const denominator = denominators[type];
    const label = modelShareTypeLabel(type);
    if (denominator < modelShareMinimumCell)
      return { type, label, denominator: null, rows: [] as ModelShareRow[] };
    const ranked = models[type]
      .filter((row) => row.active >= modelShareMinimumCell)
      .sort(
        (a, b) =>
          b.active - a.active || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
      )
      .slice(0, modelShareLimit);
    let remainder = denominator - ranked.reduce((n, row) => n + row.active, 0);
    if (remainder > 0 && remainder < modelShareMinimumCell) {
      // Merge with a ranked model so the published denominator cannot
      // reveal the exact small remainder by subtraction within this export.
      remainder += ranked.pop()!.active;
    }
    const fraction = (active: number) =>
      denominator >= modelShareMinimumDenominator ? active / denominator : null;
    const rows: ModelShareRow[] = ranked.map((row) => ({
      ...row,
      kind: 'model',
      share: fraction(row.active),
    }));
    if (remainder > 0)
      rows.push({
        key: '',
        label: 'יתר הדגמים',
        kind: 'other',
        active: remainder,
        share: fraction(remainder),
      });
    return { type, label, denominator, rows };
  });
}

function modelShareTypeLabel(type: ModelShareType) {
  return type === 'P' ? 'רכב פרטי' : 'רכב מסחרי';
}

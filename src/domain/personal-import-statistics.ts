import type { SpecialtySnapshot } from './specialty-catalog';

export const personalImportMinimum = 10;
export const personalImportPopulation =
  'רשומות בצילום מרשם כלי הרכב ביבוא אישי של משרד התחבורה';

const dimensions = [
  ['make', 'תוצר', 0],
  ['year', 'שנת ייצור', 3],
  ['vehicle-class', 'סיווג רכב במקור', 2],
] as const;

const unknownLabel = 'לא ידוע או לא תקין';

function sourceYear(revision: string) {
  const date = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(revision)?.[1];
  if (!date || !Number.isFinite(Date.parse(revision))) return null;
  const epoch = Date.parse(date);
  if (
    !Number.isFinite(epoch) ||
    new Date(epoch).toISOString().slice(0, 10) !== date
  )
    return null;
  const year = Number(date.slice(0, 4));
  return year >= 1000 ? year : null;
}

export function personalImportStatistics(snapshot: SpecialtySnapshot) {
  const referenceYear = sourceYear(snapshot.updatedAt);
  if (
    referenceYear === null ||
    !Number.isSafeInteger(snapshot.total) ||
    snapshot.total < 0
  )
    return null;

  const groups = dimensions.map(() => new Map<string, number>());
  let observed = 0;
  for (const row of snapshot.rows) {
    const count = row[4];
    if (!Number.isSafeInteger(count) || count <= 0) return null;
    observed += count;
    if (!Number.isSafeInteger(observed) || observed > snapshot.total)
      return null;
    dimensions.forEach(([, , index], dimension) => {
      const value = row[index];
      const label =
        index === 3
          ? typeof value === 'number' &&
            Number.isInteger(value) &&
            // The source groups manufacturing years as four-digit values.
            value >= 1000 &&
            value <= referenceYear
            ? String(value)
            : ''
          : typeof value === 'string'
            ? value.trim()
            : '';
      const group = groups[dimension];
      group.set(label, (group.get(label) ?? 0) + count);
    });
  }
  if (observed !== snapshot.total) return null;

  const publicTotal =
    observed === 0 || observed >= personalImportMinimum ? observed : null;
  return {
    observed: publicTotal,
    dimensions: dimensions.map(([id, label], index) => {
      const counts = groups[index];
      const unknown = counts.get('') ?? 0;
      const cells = [...counts].sort(
        (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'he'),
      );
      const visible = cells.filter(([, n]) => n >= personalImportMinimum);
      const hidden = cells.filter(([, n]) => n < personalImportMinimum);
      let pooled = hidden.reduce((sum, [, n]) => sum + n, 0);
      // Complementary suppression: take a second cell before revealing a
      // residual that would otherwise be an exact low count by subtraction.
      while (
        hidden.length &&
        (hidden.length < 2 || pooled < personalImportMinimum)
      ) {
        if (!visible.length) break;
        // Prefer a named companion, so an otherwise safe coverage measure
        // need not be hidden merely because of a sparse named category.
        const namedCompanion = visible.findLastIndex(([name]) => name !== '');
        const companionIndex =
          namedCompanion === -1 ? visible.length - 1 : namedCompanion;
        const [companion] = visible.splice(companionIndex, 1);
        hidden.push(companion);
        pooled += companion[1];
      }
      const rows = publicTotal
        ? visible.map(([value, count]) => ({
            kind: value === '' ? 'unknown' : 'named',
            value: value || unknownLabel,
            count,
          }))
        : [];
      if (publicTotal && hidden.length >= 2 && pooled >= personalImportMinimum)
        rows.push({ kind: 'pooled', value: 'סיווגים מקובצים', count: pooled });

      // An exact known/unknown split would undo suppression when the unknown
      // cell contributes to the pooled residual. Do not return that split.
      const coverage =
        publicTotal === null || hidden.some(([name]) => name === '')
          ? null
          : { known: observed - unknown, unknown };
      return {
        id,
        label,
        coverage,
        rows: rows.map((row) => ({
          ...row,
          shareOfSource: row.count / observed,
        })),
      };
    }),
  };
}

import type { SpecialtySnapshot } from './specialty-catalog';

export const personalImportMinimum = 10;
export const personalImportPopulation =
  'רשומות בצילום מרשם כלי הרכב ביבוא אישי של משרד התחבורה';

const dimensions = [
  ['make', 'תוצר', 0],
  ['year', 'שנת ייצור', 3],
  ['vehicle-class', 'סיווג רכב במקור', 2],
] as const;

export function personalImportStatistics(snapshot: SpecialtySnapshot) {
  if (!Number.isSafeInteger(snapshot.total) || snapshot.total < 0) return null;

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
            value >= 1000 &&
            value <= 9999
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

  return dimensions.map(([id, label], index) => {
    const counts = groups[index];
    const unknown = counts.get('') ?? 0;
    const named = [...counts]
      .filter(([name]) => name !== '')
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'he'));
    const visible = named.filter(([, n]) => n >= personalImportMinimum);
    let grouped = named.length - visible.length;
    let pooled = named
      .filter(([, n]) => n < personalImportMinimum)
      .reduce((sum, [, n]) => sum + n, 0);
    // If there is a small group, protect it from subtraction using the published
    // total by combining it with at least one other group before disclosing a pool.
    while (grouped && (grouped < 2 || pooled < personalImportMinimum)) {
      const companion = visible.pop();
      if (!companion) break;
      grouped++;
      pooled += companion[1];
    }
    const rows = visible.map(([value, count]) => ({
      kind: 'named',
      value,
      count,
    }));
    if (grouped >= 2 && pooled >= personalImportMinimum)
      rows.push({ kind: 'pooled', value: 'סיווגים נוספים', count: pooled });
    if (unknown)
      rows.push({ kind: 'unknown', value: 'לא צוין במקור', count: unknown });
    return {
      id,
      label,
      observed,
      known: observed - unknown,
      unknown,
      grouped,
      rows: rows.map((row) => ({
        ...row,
        shareOfSource: observed ? row.count / observed : null,
      })),
    };
  });
}

import type { RegistrationMonth } from './registrations';

type Series = Record<
  string,
  readonly (readonly [number, number])[] | undefined
>;

const validMonth = (value: number) =>
  Number.isSafeInteger(value) && /^20\d{2}(0[1-9]|1[0-2])$/.test(String(value));
const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function registrationMakerRanking(
  months: readonly RegistrationMonth[],
  modelMonths: Series,
  makeByModel: ReadonlyMap<string, { id: string; name: string }>,
  year: number,
  fetchedAt: string,
) {
  // Capture is stored in UTC by refresh-registrations. Reject nonsense dates
  // rather than deriving an apparently valid month from an invalid timestamp.
  if (!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(fetchedAt))
    return null;
  const capture = new Date(fetchedAt);
  if (
    !Number.isFinite(capture.valueOf()) ||
    capture.toISOString().slice(0, 19) !== fetchedAt.slice(0, 19)
  )
    return null;
  const captureMonth = Number(fetchedAt.slice(0, 7).replace('-', ''));

  const sourceByMonth = new Map<number, RegistrationMonth>();
  for (const row of months) {
    if (!Array.isArray(row) || row.length !== 3) return null;
    const [month, coded, uncoded] = row;
    if (
      !validMonth(month) ||
      sourceByMonth.has(month) ||
      (coded !== null && !validCount(coded)) ||
      (uncoded !== null && !validCount(uncoded)) ||
      (coded !== null &&
        uncoded !== null &&
        !Number.isSafeInteger(coded + uncoded))
    )
      return null;
    sourceByMonth.set(month, row);
  }

  // Same 36-month window retained by refresh-registrations, before excluding
  // missing and open months. Outside this window an absent row is not zero.
  const retained = [...sourceByMonth.values()]
    .sort(([a], [b]) => a - b)
    .slice(-36);
  const eligible = new Map(
    retained
      .filter(
        (row): row is [number, number, number] =>
          row[0] < captureMonth && row[1] !== null && row[2] !== null,
      )
      .map(([month, coded]) => [month, coded]),
  );
  const makeCountsByMonth = new Map<number, Map<string, number>>();
  const allModelCountsByMonth = new Map<number, number>();
  const matchedByMonth = new Map<number, number>();
  const makes = new Map<string, string>();
  for (const [path, series] of Object.entries(modelMonths)) {
    if (series === undefined) continue;
    if (!Array.isArray(series)) return null;
    const make = makeByModel.get(path);
    if (make) {
      const name = makes.get(make.id);
      if (name !== undefined && name !== make.name) return null;
      makes.set(make.id, make.name);
    }
    const seen = new Set<number>();
    for (const row of series) {
      if (!Array.isArray(row) || row.length !== 2) return null;
      const [month, count] = row;
      const coded = sourceByMonth.get(month)?.[1];
      // The refresh already combines distinct raw codes that map to one public
      // model. A duplicate aggregate row here is corrupt, not another event.
      if (
        !validMonth(month) ||
        seen.has(month) ||
        !validCount(count) ||
        coded == null
      )
        return null;
      seen.add(month);
      const total = (allModelCountsByMonth.get(month) ?? 0) + count;
      if (!Number.isSafeInteger(total) || total > coded) return null;
      allModelCountsByMonth.set(month, total);
      if (!make || !eligible.has(month) || !count) continue;
      const counts = makeCountsByMonth.get(month) ?? new Map<string, number>();
      counts.set(make.id, (counts.get(make.id) ?? 0) + count);
      makeCountsByMonth.set(month, counts);
      matchedByMonth.set(month, (matchedByMonth.get(month) ?? 0) + count);
    }
  }

  const allCurrent = [...eligible.keys()].filter(
    (month) => Math.floor(month / 100) === year,
  );
  // A closed source month with no mapped records does not establish a
  // measured zero for comparison. Keep the current-only fallback intact.
  const samePeriod = allCurrent.filter(
    (month) => matchedByMonth.has(month) && matchedByMonth.has(month - 100),
  );
  const currentMonths = samePeriod.length ? samePeriod : allCurrent;
  const priorMonths = samePeriod.map((month) => month - 100);
  if (!currentMonths.length) return null;

  const summarize = (period: number[]) => {
    const counts = new Map<string, number>();
    let coded = 0;
    let matched = 0;
    for (const month of period) {
      coded += eligible.get(month)!;
      if (!Number.isSafeInteger(coded)) return null;
      // Every group and matched total is a subset of the validated coded total.
      matched += matchedByMonth.get(month) ?? 0;
      for (const [make, count] of makeCountsByMonth.get(month) ?? []) {
        counts.set(make, (counts.get(make) ?? 0) + count);
      }
    }
    return { counts, coded, matched, months: period };
  };
  const current = summarize(currentMonths);
  const previous = priorMonths.length ? summarize(priorMonths) : null;
  if (
    !current ||
    !current.coded ||
    !current.matched ||
    (priorMonths.length && !previous)
  )
    return null;
  const rows = [...current.counts]
    .filter(([, count]) => count >= 5)
    .map(([make, currentCount]) => {
      const candidate = previous?.counts.get(make);
      const priorCount = candidate != null && candidate >= 5 ? candidate : null;
      return {
        make,
        name: makes.get(make) ?? make,
        currentCount,
        priorCount,
        shareOfCoded: currentCount / current.coded,
        change: priorCount ? currentCount / priorCount - 1 : null,
      };
    })
    .sort(
      (a, b) => b.currentCount - a.currentCount || a.make.localeCompare(b.make),
    )
    .slice(0, 20);
  return { current, previous, rows };
}

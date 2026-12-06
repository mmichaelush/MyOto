import { registrationTotal, type RegistrationMonth } from './registrations';

type Series = Record<
  string,
  readonly (readonly [number, number])[] | undefined
>;

export function registrationMakerRanking(
  months: readonly RegistrationMonth[],
  modelMonths: Series,
  makeByModel: ReadonlyMap<string, { id: string; name: string }>,
  year: number,
  fetchedAt: string,
) {
  const captureMonth = Number(fetchedAt.slice(0, 7).replace('-', ''));
  if (!/^20\d{2}(0[1-9]|1[0-2])$/.test(String(captureMonth))) return null;

  // Same 36-month window retained by refresh-registrations, before excluding
  // missing and open months. Outside this window an absent row is not zero.
  const retained = [...months].sort(([a], [b]) => a - b).slice(-36);
  const eligible = new Map(
    retained
      .filter(
        (row): row is [number, number, number] =>
          row[0] < captureMonth && registrationTotal(row) !== null,
      )
      .map(([month, coded]) => [month, coded]),
  );
  const allCurrent = [...eligible.keys()].filter(
    (month) => Math.floor(month / 100) === year,
  );
  const samePeriod = allCurrent.filter((month) => eligible.has(month - 100));
  const currentMonths = samePeriod.length ? samePeriod : allCurrent;
  const priorMonths = samePeriod.map((month) => month - 100);
  if (!currentMonths.length) return null;
  const makeCountsByMonth = new Map<number, Map<string, number>>();
  const makes = new Map<string, string>();
  for (const [path, series] of Object.entries(modelMonths)) {
    const make = makeByModel.get(path);
    if (!make) continue;
    makes.set(make.id, make.name);
    for (const [month, count] of series ?? []) {
      if (!eligible.has(month)) continue;
      const counts = makeCountsByMonth.get(month) ?? new Map();
      counts.set(make.id, (counts.get(make.id) ?? 0) + count);
      makeCountsByMonth.set(month, counts);
    }
  }
  const summarize = (period: number[]) => {
    const counts = new Map<string, number>();
    let coded = 0;
    let matched = 0;
    for (const month of period) {
      const source = eligible.get(month)!;
      const grouped = makeCountsByMonth.get(month) ?? new Map<string, number>();
      const covered = [...grouped.values()].reduce((a, b) => a + b, 0);
      if (covered > source) return null;
      coded += source;
      matched += covered;
      for (const [make, count] of grouped) {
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

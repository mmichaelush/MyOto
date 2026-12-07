export type RegistrationMonth = [
  month: number,
  coded: number | null,
  uncoded: number | null,
];

export function registrationTotal([, coded, uncoded]: RegistrationMonth) {
  return coded === null || uncoded === null ? null : coded + uncoded;
}

export function registrationYearRows(
  rows: readonly RegistrationMonth[],
  year: number,
) {
  const months = new Map<number, RegistrationMonth>();
  for (const row of rows) {
    const [month] = row;
    if (
      !Number.isInteger(month) ||
      Math.floor(month / 100) !== year ||
      month % 100 < 1 ||
      month % 100 > 12
    )
      continue;
    // Any duplicate makes that month ambiguous, including repeated identical rows.
    months.set(month, months.has(month) ? [month, null, null] : row);
  }
  return [...months.values()].sort((a, b) => a[0] - b[0]);
}

export function registrationCoverage(
  rows: readonly RegistrationMonth[],
  year: number,
) {
  const totals = new Map(
    registrationYearRows(rows, year).map((row) => [
      row[0],
      registrationTotal(row),
    ]),
  );
  const missing: number[] = [];
  let total = 0;
  for (let month = 1; month <= 12; month++) {
    const value = totals.get(year * 100 + month);
    if (value == null) missing.push(month);
    else total += value;
  }
  return { months: 12 - missing.length, missing, total };
}

export function registrationMatchedMonths(
  rows: readonly RegistrationMonth[],
  year: number,
) {
  const previous = new Map(
    registrationYearRows(rows, year - 1).map((row) => [
      row[0],
      registrationTotal(row),
    ]),
  );
  return registrationYearRows(rows, year).flatMap((row) => {
    const month = row[0];
    const previousMonth = month - 100;
    const current = registrationTotal(row);
    const prior = previous.get(previousMonth);
    if (current === null || prior == null) return [];
    return [
      {
        month,
        previousMonth,
        current,
        previous: prior,
        change: prior ? current / prior - 1 : null,
      },
    ];
  });
}

export function registrationComparison(
  rows: RegistrationMonth[],
  year: number,
) {
  const matches = registrationMatchedMonths(rows, year);
  const currentTotal = matches.reduce((sum, match) => sum + match.current, 0);
  const previousTotal = matches.reduce((sum, match) => sum + match.previous, 0);
  return {
    months: matches.length,
    currentTotal,
    previousTotal,
    change: previousTotal ? currentTotal / previousTotal - 1 : null,
  };
}

type CatalogMake = {
  id: string;
  models: readonly { id: string; records: readonly { id: string }[] }[];
};

export function registrationModelIndex(makes: readonly CatalogMake[]) {
  const index = new Map<string, string | null>();
  for (const make of makes) {
    for (const model of make.models) {
      const path = make.id + '/' + model.id;
      for (const row of model.records) {
        const key = row.id.split('/').slice(0, 3).join('/');
        if (!index.has(key)) index.set(key, path);
        else if (index.get(key) !== path) index.set(key, null);
      }
    }
  }
  return index;
}

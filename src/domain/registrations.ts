export type RegistrationMonth = [
  month: number,
  coded: number | null,
  uncoded: number | null,
];

export function registrationTotal([, coded, uncoded]: RegistrationMonth) {
  return coded === null || uncoded === null ? null : coded + uncoded;
}

export function registrationMatchedMonths(
  rows: RegistrationMonth[],
  year: number,
) {
  const previous = new Map(
    rows
      .filter(([month]) => Math.floor(month / 100) === year - 1)
      .map((row) => [row[0] % 100, registrationTotal(row)]),
  );
  return rows
    .filter(([month]) => Math.floor(month / 100) === year)
    .flatMap((row) => {
      const month = row[0];
      const current = registrationTotal(row);
      const prior = previous.get(month % 100);
      if (current === null || prior == null) return [];
      return [
        {
          month,
          previousMonth: (year - 1) * 100 + (month % 100),
          current,
          previous: prior,
          change: prior ? current / prior - 1 : null,
        },
      ];
    })
    .sort((a, b) => a.month - b.month);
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

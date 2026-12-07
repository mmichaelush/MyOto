type NationalMonth = readonly [number, number | null, number | null];
type ModelMonth = readonly [number, number];

type ModelRegistrationSnapshot = {
  catalogRevision: string;
  fetchedAt: string;
  updatedAt: { monthly: string; monthlyNoModel: string };
  months: readonly NationalMonth[];
  modelMonths: Readonly<Record<string, readonly ModelMonth[] | undefined>>;
};

const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const validMonth = (value: number) =>
  Number.isSafeInteger(value) && /^20\d{2}(0[1-9]|1[0-2])$/.test(String(value));

function observationMoment(value: unknown, requireUtc = false) {
  if (typeof value !== 'string') return null;
  // CKAN revision metadata is timezone-less. Validate it as a civil timestamp
  // and use its recorded calendar month, rather than the host's time zone.
  const stamp =
    /^(20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,6})?(Z?)$/.exec(value);
  if (!stamp || (requireUtc && stamp[2] !== 'Z')) return null;
  const second = stamp[1];
  const date = new Date(second + 'Z');
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 19) !== second
  )
    return null;
  return { month: Number(second.slice(0, 7).replace('-', '')), second };
}

export function modelRegistrationComparison(
  snapshot: ModelRegistrationSnapshot,
  catalogRevision: string,
  modelPath: string,
) {
  if (
    !catalogRevision ||
    snapshot.catalogRevision !== catalogRevision ||
    !Array.isArray(snapshot.months)
  )
    return null;
  const captured = observationMoment(snapshot.fetchedAt, true);
  const codedObserved = observationMoment(snapshot.updatedAt?.monthly);
  const uncodedObserved = observationMoment(snapshot.updatedAt?.monthlyNoModel);
  if (
    !captured ||
    !codedObserved ||
    !uncodedObserved ||
    codedObserved.second > captured.second ||
    uncodedObserved.second > captured.second
  )
    return null;
  const firstOpen = Math.min(
    captured.month,
    codedObserved.month,
    uncodedObserved.month,
  );
  const national = new Map<number, NationalMonth>();
  for (const row of snapshot.months) {
    if (!Array.isArray(row) || row.length !== 3) return null;
    const [month, coded, uncoded] = row;
    if (
      !validMonth(month) ||
      national.has(month) ||
      (coded !== null && !validCount(coded)) ||
      (uncoded !== null && !validCount(uncoded)) ||
      (coded !== null &&
        uncoded !== null &&
        !Number.isSafeInteger(coded + uncoded))
    )
      return null;
    national.set(month, [month, coded, uncoded]);
  }
  const eligible = new Set(
    [...national.keys()]
      .sort((a, b) => a - b)
      .slice(-36)
      .filter((month) => {
        const [, coded, uncoded] = national.get(month)!;
        return month < firstOpen && coded !== null && uncoded !== null;
      }),
  );
  if (!eligible.size) return null;
  const last = Math.max(...eligible);
  const year = Math.floor(last / 100);
  const closedMonths = last % 100;

  // Upstream registrationModelIndex omits ambiguous code-to-path mappings.
  // Use that exact released path, without merging model names or aliases.
  const series = snapshot.modelMonths?.[modelPath];
  if (!Array.isArray(series)) return null;
  const byMonth = new Map<number, number>();
  for (const row of series) {
    if (!Array.isArray(row) || row.length !== 2) return null;
    const [month, count] = row;
    const coded = national.get(month)?.[1];
    if (
      !validMonth(month) ||
      byMonth.has(month) ||
      !validCount(count) ||
      coded == null ||
      count > coded
    )
      return null;
    byMonth.set(month, count);
  }

  let current = 0;
  let prior = 0;
  for (let month = 1; month <= closedMonths; month++) {
    const currentMonth = year * 100 + month;
    const priorMonth = currentMonth - 100;
    if (!eligible.has(currentMonth) || !eligible.has(priorMonth)) return null;
    const a = byMonth.get(currentMonth);
    const b = byMonth.get(priorMonth);
    if (a === undefined || b === undefined) return null;
    current += a;
    prior += b;
    if (!validCount(current) || !validCount(prior)) return null;
  }
  if (current < 100 || prior < 100) return null;
  return {
    year,
    closedMonths,
    current,
    prior,
    change: (current - prior) / prior,
  };
}

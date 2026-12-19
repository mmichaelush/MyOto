// This floor is a display policy for existing public-registry aggregates.
// It does not anonymize records or authorize publication of private data.
export const minimumPublicSampleSize = 20;
export const publicSampleOther = 'קטגוריות נוספות';
export const publicSamplePooled = 'קטגוריות שאוחדו';

type Bucket = readonly [label: string, count: number];
const reservedLabels = new Set([publicSampleOther, publicSamplePooled]);

export function publicSampleBuckets(
  entries: Iterable<Bucket>,
  total: number,
): [string, number][] {
  if (!Number.isSafeInteger(total) || total < minimumPublicSampleSize)
    return [];

  const counts = new Map<string, number>();
  let accounted = 0;
  let residual = 0;
  let alreadyPooled = false;
  for (const [label, count] of entries) {
    if (!label || !Number.isSafeInteger(count) || count < 0) return [];
    accounted += count;
    if (accounted > total) return [];
    if (reservedLabels.has(label)) {
      residual += count;
      alreadyPooled ||= label === publicSamplePooled;
    } else {
      counts.set(label, (counts.get(label) ?? 0) + count);
    }
  }
  if (accounted !== total) return [];
  const named = [...counts]
    .filter(([, n]) => {
      if (n < 5) residual += n;
      return n >= 5;
    })
    .sort(([a, n], [b, m]) => m - n || (a < b ? -1 : a > b ? 1 : 0));
  if (residual > 0 && residual < 5) {
    const smallest = named.pop();
    if (!smallest) return [];
    residual += smallest[1];
    alreadyPooled = true;
  }
  if (residual > 0)
    named.push([
      alreadyPooled ? publicSamplePooled : publicSampleOther,
      residual,
    ]);
  return named;
}

export function publicSampleNamedLabels(values: Iterable<Bucket>): Set<string> {
  return new Set(
    [...values]
      .filter(([name]) => !reservedLabels.has(name))
      .map(([name]) => name),
  );
}

type JointBucket = [trim: string, owner: string, count: number];

export function publicSampleJoint(
  entries: readonly JointBucket[],
  trims: readonly Bucket[],
  owners: readonly Bucket[],
  total: number,
): JointBucket[] {
  // Exact marginals may reveal an omitted joint cell by subtraction.
  // Publish only case where every positive cell is shown and reconciles.
  if (
    !Array.isArray(entries) ||
    !Number.isSafeInteger(total) ||
    total < minimumPublicSampleSize
  )
    return [];
  const rows = new Map(trims);
  const columns = new Map(owners);
  if (
    rows.size !== trims.length ||
    columns.size !== owners.length ||
    [...trims, ...owners].some(
      ([label, count]) =>
        !label ||
        reservedLabels.has(label) ||
        !Number.isSafeInteger(count) ||
        count < 5,
    )
  )
    return [];

  const seen = new Set<string>();
  let accounted = 0;
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 3) return [];
    const [trim, owner, count] = entry;
    const row = rows.get(trim);
    const column = columns.get(owner);
    const key = JSON.stringify([trim, owner]);
    if (
      seen.has(key) ||
      row === undefined ||
      column === undefined ||
      !Number.isSafeInteger(count) ||
      count < 5 ||
      count > row ||
      count > column
    )
      return [];
    seen.add(key);
    rows.set(trim, row - count);
    columns.set(owner, column - count);
    accounted += count;
  }
  if (
    accounted !== total ||
    [...rows.values(), ...columns.values()].some((count) => count !== 0)
  )
    return [];
  return [...entries];
}

type StoredSample = {
  n: number;
  colors: Bucket[];
  ownership: Bucket[];
  fuel: Bucket[];
  trims: Bucket[];
  ownershipByTrim?: [trim: string, owner: string, count: number][];
  mileage?: {
    n: number | null;
    bands?: readonly (readonly [number, number])[];
  } | null;
};

export function projectMileageCoverage<T extends StoredSample['mileage']>(
  mileage: T,
  sampleSize: number,
) {
  if (!mileage) return mileage;
  const missing = mileage.n === null ? null : sampleSize - mileage.n;
  if (missing === null || (missing > 0 && missing < 5)) {
    // Exact band counts sum to the withheld number of usable readings.
    return { ...mileage, n: null, bands: undefined };
  }
  return mileage;
}

export function projectPublicSample<T extends StoredSample>(sample: T) {
  const colors = publicSampleBuckets(sample.colors, sample.n);
  const ownership = publicSampleBuckets(sample.ownership, sample.n);
  const fuel = publicSampleBuckets(sample.fuel, sample.n);
  const trims = publicSampleBuckets(sample.trims, sample.n);
  const ownershipByTrim =
    sample.ownershipByTrim === undefined
      ? undefined
      : publicSampleJoint(sample.ownershipByTrim, trims, ownership, sample.n);
  const mileage = projectMileageCoverage(sample.mileage, sample.n);
  return {
    ...sample,
    colors,
    ownership,
    fuel,
    trims,
    ownershipByTrim,
    mileage,
  };
}

// Carried-forward cohorts are serialized directly by the monthly job, before
// the public build projection runs. Leave all non-joint values untouched.
export function sanitizeStoredJoint<T extends StoredSample>(sample: T) {
  const { ownershipByTrim } = sample;
  if (ownershipByTrim === undefined) return sample;
  if (!Array.isArray(ownershipByTrim))
    return { ...sample, ownershipByTrim: [] };
  const safe = publicSampleJoint(
    ownershipByTrim,
    publicSampleBuckets(sample.trims, sample.n),
    publicSampleBuckets(sample.ownership, sample.n),
    sample.n,
  );
  if (safe.length === ownershipByTrim.length) return sample;
  return { ...sample, ownershipByTrim: safe };
}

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

type StoredSample = {
  n: number;
  colors: Bucket[];
  ownership: Bucket[];
  fuel: Bucket[];
  trims: Bucket[];
  ownershipByTrim?: [trim: string, owner: string, count: number][];
};

export function projectPublicSample<T extends StoredSample>(sample: T) {
  const colors = publicSampleBuckets(sample.colors, sample.n);
  const ownership = publicSampleBuckets(sample.ownership, sample.n);
  const fuel = publicSampleBuckets(sample.fuel, sample.n);
  const trims = publicSampleBuckets(sample.trims, sample.n);
  const owners = publicSampleNamedLabels(ownership);
  const trimLabels = publicSampleNamedLabels(trims);
  const ownershipByTrim = sample.ownershipByTrim?.filter(
    ([trim, owner, n]) =>
      trimLabels.has(trim) &&
      owners.has(owner) &&
      Number.isSafeInteger(n) &&
      n >= 5,
  );
  return { ...sample, colors, ownership, fuel, trims, ownershipByTrim };
}

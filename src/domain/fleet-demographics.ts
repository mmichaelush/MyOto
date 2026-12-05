import type { FleetCell } from './fleet';

const minimumManufacturingYear = 1900;
const ageMinimum = 100;
const makeMinimum = 10;
const shareMinimum = 100;

type SnapshotCoverage = {
  eligible: number;
  known: number;
};

function coverage({ eligible, known }: SnapshotCoverage) {
  return {
    eligible,
    known,
    unknown: eligible - known,
    fraction: eligible ? known / eligible : undefined,
  };
}

function summarizeAge(
  ageCounts: Map<number, number>,
  totals: SnapshotCoverage,
) {
  const basis = { ...coverage(totals), minimum: ageMinimum };
  const { known } = totals;
  if (known < ageMinimum)
    return { ...basis, status: known ? 'sparse' : 'unavailable' } as const;

  const ages = [...ageCounts].sort(([a], [b]) => a - b);
  const mean = ages.reduce((sum, [age, n]) => sum + (n / known) * age, 0);

  function ageAt(index: number) {
    let seen = 0;
    for (const [age, n] of ages) {
      seen += n;
      if (index < seen) return age;
    }
    throw new RangeError('Age quantile index exceeds observed coverage.');
  }
  function quantile(probability: number) {
    const index = probability * (known - 1);
    const lowerIndex = Math.floor(index);
    const lower = ageAt(lowerIndex);
    return lower + (index - lowerIndex) * (ageAt(Math.ceil(index)) - lower);
  }

  return {
    ...basis,
    status: 'available',
    mean,
    median: quantile(0.5),
    deciles: Array.from({ length: 9 }, (_, index) =>
      quantile((index + 1) / 10),
    ),
  } as const;
}

/** The eligible audience is the active stock represented by these aggregate cells. */
export function fleetDemographics(
  cells: readonly FleetCell[],
  snapshotYear: number,
) {
  if (
    !Number.isSafeInteger(snapshotYear) ||
    snapshotYear < minimumManufacturingYear
  )
    throw new RangeError('Invalid fleet snapshot year.');

  const ageCounts = new Map<number, number>();
  const makeCounts = new Map<string, number>();
  let eligible = 0;
  let knownAge = 0;
  let knownMake = 0;
  for (const [make, year, , active] of cells) {
    if (!Number.isSafeInteger(active) || active < 0)
      throw new RangeError('Invalid active fleet count.');
    if (!active) continue;
    eligible += active;

    if (
      Number.isSafeInteger(year) &&
      year >= minimumManufacturingYear &&
      year <= snapshotYear
    ) {
      const age = snapshotYear - year;
      ageCounts.set(age, (ageCounts.get(age) ?? 0) + active);
      knownAge += active;
    }

    const makeId = make.trim();
    if (makeId) {
      makeCounts.set(makeId, (makeCounts.get(makeId) ?? 0) + active);
      knownMake += active;
    }
  }

  if (!Number.isSafeInteger(eligible))
    throw new RangeError('Active fleet total exceeds the supported range.');

  const makes = [...makeCounts]
    .filter(([, active]) => active >= makeMinimum)
    .map(([make, active]) => ({
      make,
      active,
      share: eligible >= shareMinimum ? active / eligible : undefined,
    }))
    .sort((a, b) => b.active - a.active || a.make.localeCompare(b.make, 'en'));
  return {
    snapshotYear,
    age: summarizeAge(ageCounts, { eligible, known: knownAge }),
    makes: {
      ...coverage({ eligible, known: knownMake }),
      minimum: makeMinimum,
      shareMinimum,
      suppressedGroups: makeCounts.size - makes.length,
      rows: makes,
    },
  };
}

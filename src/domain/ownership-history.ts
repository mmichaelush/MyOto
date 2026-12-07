import type { Row, Scalar } from '../data/types';
import { registryVehicleDateBounds } from './inspection-date';
import type { Report } from './report';

type Precision = 'year' | 'quarter' | 'month' | 'day';
export type OwnershipPeriod =
  | { raw: Scalar; valid: false }
  | {
      raw: Scalar;
      valid: true;
      precision: Precision;
      earliest: number;
      latest: number;
    };

const dayMs = 86_400_000;
const monthName = new Intl.DateTimeFormat('he-IL', {
  month: 'long',
  timeZone: 'UTC',
});

/** Raw calendar shape does not by itself establish the source's precision. */
export function parseOwnershipPeriod(
  raw: Scalar = null,
  sourcePrecision: 'quarter' | 'as-reported' = 'quarter',
): OwnershipPeriod {
  const text = String(raw ?? '').trim();
  const quarter = /^(\d{4})[-/]?Q([1-4])$/i.exec(text);
  const compact = /^(\d{4})(\d{2})(\d{2})?$/.exec(text);
  const separated = /^(\d{4})([-/])(\d{1,2})(?:\2(\d{1,2}))?$/.exec(text);
  const yearOnly = /^(\d{4})$/.exec(text);
  const match = quarter ?? compact ?? separated ?? yearOnly;
  if (!match) return { raw, valid: false };
  const year = Number(match[1]);
  const month = quarter
    ? (Number(quarter[2]) - 1) * 3 + 1
    : Number(compact?.[2] ?? separated?.[3] ?? 1);
  const day = Number(compact?.[3] ?? separated?.[4] ?? 1);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1000 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return { raw, valid: false };

  const precision = yearOnly
    ? 'year'
    : quarter || sourcePrecision === 'quarter'
      ? 'quarter'
      : compact?.[3] || separated?.[4]
        ? 'day'
        : 'month';
  if (precision === 'day')
    return { raw, valid: true, precision, earliest: +date, latest: +date };
  const start =
    precision === 'year'
      ? 0
      : precision === 'quarter'
        ? Math.floor((month - 1) / 3) * 3
        : month - 1;
  const width = precision === 'year' ? 12 : precision === 'quarter' ? 3 : 1;
  return {
    raw,
    valid: true,
    precision,
    earliest: Date.UTC(year, start, 1),
    latest: Date.UTC(year, start + width, 1) - dayMs,
  };
}

const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);

export function ownershipPeriodLabel(period: OwnershipPeriod): string {
  if (!period.valid) return 'מועד לא זמין';
  const year = new Date(period.earliest).getUTCFullYear();
  if (period.precision === 'year') return String(year);
  if (period.precision === 'day')
    return utcDay(period.earliest).split('-').reverse().join('/');
  const first = monthName.format(period.earliest);
  if (period.precision === 'month') return first + ' ' + year;
  return first + '–' + monthName.format(period.latest) + ' ' + year;
}

const jerusalemDate = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Jerusalem',
});

function jerusalemDay(now: Date) {
  const values = jerusalemDate.formatToParts(now);
  const part = (type: string) =>
    Number(values.find((value) => value.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day'));
}

export function ownershipHistory(rows: readonly Row[], now = new Date()) {
  if (!rows.length) return [];
  const today = jerusalemDay(now);
  const seen = new Set<string>();
  const events = rows.flatMap((row) => {
    // Only a repeated provider row ID and exactly identical payload certify a
    // transport duplicate. Same quarter/type alone never does.
    if (typeof row._id === 'string' || typeof row._id === 'number') {
      const id = JSON.stringify(
        Object.entries(row).sort(([a], [b]) => a.localeCompare(b)),
      );
      if (seen.has(id)) return [];
      seen.add(id);
    }
    const period = parseOwnershipPeriod(row.baalut_dt);
    const future = period.valid && period.earliest > today;
    const type = typeof row.baalut === 'string' ? row.baalut.trim() : '';
    return [{ row, period, future, type, dealer: /^סוחר(?:\s|$)/.test(type) }];
  });
  const order = ({ period, future }: (typeof events)[number]) =>
    period.valid && !future ? period.earliest : -Infinity;
  return events.sort((a, b) => order(b) - order(a));
}

// Ownership rows identify a plate, not a chassis. Only flag dates wholly
// before both credible registry facts, not an overlap or a single early date.
function ownershipChronologyBounds(report: Report, today: Date) {
  const id = report.identity;
  if (
    report.domain !== 'registration' ||
    id !== 'private_cars_1' ||
    report.status !== 'listed' ||
    !report.sources[id] ||
    report.sources[id].issue ||
    report.separated.includes(id) ||
    report.unverified.includes(id) ||
    report.sources.personalImport?.rows.length ||
    String(report.fields.sug_yevu?.chosen.value ?? '').includes('אישי')
  )
    return [];
  return registryVehicleDateBounds(report, today);
}

export function reportedOwnershipHistory(report: Report, today = new Date()) {
  const bounds = ownershipChronologyBounds(report, today);
  return ownershipHistory(report.ownership, today).map((event) => ({
    ...event,
    chronologySuspect:
      event.period.valid &&
      !event.future &&
      bounds.length === 2 &&
      bounds.every(
        (bound) =>
          bound !== undefined &&
          event.period.valid &&
          event.period.latest < bound,
      ),
  }));
}

type OwnershipEvent = ReturnType<typeof ownershipHistory>[number];

export function ownershipOverlap(a: OwnershipEvent, b: OwnershipEvent) {
  return (
    a.period.valid &&
    b.period.valid &&
    !a.future &&
    !b.future &&
    a.period.earliest <= b.period.latest &&
    b.period.earliest <= a.period.latest
  );
}

export function ownershipGap(a: OwnershipEvent, next?: OwnershipEvent) {
  if (
    !next ||
    !a.period.valid ||
    !next.period.valid ||
    a.future ||
    next.future ||
    ownershipOverlap(a, next)
  )
    return '—';
  const low = (next.period.earliest - a.period.latest) / dayMs;
  const high = (next.period.latest - a.period.earliest) / dayMs;
  return low === high ? String(low) : low + '–' + high;
}

export function exportOwnershipPeriods(
  source: readonly Row[] | Report,
  today = new Date(),
) {
  function isReport(input: typeof source): input is Report {
    return !Array.isArray(input);
  }
  const events = isReport(source)
    ? reportedOwnershipHistory(source, today)
    : ownershipHistory(source, today).map((event) => ({
        ...event,
        chronologySuspect: false,
      }));
  return events.map(({ row, period, future, chronologySuspect }) => ({
    raw: period.raw,
    ownershipType: row.baalut ?? null,
    precision: period.valid ? period.precision : null,
    earliest: period.valid ? utcDay(period.earliest) : null,
    latest: period.valid ? utcDay(period.latest) : null,
    status: chronologySuspect
      ? 'chronology-suspect'
      : future
        ? 'future'
        : period.valid
          ? 'reported'
          : 'invalid',
    identity: 'plate-only',
  }));
}

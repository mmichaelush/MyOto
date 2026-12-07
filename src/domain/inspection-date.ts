import type { Scalar } from '../data/types';
import type { Report } from './report';

const localCalendar = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Jerusalem',
});

// mivchan_acharon_dt describes an inspection already performed. It is not
// tokef_dt (the license's future validity end), nor an odometer measurement date.
export function registryInspectionEvidence(value: Scalar, now = new Date()) {
  const text = String(value ?? '').trim();
  // This field records a calendar day, not an instant: validate timestamp
  // decoration but retain the reported day even if an offset crosses midnight.
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/.exec(
      text,
    ) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (!match) return { kind: 'invalid', date: undefined } as const;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  )
    return { kind: 'invalid', date: undefined } as const;
  const dayText = match.slice(1).join('-');
  return {
    kind: dayText > localCalendar.format(now) ? 'future' : 'occurred',
    date: dayText,
    order: parsed.valueOf(),
  } as const;
}

// The two bounds represent different facts. Neither is an ownership record;
// the first possible day of a partial bound is only used for comparison.
export function registryVehicleDateBounds(
  report: Pick<Report, 'fields' | 'identity'>,
  today: Date,
) {
  return (['rishum_rishon_dt', 'moed_aliya_lakvish'] as const).map((field) => {
    const anchor = report.fields[field];
    if (
      !report.identity ||
      !anchor ||
      anchor.conflicting ||
      anchor.chosen.source !== report.identity ||
      anchor.chosen.confidence !== 'registry'
    )
      return undefined;
    const text = String(anchor.chosen.value ?? '')
      .trim()
      .replace(/^(\d{4})-(\d)$/, '$1-0$2');
    const month = /^(\d{4})-?(\d{2})$/.exec(text);
    const bound = registryInspectionEvidence(
      month ? `${month[1]}-${month[2]}-01` : text,
      today,
    );
    return bound.kind === 'occurred' ? bound.order : undefined;
  });
}

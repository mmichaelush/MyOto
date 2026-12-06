const calendar = /^(\d{4})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/;
const time =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3])(?::([0-5]\d)(?::([0-5]\d)(\.\d{1,3})?)?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function calendarDate(value) {
  const match = calendar.exec(value);
  if (!match || match[1] === '0000') return false;
  if (!match[3]) return true;
  const date = new Date(value + 'T00:00:00Z');
  return (
    Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
  );
}

function instant(value) {
  const match = time.exec(value);
  if (!match || !calendarDate(match[1])) throw new Error('Invalid timestamp');
  const [, day, hour, minute, second, fraction, zone] = match;
  const parsed = new Date(
    `${day}T${hour}:${minute ?? '00'}:${second ?? '00'}${fraction ?? ''}${zone}`,
  );
  if (!Number.isFinite(parsed.valueOf())) throw new Error('Invalid timestamp');
  return parsed;
}

export function normalizedDate(value) {
  if (value === null) return null;
  // Retain the written precision; validate calendar dates independently of timestamps.
  const canonical = value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  if (!canonical.includes('T')) {
    if (!calendarDate(canonical)) throw new Error('Invalid calendar date');
    return canonical;
  }
  instant(canonical);
  return canonical;
}

export function observedInstant(value) {
  return instant(value).toISOString();
}

// Date-only values carry civil-calendar precision but no independent zone.
// Don't replace those dates with invented days, times or UTC offsets.
export function definitelyLater(left, right) {
  if (left === null || right === null) return false;
  const leftTime = time.exec(left);
  const rightTime = time.exec(right);
  if (leftTime && rightTime) {
    const [, , , minute, second, fraction] = rightTime;
    const precisionMs = fraction
      ? 10 ** (4 - fraction.length)
      : second
        ? 1000
        : minute
          ? 60_000
          : 3_600_000;
    return instant(left).valueOf() >= instant(right).valueOf() + precisionMs;
  }
  const precision = Math.min(
    leftTime ? 10 : left.length,
    rightTime ? 10 : right.length,
  );
  return left.slice(0, precision) > right.slice(0, precision);
}

export const measurementAfterObservation = definitelyLater;

export function dateComparisonKey(value) {
  if (value === null) return null;
  try {
    const canonical = normalizedDate(value);
    const match = time.exec(canonical);
    if (!match) return canonical;
    const [, , , minute, second, fraction] = match;
    const precision = fraction
      ? 'fraction-' + fraction.length
      : second
        ? 'second'
        : minute
          ? 'minute'
          : 'hour';
    return precision + ':' + instant(canonical).toISOString();
  } catch {
    // Preserve legacy noncanonical values as distinct evidence.
    return value;
  }
}

const vinShape = /^[A-HJ-NPR-Z0-9]{17}$/;
const placeholderText =
  /TEST|SYNTHET|PLACEHOLDER|DUMMY|UNKNOWN|UNAVAL|FAKE|NOTAPPL/;
const placeholderVins = new Set([
  '12345678901234567',
  '01234567890123456',
  '98765432109876543',
  'ABCDEFGHJKLMNPRST',
]);

function compact(value) {
  if (typeof value !== 'string' || !/^[\x00-\x7f]+$/.test(value)) return null;
  return value.toUpperCase().replace(/[\s-]/g, '');
}

function placeholder(value) {
  return (
    /0{8,}/.test(value) ||
    placeholderText.test(value) ||
    [1, 2, 3, 4].some(
      (width) =>
        value ===
        value.slice(0, width).repeat(value.length).slice(0, value.length),
    )
  );
}

export function standardVin(value) {
  const key =
    typeof value === 'string' && /^[\x00-\x7f]+$/.test(value)
      ? value.trim().toUpperCase()
      : null;
  return key &&
    vinShape.test(key) &&
    !placeholderVins.has(key) &&
    !placeholder(key)
    ? key
    : null;
}

export function historicalChassis(value) {
  const key = compact(value);
  return key &&
    /^[A-Z0-9]{6,16}$/.test(key) &&
    !placeholder(key) &&
    !'012345678901234567890123456789'.includes(key) &&
    !'987654321098765432109876543210'.includes(key)
    ? key
    : null;
}

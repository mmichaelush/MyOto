import resources from './resources.json' with { type: 'json' };
import type { Filter, Row, Scalar } from './types';

export { resources };
export type SourceId = keyof typeof resources;

export const primary = [
  'private_cars_1',
  'publicTransport',
  'twoWheeled',
  'heavy',
  'personalImport',
  'offRoad_1',
  'offRoad_3',
  'offRoad_2',
  'frozen_with_model',
  'frozen_no_model',
  'cme',
] as const;
export const statuses = [
  'offRoad_1',
  'offRoad_3',
  'offRoad_2',
  'frozen_with_model',
  'frozen_no_model',
] as const;
export const modelSources = [
  'modelDetails',
  'modelCounts',
  'importers',
] as const;

export function plateFilter(id: SourceId, plate: string): Filter {
  switch (id) {
    case 'offRoad_2':
    case 'offRoad_3':
      return {
        mispar_rechev: [
          ...new Set([plate, plate.padStart(7, '0'), plate.padStart(8, '0')]),
        ],
      };
    case 'cme':
      return { mispar_tzama: Number(plate) };
    case 'recall':
      return { MISPAR_RECHEV: Number(plate) };
    case 'disabledPermit':
      return { 'MISPAR RECHEV': Number(plate) };
    case 'busFleet':
      return { bus_license_id: Number(plate) };
    default:
      return { mispar_rechev: Number(plate) };
  }
}

export function modelFilter(row: Row): Filter | undefined {
  const { sug_degem, tozeret_cd, degem_cd, shnat_yitzur } = row;
  const numeric = (value: Scalar | undefined) =>
    /^\d+$/.test(String(value)) && Number(value) > 0;
  if (
    (sug_degem !== 'M' && sug_degem !== 'P') ||
    ![tozeret_cd, degem_cd, shnat_yitzur].every(numeric)
  )
    return;
  if (Number(degem_cd) === 9999 || Number(shnat_yitzur) < 1900) return;
  return {
    sug_degem,
    tozeret_cd: Number(tozeret_cd),
    degem_cd: Number(degem_cd),
    shnat_yitzur: Number(shnat_yitzur),
  };
}

export const chassisFieldKeys: readonly string[] = [
  'misgeret',
  'mispar_shilda',
  'shilda',
];

// The exact source/field roles are documented in VEHICLE_DATA_API_RESEARCH.md.
const registryChassis: Partial<Record<SourceId, string>> = {
  private_cars_1: 'misgeret',
  personalImport: 'shilda',
  offRoad_1: 'misgeret',
  offRoad_2: 'misgeret',
  offRoad_3: 'misgeret',
  frozen_with_model: 'misgeret',
  frozen_no_model: 'mispar_shilda',
  heavy: 'mispar_shilda',
  cme: 'mispar_shilda',
  twoWheeled: 'misgeret',
};

export type ChassisEvidence =
  | { kind: 'vin' | 'historical'; value: string }
  | { kind: 'absent' | 'unclassified' | 'conflicting' };

function qualifiedIdentifier(raw: Scalar | undefined) {
  if (typeof raw !== 'string') return;
  const rawText = raw.trim();
  // Allow grouped values, not leading/trailing punctuation or arbitrary tokens.
  if (!/^[A-Za-z0-9]+(?:[ -][A-Za-z0-9]+)*$/.test(rawText)) return;
  const text = rawText.toUpperCase();
  const value = text.replace(/[ -]/g, '');
  if (value.length >= 6 && value.length <= 30 && !/^(.)\1+$/.test(value))
    return { text, value };
}

export function chassisEvidence(row: Row, source?: SourceId): ChassisEvidence {
  const supplied = chassisFieldKeys.some(
    (key) => row[key] != null && String(row[key]).trim() !== '',
  );
  if (!supplied) return { kind: 'absent' };
  const values = chassisFieldKeys
    .map((key) => qualifiedIdentifier(row[key]))
    .filter((entry) => entry !== undefined);
  if (new Set(values.map(({ value }) => value)).size > 1)
    return { kind: 'conflicting' };

  const field = source && registryChassis[source];
  const native = field && qualifiedIdentifier(row[field]);
  if (!native) return { kind: 'unclassified' };
  if (/^[A-HJ-NPR-Z0-9]{17}$/.test(native.text))
    return { kind: 'vin', value: native.value };
  // A non-VIN may be a historical chassis only in a documented chassis field.
  return { kind: 'historical', value: native.value };
}

export function vin(row: Row, source?: SourceId) {
  const evidence = chassisEvidence(row, source);
  return 'value' in evidence ? evidence.value : undefined;
}

export type IdentityMatch =
  'verified' | 'candidate' | 'unknown' | 'different' | 'conflicting';

const code = (value: Scalar | undefined) =>
  /^\d+$/.test(String(value)) &&
  Number(value) > 0 &&
  ![8888, 9999].includes(Number(value))
    ? Number(value)
    : undefined;

type QualifiedChassis = Extract<ChassisEvidence, { value: string }>;

export function compareQualifiedChassis(
  left: QualifiedChassis,
  right: QualifiedChassis,
): 'different' | 'conflicting' | 'verified' {
  if (left.value !== right.value) return 'different';
  // The same characters are not proof when the source contracts assign
  // different identity kinds, e.g. a historical token vs a native VIN.
  return left.kind === right.kind ? 'verified' : 'conflicting';
}

export function identityMatch(
  a: Row,
  b: Row,
  sourceA?: SourceId,
  sourceB?: SourceId,
): IdentityMatch {
  const left = chassisEvidence(a, sourceA);
  const right = chassisEvidence(b, sourceB);
  if (left.kind === 'conflicting' || right.kind === 'conflicting')
    return 'conflicting';
  if ('value' in left && 'value' in right)
    return compareQualifiedChassis(left, right);
  const comparable = ['tozeret_cd', 'shnat_yitzur', 'degem_cd']
    .map((key) => [code(a[key]), code(b[key])])
    .filter(([left, right]) => left !== undefined && right !== undefined);
  if (comparable.some(([left, right]) => left !== right)) return 'different';
  return comparable.length >= 2 ? 'candidate' : 'unknown';
}

export function privateContinuation(base: Row, supplement: Row) {
  return (
    ['tozeret_cd', 'degem_cd'].every(
      (key) =>
        code(base[key]) !== undefined &&
        code(base[key]) === code(supplement[key]),
    ) &&
    Boolean(base.sug_degem) &&
    base.sug_degem === supplement.sug_degem
  );
}

export function engineSerial(row: Row) {
  const serial = qualifiedIdentifier(row.mispar_manoa);
  return serial && /[0-9]/.test(serial.value) ? serial.text : undefined;
}

export function engineMatch(base: Row, history: Row) {
  const serial = engineSerial(base);
  return serial !== undefined && serial === engineSerial(history);
}

export function ttl(id: SourceId): number {
  if (id === 'recall' || id === 'disabledPermit') return 5;
  if (modelSources.some((source) => source === id) || id === 'campaigns')
    return 120;
  return 20;
}

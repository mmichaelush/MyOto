import {
  chassisEvidence,
  chassisFieldKeys,
  engineMatch,
  modelFilter,
  identityMatch,
  privateContinuation,
  primary,
  resources,
  statuses,
  type SourceId,
} from '../data/sources';
import type { Reply, Row, Scalar } from '../data/types';
import { dateOrder } from './format';
import { ownershipHistory } from './ownership-history';
import type { SearchDomain } from './plate';

export type SourceReplies = Partial<Record<SourceId, Reply>>;
export type Observation = {
  field: string;
  value: Exclude<Scalar, null>;
  raw: Scalar;
  source: SourceId;
  resourceId: string;
  fetchedAt: string;
  upstreamUpdatedAt?: string;
  confidence: 'registry' | 'supplement';
};
export type Field = {
  chosen: Observation;
  alternatives: Observation[];
  conflicting: boolean;
};
export type Report = {
  plate: string;
  domain: SearchDomain;
  complete: boolean;
  identity?: SourceId;
  separated: SourceId[];
  unverified: SourceId[];
  statusCoverage: 'complete' | 'partial' | 'pending' | 'not-applicable';
  historyByPlate: boolean;
  fields: Record<string, Field>;
  odometer: { kilometers: number; engineMatched: boolean }[];
  sources: SourceReplies;
  status: 'listed' | 'inactive' | 'cancelled' | 'conflicting' | 'unknown';
  outcome: 'found' | 'empty' | 'partial' | 'pending';
  ownership: Row[];
  recalls: Row[];
};

const observations = ['private_cars_2', 'history_1'] as const;
const active = new Set<SourceId>([
  'private_cars_1',
  'publicTransport',
  'twoWheeled',
  'heavy',
]);
const archived = new Set<SourceId>(statuses);

export function fieldPriority(
  field: string,
  source: SourceId,
  identity: SourceId | undefined,
) {
  if (field === 'bitul_dt' || field === 'taarich_bitzul')
    return archived.has(source) ? 0 : 4;
  if (field === 'kilometer_test_aharon') return source === 'history_1' ? 0 : 4;
  if (
    field === 'tokef_dt' ||
    field === 'mivchan_acharon_dt' ||
    field === 'baalut'
  ) {
    return active.has(source) ? (source === identity ? 0 : 1) : 4;
  }
  if (source === identity) return 0;
  return active.has(source)
    ? 1
    : archived.has(source) || source === 'personalImport'
      ? 2
      : 3;
}

export function rowKey(row: Row): string {
  return JSON.stringify(
    Object.entries(row)
      .filter(([key]) => key !== '_id')
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

export function uniqueRows(rows: Row[]): Row[] {
  return [...new Map(rows.map((row) => [rowKey(row), row]))]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, row]) => row);
}

function normalized(field: string, raw: Scalar) {
  if (typeof raw !== 'string') return raw;
  const value = raw.trim();
  if (
    (field.endsWith('_cd') || field === 'shnat_yitzur') &&
    /^\d+$/.test(value)
  )
    return Number(value);
  return value;
}

function odometerValue(raw: Scalar | undefined): number | undefined {
  const km =
    typeof raw === 'string' && /^\d+$/.test(raw.trim())
      ? Number(raw.trim())
      : raw;
  return typeof km === 'number' && Number.isSafeInteger(km) && km > 0
    ? km
    : undefined;
}

function registryEvidenceRow(source: SourceId, row: Row): Row {
  // The active public register is keyed by plate and has no verified chassis
  // field in its documented contract. Keep unexpected fields in raw replies.
  if (
    source !== 'publicTransport' ||
    !chassisFieldKeys.some((key) => key in row)
  )
    return row;
  const qualified = { ...row };
  for (const key of chassisFieldKeys) delete qualified[key];
  return qualified;
}

// A partial response can hide competing rows; an unavailable higher-priority
// registry cannot be ruled out. Keep replies for source inspection, not claims.
export function registryRows(sources: SourceReplies, source?: SourceId): Row[] {
  if (!source) return [];
  const reply = sources[source];
  if (!reply || reply.issue) return [];
  if (source !== 'cme') {
    for (const key of primary) {
      if (key === source) break;
      if (sources[key]?.issue) return [];
    }
  }
  const rows = uniqueRows(
    reply.rows.map((row) => registryEvidenceRow(source, row)),
  );
  if (rows.some((row) => chassisEvidence(row, source).kind === 'conflicting'))
    return [];
  const [anchor, ...others] = rows;
  if (
    anchor &&
    others.every(
      (row) => identityMatch(anchor, row, source, source) === 'verified',
    )
  )
    return rows;
  return [];
}

export function reportChassis(report: Report) {
  if (!report.identity) return;
  const [row] = registryRows(report.sources, report.identity);
  const evidence = row && chassisEvidence(row, report.identity);
  return evidence && 'value' in evidence ? evidence.value : undefined;
}

export const modelKeyFields = [
  'sug_degem',
  'tozeret_cd',
  'degem_cd',
  'shnat_yitzur',
] as const;

export function modelKey(filter: NonNullable<ReturnType<typeof modelFilter>>) {
  return modelKeyFields.map((field) => filter[field]).join('/');
}

export const normalizedTrim = (value: Scalar | undefined) =>
  String(value ?? '')
    .normalize('NFKC')
    .trim()
    .toUpperCase();

export function reportModelEvidence(report: Report) {
  if (modelKeyFields.some((field) => report.fields[field]?.conflicting)) return;
  const rows = registryRows(report.sources, report.identity);
  const [anchor] = rows;
  const filter = anchor && modelFilter(anchor);
  if (!filter) return;
  const key = modelKey(filter);
  if (
    !rows.every((row) => {
      const other = modelFilter(row);
      return other !== undefined && modelKey(other) === key;
    })
  )
    return;
  const trims = new Set(
    rows.map(({ ramat_gimur }) => normalizedTrim(ramat_gimur)),
  );
  return { filter, key, trim: trims.size === 1 ? [...trims][0] : '' };
}

export function buildReport(
  plate: string,
  domain: SearchDomain,
  sources: SourceReplies,
  complete: boolean,
): Report {
  const available = primary.filter(
    (key) =>
      (key === 'cme') === (domain === 'equipment') && sources[key]?.rows.length,
  );
  const identity = available[0];
  const evidence = registryRows(sources, identity);
  const [base] = evidence;
  const separated = new Set<SourceId>();
  const unverified = new Set<SourceId>();
  const accepted = new Map<SourceId, Row[]>();
  if (identity && !base) unverified.add(identity);
  if (base && identity) {
    accepted.set(identity, evidence);
    for (const key of available) {
      if (key === identity) continue;
      const reply = sources[key];
      if (reply?.issue) {
        unverified.add(key);
        continue;
      }
      const rows = uniqueRows(
        (reply?.rows ?? []).map((row) => registryEvidenceRow(key, row)),
      );
      const matches = rows.map((row) =>
        identityMatch(base, row, identity, key),
      );
      if (matches.every((match) => match === 'verified')) {
        accepted.set(key, rows);
        continue;
      }
      if (matches.includes('different')) separated.add(key);
      if (!matches.every((match) => match === 'different')) unverified.add(key);
    }
    if (
      identity === 'private_cars_1' &&
      !separated.has(identity) &&
      !unverified.has(identity)
    ) {
      for (const key of observations) {
        const rows = uniqueRows(sources[key]?.rows ?? []);
        const compatible = !sources[key]?.issue
          ? rows.filter((row) =>
              evidence.every((anchor) =>
                key === 'private_cars_2'
                  ? privateContinuation(anchor, row)
                  : engineMatch(anchor, row),
              ),
            )
          : [];
        if (compatible.length === 1) accepted.set(key, compatible);
        if (rows.length !== compatible.length || compatible.length > 1)
          unverified.add(key);
      }
    }
    for (const key of observations) {
      if (sources[key]?.rows.length && !accepted.has(key)) unverified.add(key);
    }
  }
  const keys = [...accepted.keys()];
  const listed = keys.some((key) => active.has(key));
  const cancelled = keys.some((key) => key.startsWith('offRoad'));
  const inactive = keys.some((key) => key.startsWith('frozen'));
  const statusCoverage =
    domain === 'equipment'
      ? 'not-applicable'
      : [...active, ...statuses].some((key) => sources[key]?.issue)
        ? 'partial'
        : [...active, ...statuses].every((key) => sources[key])
          ? 'complete'
          : complete
            ? 'partial'
            : 'pending';
  const uncertainStatus = [...unverified].some(
    (key) => active.has(key) || archived.has(key),
  );
  const status =
    listed && (cancelled || inactive)
      ? 'conflicting'
      : uncertainStatus || (identity && separated.has(identity))
        ? 'unknown'
        : cancelled
          ? 'cancelled'
          : inactive
            ? 'inactive'
            : listed && statusCoverage === 'complete'
              ? 'listed'
              : 'unknown';
  const fields: Record<string, Field> = Object.create(null);
  // Do not infer a test date from the separate registration source. A partial
  // reply may be missing an alternative reading, so it cannot select a value.
  const history = sources.history_1;
  const canMatchEngine = Boolean(
    identity === 'private_cars_1' &&
    !sources.private_cars_1?.issue &&
    !separated.has(identity) &&
    !unverified.has(identity),
  );
  const readings = new Map<number, Observation | undefined>();
  if (identity && domain === 'registration' && history && !history.issue) {
    for (const row of uniqueRows(history.rows)) {
      const raw = row.kilometer_test_aharon;
      const km = odometerValue(raw);
      if (km === undefined) continue;
      if (
        canMatchEngine &&
        base &&
        evidence.every((anchor) => engineMatch(anchor, row))
      ) {
        if (!readings.get(km))
          readings.set(km, {
            field: 'kilometer_test_aharon',
            value: km,
            raw,
            source: 'history_1',
            resourceId: resources.history_1.id,
            fetchedAt: history.fetchedAt,
            upstreamUpdatedAt: history.upstreamUpdatedAt,
            confidence: 'supplement',
          });
      } else if (!readings.has(km)) readings.set(km, undefined);
    }
  }
  const odometer = [...readings]
    .sort(([a], [b]) => a - b)
    .map(([kilometers, match]) => ({
      kilometers,
      engineMatched: Boolean(match),
    }));
  const single =
    odometer.length === 1 ? readings.get(odometer[0].kilometers) : undefined;
  if (single)
    fields.kilometer_test_aharon = {
      chosen: single,
      alternatives: [],
      conflicting: false,
    };
  if (base) {
    for (const [key, rows] of accepted) {
      const source = sources[key];
      if (!source) continue;
      for (const row of rows) {
        for (const [name, raw] of Object.entries(row)) {
          if (name === '_id' || name === 'kilometer_test_aharon') continue;
          const field = name;
          const value = normalized(field, raw);
          if (value === null || value === '') continue;
          const observation: Observation = {
            field: name,
            raw,
            value,
            source: key,
            resourceId: resources[key].id,
            fetchedAt: source.fetchedAt,
            upstreamUpdatedAt: source.upstreamUpdatedAt,
            confidence: available.includes(key as (typeof primary)[number])
              ? 'registry'
              : 'supplement',
          };
          const current = fields[field];
          if (!current)
            fields[field] = {
              chosen: observation,
              alternatives: [],
              conflicting: false,
            };
          else {
            current.conflicting ||=
              String(current.chosen.value) !== String(value);
            if (
              fieldPriority(field, key, identity) <
              fieldPriority(field, current.chosen.source, identity)
            ) {
              current.alternatives.push(current.chosen);
              current.chosen = observation;
            } else current.alternatives.push(observation);
          }
        }
      }
    }
  }
  const partial = Object.values(sources).some((reply) => reply.issue);
  const newest = (field: string) => (a: Row, b: Row) =>
    dateOrder(b[field]) - dateOrder(a[field]);
  return {
    plate,
    domain,
    complete,
    sources: { ...sources },
    identity,
    separated: [...separated],
    unverified: [...unverified],
    statusCoverage,
    historyByPlate: Boolean(
      sources.history_2?.rows.length ||
      (sources.history_1?.rows.length && !accepted.has('history_1')),
    ),
    fields,
    odometer,
    status,
    outcome: base
      ? 'found'
      : !complete
        ? 'pending'
        : partial || identity
          ? 'partial'
          : 'empty',
    ownership: ownershipHistory(sources.history_2?.rows ?? []).map(
      ({ row }) => row,
    ),
    recalls: uniqueRows(sources.recall?.rows ?? []).sort(
      newest('TAARICH_PTICHA'),
    ),
  };
}

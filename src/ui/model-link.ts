import { modelFilter } from '../data/sources';
import type { Report } from '../domain/report';
import { link } from './dom';

const modelFields = [
  'sug_degem',
  'tozeret_cd',
  'degem_cd',
  'shnat_yitzur',
] as const;

export async function modelLink(report: Report, signal: AbortSignal) {
  const { identity } = report;
  const reply = identity && report.sources[identity];
  if (
    !identity ||
    !reply ||
    reply.issue ||
    report.separated.includes(identity) ||
    report.unverified.includes(identity) ||
    modelFields.some((field) => report.fields[field]?.conflicting)
  )
    return;

  // Each registry row must support the same complete normalized tuple on
  // its own. Do not guess from row order or fill missing fields across rows.
  const filter = reply.rows[0] && modelFilter(reply.rows[0]);
  if (!filter) return;
  const modelKey = modelFields.map((field) => filter[field]).join('/');
  for (const row of reply.rows.slice(1)) {
    const other = modelFilter(row);
    if (
      !other ||
      modelFields.map((field) => other[field]).join('/') !== modelKey
    )
      return;
  }
  const base = import.meta.env.BASE_URL + 'models/';
  const response = await fetch(
    base + 'lookup/' + Math.floor(Number(filter.tozeret_cd) / 100) + '.json',
    { signal },
  );
  if (!response.ok) return;
  const index: Record<string, string> = await response.json();
  const path = index[modelKey];
  return path ? link('לדף דגם ושנתון', base + path) : undefined;
}

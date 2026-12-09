import { reportModelEvidence, type Report } from '../domain/report';
import { link } from './dom';

export async function modelLink(report: Report, signal: AbortSignal) {
  const model = reportModelEvidence(report);
  if (!model) return;
  const base = import.meta.env.BASE_URL + 'models/';
  const response = await fetch(
    base +
      'lookup/' +
      Math.floor(Number(model.filter.tozeret_cd) / 100) +
      '.json',
    { signal },
  );
  if (!response.ok) return;
  const index: Record<string, string> = await response.json();
  const path = index[model.key];
  return path ? link('לדף דגם ושנתון', base + path) : undefined;
}

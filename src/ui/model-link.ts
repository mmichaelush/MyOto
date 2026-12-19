import { reportModelEvidence, type Report } from '../domain/report';
import { link } from './dom';

export async function modelLinks(report: Report, signal: AbortSignal) {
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
  if (typeof path !== 'string') return;
  const canonical =
    /^([a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\/(\d{4}))\/$/.exec(
      path,
    );
  if (!canonical || Number(canonical[2]) !== model.filter.shnat_yitzur) return;
  const compare = link(
    'השוואת הדגם והשנתון לדגם נוסף',
    import.meta.env.BASE_URL +
      'compare-models/?' +
      new URLSearchParams({ a: canonical[1] }),
  );
  compare.rel = 'noreferrer';
  return { catalog: link('לדף דגם ושנתון', base + path), compare };
}

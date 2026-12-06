import { csvBlob } from './csv';

const section = document.querySelector<HTMLElement>(
  '#personal-import-statistics',
);
const button = section?.querySelector<HTMLButtonElement>(
  '[data-import-export]',
);
if (section && button) {
  button.hidden = false;
  button.addEventListener('click', () => {
    const rows = [
      [
        'dimension',
        'group_kind',
        'label',
        'record_count',
        'share_of_source',
        'source_record_total',
        'known_records_in_dimension',
        'unknown_records_in_dimension',
        'source_url',
        'source_revision',
        'population',
      ],
      ...Array.from(
        section.querySelectorAll<HTMLElement>('[data-import-row]'),
      ).map((row) => [
        row.dataset.dimension ?? '',
        row.dataset.groupKind ?? '',
        row.querySelector('th')?.textContent?.trim() ?? '',
        Number(row.dataset.count),
        Number(row.dataset.share),
        Number(section.dataset.sourceTotal),
        row.dataset.known === undefined ? '' : Number(row.dataset.known),
        row.dataset.unknown === undefined ? '' : Number(row.dataset.unknown),
        section.dataset.sourceUrl ?? '',
        section.dataset.sourceRevision ?? '',
        section.dataset.population ?? '',
      ]),
    ];
    const anchor = document.createElement('a');
    const url = URL.createObjectURL(csvBlob(rows));
    anchor.href = url;
    anchor.download = 'myoto-personal-import-statistics.csv';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
}

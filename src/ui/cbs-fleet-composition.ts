import { csvBlob } from './csv';

const source =
  document.querySelector<HTMLElement>('#fleet-composition')?.dataset;
if (source)
  for (const panel of document.querySelectorAll<HTMLElement>(
    '[data-composition-panel]',
  )) {
    const button = panel.querySelector<HTMLButtonElement>(
      '[data-composition-download]',
    );
    if (!button) continue;
    button.hidden = false;
    button.addEventListener('click', () => {
      const rows: (string | number)[][] = [
        [
          'reference_year',
          'population_id',
          'population',
          'category',
          'published_percent',
          'reported_decimals',
          'population_denominator',
          'source_publisher',
          'source_title',
          'source_edition',
          'published_on',
          'accessed_on',
          'source_url',
          'license_url',
        ],
      ];
      for (const body of panel.querySelectorAll<HTMLElement>(
        '[data-composition-values]',
      )) {
        for (const row of body.querySelectorAll<HTMLElement>(
          'tr[data-share-tenths]',
        )) {
          rows.push([
            Number(body.dataset.year),
            body.dataset.group ?? '',
            body.dataset.population ?? '',
            row.querySelector('th')?.textContent?.trim() ?? '',
            Number(row.dataset.shareTenths) / 10,
            1,
            Number(body.dataset.denominator),
            source.owner ?? '',
            source.title ?? '',
            source.revision ?? '',
            source.published ?? '',
            source.accessed ?? '',
            body.dataset.source ?? '',
            source.license ?? '',
          ]);
        }
      }
      const url = URL.createObjectURL(csvBlob(rows));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download =
        'myoto-cbs-composition-' + panel.dataset.compositionPanel + '.csv';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });
  }

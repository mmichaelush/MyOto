import {
  annualFleetAgeAndTransferSource as detailSource,
  annualPrivateColorSource as colorSource,
} from '../data/cbs-annual-fleet';
import { csvBlob } from './csv';

const source = document.querySelector<HTMLElement>('#annual-fleet')!.dataset;
const chooser =
  document.querySelector<HTMLSelectElement>('#annual-stock-type')!;
const panels = [
  ...document.querySelectorAll<HTMLDetailsElement>('[data-annual-type]'),
];

function selectStock() {
  for (const panel of panels) {
    const selected = panel.dataset.annualType === chooser.value;
    panel.hidden = !selected;
    panel.open = selected;
  }
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const url = URL.createObjectURL(csvBlob(rows));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function connectExport(
  id: string,
  filename: string,
  selectRows: () => HTMLElement | undefined,
) {
  const button = document.querySelector<HTMLButtonElement>(id)!;
  button.hidden = false;
  button.addEventListener('click', () => {
    const rows = [
      ...(selectRows()?.querySelectorAll<HTMLElement>('[data-cbs-row]') ?? []),
    ];
    if (!rows.length) return;
    const csv = [
      [
        'reference_year',
        'vehicle_type',
        'propulsion',
        'vehicle_count',
        'share_of_denominator_percent',
        'denominator',
        'count_in_displayed_categories',
        'remainder',
        'coverage_rule',
        'population',
        'source_part',
        'publisher',
        'source_title',
        'source_reference',
        'source_published_on',
        'accessed_on',
        'source_url',
        'license_url',
      ],
      ...rows.map(({ dataset: row }) => {
        const value = row.count === undefined ? '' : Number(row.count);
        const denominator = Number(row.denominator);
        return [
          Number(row.year),
          row.group ?? '',
          row.metric ?? '',
          value,
          value === '' ? '' : Number(((100 * value) / denominator).toFixed(2)),
          denominator,
          Number(row.shown),
          Number(row.remainder),
          row.sourcePart === 'table-a'
            ? 'published_cells_vs_total'
            : 'remaining_propulsion_types_not_shown',
          source.population ?? '',
          row.sourcePart ?? '',
          source.publisher ?? '',
          source.title ?? '',
          source.edition ?? '',
          source.published ?? '',
          source.accessed ?? '',
          source.sourceUrl ?? '',
          source.license ?? '',
        ];
      }),
    ];
    downloadCsv(filename, csv);
  });
}

selectStock();
chooser.addEventListener('change', selectStock);
document.querySelector<HTMLElement>('#annual-stock-selector')!.hidden = false;
connectExport('#annual-stock-export', 'myoto-cbs-fleet-2025.csv', () =>
  panels.find((panel) => !panel.hidden),
);
connectExport(
  '#annual-trend-export',
  'myoto-cbs-electric-hybrid-2021-2025.csv',
  () => document.querySelector<HTMLElement>('#annual-trend') ?? undefined,
);

const flow = document.querySelector<HTMLElement>('#annual-flow')!;
const flowButton = document.querySelector<HTMLButtonElement>(
  '#annual-flow-export',
)!;
flowButton.hidden = false;
flowButton.addEventListener('click', () => {
  const rows = [...flow.querySelectorAll<HTMLElement>('[data-cbs-flow-row]')];
  downloadCsv('myoto-cbs-fleet-flows-2023-2025.csv', [
    [
      'reference_year',
      'opening_stock',
      'additions',
      'removals',
      'net_change',
      'closing_stock',
      'growth_percent_of_opening_stock',
      'population',
      'publisher',
      'source_reference',
      'source_published_on',
      'accessed_on',
      'source_url',
      'stock_table_reference',
      'stock_table_url',
      'license_url',
    ],
    ...rows.map(({ dataset: row }) => [
      Number(row.year),
      Number(row.opening),
      Number(row.added),
      Number(row.removed),
      Number(row.net),
      Number(row.closing),
      Number((100 * Number(row.growth)).toFixed(1)),
      flow.dataset.population ?? '',
      source.publisher ?? '',
      row.edition ?? '',
      row.published ?? '',
      source.accessed ?? '',
      row.sourceUrl ?? '',
      flow.dataset.stockTableReference ?? '',
      flow.dataset.stockTableUrl ?? '',
      source.license ?? '',
    ]),
  ]);
});

function connectDetailExport(
  sectionId: string,
  filename: string,
  header: string[],
  mapRow: (row: DOMStringMap, name: string) => (string | number)[][],
  table: string,
  sourceUrl: string,
  supportingUrl: string,
) {
  const button = document.querySelector<HTMLButtonElement>(
    `#${sectionId}-export`,
  )!;
  button.hidden = false;
  button.addEventListener('click', () => {
    const provenance = [
      source.publisher ?? '',
      detailSource.reference,
      table,
      source.accessed ?? '',
      sourceUrl,
      supportingUrl,
      source.license ?? '',
    ];
    const rows = [
      ...document.querySelectorAll<HTMLElement>(
        `#${sectionId} [data-detail-type]`,
      ),
    ].flatMap((row) =>
      mapRow(
        row.dataset,
        row.querySelector('th')?.textContent?.trim() ?? '',
      ).map((cells) => [...cells, ...provenance]),
    );
    downloadCsv(filename, [
      [
        ...header,
        'publisher',
        'publication',
        'source_table',
        'accessed_on',
        'source_url',
        'supporting_url',
        'license_url',
      ],
      ...rows,
    ]);
  });
}

connectDetailExport(
  'annual-age',
  'myoto-cbs-average-age-2024-2025.csv',
  ['reference_year', 'vehicle_type', 'year_end_stock', 'average_age_years'],
  (row, name) => [
    [2024, name, Number(row.stock2024), Number(row.age2024).toFixed(1)],
    [2025, name, Number(row.stock2025), Number(row.age2025).toFixed(1)],
  ],
  '3',
  detailSource.ageUrl,
  flow.dataset.stockTableUrl ?? '',
);

connectDetailExport(
  'annual-transfers',
  'myoto-cbs-vehicles-changing-ownership-2025.csv',
  [
    'reference_year',
    'vehicle_type',
    'year_end_stock',
    'vehicles_with_at_least_one_ownership_change',
    'percent_of_year_end_stock',
  ],
  (row, name) => [
    [
      2025,
      name,
      Number(row.stock2025),
      Number(row.transferred),
      row.share ?? '',
    ],
  ],
  '14',
  detailSource.transferUrl,
  detailSource.transferConfirmationUrl,
);

const colors = document.querySelector<HTMLElement>('#annual-colors')!;
const colorsButton = colors.querySelector<HTMLButtonElement>(
  '#annual-colors-export',
)!;
colorsButton.hidden = false;
colorsButton.addEventListener('click', () => {
  const rows = [...colors.querySelectorAll<HTMLElement>('[data-detail-type]')];
  const meta = [
    source.publisher ?? '',
    source.title ?? '',
    colorSource.reference,
    source.published ?? '',
    source.accessed ?? '',
    colorSource.url,
    source.license ?? '',
  ];
  downloadCsv('myoto-cbs-private-car-colors-2025.csv', [
    [
      'reference_year',
      'population',
      'color',
      'published_percent',
      'publisher',
      'source_title',
      'source_reference',
      'source_published_on',
      'accessed_on',
      'source_url',
      'license_url',
    ],
    ...rows.flatMap((row) => {
      const name = row.querySelector('th')?.textContent?.trim() ?? '';
      return [
        [
          colorSource.year,
          colorSource.fleetPopulation,
          name,
          row.dataset.fleetShare ?? '',
          ...meta,
        ],
        [
          colorSource.year,
          colorSource.firstUsePopulation,
          name,
          row.dataset.firstUseShare ?? '',
          ...meta,
        ],
      ];
    }),
  ]);
});

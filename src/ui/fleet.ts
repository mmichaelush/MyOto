import {
  activeShare,
  fleetDenominator,
  filterFleetCells,
  groupFleet,
  type FleetCell,
  type FleetFilters,
  type FleetGroup,
} from '../domain/fleet';
import { fleetDemographics } from '../domain/fleet-demographics';
import { csvBlob } from './csv';
import { element, link } from './dom';

const count = new Intl.NumberFormat('he-IL');
const ageNumber = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 1 });
const share = new Intl.NumberFormat('he-IL', {
  style: 'percent',
  maximumFractionDigits: 1,
});

export function initFleet() {
  const form = document.querySelector<HTMLFormElement>('#fleet-filters')!;
  const body = document.querySelector<HTMLTableSectionElement>('#fleet-rows')!;
  const status = document.querySelector<HTMLElement>('#fleet-range')!;
  const dimension = document.querySelector<HTMLElement>('#fleet-dimension')!;
  const exportLink =
    document.querySelector<HTMLAnchorElement>('#fleet-export')!;
  const {
    source: sourceUrl,
    version,
    snapshot,
    population,
    coverage,
    years,
  } = form.dataset;
  const base = form.dataset.base!;
  const ageCoverage = document.querySelector<HTMLElement>(
    '#fleet-age-coverage',
  )!;
  const ageMean = document.querySelector<HTMLElement>('#fleet-age-mean')!;
  const ageMedian = document.querySelector<HTMLElement>('#fleet-age-median')!;
  const makeCoverage = document.querySelector<HTMLElement>(
    '#fleet-make-coverage',
  )!;
  const makeChart =
    document.querySelector<HTMLOListElement>('#fleet-make-shares')!;
  const makeEmpty = document.querySelector<HTMLElement>('#fleet-make-empty')!;
  const demographicsLink = document.querySelector<HTMLAnchorElement>(
    '#fleet-demographics-export',
  )!;
  const controls = [...form.querySelectorAll('select')];
  const makes = new Map(
    [...form.querySelector<HTMLSelectElement>('[name="make"]')!.options].map(
      ({ value, text }) => [value, text],
    ),
  );
  let source: Promise<FleetCell[]> | undefined;
  let exportUrl: string | undefined;
  let demographicsUrl: string | undefined;
  let request = 0;

  function render(
    rows: FleetGroup[],
    filters: FleetFilters,
    label: (key: string) => string,
  ) {
    const { group } = filters;
    dimension.textContent = group === 'make' ? 'יצרן' : 'שנת ייצור';
    const header = [
      dimension.textContent,
      'פעילים',
      'לא פעילים',
      'שיעור פעילים במקור',
      'סך הכל במקור (מכנה)',
      'מקור',
      'גרסת מקור',
      'צילום מצב',
      'אוכלוסייה',
      'שנות ייצור במקור',
      'מגבלת כיסוי',
    ];
    const csv: (string | number)[][] = [header];
    const content = document.createDocumentFragment();
    const total = { key: '', active: 0, inactive: 0 };
    for (const row of rows) {
      total.active += row.active;
      total.inactive += row.inactive;
      const tr = element('tr');
      const title = element('th');
      title.scope = 'row';
      const make = group === 'make' ? row.key : filters.make;
      const year = group === 'year' ? row.key : filters.year;
      const url = new URL(base + 'models/', location.origin);
      if (make && !year) url.pathname += encodeURIComponent(make) + '/';
      else {
        if (make) url.searchParams.set('make', make);
        if (year) url.searchParams.set('year', year);
      }
      title.append(link(label(row.key), url.pathname + url.search));
      const fraction = activeShare(row);
      const cell = element('td');
      if (fraction !== undefined) {
        const meter = element('meter');
        meter.max = 1;
        meter.value = fraction;
        meter.setAttribute('aria-hidden', 'true');
        cell.append(meter, ' ', share.format(fraction));
      } else cell.textContent = '—';
      tr.append(
        title,
        element('td', count.format(row.active)),
        element('td', count.format(row.inactive)),
        cell,
        element('td', count.format(fleetDenominator(row))),
      );
      content.append(tr);
      csv.push([
        label(row.key),
        row.active,
        row.inactive,
        fraction === undefined ? '' : Number((fraction * 100).toFixed(2)),
        fleetDenominator(row),
        sourceUrl ?? '',
        version ?? '',
        snapshot ?? '',
        population ?? '',
        years ?? '',
        coverage ?? '',
      ]);
    }
    body.replaceChildren(content);
    status.textContent = rows.length
      ? `${count.format(total.active)} פעילים ו־${count.format(total.inactive)} לא פעילים בפילוח שנבחר. סך הכל במקור: ${count.format(fleetDenominator(total))}.`
      : 'לא נמצאו נתונים לשילוב המסננים שנבחר.';
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    exportUrl = rows.length ? URL.createObjectURL(csvBlob(csv)) : undefined;
    if (exportUrl) exportLink.href = exportUrl;
    else exportLink.removeAttribute('href');
    exportLink.hidden = !exportUrl;
  }

  function renderDemographics(cells: FleetCell[], filters: FleetFilters) {
    const snapshotYear = Number(form.dataset.snapshotYear);
    const { age, makes: makeStats } = fleetDemographics(
      filterFleetCells(cells, filters),
      snapshotYear,
    );
    const label = (key: string) => makes.get(key) ?? key;
    const { make, year, type } = filters;
    const mean = age.status === 'available' ? age.mean : undefined;
    const median = age.status === 'available' ? age.median : undefined;
    ageCoverage.textContent = `${count.format(age.known)} מתוך ${count.format(age.eligible)} פעילים`;
    ageMean.textContent =
      mean === undefined ? 'לא זמין' : ageNumber.format(mean);
    ageMedian.textContent =
      median === undefined ? 'לא זמין' : ageNumber.format(median);
    makeCoverage.textContent = `${count.format(makeStats.known)} מתוך ${count.format(makeStats.eligible)} פעילים עם יצרן ידוע`;

    const rows = makeStats.rows.slice(0, Number(form.dataset.makeLimit));
    const chart = document.createDocumentFragment();
    for (const row of rows) {
      const item = element('li');
      const active = element('data', count.format(row.active));
      active.value = String(row.active);
      item.append(element('strong', label(row.make)), ' · ', active);
      if (row.share !== undefined) {
        const fraction = element('data');
        fraction.value = String(row.share);
        fraction.append(element('bdi', share.format(row.share)));
        const meter = element('meter');
        meter.max = 1;
        meter.value = row.share;
        meter.setAttribute('aria-hidden', 'true');
        item.append(' · ', fraction, meter);
      }
      chart.append(item);
    }
    makeChart.replaceChildren(chart);
    makeEmpty.hidden = rows.length > 0;

    const provenance = [
      make ? label(make) : '',
      year,
      type,
      sourceUrl ?? '',
      version ?? '',
      snapshot ?? '',
      'כלי רכב פעילים בפילוח',
      snapshotYear,
    ];
    const rounded = (value: number | undefined) =>
      value === undefined ? '' : Number(value.toFixed(1));
    const csv: (string | number)[][] = [
      [
        'מדד',
        'קבוצה',
        'ערך',
        'נתח באחוזים',
        'כיסוי ידוע',
        'זכאים (מכנה)',
        'ללא כיסוי',
        'יצרן במסנן',
        'שנת ייצור במסנן',
        'סוג דגם במסנן',
        'מקור',
        'גרסת מקור',
        'צילום מצב',
        'אוכלוסייה',
        'שנת צילום מצב',
      ],
      [
        'גיל ממוצע',
        '',
        rounded(mean),
        '',
        age.known,
        age.eligible,
        age.unknown,
        ...provenance,
      ],
      [
        'גיל חציוני',
        '',
        rounded(median),
        '',
        age.known,
        age.eligible,
        age.unknown,
        ...provenance,
      ],
      ...rows.map((row) => [
        'נתח יצרן',
        label(row.make),
        row.active,
        rounded(row.share === undefined ? undefined : row.share * 100),
        makeStats.known,
        makeStats.eligible,
        makeStats.unknown,
        ...provenance,
      ]),
    ];
    if (demographicsUrl) URL.revokeObjectURL(demographicsUrl);
    demographicsUrl = URL.createObjectURL(csvBlob(csv));
    demographicsLink.href = demographicsUrl;
    demographicsLink.hidden = false;
  }

  async function update(save: boolean) {
    const id = ++request;
    const values = new FormData(form);
    const read = (name: string) => String(values.get(name) ?? '');
    const filters: FleetFilters = {
      make: read('make'),
      year: read('year'),
      type: read('type'),
      group: read('group') === 'make' ? 'make' : 'year',
    };
    const sort = read('sort');
    if (save) {
      const url = new URL(location.href);
      for (const control of controls) {
        if (control.selectedIndex > 0)
          url.searchParams.set(control.name, control.value);
        else url.searchParams.delete(control.name);
      }
      if (url.href !== location.href) history.pushState(null, '', url);
    }
    status.textContent = 'טוען נתונים…';
    exportLink.hidden = true;
    demographicsLink.hidden = true;
    body.setAttribute('aria-busy', 'true');
    source ??= fetch(base + 'fleet/counts.json')
      .then((response) => {
        if (!response.ok) throw new Error('Fleet counts unavailable');
        return response.json() as Promise<FleetCell[]>;
      })
      .catch((error: unknown) => {
        source = undefined;
        throw error;
      });
    try {
      const cells = await source;
      if (id !== request) return;
      const label = (key: string) =>
        filters.group === 'make' ? (makes.get(key) ?? key) : key;
      const labelOrder = (a: FleetGroup, b: FleetGroup) =>
        filters.group === 'make'
          ? label(a.key).localeCompare(label(b.key), 'he')
          : Number(b.key) - Number(a.key);
      const rows = groupFleet(cells, filters).sort((a, b) => {
        const rank =
          sort === 'active' || sort === 'inactive' ? b[sort] - a[sort] : 0;
        return rank || labelOrder(a, b);
      });
      render(rows, filters, label);
      renderDemographics(cells, filters);
    } catch {
      if (id !== request) return;
      status.textContent =
        'לא ניתן לטעון את הפילוח. הטבלה הקודמת עדיין מוצגת, ואפשר לנסות שוב.';
    } finally {
      if (id === request) body.removeAttribute('aria-busy');
    }
  }

  function readUrl() {
    const parameters = new URLSearchParams(location.search);
    for (const control of controls) {
      const value = parameters.get(control.name);
      control.selectedIndex = Math.max(
        0,
        [...control.options].findIndex((option) => option.value === value),
      );
    }
    void update(false);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void update(true);
  });
  addEventListener('popstate', readUrl);
  form.hidden = false;
  readUrl();
}

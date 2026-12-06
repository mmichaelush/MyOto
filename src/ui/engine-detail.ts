import { csvBlob } from './csv';

const section = document.querySelector<HTMLElement>('[data-engine-models]');
const controls = section?.querySelector<HTMLFormElement>('form');
const make = controls?.querySelector<HTMLSelectElement>('[name="make"]');
const year = controls?.querySelector<HTMLSelectElement>('[name="year"]');
const download = controls?.querySelector<HTMLButtonElement>('[data-export]');
const table = section?.querySelector<HTMLElement>('.table-scroll');
const status = section?.querySelector<HTMLElement>('[role="status"]');

if (section && controls && make && year && download && table && status) {
  const rows = Array.from(
    table.querySelectorAll<HTMLTableRowElement>('tbody tr'),
    (element) => ({
      element,
      make: element.dataset.make ?? '',
      model: element.dataset.model ?? '',
      year: Number(element.dataset.year),
      observed: Number(element.dataset.observed),
    }),
  );
  const { code = '', snapshot = '', source = '' } = section.dataset;
  const total = Number(section.dataset.observed);
  const matched = Number(section.dataset.matched);
  const unlinked = total - matched;
  const population = Number(section.dataset.population);
  const sampled = Number(section.dataset.sampled);
  const count = new Intl.NumberFormat('he-IL');
  let visible = rows;

  const render = () => {
    visible = rows.filter((row) => {
      const include =
        (!make.value || row.make === make.value) &&
        (!year.value || row.year === Number(year.value));
      row.element.hidden = !include;
      return include;
    });
    const observations = visible.reduce((sum, row) => sum + row.observed, 0);
    status.textContent = visible.length
      ? `מוצגות ${count.format(visible.length)} שורות ובהן ${count.format(observations)} תצפיות מתוך ${count.format(matched)} תצפיות משויכות.`
      : 'לא נמצאו דגמים ושנתונים התואמים לסינון.';
    table.hidden = !visible.length;
    download.disabled = !visible.length;
  };

  controls.addEventListener('change', render);
  controls.addEventListener('submit', (event) => event.preventDefault());
  controls.addEventListener('reset', () => setTimeout(render, 0));
  download.addEventListener('click', () => {
    const url = URL.createObjectURL(
      csvBlob([
        [
          'engine_code',
          'vehicle_make',
          'vehicle_model',
          'model_year',
          'active_observations',
          'share_of_code_observations',
          'code_observations',
          'code_matched_observations',
          'code_unlinked_observations',
          'registry_population',
          'registry_rows_sampled',
          'snapshot_date',
          'source',
        ],
        ...visible.map((row) => [
          code,
          row.make,
          row.model,
          row.year,
          row.observed,
          row.observed / total,
          total,
          matched,
          unlinked,
          population,
          sampled,
          snapshot,
          source,
        ]),
      ]),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'myoto-engine-model-years.csv';
    try {
      anchor.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });

  render();
  controls.hidden = false;
}

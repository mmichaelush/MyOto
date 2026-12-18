import type { vehicleViewModel } from '../presentation/vehicle-view-model';
import { element } from './dom';
import '../styles/vehicle-license.css';

type View = ReturnType<typeof vehicleViewModel>;

const groups: [string, [string, string][]][] = [
  [
    'רישוי ובעלות',
    [
      ['sug_rechev_nm', 'סוג רכב'],
      ['tokef_dt', 'תוקף רשיון'],
      ['mivchan_acharon_dt', 'תאריך טסט אחרון'],
      ['moed_aliya_lakvish', 'עלייה לכביש'],
      ['rishum_rishon_dt', 'רישום ראשון'],
      ['baalut', 'בעלות נוכחית'],
      ['mispar_yad_nochichi', 'יד'],
      ['first-ownership', 'בעלות עלייה לכביש'],
    ],
  ],
  [
    'פרטי הרכב',
    [
      ['tozeret_nm', 'יצרן'],
      ['kinuy_mishari', 'שם מסחרי'],
      ['degem_nm', 'דגם'],
      ['shnat_yitzur', 'שנת ייצור'],
      ['ramat_gimur', 'רמת גימור'],
      ['tzeva_rechev', 'צבע'],
      ['merkav', 'מרכב'],
      ['misgeret', 'מספר שלדה'],
    ],
  ],
  [
    'מנוע ומפרט',
    [
      ['tozar_manoa', 'יצרן מנוע'],
      ['degem_manoa', 'דגם מנוע'],
      ['mispar_manoa', 'מספר מנוע'],
      ['nefach_manoa', 'נפח מנוע'],
      ['koah_sus', 'הספק'],
      ['sug_delek_nm', 'סוג דלק'],
      ['hanaa_nm', 'הנעה'],
      ['zmig_kidmi', 'צמיג קדמי'],
      ['zmig_ahori', 'צמיג אחורי'],
      ['mishkal_kolel', 'משקל כולל'],
      ['mishkal_azmi', 'משקל עצמי'],
      ['mispar_dlatot', 'דלתות'],
      ['mispar_moshavim', 'מושבים'],
    ],
  ],
];

export function vehicleLicenseControl(view: View) {
  const container = element('div', undefined, 'vehicle-license-control');
  const open = element('button', 'רשיון רכב', 'secondary');
  open.type = 'button';
  const dialog = element('dialog', undefined, 'vehicle-license-dialog');
  dialog.setAttribute('aria-label', 'רשיון רכב — תצוגת מידע בלבד');
  dialog.dir = 'rtl';
  const head = element('header', undefined, 'vehicle-license-header');
  const close = element('button', 'סגירה', 'secondary');
  close.type = 'button';
  head.append(element('h3', 'רשיון רכב — תצוגת מידע בלבד'), close);
  const notice = element(
    'p',
    'MyOto · אינו רישיון רשמי ואינו תקף כרישיון רכב.',
    'vehicle-license-notice',
  );
  const rows = new Map(
    [
      ...view.highlights,
      ...view.sections.flatMap((section) => section.groups.flat()),
    ].map((row) => [row.id, row]),
  );
  dialog.append(
    head,
    notice,
    element('p', 'מספר רכב: ' + view.plate, 'vehicle-license-plate'),
  );
  for (const [title, fields] of groups) {
    const section = element('section');
    section.append(element('h4', title));
    const list = element('dl', undefined, 'vehicle-license-grid');
    for (const [id, label] of fields) {
      const row = rows.get(id);
      if (id === 'first-ownership' && !row) continue;
      const cell = element('div', undefined, 'vehicle-license-cell');
      cell.append(
        element('dt', label),
        element(
          'dd',
          row?.differences?.length
            ? 'ערכים סותרים במקורות'
            : (row?.text ?? 'לא זמין'),
        ),
      );
      if (row?.warning && !row.differences?.length)
        cell.append(element('small', row.warning));
      list.append(cell);
    }
    section.append(list);
    dialog.append(section);
  }
  dialog.append(
    element(
      'p',
      'מקור: נתוני הדוח הנוכחי. פרטי בעלי הרכב ותשלום האגרה אינם מוצגים.',
      'vehicle-license-notice',
    ),
  );
  open.addEventListener('click', () => {
    if (!dialog.open) dialog.showModal();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => open.focus());
  container.append(open, dialog);
  return container;
}

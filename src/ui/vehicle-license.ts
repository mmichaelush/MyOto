import type {
  DataRow,
  vehicleViewModel,
} from '../presentation/vehicle-view-model';
import { element } from './dom';
import '../styles/vehicle-license.css';

type View = ReturnType<typeof vehicleViewModel>;
type Field = [id: string, label: string];
type Band = Field[];

const registration: Band[] = [
  [
    ['rishum_rishon_dt', 'רישום ראשון'],
    ['moed_aliya_lakvish', 'עלייה לכביש'],
    ['mivchan_acharon_dt', 'טסט אחרון'],
  ],
  [
    ['baalut', 'בעלות נוכחית'],
    ['first-ownership', 'בעלות עלייה לכביש'],
    ['mispar_yad_nochichi', 'יד'],
  ],
  [
    ['sug_rechev_EU_cd', 'סיווג אירופי'],
    ['sug_yevu', 'סוג יבוא'],
    ['horaat_rishum', 'הוראת רישום'],
  ],
];
const identity: Band[] = [
  [
    ['tozeret_nm', 'תוצר'],
    ['degem_nm', 'דגם במרשם'],
    ['merkav', 'מרכב'],
  ],
  [
    ['kinuy_mishari', 'כינוי מסחרי'],
    ['ramat_gimur', 'רמת גימור'],
    ['shnat_yitzur', 'שנת ייצור'],
  ],
  [
    ['tzeva_rechev', 'צבע'],
    ['mispar_dlatot', 'דלתות'],
    ['mispar_moshavim', 'מושבים'],
  ],
];
const technical: Band[] = [
  [
    ['sug_delek_nm', 'סוג דלק'],
    ['nefach_manoa', 'נפח מנוע (סמ״ק)'],
    ['tozar_manoa', 'יצרן מנוע'],
  ],
  [
    ['koah_sus', 'הספק (כ״ס)'],
    ['degem_manoa', 'דגם מנוע'],
    ['hanaa_nm', 'הנעה'],
  ],
  [
    ['zmig_kidmi', 'צמיג קדמי'],
    ['zmig_ahori', 'צמיג אחורי'],
    ['automatic_ind', 'גיר אוטומטי'],
  ],
  [
    ['mishkal_kolel', 'משקל כולל (ק״ג)'],
    ['mishkal_azmi', 'משקל עצמי (ק״ג)'],
    ['grira_nm', 'וו גרירה'],
  ],
];
const safety: Band[] = [
  [
    ['bakarat_yatzivut_ind', 'בקרת יציבות'],
    ['abs_ind', 'ABS'],
    ['mispar_kariot_avir', 'כריות אוויר'],
  ],
  [
    ['kvutzat_zihum', 'דרגת זיהום'],
    ['ramat_eivzur_betihuty', 'רמת בטיחות'],
    ['halon_bagg_ind', 'חלון בגג'],
  ],
];

function field(id: string, label: string, row?: DataRow) {
  const cell = element('div', undefined, 'vehicle-license-cell');
  cell.dataset.licenseField = id;
  const value = element(
    'dd',
    row?.differences?.length ? 'ערכים סותרים' : (row?.text ?? '—'),
  );
  const valueText = element('bdi', value.textContent ?? '');
  value.replaceChildren(valueText);
  if (!row) cell.classList.add('vehicle-license-missing');
  cell.append(element('dt', label), value);
  if (row?.differences?.length)
    cell.append(element('small', 'קיימת סתירה בין המקורות'));
  else if (row?.warning) cell.append(element('small', row.warning));
  if (row?.scope === 'model') cell.append(element('small', 'נתון ברמת דגם'));
  return cell;
}

function notice(title: string, text: string) {
  const box = element('section', undefined, 'vehicle-license-aside-note');
  box.append(element('h4', title), element('p', text));
  return box;
}

function makeSheet(view: View) {
  const sheet = element('article', undefined, 'vehicle-license-sheet');
  const rows = new Map(
    [
      ...view.highlights,
      ...view.sections.flatMap((section) => section.groups.flat()),
    ].map((row) => [row.id, row]),
  );
  if (!rows.has('mispar_yad_nochichi')) {
    const estimate = rows.get('ownership-count-registration');
    if (estimate) rows.set('mispar_yad_nochichi', estimate);
  }

  function band(fields: Band) {
    const list = element('dl', undefined, 'vehicle-license-grid');
    for (const [id, label] of fields) {
      const row = rows.get(id);
      list.append(
        field(id, row?.label === 'יד משוערת' ? row.label : label, row),
      );
    }
    return list;
  }

  function section(title: string, bands: Band[]) {
    const box = element('section', undefined, 'vehicle-license-section');
    box.append(element('h4', title));
    for (const fields of bands) box.append(band(fields));
    return box;
  }

  const head = element('header', undefined, 'vehicle-license-masthead');
  const brand = element('div', undefined, 'vehicle-license-brand');
  brand.append(element('strong', 'MyOto'), element('span', 'מידע על כלי רכב'));
  const heading = element('div', undefined, 'vehicle-license-heading');
  heading.append(
    element('h3', 'נתוני רישיון רכב'),
    element('p', 'תצוגת מידע בלבד · אינו רישיון רשמי'),
  );
  head.append(brand, heading);
  const lead = element('dl', undefined, 'vehicle-license-lead');
  lead.append(
    field('plate', 'מספר רכב', {
      id: 'plate',
      label: 'מספר רכב',
      text: view.plate,
    }),
    field('sug_rechev_nm', 'סוג רכב', rows.get('sug_rechev_nm')),
    field('tokef_dt', 'בתוקף עד', rows.get('tokef_dt')),
  );
  const body = element('div', undefined, 'vehicle-license-body');
  const main = element('div', undefined, 'vehicle-license-main');
  main.append(
    section('רישום ובעלות', registration),
    section('תוצר, דגם ומרכב', identity),
    section('מנוע, צמיגים ומשקלים', technical),
    section('בטיחות וסביבה', safety),
  );
  const aside = element('aside', undefined, 'vehicle-license-aside');
  aside.append(
    notice(
      'מעמד המסמך',
      'דף מידע של MyOto בלבד. אינו אסמכתה לרישוי, לבעלות או לתשלום.',
    ),
    notice(
      'נתונים חסרים',
      'מקף מציין מידע שלא נמצא בדוח. נתון ברמת דגם אינו אימות של רכב מסוים.',
    ),
    notice(
      'מקורות',
      'השדות מוצגים לפי הדוח הנוכחי. במקרה של סתירה יש לבדוק במקור הרשמי.',
    ),
  );
  body.append(main, aside);
  const footer = element('footer', undefined, 'vehicle-license-footer');
  const info = element('div');
  info.append(
    element('strong', view.status ?? 'מצב רישוי לא אומת'),
    element('p', 'ללא פרטי בעלים אישיים, תשלום או שובר חידוש.'),
  );
  footer.append(info, element('strong', 'MyOto · מידע בלבד'));
  sheet.append(head, lead, body, footer);
  return sheet;
}

export function vehicleLicenseControl(view: View) {
  const container = element('div', undefined, 'vehicle-license-control');
  const open = element('button', 'רשיון רכב', 'secondary');
  open.type = 'button';
  open.setAttribute('aria-haspopup', 'dialog');
  open.addEventListener('click', () => {
    const dialog = element('dialog', undefined, 'vehicle-license-dialog');
    dialog.setAttribute('aria-label', 'רשיון רכב — תצוגת מידע בלבד');
    dialog.dir = 'rtl';
    const toolbar = element('header', undefined, 'vehicle-license-toolbar');
    const close = element('button', 'סגירה', 'secondary');
    close.type = 'button';
    toolbar.append(element('strong', 'תצוגת מסמך'), close);
    dialog.append(toolbar, makeSheet(view));
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      dialog.remove();
      open.focus();
    });
    container.append(dialog);
    dialog.showModal();
    close.focus();
  });
  container.append(open);
  return container;
}

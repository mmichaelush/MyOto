import type {
  DataRow,
  vehicleViewModel,
} from '../presentation/vehicle-view-model';
import { element } from './dom';
import '../styles/vehicle-license.css';

type View = ReturnType<typeof vehicleViewModel>;
type Field = [id: string, label: string];
type Band = Field[];

// Registration form order; no owner identifiers or renewal/payment fields.
const registration: Band[] = [
  [
    ['rishum_rishon_dt', 'תאריך רישום'],
    ['mivchan_acharon_dt', 'טסט אחרון'],
    ['mispar_yad_nochichi', 'יד'],
  ],
  [
    ['mkoriut_nm', 'רישום מקורי'],
    ['moed_aliya_lakvish', 'מועד עלייה לכביש'],
    ['baalut', 'בעלות נוכחית'],
  ],
  [
    ['mispar_mekomot_leyd_nahag', 'מקומות ליד הנהג'],
    ['misgeret', 'מספר שלדה'],
  ],
  [
    ['sug_delek_nm', 'סוג דלק'],
    ['nefach_manoa', 'נפח (סמ״ק)'],
    ['tozar_manoa', 'תוצר מנוע'],
  ],
  [
    ['zmig_kidmi', 'צמיג קדמי'],
    ['degem_manoa', 'דגם מנוע'],
  ],
  [
    ['zmig_ahori', 'צמיג אחורי'],
    ['mispar_manoa', 'מספר מנוע'],
  ],
  [
    ['mishkal_kolel', 'משקל כולל (ק״ג)'],
    ['mishkal_azmi', 'משקל עצמי (ק״ג)'],
    ['tzeva_rechev', 'צבע'],
  ],
  [
    ['grira_nm', 'וו גרירה'],
    ['hanaa_nm', 'הנעה'],
    ['kosher_grira_im_blamim', 'משקל גרירה (ק״ג)'],
  ],
];
const identity: Band[] = [
  [
    ['tozeret_nm', 'תוצר'],
    ['degem_nm', 'דגם'],
    ['merkav', 'מרכב'],
  ],
  [
    ['kinuy_mishari', 'כינוי מסחרי'],
    ['ramat_gimur', 'רמת גימור'],
    ['kvuzat_agra_cd', 'קבוצת רישוי'],
  ],
];
const technical: Band[] = [
  [
    ['koah_sus', 'הספק (כ״ס)'],
    ['bakarat_yatzivut_ind', 'בקרת יציבות'],
    ['kvutzat_zihum', 'דרגת זיהום'],
    ['mispar_kariot_avir', 'כריות אוויר'],
  ],
  [
    ['abs_ind', 'ABS'],
    ['automatic_ind', 'אוט׳'],
    ['halon_bagg_ind', 'חלון בגג'],
    ['horaat_rishum', 'הוראת רישום'],
  ],
];

function field(id: string, label: string, row?: DataRow) {
  const cell = element('div', undefined, 'vehicle-license-cell');
  cell.dataset.licenseField = id;
  const value = element('dd');
  value.append(
    element(
      'bdi',
      row?.differences?.length ? 'ערכים סותרים' : (row?.text ?? '—'),
    ),
  );
  if (!row) cell.classList.add('vehicle-license-missing');
  cell.append(element('dt', label), value);
  if (row?.differences?.length)
    cell.append(element('small', 'קיימת סתירה בין המקורות'));
  else if (row?.warning) cell.append(element('small', row.warning));
  return cell;
}

function makeSheet(view: View) {
  const sheet = element('article', undefined, 'vehicle-license-sheet');
  const rows = new Map(
    [
      ...view.highlights,
      ...view.sections.flatMap((section) => section.groups.flat()),
    ]
      .filter((row) => row.scope !== 'model')
      .map((row) => [row.id, row]),
  );

  function band(fields: Band, className = 'vehicle-license-grid') {
    const list = element('dl', undefined, className);
    list.style.setProperty('--license-columns', String(fields.length));
    for (const [id, label] of fields) {
      list.append(field(id, label, rows.get(id)));
    }
    return list;
  }

  function section(title: string, bands: Band[]) {
    const box = element('section', undefined, 'vehicle-license-section');
    box.setAttribute('aria-label', title);
    for (const fields of bands) box.append(band(fields));
    return box;
  }

  const head = element('header', undefined, 'vehicle-license-masthead');
  head.append(
    element('strong', 'MyOto', 'vehicle-license-brand'),
    element('h3', 'נתוני רישיון רכב'),
  );
  const notice = element(
    'p',
    'תצוגת מידע בלבד · אינו רישיון רשמי',
    'vehicle-license-notice',
  );
  rows.set('plate', { id: 'plate', label: 'מספר רכב', text: view.plate });
  const lead = band(
    [
      ['plate', 'מספר רכב'],
      ['sug_rechev_nm', 'סוג'],
      ['tokef_dt', 'בתוקף עד'],
    ],
    'vehicle-license-lead',
  );
  const body = element('div', undefined, 'vehicle-license-body');
  const main = element('div', undefined, 'vehicle-license-main');
  main.append(
    section('רישום ונתונים טכניים', registration),
    section('תוצר ודגם', identity),
    section('מערכות הרכב', technical),
  );
  const aside = element('aside', undefined, 'vehicle-license-aside');
  aside.append(
    element('strong', 'מידע בלבד'),
    element('p', 'הנתונים לפי הדוח. מקף מציין מידע שלא נמצא.'),
    element('p', 'לא לשימוש כרישיון רכב או כאישור תשלום.'),
  );
  body.append(main, aside);
  const footer = element('footer', undefined, 'vehicle-license-footer');
  footer.append(
    element('strong', 'MyOto · מידע בלבד'),
    element('span', view.status ?? 'מצב רישוי לא אומת'),
  );
  sheet.append(head, notice, lead, body, footer);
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

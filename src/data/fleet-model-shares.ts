import { catalog } from './catalog';
import { resources } from './sources';
import { fleetModelShares } from '../domain/fleet-model-shares';

export const modelShares = fleetModelShares(catalog.makes);
export const modelShareSource = {
  url: resources.modelCounts.url,
  revision: catalog.updatedAt,
  capture: catalog.fetchedAt,
  excluded: catalog.excluded ?? null,
};

export function modelShareCsvRows() {
  return [
    [
      'סוג במקור',
      'קבוצה',
      'מזהה דגם',
      'שם',
      'פעילים',
      'מכנה במקור',
      'נתח כשבר',
      'מקור',
      'גרסת מקור',
      'צילום מצב',
      'שורות מקור שהוחרגו',
    ],
    ...modelShares.flatMap((group) =>
      group.rows.map((row) => [
        group.type,
        row.kind,
        row.key,
        row.label,
        row.active,
        group.denominator ?? '',
        row.share ?? '',
        modelShareSource.url,
        modelShareSource.revision,
        modelShareSource.capture,
        modelShareSource.excluded ?? '',
      ]),
    ),
  ];
}

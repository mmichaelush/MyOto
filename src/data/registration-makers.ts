import { catalog } from './catalog';
import { registrations } from './registrations';
import { registrationMakerRanking } from '../domain/registration-makers';

const makeByModel = new Map(
  catalog.makes.flatMap(({ id, name, models }) =>
    models.map((model) => [id + '/' + model.id, { id, name }] as const),
  ),
);

export const registrationMakerRankings = new Map(
  [
    ...new Set(registrations.months.map(([month]) => Math.floor(month / 100))),
  ].map((year) => [
    year,
    registrations.catalogRevision === catalog.updatedAt
      ? registrationMakerRanking(
          registrations.months,
          registrations.modelMonths,
          makeByModel,
          year,
          registrations.fetchedAt,
        )
      : null,
  ]),
);

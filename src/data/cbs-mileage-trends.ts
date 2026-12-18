import { annualMileageByType, annualMileageYears } from './cbs-annual-mileage';

// CBS Vehicle Kilometers Travelled 2024, Table 1. Units: million km total,
// thousand km per vehicle. From 2023 onward use the established series.
const historicalYears = [2017, 2018, 2019, 2020, 2021, 2022] as const;

type VehicleType = (typeof annualMileageByType)[number]['type'];
const historicalMileage = {
  'כלל כלי הרכב': [
    [59602, 17.7],
    [61196, 17.5],
    [63191, 17.6],
    [55121, 14.9],
    [64001, 16.7],
    [65900, 16.6],
  ],
  'רכב פרטי': [
    [46165, 16.2],
    [47754, 16.1],
    [49831, 16.2],
    [42844, 13.5],
    [50595, 15.3],
    [52205, 15.2],
  ],
  משאית: [
    [8749, 27.1],
    [8623, 27],
    [8495, 27.2],
    [8189, 26.5],
    [8619, 27.9],
    [8684, 27.7],
  ],
  מונית: [
    [1723, 73.3],
    [1757, 72.7],
    [1750, 72.8],
    [1293, 55.6],
    [1497, 66.8],
    [1596, 67.7],
  ],
  אוטובוס: [
    [1164, 56.7],
    [1212, 57.1],
    [1252, 57.5],
    [1055, 47.4],
    [1277, 57.3],
    [1318, 56.4],
  ],
  'אוטובוס זעיר': [
    [743, 50],
    [751, 49.8],
    [743, 50.1],
    [624, 41.9],
    [722, 48.1],
    [757, 49.4],
  ],
  'רכב מיוחד': [
    [95, 18.1],
    [101, 18.2],
    [102, 18.1],
    [120, 20.1],
    [117, 18.4],
    [121, 18.1],
  ],
  אופנוע: [
    [964, 7.2],
    [999, 7.2],
    [1019, 7.2],
    [997, 6.8],
    [1174, 7.6],
    [1220, 7.5],
  ],
} as const satisfies Record<
  VehicleType,
  readonly (readonly [number, number])[]
>;

export const mileageTrendSource =
  'https://www.cbs.gov.il/he/publications/DocLib/2026/1984/h_print.pdf#page=21';

export const mileageTrendByType = annualMileageByType.map(
  ({ type, totalMillionKm, averageThousandKm }) => ({
    type,
    years: [
      ...historicalYears.map((year, index) => {
        const [total, average] = historicalMileage[type][index];
        return { year, total, average };
      }),
      ...annualMileageYears.map((year, index) => ({
        year,
        total: totalMillionKm[index],
        average: averageThousandKm[index],
      })),
    ],
  }),
);

import { catalog } from './catalog';
import { resources } from './sources';
import { specificationCoverage } from '../domain/catalog-specification-coverage';

const generation = 'generation' in catalog ? catalog.generation : undefined;
const detailsRevision =
  generation &&
  typeof generation === 'object' &&
  'modelDetails' in generation &&
  typeof generation.modelDetails === 'string' &&
  /^\d{4}-\d{2}-\d{2}T/.test(generation.modelDetails) &&
  Number.isFinite(Date.parse(generation.modelDetails))
    ? generation.modelDetails
    : '';

export const catalogCoverage = specificationCoverage(catalog.makes);
export const coverageSource = {
  fetchedAt: catalog.fetchedAt,
  updatedAt: detailsRevision,
  countsUpdatedAt: catalog.updatedAt,
  countsUrl: resources.modelCounts.url,
  url: resources.modelDetails.url,
};

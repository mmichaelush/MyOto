import type { APIRoute } from 'astro';
import { catalog, type Make } from '../../../../data/catalog';
import { buildSearchIndex } from '../../search-index.json.ts';
import { buildPowertrainIndex } from '../../powertrain.json.ts';

const kinds = ['search', 'powertrain'] as const;

export function getStaticPaths() {
  return catalog.makes.flatMap((make) =>
    kinds.map((kind) => ({
      params: { make: make.id, kind },
      props: { make, kind },
    })),
  );
}

export const GET: APIRoute = ({ props }) => {
  const { make, kind } = props as { make: Make; kind: (typeof kinds)[number] };
  return Response.json(
    kind === 'search' ? buildSearchIndex([make]) : buildPowertrainIndex([make]),
  );
};

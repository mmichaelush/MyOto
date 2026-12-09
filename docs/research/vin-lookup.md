# Exact VIN lookup pilot

The experimental website route is disabled by default. `PUBLIC_ENABLE_VIN_LOOKUP=true` enables it for a local preview only; do not set it in production until the latency gate is met.

On 2026-12-08 the Ministry of Transport's [primary active car resource](https://data.gov.il/he/datasets/ministry_of_transport/private-and-commercial-vehicles/053cea08-09bc-40ec-8f7a-156f0677aff3) reported `misgeret` (text), `mispar_rechev` (numeric), and a resource total of 4,206,449 rows through CKAN. The row total is not a count of searchable VINs. The separate secondary private-car resource is a plate-based supplement, not an authoritative reverse directory; public transport/other population coverage is not assumed.

A CKAN `datastore_search` JSON exact filter for an impossible synthetic chassis string, using the Pages origin, returned HTTP 200 with wildcard CORS and zero records. A request matching the frontend parameters (50-row page, offset 0, `_id asc`, no total) took 12.052 s, above the existing 5 s request deadline. A separate limit-1 synthetic negative did not respond within 15 s. No actual VIN was queried. A 200 schema-only request with `limit=0` does not prove performance.

To enable in production, verify reliable bounded response times for a provider-approved exact VIN lookup (including misses) and documented coverage; do not attempt mass probing or solve provider latency by fetching the fleet. The normal plate flow and generic NHTSA VIN decoding are not a substitute for reverse Israeli registration lookups.

The pilot rejects redirects and requires the exact CKAN resource ID in the authoritative response, both during reverse lookup and when rechecking the selected plate. A missing or mismatched ID does not verify identity. Plate-only searches keep the original client behavior.

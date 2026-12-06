# Ownership date precision

[Ministry of Transport ownership-history contract](https://www.gov.il/he/Departments/DynamicCollectors/private_vehicle_history_2) describes every displayed ownership date for the covered private vehicles by quarter. It includes the first registered ownership in that rule. [Data.gov.il resource](https://data.gov.il/he/datasets/ministry_of_transport/shinui_mivne/bb2355dc-9ec7-4f06-9c3f-3344672171da): `bb2355dc-9ec7-4f06-9c3f-3344672171da`.

A bounded CKAN request on 6 December 2026 requested only `baalut_dt` and `baalut`, with a limit of 200 rows. The API typed them numeric and text respectively. All 200 date values were integers; the final two digits covered 01 through 12. This verifies that the transport encoding is not restricted to quarter boundary months. It does **not** prove that the month in an individual row is reliable enough to publish as an exact transaction month. The source contract takes precedence. This sample does not establish population coverage or a distribution by year.

- Keep the input in the normalized record and raw/source JSON. Present the supported period, and expose bounds, precision and plate-only identity in the report's structured export.
- Sort by the earliest possible date of each known period. Keep source order for equal periods, but do not infer an order within an overlapping period.
- Preserve separate records, including dealer registrations and same-quarter rows. Only collapse a literally repeated payload with the same provider row ID; a repeated type and date alone are insufficient.
- Treat a wholly future period or a malformed date as evidence to inspect, not a confirmed historical event. Retain the records in the table and JSON but omit them from the chronology.
- The gap between disjoint intervals describes possible days between two registrations; it is not confirmed duration of possession. Do not display inferred intervals from a partial response or when either boundary overlaps another entry.
- This source is keyed by plate. It does not contain VIN or owner identifiers; count reported non-dealer entries rather than people, and do not present a registry match as independently verified historical identity.

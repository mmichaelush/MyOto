# Local odometer evidence and archive intake order

This reconciles the local inventory from [#26](https://github.com/mmichaelush/MyOto/pull/26) with the contracts in [#24](https://github.com/mmichaelush/MyOto/pull/24) and [#32](https://github.com/mmichaelush/MyOto/pull/32). The scope is [#31](https://github.com/mmichaelush/MyOto/issues/31) and the historical coverage gate in the [master plan](../master-plan.md). The analysis ran against the recovered SQLite files in read-only mode. Its output contains counts only. Keep the private paths, source hashes and original records in the existing local inventory.

## How to reproduce

Run Python 3.11 or later locally. Pass the matching SQLite file from the private inventory outside the checkout. The legacy layout has `mileage_history` and `vehicles`; the consolidated layout has `odometer_history`.

```sh
python scripts/research/local-mileage-coverage.py legacy "<private SQLite file>"
python scripts/research/local-mileage-coverage.py consolidated "<private SQLite file>"
```

A positive reading is a whole number greater than zero. The audit counts values over 1,000,000 km separately for review and preserves them in the positive totals. The plate is the grouping key. Date comparisons use calendar days; the old registry stores road-entry precision as a year or month. Manufacturing year, road entry and first registration create overlapping cohorts. The legacy join uses a plate only to recover a cohort. It cannot establish that a VIN or a test date belongs to the same odometer record. In the consolidated database the ministry-only calculation keeps seller declarations and the isolated document from supplying a second observation.

## Local results

### Legacy November registry

Both recovered SQLite variants contain exactly 2,508,772 rows and the four-table copy has the same number of distinct plates. A separate join by source row ID found all 2,508,772 rows in both variants with identical plates, reported readings and first-registration dates. Count these copies once.

| Metric                                                                 |               Count |
| ---------------------------------------------------------------------- | ------------------: |
| Distinct plates with a positive reading                                |           1,754,990 |
| Zero readings                                                          |             745,447 |
| Blank readings                                                         |               8,335 |
| Malformed readings                                                     |                   0 |
| Positive readings above 1,000,000 km                                   |                 542 |
| Positive reading, manufacture before 2017 by registry plate match      |               3,266 |
| Positive reading, first road entry before 2017 by registry plate match |               3,258 |
| Positive reading, first registration before 2017 in the mileage source |                   0 |
| Positive reading, manufacture or road-entry year unknown               | 2 / 14 respectively |
| Plates with more than one distinct reading in this table               |                   0 |

The source's first-registration dates begin on 1 January 2017. The 3,266 and 3,258 counts describe overlapping older cohorts carrying a latest-test value in a 2026 copy. A plate join and the earlier cohort year do not establish a test before 2017. Two plates had no registry match.

### Consolidated research database and existing comparison files

The consolidated `odometer_history` has 3,518,091 rows across 1,765,668 distinct plates. The four ministry sources contribute 3,518,085 rows across 1,765,666 distinct plates with recorded observation days from May through December 2026. The remaining six rows are one vehicle-license extraction and five seller declarations. Their populations must not be added to the November legacy tables.

The 1 December source CSV has 2,522,306 rows and the same number of distinct plates. It has 1,763,320 positive values, 751,510 zeros and zero first-registration dates before 2017. Its local capture manifest records a UTC window of 12:13:13–12:17:59 on 1 December 2026. Its ten fields carry no date for the measured value.

A separate full pass over the positive ministry rows counted **49,132 distinct plates with different values on different observation days**. Every one of these plates was independently reproduced by requerying the union of the comparison exports. Of these, **47,754** have the same syntactically valid 17-character VIN on every positive observed row, and those VINs are distinct within this group. That is a stronger identity link within the local data, without independent verification of every chassis.

A plate join from those same 49,132 results to the legacy registry found **84 with a road-entry year before 2017**. This is evidence of two different values recorded in 2026 for plates associated with older vehicles. It supplies no pre-2017 measurement or VIN-level confirmation for that older cohort. The compatibility consolidated command reports the projected registration field count and does not infer road-entry eligibility or conflict from the odometer table. Use the full study with the qualified registry join for road-entry totals.

The 23,184,404 registry observations include 19,545,826 snapshot-date rows and 3,638,578 cancellation-date rows. The snapshot rows include 10,452,916 values in the separate latest-inspection field. The consolidated store also contains 5,634,141 ownership events, 26 source snapshots and 5,665 statistics rows. These populations overlap other files and use different grains.

The existing November–December comparison CSV contains 49,124 unique plates with different positive values across two observed days, 15 November and 1 December 2026. Of these, 612 have a lower later reading and warrant a source-quality review. No row in this comparison provides a test date or a first road-entry date before 2017. The two smaller comparison exports group seven shared plates and one additional plate into eight unique candidates. Those eight are disjoint from the 49,124 in these files. The recovered November SQLite and independent December source CSV corroborate both exact values on each of the eight extra plates. All eight have equal values in November and December, and a different value in May or July. The November to December changed cohort is 49,124; the any-window changed cohort is 49,132. The smaller exports provide earlier observations and must not be counted again as November to December changes. The six historical file hashes verified in #26 cover a reported union of 1,207,517 registration keys, with no odometer values confirmed in those six sources.

The [ministry mileage resource](https://data.gov.il/he/datasets/ministry_of_transport/shinui_mivne/56063a99-8a3e-4ff4-912e-5966c0279bad) defines the value as the reading at the latest test and supplies first registration separately. Its schema has no date for the reported reading. A registry's separate latest-inspection field can move on a different schedule, so a plate match alone supplies no measurement date. The consolidated observation dates describe the discovery or capture assigned by prior research. Publication requires original provenance for each capture and an independently linked test document or an event feed containing both date and reading.

## Identity and quality follow-up

Run the reconciliation against the four-table legacy copy and the consolidated research database. Select an existing private directory on the local machine, outside all MyOto working trees. The new command writes the normalized evidence extract and original source references to that directory and prints only aggregate counts.

```powershell
python -B scripts/research/local-mileage-study.py '<private legacy SQLite>' '<private consolidated SQLite>' '<private output directory>'
python -B scripts/research/local-mileage-study.py --audit-extract '<private output directory>/local-mileage-evidence.jsonl'
python -B -m unittest discover -s scripts/research -p 'test_local_mileage*.py' -v
```

The local extract includes original row and source references, SHA-256 fingerprints of both inputs, positive readings, registry evidence, aliases, separate observation and candidate date fields, plus per-plate assessments and eligible comparisons. It contains identifiers and stays local. Modern Python and SQLite with a configurable private temp store and same-volume hard links are required for the extractor. The original databases open read-only and the destination cannot overwrite a prior extract. Both SQLite and OVER extracts are created with owner-only permission bits on POSIX. On Windows, use a destination whose ACL and inherited permissions restrict the extract to authorized local users; the POSIX mode does not establish or verify a Windows ACL. Use the small analysis command for follow-up totals without reopening either source.

The tool excludes blank, repeated, sequential, artificial and placeholder VINs from linkage. It checks observed VINs against **all** matching plate groups in both recovered databases, including plates outside the mileage cohort. A VIN on several plates with overlapping observation spans is an identity conflict requiring review. Ordered non-overlapping spans with no conflicting VIN on either plate are a possible plate change. Neither case proves an administrative event. A unique VIN across groups earns registry corroboration only with a dated matching registry row and a distinct source ID. The original attribution in those inputs still requires caution because the local odometer table may have been enriched from registry evidence before this audit.

| Positive legacy plate cohort                 | Plates | Distinct dated registry match by plate | Registry-corroborated VIN across readings | Older road entry supported by the registry fields | Different positive values on separate days |
| -------------------------------------------- | -----: | -------------------------------------: | ----------------------------------------: | ------------------------------------------------: | -----------------------------------------: |
| Manufacture before 2017                      |  3,266 |                                  3,266 |                                        10 |                                             3,258 |                                         84 |
| Road entry before 2017 in legacy registry    |  3,258 |                                  3,258 |                                        10 |                                             3,258 |                                         84 |
| Road entry before 2017 and repeated readings |     84 |                                     84 |                                         0 |                                                84 |                                         84 |

The original local build scripts establish the field lineage. In `build_history.py`, the November insert at lines 206 to 216 maps `road(m.rishum_rishon_dt)` into the odometer table. The May and July paths at lines 242 to 251 write the same source field. In `analyze_history.py`, December staging at lines 336 to 343 reads `rishum_rishon_dt` into `m.road`, and the insert at lines 356 to 363 copies it into that same output column. The original programs also emit mileage-derived rows in the wider observation table. Those rows do not independently establish a road-entry date or a second identity match.

The corrected calculation uses legacy `vehicles.moed_aliya_lakvish` and actual dated registry observations, with genuinely conflicting road evidence excluded. The field once called `first_on_road` in the ministry odometer rows stays traceable as projected first registration. All **6,504 of 6,504** values for the 3,258 road candidates match the legacy mileage registration day, including **169 of 169** for the 84 repeats. The prior counts of 3,257 and 84 apparent road conflicts are retired. The ten VIN-corroborated candidates have registry-supported earlier road entry; all 84 repeat candidates still have plate-only identity across the full reading sequence. The 2017 eligibility floor in the odometer source offers population context and does not prove an individual import, re-registration or plate reassignment. [Ministry history dataset](https://data.gov.il/he/datasets/ministry_of_transport/shinui_mivne)

### Repeated-reading quality

- **49,132** ministry plates have exactly two distinct positive values. Of these, **47,754** have a globally unique usable VIN in the checked records and a dated registry corroboration under the rules above. **1,378** remain plate-only. No plate in the cohort was mapped to a conflicting multi-plate VIN as a verified identity.
- **49,122** have two positive rows, **9** have three, and **1** has four. Each plate appears on 15 November and 1 December 2026. Ten also appear on 29 July and one also on 6 May. No repeated plate has two distinct values on the same day.
- Within the 49,132 any-window repeat cohort, there are 49,132 comparable November to December pairs spanning 16 days, of which **49,124 differ and eight are unchanged**. Ten comparisons span 109 days, ten span 125 days, and one each spans 84, 193 and 209 days. These are intervals between observations. They cannot support an estimate of distance driven per day without test dates.
- Of **612 decreases** in the 16-day pair, six are at most 100 km, six are 101–1,000 km, 78 are 1,001–10,000 km, 358 are 10,001–100,000 km and 164 exceed 100,000 km. The identity match is registry-corroborated for **584** and plate-only for **28**. Preserve the earlier and later values and send conflicting evidence for review before calculating any use or mileage rate.

The 1,000,000 km screening threshold leaves 49,108 repeated plates and all 84 older-road candidates with two differing, positive readings on separate days. In the 612 declines, 14 ratios are within 2% of the miles-to-kilometres conversion and eight are within 2% of a factor of 10, 100 or 1,000. None meets the audit's simple near-one-million-to-low rollover screen. These checks flag records for source review and establish no cause. Across the study inputs, two usable VINs appear under multiple plates without sufficient dated evidence to classify either as a plate change. Both remain unresolved.

Of the 3,258 legacy road-entry candidates, 3,221 have a populated import-type field outside the two plain labels tested, and 37 have no value. This does not establish import history for an individual record. The old all-fields comparison retained one candidate because it mixed in the projected registration field. The corrected registry-only result is in the cohort table above.

### Earlier evidence and the original scan

The seven previously reported OVER comparisons were matched locally to the retained July raw rows and to the November comparison sources. All seven are increases. The July field is `first_seen`, the November timestamps are snapshot days, and the July schema supplies no inspection date. None has a demonstrated first road entry before 2017 in those comparison sources.

The original municipal PDF for the eighth case was recovered, and its SHA-256 agreed with the earlier lineage entry. Private offline OCR located the matching registration, reading and written date on the cited page. A fresh local PDF raster and a value-free visual layout map put the matching date and the OCR-recognized inspection heading on separated rows and in different columns. The date could not be linked to the odometer field with sufficient confidence. This is a corroborated reading for a vehicle with pre-2017 road entry, with unresolved measurement-date semantics. Retain it as a candidate until the field label is verified from the original document. No personal data or images from that scan were exported.

### Official evidence for pre-2017 measurement coverage

The 2016 CBS methodology describes administrative input linking cumulative odometer and test date and pairing consecutive inspections. This establishes that linked inspection evidence existed for this period. It does not establish a public historical export or current event retention. The original used-vehicle law distinguishes the reporting date printed on a license from the actual inspection date, so a license date needs its field label. The 2022 CBS age table is an aggregate comparator and includes estimates when paired data is incomplete. Keep measured pairs, single readings, and estimated distance in separate populations. [2016 methodology](https://www.cbs.gov.il/he/publications/doclib/2017/1699_kilometers_2016/e_print.pdf#page=17) | [Original law](https://fs.knesset.gov.il/17/law/17_lsr_300688.pdf#page=3) | [2022 table](https://www.cbs.gov.il/he/publications/doclib/2024/nesua22_1923/t05.pdf)

### Browser QA

The existing browser scenario `filters models by powertrain from a shared URL` failed once in the full local Windows run with a concurrent database audit and site build. The other 69 scenarios passed. The isolated rerun passed, as did the prior hosted full suite. The original transient failure did not reproduce in isolation, so the cause remains unconfirmed. Assertions, selectors and thresholds were retained. The focused Windows reproduction with four runs and two workers yielded two passes and two failures. In both failures the hybrid filter itself was populated, the catalog status remained in its loading state, and the Toyota Corolla result was absent when the 5 s assertion expired. The shared URL previously loaded both full-country catalog indexes (1.27 MB and 3.42 MB) before rendering results. Merged PR #37 uses maker-scoped data when available, bounds loading and adds a retry without changing the original assertions. The evidence isolates the symptom to the asynchronous load/render path under local concurrency. It does not identify the exact bottleneck.

## OVER acquisition priorities

The [23-part manifest](https://github.com/mmichaelush/MyOto/blob/8fd65661dd7ca1dcae1a84d43d7d888c41cd45c1/scripts/archive-audit/over-objects.json) lists 10,641,365 advertised rows in 401,860,667 bytes. The row count sums provider parts and can include the same plate or multiple versions. All five odometer parts have the same provider observation window on 29 July 2026. Their October storage partition describes archive closure. The cloud agent hit a permission barrier on the metadata request. This audit used the manifest and local corpus.

| Order | Parts                                                                                                                                                                                                                                                                                                                                                                         | Why                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | [`odometer-2026-10-0005`](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/abb8cecc/append_shinui_mivne_abb8cecc_56063a99/full_month=2026-10/part-0005.parquet)                                                                                                                                                                                                    | Smallest complete mileage file at 16,636,199 bytes and 425,494 advertised rows. Verify the read path, schema, positive reading coverage, first-registration cohort and overlap with the existing local snapshots.                                                                                                                                                                                                      |
| 2     | `odometer-2026-10-0001` through `0004`                                                                                                                                                                                                                                                                                                                                        | Finish the July source collection if the pilot adds coverage or a needed comparison window. Deduplicate by exact row and report distinct plates separately once all selected parts are available.                                                                                                                                                                                                                      |
| 3     | [`fleet-2026-11-0002`](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/e437ab0b/append_private_and_commercial_vehicles_e437ab0b/closed_month=2026-11/part-0002.parquet), then [`fleet-2026-10-0005`](https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/e437ab0b/append_private_and_commercial_vehicles_e437ab0b/closed_month=2026-10/part-0005.parquet) | Test the availability of VIN, road-entry and manufacture fields using the two smallest fleet parts from different archive months. Their advertised observation bounds span the July odometer window; overlap must be measured from rows. For an as-of fleet count, obtain all applicable cold parts and the corresponding hot SQL intervals and apply `first_seen <= t < last_seen` with open ends handled separately. |
| 4     | Ownership parts                                                                                                                                                                                                                                                                                                                                                               | Defer for #31 ownership denominator research. They do not add mileage or dated test evidence.                                                                                                                                                                                                                                                                                                                          |

The [OVER API guide](https://www.over.org.il/api) describes the metadata, interval and SQL surfaces. Use the provider-authorized route for the complete file and record whether local analysis and derivative publication are permitted. Retain the written source terms and checksum privately. Factonium remains a separate authorized-contact lead under [#11](https://github.com/mmichaelush/MyOto/issues/11). The [2011–2012 CBS publication](https://www.cbs.gov.il/he/publications/doclib/2014/1533/pdf/e_print.pdf#page=30) supplies an official aggregate comparator for earlier years but has no vehicle-level join key.

## Handoff to the private warehouse

Run the #32 audit once against an authorized local copy and preserve the part ID, advertised size and row count, actual byte SHA-256, independently supplied checksum if available, column semantics and terms in the private intake record. A calculated checksum establishes local repeatability. A publisher-provided checksum or immutable source version supplies independent evidence. A part number or closing month alone cannot serve as the observation time or the measurement date.

Use the [multipart warehouse handoff](parquet-footer-audit.md#minimum-contract-for-24-ingest) with one snapshot descriptor and one manifest entry per original file. The warehouse preserves exact part bytes, part keys and row ordinals. Provider-shaped Parquet may use per-part column mappings. Rows without VIN stay in normalized unresolved storage, with no guessed identity. Keep registration, road entry, observation and measurement as distinct fields. If an archive supplies only a capture range, qualify an observation anchor and retain the source precision, bounds and rights separately.

A Windows synthetic drill used two provider-shaped parts with three records and one exact duplicate. The canonical input contained two records with null VIN and test date. The existing CLI ingested both as unresolved, returned `unchanged` on reimport with the same descriptor, and left both originals byte-identical. This exercised the canonical handoff and idempotence without tracing an unsupported vehicle identity.

## July–December comparable DuckDB (private)

The comparable table is a separate population from the legacy and consolidated SQLite
cohorts above. Use the same study entry point and the pinned DuckDB wheel already used
in CI. The default writes no file and emits counts only:

```powershell
python -B scripts/research/local-mileage-study.py --over-comparable '<private comparable DuckDB>'
```

Use `--over-output '<approved private directory>'` only when a local extract is needed.
It creates `over-comparable-evidence-v1.jsonl` without replacing any file. The output
contains plate keys and source readings and is not eligible for Git, Pages, or cloud
transfer. Use a directory protected by local filesystem permissions and enough space
for the completed extract. Inputs must be closed and outside all MyOto worktrees.
The adapter opens the file read-only and does not execute external-source queries.
It reads a precomputed comparable table rather than loading another raw snapshot.
The new JSONL format has its own schema version; the legacy SQLite
`--audit-extract` mode is not an auditor for this version.

Each row preserves both readings, separate observation and snapshot days, source
capture time when available, and the source's first-registration field. “Latest
test” labels the source value, not a known date. The underlying plate pair has
no verified measurement day or direct VIN; the adapter fails closed on unexpected
claims of either. A matching reported engine serial is not proof of identity.
Later registry VIN corroboration from November–December is a separate assessment,
not in the comparable input, and is not retroactively assigned to July.
The extract retains decreases, contradictory deltas and conflicting registration
or serial evidence as review flags. None asserts a rollback or a replacement.
Before filtering or emitting candidates, the full table must have one row per
non-null exact plate key. Any duplicate, even an identical or unchanged row,
stops the audit or extract without modifying the DuckDB input. Padded aliases
are not merged. The summary separates full source rows and exact plate keys
from candidate rows; none of these counts proves distinct vehicle identities.
Unchanged pairs are skipped unless the source delta contradicts the values.
The summary reports skipped unchanged rows and keeps quality flag counters even
when they are zero. The counters describe emitted comparisons only; an invalid
input contract still fails without a partial export.

For comparisons, the supplied registration label and both typed dates are
preserved. Disagreement with the label is flagged separately from two differing
dates. The July provider timestamp is converted only to its UTC capture day; a
difference from the supplied observation day is a review flag, not a changed
observation or measurement day. Missing or unrepresentable capture time is
reported as unavailable. The December capture manifest is external to this
table, which contains no row-level source editions, verified measurement dates
or direct VIN.

The test data for this adapter is synthetic; no real records accompany the code.

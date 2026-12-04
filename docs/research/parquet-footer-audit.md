# OVER Parquet metadata and local qualification

Checkpoint 4 December 2026 for [#11](https://github.com/mmichaelush/MyOto/issues/11). This continues the [cloud archive evidence](https://github.com/mmichaelush/MyOto/pull/25) and [local inventory and cloud handoff](https://github.com/mmichaelush/MyOto/pull/26), following the [master plan](../master-plan.md). The previous HEAD, object-length and PAR1 checks were used as baseline evidence.

## Evidence from this pass

| Provider manifest            | Available part references | Provider rows | Provider bytes |
| ---------------------------- | ------------------------: | ------------: | -------------: |
| July odometer capture, full  |                         5 |     2,425,494 |     94,563,405 |
| Fleet, closed observations   |                         7 |     3,070,305 |    169,254,071 |
| July ownership capture, full |                        11 |     5,145,566 |    138,043,191 |

The [pinned manifest](../../scripts/archive-audit/over-objects.json) preserves exact unsigned object URLs, resource IDs, provider row counts and lengths, bounds, storage semantics and provider hashes. The fleet manifest now contains two November closed parts in addition to the five October parts in #25. They add 680,808 archived observations and extend the provider's `last_seen` upper bound to 26 November 2026, 00:33:32 UTC. Both are marked `deleted_from_sql=false`. These are manifest declarations and the sums count versions, so neither the population of unique vehicles nor full archive completeness follows from them. [Fleet schema](https://www.over.org.il/api/append/e437ab0b-c247-4d35-b2c4-79c2d19dbabd/schema)

The local Windows network returned 418 on the first exact four-byte metadata length request, and the isolated GitHub-hosted run returned 403 on the same request. It stopped on that response and marked the other 22 objects deferred. There were no successful object metadata reads in either environment. No data pages, raw records, footer statistics or footer bytes were uploaded. A private inventory lookup found no exact manifest-size candidate among its entries. File schemas, row-group counts and integrity of the 23 actual files remain unverified beyond the published provider metadata and prior #25 evidence. [Hosted attempt and sanitized status artifact](https://github.com/mmichaelush/MyOto/actions/runs/47281324040)

The footer client requests the four-byte little-endian metadata length at `size-8..size-5`, then precisely the advertised footer range. It excludes both PAR1 markers and the row data. It accepts only matching 206 and Content-Range, rejects redirects and response encodings, and caps the footer at 128 KiB. The compact decoder reports schema elements, physical and logical type metadata, total rows, row-group counts and rows per group. It validates consistency with the manifest and discards statistics and arbitrary key-value metadata. The footer SHA-256 is evidence of footer byte identity only.

The provider schema endpoint was also checked separately for the exact three resource IDs. It advertises 10 fields for odometer, 24 for fleet and 4 for ownership. Those named fields are pinned separately from Parquet footer evidence; the local and remote tools report provider fields missing from the actual footer and any extra footer columns. The odometer catalog includes first registration and serial number. Fleet includes manufacture year, road-entry month, last-test date and chassis. Ownership includes its separate ownership date. The temporal column labels come from the API metadata in addition to the listed fields.

## Temporal contract

OVER defines archive membership at instant `t` as `first_seen <= t AND (last_seen IS NULL OR t < last_seen)`. Use UTC. These are provider observation intervals. An interval start, interval end, import month, manufacture year, road-entry month and government test date are separate fields. An end timestamp establishes the end of an observed version; a reason such as deregistration still needs independent evidence. [OVER API](https://www.over.org.il/api)

The fleet schema advertises `capture_changes=true`, a plate archive key, `supports_as_of=true` and a hot table. All seven cold fleet parts are currently marked as retained in SQL. To reconstruct a fleet state, use the documented provider history-aware query or an authorized local extract that covers the same hot and cold sources. Incorporate archived rows only where excluded from the hot extract, or deduplicate on verified version identity; detect two simultaneous versions for a single plate and leave unresolved collisions explicit. The seven closed parts alone omit current open intervals. No baseline is established for dates before the archive starts. A single bounded aggregate `EXISTS` request to the documented provider SQL endpoint returned 401. The as-of contract was therefore checked against provider documentation and a local synthetic end-boundary test.

The cold odometer schema advertises `capture_changes=false` and no item key, despite the generic as-of capability flag. Its five objects represent one July collection span with null last-seen bounds, so it needs a contemporaneous, identity-compatible source to tie a reading to a particular inspection date. The ownership parts are separate. Avoid treating ownership versions as owner counts or joining a plate through history without corroborating identity and time. [Odometer schema](https://www.over.org.il/api/append/abb8cecc-c4ae-45c9-8526-30f379b312b1/schema) · [Government history dataset](https://data.gov.il/he/datasets/ministry_of_transport/shinui_mivne)

## Run with approved access

The remote tool has no third-party dependencies and runs with Python 3.11 or newer. Use it from a provider-permitted network or the approved Codex Cloud environment that produced #25. Begin with one object, then run the pinned set if 206 succeeds. End a probe on 401, 403, 418 or rate limiting and request the documented provider route. It does not perform authentication or full downloads.

```powershell
python scripts/archive-audit/footer.py --id odometer-2026-10-0001
python scripts/archive-audit/footer.py
python -m unittest discover -s scripts/archive-audit -v
```

The local auditor uses Python 3.11+ and a trusted DuckDB CLI. Point it at a file already acquired in approved local storage outside Git. It does not fetch URLs, upload results or modify inputs. Set `--sha256` only when an independent full-object hash is available, and `--footer-sha256` to compare with a successful remote footer run. Provider documentation describes `content_hash` as an MD5 derived from sorted row hashes. Keep it separate from a full-object SHA-256 and ask the provider for canonicalization before attempting comparison. `--decode` forces reading all columns for a separate decode check. It passes no decoded values or hashes of individual fields to the report.

```powershell
python scripts/archive-audit/local_audit.py --id odometer-2026-10-0001 --file 'D:/approved-local/part-0001.parquet' --duckdb 'C:/path/to/duckdb.exe' --decode
python scripts/archive-audit/local_audit.py --id fleet-2026-10-0001 --file 'D:/approved-local/fleet-part-0001.parquet' --as-of '2026-10-22T00:00:00Z'
```

The report distinguishes manufacture year, first road entry and first registration, with an unknown bucket for each. It includes row and distinct-key counts, positive, zero, null and invalid mileage, and availability of inspection date, chassis and serial fields. An absent source field remains explicit in `roles`. The `--as-of` result applies to one fleet fragment only. Keep local reports private until aggregate and small-cell disclosure review. The validation fixture exercised real synthetic Parquet decoding, checksums, coverage and the half-open UTC interval.

## Access, rights, and other sources

- **OVER.** Its documentation describes direct public object access, history-aware query routes and local reading. Confirm that the chosen route is permitted for the relevant files, and obtain mirror-specific reuse terms before distributing anything derived from the mirror. The government originals have their own license and conditions. No mirror-specific license was verified. [OVER documentation](https://www.over.org.il/api) · [Government data terms](https://data.gov.il/he/terms-of-use)
- **ODATA.** Reuse the exact candidate sample links and the previously held local CSV from #25 and #26. Compare full local SHA-256 only after permitted acquisition. The provider's reported license identifier was null for the relevant mirror packages. A 200-row sample is not a fleet snapshot. [Prior candidate evidence](https://github.com/mmichaelush/MyOto/pull/25)
- **Factonium.** The indexed first-party catalog names Factonium Corporation in Delaware and displays its own login and API navigation. A published support mailbox or ticket URL could not be verified. Confirm the operator through Delaware's official entity search if needed and use the platform's authorized account or API contact route to request the target dataset's version manifest, sample access, authentication method and terms. Reuse the unsent request in #26. The known protected update endpoints were not retried. [First-party catalog entry](https://factonium.com/en-us/datasets/search/f/category-property-ownership-data-11-jurisdiction-ulyanovsk-633/) · [Delaware entity search](https://icis.corp.delaware.gov/ecorp/EntitySearch/NameSearch.aspx)
- **New source lead: CBS research access.** The CBS methodology describes inspection-date and cumulative-odometer inputs, including repeat annual readings. Its research rooms serve eligible approved projects in a confidential environment, and the published special-processing route can be considered for a de-identified cohort tabulation. This is evidence of an official research route, with no confirmation that MyOto qualifies or that extracts can leave the environment. No request was sent. [Methodology](https://www.cbs.gov.il/he/publications/doclib/2023/nesua21_1892/intro_e.pdf#page=13) · [Research access](https://www.cbs.gov.il/en/Pages/Service-to-the-Public.aspx)
- **Existing seed qualified as a comparator: LeRaffl.** The repository already occurs in the project seed lists. Its Israel source card documents monthly passenger and light-commercial registration series from January 2017, grouped by road-entry date and powertrain. They are derived from the currently registered population and lose deregistered vehicles retrospectively. This is a check for monthly registration aggregates, without dated per-vehicle odometer evidence. The provider distinguishes its CC BY 4.0 charts/text from the underlying government figures. [Source card and data paths](https://leraffl.github.io/LeRaffl-Gallery/sources/israel.html)

Two other leads were checked without starting another broad archive scan:

- **Independent dated fleet lead.** Rechev Pashut describes using a 24 September 2026 snapshot of 4,181,045 registry records to compute model pages. That is a provider statement about a dated source. Confirm retention and an authorized export route with the operator before treating it as an available file, and check compatible identity and capture dates before any odometer alignment. [Publisher's source notes](https://rechev.pashut.app/data)
- **Pre-2017 official lead.** The Israel Tax Authority's 2014 vehicle review documents an analysis of 2014 inspections and states that Ministry systems collected the underlying odometer data starting 1 January 2010. The public report supplies summary tables only. Alongside the CBS route, this gives a dated government reference for a request for an approved aggregate or research extract. [2014 vehicle review, section 11](https://www.gov.il/BlobFolder/reports/tax-reviewvehicle/he/Publications_VehicleReview_vehicle2014.pdf#page=25)

The next acceptance check is a successful bounded footer response from an approved route, followed by an independently checked local copy of one eligible file. Record the exact file checksum, date semantics, actual coverage and rights in the private warehouse. Keep #11 open for those results.

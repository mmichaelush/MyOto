# Local vehicle warehouse

The warehouse is a private Node 24 CLI backed by SQLite. It uses the existing completed capture format from [capture-private-history.mjs](../scripts/capture-private-history.mjs) without changing that producer. Select an existing, access-restricted directory on an encrypted local volume outside the repository and its worktrees. Protect the SQLite database, temp files, descriptors and exports as private source data. No website or Actions process reads this store.

## Use

```text
node scripts/warehouse/cli.mjs init <private-directory>
node scripts/warehouse/cli.mjs ingest <private-directory> <local-source-file> <descriptor.json>
node scripts/warehouse/cli.mjs ingest-parts <private-directory> <manifest.json>
node scripts/warehouse/cli.mjs coverage <private-directory>
node scripts/warehouse/cli.mjs quality <private-directory>
node scripts/warehouse/cli.mjs delta <private-directory> <earlier-snapshot-id> <later-snapshot-id>
node scripts/warehouse/cli.mjs backup <private-directory> baseline.myotobak
node scripts/warehouse/cli.mjs restore <empty-private-directory> baseline.myotobak
```

A descriptor records the exact source alias, source revision, ISO observation timestamp with timezone, format and optional license string. An optional `expectedSha256` verifies source bytes against a separately recorded checksum. Keep provider rights evidence beside the descriptor. Document observation time separately from registration and test dates.

```json
{
  "source": "synthetic-local",
  "revision": "example-01",
  "observedAt": "2026-12-03T00:00:00Z",
  "format": "jsonl",
  "license": "synthetic fixture"
}
```

Supported inputs use canonical `vin`, `historicalChassis`, `plate`, `odometer`, `testDate`, `engine`, `ownerKind`, `maker`, `model`, `engineModel`, `registrationDate`, `roadStartDate`, and `measurementDate` fields. Preserve textual identifiers as strings so leading zeroes survive. Qualify field semantics against the source contract before ingesting actual data. CSV uses a comma delimiter, UTF-8 and a header. JSON is an array loaded in memory. Use streaming JSONL or CSV for large normalized files. SQLite expects the original completed capture's `capture` and `observations` tables and a matching observation timestamp. For Parquet, use a [DuckDB CLI](https://duckdb.org/install/) with JSONL output support. Put the executable on PATH or set `MYOTO_DUCKDB` to its absolute path, then set `format` to `parquet`. The adapter reads the original file, projects the canonical fields and keeps its exact bytes and checksum. It requires at least one canonical identity column, `vin`, `plate`, or `historicalChassis`, even if the file is empty. Qualify the mapping of provider-specific columns before ingestion. The tested CLI version was 1.5.6.

### Multipart capture

Use `ingest-parts` for one ordered capture spread across multiple files. Supply a private manifest with one stable key per part, its format and path, and an expected SHA-256 when the source provides a checksum. Paths are relative to the manifest or absolute. The order, keys, formats and hashes are all part of the immutable capture provenance.

```json
{
  "source": "synthetic-local",
  "revision": "example-02",
  "observedAt": "2026-12-04T00:00:00Z",
  "parts": [
    { "key": "first", "path": "first.csv", "format": "csv" },
    { "key": "second", "path": "second.parquet", "format": "parquet" }
  ]
}
```

One transaction links all original parts and records, or rolls back the entire capture. The warehouse stores each distinct input hash once and retains snapshot part number, stable part key and source row ordinal for every normalized observation. Repeating the same manifest and source bytes is idempotent. Adding, removing or reordering parts under an existing source, revision and observation timestamp is rejected. Plan staging space for all source copies plus the SQLite journal before approving any actual ingest.

Standard VINs must be 17 allowed characters and pass the same placeholder checks used by capture. A short string in `vin` never becomes a vehicle identity. To use a documented historic chassis identifier, supply it as `historicalChassis` and add `"identityPolicy": {"kind":"historical-chassis","evidenceRef":"qualified-source-schema"}` to the snapshot descriptor. The local evidence reference must identify reviewed source qualification. Qualified historical identities are typed and scoped to their source, even if another source uses an identical chassis string. Migration 4 moves formerly accepted unqualified VIN evidence to the unresolved store while retaining its original source bytes and row lineage.

Use a per-part `columns` object to point canonical fields to provider column names, for example `"columns": {"plate":"mispar_rechev","odometer":"kilometer_test_aharon"}`. Individual provider-shaped parts can be archived and ingested directly. A missing mapped field fails the import. Reviewing each mapping is required before use with actual data; omitting `measurementDate` is appropriate when inspection timing has not been independently established.

## Evidence and deltas

The schema migrations record raw files by SHA-256 and prevent adding chunks to a captured file or changing its snapshot provenance. Snapshot provenance links to the exact input, with row ordinals linking to normalized states. The import commits source, states and provenance as one transaction. Repeating the same source, revision, observed timestamp, bytes, format and license is a no-op. A differing payload or contract at the same provenance tuple fails. Stage space is required for a copy of the input and SQLite journal during ingest.

Only a qualified standard VIN or a source-scoped historical chassis links vehicle states across dates. Rows without either enter `unresolved_observation` as normalized local JSON with their identity hint (if any), snapshot, part and row lineage. No plate-only record is assigned automatically to a vehicle. A later matching workflow can use these records alongside independent evidence. Migration keeps legacy unresolved counts and raw inputs but cannot supply normalized rows never produced by the old adapter. Reprocess original parts into a separate warehouse if those old rows are needed. Each distinct state is stored once for a vehicle. Snapshot evidence and conflicting variants remain available through the local SQLite store. Plate history links observed values to dates without assuming a plate identifies one vehicle forever. Delta compares two ordered snapshots of the same source, counts only qualified identities with an unambiguous state on both sides, and reports observed changes in plate or engine number. An engine-number change is a registry observation. It does not prove a replacement event. Registration, road entry, provider test date, confirmed measurement date and snapshot observation time remain separate. A source test date or archive capture time never implies a measurement date. Calendar fields keep the precision of a year, month, day or offset-bearing timestamp, including hour precision. The original observation timestamp remains available alongside its UTC ordering key. A measurement date later than the observation fails the whole import. A partial date is rejected as future only when the time spans do not overlap and the measurement is later.

Raw variants and source lineage remain available even when the comparison treats separator, case or zero-padding changes as equivalent. Plate comparison uses numeric identity only for all-digit values. Engine comparison ignores differences in case, whitespace and hyphens. Genuine concurrent conflicts are excluded from comparison counts and remain in the evidence instead of being overwritten.

Coverage and delta reports are local aggregates. They do not by themselves satisfy publication thresholds, authorization or validated nationwide coverage. Out-of-order observations retain their observed dates. The first migration and adapters require qualified-data profiling before selecting checkpoint granularity, evaluating source drift, or making collection changes.

### Chronology quality

The private, read-only `quality` report returns counts of evaluated rows and chronology flags per snapshot, including normalized unresolved rows. Legacy unresolved counts without normalized evidence cannot be evaluated. Clearly future provider test dates and dates clearly earlier than the reported registration or road entry are review flags; the report never repairs or presents those dates as verified events. The same rule flags future registration or road-entry dates. A later first registration than road entry alone may be legitimate, such as for used imports. Overlapping partial dates are not flagged. Dates without a zone are compared at their shared civil-calendar precision; times with written offsets are compared as instants. Date sources may legitimately differ, so flags call for source review, not an automatic correction. A confirmed measurement that is wholly after observation is still rejected on intake. Input bytes, separate dates, conflicting variants and provenance remain unchanged. The report does not export identifiers, dates or event histories.

### History denominators

```text
node scripts/warehouse/cli.mjs history-coverage <private-directory> <earlier-snapshot-id> <later-snapshot-id> [reviewed-replacements.json]
```

This local report compares sealed, ordered snapshots of one source. The window shows capture times and their original precision. Capture times describe when a change was observed. They cannot establish when a repair or ownership transfer occurred. The population consists of qualified matched identities, excluding conflicting observations. Each metric then counts its own pairs with usable values on both sides.

- Engine serial records a registry change after canonical formatting is removed. It does not classify a repair.
- Registration plate excludes multiple identities claiming the same canonical plate at either endpoint. A changed plate is reported as an observed registry transition only.
- Ownership compares source ownership categories, never distinct owners or number of transfers.

The rate denominator is the metric's comparable pairs. The local report withholds numeric transition counts and rates for denominators below 20 or interior cells smaller than five. Coverage diagnostics and marginal totals remain private and must be independently reviewed before any public release. The source snapshot revision and linked/ambiguous population sizes make the limited cohort explicit.

A positive replacement finding additionally requires a separately reviewed repair document. Omit the optional file when documentation was not assessed. Keep any supplied file and documentation in approved local storage. The optional JSON array uses objects with `kind: "documented-replacement"`, `review: "verified"`, `documentRef`, `eventDate`, `partKey` and `sourceRow`. The last two locate the linked row in the later snapshot. The operator must corroborate the document against that identity and store its reference locally before recording the review. The command neither reads the referenced document nor substitutes serial differences as proof.

A date is counted only when its evidenced precision places it wholly inside the comparison window. The report counts distinct linked vehicles, so multiple documents for one vehicle do not multiply the result. It supplies no replacement rate because the reviewed documents have no verified coverage denominator. Unlinked, ambiguous and out-of-window records are excluded. Document references, row locators and vehicle identifiers are omitted from the output.

## Backup and restore

Provide a strong independent passphrase through the local process environment as `MYOTO_WAREHOUSE_PASSPHRASE`. Do not place it in Git, a descriptor, an issue, or command arguments. Backup uses SQLite's consistent copy API, gzip, and AES-256-GCM with a per-backup salt and nonce. Clear temp copies stay on the protected local volume during backup or restore. Rotate the key through a new backup and keep the recovery secret separately. Copy the encrypted file to approved independent local destinations.

To drill restore, copy the encrypted file to a separate protected test directory and run restore there. Authentication, schema version, SQLite integrity and the SHA-256 of every archived source run before installing the recovered database. An existing database is never overwritten. Record the backup's checksum, timestamp, source snapshot and coverage totals privately, then compare the restored coverage. Test recovery on both approved backup destinations before depending on either.

## Synthetic storage baseline

A single end-to-end run on Windows with Node 24.20.0 used 100, 1,000, and 10,000 JSONL rows. Ingest time includes process startup. The independently restored warehouse matched the input row count at each size.

|   Rows | Input bytes | SQLite bytes | Encrypted gzip bytes | Ingest ms |
| -----: | ----------: | -----------: | -------------------: | --------: |
|    100 |       6,379 |       81,920 |               11,718 |       314 |
|  1,000 |      65,779 |      413,696 |              111,301 |       353 |
| 10,000 |     677,779 |    3,698,688 |            1,004,262 |     1,017 |

These synthetic sizes describe a small one-capture fixture. Measure real compression, runtime, deltas, disk headroom and restore at 1%, 10% and full scale after source and storage approval.

The Parquet integration test creates its fixture at runtime. To run it locally, set `MYOTO_DUCKDB` to the trusted executable path and run `npx vitest run tests/unit/warehouse.test.mjs`. The normal local test suite does not require DuckDB. GitHub Actions verifies the SHA-256 of the pinned DuckDB 1.5.6 CLI and sets `MYOTO_DUCKDB`, so the Parquet integration test runs on every validation commit.

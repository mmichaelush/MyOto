# Local vehicle warehouse

The warehouse is a private Node 24 CLI backed by SQLite. It uses the existing completed capture format from [capture-private-history.mjs](../scripts/capture-private-history.mjs) without changing that producer. Select an existing, access-restricted directory on an encrypted local volume outside the repository and its worktrees. Protect the SQLite database, temp files, descriptors and exports as private source data. No website or Actions process reads this store.

## Use

```text
node scripts/warehouse/cli.mjs init <private-directory>
node scripts/warehouse/cli.mjs ingest <private-directory> <local-source-file> <descriptor.json>
node scripts/warehouse/cli.mjs coverage <private-directory>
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

Supported inputs use canonical `vin`, `plate`, `odometer`, `testDate`, `engine`, `ownerKind`, `maker`, `model`, and `engineModel` fields. Preserve textual identifiers as strings so leading zeroes survive. Qualify field semantics against the source contract before ingesting actual data. CSV uses a comma delimiter, UTF-8 and a header. JSON is an array loaded in memory. Use streaming JSONL or CSV for large normalized files. SQLite expects the original completed capture's `capture` and `observations` tables and a matching observation timestamp. For Parquet, use a [DuckDB CLI](https://duckdb.org/install/) with JSONL output support. Put the executable on PATH or set `MYOTO_DUCKDB` to its absolute path, then set `format` to `parquet`. The adapter reads the original file, projects the canonical fields and keeps its exact bytes and checksum. It requires a canonical `vin` column even if the file is empty. Qualify the mapping of provider-specific columns before ingestion. The tested CLI version was 1.5.6.

## Evidence and deltas

The first two schema migrations record raw files by SHA-256 and prevent adding chunks to a captured file or changing its snapshot provenance. Snapshot provenance links to the exact input, with row ordinals linking to normalized states. The import commits source, states and provenance as one transaction. Repeating the same source, revision, observed timestamp, bytes, format and license is a no-op. A differing payload or contract at the same provenance tuple fails. Stage space is required for a copy of the input and SQLite journal during ingest.

Only a usable VIN links vehicle states across dates. A missing VIN remains unresolved in the aggregate and the row remains in the original archived bytes. Each distinct state is stored once for a vehicle. Snapshot evidence and conflicting variants remain available through the local SQLite store. Plate history links observed values to dates without assuming a plate identifies one vehicle forever. Delta compares two ordered snapshots of the same source, counts only VINs with an unambiguous state on both sides, and reports observed changes in plate or engine number. An engine-number change is a registry observation. It does not prove a replacement event. A source test date remains distinct from the snapshot date.

Coverage and delta reports are local aggregates. They do not by themselves satisfy publication thresholds, authorization or validated nationwide coverage. Out-of-order observations retain their observed dates. The first migration and adapters require qualified-data profiling before selecting checkpoint granularity, evaluating source drift, or making collection changes.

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

The Parquet integration test creates its fixture at runtime. To run it locally, set `MYOTO_DUCKDB` to the trusted executable path and run `npx vitest run tests/unit/warehouse.test.mjs`. The normal test suite does not require DuckDB.

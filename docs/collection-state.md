# Durable collection state and recovery gate

Continuation of [#23](https://github.com/mmichaelush/MyOto/issues/23). The [metadata preflight](collection-preflight.md) remains the collection readiness entry point. This layer adds a local, private contract for an approved collector. It is exercised with synthetic provider pages and encrypted fixtures. Existing scheduled and manual capture behavior stays behind its owner gate.

## Storage identity gate

Distinct mount names, drive letters, partition IDs and filesystem device numbers are not evidence of independent media. Planning and capture both fail closed unless the local system shows two distinct directly attached encrypted disks. Promotion rechecks that topology before writing either copy. The existing 30% free-space policy and peak estimates are unchanged.

- Linux requires a private runner-owned root on ext4 or XFS, backed by a single dm-crypt mapping and one directly attached disk (an ordinary partition may intervene). The check rejects virtualization reported by systemd, unknown transport, unsupported multiply-backed and virtual layouts, and a shared kernel disk number or case-normalized hardware identifier. `findmnt`, `lsblk`, and `systemd-detect-virt` must be available at their standard paths.
- Windows requires a drive-letter volume with fully encrypted, active BitLocker protection and a uniquely matching directly attached disk in the local physical inventory. The capture root cannot grant allow ACLs to identities other than the current runner, SYSTEM and local administrators; unknown or unresolvable ACLs and unavailable storage/BitLocker queries fail closed. Windows also refuses unknown computer inventory, known virtualization indicators, and any reported hypervisor, including configurations where VBS makes its presence ambiguous. Unverified virtual disks, repartitioned disks and opaque Storage Spaces layouts are not approved fallbacks.
- These runtime checks supplement, not replace, the approved operator inventory of actual physical media. Do not add an override to make a VM, RAID, unverified USB bridge or an unrecognized topology pass. No local identification values are logged by the probes.

If a synthetic GPG preflight or independent restore fails and deletion of the private temporary staging also fails, the aggregate retains the original operation error as its cause and includes the cleanup failure. Stop and inspect privately before retrying; do not delete staging blindly.

## Plan and capture

Run the read-only planning command with an operator-owned JSON file outside Git:

```powershell
node scripts/collection-state.mjs --plan C:/path/outside/git/collection-plan.json
```

The JSON object contains `primary` and `backup` local directory paths, `sources` with the verified exact source plans, and an `estimates` object containing `remainingJournalBytes`, `normalizedOutputBytes`, `encryptedOutputBytes` and `backupRestoreBytes`. The command measures volume capacity itself, reads the latest-complete manifest if present and reports the change decision. It exits with status 1 when both roots share a volume or the measured peak would breach headroom. The command makes zero provider requests and writes no capture data.

1. On approved independent encrypted storage volumes, verify each provider resource ID, its revision and an exact row count. The plan contains `{ key, resourceId, revision, expectedRows }` for each source. Compare it to `readLatestComplete(primary)` via `collectionChanges(previous, sources)`. A fresh baseline needs no historical archive. Revisions, resources, counts and removed sources are evaluated independently of timestamps on local files.
2. Pass observed free capacity and measured peak estimates to `collectionBudget`. The capture preflight counts additional journal/staging bytes, normalized output, staged ciphertext, and a second ciphertext for the promoted copy on the primary volume. Supply `encryptedOutputBytes` as the estimated size of one ciphertext, not their sum. The final promotion rechecks observed free space, where the staged ciphertext is already accounted for. Its backup peak is the encrypted copy plus the plaintext restore temporary on the backup volume. Count filesystem overhead, simultaneous runs and required transient copies in the estimates. Existing retained files already reduce measured available space. Both volumes must retain 30% free after the peak.
3. Open `openCollectionJournal(checkpointPath, { sources, requestLimit, payloadLimit })` on the private staging volume outside all Git checkouts. A collector must call `reserveRequest()` before each provider attempt, including retries. The consumed allowance survives crashes. Commit an already validated and projected page via `commitPage({key, revision, offset, records})`. The ordered source IDs, page payload and checkpoint offset commit in one SQLite transaction. A failed page leaves the recovery cursor at the prior committed offset. On resume, fetch and validate current provider identity, revision and exact count before reopening. The persisted plan rejects any different revision, count or payload budget. An existing unfinished journal accepts a request-limit increase only when the approved local plan sets a higher `requestLimit` and explicitly names its exact previous cap as `requestLimitIncreaseFrom`. This preserves charged attempts and committed pages. Keep both values unchanged if you need to retry the same increase; remove the optional field once applied, and never reuse it for a new generation.
4. The caller is responsible for requesting correctly ordered provider pages, enforcing expected per-page lengths, validating source contracts and projections, and ruling out schema changes over the acquisition window. After verifying provider metadata again, `complete(currentSources)` seals exact row coverage and returns a completion receipt. Read ordered data via `pages(key)` for the private normalized export. The journal tracks serialized payload bytes. Filesystem sizing and peak reserve are separate controls.

## Preserve and restore

Encrypt the validated normalized file using the existing approved local GPG procedure. Record its plaintext SHA-256, byte count and schema version separately from the key. Call `promoteCollection` with primary and backup roots, the encrypted file, completion receipt, UTC capture date and expected plaintext evidence. The default volume check requires distinct filesystem device IDs. Also verify the destinations are independent physical media and that the staging areas are encrypted. Keep the real passphrase out of code, logs, command lines, manifests and GitHub.

Supply a format-specific `verifyRestore(path, manifest)` implementation that decrypts the actual backup into isolated encrypted staging, runs the snapshot integrity/schema checks, and returns the observed plaintext SHA-256, byte count and schema version. Promotion measures the actual ciphertext peak, checks hashes on both encrypted copies, verifies the independent restore and only then atomically advances `latest-complete.json` on the primary volume. Immutable manifests and ciphertext use content hashes; retries verify existing files. A failed restore or incomplete receipt leaves the previous latest-complete pointer available. Before staging or making any source request, the durable runner verifies the latest immutable manifest and streams its ciphertext through SHA-256 on each volume, checking both digest and byte count. A failed check identifies the affected copy and stops without decrypting, repairing that copy, or replacing the current pointer. The check reads each latest archive once, without additional copies, and is not a restore test. Verify an independently retained backup later with `verifyCollectionBackup` and the same format-specific restore check.

If the runner reports `MYOTO_COMMIT_UNCERTAIN`, the new complete pointer may already be visible even though directory sync or post-commit cleanup failed. Stop before retrying, moving old versions, or handing off. Inspect the mounted roots and current pointer, verify both immutable copies and a format-specific independent restore, and resolve any stale lease only after explicit operator confirmation that no writer is active. Do not roll back the pointer automatically. On Windows the implementation skips directory sync; a visible pointer does not by itself prove crash durability. Immutable complete manifests are staged before the pointer rename: a valid backup manifest and restore establish a candidate's integrity, not promotion or approval for warehouse handoff. Verify the pointer for current promotion, or obtain approval for the exact recovered or historical generation separately.

For a promotion interrupted while the exclusive lock is held, first verify that no other process is active. The operator can then clear only the stale lock, verify both immutable copies and retry. Do not delete accepted payloads or manifests during recovery. Storage must support SQLite durability, same-directory atomic rename and hard links. Choose a supported local filesystem and test these properties before real capture.

## Private collector adapter

After operator approval of the same storage requirements above, the local private collector can opt into the resume contract. Keep the legacy capture and its approval-gated workflow unchanged while testing this adapter.

```powershell
node --use-system-ca scripts/capture-private-history.mjs C:/approved-private-store/observations.sqlite --resume C:/approved-private-store/local-plan.json
```

Use an operator-owned plan outside Git with `primary`, `backup`, `checkpoint` (an absolute private SQLite path on the primary volume), `estimates` as in the planning command, and integer `requestLimit`, `bootstrapRequestLimit` and `payloadLimit` limits. The adapter obtains the source plans itself from two metadata requests and two disclosure-free exact-count queries on each launch. It validates IDs and exact counts, checks volume independence and peak headroom, and skips generations already promoted. Both the output and checkpoint must remain under the approved primary root. The checkpoint retains private projected rows and belongs on encrypted storage. The bootstrap uses a separate cumulative `bootstrapRequestLimit` stored per adapter in a fixed private SQLite file under the primary root. Each attempted API call (including retries) consumes allowance before it is made, even on failed and unchanged invocations. An operator may increase the cap explicitly, but must retain the ledger to preserve the already consumed allowance. The per-generation `requestLimit` covers row requests and the final metadata recheck, including retries.

The journal binds both revisions, exact totals, field projection, page size and limits. A retry replays the persisted pages in order and only requests the unfinished offsets. Resumes retain the initial journal capture time. A failed or interrupted run carries forward consumed request attempts. A changed source plan refuses to resume. An exclusive local lease prevents two adapters from scanning the same checkpoint. After an interrupted process, confirm that it is inactive before removing only its stale sibling capture lock. On successful completion the adapter rechecks exact counts and revisions before sealing an unfinished journal, runs SQLite `quick_check`, and writes a private `observations.sqlite.receipt.json` containing the completed source receipt, capture timestamp, plaintext SHA-256, bytes and schema version. It never advances the latest-complete pointer. Verify and encrypt that exact output before invoking the existing independent-backup promotion and restore gate. If a host crash leaves an export without its receipt, retain it outside the promoted baseline and choose a new output filename to re-export the finalized checkpoint. Re-export from a finalized journal rechecks the source plan without fetching vehicle rows.

This path has been evaluated using only synthetic HTTP responses and pages. The current full capture workflows do not use the local adapter. Approved independent volumes, real peak measurements and a GPG-backed restore remain required before live activation.

## Heavy fleet and durable runner

For a local, operator-approved heavy generation, use the same plan contract with its own primary and backup roots:

```powershell
node --use-system-ca scripts/capture-engine-observations.mjs --full C:/approved-heavy-store/observations.json --resume C:/path/outside/git/heavy.json
```

The heavy adapter reuses the durable journal and binds the exact source ID, revision, row count, page size and projection. It validates page identity, length, ordered IDs and the presence of each expected field before committing. On retry it replays committed pages and resumes at the first missing page. Every page attempt and the final metadata recheck consume persistent request allowance; metadata bootstrap uses the separate persistent allowance described above. A completed journal can regenerate output without scanning provider pages. The heavy export remains compatible with the existing JSON comparator.

The end-to-end runner is `node scripts/run-durable-collection.mjs heavy /private/plans/heavy.json` (or `private /private/plans/private.json`). Supply `SNAPSHOT_PASSPHRASE` through the approved secret mechanism, not a command line. Provide separate fleet-specific primary and backup directories, even when using the same underlying two independent media; each plan must include its own `fleet` and opt in with `"checkpointPerGeneration": true`. This derives the journal filename from the exact provider revision/count plan. Old journals and accepted snapshots are not deleted. Separate source plans use separate fleet roots and each latest-complete pointer is fleet-local. Account for all retained and interrupted journals in free-space planning. Do not point either fleet at an existing legacy or mixed root.

The durable runner requires GnuPG 2.2 or later in the 2.x family and a successful capability probe; the patch version is not pinned. Before requesting source metadata or rows it verifies AES256 and loopback/passphrase support by round-tripping a fixed 33-byte synthetic fixture with a throwaway passphrase, validating length and SHA-256. Missing GPG, an unavailable GPG agent, a timeout, or a fixture mismatch stops capture. This is a local capability check, not an independent restore of a real archive. The legacy workflow does not use this runner.

The runner writes transient plaintext only under the approved encrypted volumes. It encrypts with GPG and restores from the independent encrypted backup before promotion. It verifies plaintext byte count and SHA-256 through the promotion gate, checks SQLite integrity and exact source revisions for private output, and validates the heavy JSON shape and source. Backup restore failure preserves the previous latest-complete manifest. If removing independent restore staging also fails, the CLI emits a fixed warning before promotion; internal diagnostics retain the original restore failure. Do not retry or delete files automatically. On the approved host, confirm that the collector and GPG have stopped, then inspect the affected staging on the encrypted backup for residual plaintext before following the cleanup runbook. If a host is interrupted before cleanup, only its encrypted volumes contain its temporary output; confirm it is inactive before removing any lock or staging directory. Keep and verify independent backups according to the approved retention policy.

## Activation status

Hosted scheduled and dry-run jobs only perform a bounded, read-only three-request metadata preflight. A manual capture run uses only the filesystem check in that hosted preflight so every provider attempt for the capture is instead charged by the durable runner. Durable capture requires an explicit manual capture on the default branch, both `ENGINE_CAPTURE_APPROVED` and `ENGINE_DURABLE_RUNNER_APPROVED`, and the protected `myoto-private-collection` environment and a dedicated isolated runner. Do **not** register a general-purpose or public pull-request runner for this job. Restrict runner access to this approved default-branch workflow, verify environment review/branch policies and encrypted persistent mounts, and configure the environment-level plan root and passphrase only after the owner approves the destinations. If that isolation cannot be enforced, run the collector locally and leave hosted acquisition disabled.

When heavy and private roots share either physical volume, reserve applies to
the volume, not the directory. The hosted capture matrix permits only one
fleet job at a time; each adapter reads the actual free space again after
metered source discovery and before opening or resuming its row journal.
Retained files from the first fleet therefore reduce what the second can use.
A readiness failure stops that fleet before downloading rows; metadata
requests already made are still charged. Do not use two separate successful
estimates taken before either job as evidence that both can fit.

A failed capture job (including a reported uncertain promotion) cancels any
queued peer in the same hosted matrix run. This is not a guarantee about
cancellation or timeout behavior, nor a lock across later workflow runs. Do
not rerun a failed job or dispatch another capture after an uncertain outcome
until the operator has verified the pointer, both immutable copies and an
independent restore, and resolved any leftover leases and staging as described
above. Scheduled and manual dry-run preflight and synthetic PR recovery
validation are unchanged.

The matrix limit is not an inter-process or cross-repository volume lock.
For local capture, assign one operator to the shared physical pair, run one
fleet at a time, verify successful completion and cleanup, and remeasure
actual free space including retained, interrupted and temporary files before
launching the other fleet. Keep other capture, restore, warehouse import and
compaction jobs off those volumes during the run. After a failed or uncertain
run, resolve its pointer, staging and leases before any further work on the
pair; do not clear space by deleting retained evidence. Separate directory
leases cannot enforce this procedure when the directories differ.

The workflow does not upload snapshots or automatically propose aggregates. Historical 80-day artifacts are not a durable baseline or an authorization to restore old data. A new independently verified snapshot can establish a baseline; any earlier artifact migration or publication is a separate reviewed operation. The existing offline comparators remain available against approved restored inputs.

Routine CI uses synthetic pages, restart/limit/schema checks and authenticated encrypted restore fixtures for both heavy JSON and private SQLite. The collection-only pull-request job sets `MYOTO_TEST_GPG=1` to require a real GPG round trip for both formats with generated throwaway passphrases, with no provider data or secrets. Any host that denies the GPG agent socket cannot verify that gate locally. Production activation still requires an independent physical-storage decision, representative peak measurements (including loaded heavy JSON memory, SQLite compaction, retained generations and restore), and a successful GPG restore of a representative production-format capture on the approved host. No live capture or storage activation is implied by tests.

## Local warehouse handoff

Keep acquisition and warehouse writes independently controlled. The collection runner never opens the warehouse. Once an operator verifies a promoted generation and approves an encrypted staging destination, stage a hash-bound copy from the independent backup:

```powershell
node scripts/prepare-collection-warehouse.mjs <heavy-or-private> <absolute-backup-root> <manifest-id> <absolute-staging-root> "<reviewed-license-reference>"
node scripts/warehouse/cli.mjs ingest <private-warehouse> <staged-source> <staged-descriptor>
```

Supply the recovery passphrase through the local process secret mechanism. The first command re-verifies the ciphertext and uses the same GPG, format, plaintext hash and size checks as promotion. It preserves exact source revisions and the capture instant in its descriptor. The heavy adapter reshapes the verified envelope without inventing an odometer or measurement date. The second command is a separate opt-in warehouse write and must not run in Actions. Retrying the same descriptor preserves idempotence. Never stage on Git, an unencrypted volume or overlapping the backup archive. Do not use the handoff until there is independent space for warehouse staging, the warehouse database, SQLite temporary work and the restore. A manifest ID alone does not grant permission to use the source.

## Capacity decision and measured evidence

The current local volume falls below the required free-space floor before new work, and an approved independent recovery volume has not been verified. The private corpus inventory and any source-specific storage projections stay with the operator. No comparable public measurement supports an observed annual growth rate.

Use two dedicated independent physical volumes, each at least 250 GB usable as a provisional allocation: an encrypted working volume for the warehouse, capture journals and staging, and an encrypted independent recovery volume. Prefer reusing qualifying media if available. Keep another verified encrypted warehouse backup offline separately where the overall approved backup policy requires it; the independent recovery volume is not a substitute for all backups. Do not allocate new space on the currently constrained Windows volume or infer approval from the suggested size. Recompute after the representative tests and require 30% free **after** peak on both volumes. For the working volume include retained files, checkpoint growth, normalized output, ciphertext staging plus promoted copy, SQLite compaction and warehouse staging. For recovery include retained generations, a new ciphertext copy, the plaintext restore and any warehouse rebuild space. Record temporary allocated blocks, not just logical bytes, plus memory high-water and wall time at 1%, 10% and full representative scale. No growth extrapolation is a go-live approval.

Optional reproducible synthetic heavy benchmark:

```sh
MYOTO_SYNTHETIC_STORAGE_BENCH=1 npx vitest run tests/unit/heavy-capture-resume.test.mjs --disableConsoleIntercept
```

Observed for 30,000 mock provider rows: 7,440,136 bytes format payload, 7,440,164 bytes synthetic authenticated ciphertext, 28,174,018 primary logical file bytes and 14,880,300 backup logical file bytes simultaneously during restore, 18 ms synthetic decryption, 586 ms end-to-end and 225,288 KiB Vitest worker high-water RSS. These numbers are a measured fixture phase, not an OS allocated-block peak or GPG throughput, and do not validate host capacity. The run exposed and the branch fixes a restore staging cleanup race. The separate optional true-GPG cases cover both heavy JSON and private SQLite; the current test host refused the GPG agent socket, so neither GPG recovery nor production-scale peak is marked complete.

The runner handles a single interrupt or termination by cancelling in-flight provider requests, preserving committed pages and consumed request attempts, and cleaning up staging and storage leases. Noninterruptible filesystem, GPG, and SQLite operations finish or fail at the next checkpoint. Cancellation before the atomic pointer replacement leaves the previous complete generation current; a signal after the replacement does not roll back an already committed generation. Immutable encrypted objects or candidate manifests may remain outside the current pointer and can be inspected during recovery.

A later capture time does not make an older provider revision current. For the same source key and resource ID, preflight rejects provider revision timestamps earlier than those in the current complete manifest, and promotion checks again while holding its lock. The previous pointer and archives remain unchanged. Confirm the reported metadata timestamp before retrying. Do not reset the pointer to accept a provider rollback; any intentional rollback is a separate reviewed recovery decision. Malformed timestamps are rejected rather than normalized by the platform date parser. Timezone-less CKAN revision timestamps are interpreted as UTC, and fractional ordering is preserved.

An absent primary latest-complete pointer permits a new collection only if the manifest and encrypted object directories on both roots are absent or empty. Any retained archive entry, even an incomplete candidate from an interrupted first promotion, or archive path that cannot be safely inspected stops collection before provider requests or staging. Confirm the approved volumes are mounted and decide which generation is valid using the independent manifests and a verified restore before recovering the pointer; the runner never chooses a candidate, overwrites the pointer or discards history automatically.

The runner now holds fixed exclusive lease files for both storage roots through preflight, capture, restore and promotion. Before capture or data requests, it checks the immediate entries of both leased roots for reserved capture- and restore-staging names. A matching entry, an unreadable root or more than 4,096 entries requires operator inspection. It does not inspect child contents, follow child links or remove those entries. Root pairs are ordered before acquisition, so a second invocation sharing either root fails before contacting the provider. A hard kill or host loss can leave a run, journal or promotion lease. There is no expiry or automatic lease theft. On the approved host, disable competing invocations and verify both the collector and any GPG child have stopped before removing only the specific stale lock files, never a journal, manifest or object. Restart with the same plan and ledgers, and let the runner verify the latest pointer and existing backup before promotion. No approval variable, runner, collection, or warehouse import is enabled by these changes.

### Separate SQLite warehouse backup format

The warehouse CLI's `.myotobak` format is distinct from fleet GPG generations. It uses SQLite's online backup API, compression, and authenticated encryption, and verifies the restored database, foreign keys, and raw object checksums before publishing a candidate. Its local encrypted output is **not** an independent physical backup. It still needs an approved protected off-disk copy and a representative restore. Backup and restore use a private directory with an exclusive lease; a stale lease or staging directory requires operator inspection. Cleanup errors never replace the original authentication or restore failure. The restored SQLite and warehouse handoff remain plaintext in the approved private staging area; never copy or attach them to GitHub.

The v1 backup has no plaintext-length field: the encrypted archive size does not bound the restored SQLite byte count. SQLite restore measures actual free space with `statfs`, preserves the same 30% reserve, and caps allocated candidate bytes before writing each decompressed chunk. It rechecks live headroom and will not publish the candidate until GCM authentication, database integrity and the raw-data checksum walk all pass. Extra filesystem consumers can still race this budget; use dedicated private staging with quiescent storage. The SQLite backup producer's own peak is the temporary online SQLite snapshot plus the encrypted compressed archive and filesystem overhead; an operational backup-peak limit remains separate. The archive itself is already included in measured occupied space during restore.

### Optional bounded producer from an already sealed SQLite file

The operator must independently approve one self-contained private SQLite warehouse image and its exact bytes and SHA-256. No current capture or logical snapshot automatically certifies this file. After the operator has an approved seal, the opt-in command is:

```text
node scripts/warehouse/backup-sealed.mjs <private-directory> <sealed.sqlite> <backup.myotobak> <exact-bytes> <approved-sha256>
```

Use the existing private warehouse passphrase environment contract. This operation does not write to the source database or perform a live SQLite backup: it requires no WAL, SHM or rollback journal even if empty, matches the opened regular file to its path and stat identity, streams only the approved byte count through hashing and encryption, and verifies SQLite identity, integrity, raw object checksums and geometry without creating journal sidecars. Hash or file-identity changes or insufficient actual headroom block publication. This verifies an operator-supplied seal, not hostile same-account immutability or license/authority. The source bytes are already counted as occupied; additional peak is the block-rounded encrypted stream plus metadata, not a second plaintext snapshot. No-overwrite link on the same volume is not a separate-disk backup or a claim of directory crash durability. The original online producer remains unchanged and does not inherit this guarantee.

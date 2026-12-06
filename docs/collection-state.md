# Durable collection state and recovery gate

Continuation of [#23](https://github.com/mmichaelush/MyOto/issues/23). The [metadata preflight](collection-preflight.md) remains the collection readiness entry point. This layer adds a local, private contract for an approved collector. It is exercised with synthetic provider pages and encrypted fixtures. Existing scheduled and manual capture behavior stays behind its owner gate.

## Plan and capture

Run the read-only planning command with an operator-owned JSON file outside Git:

```powershell
node scripts/collection-state.mjs --plan C:/path/outside/git/collection-plan.json
```

The JSON object contains `primary` and `backup` local directory paths, `sources` with the verified exact source plans, and an `estimates` object containing `remainingJournalBytes`, `normalizedOutputBytes`, `encryptedOutputBytes` and `backupRestoreBytes`. The command measures volume capacity itself, reads the latest-complete manifest if present and reports the change decision. It exits with status 1 when both roots share a volume or the measured peak would breach headroom. The command makes zero provider requests and writes no capture data.

1. On approved independent encrypted storage volumes, verify each provider resource ID, its revision and an exact row count. The plan contains `{ key, resourceId, revision, expectedRows }` for each source. Compare it to `readLatestComplete(primary)` via `collectionChanges(previous, sources)`. A fresh baseline needs no historical archive. Revisions, resources, counts and removed sources are evaluated independently of timestamps on local files.
2. Pass observed free capacity and measured peak estimates to `collectionBudget`. Its primary peak is additional journal/staging bytes, normalized output and ciphertext together. Its backup peak is the encrypted copy plus the plaintext restore temporary on the backup volume. Count filesystem overhead, simultaneous runs and required transient copies in the estimates. Existing retained files already reduce measured available space. Both volumes must retain 30% free after the peak.
3. Open `openCollectionJournal(checkpointPath, { sources, requestLimit, payloadLimit })` on the private staging volume outside all Git checkouts. A collector must call `reserveRequest()` before each provider attempt, including retries. The consumed allowance survives crashes. Commit an already validated and projected page via `commitPage({key, revision, offset, records})`. The ordered source IDs, page payload and checkpoint offset commit in one SQLite transaction. A failed page leaves the recovery cursor at the prior committed offset. On resume, fetch and validate current provider identity, revision and exact count before reopening. The persisted plan rejects any different revision, count or budget.
4. The caller is responsible for requesting correctly ordered provider pages, enforcing expected per-page lengths, validating source contracts and projections, and ruling out schema changes over the acquisition window. After verifying provider metadata again, `complete(currentSources)` seals exact row coverage and returns a completion receipt. Read ordered data via `pages(key)` for the private normalized export. The journal tracks serialized payload bytes. Filesystem sizing and peak reserve are separate controls.

## Preserve and restore

Encrypt the validated normalized file using the existing approved local GPG procedure. Record its plaintext SHA-256, byte count and schema version separately from the key. Call `promoteCollection` with primary and backup roots, the encrypted file, completion receipt, UTC capture date and expected plaintext evidence. The default volume check requires distinct filesystem device IDs. Also verify the destinations are independent physical media and that the staging areas are encrypted. Keep the real passphrase out of code, logs, command lines, manifests and GitHub.

Supply a format-specific `verifyRestore(path, manifest)` implementation that decrypts the actual backup into isolated encrypted staging, runs the snapshot integrity/schema checks, and returns the observed plaintext SHA-256, byte count and schema version. Promotion measures the actual ciphertext peak, checks hashes on both encrypted copies, verifies the independent restore and only then atomically advances `latest-complete.json` on the primary volume. Immutable manifests and ciphertext use content hashes; retries verify existing files. A failed restore or incomplete receipt leaves the previous latest-complete pointer available. Verify an independently retained backup later with `verifyCollectionBackup` and the same format-specific restore check.

For a promotion interrupted while the exclusive lock is held, first verify that no other process is active. The operator can then clear only the stale lock, verify both immutable copies and retry. Do not delete accepted payloads or manifests during recovery. Storage must support SQLite durability, same-directory atomic rename and hard links. Choose a supported local filesystem and test these properties before real capture.

## Private collector adapter

After operator approval of the same storage requirements above, the local private collector can opt into the resume contract. Keep the legacy capture and its approval-gated workflow unchanged while testing this adapter.

```powershell
node --use-system-ca scripts/capture-private-history.mjs C:/approved-private-store/observations.sqlite --resume C:/approved-private-store/local-plan.json
```

Use an operator-owned plan outside Git with `primary`, `backup`, `checkpoint` (an absolute private SQLite path on the primary volume), `estimates` as in the planning command, and integer `requestLimit` and `payloadLimit` limits. The adapter obtains the source plans itself from two metadata requests and two disclosure-free exact-count queries on each launch. It validates IDs and exact counts, checks volume independence and peak headroom, and skips generations already promoted. Both the output and checkpoint must remain under the approved primary root. The checkpoint retains private projected rows and belongs on encrypted storage. The initial metadata bootstrap is separate from the persistent request budget. Include the post-capture verification requests and retry allowance in that budget.

The journal binds both revisions, exact totals, field projection, page size and limits. A retry replays the persisted pages in order and only requests the unfinished offsets. Resumes retain the initial journal capture time. A failed or interrupted run carries forward consumed request attempts. A changed source plan refuses to resume. An exclusive local lease prevents two adapters from scanning the same checkpoint. After an interrupted process, confirm that it is inactive before removing only its stale sibling capture lock. On successful completion the adapter rechecks exact counts and revisions before sealing an unfinished journal, runs SQLite `quick_check`, and writes a private `observations.sqlite.receipt.json` containing the completed source receipt, capture timestamp, plaintext SHA-256, bytes and schema version. It never advances the latest-complete pointer. Verify and encrypt that exact output before invoking the existing independent-backup promotion and restore gate. If a host crash leaves an export without its receipt, retain it outside the promoted baseline and choose a new output filename to re-export the finalized checkpoint. Re-export from a finalized journal rechecks the source plan without fetching vehicle rows.

This path has been evaluated using only synthetic HTTP responses and pages. The current full capture workflows do not use the local adapter. Approved independent volumes, real peak measurements and a GPG-backed restore remain required before live activation.

## Heavy fleet and durable runner

For a local, operator-approved heavy generation, use the same plan contract with its own primary and backup roots:

```powershell
node --use-system-ca scripts/capture-engine-observations.mjs --full C:/approved-heavy-store/observations.json --resume C:/path/outside/git/heavy.json
```

The heavy adapter reuses the durable journal and binds the exact source ID, revision, row count, page size and projection. It validates page identity, length, ordered IDs and the presence of each expected field before committing. On retry it replays committed pages and resumes at the first missing page. Every page attempt and the final metadata recheck consume persistent request allowance; each invocation has a separate bounded metadata bootstrap. A completed journal can regenerate output without scanning provider pages. The heavy export remains compatible with the existing JSON comparator.

The end-to-end runner is `node scripts/run-durable-collection.mjs heavy /private/plans/heavy.json` (or `private /private/plans/private.json`). Supply `SNAPSHOT_PASSPHRASE` through the approved secret mechanism, not a command line. Provide separate fleet-specific primary and backup directories, even when using the same underlying two independent media; each plan must include its own `fleet` and opt in with `"checkpointPerGeneration": true`. This derives the journal filename from the exact provider revision/count plan. Old journals and accepted snapshots are not deleted. Separate source plans use separate fleet roots and each latest-complete pointer is fleet-local. Account for all retained and interrupted journals in free-space planning. Do not point either fleet at an existing legacy or mixed root.

The runner writes transient plaintext only under the approved encrypted volumes. It encrypts with GPG and restores from the independent encrypted backup before promotion. It verifies plaintext byte count and SHA-256 through the promotion gate, checks SQLite integrity and exact source revisions for private output, and validates the heavy JSON shape and source. Backup restore failure preserves the previous latest-complete manifest. If a host is interrupted before cleanup, only its encrypted volumes contain its temporary output; confirm it is inactive before removing any lock or staging directory. Keep and verify independent backups according to the approved retention policy.

## Activation status

Hosted scheduled and dry-run jobs only perform preflight. Durable capture requires an explicit manual capture on the default branch, both `ENGINE_CAPTURE_APPROVED` and `ENGINE_DURABLE_RUNNER_APPROVED`, and the protected `myoto-private-collection` environment and a dedicated isolated runner. Do **not** register a general-purpose or public pull-request runner for this job. Restrict runner access to this approved default-branch workflow, verify environment review/branch policies and encrypted persistent mounts, and configure the environment-level plan root and passphrase only after the owner approves the destinations. If that isolation cannot be enforced, run the collector locally and leave hosted acquisition disabled.

The workflow does not upload snapshots or automatically propose aggregates. Historical 80-day artifacts are not a durable baseline or an authorization to restore old data. A new independently verified snapshot can establish a baseline; any earlier artifact migration or publication is a separate reviewed operation. The existing offline comparators remain available against approved restored inputs.

Routine CI uses synthetic pages, restart/limit/schema checks and an authenticated encrypted restore fixture. `MYOTO_TEST_GPG=1` additionally runs a real GPG fixture test on a host that permits the GPG agent socket. Production activation still requires an independent physical-storage decision, representative peak measurements (including loaded heavy JSON memory, SQLite compaction, retained generations and restore), and a successful GPG restore of a representative production-format capture on the approved host. No live capture or storage activation is implied by tests.

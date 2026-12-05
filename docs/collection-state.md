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

## Activation status

Automated tests exercise restart, revision and request/payload ceilings, independent-device and peak-capacity gates, authenticated encrypted restore, corruption detection and preservation of the last-good pointer. The library has no external storage or paid service dependency.

The existing capture workflows do not call this local contract yet. Connect source-specific checkpoint adapters and validate exact provider counts and stable source revisions before running them only on approved staging. Actual destinations, a representative peak-size measurement and a real GPG-backed recovery test remain required for activation. Hosted encrypted artifacts continue to serve as expiring staging evidence.

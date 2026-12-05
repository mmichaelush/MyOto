# Snapshot collection and storage preflight

Issue [#23](https://github.com/mmichaelush/MyOto/issues/23) covers the start of stages 4–6 of the [master plan](master-plan.md). The active engine workflow has a configured snapshot secret by name and no entries in the visible workflow run history. The historical platform cause is unverified. Its schedule is the eighth of each month, UTC. The former workflow launched full captures on dispatch. Use the revised metadata-only mode for diagnostics. First use the metadata preflight and establish storage, recovery and load budgets.

```powershell
node --use-system-ca scripts/snapshot-preflight.mjs --storage C:/
node --use-system-ca scripts/snapshot-preflight.mjs --baseline "$env:TEMP/myoto-revisions.json" --storage C:/
node --use-system-ca scripts/snapshot-preflight.mjs --storage C:/ --storage-only
node scripts/check-storage-budget.mjs C:/
```

The preflight makes exactly three sequential resource metadata requests with bounded timeouts, compares trustworthy upstream `last_modified` values with a prior successful capture manifest when supplied, and reads free capacity. There are no data downloads, source writes or snapshot changes. Store the baseline JSON outside Git. The first successful current capture and its manifest can establish a baseline for comparison independently of historical archive recovery. A missing revision, unavailable request or missing baseline is a distinct state. An unchanged result may skip capture once that baseline exists.

After `npm run build`, the budget command measures the Git object store, complete static output and optional local volume. The repository limits are 250 MB for Git objects and 500 MB for the generated site. These are MyOto's working budgets. Cache and artifact usage are read from GitHub's repository API separately. Account billing headroom remains separate.

## Collection activation

1. Use the logs in [#13](https://github.com/mmichaelush/MyOto/issues/13) and verified inventory in [#10](https://github.com/mmichaelush/MyOto/issues/10). Select a current encrypted local dataset and independent recovery destination. Measure raw, normalized, temporary and backup needs on a qualified small sample. Keep at least 30% local volume headroom as planned.
2. Use the existing capture tools `capture-private-history.mjs` and `capture-engine-observations.mjs`. Validate official bulk availability first, then measure exact count and contract before switching scan mode. Record source revision, request allowance and cursors; a resumed run must pin the same revision. Retry transient failures within the request allowance. Never advance the committed baseline on a partial run.
3. Encrypt and independently preserve each accepted snapshot before comparing or attempting publication. The revised engine workflow uploads an encrypted staging snapshot before looking for a prior snapshot. A first capture can be preserved without a comparison. Repository staging artifacts expire. A backup restored into isolated local staging must be hash- and schema-verified. Treat missing months as explicit gaps.
4. For a local scheduled supplement, use Windows Task Scheduler under the approved local operator with one instance at a time, a working directory outside Git for snapshots, a bounded runtime and no key on the command line. Start with the metadata-only command; enable data capture only when the same validation, retry, collision and recovery safeguards are in place. No task is registered by this PR.

See [the workflow and storage audit](research/actions-storage.md) for deployment and quota history.

## Measured verification and cleanup proposal

Preflight on 3 December 2026: all three resource metadata requests returned 200 with revisions. The provider calls took approximately 4.8 seconds in total. No validated capture baseline was supplied and no data rows were downloaded. The local C: volume showed about 22.6 GB free of 238.8 GB, roughly 9.5%. Use a separate approved destination before large recovery, import or capture. The existing 348,391,124-byte static build passed the 500 MB check. The local Git object store measured about 13.4 MB.

The authenticated Actions inventory returned 98 artifacts, including 96 previews, and three caches totaling 233,548,855 bytes. A review list in `%LOCALAPPDATA%/MyOto/preview-cleanup-candidates.csv` selects 80 previews totaling 2,403,276,216 bytes. The current head, last known legacy release and open PR heads were excluded. Only artifacts named `myoto-preview` older than seven days are candidates. Before removal, recheck open PR evidence links, release/rollback references and active incident holds. Any candidate used as evidence or rollback must be retained or independently preserved. Nothing was deleted.

The validation workflow keeps full deterministic checks on documentation-only PRs while omitting their preview upload. It preserves seven days for previews generated from other changes and for failure evidence. The engine workflow performs metadata preflight on schedule and on manual runs. Full capture additionally requires the owner-managed ENGINE_CAPTURE_APPROVED setting after storage and recovery signoff. Capture, encrypted staging upload and comparison are separate steps. A comparison failure leaves the completed encrypted snapshot available in staging. Each actual capture runner checks its own disk before fetching data, with a minimum of 30% free space. The same storage-only command is available for an approved local destination and makes zero provider requests. The free-space threshold is an initial gate. Measure actual temporary peak, encrypted output and independent backup capacity before activating capture. Metadata-only diagnostics can still report revisions when local capacity is too low for capture.

Read-only live checks use `verify-live` in the Pages workflow approval input. That mode skips build-to-deploy and the deploy job. The hosted check verified mobile RTL routes, asset and navigation, the live API lookup and sandboxed embedding. [Smoke run](https://github.com/mmichaelush/MyOto/actions/runs/47236032948).

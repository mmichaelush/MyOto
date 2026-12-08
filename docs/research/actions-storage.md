# GitHub Actions, storage and recovery audit

Observed 2026-12-03 at main commit `cf87469e0b2cceee613ad7dae8ff3b726df35c8c` after #14. Scope is the public MyOto repository, Pages settings and logs, repository artifacts, and recovery readiness. Account-wide billing, destinations and private restore evidence require an authorized owner view.

## Historical Pages incident (2026-12-03)

The Pages API returned `build_type: legacy`, source `main:/`, status `errored`. The legacy workflow used Jekyll and failed with invalid YAML front matter in `src/pages/models/index.astro`; it also reported a YAML parse error in `src/pages/registrations/[year].astro`. Jekyll treated normal Astro source front matter as YAML. Deployment was skipped. The failure predates #14 and recurred when GitHub automatically triggered the dynamic Pages run for its squash merge. The separately triggered MyOto validation run at that same SHA passed the actual Astro build and browser tests. [Earlier Pages run](https://github.com/mmichaelush/MyOto/actions/runs/45624365037) · [Post-merge Jekyll job](https://github.com/mmichaelush/MyOto/actions/runs/47115968133/job/144286941234) · [Passing validation](https://github.com/mmichaelush/MyOto/actions/runs/47115976977)

## Production Pages checkpoint (2026-12-08)

The last verified deployment is `e89c5b55ea3415ba10216d4dbb51ab3aa1abfbea`, published by [manual GitHub Actions run 48019684407](https://github.com/mmichaelush/MyOto/actions/runs/48019684407). Dispatch validation, build, deployment and the production smoke job passed; the public [release marker](https://mmichaelush.github.io/MyOto/release.json) independently matched that exact SHA. The earlier successful production deployment was `c2363f631b8a6a1d3e566557694490bca844de2e` ([run 47185082836](https://github.com/mmichaelush/MyOto/actions/runs/47185082836)). The legacy Jekyll failure above is historical, not the current serving path.

[Pages workflow](../../.github/workflows/pages.yml) dispatches manually. `deploy-production` requires an exact reviewed `approved_sha` on `main`; the release job rechecks the upstream ref, and the build checks the artifact for private data and repository storage limits. `verify-live` does not publish. Branch/environment reviewer policy and the actor's approval are separate checks; neither the marker nor input proves who approved. Preserve [the rollback procedure](../release.md): an expired deployment artifact must be rebuilt by an eligible all-jobs rerun of the prior workflow after maintainer approval, or restored with a reviewed restoration PR. A local two-bundle drill or an available Actions rerun is not proof of a live rollback or private-data restore.

## Workflow inventory

| Workflow                              | Trigger (UTC schedules)                                        | Permissions and retention                                                                                                                                                                      | Follow-up                                                                                             |
| ------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| MyOto validation                      | PR; push to `main` and `myoto-v2/**`                           | Contents read. Preview and Playwright failure evidence: 7 days.                                                                                                                                | Monitor build and upload sizes. Consider avoiding repeat previews for superseded runs.                |
| Publish MyOto to GitHub Pages         | Manual, approved input and `main`; one Pages concurrency group | Contents read in build; Pages write and OIDC write in deploy.                                                                                                                                  | Verify environment protection before the next approved release.                                       |
| Audit public data sources             | Mondays 04:20 and manual                                       | Contents read. Independent contract and licensing checks; no upload.                                                                                                                           | Review probe results with #12 and avoid turning periodic checks into full scans.                      |
| Refresh catalog from official sources | Day 5 at 04:40 and manual, default branch only                 | Contents and PR write. Workflow concurrency. Artifact on verified change; no explicit retention.                                                                                               | Apply explicit retention after agreeing the review window; use a read-only fetch job if split later.  |
| Observe engine serial changes         | Day 8 at 04:15 and manual, default branch only                 | Contents and Actions read during capture; publication proposal job adds contents/PR write. Capture requires explicit repository opt-in. AES256 GPG snapshots and aggregate summaries: 80 days. | Establish a verified local baseline and recovery procedure before relying on the schedule.            |
| Refresh vehicle cohort statistics     | Day 18 at 04:25 and manual, default branch only                | Contents and PR write. Workflow concurrency. Artifact on verified change; no explicit retention.                                                                                               | Check whether the manual paths can overlap the same upstream API and measure before changing cadence. |

Catalog, cohort and engine proposal jobs can leave a reviewable branch and summary link when automatic PR creation is unavailable. Check job summaries and the repository Actions PR permission before assuming that periodic refreshes open PRs. Keep token scope at job level where practical.

## Storage and quotas

The repository artifacts API listed 85 active artifacts in one page at audit time. There were 84 previews totaling 2,771,239,896 bytes and one full-engine-catalog artifact of 2,188,159 bytes. This is approximately 2.77 GB of repository-visible artifact payload and is a point-in-time inventory. The repository default artifact and log retention was 90 days. New CI previews use seven days; existing artifacts still have their own expiry. The validated #14 Windows output was 348,391,124 bytes across 35,000 files, below the plan’s 500 MB build target. One recent CI preview was approximately 92 MB compressed. [Repository artifacts API](https://api.github.com/repos/mmichaelush/MyOto/actions/artifacts) · [Preparation PR](https://github.com/mmichaelush/MyOto/pull/14)

The documented Pages maximum is 1 GB for the published site, with a soft limit of 100 GB monthly bandwidth and a 10-minute deployment timeout. The repository cache API reported three active caches totaling 233,548,855 bytes. The local audit volume had roughly 22 GiB free at measurement and has no confirmed role as a backup destination. Current billing usage, metered allowances and headroom are account-scoped and remain unverified. Record a sanitized owner-provided allowance and actual consumption before adding schedules, storage, runner capacity or retention. This audit made no billing changes. [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) · [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

### Repository artifact checkpoint (2026-12-08 UTC)

The paginated [repository artifact listing](https://api.github.com/repos/mmichaelush/MyOto/actions/artifacts) returned 349 unique records, all marked unexpired at observation time, for a sum of 27,660,035,525 reported artifact bytes. Counts and sizes are the reported payload metadata, not uncompressed `dist`, storage-hour consumption, billing, or quota remaining.

| Artifact name         | Items | Reported bytes |
| --------------------- | ----: | -------------: |
| `myoto-preview`       |   341 | 27,632,868,173 |
| `github-pages`        |     1 |     23,953,029 |
| `playwright-failure`  |     6 |      1,026,164 |
| `full-engine-catalog` |     1 |      2,188,159 |

260 preview entries had a listed lifespan of about seven days and 81 about 90 days. The then-newest preview was 98,496,195 bytes (artifact `16151925410`), with expiry 2026-12-15 08:56:48 UTC; the exact e89 Pages deployment artifact (`16149594182`) had expiry 2026-12-09 08:35:45 UTC. Artifact expiry is not published-site expiry. CI sets seven days for new previews and browser-failure artifacts; existing entries retain the expiry observed for each. No engine observation or change-summary backup artifacts appeared in this listing. That absence cannot establish private backup status or prove that the capture workflow never ran. The older cache/local disk figures above were not refreshed; account billing and a verified real restore remain unobserved.

## Snapshot continuity and restore

No current engine observation or change-summary artifact appeared in the 85-artifact listing, and the workflow-runs endpoint reported zero engine-observation runs. The workflow selects the latest earlier unexpired snapshot for the same fleet, decrypts it locally on the runner, and compares it with the new capture. A missing baseline leaves that fleet without a comparable pair. At 80 days, two missed monthly captures can leave about 90 days between successful runs and break comparison. A future successful first capture only establishes a new baseline. The artifact inventory cannot establish whether an expired snapshot or a local backup once existed. [Engine observation workflow](../../.github/workflows/engine-observations.yml) · [Local inventory and preservation #10](https://github.com/mmichaelush/MyOto/issues/10)

Before calling recovery ready, use #10's inventory to verify both fleets, the latest covered month, schema, acquisition provenance, expected bytes and ciphertext checksums. Once the owner confirms two approved independent encrypted destinations, verify copies by checksum, document key custody separately, and perform a restore into isolated local staging. Confirm successful decryption, schema, month, expected counts and valid aggregate comparison before reporting a baseline as usable. When provenance or compatibility is missing, document the coverage gap. Keep source payloads, keys and private inventory out of GitHub. Do not fetch any production source to simulate recovery.

## Next checkpoints

1. Track the Pages release SHA and approved rollback basis after each release. Do not assume any short-lived artifact is a recovery copy.
2. Owner-visible storage and usage figures for the budget and evidence of repository environment rules, then compare estimates with the monthly artifact policy.
3. Local baseline confirmation and two approved encrypted recovery destinations through #10. Check snapshots early enough to detect an approaching expiration, and keep a private local restore record.

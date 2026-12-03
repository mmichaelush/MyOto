# Preparation audit, 3 December 2026

Baseline: [f961bfb](https://github.com/mmichaelush/MyOto/commit/f961bfbbba2658b64ca3db498edbdb73a260eaea), fetched from `origin/main`. There were no open Issues or PRs before this preparation. The local checkout was on `myoto-v2/recall-and-report-layout` with no tracked or untracked working changes. Its ignored entries were `.astro/`, `dist/`, `node_modules/` and `test-results/`. All local commits were reachable from remote-tracking refs. The preparation uses a separate worktree off current main.

## Code, documentation and operations

- Astro 7, TypeScript and Node 24. The registry and CKAN discovery live under `src/data/`. Report, identity-related formatting, timeline, catalog, fleet and observation logic already exist. The private-history capture, comparison and inspection scripts provide a base for the audited history work. Keep the [architecture](architecture.md), [source coverage](source-coverage.md), [validation](validation.md) and [release](release.md) as their respective reference documents.
- Two remote research branches have unique changes relative to main. [vehicle-data-research](https://github.com/mmichaelush/MyOto/compare/main...codex/vehicle-data-research) has extensive API documentation additions. [myoto-full-catalog-check](https://github.com/mmichaelush/MyOto/compare/main...codex/myoto-full-catalog-check) has a scan workflow and engine catalog changes. Review and reuse applicable evidence before starting duplicate work.
- Actions includes PR validation, a manually approved Pages deployment, monthly catalog (day 5), engine observations (day 8), and cohort observations (day 18), plus weekly source checks. Engine observation staging artifacts specify 80 days. Actual availability and restore readiness need verification in #13 and #10. Recent workflow history showed a [successful validation](https://github.com/mmichaelush/MyOto/actions/runs/45624364649) and a [failed Pages run](https://github.com/mmichaelush/MyOto/actions/runs/45624365037). GitHub reported Pages source as legacy main root with status errored, while the repository includes a manually approved Actions deployment. #13 should verify the published baseline and propose how to reconcile the settings before a release.
- The two largest tracked files at baseline were generated catalogs at about 30.0 and 21.2 MiB. The local object database reported about 5.9 MiB packed and 11.7 MiB loose. Account quotas and production traffic require separate measurements in #13.

## Local research intake

A read-only pass checked the checkout, Downloads and relevant research folders. It found the Common Crawl path index (180,795 bytes), GitHub seed CSVs (55,721 and 8,539 bytes), a local API research copy and planning notes, and two API response samples. It also found three candidate vehicle-license documents. Treat the samples and documents as private and unverified. The path index is a list of WARC paths. The reported six historic datasets, large SQLite corpus and ownership export were not identified in this initial pass. #10 covers the full inventory, hashes, licenses, coverage, backup triage and restoration. Keep raw data, private paths and identifying material out of public evidence.

## First parallel wave

| Issue                                                 | Environment | Exclusive write scope                                            | Initial dependency                                                    |
| ----------------------------------------------------- | ----------- | ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| [#10](https://github.com/mmichaelush/MyOto/issues/10) | Local       | `docs/research/local-inventory.md`                               | None. Authorized backup requires a provisioned encrypted destination. |
| [#11](https://github.com/mmichaelush/MyOto/issues/11) | Cloud       | `docs/research/historical-archives.md`                           | None. Reuse a sanitized #10 seed handoff when it becomes available.   |
| [#12](https://github.com/mmichaelush/MyOto/issues/12) | Cloud       | `scripts/audit-resource-registry.mjs`, `docs/source-coverage.md` | None. Inspect existing research first.                                |
| [#13](https://github.com/mmichaelush/MyOto/issues/13) | Cloud       | `docs/research/actions-storage.md`                               | None. Account quota and local recovery evidence may need handoff.     |

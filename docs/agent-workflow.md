# Coordinating MyOto agents

GitHub Issues hold live status and ownership. The PR holds review, test evidence and changed paths. Keep enduring decisions in the relevant existing document and link the PR there. Use [the roadmap](roadmap.md) for sequencing and [the repository audit](preparation-audit.md) for the starting baseline.

## Claim and isolate

The maintainer or designated coordinator dispatches issues serially, even when agents execute in parallel. An issue starts **Ready** when dependencies are satisfied and nobody owns it. To claim it, the coordinator checks other active issues, branches and PRs, then records one named agent or chat, local/cloud mode, branch, exclusive write paths, read dependencies and next checkpoint in a comment. A GitHub assignee can represent the accountable human when agents share a GitHub identity. A self-assignment by a shared account does not grant ownership. If the coordinator is unavailable, continue read-only until the claim is recorded.

From the project checkout, start a fresh local worktree after claiming the issue. Replace the sample number and slug with the actual issue values. In Codex desktop, the managed Worktree option can create the checkout, then create the same task branch in it.

```sh
git fetch origin
git worktree add -b codex/123-source-contracts ../MyOto-123 origin/main
cd ../MyOto-123
npm ci
```

Cloud tasks start in an isolated checkout of current `main` with the same branch convention. Give cloud agents public URLs and sanitized fixtures only. Keep local dataset analysis and encrypted backups local. Use a separate port if another local preview is running.

## Evidence, dependencies and review

- Record **In progress**, **Blocked**, **Review** or **Done** in the latest issue checkpoint. Include UTC date, owner, branch/SHA, paths, findings, evidence link, next step and blockers. Update on handoff, blocker or review. The coordinator releases or reassigns abandoned claims in the same issue.
- Link prerequisite issues in the body. Read-only investigation can proceed while a dependency is open. Implementation depending on another change starts from main once that PR merges, unless the coordinator explicitly records a stacked PR and its base.
- Use one PR linking the issue with `Closes #123`. List what changed, decisions, exact test commands and outcome, and any data/storage or deployment implications. Update before review when main moves. Stop and coordinate if rebasing reveals overlapping ownership.
- Store durable design decisions in [architecture](architecture.md), source findings in [source coverage](source-coverage.md) or [API research](VEHICLE_DATA_API_RESEARCH.md), test guidance in [validation](validation.md) and deployment/rollback in [release](release.md). Independent investigations may use separate `docs/research/` files. Keep work-in-progress checkpoints in Issues so agents do not contend over a shared log.
- After merge and handoff, confirm the dedicated worktree is clean before removing it. Archive a Codex-managed worktree through Codex.

## Data and storage

Keep a separate, encrypted local MyOto warehouse. Retain source provenance and checksums and keep two independent backups with tested restore. Share aggregate results, licensed small derivatives or synthetic fixtures. An ordinary hash of a VIN does not anonymize it. Treat encrypted Actions artifacts as expiring staging and preserve authorized baselines before expiry. Never place source dumps or local identifiers in PRs or previews.

GitHub warns above 50 MiB and blocks files above 100 MiB. Published Pages sites are limited to 1 GB and have a soft 100 GB/month bandwidth limit. Prefer new tracked files below 10 MiB and plan against the master plan's proposed 500 MB Pages budget. Review growth of the existing generated catalogs separately. Measure actual quota and retention before proposing changes. Keep the last known good version when a data refresh fails or exceeds budget. [GitHub file limits](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github) · [Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

## Before pushing

Run `node scripts/check-pr-files.mjs <base-sha>` from the task branch before the first push and after adding commits. In PowerShell use `node scripts/check-pr-files.mjs (git rev-parse origin/main)`. This checks each added or modified blob in the branch's history, including content deleted by later commits. It screens common credential shapes, archives, restricted paths, file size and vehicle-level values in delimited tables and JSON. The CI repeat runs after upload, so keep input checks local and review the staged diff before committing. Use plain-text synthetic fixtures with values such as `SYNTHETIC-TEST1`, or aggregate tables without vehicle identifiers. Use source code to generate compressed test inputs at test runtime. Keep raw/derived distinctions, licensing and release approval in human review. If a credential already reached GitHub, notify the maintainer privately so it can be revoked and the history reviewed.

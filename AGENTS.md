# MyOto agent instructions

MyOto is a standalone Astro and TypeScript site on GitHub Pages under `/MyOto/`. It uses GitHub Actions and direct government APIs. Keep all code, data, credentials and deployment separate from car-tiv. Do not introduce Cloudflare or another service without a separate owner decision.

1. Read the [coordination runbook](docs/agent-workflow.md) and [roadmap](docs/roadmap.md) before editing. Check open Issues, PRs and relevant remote branches. Use one issue, one owner, one branch and one PR per scope. Start editing only after the coordinator records the claim and verifies write paths and dependencies.
2. Base the branch on current `origin/main`. Use a dedicated worktree or isolated cloud checkout. Do not modify another agent's branch or working tree. Ask the coordinator to resolve intersecting ownership before expanding scope.
3. Preserve existing lookup, routing, exports and Pages deployment behavior unless the issue explicitly changes them. Reuse the source registry and existing capture, comparison and workflow code. Use synthetic fixtures for routine validation.
4. Keep raw data, snapshots, source dumps, private identifiers and secrets out of Git, public Issues/PRs, logs, previews, Pages and cloud workspaces. Keep research data in approved storage outside Git. Publish only reviewed non-identifying evidence and licensed derivatives.
5. Run the validation commands in the [README](README.md#פיתוח-ובדיקות). Report exact commands, result, tested SHA and outstanding checks in the PR. Keep live probes bounded and separate from CI. Record claims, blockers and handoffs on the issue.
6. Push only the task branch and open a scoped PR. The maintainer approves merges, production deployment, changes to quotas or billing, external storage, and public projections of historical records.

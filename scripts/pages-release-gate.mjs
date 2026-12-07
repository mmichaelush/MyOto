import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repository = 'mmichaelush/MyOto';
const repositoryId = 1016217932;
const ownerId = 104845712;
const expectedChecks = ['validate', 'Python research validation'];
const githubActionsApp = 15368;
const revisionPattern = /^[a-f0-9]{40}$/;
const liveMarker = 'https://mmichaelush.github.io/MyOto/release.json';

function requireEvidence(ok, reason) {
  if (!ok) throw new Error(reason);
}

export async function checkCurrentMain(api, sha) {
  requireEvidence(revisionPattern.test(sha), 'Invalid release revision');
  const branch = await api('branches/main');
  requireEvidence(
    branch.commit?.sha === sha,
    'Release revision is no longer current main',
  );
  return branch.protected === true;
}

function deploymentRunFromStatus(status) {
  if (!status?.log_url) return null;
  const link = new URL(status.log_url);
  if (link.origin !== 'https://github.com') return null;
  return link.pathname.match(
    /^\/mmichaelush\/MyOto\/actions\/runs\/(\d+)\/job\/(\d+)$/,
  );
}

export async function allowAutomaticRelease({
  api,
  readLive,
  sha,
  currentRun,
  deploymentJob = false,
}) {
  const live = await readLive();
  if (live === sha) return false;
  requireEvidence(
    await checkCurrentMain(api, sha),
    'Automatic Pages requires protected main',
  );

  const repo = await api('');
  requireEvidence(
    repo.id === repositoryId &&
      repo.full_name === repository &&
      repo.default_branch === 'main' &&
      repo.owner?.id === ownerId &&
      repo.owner?.type === 'User',
    'Cannot verify the configured MyOto repository and owner identity',
  );

  const rules = await api('rules/branches/main');
  requireEvidence(Array.isArray(rules), 'Cannot read active main rules');
  const reviewRules = rules.filter(({ type }) => type === 'pull_request');
  requireEvidence(
    !reviewRules.some(
      (rule) => rule.parameters?.required_approving_review_count > 1,
    ),
    'An active rule requires more than one review; the sole-owner publication policy cannot be satisfied',
  );
  requireEvidence(
    reviewRules.some(
      ({ parameters: p }) =>
        p?.required_approving_review_count === 1 &&
        p.dismiss_stale_reviews_on_push === true,
    ),
    'No active single-approval rule that dismisses stale reviews on main',
  );
  requireEvidence(
    ['deletion', 'non_fast_forward'].every((type) =>
      rules.some((r) => r.type === type),
    ),
    'Main deletion/force-push are not both blocked',
  );
  const statusRule = rules.find(
    ({ type, parameters: p }) =>
      type === 'required_status_checks' &&
      p.strict_required_status_checks_policy === true &&
      expectedChecks.every((context) =>
        p.required_status_checks.some(
          (check) =>
            check.context === context &&
            check.integration_id === githubActionsApp,
        ),
      ),
  );
  requireEvidence(
    statusRule,
    'Required strict GitHub Actions checks are missing',
  );
  for (const id of new Set(rules.map((rule) => rule.ruleset_id))) {
    requireEvidence(Number.isSafeInteger(id), 'Unverifiable active ruleset');
    const ruleset = await api(`rulesets/${id}`);
    requireEvidence(
      ruleset.id === id && ruleset.enforcement === 'active',
      'Cannot verify the active ruleset details',
    );
    requireEvidence(
      Array.isArray(ruleset.bypass_actors),
      'GitHub did not expose ruleset bypass actors to this read-only workflow; automatic publication is blocked',
    );
    requireEvidence(
      ruleset.bypass_actors.length === 0,
      'An active ruleset allows bypass',
    );
  }

  const env = await api('environments/github-pages');
  const policy = await api(
    'environments/github-pages/deployment-branch-policies?per_page=100',
  );
  requireEvidence(
    env.deployment_branch_policy?.custom_branch_policies === true &&
      policy.total_count === 1 &&
      policy.branch_policies?.[0]?.name === 'main' &&
      policy.branch_policies?.[0]?.type === 'branch',
    'github-pages must permit only the main branch',
  );

  const linked = await api(`commits/${sha}/pulls?per_page=100`);
  const prs = linked.filter(
    (pr) =>
      pr.base?.ref === 'main' &&
      pr.base?.repo?.full_name === repository &&
      pr.merge_commit_sha === sha,
  );
  requireEvidence(
    prs.length === 1 && Number.isSafeInteger(prs[0].number),
    'Revision is not an unambiguous exact main PR merge',
  );
  const pr = await api(`pulls/${prs[0].number}`);
  requireEvidence(
    pr.merged === true && pr.merge_commit_sha === sha,
    'Exact PR merge is not confirmed',
  );
  requireEvidence(
    Number.isSafeInteger(pr.user?.id) && pr.user.id !== repo.owner.id,
    'The owner cannot approve an owner-authored PR; use the approved manual release path',
  );
  requireEvidence(
    revisionPattern.test(pr.head?.sha),
    'The merged PR head SHA could not be verified',
  );
  const reviews = await api(`pulls/${pr.number}/reviews?per_page=100`);
  requireEvidence(
    Array.isArray(reviews) && reviews.length < 100,
    'Review history requires manual validation',
  );
  // GitHub returns reviews chronologically. The owner's last effective review
  // supersedes earlier approvals, including when GitHub dismissed it.
  const ownerReview = reviews.findLast(
    (review) =>
      review.user?.id === repo.owner.id &&
      ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state),
  );
  requireEvidence(
    ownerReview?.state === 'APPROVED' &&
      ownerReview.user.type === 'User' &&
      ownerReview.author_association === 'OWNER' &&
      ownerReview.commit_id === pr.head.sha &&
      Date.parse(ownerReview.submitted_at) <= Date.parse(pr.merged_at),
    'The merged PR lacks a current approval from the verified repository owner',
  );

  requireEvidence(
    revisionPattern.test(live),
    'No verified live release marker; bootstrap manually',
  );
  const ancestry = await api(`compare/${live}...${sha}?per_page=1`);
  requireEvidence(
    ancestry.status === 'ahead',
    'Current main does not descend from the live release',
  );
  const deployments = await api(
    'deployments?environment=github-pages&per_page=2',
  );
  const status = async (deployment) =>
    (await api(`deployments/${deployment.id}/statuses?per_page=1`))[0];
  let production = deployments[0];
  let lastStatus = production ? await status(production) : null;
  // The environment creates a pending deployment for this job before its steps
  // start. Ignore only that exact revision/run, never an unrelated pending or
  // failed production deployment.
  if (
    deploymentJob &&
    production?.sha === sha &&
    production.environment === 'github-pages' &&
    ['queued', 'pending', 'in_progress', 'waiting'].includes(
      lastStatus?.state,
    ) &&
    deploymentRunFromStatus(lastStatus)?.[1] === String(currentRun)
  ) {
    production = deployments[1];
    lastStatus = production ? await status(production) : null;
  }
  requireEvidence(
    production?.sha === live && production.environment === 'github-pages',
    'Live revision disagrees with the latest production deployment',
  );
  requireEvidence(
    lastStatus?.state === 'success',
    'Latest production deployment is not successful',
  );
  const match = deploymentRunFromStatus(lastStatus);
  requireEvidence(
    match && match[1] !== String(currentRun),
    'Cannot tie latest production deployment to its Actions run',
  );
  const previous = await api(`actions/runs/${match[1]}`);
  const { jobs } = await api(
    `actions/runs/${match[1]}/attempts/${previous.run_attempt}/jobs?per_page=100`,
  );
  requireEvidence(
    previous.path === '.github/workflows/pages.yml' &&
      previous.head_sha === live &&
      previous.status === 'completed' &&
      previous.conclusion === 'success' &&
      jobs.some(
        (job) =>
          String(job.id) === match[2] &&
          job.name === 'deploy' &&
          job.conclusion === 'success',
      ) &&
      jobs.some(
        (job) => job.name === 'smoke-deployed' && job.conclusion === 'success',
      ),
    'Latest production deployment lacks verified post-deployment smoke. Recover manually.',
  );
  return true;
}

async function main() {
  const sha = process.env.GITHUB_SHA ?? '';
  requireEvidence(
    process.env.GITHUB_REPOSITORY === repository,
    'Unexpected production repository',
  );
  const token = process.env.GH_TOKEN;
  requireEvidence(!!token, 'GitHub read token missing');
  const api = async (path) => {
    const response = await fetch(
      `https://api.github.com/repos/${repository}${path ? `/${path}` : ''}`,
      {
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
        },
        signal: AbortSignal.timeout(15000),
      },
    );
    requireEvidence(
      response.ok,
      `Could not verify GitHub metadata (${response.status}): ${path}`,
    );
    return response.json();
  };
  const readLive = async () => {
    const response = await fetch(
      `${liveMarker}?pages_gate=${sha}-${Date.now()}`,
      {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      },
    );
    if (response.status === 404) return '';
    requireEvidence(
      response.ok,
      `Could not verify live revision (${response.status})`,
    );
    return (await response.json()).revision ?? '';
  };
  const deploymentJob = process.argv[2] === 'before-deploy';
  if (deploymentJob && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    await checkCurrentMain(api, sha);
    return;
  }
  const deploy = await allowAutomaticRelease({
    api,
    readLive,
    sha,
    currentRun: process.env.GITHUB_RUN_ID,
    deploymentJob,
  });
  if (deploymentJob) {
    requireEvidence(
      deploy,
      'Live revision changed after building; do not deploy',
    );
    return;
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `deploy=${deploy}\n`);
  console.log(
    deploy
      ? 'Protected exact current main is eligible for QA.'
      : 'Live revision is already current.',
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await main();

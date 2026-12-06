import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  allowAutomaticRelease,
  checkCurrentMain,
} from '../../scripts/pages-release-gate.mjs';

const sha = 'a'.repeat(40);
const live = 'b'.repeat(40);
const prHead = 'c'.repeat(40);
const repository = 'mmichaelush/MyOto';
const ownerId = 104845712;
const ruleset = { id: 1, enforcement: 'active', bypass_actors: [] };
function evidence() {
  return {
    '': {
      id: 1016217932,
      full_name: repository,
      default_branch: 'main',
      owner: { id: ownerId, login: 'mmichaelush', type: 'User' },
    },
    'branches/main': { protected: true, commit: { sha } },
    'rules/branches/main': [
      { type: 'non_fast_forward', ruleset_id: 1 },
      { type: 'deletion', ruleset_id: 1 },
      {
        type: 'pull_request',
        ruleset_id: 1,
        parameters: {
          required_approving_review_count: 1,
          dismiss_stale_reviews_on_push: true,
        },
      },
      {
        type: 'required_status_checks',
        ruleset_id: 1,
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [
            'validate',
            'Python research validation',
          ].map((context) => ({ context, integration_id: 15368 })),
        },
      },
    ],
    'rulesets/1': ruleset,
    'environments/github-pages': {
      deployment_branch_policy: { custom_branch_policies: true },
    },
    'environments/github-pages/deployment-branch-policies?per_page=100': {
      total_count: 1,
      branch_policies: [{ name: 'main', type: 'branch' }],
    },
    [`commits/${sha}/pulls?per_page=100`]: [
      {
        number: 2,
        merge_commit_sha: sha,
        base: { ref: 'main', repo: { full_name: repository } },
      },
    ],
    'pulls/2': {
      number: 2,
      merged: true,
      merge_commit_sha: sha,
      user: { id: 7 },
      head: { sha: prHead },
      merged_at: '2026-12-06T09:00:00Z',
    },
    'pulls/2/reviews?per_page=100': [
      {
        state: 'APPROVED',
        commit_id: prHead,
        user: { id: ownerId, type: 'User' },
        author_association: 'OWNER',
        submitted_at: '2026-12-06T08:00:00Z',
      },
    ],
    [`compare/${live}...${sha}?per_page=1`]: { status: 'ahead' },
    'deployments?environment=github-pages&per_page=2': [
      {
        id: 4,
        sha: live,
        environment: 'github-pages',
      },
    ],
    'deployments/4/statuses?per_page=1': [
      {
        state: 'success',
        log_url: 'https://github.com/mmichaelush/MyOto/actions/runs/5/job/6',
      },
    ],
    'actions/runs/5': {
      path: '.github/workflows/pages.yml',
      head_sha: live,
      status: 'completed',
      conclusion: 'success',
      run_attempt: 2,
    },
    'actions/runs/5/attempts/2/jobs?per_page=100': {
      jobs: [
        { name: 'deploy', id: 6, conclusion: 'success' },
        { name: 'smoke-deployed', conclusion: 'success' },
      ],
    },
  };
}
function inputs(overrides = {}, readLive = async () => live) {
  const data = { ...evidence(), ...overrides };
  const files = [];
  return {
    sha,
    readLive,
    currentRun: '999',
    files,
    api: async (path) => {
      files.push(path);
      assert.ok(path in data, path);
      return data[path];
    },
  };
}
test('unchanged public revision bypasses eligibility lookups and expensive QA', async () => {
  const state = inputs({}, async () => sha);
  assert.equal(await allowAutomaticRelease(state), false);
  assert.deepEqual(state.files, []);
});
test('allows only a protected exact PR merge with a verified previous production run', async () => {
  assert.equal(await allowAutomaticRelease(inputs()), true);
});
test('blocks unprotected main and detects a stale SHA', async () => {
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        'branches/main': { protected: false, commit: { sha } },
      }),
    ),
    /requires protected main/,
  );
  await assert.rejects(
    checkCurrentMain(async () => ({ commit: { sha: live } }), sha),
    /no longer current main/,
  );
});
test('blocks configured bypass and nonexclusive Pages deployment branch policy', async () => {
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        'rulesets/1': { ...ruleset, bypass_actors: [{ actor_id: 1 }] },
      }),
    ),
    /allows bypass/,
  );
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        'environments/github-pages/deployment-branch-policies?per_page=100': {
          total_count: 2,
          branch_policies: [
            { name: 'main', type: 'branch' },
            { name: 'dev', type: 'branch' },
          ],
        },
      }),
    ),
    /permit only the main branch/,
  );
});
test('never accepts a namesake required check not from GitHub Actions', async () => {
  const rules = evidence()['rules/branches/main'];
  rules.at(-1).parameters.required_status_checks[0].integration_id = 23;
  await assert.rejects(
    allowAutomaticRelease(inputs({ 'rules/branches/main': rules })),
    /strict GitHub Actions checks/,
  );
});
test('rejects direct or ambiguous commits and PR approval from an older head', async () => {
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        [`commits/${sha}/pulls?per_page=100`]: [],
      }),
    ),
    /exact main PR merge/,
  );
  const reviews = evidence()['pulls/2/reviews?per_page=100'];
  reviews[0].commit_id = 'd'.repeat(40);
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        'pulls/2/reviews?per_page=100': reviews,
      }),
    ),
    /lacks a current approval from the verified repository owner/,
  );
});
test('requires bootstrap/manual recovery if latest production cannot be independently verified', async () => {
  await assert.rejects(
    allowAutomaticRelease(inputs({}, async () => '')),
    /bootstrap manually/,
  );
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        'actions/runs/5/attempts/2/jobs?per_page=100': {
          jobs: [
            { name: 'deploy', id: 6, conclusion: 'success' },
            { name: 'smoke-deployed', conclusion: 'failure' },
          ],
        },
      }),
    ),
    /lacks verified post-deployment smoke/,
  );
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        'deployments/4/statuses?per_page=1': [{ state: 'failure' }],
      }),
    ),
    /deployment is not successful/,
  );
});

test('does not advance a rewound or unrelated default branch', async () => {
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        [`compare/${live}...${sha}?per_page=1`]: { status: 'diverged' },
      }),
    ),
    /does not descend/,
  );
});

test('a second gate ignores only this job’s own pending environment deployment', async () => {
  const path = 'deployments?environment=github-pages&per_page=2';
  const prior = evidence()[path][0];
  const inputsDuringDeployment = (run) => ({
    ...inputs({
      [path]: [{ id: 10, sha, environment: 'github-pages' }, prior],
      'deployments/10/statuses?per_page=1': [
        {
          state: 'in_progress',
          log_url: `https://github.com/mmichaelush/MyOto/actions/runs/${run}/job/11`,
        },
      ],
    }),
    deploymentJob: true,
  });
  assert.equal(
    await allowAutomaticRelease(inputsDuringDeployment('999')),
    true,
  );
  await assert.rejects(
    allowAutomaticRelease(inputsDuringDeployment('888')),
    /latest production deployment/,
  );
  await assert.rejects(
    allowAutomaticRelease({
      ...inputsDuringDeployment('999'),
      deploymentJob: false,
    }),
    /latest production deployment/,
  );
});

test('fails closed when bypass actors are redacted or malformed', async () => {
  for (const value of [undefined, null, {}, '']) {
    await assert.rejects(
      allowAutomaticRelease(
        inputs({
          'rulesets/1': { ...ruleset, bypass_actors: value },
        }),
      ),
      /did not expose ruleset bypass actors/,
    );
  }
});

test('requires the expected repository and actual user owner ID from GitHub metadata', async () => {
  const meta = evidence()[''];
  for (const changed of [
    { id: 99999 },
    { default_branch: 'staging' },
    { owner: { ...meta.owner, id: 8 } },
    { owner: { ...meta.owner, type: 'Organization' } },
  ]) {
    await assert.rejects(
      allowAutomaticRelease(inputs({ '': { ...meta, ...changed } })),
      /Cannot verify the configured MyOto repository and owner identity/,
    );
  }
});

test('rejects other reviewers even with OWNER association, and bots with the right numeric ID', async () => {
  const [review] = evidence()['pulls/2/reviews?per_page=100'];
  for (const user of [
    { id: 8, type: 'User' },
    { id: ownerId, type: 'Bot' },
    { id: ownerId },
  ]) {
    await assert.rejects(
      allowAutomaticRelease(
        inputs({
          'pulls/2/reviews?per_page=100': [{ ...review, user }],
        }),
      ),
      /lacks a current approval from the verified repository owner/,
    );
  }
});

test('rejects inconsistent association metadata even when the reviewer ID matches', async () => {
  const [review] = evidence()['pulls/2/reviews?per_page=100'];
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        'pulls/2/reviews?per_page=100': [
          { ...review, author_association: 'COLLABORATOR' },
        ],
      }),
    ),
    /lacks a current approval from the verified repository owner/,
  );
});

test('an owner-authored PR never qualifies even when its review list claims owner approval', async () => {
  await assert.rejects(
    allowAutomaticRelease(
      inputs({
        'pulls/2': { ...evidence()['pulls/2'], user: { id: ownerId } },
      }),
    ),
    /owner cannot approve an owner-authored PR/,
  );
});

test('does not promote a dismissed, superseded, or post-merge owner approval', async () => {
  const [review] = evidence()['pulls/2/reviews?per_page=100'];
  for (const updated of [
    { ...review, state: 'DISMISSED' },
    { ...review, state: 'CHANGES_REQUESTED' },
    { ...review, submitted_at: '2026-12-06T09:10:00Z' },
  ]) {
    await assert.rejects(
      allowAutomaticRelease(
        inputs({
          'pulls/2/reviews?per_page=100': [review, updated],
        }),
      ),
      /lacks a current approval from the verified repository owner/,
    );
  }
});

test('rejects any effective multi-review rule with a sole owner approver', async () => {
  const rules = evidence()['rules/branches/main'];
  const singleApproval = rules.find(({ type }) => type === 'pull_request');
  rules.push({
    ...singleApproval,
    parameters: {
      ...singleApproval.parameters,
      required_approving_review_count: 2,
    },
  });
  await assert.rejects(
    allowAutomaticRelease(inputs({ 'rules/branches/main': rules })),
    /requires more than one review/,
  );
});

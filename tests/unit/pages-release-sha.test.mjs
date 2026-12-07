import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkApprovedPagesRevision } from '../../scripts/check-pages-release-sha.mjs';

const approved = '0123456789abcdef0123456789abcdef01234567';
const other = 'abcdefabcdefabcdefabcdefabcdefabcdefabcd';

describe('manual Pages release revision', () => {
  it('accepts a full reviewed SHA matching the event and actual checkout', () => {
    expect(() =>
      checkApprovedPagesRevision(approved, approved, approved),
    ).not.toThrow();
  });

  it.each([
    undefined,
    '',
    approved.slice(0, 7),
    approved.toUpperCase(),
    ` ${approved}`,
    `${approved}\n`,
  ])('requires an exact full lowercase SHA (input %j)', (input) => {
    expect(() => checkApprovedPagesRevision(input, approved, approved)).toThrow(
      'Enter the full reviewed commit SHA',
    );
  });

  it.each([
    [other, approved],
    [approved, other],
    [other, other],
    [undefined, approved],
  ])(
    'fails closed when event or checkout is different (%j, %j)',
    (event, checkout) => {
      expect(() =>
        checkApprovedPagesRevision(approved, event, checkout),
      ).toThrow('The approved commit does not match the workflow checkout');
    },
  );
});

describe.skipIf(process.platform === 'win32')(
  'prepublish main freshness gate',
  () => {
    const workflow = readFileSync(
      new URL('../../.github/workflows/pages.yml', import.meta.url),
      'utf8',
    );
    const gate = workflow
      .split('      - name: Recheck current main before publishing\n')[1]
      .split('        run: |\n')[1]
      .split('\n      - name: Deploy the approved build')[0];

    it.each([
      ['exact commit', 0, ''],
      ['advanced main', 1, 'Current main does not match'],
      ['missing ref', 1, 'Could not verify current main'],
      ['failed Git read', 1, 'Could not verify current main'],
      ['malformed ref', 1, 'Current main does not match'],
      ['wrong mode', 1, 'requires a production dispatch'],
      ['wrong branch', 1, 'requires a production dispatch'],
      ['malformed approval', 1, 'must match the full reviewed commit'],
    ])('handles %s without contacting GitHub', (scenario, status, detail) => {
      const dir = mkdtempSync(join(tmpdir(), 'myoto-pages-gate-'));
      try {
        const git = (...args) =>
          execFileSync('git', ['-C', dir, ...args], {
            encoding: 'utf8',
          }).trim();
        git('init', '-q', '-b', 'main');
        git(
          '-c',
          'user.name=QA',
          '-c',
          'user.email=qa@example.invalid',
          'commit',
          '-q',
          '--allow-empty',
          '-m',
          'reviewed',
        );
        const sha = git('rev-parse', 'HEAD');
        if (scenario === 'advanced main') {
          git(
            '-c',
            'user.name=QA',
            '-c',
            'user.email=qa@example.invalid',
            'commit',
            '-q',
            '--allow-empty',
            '-m',
            'advanced',
          );
        }
        if (scenario === 'missing ref') git('branch', '-m', 'non-main');
        let path = process.env.PATH;
        if (scenario === 'malformed ref') {
          writeFileSync(
            join(dir, 'git'),
            '#!/bin/bash\nprintf "%s\\t%s\\n" "$MYOTO_APPROVED_SHA" refs/heads/other\n',
            { mode: 0o700 },
          );
          path = [dir, path].join(delimiter);
        }
        const result = spawnSync('bash', ['-euo', 'pipefail', '-c', gate], {
          cwd: dir,
          encoding: 'utf8',
          timeout: 5000,
          env: {
            ...process.env,
            PATH: path,
            GIT_CONFIG_COUNT: '1',
            GIT_CONFIG_KEY_0: `url.file://${dir}/${scenario === 'failed Git read' ? 'missing' : '.git'}.insteadOf`,
            GIT_CONFIG_VALUE_0: 'https://github.com/fixture/MyOto.git',
            GIT_ALLOW_PROTOCOL: 'file',
            GITHUB_REPOSITORY: 'fixture/MyOto',
            GITHUB_REF:
              scenario === 'wrong branch'
                ? 'refs/heads/feature'
                : 'refs/heads/main',
            MYOTO_RELEASE_MODE:
              scenario === 'wrong mode' ? 'verify-live' : 'deploy-production',
            MYOTO_APPROVED_SHA:
              scenario === 'malformed approval' ? sha.slice(0, 7) : sha,
            GITHUB_SHA: sha,
          },
        });
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(status);
        if (detail) expect(result.stderr).toContain(detail);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  },
);

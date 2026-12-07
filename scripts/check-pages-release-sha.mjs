import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const fullSha = /^[a-f0-9]{40}$/;

export function checkApprovedPagesRevision(approved, event, checkout) {
  if (
    typeof approved !== 'string' ||
    approved.length !== 40 ||
    !fullSha.test(approved)
  ) {
    throw new Error('Enter the full reviewed commit SHA in approved_sha.');
  }
  if (approved !== event || approved !== checkout) {
    throw new Error(
      'The approved commit does not match the workflow checkout.',
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  checkApprovedPagesRevision(
    process.env.MYOTO_APPROVED_SHA,
    process.env.GITHUB_SHA,
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  );
}

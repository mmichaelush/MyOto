import { execFileSync } from 'node:child_process';
import { test } from 'vitest';

test('runs the synthetic sealed observation reader and local formatter', () => {
  execFileSync(
    process.execPath,
    [
      '--test',
      'scripts/warehouse/test-observation-access.synthetic.mjs',
      'scripts/warehouse/test-observation-report.synthetic.mjs',
    ],
    { timeout: 10_000 },
  );
}, 12_000);

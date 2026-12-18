import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { startServer } from '../src/server/app.js';

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve(process.cwd(), 'dist/cli/main.js');
const EXAMPLE_JSON = path.resolve(process.cwd(), 'examples/monorepo-ci.json');
const EXAMPLE_OPT = path.resolve(process.cwd(), 'examples/monorepo-ci-optimized.json');

describe('integration: CLI & HTTP studio server', () => {
  it('runs CLI analyze --json and diff commands cleanly', async () => {
    const { stdout } = await execFileAsync(process.execPath, [CLI_PATH, 'analyze', EXAMPLE_JSON, '--workers', '4', '--json']);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.pipeline, 'monorepo-ci');
    assert.ok(parsed.schedule.makespan > 0);

    const diffRes = await execFileAsync(process.execPath, [
      CLI_PATH,
      'diff',
      EXAMPLE_JSON,
      EXAMPLE_OPT,
      '--json',
    ]);
    const diff = JSON.parse(diffRes.stdout);
    assert.ok(diff.deltaMakespan < 0);
    assert.equal(diff.regressed, false);
  });

  it('serves REST API endpoints and static studio HTML', async () => {
    const srv = await startServer({ port: 0, host: '127.0.0.1' });
    try {
      const health = (await fetch(`${srv.url}/api/health`).then((r) => r.json())) as { ok: boolean };
      assert.equal(health.ok, true);

      const html = await fetch(`${srv.url}/`).then((r) => r.text());
      assert.ok(html.includes('dagrun'));

      const analyze = (await fetch(`${srv.url}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workers: 4 }),
      }).then((r) => r.json())) as { cpm: { makespan: number }; schedule: { makespan: number } };
      assert.ok(analyze.cpm.makespan > 0);
      assert.ok(analyze.schedule.makespan >= analyze.cpm.makespan);

      const svg = await fetch(`${srv.url}/api/svg`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'dag', workers: 4 }),
      }).then((r) => r.text());
      assert.ok(svg.startsWith('<svg '));
    } finally {
      await srv.close();
    }
  });
});

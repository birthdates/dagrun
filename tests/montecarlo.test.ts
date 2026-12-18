import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildGraph } from '../src/core/graph.js';
import { percentile, runMonteCarlo } from '../src/core/montecarlo.js';

describe('core/montecarlo', () => {
  it('is deterministic with identical seed', () => {
    const g = buildGraph({
      name: 'mc-seed',
      tasks: [
        { id: 'a', duration: 10, needs: [] },
        { id: 'b', duration: 25, needs: ['a'] },
        { id: 'c', duration: 12, needs: ['a'] },
        { id: 'd', duration: 8, needs: ['b', 'c'] },
      ],
    });

    const r1 = runMonteCarlo(g, { workers: 2, iterations: 120, seed: 1337 });
    const r2 = runMonteCarlo(g, { workers: 2, iterations: 120, seed: 1337 });
    assert.equal(r1.mean, r2.mean);
    assert.equal(r1.p95, r2.p95);
    assert.deepEqual(r1.samples, r2.samples);
    assert.ok(r1.min <= r1.p50 && r1.p50 <= r1.p90 && r1.p90 <= r1.p95 && r1.p95 <= r1.max);
  });

  it('computes interpolated percentiles accurately', () => {
    assert.equal(percentile([10, 20, 30, 40, 50], 50), 30);
    assert.equal(percentile([10, 20, 30, 40, 50], 0), 10);
    assert.equal(percentile([10, 20, 30, 40, 50], 100), 50);
  });
});

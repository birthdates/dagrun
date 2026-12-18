import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { diffPipelines } from '../src/core/diff.js';
import { buildGraph } from '../src/core/graph.js';
import { analyzeOptimizations } from '../src/core/optimizer.js';

describe('core/optimizer & diff', () => {
  it('identifies worker scaling sweep, cache ROI, and recommendations', () => {
    const g = buildGraph({
      name: 'opt-test',
      tasks: [
        { id: 'a', duration: 30, needs: [] },
        { id: 'b', duration: 30, needs: [] },
        { id: 'c', duration: 30, needs: [] },
        { id: 'd', duration: 30, needs: [] },
        { id: 'join', duration: 40, needs: ['a', 'b', 'c', 'd'] },
      ],
    });
    const report = analyzeOptimizations(g, { workers: 1 });
    assert.equal(report.sweep[0]?.makespan, 160);
    assert.equal(report.optimalWorkers, 4);
    assert.ok(report.recommendations.some((r) => r.kind === 'scale-workers'));
    assert.ok(report.cacheImpacts.length > 0);
  });

  it('detects improvements and regressions in pipeline diffs', () => {
    const before = buildGraph({
      name: 'before',
      tasks: [
        { id: 'build', duration: 40, needs: [] },
        { id: 'test', duration: 40, needs: ['build'] },
      ],
    });
    const slower = buildGraph({
      name: 'slower',
      tasks: [
        { id: 'build', duration: 40, needs: [] },
        { id: 'test', duration: 60, needs: ['build'] },
      ],
    });
    const diff = diffPipelines(before, slower, { workers: 2, regressionThresholdPct: 5 });
    assert.equal(diff.deltaMakespan, 20);
    assert.equal(diff.regressed, true);
  });
});

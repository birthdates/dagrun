import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeCpm } from '../src/core/cpm.js';
import { buildGraph } from '../src/core/graph.js';

describe('core/cpm', () => {
  it('computes exact critical path, slack, and makespan', () => {
    const graph = buildGraph({
      name: 'cpm-basic',
      tasks: [
        { id: 'start', duration: 5, needs: [] },
        { id: 'fast', duration: 10, needs: ['start'] },
        { id: 'slow', duration: 30, needs: ['start'] },
        { id: 'end', duration: 8, needs: ['fast', 'slow'] },
      ],
    });

    const cpm = computeCpm(graph);
    assert.equal(cpm.makespan, 43);
    assert.equal(cpm.totalWork, 53);
    assert.deepEqual(cpm.criticalPath, ['start', 'slow', 'end']);
    assert.equal(cpm.byId.get('fast')?.totalSlack, 20);
    assert.equal(cpm.byId.get('slow')?.totalSlack, 0);
    assert.equal(cpm.byId.get('slow')?.isCritical, true);
    assert.equal(cpm.byId.get('fast')?.isCritical, false);
  });

  it('recomputes critical path when cached tasks shorten duration', () => {
    const graph = buildGraph({
      name: 'cpm-cache',
      tasks: [
        { id: 'a', duration: 10, needs: [] },
        { id: 'b', duration: 30, needs: ['a'], cachedDuration: 2 },
        { id: 'c', duration: 15, needs: ['a'] },
        { id: 'd', duration: 5, needs: ['b', 'c'] },
      ],
    });

    const cpm = computeCpm(graph, { cachedTasks: new Set(['b']) });
    assert.equal(cpm.makespan, 30);
    assert.deepEqual(cpm.criticalPath, ['a', 'c', 'd']);
  });
});

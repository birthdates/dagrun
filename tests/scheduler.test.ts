import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildGraph } from '../src/core/graph.js';
import { simulateSchedule } from '../src/core/scheduler.js';

describe('core/scheduler', () => {
  const spec = {
    name: 'parallel-fanout',
    tasks: [
      { id: 't1', duration: 10, needs: [], cpu: 2, memoryGb: 4 },
      { id: 't2', duration: 10, needs: [], cpu: 2, memoryGb: 4 },
      { id: 't3', duration: 10, needs: [], cpu: 2, memoryGb: 4 },
      { id: 't4', duration: 10, needs: [], cpu: 2, memoryGb: 4 },
    ],
  };

  it('respects worker pool concurrency limits', () => {
    const g = buildGraph(spec);
    const s1 = simulateSchedule(g, { workers: 1 });
    const s2 = simulateSchedule(g, { workers: 2 });
    const s4 = simulateSchedule(g, { workers: 4 });

    assert.equal(s1.makespan, 40);
    assert.equal(s2.makespan, 20);
    assert.equal(s4.makespan, 10);
    assert.equal(s4.utilization, 1);
  });

  it('enforces CPU and memory resource ceilings', () => {
    const g = buildGraph(spec);
    const cpuLimited = simulateSchedule(g, { workers: 4, totalCpu: 4 });
    assert.equal(cpuLimited.makespan, 20);
    assert.ok(cpuLimited.peakCpu <= 4);

    const memLimited = simulateSchedule(g, { workers: 4, totalMemoryGb: 4 });
    assert.equal(memLimited.makespan, 40);
    assert.ok(memLimited.peakMemoryGb <= 4);
  });

  it('tracks cache savings accurately', () => {
    const g = buildGraph({
      name: 'cache-test',
      tasks: [
        { id: 'build', duration: 40, needs: [], cachedDuration: 5 },
        { id: 'test', duration: 20, needs: ['build'] },
      ],
    });
    const sim = simulateSchedule(g, { workers: 2, cachedTasks: new Set(['build']) });
    assert.equal(sim.makespan, 25);
    assert.equal(sim.cacheTimeSaved, 35);
  });
});

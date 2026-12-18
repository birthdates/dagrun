import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildGraph, findCycle, PipelineValidationError, validatePipeline } from '../src/core/graph.js';

describe('core/graph', () => {
  it('builds topological order, layers, and transitive reduction', () => {
    const graph = buildGraph({
      name: 'diamond',
      tasks: [
        { id: 'a', duration: 10, needs: [] },
        { id: 'b', duration: 20, needs: ['a'] },
        { id: 'c', duration: 15, needs: ['a'] },
        { id: 'd', duration: 5, needs: ['a', 'b', 'c'] }, // a->d is redundant
      ],
    });

    assert.deepEqual(graph.topoOrder, ['a', 'b', 'c', 'd']);
    assert.deepEqual(graph.layerGroups, [['a'], ['b', 'c'], ['d']]);
    assert.equal(graph.redundantEdges.length, 1);
    assert.deepEqual(graph.redundantEdges[0], { from: 'a', to: 'd' });
    assert.equal(graph.reducedEdges.length, 4);
  });

  it('detects cycles with path details', () => {
    const cycle = findCycle([
      { id: 'a', duration: 5, needs: ['c'] },
      { id: 'b', duration: 5, needs: ['a'] },
      { id: 'c', duration: 5, needs: ['b'] },
    ]);
    assert.ok(cycle);
    assert.ok(cycle.length >= 3);

    assert.throws(
      () =>
        buildGraph({
          name: 'cyclic',
          tasks: [
            { id: 'a', duration: 5, needs: ['b'] },
            { id: 'b', duration: 5, needs: ['a'] },
          ],
        }),
      PipelineValidationError
    );
  });

  it('flags missing deps, self-loops, duplicates, and invalid durations', () => {
    const errors = validatePipeline({
      name: 'broken',
      tasks: [
        { id: 'a', duration: -5, needs: ['a', 'ghost'] },
        { id: 'a', duration: 10, needs: [] },
      ],
    });
    const codes = new Set(errors.map((e) => e.code));
    assert.ok(codes.has('DUPLICATE_TASK'));
    assert.ok(codes.has('INVALID_DURATION'));
    assert.ok(codes.has('SELF_DEPENDENCY'));
    assert.ok(codes.has('MISSING_DEPENDENCY'));
  });
});

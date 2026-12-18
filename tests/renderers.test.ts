import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeCpm } from '../src/core/cpm.js';
import { buildGraph } from '../src/core/graph.js';
import { runMonteCarlo } from '../src/core/montecarlo.js';
import { analyzeOptimizations } from '../src/core/optimizer.js';
import { simulateSchedule } from '../src/core/scheduler.js';
import { renderAnalysisJson, renderMarkdownReport } from '../src/renderers/json.js';
import { renderDagSvg, renderGanttSvg, renderMonteCarloSvg, renderScalingCurveSvg } from '../src/renderers/svg.js';
import { renderAnalysisTerminal } from '../src/renderers/terminal.js';

describe('renderers', () => {
  const graph = buildGraph({
    name: 'render-demo',
    tasks: [
      { id: 'checkout', duration: 8, needs: [] },
      { id: 'build', duration: 30, needs: ['checkout'] },
      { id: 'test', duration: 22, needs: ['build'] },
    ],
  });
  const cpm = computeCpm(graph);
  const sched = simulateSchedule(graph, { workers: 2 });
  const mc = runMonteCarlo(graph, { workers: 2, iterations: 60, seed: 7 });
  const opt = analyzeOptimizations(graph, { workers: 2 });

  it('renders valid SVG documents for all four chart types', () => {
    for (const svg of [
      renderDagSvg(graph, cpm),
      renderGanttSvg(graph, sched),
      renderMonteCarloSvg(graph, mc),
      renderScalingCurveSvg(graph, opt),
    ]) {
      assert.ok(svg.startsWith('<svg '));
      assert.ok(svg.endsWith('</svg>'));
    }
  });

  it('renders terminal, markdown, and JSON outputs', () => {
    const term = renderAnalysisTerminal(graph, cpm, sched, { color: false });
    assert.ok(term.includes('CRITICAL PATH'));
    assert.ok(term.includes('WORKER TIMELINE'));

    const md = renderMarkdownReport(graph, cpm, sched, opt);
    assert.ok(md.includes('# dagrun Report'));

    const json = JSON.parse(renderAnalysisJson(graph, cpm, sched));
    assert.equal(json.pipeline, 'render-demo');
    assert.equal(json.cpm.makespan, 60);
  });
});

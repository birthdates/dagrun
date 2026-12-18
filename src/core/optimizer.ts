import { computeCpm } from './cpm.js';
import { getEffectiveDuration } from './graph.js';
import { simulateSchedule } from './scheduler.js';
import type {
  CacheImpactItem,
  NormalizedGraph,
  OptimizationRecommendation,
  OptimizationReport,
  ScheduleOptions,
  SchedulingPolicy,
  WorkerSweepPoint,
} from './types.js';

/**
 * Performs worker scaling sweeps, cache ROI ranking, policy comparison,
 * and produces prioritized optimization recommendations.
 */
export function analyzeOptimizations(
  graph: NormalizedGraph,
  options: ScheduleOptions,
  maxWorkers?: number
): OptimizationReport {
  const baseline = simulateSchedule(graph, options);
  const cpm = computeCpm(graph, { cachedTasks: options.cachedTasks });
  const upperWorkers = Math.max(
    options.workers,
    Math.min(maxWorkers ?? Math.max(12, Math.min(20, graph.nodes.size)), graph.nodes.size)
  );

  // Worker scaling sweep
  const single = simulateSchedule(graph, { ...options, workers: 1 });
  const sweep: WorkerSweepPoint[] = [];
  let prevMakespan = single.makespan;

  for (let w = 1; w <= upperWorkers; w++) {
    const sim = simulateSchedule(graph, { ...options, workers: w });
    const marginalGainSec = w === 1 ? 0 : round(Math.max(0, prevMakespan - sim.makespan));
    const marginalGainPct = w === 1 || prevMakespan === 0 ? 0 : round((marginalGainSec / prevMakespan) * 100);
    sweep.push({
      workers: w,
      makespan: sim.makespan,
      cpmMakespan: sim.cpmMakespan,
      speedupVsSingle: sim.makespan > 0 ? round(single.makespan / sim.makespan) : 1,
      utilization: sim.utilization,
      resourceOverhead: sim.resourceOverhead,
      marginalGainSec,
      marginalGainPct,
    });
    prevMakespan = sim.makespan;
  }

  // Optimal worker count = smallest worker count achieving minimum makespan.
  const minSweepMakespan = Math.min(...sweep.map((p) => p.makespan));
  const optimalWorkers = sweep.find((p) => p.makespan <= minSweepMakespan + 0.01)?.workers ?? options.workers;

  // Knee point = largest worker count where marginal improvement is >= 5% or achieves >= 92% of max speedup.
  const totalSpeedupGain = single.makespan - minSweepMakespan;
  let kneeWorkers = 1;
  for (const p of sweep) {
    const achieved = single.makespan - p.makespan;
    if (totalSpeedupGain > 0 && achieved / totalSpeedupGain >= 0.9) {
      kneeWorkers = p.workers;
      break;
    }
    kneeWorkers = p.workers;
  }

  // Cache ROI ranking for each task not currently cached.
  const baseCached = options.cachedTasks ?? new Set<string>();
  const cacheImpacts: CacheImpactItem[] = [];

  for (const id of graph.topoOrder) {
    if (baseCached.has(id)) continue;
    const node = graph.nodes.get(id)!;
    const cachedSet = new Set(baseCached);
    cachedSet.add(id);

    const cachedDur = getEffectiveDuration(node, cachedSet);
    const taskSaving = round(Math.max(0, node.duration - cachedDur));
    if (taskSaving <= 0) continue;

    const simCached = simulateSchedule(graph, { ...options, cachedTasks: cachedSet });
    const pipelineSaving = round(Math.max(0, baseline.makespan - simCached.makespan));
    const pipelineSavingPct =
      baseline.makespan > 0 ? round((pipelineSaving / baseline.makespan) * 100) : 0;

    cacheImpacts.push({
      id,
      name: node.name ?? id,
      group: node.group ?? 'default',
      duration: node.duration,
      cachedDuration: cachedDur,
      taskSaving,
      pipelineSaving,
      pipelineSavingPct,
      isCritical: cpm.byId.get(id)?.isCritical ?? false,
    });
  }

  cacheImpacts.sort(
    (a, b) =>
      b.pipelineSaving - a.pipelineSaving ||
      Number(b.isCritical) - Number(a.isCritical) ||
      b.taskSaving - a.taskSaving
  );

  // Actionable recommendations
  const recommendations: OptimizationRecommendation[] = [];

  if (kneeWorkers > options.workers) {
    const targetPoint = sweep.find((p) => p.workers === kneeWorkers);
    const saving = round(Math.max(0, baseline.makespan - (targetPoint?.makespan ?? baseline.makespan)));
    if (saving > 1) {
      recommendations.push({
        kind: 'scale-workers',
        severity: saving / Math.max(1, baseline.makespan) >= 0.15 ? 'high' : 'medium',
        title: `Scale worker pool from ${options.workers} to ${kneeWorkers}`,
        detail: `Reduces wall-clock time from ${baseline.makespan}s to ${targetPoint?.makespan}s (${round((saving / baseline.makespan) * 100)}% faster) before hitting diminishing returns.`,
        estimatedSavingSec: saving,
      });
    }
  } else if (options.workers > optimalWorkers && optimalWorkers > 0) {
    recommendations.push({
      kind: 'scale-workers',
      severity: 'low',
      title: `Right-size worker pool from ${options.workers} down to ${optimalWorkers}`,
      detail: `Workers beyond ${optimalWorkers} provide no wall-clock speedup; trimming saves runner cost while keeping makespan at ${minSweepMakespan}s.`,
      estimatedSavingSec: 0,
    });
  }

  for (const item of cacheImpacts.slice(0, 3)) {
    if (item.pipelineSaving >= 2) {
      recommendations.push({
        kind: 'enable-cache',
        severity: item.pipelineSavingPct >= 10 ? 'high' : 'medium',
        title: `Cache task "${item.id}"`,
        detail: `Saves ${item.pipelineSaving}s (${item.pipelineSavingPct}%) end-to-end by cutting "${item.id}" from ${item.duration}s to ${item.cachedDuration}s.`,
        estimatedSavingSec: item.pipelineSaving,
        targetTaskId: item.id,
      });
    }
  }

  // Flag oversized critical-path tasks that are good candidates for sharding/splitting.
  for (const metric of cpm.tasks) {
    if (!metric.isCritical) continue;
    const share = cpm.makespan > 0 ? metric.effectiveDuration / cpm.makespan : 0;
    if (share >= 0.25 && metric.effectiveDuration >= 20) {
      recommendations.push({
        kind: 'split-task',
        severity: share >= 0.35 ? 'high' : 'medium',
        title: `Shard critical task "${metric.id}"`,
        detail: `Task "${metric.id}" accounts for ${round(share * 100)}% of the critical path (${metric.effectiveDuration}s). Splitting it into 2 parallel shards could save ~${round(metric.effectiveDuration * 0.45)}s.`,
        estimatedSavingSec: round(metric.effectiveDuration * 0.45),
        targetTaskId: metric.id,
      });
    }
  }

  if (graph.redundantEdges.length > 0) {
    const sample = graph.redundantEdges
      .slice(0, 3)
      .map((e) => `${e.from}→${e.to}`)
      .join(', ');
    recommendations.push({
      kind: 'reduce-redundancy',
      severity: 'low',
      title: `Remove ${graph.redundantEdges.length} transitive edge(s)`,
      detail: `Explicit dependencies already implied by upstream chains: ${sample}. Cleaning them simplifies graph maintenance.`,
      estimatedSavingSec: 0,
    });
  }

  // Check if a different scheduling policy beats the current one.
  const policies: SchedulingPolicy[] = ['critical-path', 'longest-first', 'shortest-first', 'priority', 'fifo'];
  const currentPolicy = options.policy ?? 'critical-path';
  let bestPolicy = currentPolicy;
  let bestMakespan = baseline.makespan;
  for (const p of policies) {
    if (p === currentPolicy) continue;
    const sim = simulateSchedule(graph, { ...options, policy: p });
    if (sim.makespan < bestMakespan - 0.5) {
      bestMakespan = sim.makespan;
      bestPolicy = p;
    }
  }
  if (bestPolicy !== currentPolicy) {
    const saving = round(baseline.makespan - bestMakespan);
    recommendations.push({
      kind: 'policy',
      severity: saving >= 5 ? 'medium' : 'low',
      title: `Switch scheduling policy to "${bestPolicy}"`,
      detail: `Outperforms "${currentPolicy}" by ${saving}s (${baseline.makespan}s → ${bestMakespan}s) under ${options.workers} worker(s).`,
      estimatedSavingSec: saving,
    });
  }

  recommendations.sort((a, b) => {
    const order = { high: 0, medium: 1, low: 2 };
    return order[a.severity] - order[b.severity] || b.estimatedSavingSec - a.estimatedSavingSec;
  });

  return {
    baselineMakespan: baseline.makespan,
    cpmMakespan: cpm.makespan,
    optimalWorkers,
    kneeWorkers,
    sweep,
    cacheImpacts,
    recommendations,
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

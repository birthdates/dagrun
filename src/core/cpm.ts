import { countDownstream, countUpstream, getEffectiveDuration } from './graph.js';
import type { CpmResult, CpmTaskMetrics, NormalizedGraph } from './types.js';

const EPS = 1e-6;

/**
 * Runs the Critical Path Method (CPM) on a normalized DAG.
 * Computes earliest/latest start & finish, total slack, free slack,
 * bottleneck scores, and all critical paths.
 */
export function computeCpm(
  graph: NormalizedGraph,
  options?: { cachedTasks?: Set<string>; durationOverrides?: Map<string, number>; maxPaths?: number }
): CpmResult {
  const cachedTasks = options?.cachedTasks;
  const overrides = options?.durationOverrides;
  const maxPaths = options?.maxPaths ?? 12;

  const effDuration = new Map<string, number>();
  const es = new Map<string, number>();
  const ef = new Map<string, number>();

  let makespan = 0;
  let totalWork = 0;

  // Forward pass
  for (const id of graph.topoOrder) {
    const node = graph.nodes.get(id)!;
    const dur = overrides?.get(id) ?? getEffectiveDuration(node, cachedTasks);
    effDuration.set(id, dur);
    totalWork += dur;

    let start = 0;
    for (const dep of graph.dependencies.get(id) ?? []) {
      start = Math.max(start, ef.get(dep) ?? 0);
    }
    const finish = start + dur;
    es.set(id, start);
    ef.set(id, finish);
    makespan = Math.max(makespan, finish);
  }

  // Backward pass
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();
  for (let i = graph.topoOrder.length - 1; i >= 0; i--) {
    const id = graph.topoOrder[i]!;
    const children = graph.dependents.get(id) ?? [];
    let finish = makespan;
    if (children.length > 0) {
      finish = Infinity;
      for (const child of children) {
        finish = Math.min(finish, ls.get(child) ?? makespan);
      }
    }
    const dur = effDuration.get(id) ?? 0;
    lf.set(id, finish);
    ls.set(id, finish - dur);
  }

  const tasks: CpmTaskMetrics[] = [];
  const byId = new Map<string, CpmTaskMetrics>();
  const totalNodes = Math.max(1, graph.nodes.size - 1);

  for (const id of graph.topoOrder) {
    const node = graph.nodes.get(id)!;
    const dur = effDuration.get(id) ?? node.duration;
    const earliestStart = round(es.get(id) ?? 0);
    const earliestFinish = round(ef.get(id) ?? 0);
    const latestStart = round(ls.get(id) ?? 0);
    const latestFinish = round(lf.get(id) ?? 0);
    const totalSlack = round(Math.max(0, latestStart - earliestStart));

    const children = graph.dependents.get(id) ?? [];
    let freeSlack = 0;
    if (children.length > 0) {
      let minChildEs = Infinity;
      for (const c of children) {
        minChildEs = Math.min(minChildEs, es.get(c) ?? makespan);
      }
      freeSlack = round(Math.max(0, minChildEs - (ef.get(id) ?? 0)));
    } else {
      freeSlack = round(Math.max(0, makespan - (ef.get(id) ?? 0)));
    }

    const isCritical = totalSlack <= EPS;
    const downstreamCount = countDownstream(graph, id);
    const upstreamCount = countUpstream(graph, id);

    // Weighted bottleneck score combining duration share, slack tightness, and fan-out impact.
    const durationShare = makespan > 0 ? dur / makespan : 0;
    const slackFactor = makespan > 0 ? Math.max(0, 1 - totalSlack / makespan) : 1;
    const downstreamFactor = downstreamCount / totalNodes;
    const bottleneckScore = round(
      Math.min(100, (durationShare * 45 + slackFactor * 30 + downstreamFactor * 25))
    );

    const metric: CpmTaskMetrics = {
      id,
      name: node.name ?? id,
      group: node.group ?? 'default',
      duration: node.duration,
      effectiveDuration: round(dur),
      cached: Boolean(cachedTasks?.has(id)),
      layer: graph.layers.get(id) ?? 0,
      earliestStart,
      earliestFinish,
      latestStart,
      latestFinish,
      totalSlack,
      freeSlack,
      isCritical,
      bottleneckScore,
      downstreamCount,
      upstreamCount,
    };

    tasks.push(metric);
    byId.set(id, metric);
  }

  // Enumerate critical paths (bounded by maxPaths to prevent exponential blowup).
  const allCriticalPaths: string[][] = [];
  const criticalRoots = graph.topoOrder.filter((id) => {
    const m = byId.get(id)!;
    return m.isCritical && (graph.dependencies.get(id)?.length ?? 0) === 0;
  });

  const walk = (id: string, path: string[]): void => {
    if (allCriticalPaths.length >= maxPaths) return;
    const curFinish = ef.get(id) ?? 0;
    const children = (graph.dependents.get(id) ?? []).filter((child) => {
      const cm = byId.get(child)!;
      if (!cm.isCritical) return false;
      const childStart = es.get(child) ?? 0;
      return Math.abs(childStart - curFinish) <= EPS;
    });

    if (children.length === 0) {
      if (Math.abs(curFinish - makespan) <= EPS) {
        allCriticalPaths.push([...path]);
      }
      return;
    }

    // Prefer longest-duration children first for a crisp primary critical path.
    children.sort((a, b) => (effDuration.get(b) ?? 0) - (effDuration.get(a) ?? 0));
    for (const child of children) {
      path.push(child);
      walk(child, path);
      path.pop();
      if (allCriticalPaths.length >= maxPaths) return;
    }
  };

  for (const root of criticalRoots) {
    walk(root, [root]);
    if (allCriticalPaths.length >= maxPaths) break;
  }

  const criticalPath = allCriticalPaths[0] ?? [];
  const theoreticalSpeedup = makespan > 0 ? round(totalWork / makespan) : 0;
  const parallelEfficiency =
    theoreticalSpeedup > 0 ? round(Math.min(1, theoreticalSpeedup / Math.max(1, graph.nodes.size))) : 0;

  return {
    makespan: round(makespan),
    totalWork: round(totalWork),
    theoreticalSpeedup,
    parallelEfficiency,
    criticalPath,
    allCriticalPaths,
    tasks,
    byId,
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

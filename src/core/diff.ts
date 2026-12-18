import { computeCpm } from './cpm.js';
import { simulateSchedule } from './scheduler.js';
import type { NormalizedGraph, PipelineDiffItem, PipelineDiffReport } from './types.js';

/**
 * Compares two pipelines (e.g. main branch vs PR branch) to detect
 * wall-clock regressions, critical path shifts, and task-level deltas.
 */
export function diffPipelines(
  before: NormalizedGraph,
  after: NormalizedGraph,
  options?: { workers?: number; regressionThresholdPct?: number }
): PipelineDiffReport {
  const workers = options?.workers ?? 4;
  const threshold = options?.regressionThresholdPct ?? 5;

  const beforeCpm = computeCpm(before);
  const afterCpm = computeCpm(after);
  const beforeSim = simulateSchedule(before, { workers });
  const afterSim = simulateSchedule(after, { workers });

  const allIds = new Set<string>([...before.nodes.keys(), ...after.nodes.keys()]);
  const tasks: PipelineDiffItem[] = [];

  for (const id of [...allIds].sort()) {
    const b = before.nodes.get(id);
    const a = after.nodes.get(id);
    if (!b && a) {
      tasks.push({
        id,
        status: 'added',
        afterDuration: a.duration,
        deltaDuration: round(a.duration),
        deltaPct: 100,
      });
    } else if (b && !a) {
      tasks.push({
        id,
        status: 'removed',
        beforeDuration: b.duration,
        deltaDuration: round(-b.duration),
        deltaPct: -100,
      });
    } else if (b && a) {
      const delta = round(a.duration - b.duration);
      const changed = Math.abs(delta) > 1e-6 || !sameSet(b.needs, a.needs);
      tasks.push({
        id,
        status: changed ? 'changed' : 'unchanged',
        beforeDuration: b.duration,
        afterDuration: a.duration,
        deltaDuration: delta,
        deltaPct: b.duration > 0 ? round((delta / b.duration) * 100) : 0,
      });
    }
  }

  tasks.sort((a, b) => Math.abs(b.deltaDuration) - Math.abs(a.deltaDuration) || a.id.localeCompare(b.id));

  const deltaMakespan = round(afterSim.makespan - beforeSim.makespan);
  const deltaMakespanPct =
    beforeSim.makespan > 0 ? round((deltaMakespan / beforeSim.makespan) * 100) : 0;
  const criticalPathChanged = beforeCpm.criticalPath.join('>') !== afterCpm.criticalPath.join('>');
  const deltaWork = round(afterCpm.totalWork - beforeCpm.totalWork);

  return {
    beforeName: before.spec.name,
    afterName: after.spec.name,
    beforeMakespan: beforeSim.makespan,
    afterMakespan: afterSim.makespan,
    deltaMakespan,
    deltaMakespanPct,
    beforeCriticalPath: beforeCpm.criticalPath,
    afterCriticalPath: afterCpm.criticalPath,
    criticalPathChanged,
    beforeWork: beforeCpm.totalWork,
    afterWork: afterCpm.totalWork,
    deltaWork,
    tasks,
    regressed: deltaMakespanPct > threshold,
  };
}

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sb = new Set(b);
  return a.every((x) => sb.has(x));
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

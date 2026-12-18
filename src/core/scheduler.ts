import { computeCpm } from './cpm.js';
import { getEffectiveDuration } from './graph.js';
import type {
  NormalizedGraph,
  ScheduleOptions,
  ScheduleResult,
  ScheduledTask,
  SchedulingPolicy,
  WorkerUtilization,
} from './types.js';

/**
 * Resource-constrained list scheduler (RCPSP heuristic).
 * Assigns ready tasks to workers respecting concurrency limits, CPU cores,
 * memory ceilings, and configurable dispatch policies.
 */
export function simulateSchedule(
  graph: NormalizedGraph,
  options: ScheduleOptions,
  durationOverrides?: Map<string, number>
): ScheduleResult {
  const workers = Math.max(1, Math.floor(options.workers));
  const totalCpu = options.totalCpu ?? Infinity;
  const totalMemoryGb = options.totalMemoryGb ?? Infinity;
  const policy: SchedulingPolicy = options.policy ?? 'critical-path';
  const cachedTasks = options.cachedTasks ?? new Set<string>();

  const cpm = computeCpm(graph, { cachedTasks, durationOverrides });

  // Compute remaining work / upward rank for critical-path priority heuristic.
  const upwardRank = new Map<string, number>();
  const effDur = new Map<string, number>();
  for (const id of graph.topoOrder) {
    const node = graph.nodes.get(id)!;
    effDur.set(id, durationOverrides?.get(id) ?? getEffectiveDuration(node, cachedTasks));
  }
  for (let i = graph.topoOrder.length - 1; i >= 0; i--) {
    const id = graph.topoOrder[i]!;
    const children = graph.dependents.get(id) ?? [];
    let bestChild = 0;
    for (const c of children) {
      bestChild = Math.max(bestChild, upwardRank.get(c) ?? 0);
    }
    upwardRank.set(id, (effDur.get(id) ?? 0) + bestChild);
  }

  // Remaining unfinished dependencies per task.
  const remainingDeps = new Map<string, number>();
  const readyTime = new Map<string, number>();
  const ready: string[] = [];

  for (const id of graph.topoOrder) {
    const deps = graph.dependencies.get(id) ?? [];
    remainingDeps.set(id, deps.length);
    readyTime.set(id, 0);
    if (deps.length === 0) ready.push(id);
  }

  const compareReady = (a: string, b: string): number => {
    const nodeA = graph.nodes.get(a)!;
    const nodeB = graph.nodes.get(b)!;
    const durA = effDur.get(a) ?? 0;
    const durB = effDur.get(b) ?? 0;

    switch (policy) {
      case 'critical-path': {
        const diff = (upwardRank.get(b) ?? 0) - (upwardRank.get(a) ?? 0);
        if (Math.abs(diff) > 1e-6) return diff;
        return durB - durA || a.localeCompare(b);
      }
      case 'longest-first':
        return durB - durA || a.localeCompare(b);
      case 'shortest-first':
        return durA - durB || a.localeCompare(b);
      case 'priority': {
        const pDiff = (nodeB.priority ?? 0) - (nodeA.priority ?? 0);
        if (pDiff !== 0) return pDiff;
        return (upwardRank.get(b) ?? 0) - (upwardRank.get(a) ?? 0) || a.localeCompare(b);
      }
      case 'fifo':
      default:
        return (readyTime.get(a) ?? 0) - (readyTime.get(b) ?? 0) || a.localeCompare(b);
    }
  };

  interface RunningTask {
    id: string;
    workerId: number;
    end: number;
    cpu: number;
    memoryGb: number;
  }

  const running: RunningTask[] = [];
  const freeWorkers: number[] = Array.from({ length: workers }, (_, i) => i);
  const scheduled: ScheduledTask[] = [];

  let currentTime = 0;
  let usedCpu = 0;
  let usedMem = 0;
  let peakConcurrency = 0;
  let peakCpu = 0;
  let peakMemoryGb = 0;
  let totalWork = 0;
  let totalQueueDelay = 0;
  let cacheTimeSaved = 0;

  const workerBusy = new Array<number>(workers).fill(0);
  const workerCount = new Array<number>(workers).fill(0);
  const timeline: Array<{ time: number; running: number; cpu: number; memoryGb: number }> = [];

  const recordTimeline = (time: number): void => {
    const rTime = round(time);
    const last = timeline[timeline.length - 1];
    const point = { time: rTime, running: running.length, cpu: round(usedCpu), memoryGb: round(usedMem) };
    if (last && Math.abs(last.time - rTime) < 1e-6) {
      timeline[timeline.length - 1] = point;
    } else {
      timeline.push(point);
    }
  };

  const totalTasks = graph.nodes.size;
  let completed = 0;

  while (completed < totalTasks) {
    // Dispatch as many ready tasks as fit in available workers & resources.
    ready.sort(compareReady);

    let dispatchedAny = true;
    while (dispatchedAny && freeWorkers.length > 0 && ready.length > 0) {
      dispatchedAny = false;
      for (let i = 0; i < ready.length; i++) {
        const id = ready[i]!;
        const node = graph.nodes.get(id)!;
        const cpuReq = node.cpu ?? 1;
        const memReq = node.memoryGb ?? 1;

        // If a task alone exceeds totalPool resources, still allow it when pool is completely idle
        // so the simulation cannot deadlock.
        const fitsResources =
          (usedCpu + cpuReq <= totalCpu && usedMem + memReq <= totalMemoryGb) ||
          running.length === 0;

        if (!fitsResources) continue;

        ready.splice(i, 1);
        const workerId = freeWorkers.shift()!;
        const duration = effDur.get(id) ?? node.duration;
        const start = currentTime;
        const end = start + duration;
        const queueDelay = Math.max(0, start - (readyTime.get(id) ?? 0));

        if (cachedTasks.has(id)) {
          cacheTimeSaved += Math.max(0, node.duration - duration);
        }

        usedCpu += cpuReq;
        usedMem += memReq;
        peakConcurrency = Math.max(peakConcurrency, running.length + 1);
        peakCpu = Math.max(peakCpu, usedCpu);
        peakMemoryGb = Math.max(peakMemoryGb, usedMem);
        totalWork += duration;
        totalQueueDelay += queueDelay;
        workerBusy[workerId] = (workerBusy[workerId] ?? 0) + duration;
        workerCount[workerId] = (workerCount[workerId] ?? 0) + 1;

        running.push({ id, workerId, end, cpu: cpuReq, memoryGb: memReq });
        scheduled.push({
          id,
          name: node.name ?? id,
          group: node.group ?? 'default',
          workerId,
          start: round(start),
          end: round(end),
          duration: round(duration),
          cpu: cpuReq,
          memoryGb: memReq,
          cached: cachedTasks.has(id),
          isCritical: cpm.byId.get(id)?.isCritical ?? false,
          queueDelay: round(queueDelay),
        });

        dispatchedAny = true;
        break;
      }
    }

    recordTimeline(currentTime);

    if (running.length === 0) break;

    // Advance simulation clock to the next finishing task(s).
    let nextTime = Infinity;
    for (const r of running) {
      if (r.end < nextTime) nextTime = r.end;
    }
    currentTime = nextTime;

    for (let i = running.length - 1; i >= 0; i--) {
      const r = running[i]!;
      if (Math.abs(r.end - currentTime) <= 1e-9 || r.end < currentTime) {
        running.splice(i, 1);
        completed++;
        usedCpu = Math.max(0, usedCpu - r.cpu);
        usedMem = Math.max(0, usedMem - r.memoryGb);
        freeWorkers.push(r.workerId);

        for (const child of graph.dependents.get(r.id) ?? []) {
          readyTime.set(child, Math.max(readyTime.get(child) ?? 0, currentTime));
          const rem = (remainingDeps.get(child) ?? 1) - 1;
          remainingDeps.set(child, rem);
          if (rem === 0) {
            ready.push(child);
          }
        }
      }
    }

    freeWorkers.sort((a, b) => a - b);
    recordTimeline(currentTime);
  }

  const makespan = round(currentTime);
  const workerStats: WorkerUtilization[] = Array.from({ length: workers }, (_, w) => {
    const busy = round(workerBusy[w] ?? 0);
    const idle = round(Math.max(0, makespan - busy));
    return {
      workerId: w,
      busyTime: busy,
      idleTime: idle,
      utilization: makespan > 0 ? round(busy / makespan) : 0,
      taskCount: workerCount[w] ?? 0,
    };
  });

  const avgConcurrency = makespan > 0 ? round(totalWork / makespan) : 0;
  const utilization = makespan > 0 ? round(totalWork / (makespan * workers)) : 0;

  return {
    options: {
      workers,
      totalCpu: Number.isFinite(totalCpu) ? totalCpu : undefined,
      totalMemoryGb: Number.isFinite(totalMemoryGb) ? totalMemoryGb : undefined,
      policy,
      cachedTasks: [...cachedTasks],
    },
    makespan,
    cpmMakespan: cpm.makespan,
    resourceOverhead: round(Math.max(0, makespan - cpm.makespan)),
    totalWork: round(totalWork),
    avgConcurrency,
    peakConcurrency,
    peakCpu: round(peakCpu),
    peakMemoryGb: round(peakMemoryGb),
    utilization,
    totalQueueDelay: round(totalQueueDelay),
    cacheTimeSaved: round(cacheTimeSaved),
    tasks: scheduled.sort((a, b) => a.start - b.start || a.workerId - b.workerId || a.id.localeCompare(b.id)),
    workers: workerStats,
    concurrencyTimeline: timeline,
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

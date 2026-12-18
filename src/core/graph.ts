import type { GraphValidationError, NormalizedGraph, PipelineSpec, TaskNode } from './types.js';

export class PipelineValidationError extends Error {
  public readonly errors: GraphValidationError[];

  constructor(errors: GraphValidationError[]) {
    const summary = errors.map((e) => e.message).join('; ');
    super(`Invalid pipeline graph: ${summary}`);
    this.name = 'PipelineValidationError';
    this.errors = errors;
  }
}

/**
 * Validates a PipelineSpec for structural correctness, resource sanity,
 * missing dependencies, self-loops, and cycles (with exact cycle path reporting).
 */
export function validatePipeline(spec: PipelineSpec): GraphValidationError[] {
  const errors: GraphValidationError[] = [];

  if (!spec.tasks || spec.tasks.length === 0) {
    errors.push({
      code: 'EMPTY_PIPELINE',
      message: 'Pipeline must contain at least one task.',
    });
    return errors;
  }

  const seen = new Set<string>();
  for (const task of spec.tasks) {
    if (!task.id || typeof task.id !== 'string' || task.id.trim().length === 0) {
      errors.push({
        code: 'DUPLICATE_TASK',
        message: 'Task ID must be a non-empty string.',
      });
      continue;
    }

    if (seen.has(task.id)) {
      errors.push({
        code: 'DUPLICATE_TASK',
        message: `Duplicate task ID "${task.id}".`,
        taskId: task.id,
      });
    } else {
      seen.add(task.id);
    }

    if (typeof task.duration !== 'number' || !Number.isFinite(task.duration) || task.duration <= 0) {
      errors.push({
        code: 'INVALID_DURATION',
        message: `Task "${task.id}" has invalid duration ${String(task.duration)} (must be a positive finite number).`,
        taskId: task.id,
      });
    }

    if (task.cpu !== undefined && (!Number.isFinite(task.cpu) || task.cpu <= 0)) {
      errors.push({
        code: 'INVALID_RESOURCE',
        message: `Task "${task.id}" has invalid cpu ${String(task.cpu)} (must be > 0).`,
        taskId: task.id,
      });
    }

    if (task.memoryGb !== undefined && (!Number.isFinite(task.memoryGb) || task.memoryGb <= 0)) {
      errors.push({
        code: 'INVALID_RESOURCE',
        message: `Task "${task.id}" has invalid memoryGb ${String(task.memoryGb)} (must be > 0).`,
        taskId: task.id,
      });
    }

    if (task.cachedDuration !== undefined && (!Number.isFinite(task.cachedDuration) || task.cachedDuration < 0)) {
      errors.push({
        code: 'INVALID_DURATION',
        message: `Task "${task.id}" has invalid cachedDuration ${String(task.cachedDuration)} (must be >= 0).`,
        taskId: task.id,
      });
    }
  }

  for (const task of spec.tasks) {
    for (const dep of task.needs ?? []) {
      if (dep === task.id) {
        errors.push({
          code: 'SELF_DEPENDENCY',
          message: `Task "${task.id}" depends on itself.`,
          taskId: task.id,
          cycle: [task.id, task.id],
        });
      } else if (!seen.has(dep)) {
        errors.push({
          code: 'MISSING_DEPENDENCY',
          message: `Task "${task.id}" depends on unknown task "${dep}".`,
          taskId: task.id,
        });
      }
    }
  }

  if (errors.length === 0) {
    const cycle = findCycle(spec.tasks);
    if (cycle) {
      errors.push({
        code: 'CYCLE_DETECTED',
        message: `Cycle detected: ${cycle.join(' -> ')}.`,
        cycle,
      });
    }
  }

  return errors;
}

/**
 * Uses DFS 3-color marking to find a concrete directed cycle if one exists.
 */
export function findCycle(tasks: TaskNode[]): string[] | null {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;

  const color = new Map<string, number>();
  const depsMap = new Map<string, string[]>();
  for (const t of tasks) {
    color.set(t.id, WHITE);
    depsMap.set(t.id, t.needs ?? []);
  }

  const stack: string[] = [];

  const dfs = (id: string): string[] | null => {
    color.set(id, GRAY);
    stack.push(id);

    for (const dep of depsMap.get(id) ?? []) {
      const c = color.get(dep) ?? WHITE;
      if (c === GRAY) {
        const idx = stack.indexOf(dep);
        return [...stack.slice(idx), dep].reverse();
      }
      if (c === WHITE) {
        const found = dfs(dep);
        if (found) return found;
      }
    }

    stack.pop();
    color.set(id, BLACK);
    return null;
  };

  for (const t of tasks) {
    if ((color.get(t.id) ?? WHITE) === WHITE) {
      const found = dfs(t.id);
      if (found) return found;
    }
  }

  return null;
}

/**
 * Builds a normalized, validated DAG with topological order, depth layers,
 * degree statistics, and transitive reduction of redundant edges.
 */
export function buildGraph(spec: PipelineSpec): NormalizedGraph {
  const errors = validatePipeline(spec);
  if (errors.length > 0) {
    throw new PipelineValidationError(errors);
  }

  const nodes = new Map<string, TaskNode>();
  const dependencies = new Map<string, string[]>();
  const dependents = new Map<string, string[]>();

  for (const task of spec.tasks) {
    const uniqueNeeds = [...new Set(task.needs ?? [])];
    nodes.set(task.id, {
      ...task,
      name: task.name ?? task.id,
      group: task.group ?? 'default',
      cpu: task.cpu ?? 1,
      memoryGb: task.memoryGb ?? 1,
      needs: uniqueNeeds,
    });
    dependencies.set(task.id, uniqueNeeds);
    dependents.set(task.id, []);
  }

  for (const [id, deps] of dependencies) {
    for (const dep of deps) {
      dependents.get(dep)?.push(id);
    }
  }

  // Kahn's algorithm with deterministic tie-breaking by task ID.
  const inDegree = new Map<string, number>();
  const ready: string[] = [];
  for (const [id, deps] of dependencies) {
    inDegree.set(id, deps.length);
    if (deps.length === 0) ready.push(id);
  }
  ready.sort();

  const topoOrder: string[] = [];
  while (ready.length > 0) {
    const current = ready.shift()!;
    topoOrder.push(current);
    const nexts = [...(dependents.get(current) ?? [])].sort();
    for (const nxt of nexts) {
      const deg = (inDegree.get(nxt) ?? 0) - 1;
      inDegree.set(nxt, deg);
      if (deg === 0) {
        ready.push(nxt);
        ready.sort();
      }
    }
  }

  // Compute longest-path depth layer for each task.
  const layers = new Map<string, number>();
  const layerGroups: string[][] = [];
  for (const id of topoOrder) {
    const deps = dependencies.get(id) ?? [];
    let layer = 0;
    for (const dep of deps) {
      layer = Math.max(layer, (layers.get(dep) ?? 0) + 1);
    }
    layers.set(id, layer);
    if (!layerGroups[layer]) layerGroups[layer] = [];
    layerGroups[layer]!.push(id);
  }

  // Compute reachability (ancestors bit/set) in topological order for transitive reduction.
  const reachableFrom = new Map<string, Set<string>>();
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const id = topoOrder[i]!;
    const set = new Set<string>();
    for (const child of dependents.get(id) ?? []) {
      set.add(child);
      const childReach = reachableFrom.get(child);
      if (childReach) {
        for (const r of childReach) set.add(r);
      }
    }
    reachableFrom.set(id, set);
  }

  const reducedEdges: Array<{ from: string; to: string }> = [];
  const redundantEdges: Array<{ from: string; to: string }> = [];
  for (const id of topoOrder) {
    const children = dependents.get(id) ?? [];
    for (const child of children) {
      let redundant = false;
      for (const other of children) {
        if (other === child) continue;
        if (reachableFrom.get(other)?.has(child)) {
          redundant = true;
          break;
        }
      }
      if (redundant) {
        redundantEdges.push({ from: id, to: child });
      } else {
        reducedEdges.push({ from: id, to: child });
      }
    }
  }

  let maxFanIn = 0;
  let maxFanOut = 0;
  for (const [id, deps] of dependencies) {
    maxFanIn = Math.max(maxFanIn, deps.length);
    maxFanOut = Math.max(maxFanOut, (dependents.get(id) ?? []).length);
  }

  return {
    spec,
    nodes,
    dependents,
    dependencies,
    topoOrder,
    layers,
    layerGroups,
    reducedEdges,
    redundantEdges,
    maxFanIn,
    maxFanOut,
  };
}

/**
 * Computes effective duration of a task given an optional set of cached task IDs.
 */
export function getEffectiveDuration(task: TaskNode, cachedTasks?: Set<string>): number {
  if (cachedTasks && cachedTasks.has(task.id)) {
    if (task.cachedDuration !== undefined) return task.cachedDuration;
    return Math.max(1, Math.round(task.duration * 0.1 * 10) / 10);
  }
  return task.duration;
}

/**
 * Counts all transitive downstream dependents for a given task.
 */
export function countDownstream(graph: NormalizedGraph, taskId: string): number {
  const visited = new Set<string>();
  const stack = [...(graph.dependents.get(taskId) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const nxt of graph.dependents.get(cur) ?? []) {
      if (!visited.has(nxt)) stack.push(nxt);
    }
  }
  return visited.size;
}

/**
 * Counts all transitive upstream dependencies for a given task.
 */
export function countUpstream(graph: NormalizedGraph, taskId: string): number {
  const visited = new Set<string>();
  const stack = [...(graph.dependencies.get(taskId) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const prev of graph.dependencies.get(cur) ?? []) {
      if (!visited.has(prev)) stack.push(prev);
    }
  }
  return visited.size;
}

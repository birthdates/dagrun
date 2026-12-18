import type { PipelineSpec, TaskNode } from '../core/types.js';

/**
 * Parses a dagrun JSON pipeline manifest with defensive normalization.
 */
export function parseJsonPipeline(content: string, fallbackName = 'pipeline'): PipelineSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (err) {
    throw new Error(`Failed to parse JSON pipeline: ${(err as Error).message}`);
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('JSON pipeline must be an object with a "tasks" array.');
  }

  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.tasks)) {
    throw new Error('JSON pipeline is missing required "tasks" array.');
  }

  const tasks: TaskNode[] = obj.tasks.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Task at index ${idx} must be an object.`);
    }
    const t = item as Record<string, unknown>;
    if (typeof t.id !== 'string' || t.id.trim().length === 0) {
      throw new Error(`Task at index ${idx} is missing a valid string "id".`);
    }
    const duration = typeof t.duration === 'number' ? t.duration : Number(t.duration);
    const needs = Array.isArray(t.needs)
      ? t.needs.filter((n): n is string => typeof n === 'string')
      : [];

    const task: TaskNode = {
      id: t.id.trim(),
      name: typeof t.name === 'string' ? t.name : undefined,
      group: typeof t.group === 'string' ? t.group : undefined,
      duration,
      needs,
      cpu: typeof t.cpu === 'number' ? t.cpu : undefined,
      memoryGb: typeof t.memoryGb === 'number' ? t.memoryGb : undefined,
      cacheable: typeof t.cacheable === 'boolean' ? t.cacheable : undefined,
      cachedDuration: typeof t.cachedDuration === 'number' ? t.cachedDuration : undefined,
      priority: typeof t.priority === 'number' ? t.priority : undefined,
      meta: t.meta && typeof t.meta === 'object' ? (t.meta as Record<string, string | number | boolean>) : undefined,
    };

    if (t.uncertainty && typeof t.uncertainty === 'object') {
      const u = t.uncertainty as Record<string, unknown>;
      task.uncertainty = {
        min: typeof u.min === 'number' ? u.min : undefined,
        mode: typeof u.mode === 'number' ? u.mode : undefined,
        max: typeof u.max === 'number' ? u.max : undefined,
        distribution:
          u.distribution === 'fixed' ||
          u.distribution === 'triangular' ||
          u.distribution === 'pert' ||
          u.distribution === 'lognormal'
            ? u.distribution
            : undefined,
        flakeRate: typeof u.flakeRate === 'number' ? u.flakeRate : undefined,
      };
    }

    return task;
  });

  const defaultsRaw = obj.defaults && typeof obj.defaults === 'object'
    ? (obj.defaults as Record<string, unknown>)
    : undefined;

  return {
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : fallbackName,
    description: typeof obj.description === 'string' ? obj.description : undefined,
    version: typeof obj.version === 'string' ? obj.version : undefined,
    defaults: defaultsRaw
      ? {
          workers: typeof defaultsRaw.workers === 'number' ? defaultsRaw.workers : undefined,
          totalCpu: typeof defaultsRaw.totalCpu === 'number' ? defaultsRaw.totalCpu : undefined,
          totalMemoryGb: typeof defaultsRaw.totalMemoryGb === 'number' ? defaultsRaw.totalMemoryGb : undefined,
        }
      : undefined,
    tasks,
  };
}

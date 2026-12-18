import type { PipelineSpec, TaskNode } from '../core/types.js';

/**
 * Parses a Makefile into a DAG of targets and prerequisites.
 * Supports `# @duration: <seconds>` annotations above targets; otherwise
 * estimates durations from recipe complexity.
 */
export function parseMakefile(content: string, fallbackName = 'makefile'): PipelineSpec {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const phonyTargets = new Set<string>();
  const rawTargets = new Map<
    string,
    { needs: string[]; recipeLines: number; annotatedDuration?: number }
  >();

  let currentTarget: string | null = null;
  let pendingDuration: number | undefined;

  for (const line of lines) {
    const trimmed = line.trim();

    const durMatch = trimmed.match(/^#\s*@duration\s*:\s*([0-9]+(?:\.[0-9]+)?)/i);
    if (durMatch) {
      pendingDuration = Number(durMatch[1]);
      continue;
    }

    if (!trimmed || trimmed.startsWith('#')) continue;

    // Recipe line belonging to the current target
    if (line.startsWith('\t') && currentTarget) {
      const entry = rawTargets.get(currentTarget);
      if (entry) entry.recipeLines++;
      continue;
    }

    // Ignore variable assignments
    if (/^[A-Za-z_][A-Za-z0-9_.-]*\s*[:+?]?=/.test(trimmed)) {
      currentTarget = null;
      continue;
    }

    const ruleMatch = trimmed.match(/^([A-Za-z0-9_./%-]+)\s*:\s*(.*)$/);
    if (!ruleMatch) {
      currentTarget = null;
      continue;
    }

    const target = ruleMatch[1]!;
    const depsStr = ruleMatch[2]!.split('#')[0]!.split('|')[0]!.trim();
    const deps = depsStr ? depsStr.split(/\s+/).filter(Boolean) : [];

    if (target === '.PHONY') {
      for (const d of deps) phonyTargets.add(d);
      currentTarget = null;
      continue;
    }

    if (target.startsWith('.') || target.includes('%')) {
      currentTarget = null;
      continue;
    }

    currentTarget = target;
    rawTargets.set(target, {
      needs: [...new Set(deps)],
      recipeLines: 0,
      annotatedDuration: pendingDuration,
    });
    pendingDuration = undefined;
  }

  if (rawTargets.size === 0) {
    throw new Error('No build targets found in Makefile.');
  }

  const definedTargets = new Set(rawTargets.keys());
  const tasks: TaskNode[] = [];

  for (const [id, info] of rawTargets) {
    const duration =
      info.annotatedDuration ?? Math.max(5, info.recipeLines * 10 || (phonyTargets.has(id) ? 5 : 10));
    tasks.push({
      id,
      name: id,
      group: phonyTargets.has(id) ? 'phony' : 'build',
      duration,
      needs: info.needs.filter((d) => definedTargets.has(d) && d !== id),
      cpu: 1,
      memoryGb: 1,
      cacheable: !phonyTargets.has(id),
      meta: {
        source: 'makefile',
        recipeLines: info.recipeLines,
        phony: phonyTargets.has(id),
      },
    });
  }

  return {
    name: fallbackName,
    description: `Imported from Makefile (${tasks.length} targets)`,
    tasks,
  };
}

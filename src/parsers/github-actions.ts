import type { PipelineSpec, TaskNode } from '../core/types.js';

interface ParsedJob {
  id: string;
  name?: string;
  needs: string[];
  runsOn?: string;
  timeoutMinutes?: number;
  estimatedDuration?: number;
  stepCount: number;
  usesCache: boolean;
  isMatrix: boolean;
}

/**
 * Dependency-free parser for GitHub Actions workflow YAML files.
 * Extracts workflow name, jobs, `needs` dependencies, step counts, cache hints,
 * and optional `# @duration: <seconds>` comments for realistic CI modeling.
 */
export function parseGitHubActionsWorkflow(content: string, fallbackName = 'github-actions'): PipelineSpec {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let workflowName = fallbackName;
  let inJobs = false;
  let jobsIndent = -1;
  let jobIndent = -1;
  let currentJob: ParsedJob | null = null;
  let inNeedsBlock = false;
  let needsIndent = -1;
  let inStepsBlock = false;
  let stepsIndent = -1;
  let pendingDuration: number | undefined;
  const jobs: ParsedJob[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Support `# @duration: 45` comment annotation directly above a job.
    const durMatch = trimmed.match(/^#\s*@duration\s*:\s*([0-9]+(?:\.[0-9]+)?)/i);
    if (durMatch) {
      pendingDuration = Number(durMatch[1]);
      continue;
    }

    if (trimmed.startsWith('#')) continue;

    const indent = rawLine.length - rawLine.trimStart().length;

    // Top-level workflow name
    if (indent === 0 && !inJobs) {
      const nameMatch = trimmed.match(/^name:\s*(.+)$/);
      if (nameMatch) {
        workflowName = stripQuotes(nameMatch[1]!.trim());
        continue;
      }
    }

    if (indent === 0) {
      if (trimmed === 'jobs:' || trimmed.startsWith('jobs:')) {
        inJobs = true;
        jobsIndent = indent;
        continue;
      } else if (inJobs) {
        // Left the jobs section.
        if (currentJob) {
          jobs.push(currentJob);
          currentJob = null;
        }
        inJobs = false;
        continue;
      }
    }

    if (!inJobs) continue;

    // Detect a new job definition directly under `jobs:`
    if (indent > jobsIndent && (jobIndent === -1 || indent === jobIndent)) {
      const keyMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*:\s*$/);
      if (keyMatch) {
        if (currentJob) jobs.push(currentJob);
        jobIndent = indent;
        inNeedsBlock = false;
        inStepsBlock = false;
        currentJob = {
          id: keyMatch[1]!,
          needs: [],
          estimatedDuration: pendingDuration,
          stepCount: 0,
          usesCache: false,
          isMatrix: false,
        };
        pendingDuration = undefined;
        continue;
      }
    }

    if (!currentJob) continue;

    // Leaving block sections when indentation drops back to or below section header.
    if (inNeedsBlock && indent <= needsIndent && !trimmed.startsWith('-')) {
      inNeedsBlock = false;
    }
    if (inStepsBlock && indent <= stepsIndent && !trimmed.startsWith('-')) {
      inStepsBlock = false;
    }

    if (inNeedsBlock) {
      const itemMatch = trimmed.match(/^-\s*([A-Za-z0-9_-]+)/);
      if (itemMatch) {
        currentJob.needs.push(stripQuotes(itemMatch[1]!));
        continue;
      }
    }

    if (inStepsBlock) {
      if (trimmed.startsWith('- ')) {
        currentJob.stepCount++;
      }
      if (/actions\/cache|cache:\s*['"]?(npm|pnpm|yarn|pip|cargo)/i.test(trimmed)) {
        currentJob.usesCache = true;
      }
      continue;
    }

    // Job-level properties
    const nameMatch = trimmed.match(/^name:\s*(.+)$/);
    if (nameMatch && indent > jobIndent && !currentJob.name) {
      currentJob.name = stripQuotes(nameMatch[1]!.trim());
      continue;
    }

    const runsOnMatch = trimmed.match(/^runs-on:\s*(.+)$/);
    if (runsOnMatch) {
      currentJob.runsOn = stripQuotes(runsOnMatch[1]!.trim());
      continue;
    }

    const timeoutMatch = trimmed.match(/^timeout-minutes:\s*([0-9]+(?:\.[0-9]+)?)/);
    if (timeoutMatch) {
      currentJob.timeoutMinutes = Number(timeoutMatch[1]);
      continue;
    }

    if (/^matrix:/.test(trimmed)) {
      currentJob.isMatrix = true;
      continue;
    }

    const needsInline = trimmed.match(/^needs:\s*(.*)$/);
    if (needsInline) {
      const rest = needsInline[1]!.trim();
      if (!rest) {
        inNeedsBlock = true;
        needsIndent = indent;
      } else if (rest.startsWith('[') && rest.endsWith(']')) {
        const inner = rest.slice(1, -1);
        for (const part of inner.split(',')) {
          const id = stripQuotes(part.trim());
          if (id) currentJob.needs.push(id);
        }
      } else {
        currentJob.needs.push(stripQuotes(rest.split('#')[0]!.trim()));
      }
      continue;
    }

    if (/^steps:\s*$/.test(trimmed)) {
      inStepsBlock = true;
      stepsIndent = indent;
      continue;
    }
  }

  if (currentJob) {
    jobs.push(currentJob);
  }

  if (jobs.length === 0) {
    throw new Error('No GitHub Actions jobs found under "jobs:" section.');
  }

  const tasks: TaskNode[] = jobs.map((job) => {
    const duration =
      job.estimatedDuration ??
      Math.max(12, job.stepCount * 14 + (job.isMatrix ? 20 : 0) + (job.usesCache ? -4 : 0));

    return {
      id: job.id,
      name: job.name ?? job.id,
      group: inferGroup(job.id, job.name),
      duration: Math.max(1, Math.round(duration)),
      needs: [...new Set(job.needs)],
      cpu: job.runsOn?.includes('macos') ? 3 : 2,
      memoryGb: job.runsOn?.includes('macos') ? 6 : 4,
      cacheable: job.usesCache || /build|install|lint|test|compile/i.test(job.id),
      uncertainty: {
        distribution: 'pert',
        min: Math.max(2, Math.round(duration * 0.72)),
        mode: Math.round(duration),
        max: Math.round(duration * 1.55),
      },
      meta: {
        source: 'github-actions',
        steps: job.stepCount,
        ...(job.runsOn ? { runsOn: job.runsOn } : {}),
      },
    };
  });

  return {
    name: workflowName,
    description: `Imported from GitHub Actions workflow (${tasks.length} jobs)`,
    tasks,
  };
}

function inferGroup(id: string, name?: string): string {
  const s = `${id} ${name ?? ''}`.toLowerCase();
  if (/lint|format|type|check|audit|scan|sec/.test(s)) return 'quality';
  if (/test|e2e|unit|integration|bench|spec/.test(s)) return 'test';
  if (/build|compile|bundle|package|docker/.test(s)) return 'build';
  if (/deploy|release|publish|tag|notify/.test(s)) return 'release';
  return 'setup';
}

function stripQuotes(s: string): string {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

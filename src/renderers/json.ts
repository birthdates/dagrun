import type {
  CpmResult,
  MonteCarloResult,
  NormalizedGraph,
  OptimizationReport,
  PipelineDiffReport,
  ScheduleResult,
} from '../core/types.js';

export function renderAnalysisJson(
  graph: NormalizedGraph,
  cpm: CpmResult,
  schedule: ScheduleResult,
  monteCarlo?: MonteCarloResult,
  optimization?: OptimizationReport
): string {
  return JSON.stringify(
    {
      pipeline: graph.spec.name,
      taskCount: graph.nodes.size,
      edgeCount: graph.reducedEdges.length,
      redundantEdges: graph.redundantEdges,
      cpm: {
        makespan: cpm.makespan,
        totalWork: cpm.totalWork,
        theoreticalSpeedup: cpm.theoreticalSpeedup,
        parallelEfficiency: cpm.parallelEfficiency,
        criticalPath: cpm.criticalPath,
        tasks: cpm.tasks,
      },
      schedule,
      ...(monteCarlo ? { monteCarlo: { ...monteCarlo, samples: undefined } } : {}),
      ...(optimization ? { optimization } : {}),
    },
    null,
    2
  );
}

export function renderMarkdownReport(
  graph: NormalizedGraph,
  cpm: CpmResult,
  schedule: ScheduleResult,
  opt?: OptimizationReport
): string {
  const lines: string[] = [
    `# dagrun Report — ${graph.spec.name}`,
    '',
    `| Metric | Value |`,
    `| --- | --- |`,
    `| Tasks | ${graph.nodes.size} |`,
    `| Simulated Makespan (${schedule.options.workers} workers) | **${schedule.makespan}s** |`,
    `| Theoretical Floor (∞ workers) | ${cpm.makespan}s |`,
    `| Total Serial Work | ${cpm.totalWork}s |`,
    `| Max Parallelism | ${cpm.theoreticalSpeedup}x |`,
    `| Avg Worker Utilization | ${Math.round(schedule.utilization * 100)}% |`,
    `| Resource Overhead | ${schedule.resourceOverhead}s |`,
    '',
    `## Critical Path`,
    '',
    `\`${cpm.criticalPath.join(' → ')}\``,
    '',
  ];

  if (opt && opt.recommendations.length > 0) {
    lines.push('## Top Optimization Recommendations', '');
    for (const r of opt.recommendations) {
      lines.push(`- **[${r.severity.toUpperCase()}] ${r.title}** — ${r.detail}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function renderDiffJson(diff: PipelineDiffReport): string {
  return JSON.stringify(diff, null, 2);
}

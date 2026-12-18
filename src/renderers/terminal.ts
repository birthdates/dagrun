import type {
  CpmResult,
  MonteCarloResult,
  NormalizedGraph,
  OptimizationReport,
  PipelineDiffReport,
  ScheduleResult,
} from '../core/types.js';

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const MAGENTA = '\x1b[35m';

function colorize(text: string, code: string, color: boolean): string {
  return color ? `${code}${text}${RESET}` : text;
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${round1(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds - mins * 60);
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export function renderAnalysisTerminal(
  graph: NormalizedGraph,
  cpm: CpmResult,
  schedule: ScheduleResult,
  options?: { color?: boolean }
): string {
  const c = options?.color ?? true;
  const lines: string[] = [];

  lines.push(colorize(`╭─ dagrun ───────────────────────────────────────────────────────────`, CYAN, c));
  lines.push(
    `${colorize('│', CYAN, c)} ${colorize(graph.spec.name, BOLD, c)}  ${colorize(`(${graph.nodes.size} tasks, ${cpm.criticalPath.length} on critical path, ${schedule.options.workers} workers)`, DIM, c)}`
  );
  lines.push(colorize(`╰────────────────────────────────────────────────────────────────────`, CYAN, c));
  lines.push('');

  // KPI row
  lines.push(colorize('SUMMARY', BOLD, c));
  lines.push(`  Simulated Makespan : ${colorize(formatDuration(schedule.makespan), BOLD + GREEN, c)} (${schedule.makespan}s)`);
  lines.push(`  Theoretical Floor  : ${formatDuration(cpm.makespan)} (${cpm.makespan}s with ∞ workers)`);
  lines.push(`  Resource Overhead  : ${schedule.resourceOverhead > 0 ? colorize(`+${formatDuration(schedule.resourceOverhead)}`, YELLOW, c) : colorize('0s (unconstrained)', GREEN, c)}`);
  lines.push(`  Total Serial Work  : ${formatDuration(cpm.totalWork)} (${cpm.theoreticalSpeedup}x max parallelism)`);
  lines.push(`  Pool Utilization   : ${Math.round(schedule.utilization * 100)}% avg  |  Peak ${schedule.peakConcurrency}/${schedule.options.workers} workers`);
  if (schedule.cacheTimeSaved > 0) {
    lines.push(`  Cache Savings      : ${colorize(`-${formatDuration(schedule.cacheTimeSaved)}`, GREEN, c)}`);
  }
  lines.push('');

  // Critical path
  lines.push(colorize('CRITICAL PATH', BOLD, c));
  const pathStr = cpm.criticalPath
    .map((id) => {
      const m = cpm.byId.get(id)!;
      return `${colorize(id, RED + BOLD, c)}${colorize(`(${m.effectiveDuration}s)`, DIM, c)}`;
    })
    .join(colorize(' → ', DIM, c));
  lines.push(`  ${pathStr}`);
  lines.push('');

  // ASCII Gantt chart grouped by worker
  lines.push(colorize(`WORKER TIMELINE (${schedule.options.workers} workers, policy=${schedule.options.policy})`, BOLD, c));
  const width = 46;
  const maxT = Math.max(1, schedule.makespan);

  for (const worker of schedule.workers) {
    const lane = new Array<string>(width).fill('·');
    const isCritLane = new Array<boolean>(width).fill(false);
    const workerTasks = schedule.tasks.filter((t) => t.workerId === worker.workerId);
    for (const t of workerTasks) {
      const startCol = Math.min(width - 1, Math.floor((t.start / maxT) * width));
      const endCol = Math.min(width, Math.max(startCol + 1, Math.ceil((t.end / maxT) * width)));
      const ch = t.cached ? 'c' : t.isCritical ? '█' : '▓';
      for (let i = startCol; i < endCol; i++) {
        lane[i] = ch;
        if (t.isCritical) isCritLane[i] = true;
      }
    }
    const bar = lane
      .map((ch, idx) => {
        if (ch === '·') return colorize(ch, DIM, c);
        if (ch === 'c') return colorize(ch, GREEN, c);
        return isCritLane[idx] ? colorize(ch, RED, c) : colorize(ch, CYAN, c);
      })
      .join('');
    const utilPct = `${Math.round(worker.utilization * 100)}%`.padStart(4);
    lines.push(`  W${worker.workerId + 1} │${bar}│ ${utilPct} (${worker.taskCount} tasks)`);
  }
  const ruler = `     └${'─'.repeat(width)}┘`;
  lines.push(colorize(ruler, DIM, c));
  const labels = `     0s${' '.repeat(Math.max(1, width - 8 - formatDuration(maxT).length))}${formatDuration(maxT)}`;
  lines.push(colorize(labels, DIM, c));
  lines.push(
    `     ${colorize('█', RED, c)} critical   ${colorize('▓', CYAN, c)} parallel   ${colorize('c', GREEN, c)} cached   ${colorize('·', DIM, c)} idle`
  );
  lines.push('');

  // Top bottlenecks table
  const top = [...cpm.tasks]
    .sort((a, b) => b.bottleneckScore - a.bottleneckScore || b.effectiveDuration - a.effectiveDuration)
    .slice(0, 8);
  lines.push(colorize('TOP BOTTLENECKS', BOLD, c));
  lines.push(colorize('  Task                      Dur     Slack   Deps  Score  Status', DIM, c));
  for (const t of top) {
    const idCol = t.id.slice(0, 24).padEnd(24);
    const durCol = `${t.effectiveDuration}s`.padStart(6);
    const slackCol = `${t.totalSlack}s`.padStart(7);
    const depsCol = `${t.downstreamCount}`.padStart(5);
    const scoreCol = `${t.bottleneckScore}`.padStart(6);
    const badge = t.isCritical ? colorize('CRITICAL', RED + BOLD, c) : colorize('float', DIM, c);
    lines.push(`  ${idCol} ${durCol} ${slackCol} ${depsCol} ${scoreCol}  ${badge}`);
  }

  return lines.join('\n');
}

export function renderMonteCarloTerminal(mc: MonteCarloResult, options?: { color?: boolean }): string {
  const c = options?.color ?? true;
  const lines: string[] = [];
  lines.push(colorize(`MONTE CARLO SIMULATION (${mc.iterations} runs, seed=${mc.seed})`, BOLD, c));
  lines.push(
    `  Mean ${colorize(`${mc.mean}s`, BOLD, c)}  |  σ=${mc.stdDev}s  |  Range [${mc.min}s, ${mc.max}s]`
  );
  lines.push(
    `  P50=${colorize(`${mc.p50}s`, GREEN, c)}   P75=${mc.p75}s   P90=${colorize(`${mc.p90}s`, YELLOW, c)}   P95=${colorize(`${mc.p95}s`, YELLOW, c)}   P99=${colorize(`${mc.p99}s`, RED, c)}`
  );
  lines.push('');

  const maxCount = Math.max(1, ...mc.histogram.map((b) => b.count));
  const barWidth = 34;
  for (const bin of mc.histogram) {
    const len = Math.round((bin.count / maxCount) * barWidth);
    const label = `${Math.round(bin.start).toString().padStart(4)}–${Math.round(bin.end).toString().padEnd(4)}s`;
    const bar = colorize('▇'.repeat(len), MAGENTA, c) + colorize(' '.repeat(barWidth - len), DIM, c);
    lines.push(`  ${label} │${bar}│ ${String(bin.count).padStart(4)} (${(bin.frequency * 100).toFixed(1)}%)`);
  }
  lines.push('');

  lines.push(colorize('CRITICALITY INDEX (top risk drivers)', BOLD, c));
  for (const t of mc.taskCriticality.slice(0, 6)) {
    const pct = `${Math.round(t.criticalityIndex * 100)}%`.padStart(4);
    const barLen = Math.round(t.criticalityIndex * 20);
    const bar = colorize('█'.repeat(barLen), t.criticalityIndex >= 0.7 ? RED : YELLOW, c);
    lines.push(
      `  ${t.id.slice(0, 22).padEnd(22)} ${pct} ${bar.padEnd(20 + (c ? 9 : 0))} r=${t.sensitivity.toFixed(2)}  p95=${t.p95Duration}s`
    );
  }
  return lines.join('\n');
}

export function renderOptimizationTerminal(opt: OptimizationReport, options?: { color?: boolean }): string {
  const c = options?.color ?? true;
  const lines: string[] = [];

  lines.push(colorize('WORKER SCALING SWEEP', BOLD, c));
  lines.push(colorize('  Workers   Makespan   Speedup   Util   Overhead   ΔPrev', DIM, c));
  for (const p of opt.sweep) {
    const tag =
      p.workers === opt.kneeWorkers
        ? colorize('  ← sweet spot', GREEN, c)
        : p.workers === opt.optimalWorkers
        ? colorize('  ← floor', CYAN, c)
        : '';
    lines.push(
      `  ${String(p.workers).padStart(7)}   ${`${p.makespan}s`.padStart(8)}   ${`${p.speedupVsSingle}x`.padStart(7)}   ${`${Math.round(p.utilization * 100)}%`.padStart(4)}   ${`${p.resourceOverhead}s`.padStart(8)}   ${p.workers === 1 ? '   —' : `-${p.marginalGainPct}%`.padStart(5)}${tag}`
    );
  }
  lines.push('');

  lines.push(colorize('RECOMMENDATIONS', BOLD, c));
  if (opt.recommendations.length === 0) {
    lines.push(`  ${colorize('✓ Pipeline is already well-balanced.', GREEN, c)}`);
  } else {
    for (const rec of opt.recommendations) {
      const sev =
        rec.severity === 'high'
          ? colorize('[HIGH]', RED + BOLD, c)
          : rec.severity === 'medium'
          ? colorize('[MED ]', YELLOW, c)
          : colorize('[LOW ]', DIM, c);
      lines.push(`  ${sev} ${colorize(rec.title, BOLD, c)}`);
      lines.push(`         ${rec.detail}`);
    }
  }
  return lines.join('\n');
}

export function renderDiffTerminal(diff: PipelineDiffReport, options?: { color?: boolean }): string {
  const c = options?.color ?? true;
  const lines: string[] = [];
  const sign = diff.deltaMakespan > 0 ? '+' : '';
  const statusColor = diff.regressed ? RED : diff.deltaMakespan < 0 ? GREEN : CYAN;

  lines.push(colorize(`PIPELINE DIFF: ${diff.beforeName} → ${diff.afterName}`, BOLD, c));
  lines.push(
    `  Makespan : ${diff.beforeMakespan}s → ${diff.afterMakespan}s (${colorize(`${sign}${diff.deltaMakespan}s / ${sign}${diff.deltaMakespanPct}%`, statusColor + BOLD, c)})`
  );
  lines.push(
    `  Work     : ${diff.beforeWork}s → ${diff.afterWork}s (${diff.deltaWork >= 0 ? '+' : ''}${diff.deltaWork}s)`
  );
  lines.push(
    `  CritPath : ${diff.criticalPathChanged ? colorize('CHANGED', YELLOW, c) : colorize('unchanged', GREEN, c)}`
  );
  if (diff.criticalPathChanged) {
    lines.push(`    before : ${diff.beforeCriticalPath.join(' → ')}`);
    lines.push(`    after  : ${diff.afterCriticalPath.join(' → ')}`);
  }
  lines.push('');

  const changed = diff.tasks.filter((t) => t.status !== 'unchanged');
  if (changed.length > 0) {
    lines.push(colorize('CHANGED TASKS', BOLD, c));
    for (const t of changed.slice(0, 12)) {
      const badge =
        t.status === 'added'
          ? colorize('+add', GREEN, c)
          : t.status === 'removed'
          ? colorize('-rem', RED, c)
          : colorize('~chg', YELLOW, c);
      const d = `${t.deltaDuration >= 0 ? '+' : ''}${t.deltaDuration}s`;
      lines.push(`  ${badge}  ${t.id.padEnd(24)} ${d.padStart(8)}`);
    }
  }
  return lines.join('\n');
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

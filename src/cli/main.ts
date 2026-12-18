#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { computeCpm } from '../core/cpm.js';
import { diffPipelines } from '../core/diff.js';
import { buildGraph } from '../core/graph.js';
import { runMonteCarlo } from '../core/montecarlo.js';
import { analyzeOptimizations } from '../core/optimizer.js';
import { simulateSchedule } from '../core/scheduler.js';
import type { DurationDistribution, SchedulingPolicy } from '../core/types.js';
import { parsePipeline, type InputFormat } from '../parsers/index.js';
import { renderAnalysisJson, renderDiffJson, renderMarkdownReport } from '../renderers/json.js';
import { renderDagSvg, renderGanttSvg, renderMonteCarloSvg, renderScalingCurveSvg } from '../renderers/svg.js';
import {
  renderAnalysisTerminal,
  renderDiffTerminal,
  renderMonteCarloTerminal,
  renderOptimizationTerminal,
} from '../renderers/terminal.js';
import { startServer } from '../server/app.js';

interface CliFlags {
  workers: number;
  cpu?: number;
  memoryGb?: number;
  policy: SchedulingPolicy;
  cache: Set<string>;
  iterations: number;
  seed: number;
  dist: DurationDistribution;
  format: InputFormat;
  json: boolean;
  markdown: boolean;
  noColor: boolean;
  outDir: string;
  port: number;
  host: string;
  threshold: number;
  maxWorkers?: number;
  failOnRegression: boolean;
}

function parseArgs(argv: string[]): { command: string; positionals: string[]; flags: CliFlags } {
  const positionals: string[] = [];
  const flags: CliFlags = {
    workers: 4,
    policy: 'critical-path',
    cache: new Set<string>(),
    iterations: 1000,
    seed: 42,
    dist: 'pert',
    format: 'auto',
    json: false,
    markdown: false,
    noColor: Boolean(process.env.NO_COLOR) || !process.stdout.isTTY,
    outDir: 'docs/images',
    port: 4173,
    host: '127.0.0.1',
    threshold: 5,
    failOnRegression: false,
  };

  let command = 'help';
  const args = [...argv];
  if (args.length > 0 && !args[0]!.startsWith('-')) {
    command = args.shift()!;
  } else if (args.includes('--version') || args.includes('-v')) {
    return { command: 'version', positionals, flags };
  } else if (args.includes('--help') || args.includes('-h')) {
    return { command: 'help', positionals, flags };
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const next = () => args[++i];
    switch (arg) {
      case '-h':
      case '--help':
        return { command: 'help', positionals, flags };
      case '-v':
      case '--version':
        return { command: 'version', positionals, flags };
      case '-w':
      case '--workers':
        flags.workers = Math.max(1, Number(next()) || 4);
        break;
      case '--cpu':
        flags.cpu = Number(next()) || undefined;
        break;
      case '--memory':
      case '--mem':
        flags.memoryGb = Number(next()) || undefined;
        break;
      case '--policy':
        flags.policy = (next() as SchedulingPolicy) || 'critical-path';
        break;
      case '--cache': {
        const raw = next() ?? '';
        for (const id of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
          flags.cache.add(id);
        }
        break;
      }
      case '--iterations':
      case '-n':
        flags.iterations = Math.max(10, Number(next()) || 1000);
        break;
      case '--seed':
        flags.seed = Number(next()) || 42;
        break;
      case '--dist':
        flags.dist = (next() as DurationDistribution) || 'pert';
        break;
      case '--format':
        flags.format = (next() as InputFormat) || 'auto';
        break;
      case '--json':
        flags.json = true;
        break;
      case '--markdown':
      case '--md':
        flags.markdown = true;
        break;
      case '--no-color':
        flags.noColor = true;
        break;
      case '--color':
        flags.noColor = false;
        break;
      case '--out-dir':
      case '-o':
        flags.outDir = next() ?? 'docs/images';
        break;
      case '--port':
      case '-p':
        flags.port = Number(next()) || 4173;
        break;
      case '--host':
        flags.host = next() ?? '127.0.0.1';
        break;
      case '--threshold':
        flags.threshold = Number(next()) || 5;
        break;
      case '--max-workers':
        flags.maxWorkers = Number(next()) || undefined;
        break;
      case '--fail-on-regression':
        flags.failOnRegression = true;
        break;
      default:
        if (!arg.startsWith('-')) {
          positionals.push(arg);
        }
        break;
    }
  }

  return { command, positionals, flags };
}

function loadGraph(filePath: string, format: InputFormat) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`File not found: ${abs}`);
  }
  const content = fs.readFileSync(abs, 'utf8');
  const spec = parsePipeline(content, { filePath: abs, format });
  return buildGraph(spec);
}

function printHelp(): void {
  console.log(`dagrun — Build Pipeline & CI/CD DAG Critical-Path Simulator

USAGE
  dagrun <command> [file] [options]

COMMANDS
  analyze <file>             Run CPM critical-path analysis + worker simulation
  simulate <file>            Alias for analyze with scheduling options
  montecarlo <file>          Run Monte Carlo latency & criticality analysis
  optimize <file>            Worker scaling sweep, cache ROI & recommendations
  diff <before> <after>      Compare two pipelines for latency regressions
  render <file>              Export SVG visuals (DAG, Gantt, Monte Carlo, Scaling)
  serve [file]               Launch interactive web studio in your browser
  init [file]                Scaffold a sample dagrun.json pipeline manifest

OPTIONS
  -w, --workers <n>          Concurrent workers/runners (default: 4)
  --cpu <n>                  Total CPU core pool cap
  --memory <gb>              Total memory (GB) pool cap
  --policy <name>            critical-path | longest-first | shortest-first | priority | fifo
  --cache <id1,id2>          Simulate cache hits for listed task IDs
  -n, --iterations <n>       Monte Carlo iterations (default: 1000)
  --seed <n>                 Seed for deterministic Monte Carlo runs (default: 42)
  --dist <name>              pert | triangular | lognormal | fixed
  --format <name>            auto | json | github-actions | makefile
  --out-dir <dir>            Output directory for render SVGs (default: docs/images)
  --json                     Output structured JSON
  --markdown                 Output Markdown report
  --no-color / --color       Toggle ANSI terminal colors
  -p, --port <n>             Server port for serve (default: 4173)
  --threshold <pct>          Regression threshold % for diff (default: 5)
  --fail-on-regression       Exit code 1 if diff detects regression
  -v, --version              Show version
  -h, --help                 Show this help
`);
}

async function main(): Promise<void> {
  const { command, positionals, flags } = parseArgs(process.argv.slice(2));
  const useColor = !flags.noColor;

  if (command === 'version') {
    console.log('dagrun 1.0.0');
    return;
  }
  if (command === 'help') {
    printHelp();
    return;
  }

  if (command === 'init') {
    const outPath = path.resolve(positionals[0] ?? 'dagrun.json');
    const sample = {
      name: 'sample-ci',
      description: 'Sample CI pipeline generated by dagrun init',
      defaults: { workers: 4 },
      tasks: [
        { id: 'checkout', group: 'setup', duration: 8, needs: [] },
        { id: 'install', group: 'setup', duration: 24, needs: ['checkout'], cacheable: true },
        { id: 'lint', group: 'quality', duration: 18, needs: ['install'], cacheable: true },
        { id: 'typecheck', group: 'quality', duration: 22, needs: ['install'], cacheable: true },
        { id: 'build', group: 'build', duration: 36, needs: ['install'], cacheable: true, cpu: 2 },
        { id: 'unit-tests', group: 'test', duration: 48, needs: ['build'], cpu: 2 },
        { id: 'e2e-tests', group: 'test', duration: 64, needs: ['build'], cpu: 2, memoryGb: 4 },
        { id: 'deploy', group: 'release', duration: 20, needs: ['lint', 'typecheck', 'unit-tests', 'e2e-tests'] },
      ],
    };
    fs.writeFileSync(outPath, JSON.stringify(sample, null, 2) + '\n', 'utf8');
    console.log(`Created sample pipeline at ${outPath}`);
    return;
  }

  if (command === 'serve') {
    const initialFile = positionals[0];
    const initialGraph = initialFile ? loadGraph(initialFile, flags.format) : undefined;
    const srv = await startServer({
      port: flags.port,
      host: flags.host,
      initialSpec: initialGraph?.spec,
    });
    console.log(`dagrun studio running at ${srv.url}`);
    return;
  }

  if (command === 'diff') {
    const [beforeFile, afterFile] = positionals;
    if (!beforeFile || !afterFile) {
      throw new Error('Usage: dagrun diff <before> <after>');
    }
    const before = loadGraph(beforeFile, flags.format);
    const after = loadGraph(afterFile, flags.format);
    const report = diffPipelines(before, after, {
      workers: flags.workers,
      regressionThresholdPct: flags.threshold,
    });
    if (flags.json) {
      console.log(renderDiffJson(report));
    } else {
      console.log(renderDiffTerminal(report, { color: useColor }));
    }
    if (flags.failOnRegression && report.regressed) {
      process.exitCode = 1;
    }
    return;
  }

  const file = positionals[0];
  if (!file) {
    throw new Error(`Missing pipeline file argument for "${command}". Run "dagrun --help".`);
  }
  const graph = loadGraph(file, flags.format);
  const schedOpts = {
    workers: flags.workers,
    totalCpu: flags.cpu,
    totalMemoryGb: flags.memoryGb,
    policy: flags.policy,
    cachedTasks: flags.cache,
  };

  if (command === 'analyze' || command === 'simulate') {
    const cpm = computeCpm(graph, { cachedTasks: flags.cache });
    const schedule = simulateSchedule(graph, schedOpts);
    if (flags.json) {
      console.log(renderAnalysisJson(graph, cpm, schedule));
    } else if (flags.markdown) {
      console.log(renderMarkdownReport(graph, cpm, schedule));
    } else {
      console.log(renderAnalysisTerminal(graph, cpm, schedule, { color: useColor }));
    }
    return;
  }

  if (command === 'montecarlo') {
    const mc = runMonteCarlo(graph, {
      ...schedOpts,
      iterations: flags.iterations,
      seed: flags.seed,
      defaultDistribution: flags.dist,
    });
    if (flags.json) {
      console.log(JSON.stringify({ ...mc, samples: undefined }, null, 2));
    } else {
      console.log(renderMonteCarloTerminal(mc, { color: useColor }));
    }
    return;
  }

  if (command === 'optimize') {
    const cpm = computeCpm(graph, { cachedTasks: flags.cache });
    const schedule = simulateSchedule(graph, schedOpts);
    const opt = analyzeOptimizations(graph, schedOpts, flags.maxWorkers);
    if (flags.json) {
      console.log(renderAnalysisJson(graph, cpm, schedule, undefined, opt));
    } else if (flags.markdown) {
      console.log(renderMarkdownReport(graph, cpm, schedule, opt));
    } else {
      console.log(renderOptimizationTerminal(opt, { color: useColor }));
    }
    return;
  }

  if (command === 'render') {
    const outDir = path.resolve(flags.outDir);
    fs.mkdirSync(outDir, { recursive: true });
    const cpm = computeCpm(graph, { cachedTasks: flags.cache });
    const schedule = simulateSchedule(graph, schedOpts);
    const mc = runMonteCarlo(graph, {
      ...schedOpts,
      iterations: flags.iterations,
      seed: flags.seed,
      defaultDistribution: flags.dist,
    });
    const opt = analyzeOptimizations(graph, schedOpts, flags.maxWorkers);

    const files: Array<[string, string]> = [
      ['pipeline-dag.svg', renderDagSvg(graph, cpm)],
      ['gantt-timeline.svg', renderGanttSvg(graph, schedule)],
      ['monte-carlo.svg', renderMonteCarloSvg(graph, mc)],
      ['scaling-curve.svg', renderScalingCurveSvg(graph, opt)],
    ];

    for (const [name, svg] of files) {
      const target = path.join(outDir, name);
      fs.writeFileSync(target, svg, 'utf8');
      console.log(`Generated ${target}`);
    }
    return;
  }

  throw new Error(`Unknown command "${command}". Run "dagrun --help".`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`dagrun error: ${message}`);
  process.exitCode = 1;
});

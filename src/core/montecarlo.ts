import { computeCpm } from './cpm.js';
import { getEffectiveDuration } from './graph.js';
import { simulateSchedule } from './scheduler.js';
import type {
  DurationDistribution,
  HistogramBin,
  MonteCarloOptions,
  MonteCarloResult,
  NormalizedGraph,
  TaskCriticality,
  TaskNode,
} from './types.js';

/**
 * Deterministic seeded PRNG (Mulberry32) for reproducible Monte Carlo runs.
 */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

function sampleTriangular(rng: () => number, min: number, mode: number, max: number): number {
  if (max <= min) return mode;
  const clampedMode = Math.min(max, Math.max(min, mode));
  const u = rng();
  const fc = (clampedMode - min) / (max - min);
  if (u < fc) {
    return min + Math.sqrt(u * (max - min) * (clampedMode - min));
  }
  return max - Math.sqrt((1 - u) * (max - min) * (max - clampedMode));
}

function samplePert(rng: () => number, min: number, mode: number, max: number): number {
  if (max <= min) return mode;
  const clampedMode = Math.min(max, Math.max(min, mode));
  const mean = (min + 4 * clampedMode + max) / 6;
  const std = (max - min) / 6;
  // Approximate PERT with bounded normal around the weighted mean.
  const z = sampleStandardNormal(rng);
  const val = mean + z * std * 0.9;
  return Math.min(max, Math.max(min, val));
}

function sampleLogNormal(rng: () => number, mode: number, sigma = 0.25): number {
  const z = sampleStandardNormal(rng);
  const mu = Math.log(Math.max(0.1, mode)) + sigma * sigma;
  return Math.max(0.1, Math.exp(mu + sigma * z));
}

function sampleTaskDuration(
  task: TaskNode,
  cachedTasks: Set<string>,
  defaultDist: DurationDistribution,
  rng: () => number
): number {
  const base = getEffectiveDuration(task, cachedTasks);
  if (cachedTasks.has(task.id)) return base;

  const u = task.uncertainty;
  const dist = u?.distribution ?? defaultDist;
  const min = u?.min ?? Math.max(0.1, base * 0.78);
  const mode = u?.mode ?? base;
  const max = u?.max ?? Math.max(mode * 1.05, base * 1.55);

  let sampled = base;
  switch (dist) {
    case 'fixed':
      sampled = base;
      break;
    case 'triangular':
      sampled = sampleTriangular(rng, min, mode, max);
      break;
    case 'lognormal':
      sampled = sampleLogNormal(rng, mode, 0.24);
      break;
    case 'pert':
    default:
      sampled = samplePert(rng, min, mode, max);
      break;
  }

  // Optional flake retry model: if task flakes, add partial retry time.
  if (u?.flakeRate && u.flakeRate > 0 && rng() < u.flakeRate) {
    sampled += sampled * (0.5 + 0.5 * rng());
  }

  return Math.max(0.1, sampled);
}

/**
 * Computes percentile from an already sorted array using linear interpolation.
 */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const weight = idx - lo;
  return sorted[lo]! * (1 - weight) + sorted[hi]! * weight;
}

/**
 * Runs Monte Carlo latency simulation to estimate P50/P75/P90/P95/P99 makespan,
 * build a histogram, and calculate per-task criticality index & sensitivity.
 */
export function runMonteCarlo(graph: NormalizedGraph, options: MonteCarloOptions): MonteCarloResult {
  const iterations = Math.max(10, Math.min(20000, Math.floor(options.iterations)));
  const seed = options.seed ?? 42;
  const defaultDist = options.defaultDistribution ?? 'pert';
  const cachedTasks = options.cachedTasks ?? new Set<string>();
  const binCount = Math.max(6, Math.min(40, options.histogramBins ?? 18));
  const rng = createRng(seed);

  const samples: number[] = [];
  const taskIds = graph.topoOrder;
  const criticalHits = new Map<string, number>();
  const taskDurations = new Map<string, number[]>();

  for (const id of taskIds) {
    criticalHits.set(id, 0);
    taskDurations.set(id, []);
  }

  for (let i = 0; i < iterations; i++) {
    const overrides = new Map<string, number>();
    for (const id of taskIds) {
      const node = graph.nodes.get(id)!;
      const d = sampleTaskDuration(node, cachedTasks, defaultDist, rng);
      overrides.set(id, d);
      taskDurations.get(id)!.push(d);
    }

    const sched = simulateSchedule(graph, options, overrides);
    samples.push(sched.makespan);

    const cpm = computeCpm(graph, { cachedTasks, durationOverrides: overrides, maxPaths: 2 });
    for (const id of cpm.criticalPath) {
      criticalHits.set(id, (criticalHits.get(id) ?? 0) + 1);
    }
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((acc, v) => acc + v, 0) / iterations;
  const variance = samples.reduce((acc, v) => acc + (v - mean) ** 2, 0) / iterations;
  const stdDev = Math.sqrt(variance);
  const min = sorted[0] ?? 0;
  const max = sorted[sorted.length - 1] ?? 0;

  // Build histogram
  const histogram: HistogramBin[] = [];
  const range = Math.max(1e-6, max - min);
  const width = range / binCount;
  for (let b = 0; b < binCount; b++) {
    const start = min + b * width;
    const end = b === binCount - 1 ? max : min + (b + 1) * width;
    histogram.push({ start: round(start), end: round(end), count: 0, frequency: 0 });
  }
  for (const val of samples) {
    const idx = Math.min(binCount - 1, Math.max(0, Math.floor((val - min) / width)));
    histogram[idx]!.count++;
  }
  for (const bin of histogram) {
    bin.frequency = round(bin.count / iterations);
  }

  // Per-task criticality index & Pearson sensitivity correlation with makespan
  const taskCriticality: TaskCriticality[] = taskIds.map((id) => {
    const node = graph.nodes.get(id)!;
    const durs = taskDurations.get(id)!;
    const sortedDurs = [...durs].sort((a, b) => a - b);
    const tMean = durs.reduce((a, b) => a + b, 0) / iterations;
    const sens = pearsonCorrelation(durs, tMean, samples, mean);
    return {
      id,
      name: node.name ?? id,
      group: node.group ?? 'default',
      criticalityIndex: round((criticalHits.get(id) ?? 0) / iterations),
      meanDuration: round(tMean),
      p95Duration: round(percentile(sortedDurs, 95)),
      sensitivity: round(sens),
    };
  });

  taskCriticality.sort((a, b) => b.criticalityIndex - a.criticalityIndex || b.sensitivity - a.sensitivity);

  return {
    iterations,
    seed,
    mean: round(mean),
    stdDev: round(stdDev),
    min: round(min),
    max: round(max),
    p50: round(percentile(sorted, 50)),
    p75: round(percentile(sorted, 75)),
    p90: round(percentile(sorted, 90)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    histogram,
    taskCriticality,
    samples: samples.map(round),
  };
}

function pearsonCorrelation(x: number[], meanX: number, y: number[], meanY: number): number {
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i]! - meanX;
    const dy = y[i]! - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den < 1e-12) return 0;
  return Math.max(-1, Math.min(1, num / den));
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

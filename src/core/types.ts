/**
 * Core domain types for dagrun build pipeline & CI/CD DAG simulator.
 */

export type DurationDistribution = 'fixed' | 'triangular' | 'pert' | 'lognormal';

export interface TaskDurationUncertainty {
  /** Optimistic duration in seconds (defaults to 0.75 * duration). */
  min?: number;
  /** Most likely duration in seconds (defaults to task.duration). */
  mode?: number;
  /** Pessimistic duration in seconds (defaults to 1.6 * duration). */
  max?: number;
  /** Distribution shape for Monte Carlo simulation. */
  distribution?: DurationDistribution;
  /** Probability of task failure/retry (0..1). Optional. */
  flakeRate?: number;
}

export interface TaskNode {
  /** Unique task identifier within the pipeline. */
  id: string;
  /** Optional human-readable label. */
  name?: string;
  /** Logical group/stage (e.g. build, test, deploy). */
  group?: string;
  /** Expected duration in seconds. */
  duration: number;
  /** Task IDs that must finish before this task can start. */
  needs: string[];
  /** CPU cores required while running (defaults to 1). */
  cpu?: number;
  /** Memory required in GB while running (defaults to 1). */
  memoryGb?: number;
  /** Optional cache key/flag indicating task is cacheable. */
  cacheable?: boolean;
  /** Duration when served from cache in seconds (defaults to 10% of duration, min 1s). */
  cachedDuration?: number;
  /** Optional explicit scheduling priority (higher runs sooner). */
  priority?: number;
  /** Optional uncertainty configuration for Monte Carlo analysis. */
  uncertainty?: TaskDurationUncertainty;
  /** Arbitrary metadata (e.g. source file/line, runner label). */
  meta?: Record<string, string | number | boolean>;
}

export interface PipelineResources {
  /** Maximum concurrent tasks (worker/runner count). */
  workers: number;
  /** Total CPU cores available across the pool (optional; unlimited if omitted). */
  totalCpu?: number;
  /** Total memory in GB available across the pool (optional; unlimited if omitted). */
  totalMemoryGb?: number;
}

export interface PipelineSpec {
  name: string;
  description?: string;
  version?: string;
  /** Default resource pool if not overridden by CLI/UI. */
  defaults?: {
    workers?: number;
    totalCpu?: number;
    totalMemoryGb?: number;
  };
  tasks: TaskNode[];
}

export interface GraphValidationError {
  code:
    | 'EMPTY_PIPELINE'
    | 'DUPLICATE_TASK'
    | 'MISSING_DEPENDENCY'
    | 'SELF_DEPENDENCY'
    | 'INVALID_DURATION'
    | 'INVALID_RESOURCE'
    | 'CYCLE_DETECTED';
  message: string;
  taskId?: string;
  cycle?: string[];
}

export interface NormalizedGraph {
  spec: PipelineSpec;
  nodes: Map<string, TaskNode>;
  /** Adjacency list: task -> downstream dependents. */
  dependents: Map<string, string[]>;
  /** Reverse adjacency list: task -> upstream dependencies (deduplicated). */
  dependencies: Map<string, string[]>;
  /** Topological execution order. */
  topoOrder: string[];
  /** Zero-based depth layer (0 = roots with no dependencies). */
  layers: Map<string, number>;
  /** Tasks grouped by layer index. */
  layerGroups: string[][];
  /** Edges kept after transitive reduction (for clean visualization). */
  reducedEdges: Array<{ from: string; to: string }>;
  /** Edges removed by transitive reduction. */
  redundantEdges: Array<{ from: string; to: string }>;
  /** Maximum fan-out (out-degree) and fan-in (in-degree). */
  maxFanIn: number;
  maxFanOut: number;
}

export interface CpmTaskMetrics {
  id: string;
  name: string;
  group: string;
  duration: number;
  effectiveDuration: number;
  cached: boolean;
  layer: number;
  earliestStart: number;
  earliestFinish: number;
  latestStart: number;
  latestFinish: number;
  totalSlack: number;
  freeSlack: number;
  isCritical: boolean;
  /** Relative bottleneck impact score (0..100). */
  bottleneckScore: number;
  downstreamCount: number;
  upstreamCount: number;
}

export interface CpmResult {
  makespan: number;
  totalWork: number;
  theoreticalSpeedup: number;
  parallelEfficiency: number;
  criticalPath: string[];
  allCriticalPaths: string[][];
  tasks: CpmTaskMetrics[];
  byId: Map<string, CpmTaskMetrics>;
}

export type SchedulingPolicy = 'critical-path' | 'longest-first' | 'shortest-first' | 'priority' | 'fifo';

export interface ScheduleOptions {
  workers: number;
  totalCpu?: number;
  totalMemoryGb?: number;
  policy?: SchedulingPolicy;
  cachedTasks?: Set<string>;
}

export interface ScheduledTask {
  id: string;
  name: string;
  group: string;
  workerId: number;
  start: number;
  end: number;
  duration: number;
  cpu: number;
  memoryGb: number;
  cached: boolean;
  isCritical: boolean;
  /** Wait time between last dependency completing and actual start. */
  queueDelay: number;
}

export interface WorkerUtilization {
  workerId: number;
  busyTime: number;
  idleTime: number;
  utilization: number;
  taskCount: number;
}

export interface ScheduleResult {
  options: {
    workers: number;
    totalCpu?: number;
    totalMemoryGb?: number;
    policy: SchedulingPolicy;
    cachedTasks: string[];
  };
  makespan: number;
  cpmMakespan: number;
  resourceOverhead: number;
  totalWork: number;
  avgConcurrency: number;
  peakConcurrency: number;
  peakCpu: number;
  peakMemoryGb: number;
  utilization: number;
  totalQueueDelay: number;
  cacheTimeSaved: number;
  tasks: ScheduledTask[];
  workers: WorkerUtilization[];
  /** Time series sampling concurrency at discrete event boundaries. */
  concurrencyTimeline: Array<{ time: number; running: number; cpu: number; memoryGb: number }>;
}

export interface MonteCarloOptions extends ScheduleOptions {
  iterations: number;
  seed?: number;
  defaultDistribution?: DurationDistribution;
  histogramBins?: number;
}

export interface HistogramBin {
  start: number;
  end: number;
  count: number;
  frequency: number;
}

export interface TaskCriticality {
  id: string;
  name: string;
  group: string;
  /** Fraction of runs where task had ~0 slack / drove finish time (0..1). */
  criticalityIndex: number;
  meanDuration: number;
  p95Duration: number;
  /** Pearson correlation between task duration and overall makespan. */
  sensitivity: number;
}

export interface MonteCarloResult {
  iterations: number;
  seed: number;
  mean: number;
  stdDev: number;
  min: number;
  max: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p99: number;
  histogram: HistogramBin[];
  taskCriticality: TaskCriticality[];
  samples: number[];
}

export interface WorkerSweepPoint {
  workers: number;
  makespan: number;
  cpmMakespan: number;
  speedupVsSingle: number;
  utilization: number;
  resourceOverhead: number;
  marginalGainSec: number;
  marginalGainPct: number;
}

export interface CacheImpactItem {
  id: string;
  name: string;
  group: string;
  duration: number;
  cachedDuration: number;
  taskSaving: number;
  pipelineSaving: number;
  pipelineSavingPct: number;
  isCritical: boolean;
}

export interface OptimizationRecommendation {
  kind: 'scale-workers' | 'enable-cache' | 'split-task' | 'reduce-redundancy' | 'policy';
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  estimatedSavingSec: number;
  targetTaskId?: string;
}

export interface OptimizationReport {
  baselineMakespan: number;
  cpmMakespan: number;
  optimalWorkers: number;
  kneeWorkers: number;
  sweep: WorkerSweepPoint[];
  cacheImpacts: CacheImpactItem[];
  recommendations: OptimizationRecommendation[];
}

export interface PipelineDiffItem {
  id: string;
  status: 'added' | 'removed' | 'changed' | 'unchanged';
  beforeDuration?: number;
  afterDuration?: number;
  deltaDuration: number;
  deltaPct: number;
}

export interface PipelineDiffReport {
  beforeName: string;
  afterName: string;
  beforeMakespan: number;
  afterMakespan: number;
  deltaMakespan: number;
  deltaMakespanPct: number;
  beforeCriticalPath: string[];
  afterCriticalPath: string[];
  criticalPathChanged: boolean;
  beforeWork: number;
  afterWork: number;
  deltaWork: number;
  tasks: PipelineDiffItem[];
  regressed: boolean;
}

# dagrun

> **Build Pipeline & CI/CD DAG Critical-Path Simulator, Resource-Constrained Scheduler, Monte Carlo Latency Analyzer, and Interactive Optimization Studio.**

`dagrun` answers the real-world engineering question every team eventually hits:

> *"Why does our CI pipeline take so long, which job is actually driving wall-clock latency, how many runners do we really need, and what happens if we cache or shard a task?"*

It runs with **zero runtime dependencies**, works as a **CLI**, a **TypeScript library**, and an **interactive Web Studio** (`dagrun serve`), and parses **JSON manifests**, **GitHub Actions workflows (`.yml`)**, and **Makefiles**.

[![CI](https://github.com/birthdates/dagrun/actions/workflows/ci.yml/badge.svg)](https://github.com/birthdates/dagrun/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org)

---

## Visual Previews

All four SVG diagrams below are generated directly from [`examples/monorepo-ci.json`](examples/monorepo-ci.json) using `dagrun render`:

### Dependency Graph & Critical Path
![Dependency DAG](docs/images/pipeline-dag.svg)

### Resource-Constrained Worker Gantt Timeline
![Worker Gantt Timeline](docs/images/gantt-timeline.svg)

### Monte Carlo Latency Distribution (1,500 simulated runs)
![Monte Carlo Distribution](docs/images/monte-carlo.svg)

### Worker Pool Scaling Curve
![Worker Scaling Curve](docs/images/scaling-curve.svg)

---

## Key Capabilities

- **DAG Validation & Normalization** — Detects duplicates, missing dependencies, self-loops, invalid durations/resources, and directed cycles (with exact cycle path reporting via 3-color DFS). Computes deterministic topological ordering (Kahn's algorithm), longest-path depth layers, and **transitive reduction** to flag redundant dependency edges.
- **Critical Path Method (CPM)** — Calculates `ES`, `EF`, `LS`, `LF`, **total slack**, **free slack**, **theoretical speedup**, parallel efficiency, all critical paths (bounded), and a composite bottleneck score per task.
- **Resource-Constrained List Scheduler (RCPSP)** — Simulates execution across configurable worker pools with optional **CPU core** and **memory (GB)** caps, cache-hit overrides, and 5 dispatch policies (`critical-path`, `longest-first`, `shortest-first`, `priority`, `fifo`).
- **Monte Carlo Latency Simulation** — Deterministic seeded PRNG (`Mulberry32`) supporting **PERT**, **Triangular**, **Log-Normal**, and **Fixed** distributions plus optional task **flake retry probability**. Computes `P50` / `P75` / `P90` / `P95` / `P99`, histograms, per-task **Criticality Index**, and **Pearson sensitivity correlation** against total makespan.
- **Optimization & What-If Engine** — Performs worker scaling sweeps to find the diminishing-returns sweet spot and floor, ranks single-task **cache ROI** by real end-to-end wall-clock savings, flags oversized critical-path tasks for sharding, detects better scheduling policies, and emits prioritized recommendations.
- **Pipeline Diff & CI Regression Gate** — Compares two manifests (e.g., `main` vs PR branch) to catch makespan regressions, critical-path shifts, and task-level deltas with `--fail-on-regression`.
- **Multi-Format Parsers** — Auto-detects `dagrun` JSON manifests, **GitHub Actions YAML workflows** (with inline/block `needs:` and `# @duration:` annotations), and **Makefiles** (`.PHONY` aware, order-only prerequisites handled).
- **Interactive Web Studio (`dagrun serve`)** — Zero-dependency HTTP server + dark-mode browser UI with live worker slider, CPU/RAM caps, policy switcher, per-task cache toggles, live JSON/YAML/Makefile editor, Monte Carlo runner, and one-click SVG exports.
- **Rich Output Renderers** — ANSI terminal dashboards (ASCII Gantt, histograms, tables), publication-quality dark-mode SVGs, Markdown reports, and structured JSON.

---

## Terminal Output Preview

```text
╭─ dagrun ───────────────────────────────────────────────────────────
│ monorepo-ci  (13 tasks, 6 on critical path, 4 workers)
╰────────────────────────────────────────────────────────────────────

SUMMARY
  Simulated Makespan : 3m 46s (226s)
  Theoretical Floor  : 3m 46s (226s with ∞ workers)
  Resource Overhead  : 0s (unconstrained)
  Total Serial Work  : 7m (1.86x max parallelism)
  Pool Utilization   : 46% avg  |  Peak 4/4 workers

CRITICAL PATH
  checkout(8s) → install-deps(32s) → build-core(38s) → build-web(46s) → e2e-web(78s) → deploy-staging(24s)

WORKER TIMELINE (4 workers, policy=critical-path)
  W1 │██████████████████████████████████████████████│ 100% (6 tasks)
  W2 │········▓▓▓▓▓▓·▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓··············│  45% (3 tasks)
  W3 │········▓▓▓▓···▓▓▓▓▓▓▓···▓▓▓▓▓▓▓··············│  34% (3 tasks)
  W4 │········▓▓▓▓··································│   7% (1 tasks)
     └──────────────────────────────────────────────┘
     0s                                3m 46s
     █ critical   ▓ parallel   c cached   · idle

TOP BOTTLENECKS
  Task                      Dur     Slack   Deps  Score  Status
  install-deps                32s      0s    11  59.29  CRITICAL
  checkout                     8s      0s    12  56.59  CRITICAL
  build-core                  38s      0s     7  52.15  CRITICAL
  e2e-web                     78s      0s     1  47.61  CRITICAL
  build-web                   46s      0s     3  45.41  CRITICAL
  build-api                   34s     12s     4  43.51  float
  deploy-staging              24s      0s     0  34.78  CRITICAL
  unit-api                    42s     48s     1  34.07  float
```

---

## Quick Start

```bash
git clone https://github.com/birthdates/dagrun.git
cd dagrun
npm install
npm run build
npm test
```

### Run CLI Commands

```bash
# Analyze a JSON pipeline, GitHub Actions workflow, or Makefile
node dist/cli/main.js analyze examples/monorepo-ci.json --workers 4
node dist/cli/main.js analyze examples/release-pipeline.yml --workers 3
node dist/cli/main.js analyze examples/microservices.Makefile --workers 2

# Simulate cache hits and resource caps
node dist/cli/main.js simulate examples/monorepo-ci.json --workers 4 --cpu 6 --memory 12 --cache install-deps,build-core

# Run deterministic Monte Carlo latency & risk analysis
node dist/cli/main.js montecarlo examples/monorepo-ci.json --workers 4 --iterations 1500 --seed 42

# Worker scaling sweep + prioritized recommendations
node dist/cli/main.js optimize examples/monorepo-ci.json --workers 4

# Compare two pipelines and fail CI on >5% regression
node dist/cli/main.js diff examples/monorepo-ci.json examples/monorepo-ci-optimized.json --fail-on-regression

# Export all 4 dark-mode SVG charts
node dist/cli/main.js render examples/monorepo-ci.json --out-dir docs/images --workers 4 --iterations 1500

# Launch the interactive Web Studio at http://127.0.0.1:4173
node dist/cli/main.js serve examples/monorepo-ci.json
```

### Programmatic API

```ts
import {
  buildGraph,
  computeCpm,
  simulateSchedule,
  runMonteCarlo,
  analyzeOptimizations,
} from 'dagrun';

const graph = buildGraph({
  name: 'service-ci',
  tasks: [
    { id: 'checkout', duration: 8, needs: [] },
    { id: 'build', duration: 40, needs: ['checkout'], cpu: 2, cacheable: true },
    { id: 'unit', duration: 30, needs: ['build'] },
    { id: 'e2e', duration: 65, needs: ['build'], memoryGb: 4 },
    { id: 'deploy', duration: 15, needs: ['unit', 'e2e'] },
  ],
});

const cpm = computeCpm(graph);
const schedule = simulateSchedule(graph, { workers: 3, policy: 'critical-path' });
const mc = runMonteCarlo(graph, { workers: 3, iterations: 1000, seed: 42 });
const opt = analyzeOptimizations(graph, { workers: 3 });

console.log({ criticalPath: cpm.criticalPath, makespan: schedule.makespan, p95: mc.p95, knee: opt.kneeWorkers });
```

---

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for algorithm details, complexity analysis, and module boundaries.

```text
src/
├── core/        # graph, cpm, scheduler, montecarlo, optimizer, diff, types
├── parsers/     # JSON, GitHub Actions YAML, Makefile + auto-detector
├── renderers/   # ANSI terminal, dark-mode SVG, JSON/Markdown exporters
├── server/      # Zero-dependency HTTP REST API & static studio server
└── cli/         # Full-featured CLI entry point
web/             # Interactive dark-mode browser studio
examples/        # Monorepo CI, optimized CI, GitHub Actions YAML, Makefile
tests/           # 19 unit & integration tests across 8 suites (node:test)
```

---

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for local development, testing, and PR guidelines.

## License

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See the full text in [LICENSE](./LICENSE).

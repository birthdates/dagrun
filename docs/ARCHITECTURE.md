# Architecture

`dagrun` is designed with strict separation between **pure graph/simulation algorithms**, **input parsers**, **output renderers**, and **delivery surfaces** (CLI + HTTP Web Studio). All core modules are pure, deterministic (when seeded), and have zero external runtime dependencies.

## Data Flow

```text
[ JSON / GitHub Actions YAML / Makefile ]
                  │
                  ▼
          src/parsers/index.ts        (auto-detect + normalize to PipelineSpec)
                  │
                  ▼
          src/core/graph.ts           (validate, DFS cycle check, Kahn topo sort,
                  │                    depth layers, transitive reduction)
                  ▼
      ┌───────────┼───────────┬──────────────┬─────────────┐
      ▼           ▼           ▼              ▼             ▼
   cpm.ts    scheduler.ts  montecarlo.ts  optimizer.ts   diff.ts
      │           │           │              │             │
      └───────────┴───────────┴──────────────┴─────────────┘
                              │
                              ▼
             src/renderers/ (terminal, svg, json/md)
                              │
                  ┌───────────┴───────────┐
                  ▼                       ▼
           src/cli/main.ts         src/server/app.ts + web/
```

## Core Algorithms

### 1. Graph Validation & Normalization (`src/core/graph.ts`)
- **Validation**: Duplicate IDs, non-positive durations, invalid CPU/memory demands, self-loops, missing upstream references.
- **Cycle Detection**: Three-color DFS (`WHITE`, `GRAY`, `BLACK`) returning the exact directed cycle path when present.
- **Topological Sort**: Kahn's algorithm with deterministic lexicographical tie-breaking.
- **Layer Assignment**: Longest-path depth from root nodes for clean DAG column placement.
- **Transitive Reduction**: Reachability sets identify edges `u -> v` already implied by an indirect path `u -> ... -> v`, keeping SVG graphs uncluttered and flagging redundant dependencies.

### 2. Critical Path Method (`src/core/cpm.ts`)
- Standard forward pass (`ES`, `EF`) and backward pass (`LS`, `LF`) in `O(V + E)` time.
- Computes **total slack** (`LS - ES`), **free slack** (`min(ES(child)) - EF`), and a weighted **bottleneck score** (`45%` duration share + `30%` slack tightness + `25%` transitive downstream fan-out).
- Enumerates primary and alternate critical paths with a configurable bound to avoid exponential blowup on highly symmetric DAGs.

### 3. Resource-Constrained Scheduler (`src/core/scheduler.ts`)
- Event-driven list scheduling (RCPSP heuristic).
- Tracks discrete worker slots plus aggregate **CPU** and **memory** budgets.
- Anti-deadlock safeguard: if a single task's demand exceeds the entire pool capacity, it is allowed to run alone when the pool is idle rather than hanging forever.
- Supports five dispatch policies:
  - `critical-path` — upward rank (remaining critical path length)
  - `longest-first` — longest effective duration
  - `shortest-first` — shortest processing time
  - `priority` — explicit task `priority` descending
  - `fifo` — earliest ready timestamp

### 4. Monte Carlo Simulation (`src/core/montecarlo.ts`)
- Uses a deterministic **Mulberry32** PRNG so reports are 100% reproducible given a `--seed`.
- Supports `pert` (bounded normal approximation around `(min + 4·mode + max)/6`), `triangular`, `lognormal`, and `fixed` task duration distributions.
- Optional `flakeRate` injects stochastic retry overhead into individual runs, naturally exposing bimodal tail latencies (`P95` / `P99`).
- Computes per-task **Criticality Index** (fraction of runs on the critical path) and **Pearson correlation** (`r`) between task duration and overall makespan.

### 5. Optimization Engine (`src/core/optimizer.ts`)
- Sweeps worker counts `1..N`, identifies the **sweet spot (knee)** where ≥90% of total achievable speedup is realized, and the **floor** (smallest worker count achieving minimum makespan).
- Evaluates single-task **cache ROI** by actually re-simulating the schedule with each task cached, ranking by true end-to-end wall-clock reduction (not just task duration!).
- Checks whether any alternative scheduling policy beats the current baseline.

## Security & Isolation Notes
- Zero runtime npm dependencies minimize supply-chain surface.
- The HTTP studio server validates static asset paths via `path.resolve` prefix checks against `WEB_DIR` to prevent directory traversal.

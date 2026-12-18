import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeCpm } from '../core/cpm.js';
import { buildGraph } from '../core/graph.js';
import { runMonteCarlo } from '../core/montecarlo.js';
import { analyzeOptimizations } from '../core/optimizer.js';
import { simulateSchedule } from '../core/scheduler.js';
import type { DurationDistribution, PipelineSpec, SchedulingPolicy } from '../core/types.js';
import { parsePipeline } from '../parsers/index.js';
import { renderDagSvg, renderGanttSvg, renderMonteCarloSvg, renderScalingCurveSvg } from '../renderers/svg.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function resolveWebDir(): string {
  const candidates = [
    path.resolve(__dirname, '../../web'),
    path.resolve(__dirname, '../../../web'),
    path.resolve(process.cwd(), 'web'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
  }
  return candidates[0]!;
}
const WEB_DIR = resolveWebDir();

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

export interface ServerOptions {
  port?: number;
  host?: string;
  initialSpec?: PipelineSpec;
}

export interface RunningServer {
  server: http.Server;
  url: string;
  port: number;
  close: () => Promise<void>;
}

const DEFAULT_SPEC: PipelineSpec = {
  name: 'monorepo-ci',
  description: 'Default sample monorepo CI pipeline',
  defaults: { workers: 4 },
  tasks: [
    { id: 'checkout', group: 'setup', duration: 8, needs: [] },
    { id: 'install', group: 'setup', duration: 28, needs: ['checkout'], cacheable: true, cachedDuration: 4 },
    { id: 'lint', group: 'quality', duration: 18, needs: ['install'], cacheable: true, cachedDuration: 3 },
    { id: 'typecheck', group: 'quality', duration: 24, needs: ['install'], cacheable: true, cachedDuration: 4 },
    { id: 'build-core', group: 'build', duration: 36, needs: ['install'], cacheable: true, cachedDuration: 6, cpu: 2 },
    { id: 'build-web', group: 'build', duration: 42, needs: ['build-core'], cacheable: true, cachedDuration: 7, cpu: 2 },
    { id: 'unit-tests', group: 'test', duration: 46, needs: ['build-core'], cpu: 2 },
    { id: 'e2e-tests', group: 'test', duration: 68, needs: ['build-web'], cpu: 2, memoryGb: 4 },
    { id: 'deploy', group: 'release', duration: 22, needs: ['lint', 'typecheck', 'unit-tests', 'e2e-tests'] },
  ],
};

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function parseInputSpec(body: Record<string, unknown>, fallback: PipelineSpec): PipelineSpec {
  if (typeof body.raw === 'string' && body.raw.trim().length > 0) {
    return parsePipeline(body.raw, { format: 'auto' });
  }
  if (body.spec && typeof body.spec === 'object') {
    return body.spec as PipelineSpec;
  }
  return fallback;
}

export function createServer(options?: ServerOptions): http.Server {
  const initialSpec = options?.initialSpec ?? DEFAULT_SPEC;

  return http.createServer(async (req, res) => {
    const urlObj = new URL(req.url ?? '/', 'http://localhost');
    const pathname = urlObj.pathname;

    try {
      if (pathname === '/api/health' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, version: '1.0.0' });
        return;
      }

      if (pathname === '/api/default' && req.method === 'GET') {
        sendJson(res, 200, { spec: initialSpec });
        return;
      }

      if (pathname === '/api/analyze' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
        const spec = parseInputSpec(body, initialSpec);
        const graph = buildGraph(spec);
        const workers = Math.max(1, Number(body.workers) || spec.defaults?.workers || 4);
        const totalCpu = body.totalCpu ? Number(body.totalCpu) : undefined;
        const totalMemoryGb = body.totalMemoryGb ? Number(body.totalMemoryGb) : undefined;
        const policy = (body.policy as SchedulingPolicy) || 'critical-path';
        const cachedTasks = new Set<string>(
          Array.isArray(body.cachedTasks) ? (body.cachedTasks as string[]) : []
        );

        const cpm = computeCpm(graph, { cachedTasks });
        const schedule = simulateSchedule(graph, { workers, totalCpu, totalMemoryGb, policy, cachedTasks });
        const optimization = analyzeOptimizations(graph, { workers, totalCpu, totalMemoryGb, policy, cachedTasks });

        sendJson(res, 200, {
          spec,
          graph: {
            topoOrder: graph.topoOrder,
            layerGroups: graph.layerGroups,
            reducedEdges: graph.reducedEdges,
            redundantEdges: graph.redundantEdges,
          },
          cpm: {
            makespan: cpm.makespan,
            totalWork: cpm.totalWork,
            theoreticalSpeedup: cpm.theoreticalSpeedup,
            parallelEfficiency: cpm.parallelEfficiency,
            criticalPath: cpm.criticalPath,
            tasks: cpm.tasks,
          },
          schedule,
          optimization,
        });
        return;
      }

      if (pathname === '/api/montecarlo' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
        const spec = parseInputSpec(body, initialSpec);
        const graph = buildGraph(spec);
        const workers = Math.max(1, Number(body.workers) || 4);
        const iterations = Math.max(50, Math.min(5000, Number(body.iterations) || 600));
        const seed = Number(body.seed) || 42;
        const dist = (body.dist as DurationDistribution) || 'pert';
        const cachedTasks = new Set<string>(
          Array.isArray(body.cachedTasks) ? (body.cachedTasks as string[]) : []
        );

        const mc = runMonteCarlo(graph, {
          workers,
          iterations,
          seed,
          defaultDistribution: dist,
          cachedTasks,
        });
        sendJson(res, 200, { ...mc, samples: undefined });
        return;
      }

      if (pathname === '/api/svg' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
        const kind = String(body.kind ?? 'dag');
        const spec = parseInputSpec(body, initialSpec);
        const graph = buildGraph(spec);
        const workers = Math.max(1, Number(body.workers) || 4);
        const cachedTasks = new Set<string>(
          Array.isArray(body.cachedTasks) ? (body.cachedTasks as string[]) : []
        );
        const cpm = computeCpm(graph, { cachedTasks });
        const schedule = simulateSchedule(graph, { workers, cachedTasks });
        let svg = '';
        if (kind === 'gantt') svg = renderGanttSvg(graph, schedule);
        else if (kind === 'montecarlo') {
          const mc = runMonteCarlo(graph, { workers, iterations: 600, seed: 42, cachedTasks });
          svg = renderMonteCarloSvg(graph, mc);
        } else if (kind === 'scaling') {
          const opt = analyzeOptimizations(graph, { workers, cachedTasks });
          svg = renderScalingCurveSvg(graph, opt);
        } else {
          svg = renderDagSvg(graph, cpm);
        }
        res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
        res.end(svg);
        return;
      }

      // Serve static studio assets safely from WEB_DIR
      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(WEB_DIR, relPath);
      if (!fullPath.startsWith(WEB_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        sendJson(res, 404, { error: 'Not found' });
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 400, { error: message });
    }
  });
}

export async function startServer(options?: ServerOptions): Promise<RunningServer> {
  const port = options?.port ?? 4173;
  const host = options?.host ?? '127.0.0.1';
  const server = createServer(options);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const url = `http://${host}:${actualPort}`;

  return {
    server,
    url,
    port: actualPort,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

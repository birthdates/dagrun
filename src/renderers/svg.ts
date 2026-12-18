import type {
  CpmResult,
  MonteCarloResult,
  NormalizedGraph,
  OptimizationReport,
  ScheduleResult,
} from '../core/types.js';

const PALETTE = {
  bg: '#0d1117',
  panel: '#161b22',
  border: '#30363d',
  text: '#e6edf3',
  muted: '#8b949e',
  critical: '#f85149',
  criticalBg: '#3d1619',
  accent: '#58a6ff',
  accentBg: '#132a44',
  green: '#3fb950',
  greenBg: '#122d1b',
  purple: '#bc8cff',
  yellow: '#d29922',
};

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a publication-quality layered DAG SVG with critical path highlighted.
 */
export function renderDagSvg(graph: NormalizedGraph, cpm: CpmResult): string {
  const colW = 190;
  const rowH = 74;
  const nodeW = 148;
  const nodeH = 48;
  const padX = 48;
  const padY = 82;

  const layers = graph.layerGroups;
  const maxRows = Math.max(1, ...layers.map((l) => l.length));
  const width = Math.max(760, padX * 2 + layers.length * colW - (colW - nodeW));
  const height = Math.max(360, padY + 48 + maxRows * rowH);

  const pos = new Map<string, { x: number; y: number }>();
  layers.forEach((group, col) => {
    const totalH = group.length * rowH;
    const startY = padY + (maxRows * rowH - totalH) / 2;
    group.forEach((id, row) => {
      pos.set(id, { x: padX + col * colW, y: startY + row * rowH });
    });
  });

  const critEdges = new Set<string>();
  for (let i = 0; i < cpm.criticalPath.length - 1; i++) {
    critEdges.add(`${cpm.criticalPath[i]}->${cpm.criticalPath[i + 1]}`);
  }

  const edgesSvg: string[] = [];
  for (const edge of graph.reducedEdges) {
    const a = pos.get(edge.from);
    const b = pos.get(edge.to);
    if (!a || !b) continue;
    const x1 = a.x + nodeW;
    const y1 = a.y + nodeH / 2;
    const x2 = b.x;
    const y2 = b.y + nodeH / 2;
    const mx = (x1 + x2) / 2;
    const isCrit = critEdges.has(`${edge.from}->${edge.to}`);
    const stroke = isCrit ? PALETTE.critical : '#484f58';
    const sw = isCrit ? 2.6 : 1.4;
    const marker = isCrit ? 'url(#arrow-crit)' : 'url(#arrow)';
    edgesSvg.push(
      `<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="${sw}" marker-end="${marker}" opacity="${isCrit ? 1 : 0.72}"/>`
    );
  }

  const nodesSvg: string[] = [];
  for (const id of graph.topoOrder) {
    const p = pos.get(id)!;
    const m = cpm.byId.get(id)!;
    const fill = m.isCritical ? PALETTE.criticalBg : PALETTE.panel;
    const stroke = m.isCritical ? PALETTE.critical : PALETTE.border;
    const label = esc(id.length > 18 ? id.slice(0, 17) + '…' : id);
    const meta = `${m.effectiveDuration}s · slack ${m.totalSlack}s`;
    nodesSvg.push(
      `<g transform="translate(${p.x},${p.y})">`,
      `  <rect width="${nodeW}" height="${nodeH}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${m.isCritical ? 2 : 1.2}"/>`,
      `  <text x="12" y="20" fill="${PALETTE.text}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="12" font-weight="600">${label}</text>`,
      `  <text x="12" y="36" fill="${m.isCritical ? '#ffa198' : PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="10.5">${esc(meta)}</text>`,
      `</g>`
    );
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<defs>`,
    `  <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#484f58"/></marker>`,
    `  <marker id="arrow-crit" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${PALETTE.critical}"/></marker>`,
    `</defs>`,
    `<rect width="100%" height="100%" rx="12" fill="${PALETTE.bg}" stroke="${PALETTE.border}"/>`,
    `<text x="28" y="34" fill="${PALETTE.text}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="17" font-weight="700">${esc(graph.spec.name)} — Dependency Graph</text>`,
    `<text x="28" y="54" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">${graph.nodes.size} tasks · ${graph.reducedEdges.length} edges · Critical path ${cpm.makespan}s · Serial work ${cpm.totalWork}s (${cpm.theoreticalSpeedup}x parallelism)</text>`,
    `<g transform="translate(${width - 210},24)">`,
    `  <rect width="12" height="12" rx="3" fill="${PALETTE.criticalBg}" stroke="${PALETTE.critical}"/>`,
    `  <text x="18" y="10" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11">Critical path</text>`,
    `  <rect x="104" width="12" height="12" rx="3" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
    `  <text x="122" y="10" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11">Slack task</text>`,
    `</g>`,
    ...edgesSvg,
    ...nodesSvg,
    `</svg>`,
  ].join('\n');
}

/**
 * Generates a dark-mode Gantt timeline SVG showing worker assignments & critical tasks.
 */
export function renderGanttSvg(graph: NormalizedGraph, schedule: ScheduleResult): string {
  const width = 920;
  const laneH = 44;
  const labelW = 108;
  const rightPad = 32;
  const topPad = 86;
  const plotW = width - labelW - rightPad;
  const height = topPad + schedule.workers.length * laneH + 62;
  const maxT = Math.max(1, schedule.makespan);
  const scaleX = (t: number) => labelW + (t / maxT) * plotW;

  const gridSvg: string[] = [];
  const ticks = 6;
  for (let i = 0; i <= ticks; i++) {
    const t = (maxT / ticks) * i;
    const x = scaleX(t);
    gridSvg.push(
      `<line x1="${x}" y1="${topPad - 10}" x2="${x}" y2="${topPad + schedule.workers.length * laneH}" stroke="${PALETTE.border}" stroke-dasharray="3,4"/>`,
      `<text x="${x}" y="${topPad + schedule.workers.length * laneH + 20}" text-anchor="middle" fill="${PALETTE.muted}" font-family="ui-monospace,Menlo,monospace" font-size="11">${Math.round(t)}s</text>`
    );
  }

  const lanesSvg: string[] = [];
  for (const w of schedule.workers) {
    const y = topPad + w.workerId * laneH;
    lanesSvg.push(
      `<rect x="${labelW}" y="${y + 4}" width="${plotW}" height="${laneH - 10}" rx="5" fill="${PALETTE.panel}"/>`,
      `<text x="24" y="${y + 24}" fill="${PALETTE.text}" font-family="ui-monospace,Menlo,monospace" font-size="12" font-weight="600">Worker ${w.workerId + 1}</text>`,
      `<text x="24" y="${y + 37}" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="10">${Math.round(w.utilization * 100)}% busy</text>`
    );
  }

  const barsSvg: string[] = [];
  for (const t of schedule.tasks) {
    const x = scaleX(t.start);
    const w = Math.max(4, scaleX(t.end) - x - 1.5);
    const y = topPad + t.workerId * laneH + 6;
    const h = laneH - 14;
    const fill = t.cached ? PALETTE.greenBg : t.isCritical ? PALETTE.criticalBg : PALETTE.accentBg;
    const stroke = t.cached ? PALETTE.green : t.isCritical ? PALETTE.critical : PALETTE.accent;
    barsSvg.push(
      `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${h}" rx="4" fill="${fill}" stroke="${stroke}" stroke-width="1.3"/>`
    );
    if (w >= 42) {
      const label = esc(t.id.length > Math.floor(w / 7.5) ? t.id.slice(0, Math.max(2, Math.floor(w / 7.5) - 1)) + '…' : t.id);
      barsSvg.push(
        `<text x="${(x + 6).toFixed(1)}" y="${y + 19}" fill="${PALETTE.text}" font-family="ui-monospace,Menlo,monospace" font-size="10.5">${label}</text>`
      );
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="100%" height="100%" rx="12" fill="${PALETTE.bg}" stroke="${PALETTE.border}"/>`,
    `<text x="24" y="34" fill="${PALETTE.text}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="17" font-weight="700">${esc(graph.spec.name)} — Worker Gantt Timeline</text>`,
    `<text x="24" y="54" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">Makespan ${schedule.makespan}s · ${schedule.options.workers} workers · Policy: ${schedule.options.policy} · Avg utilization ${Math.round(schedule.utilization * 100)}%</text>`,
    ...gridSvg,
    ...lanesSvg,
    ...barsSvg,
    `<g transform="translate(24,${height - 22})">`,
    `  <rect width="11" height="11" rx="2" fill="${PALETTE.criticalBg}" stroke="${PALETTE.critical}"/>`,
    `  <text x="16" y="10" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11">Critical path</text>`,
    `  <rect x="104" width="11" height="11" rx="2" fill="${PALETTE.accentBg}" stroke="${PALETTE.accent}"/>`,
    `  <text x="120" y="10" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11">Parallel task</text>`,
    `  <rect x="206" width="11" height="11" rx="2" fill="${PALETTE.greenBg}" stroke="${PALETTE.green}"/>`,
    `  <text x="222" y="10" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11">Cached task</text>`,
    `</g>`,
    `</svg>`,
  ].join('\n');
}

/**
 * Generates a Monte Carlo latency distribution histogram SVG with P50/P90/P95 markers.
 */
export function renderMonteCarloSvg(graph: NormalizedGraph, mc: MonteCarloResult): string {
  const width = 880;
  const height = 380;
  const padL = 62;
  const padR = 34;
  const padT = 82;
  const padB = 56;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxCount = Math.max(1, ...mc.histogram.map((b) => b.count));
  const minX = mc.min;
  const maxX = Math.max(minX + 1, mc.max);
  const scaleX = (v: number) => padL + ((v - minX) / (maxX - minX)) * plotW;

  const barsSvg: string[] = [];
  const bw = plotW / mc.histogram.length;
  mc.histogram.forEach((b, i) => {
    const bh = (b.count / maxCount) * plotH;
    const x = padL + i * bw + 1.5;
    const y = padT + plotH - bh;
    const isTail = b.start >= mc.p90;
    barsSvg.push(
      `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(2, bw - 3).toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${isTail ? PALETTE.critical : PALETTE.purple}" opacity="${isTail ? 0.8 : 0.82}"/>`
    );
  });

  const markers = [
    { label: `P50 ${mc.p50}s`, val: mc.p50, color: PALETTE.green },
    { label: `P90 ${mc.p90}s`, val: mc.p90, color: PALETTE.yellow },
    { label: `P95 ${mc.p95}s`, val: mc.p95, color: PALETTE.critical },
  ];
  const markerSvg = markers.map((mk, idx) => {
    const x = scaleX(mk.val);
    return `<line x1="${x.toFixed(1)}" y1="${padT - 8}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="${mk.color}" stroke-width="2" stroke-dasharray="4,3"/>
<text x="${x.toFixed(1)}" y="${padT - 14 - (idx % 2) * 12}" text-anchor="middle" fill="${mk.color}" font-family="ui-monospace,Menlo,monospace" font-size="10.5" font-weight="600">${mk.label}</text>`;
  });

  const xLabels: string[] = [];
  for (let i = 0; i <= 5; i++) {
    const v = minX + ((maxX - minX) / 5) * i;
    xLabels.push(
      `<text x="${scaleX(v).toFixed(1)}" y="${padT + plotH + 22}" text-anchor="middle" fill="${PALETTE.muted}" font-family="ui-monospace,Menlo,monospace" font-size="11">${Math.round(v)}s</text>`
    );
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="100%" height="100%" rx="12" fill="${PALETTE.bg}" stroke="${PALETTE.border}"/>`,
    `<text x="26" y="34" fill="${PALETTE.text}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="17" font-weight="700">${esc(graph.spec.name)} — Monte Carlo Duration Distribution</text>`,
    `<text x="26" y="54" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">${mc.iterations} simulated runs (seed=${mc.seed}) · Mean ${mc.mean}s · σ=${mc.stdDev}s · P99=${mc.p99}s</text>`,
    `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="${PALETTE.border}"/>`,
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="${PALETTE.border}"/>`,
    ...barsSvg,
    ...markerSvg,
    ...xLabels,
    `<text x="${width / 2}" y="${height - 14}" text-anchor="middle" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11.5">Simulated Pipeline Makespan (seconds)</text>`,
    `</svg>`,
  ].join('\n');
}

/**
 * Generates a worker scaling curve SVG highlighting the diminishing-returns sweet spot.
 */
export function renderScalingCurveSvg(graph: NormalizedGraph, opt: OptimizationReport): string {
  const width = 880;
  const height = 360;
  const padL = 68;
  const padR = 38;
  const padT = 82;
  const padB = 54;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const points = opt.sweep;
  const maxW = Math.max(2, ...points.map((p) => p.workers));
  const maxM = Math.max(1, ...points.map((p) => p.makespan)) * 1.08;
  const scaleX = (w: number) => padL + ((w - 1) / (maxW - 1)) * plotW;
  const scaleY = (m: number) => padT + plotH - (m / maxM) * plotH;

  const pathD = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${scaleX(p.workers).toFixed(1)} ${scaleY(p.makespan).toFixed(1)}`)
    .join(' ');
  const floorY = scaleY(opt.cpmMakespan);

  const dots = points.map((p) => {
    const cx = scaleX(p.workers).toFixed(1);
    const cy = scaleY(p.makespan).toFixed(1);
    const isKnee = p.workers === opt.kneeWorkers;
    return `<circle cx="${cx}" cy="${cy}" r="${isKnee ? 6 : 4}" fill="${isKnee ? PALETTE.green : PALETTE.accent}" stroke="${PALETTE.bg}" stroke-width="2"/>
<text x="${cx}" y="${padT + plotH + 20}" text-anchor="middle" fill="${PALETTE.muted}" font-family="ui-monospace,Menlo,monospace" font-size="11">${p.workers}</text>`;
  });

  const kneePt = points.find((p) => p.workers === opt.kneeWorkers);
  const kneeLabel = kneePt
    ? `<text x="${scaleX(kneePt.workers).toFixed(1)}" y="${(scaleY(kneePt.makespan) - 14).toFixed(1)}" text-anchor="middle" fill="${PALETTE.green}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11.5" font-weight="600">Sweet spot: ${kneePt.workers} workers (${kneePt.makespan}s)</text>`
    : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="100%" height="100%" rx="12" fill="${PALETTE.bg}" stroke="${PALETTE.border}"/>`,
    `<text x="26" y="34" fill="${PALETTE.text}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="17" font-weight="700">${esc(graph.spec.name)} — Worker Pool Scaling Curve</text>`,
    `<text x="26" y="54" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">Makespan vs concurrent workers · Critical path floor ${opt.cpmMakespan}s · Optimal ${opt.optimalWorkers} workers</text>`,
    `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="${PALETTE.border}"/>`,
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="${PALETTE.border}"/>`,
    `<line x1="${padL}" y1="${floorY.toFixed(1)}" x2="${padL + plotW}" y2="${floorY.toFixed(1)}" stroke="${PALETTE.critical}" stroke-dasharray="5,4"/>`,
    `<text x="${padL + plotW - 6}" y="${(floorY - 6).toFixed(1)}" text-anchor="end" fill="${PALETTE.critical}" font-family="ui-monospace,Menlo,monospace" font-size="10.5">CPM Floor (${opt.cpmMakespan}s)</text>`,
    `<path d="${pathD}" fill="none" stroke="${PALETTE.accent}" stroke-width="2.6"/>`,
    ...dots,
    kneeLabel,
    `<text x="${width / 2}" y="${height - 14}" text-anchor="middle" fill="${PALETTE.muted}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11.5">Concurrent Workers / CI Runners</text>`,
    `</svg>`,
  ].join('\n');
}

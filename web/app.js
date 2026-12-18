const state = {
  spec: null,
  workers: 4,
  policy: 'critical-path',
  totalCpu: undefined,
  totalMemoryGb: undefined,
  cachedTasks: new Set(),
};

const el = (id) => document.getElementById(id);

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || 'Request failed');
  }
  return res.json();
}

async function fetchSvg(kind) {
  const res = await fetch('/api/svg', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind,
      raw: el('manifest-editor').value,
      workers: state.workers,
      cachedTasks: [...state.cachedTasks],
    }),
  });
  if (!res.ok) return '';
  return res.text();
}

function showError(msg) {
  const box = el('editor-error');
  if (!msg) {
    box.classList.add('hidden');
    box.textContent = '';
  } else {
    box.classList.remove('hidden');
    box.textContent = msg;
  }
}

function renderCacheList(tasks) {
  const wrap = el('cache-list');
  wrap.innerHTML = '';
  for (const t of tasks) {
    const row = document.createElement('div');
    row.className = 'cache-item';
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.cachedTasks.has(t.id);
    cb.addEventListener('change', () => {
      if (cb.checked) state.cachedTasks.add(t.id);
      else state.cachedTasks.delete(t.id);
      simulate();
    });
    const text = document.createElement('span');
    text.textContent = t.id;
    label.append(cb, text);
    const dur = document.createElement('span');
    dur.style.color = '#8b949e';
    dur.textContent = `${t.duration}s`;
    row.append(label, dur);
    wrap.append(row);
  }
}

function renderRecommendations(recs) {
  const list = el('rec-list');
  list.innerHTML = '';
  if (!recs.length) {
    list.innerHTML = '<div class="rec low"><strong>Pipeline looks balanced</strong><span>No major bottlenecks detected at current settings.</span></div>';
    return;
  }
  for (const r of recs) {
    const div = document.createElement('div');
    div.className = `rec ${r.severity}`;
    div.innerHTML = `<strong>${escapeHtml(r.title)}</strong><span>${escapeHtml(r.detail)}</span>`;
    list.append(div);
  }
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function simulate() {
  try {
    showError('');
    const payload = {
      raw: el('manifest-editor').value,
      workers: state.workers,
      policy: state.policy,
      totalCpu: state.totalCpu,
      totalMemoryGb: state.totalMemoryGb,
      cachedTasks: [...state.cachedTasks],
    };
    const data = await postJson('/api/analyze', payload);
    state.spec = data.spec;

    el('kpi-makespan').textContent = `${data.schedule.makespan}s`;
    el('kpi-overhead').textContent =
      data.schedule.resourceOverhead > 0
        ? `+${data.schedule.resourceOverhead}s resource overhead`
        : 'Matches theoretical floor';
    el('kpi-cpm').textContent = `${data.cpm.makespan}s`;
    el('kpi-crit-count').textContent = `${data.cpm.criticalPath.length} critical tasks`;
    el('kpi-util').textContent = `${Math.round(data.schedule.utilization * 100)}%`;
    el('kpi-peak').textContent = `peak ${data.schedule.peakConcurrency}/${state.workers} workers`;
    el('kpi-knee').textContent = `${data.optimization.kneeWorkers} workers`;
    el('kpi-cache').textContent =
      data.schedule.cacheTimeSaved > 0
        ? `-${data.schedule.cacheTimeSaved}s saved via cache`
        : 'no cache hits active';

    renderCacheList(data.spec.tasks);
    renderRecommendations(data.optimization.recommendations);

    const [dagSvg, ganttSvg, scalingSvg] = await Promise.all([
      fetchSvg('dag'),
      fetchSvg('gantt'),
      fetchSvg('scaling'),
    ]);
    el('dag-container').innerHTML = dagSvg;
    el('gantt-container').innerHTML = ganttSvg;
    el('scaling-container').innerHTML = scalingSvg;
  } catch (err) {
    showError(err.message);
  }
}

async function runMonteCarlo() {
  try {
    showError('');
    const svg = await fetchSvg('montecarlo');
    el('mc-container').innerHTML = svg;
    activateTab('montecarlo');
  } catch (err) {
    showError(err.message);
  }
}

function downloadSvg(svgText, filename) {
  const blob = new Blob([svgText], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function activateTab(name) {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === name);
  });
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `view-${name}`);
  });
}

async function init() {
  const res = await fetch('/api/default');
  const { spec } = await res.json();
  el('manifest-editor').value = JSON.stringify(spec, null, 2);

  el('input-workers').addEventListener('input', (e) => {
    state.workers = Number(e.target.value);
    el('val-workers').textContent = String(state.workers);
    simulate();
  });
  el('input-policy').addEventListener('change', (e) => {
    state.policy = e.target.value;
    simulate();
  });
  el('input-cpu').addEventListener('change', (e) => {
    state.totalCpu = e.target.value ? Number(e.target.value) : undefined;
    simulate();
  });
  el('input-mem').addEventListener('change', (e) => {
    state.totalMemoryGb = e.target.value ? Number(e.target.value) : undefined;
    simulate();
  });
  el('btn-apply').addEventListener('click', simulate);
  el('btn-run-mc').addEventListener('click', runMonteCarlo);
  el('btn-export-dag').addEventListener('click', async () => downloadSvg(await fetchSvg('dag'), 'dagrun-dag.svg'));
  el('btn-export-gantt').addEventListener('click', async () => downloadSvg(await fetchSvg('gantt'), 'dagrun-gantt.svg'));

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });

  await simulate();
}

init();

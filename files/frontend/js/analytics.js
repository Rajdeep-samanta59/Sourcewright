import { $, element, icon, announce } from './ui.js?v=20261226-2';
import { getDetail, listRuns, pageSize } from './api.js?v=20261226-2';
import { count, dollars, score, seconds } from './metrics.js?v=20261226-2';
import { stages } from './state.js?v=20261226-2';

const limit = 20;
const valid = Number.isFinite;
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const metrics = {
  tokens: ['Tokens', count], cost: ['Cost', dollars],
  risk: ['Risk', score], retries: ['Retries', count],
};

// Keep only numeric observations in memory, never prompts or generated answers.
export function observation(run) {
  return {
    status: run.phase === 'complete' ? 'success' : run.phase,
    time: Date.now(), elapsed: run.elapsed, retries: run.attempt - 1,
    cost: run.cost, risk: run.score,
    usage: { prompt: run.usage?.prompt, completion: run.usage?.completion },
    samples: run.events.map(e => ({ node: e.node, ms: e.meta.latency_ms })),
  };
}

function fromSaved(row) {
  return {
    status: row.status, time: Date.parse(row.created_at),
    cost: row.raw_state?.cost_estimate, elapsed: row.wall_time_ms, retries: row.retry_count, risk: row.hallucination_score,
    usage: { prompt: row.prompt_tokens, completion: row.completion_tokens },
    samples: (row.agent_events ?? []).map(e => ({ node: e.agent_name, ms: e.latency_ms })),
  };
}

export function summarize(rows) {
  const finished = rows.filter(r => r.status === 'success' || r.status === 'error');
  const successful = finished.filter(r => r.status === 'success');
  const samples = rows.flatMap(r => r.samples);
  const latency = stages.map(({ id, name }) => {
    const values = samples.filter(sample => sample.node === id && valid(sample.ms)).map(sample => sample.ms);
    return { id, name, average: mean(values), n: values.length };
  }).filter(stage => stage.n).sort((a, b) => b.average - a.average);
  const retryCounts = rows.map(r => r.retries).filter(valid);
  return {
    success: finished.length ? Math.round(100 * successful.length / finished.length) + '%' : '—',
    attempts: finished.length, answered: successful.length,
    duration: seconds(mean(successful.map(r => r.elapsed).filter(valid))),
    retried: retryCounts.filter(n => n > 0).length, knownRetries: retryCounts.length,
    latency,
  };
}

function valueFor(row, metric) {
  if (metric !== 'tokens') return row[metric];
  const { prompt, completion } = row.usage ?? {};
  return valid(prompt) && valid(completion) ? prompt + completion : null;
}

export function metricSummary(values, mode) {
  const known = values.filter(valid);
  if (!known.length) return 'No measurements reported.';
  const total = known.reduce((a, b) => a + b, 0);
  if (mode === 'cost') return dollars(total) + ' in estimates · ' + dollars(mean(known)) + ' mean';
  if (mode === 'risk') return 'Mean ' + score(Number(mean(known).toFixed(1))) + ' · Lower indicates less suspected risk';
  return count(total) + ' ' + mode + ' across ' + count(known.length) + (known.length === 1 ? ' run' : ' runs');
}

function card(title, note) {
  const panel = element('section', null, 'panel chart-card');
  panel.append(element('h2', title), element('p', note, 'chart-note'));
  return panel;
}

function metric(label, value, caption) {
  const box = element('div');
  box.append(element('dt', label), element('dd', value));
  if (caption) box.append(element('dd', caption, 'chart-note'));
  return box;
}

function latencyCard(stats) {
  const panel = card('Agent latency', 'Mean time per reported invocation, longest first.');
  const max = stats.latency[0]?.average;
  if (!stats.latency.length) panel.append(element('p', 'No stage timings available.', 'empty'));
  for (const { id, name, average, n } of stats.latency) {
    const row = element('div', null, 'latency-row');
    row.dataset.agent = id;
    const track = element('div', null, 'track');
    const bar = element('div');
    bar.style.width = (max ? average / max * 100 : 0) + '%';
    track.append(bar);
    const value = average < 1000 ? Number(average.toFixed(2)) + ' ms' : seconds(average);
    row.append(element('span', name), track, element('strong', value));
    row.title = name + ' · ' + n + ' reported ' + (n === 1 ? 'invocation' : 'invocations');
    panel.append(row);
  }
  return panel;
}

function selectedCard(row, index, saved) {
  const status = { success: 'Successful', error: 'Failed', interrupted: 'Interrupted', stopped: 'Stopped', running: 'Running' };
  const time = valid(row.time) ? new Date(row.time).toLocaleString() : '';
  const panel = card('Run ' + (index + 1), [status[row.status] || 'Unknown', time].filter(Boolean).join(' · '));
  const values = element('dl', null, 'breakdown');
  values.append(metric('Input tokens', count(row.usage?.prompt)),
    metric('Output tokens', count(row.usage?.completion)), metric('Elapsed', seconds(row.elapsed)),
    metric('Retries', count(row.retries)), metric('Critic risk', score(row.risk)));
  values.append(metric('Estimated cost', dollars(row.cost)));
  panel.append(values);
  return panel;
}

function runChart(rows, saved) {
  const panel = card('Run trends', 'Select a bar to inspect a run. Oldest first.');
  const controls = element('div', null, 'data-scope');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Trend metric');
  const graph = element('div', null, 'trend');
  const summary = element('p', null, 'trend-summary');
  const legend = element('p', null, 'chart-note key');
  const details = element('div', null, 'analysis-detail');
  details.setAttribute('aria-live', 'polite');
  let selected = rows.length - 1;
  let mode = 'tokens';
  function select(index) {
    selected = index;
    [...graph.children].forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === index)));
    details.replaceChildren(selectedCard(rows[index], index, saved));
    legend.textContent = 'Run ' + (index + 1) + ' · ' + metrics[mode][0] + ' ' +
      metrics[mode][1](valueFor(rows[index], mode));
    if (mode === 'tokens') {
      legend.append(element('span', 'Input', 'input-key'), element('span', 'Output', 'output-key'));
    }
  }
  function draw() {
    for (const control of controls.children) {
      control.setAttribute('aria-pressed', String(control.dataset.metric === mode));
    }
    const values = rows.map(row => valueFor(row, mode));
    summary.textContent = metricSummary(values, mode);
    const max = mode === 'risk' ? 10 : Math.max(1e-10, ...values.filter(valid));
    graph.dataset.metric = mode;
    graph.replaceChildren();
    rows.forEach((row, index) => {
      const value = values[index];
      const btn = element('button');
      btn.title = 'Run ' + (index + 1) + ' · ' + metrics[mode][0] + ' ' + metrics[mode][1](value);
      btn.setAttribute('aria-label', btn.title);
      const column = element('span', null, 'bar-track');
      if (valid(value)) {
        const fill = element('span', '', 'bar-fill');
        fill.style.height = (Math.min(1, value / max) * 100) + '%';
        if (mode === 'tokens' && value) {
          const output = element('span');
          output.style.height = (row.usage.completion / value * 100) + '%';
          fill.append(output);
        }
        if (mode === 'risk') fill.dataset.tone = value <= 3 ? 'low' : value <= 6 ? 'medium' : 'high';
        if (value === 0) column.append(element('small', '0'));
        column.append(fill);
      } else {
        column.append(element('small', '—'));
      }
      btn.append(column, element('small', index + 1));
      btn.onclick = () => select(index);
      btn.onfocus = () => select(index);
      graph.append(btn);
    });
    select(selected);
    requestAnimationFrame(() => {
      const chosen = graph.children[selected];
      graph.scrollLeft = chosen.offsetLeft + chosen.offsetWidth / 2 - graph.clientWidth / 2;
    });
  }
  for (const [key, [label]] of Object.entries(metrics)) {
    const btn = element('button', label);
    btn.dataset.metric = key;
    btn.onclick = () => { mode = key; draw(); };
    controls.append(btn);
  }
  panel.append(controls, summary, graph, legend);
  draw();
  return [panel, details];
}

function render(rows, saved) {
  if (!rows.length) {
    const empty = card(saved ? 'No saved runs yet' : 'Your first run starts the charts',
      saved ? 'This view uses runs recorded by the server.' : 'Run a question here or switch to Saved runs for server records.');
    const link = element('a', 'Go to workspace', 'primary');
    link.href = '#workspace';
    link.prepend(icon('grid'));
    empty.append(link);
    $('charts').replaceChildren(empty);
    return;
  }
  const stats = summarize(rows);
  const summary = element('dl', null, 'panel chart-card summary');
  summary.append(metric('Runs', count(rows.length), saved ? 'Recent server records' : 'In this tab'),
    metric(saved ? 'Success rate' : 'Answer rate', stats.success,
      stats.answered + ' of ' + stats.attempts + (saved ? ' finished' : ' observed outcomes')),
    metric('Mean time', stats.duration, 'Successful runs'),
    metric('Runs with retries', stats.knownRetries ? count(stats.retried) : '—',
      'Of ' + stats.knownRetries + ' reporting retries'));
  const [trend, details] = runChart(rows, saved);
  $('charts').replaceChildren(summary, trend, latencyCard(stats), details);
}

export function setupAnalytics() {
  const session = [];
  let saved = false;
  let controller;
  function stop() { controller?.abort(); }
  async function load() {
    stop();
    $('liveStats').setAttribute('aria-pressed', String(!saved));
    $('savedStats').setAttribute('aria-pressed', String(saved));
    if (!saved) {
      $('scopeNote').textContent = 'Last ' + limit + ' live runs until refresh. A lost stream counts as unanswered. Stopped runs are excluded from the rate. Completed runs include reported usage from all model stages.';
      render(session, false);
      return;
    }
    controller = new AbortController();
    const { signal } = controller;
    $('scopeNote').textContent = 'Latest ' + pageSize + ' saved runs. Costs are shown when recorded. Running and interrupted tasks are excluded from the success rate. Incomplete runs may have partial costs.';
    $('charts').replaceChildren(element('p', 'Loading saved measurements…', 'empty'));
    try {
      const { rows } = await listRuns(0, '', signal);
      let incomplete = 0;
      // Limit concurrent detail requests. The list endpoint only has summaries.
      for (let i = 0; i < rows.length && !signal.aborted; i += 3) {
        await Promise.all(rows.slice(i, i + 3).map(async row => {
          try {
            const detail = await getDetail(row.id, signal);
            Object.assign(row, detail);
          } catch { incomplete++; }
        }));
      }
      if (signal.aborted) return;
      if (incomplete) $('scopeNote').textContent += ' Some measurements could not be loaded.';
      render(rows.reverse().map(fromSaved), true);
      announce('Analytics loaded for ' + rows.length + ' saved runs.');
    } catch {
      if (signal.aborted) return;
      const retry = element('button', 'Try again', 'outline');
      retry.onclick = load;
      $('charts').replaceChildren(element('p', 'Couldn’t load saved measurements.', 'empty'), retry);
    }
  }
  $('liveStats').onclick = () => { saved = false; load(); };
  $('savedStats').onclick = () => { saved = true; load(); };
  return {
    load, stop,
    record(run) {
      session.push(observation(run));
      if (session.length > limit) session.shift();
      if (!$('analytics').hidden && !saved) render(session, false);
    },
  };
}

import { getStats, getDetail, listRuns } from './api.js?v=20261226-2';
import { $, announce, element, icon, openDetails } from './ui.js?v=20261226-2';
import { seconds, count, score, tokens, dollars } from './metrics.js?v=20261226-2';
import { names } from './state.js?v=20261226-2';
import { renderAnswer } from './answer.js?v=20261226-2';
import { appendSources } from './sources.js?v=20261226-2';

function badge(value) {
  const labels = new Map([['success', 'Successful'], ['running', 'Running'], ['error', 'Failed'], ['interrupted', 'Interrupted']]);
  return element('span', labels.get(value) || 'Unknown', 'status ' + (labels.has(value) ? value : ''));
}

function stat(label, value) {
  const group = element('div');
  group.append(element('dt', label), element('dd', value));
  return group;
}

function time(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? date.toLocaleString() : '—';
}

function renderStats(stats) {
  $('stats').replaceChildren(
    stat('Total runs', count(stats.total_runs)),
    stat('Successful', count(stats.successful_runs)),
    stat('Average time', seconds(stats.avg_wall_time_ms)),
    stat('Average risk', score(stats.avg_hallucination_score)),
  );
}

function renderRecord(run, reuse) {
  const body = $('detail');
  const values = element('dl', null, 'record-values');
  values.append(
    stat('Elapsed time', seconds(run.wall_time_ms)),
    stat('Tokens', tokens({ prompt: run.prompt_tokens, completion: run.completion_tokens })),
    stat('Retries', count(run.retry_count)),
    stat(run.status === 'success' ? 'Cost estimate' : 'Partial cost estimate', dollars(run.raw_state?.cost_estimate)),
    stat('Critic risk', score(run.hallucination_score)),
  );
  body.replaceChildren(badge(run.status), element('p', run.query, 'record-question'),
    element('small', time(run.created_at)), values);
  if (run.final_answer) {
    const article = element('article', null, 'prose');
    renderAnswer(article, run.final_answer);
    appendSources(article, run.raw_state?.sources ?? [], run.raw_state?.citation_ids ?? [], run.raw_state?.rag_status);
    body.append(article);
  } else {
    body.append(element('p', run.status === 'running' ? 'This run is still in progress.'
      : ['error', 'interrupted'].includes(run.status) ? (run.error_message || 'This run did not complete. You can try again.')
      : 'The history service does not include the final answer for this run.', 'description'));
  }
  const options = run.raw_state?.options;
  if (options) body.append(element('p', 'RAG ' + (options.rag_enabled ? 'on · ' + options.rag_collection : 'off') +
    ' · threshold ' + options.hallucination_threshold + ' · retries ' + options.max_retry_loops, 'hint'));
  if (run.raw_state?.events?.length) {
    body.append(element('h3', 'Recorded stages'));
    for (const event of run.raw_state.events) {
      const section = element('details', null, 'source-card');
      section.append(element('summary', (names.get(event.node) || event.agent) + ' · Attempt ' + (event.meta?.attempt ?? 1) +
        ' · ' + seconds(event.meta?.latency_ms)), element('p', event.data, 'preview'));
      if (event.meta?.sources?.length) appendSources(section, event.meta.sources, null, event.meta.rag_status);
      body.append(section);
    }
  } else if (run.agent_events?.length) {
    body.append(element('h3', 'Recorded stages'));
    for (const event of run.agent_events) {
      const row = element('p', null, 'record-stage');
      row.append(element('span', names.get(event.agent_name) || event.agent_name),
        element('span', seconds(event.latency_ms)));
      body.append(row);
      if (event.output_preview) body.append(element('p', event.output_preview, 'preview'));
    }
  } else {
    body.append(element('p', 'No stage details were recorded.', 'hint'));
  }
  if (run.query) {
    const use = element('button', 'Use this question', 'primary');
    const note = element('p', '', 'hint');
    note.setAttribute('role', 'status');
    use.onclick = () => {
      if (!reuse(run.query, options ?? {})) note.textContent = 'Finish the current live run or stop viewing it first.';
    };
    body.append(use, note);
  }
}

export function setupHistory(reuse) {
  let page = 0;
  let listController;
  let detailController;

  async function inspect(id) {
    detailController?.abort();
    const controller = new AbortController();
    detailController = controller;
    openDetails('Saved run', element('p', 'Loading run…', 'hint'));
    $('dialog').addEventListener('close', () => controller.abort(), { once: true });
    try {
      const run = await getDetail(id, controller.signal);
      if (!controller.signal.aborted) renderRecord(run, reuse);
    } catch {
      if (controller.signal.aborted) return;
      const retry = element('button', 'Try again', 'outline');
      retry.onclick = () => inspect(id);
      $('detail').replaceChildren(element('p', 'Couldn’t load the saved run.'), retry);
    }
  }

  function renderList(rows) {
    const records = $('records');
    if (!rows.length) {
      records.replaceChildren(element('p', page || $('filter').value
        ? 'No runs on this page. Try another filter or page.'
        : 'No saved runs yet. Start a run in Workspace.', 'empty'));
      return;
    }
    const table = element('table');
    const head = table.createTHead().insertRow();
    for (const title of ['Question', 'Status', 'Created', 'Elapsed', 'Risk']) {
      const th = element('th', title);
      th.scope = 'col';
      head.append(th);
    }
    const tbody = table.createTBody();
    for (const row of rows) {
      const tr = tbody.insertRow();
      const button = element('button', row.query || 'Untitled run');
      button.append(icon('arrow'));
      button.onclick = () => inspect(row.id);
      tr.insertCell().append(button);
      tr.insertCell().append(badge(row.status));
      tr.insertCell().textContent = time(row.created_at);
      tr.insertCell().textContent = seconds(row.wall_time_ms);
      tr.insertCell().textContent = score(row.hallucination_score);
    }
    records.replaceChildren(table);
  }

  async function load() {
    listController?.abort();
    listController = new AbortController();
    const { signal } = listController;
    $('page').textContent = 'Page ' + (page + 1);
    $('prev').disabled = page === 0;
    $('next').disabled = true;
    $('records').replaceChildren(element('p', 'Loading saved runs…', 'empty'));
    $('records').setAttribute('aria-busy', 'true');
    $('stats').hidden = false;
    renderStats({});
    getStats(signal).then(stats => {
      if (!signal.aborted) renderStats(stats);
    }).catch(() => {
      if (!signal.aborted) $('stats').hidden = true;
    });
    try {
      const { rows, more } = await listRuns(page, $('filter').value, signal);
      if (signal.aborted) return;
      renderList(rows);
      $('next').disabled = !more;
      announce(rows.length + ' saved runs on page ' + (page + 1));
    } catch {
      if (signal.aborted) return;
      const error = element('p', 'Couldn’t load saved runs. Choose Refresh to try again.', 'empty');
      error.setAttribute('role', 'alert');
      $('records').replaceChildren(error);
    } finally {
      if (!signal.aborted) $('records').removeAttribute('aria-busy');
    }
  }
  $('prev').onclick = () => { page--; load(); };
  $('next').onclick = () => { page++; load(); };
  $('filter').onchange = () => { page = 0; load(); };
  $('refresh').onclick = load;
  return { load, stop: () => { listController?.abort(); detailController?.abort(); } };
}

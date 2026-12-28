import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metricSummary, observation, summarize } from '../js/analytics.js';
import { createRun, recordStage, finish } from '../js/state.js';

test('attribute tokens across parallel branches and repeated attempts', () => {
  const run = createRun('question');
  const record = (node, prompt, completion) => recordStage(run, {
    node, meta: { tokens: prompt == null ? undefined : { prompt, completion } },
  });
  assert.deepEqual(record('planner', 30, 12).usage, { prompt: 30, completion: 12 });
  assert.deepEqual(record('researcher', 100, 32).usage, { prompt: 70, completion: 20 });
  assert.equal(record('cost_monitor').usage, null);
  assert.deepEqual(record('critic', 160, 53).usage, { prompt: 60, completion: 21 });
  record('router_node');
  record('increment_retry');
  assert.deepEqual(record('researcher', 260, 83).usage, { prompt: 100, completion: 30 });
  record('critic', 310, 100);
  record('cost_monitor');
  record('router_node');
  assert.deepEqual(record('executor', 410, 202).usage, { prompt: 100, completion: 102 });
});

test('missing or decreasing cumulative counters do not generate invented deltas', () => {
  const run = createRun('question');
  recordStage(run, { node: 'planner' });
  const stage = recordStage(run, { node: 'researcher', meta: { tokens: { prompt: 50, completion: 20 } } });
  assert.equal(stage.usage, null);
  const critic = recordStage(run, { node: 'critic', meta: { tokens: { prompt: 1, completion: 0 } } });
  assert.equal(critic.usage, null);
});

test('sample timings include both attempts, exclude missing values and preserve zero', () => {
  const run = createRun('private question');
  recordStage(run, { node: 'planner', data: 'private plan', meta: { latency_ms: 0 } });
  recordStage(run, { node: 'researcher', meta: { latency_ms: 3200 } });
  recordStage(run, { node: 'cost_monitor', meta: { cost_estimate: 0.0002 } });
  recordStage(run, { node: 'increment_retry' });
  recordStage(run, { node: 'researcher', meta: { latency_ms: 1400 } });
  recordStage(run, { node: 'cost_monitor', meta: { cost_estimate: 0.0005 } });
  finish(run, 'complete', { data: 'private answer' });
  const row = observation(run);
  assert.doesNotMatch(JSON.stringify(row), /private/);
  assert.equal(row.cost, 0.0005);
  const stats = summarize([row]);
  assert.equal(stats.retried, 1);
  assert.deepEqual(stats.latency.map(s => [s.id, s.average, s.n]), [
    ['researcher', 2300, 2], ['planner', 0, 1],
  ]);
});

test('exclude stopped and ongoing runs from the rate, and unsuccessful runs from mean elapsed time', () => {
  const rows = ['success', 'running', 'stopped', 'error'].map((status, i) => ({
    status, samples: [], elapsed: 2500 + 100 * i,
  }));
  assert.equal(summarize(rows).success, '50%');
  assert.equal(summarize(rows).duration, '2.50 s');
  assert.equal(summarize(rows.slice(1, 3)).success, '—');
  assert.equal(summarize([]).duration, '—');
});

test('cost totals cover reported estimates once, risk and tokens distinguish missing values', () => {
  assert.equal(metricSummary([0.001, null, 0.003], 'cost'), '$0.00400 in estimates · $0.00200 mean');
  assert.match(metricSummary([0, null, undefined, 8], 'risk'), /^Mean 4 \/ 10/);
  assert.equal(metricSummary([null, 0, 12], 'tokens'), '12 tokens across 2 runs');
  assert.equal(metricSummary([null], 'cost'), 'No measurements reported.');
});

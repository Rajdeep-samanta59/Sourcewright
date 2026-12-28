// Run from files/frontend with Node 22.7+ using node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRun, recordStage, expected, finish } from '../js/state.js';
import { streamRun } from '../js/stream.js';
import { count, dollars, seconds, score, tokens } from '../js/metrics.js';
import { listRuns } from '../js/api.js';

const stage = (run, node, meta) => recordStage(run, { node, meta });
for (const [first, second] of [['critic', 'cost_monitor'], ['cost_monitor', 'critic']]) {
  test('Router waits for both branches when ' + first + ' finishes first', () => {
    const run = createRun('question');
    assert.equal(expected(run, 'planner'), true);
    stage(run, 'planner');
    assert.equal(expected(run, 'researcher'), true);
    stage(run, 'researcher');
    assert.equal(expected(run, first), true);
    assert.equal(expected(run, second), true);
    stage(run, first);
    assert.equal(expected(run, 'router_node'), false);
    stage(run, second);
    assert.equal(expected(run, 'router_node'), true);
    stage(run, 'router_node');
    assert.equal(expected(run, 'executor'), false);
  });
}

test('retries retain previous outputs and reset current measurements', () => {
  const run = createRun('question');
  stage(run, 'planner');
  for (const risk of [8, 7, 2]) {
    stage(run, 'researcher');
    stage(run, 'critic', { hallucination_score: risk });
    stage(run, 'cost_monitor', { cost_estimate: 0.00032 });
    stage(run, 'router_node');
    if (risk > 6) {
      stage(run, 'increment_retry');
      assert.equal(run.latest.has('critic'), false);
      assert.equal(run.latest.has('planner'), true);
      assert.equal(run.score, null);
      assert.equal(run.cost, null);
      assert.equal(expected(run, 'researcher'), true);
    }
  }
  stage(run, 'executor');
  finish(run, 'complete', { data: 'ok', meta: { token_usage: { prompt: 2, completion: 8 } } });
  assert.deepEqual(run.events.filter(e => e.node === 'critic')
    .map(e => [e.attempt, e.meta.hallucination_score]), [[1, 8], [2, 7], [3, 2]]);
  assert.equal(run.score, 2);
  assert.equal(run.cost, 0.00032);
  assert.equal(tokens(run.usage), '10');
  assert.ok(run.elapsed >= 0);
  assert.equal(stage(run, 'planner'), null);
  finish(run, 'error', { data: 'late error' });
  assert.equal(run.answer, 'ok');
  assert.equal(run.phase, 'complete');
});

test('missing values and zeroes have different displays', () => {
  for (const format of [count, dollars, seconds, score]) {
    assert.equal(format(null), '—');
    assert.notEqual(format(0), '—');
  }
  assert.equal(tokens({ prompt: 1 }), '—');
  assert.equal(tokens({ prompt: 0, completion: 0 }), '0');
  assert.equal(dollars(0.00000012), '$0.00000012');
});

function connect(t) {
  let source;
  const received = [];
  const ended = [];
  const original = globalThis.EventSource;
  globalThis.EventSource = class {
    constructor(url) { this.url = url; source = this; }
    close() { this.closed = true; }
    emit(data) { this.onmessage({ data }); }
  };
  t.after(() => { globalThis.EventSource = original; });
  const stop = streamRun('A+B & \nभारत', e => received.push(e), (phase, event) => {
    assert.equal(source.closed, true);
    ended.push([phase, event.data]);
  });
  return { source, received, ended, stop };
}

test('a final answer survives DONE, a disconnect, and stale messages', t => {
  const { source, received, ended } = connect(t);
  assert.equal(new URL(source.url, 'http://localhost').searchParams.get('query'), 'A+B & \nभारत');
  source.emit('{"event":"agent_complete","node":"planner"}');
  source.emit('{"event":"final","data":"answer"}');
  source.emit('[DONE]');
  source.onerror();
  source.emit('{"event":"agent_complete","node":"critic"}');
  assert.equal(received.length, 1);
  assert.deepEqual(ended, [['complete', 'answer']]);
});

for (const payload of ['{', '[DONE]', '{"event":"error","data":"failed"}', '{"event":"final","data":""}', null]) {
  test('close exactly once on ' + (payload ?? 'connection loss'), t => {
    const { source, ended } = connect(t);
    if (payload) source.emit(payload);
    else source.onerror();
    source.onerror();
    assert.equal(ended.length, 1);
    assert.equal(ended[0][0], 'error');
  });
}

test('stop viewing ignores late events', t => {
  const { source, stop, received, ended } = connect(t);
  stop();
  source.emit('{"event":"agent_complete","node":"planner"}');
  source.emit('{"event":"final","data":"answer"}');
  source.onerror();
  assert.equal(source.closed, true);
  assert.deepEqual([received, ended], [[], []]);
});

test('history filters and paginates without a trailing empty page', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    return { ok: true, json: async () => Array(calls.length === 1 ? 11 : 10).fill({}) };
  });
  const first = await listRuns(0, 'success');
  assert.equal(first.rows.length, 10);
  assert.equal(first.more, true);
  assert.equal((await listRuns(1, 'success')).more, false);
  assert.deepEqual(calls, ['/api/history?limit=11&offset=0&status=success', '/api/history?limit=11&offset=10&status=success']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ingestKnowledge, searchKnowledge, deleteCollection } from '../js/api.js';
import { createRun, finish } from '../js/state.js';

test('knowledge ingestion and search use dedicated API routes', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options]);
    return { ok: true, json: async () => ({ total: 1 }) };
  });
  await ingestKnowledge('text', { text: '45 days', collection: 'demo' });
  const data = new FormData();
  data.append('file', new Blob(['45 days']), 'policy.txt');
  await ingestKnowledge('file', data);
  await searchKnowledge({ query: 'leave policy', top_k: 5, collection: 'demo' });
  await deleteCollection('demo & test');
  assert.equal(calls[0][0], '/rag/ingest/text');
  assert.deepEqual(JSON.parse(calls[0][1].body), { text: '45 days', collection: 'demo' });
  assert.equal(calls[1][1].body, data);
  assert.equal(calls[1][1].headers, undefined);
  assert.equal(calls[2][0], '/rag/search?query=leave+policy&top_k=5&collection=demo');
  assert.equal(calls[3][0], '/rag/collection?name=demo+%26+test');
  assert.equal(calls[3][1].method, 'DELETE');
});

test('final run retains citation sources and full cost', () => {
  const run = createRun('policy');
  const sources = [{ id: 'S1', text: '45 days', source: 'policy' }];
  finish(run, 'complete', { data: '45 days [S1]', meta: { sources, citation_ids: ['S1'], rag_status: 'retrieved', cost_estimate: 0.001 } });
  assert.deepEqual(run.sources, sources);
  assert.deepEqual(run.citationIds, ['S1']);
  assert.equal(run.cost, 0.001);
});

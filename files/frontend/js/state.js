export const stages = [
  { id: 'planner', name: 'Planner', icon: 'plan', role: 'Breaks it down' },
  { id: 'researcher', name: 'Researcher', icon: 'search', role: 'Gathers context' },
  { id: 'critic', name: 'Critic', icon: 'critic', role: 'Checks claims' },
  { id: 'cost_monitor', name: 'Cost Monitor', icon: 'cost', role: 'Estimates cost' },
  { id: 'router_node', name: 'Router', icon: 'router', role: 'Picks the path' },
  { id: 'executor', name: 'Executor', icon: 'exec', role: 'Writes the answer' },
];

export const names = new Map(stages.map(stage => [stage.id, stage.name]));
names.set('increment_retry', 'Retry');

// The workflow emits cumulative token counts. Only these four nodes use a
// model, so the parallel cost monitor does not change the previous snapshot.
const modelStages = new Set(['planner', 'researcher', 'critic', 'executor']);
function stageUsage(run, node, usage) {
  if (!modelStages.has(node) || !usage) return null;
  const previous = node === 'planner' ? { prompt: 0, completion: 0 }
    : run.events.findLast(e => modelStages.has(e.node))?.meta.tokens;
  const prompt = usage.prompt - previous?.prompt;
  const completion = usage.completion - previous?.completion;
  return [prompt, completion].every(n => Number.isFinite(n) && n >= 0) ? { prompt, completion } : null;
}

export function createRun(query = '') {
  return {
    query, phase: query ? 'running' : 'idle', started: performance.now(),
    elapsed: null, events: [], attempt: 1, latest: new Map(), answer: '',
    score: null, cost: null, usage: null, issue: '', sources: [], citationIds: [], ragStatus: null,
  };
}

// Only the graph's explicit retry node creates another attempt. Both parallel
// branches can arrive in either order, and the planner runs just once.
export function recordStage(run, message) {
  const { node, data, meta, timestamp } = message;
  if (run.phase !== 'running' || !names.has(node)) return null;
  const event = {
    node, attempt: run.attempt, output: typeof data === 'string' ? data : '',
    meta: meta ?? {}, timestamp, usage: meta?.usage ?? stageUsage(run, node, meta?.tokens),
  };
  run.events.push(event);
  run.latest.set(node, event);
  if (node === 'increment_retry') {
    run.attempt++;
    for (const stage of stages.slice(1)) run.latest.delete(stage.id);
    run.score = null;
    run.cost = null;
  }
  if (meta?.tokens) run.usage = meta.tokens;
  if (node === 'researcher') { run.sources = meta?.sources ?? []; run.ragStatus = meta?.rag_status; }
  if (node === 'critic') run.score = meta?.hallucination_score ?? null;
  if (node === 'cost_monitor') run.cost = meta?.cost_estimate ?? null;
  return event;
}

export function expected(run, node) {
  if (run.phase !== 'running' || run.latest.has(node)) return false;
  const seen = id => run.latest.has(id);
  switch (node) {
    case 'planner': return !run.events.length;
    case 'researcher': return seen('planner') || seen('increment_retry');
    case 'critic':
    case 'cost_monitor': return seen('researcher');
    case 'router_node': return seen('critic') && seen('cost_monitor');
    // Router sends no decision. Wait for an actual retry or executor event.
    default: return false;
  }
}

export function finish(run, phase, message = {}) {
  if (run.phase !== 'running') return;
  run.elapsed = performance.now() - run.started;
  run.phase = phase;
  if (phase === 'complete') {
    run.answer = message.data;
    run.score = message.meta?.hallucination_score ?? run.score;
    run.cost = message.meta?.cost_estimate ?? run.cost;
    run.usage = message.meta?.token_usage;
    run.sources = message.meta?.sources ?? run.sources;
    run.citationIds = message.meta?.citation_ids ?? [];
    run.ragStatus = message.meta?.rag_status ?? run.ragStatus;
  } else {
    run.issue = message.data;
  }
}

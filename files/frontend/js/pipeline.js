import { $, element, icon, openDetails } from './ui.js?v=20261226-2';
import { stages, expected, names } from './state.js?v=20261226-2';
import { appendSources } from './sources.js?v=20261226-2';
import { dollars, seconds, score, tokens } from './metrics.js?v=20261226-2';

const wide = matchMedia('(min-width: 64rem)');
const phone = matchMedia('(max-width: 43rem)');
const nodes = new Map();
let current;
let preferredView = null;
let collapsed = false;

const explanations = {
  planner: 'Turns the question into a sequence of research tasks.',
  researcher: 'Gathers context for the plan, including relevant documents when available.',
  critic: 'Reviews the research for unsupported claims. A lower risk score is better.',
  cost_monitor: 'Estimates cost using token counts available after research. It runs alongside the Critic.',
  router_node: 'Waits for both parallel checks. Routes the workflow to more research or to the Executor.',
  executor: 'Uses the research and critique to produce the final answer.',
};

function routeLabel(run, event) {
  const next = run.events[run.events.indexOf(event) + 1];
  if (next?.node === 'increment_retry') return 'Retry research';
  if (next?.node === 'executor') return 'Execute';
  return 'Checks joined';
}

export function eventSummary(run, event) {
  const { node, meta } = event;
  if (node === 'router_node') return routeLabel(run, event);
  if (node === 'increment_retry') return 'Attempt ' + (event.attempt + 1);
  if (node === 'cost_monitor') return dollars(meta.cost_estimate);
  if (node === 'critic') return score(meta.hallucination_score);
  return Number.isFinite(meta.latency_ms) ? seconds(meta.latency_ms) : 'Complete';
}

function inspectionContent(stage) {
  const body = [element('p', explanations[stage.id], 'description')];
  for (const event of current.events.filter(item => item.node === stage.id)) {
    const details = element('section', null, 'attempt');
    const values = ['Attempt ' + event.attempt, eventSummary(current, event)];
    if (['critic', 'cost_monitor'].includes(stage.id) && Number.isFinite(event.meta.latency_ms)) {
      values.push(seconds(event.meta.latency_ms));
    }
    if (event.usage) values.push(tokens(event.usage) + ' tokens');
    else if (tokens(event.meta.tokens) !== '—') values.push(tokens(event.meta.tokens) + ' cumulative tokens');
    details.append(element('h3', values.join(' · ')));
    if (event.usage) {
      details.append(element('small', event.usage.prompt.toLocaleString() + ' input · ' +
        event.usage.completion.toLocaleString() + ' output'));
    }
    const output = stage.id === 'router_node' ? routeLabel(current, event)
      : stage.id === 'executor' && current.answer ? current.answer : event.output;
    details.append(element('p', output || 'No output preview was provided.', 'preview'));
    if (stage.id === 'researcher') appendSources(details, event.meta.sources ?? [], null, event.meta.rag_status);
    body.push(details);
  }
  if (current.phase === 'running' && !current.latest.has(stage.id)) {
    body.push(element('p', expected(current, stage.id) ? 'Awaiting result…' : 'Waiting for this stage.', 'hint'));
  }
  return body;
}

function inspect(stage) {
  openDetails(stage.name, ...inspectionContent(stage));
  $('detail').dataset.agent = stage.id;
  $('dialog').addEventListener('close', () => { delete $('detail').dataset.agent; }, { once: true });
}

function buildStage(stage) {
  const li = element('li', null, 'stage');
  li.dataset.agent = stage.id;
  const button = element('button');
  button.type = 'button';
  const indicator = element('span', null, 'indicator');
  const value = element('span', stage.role, 'stage-value');
  button.append(icon(stage.icon), element('span', stage.name, 'stage-name'), indicator, value);
  button.onclick = () => inspect(stage);
  li.append(button);
  nodes.set(stage.id, { button, indicator, value });
  return li;
}

export function setupPipeline() {
  const flow = element('ol', null, 'flow');
  const parallel = element('li', null, 'parallel');
  const title = element('span', 'In parallel', 'parallel-title');
  title.prepend(icon('router'));
  const checks = element('ol');
  checks.append(buildStage(stages[2]), buildStage(stages[3]));
  parallel.append(title, checks);
  flow.append(buildStage(stages[0]), buildStage(stages[1]), parallel,
    buildStage(stages[4]), buildStage(stages[5]));
  const wires = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  wires.id = 'wires';
  wires.setAttribute('aria-hidden', 'true');
  const retry = element('span', null, 'retry');
  retry.id = 'retry';
  $('stages').append(wires, flow, retry);
  for (const view of ['map', 'list']) {
    $(view).onclick = () => {
      preferredView = view;
      layout();
    };
  }
  $('expand').onclick = () => {
    collapsed = !collapsed;
    layout();
  };
  new ResizeObserver(drawWires).observe(flow);
  wide.addEventListener('change', layout);
  phone.addEventListener('change', layout);
}

export function layout() {
  const expanded = $('viewer').contains($('pipeline'));
  const isMap = (wide.matches || expanded) && preferredView !== 'list';
  const canCollapse = phone.matches && current.phase === 'complete' && !expanded;
  $('pipeline').dataset.view = isMap ? 'map' : 'list';
  $('map').setAttribute('aria-pressed', String(isMap));
  $('list').setAttribute('aria-pressed', String(!isMap));
  $('expand').hidden = !canCollapse;
  $('expand').setAttribute('aria-expanded', String(!collapsed));
  $('stages').hidden = canCollapse && collapsed;
  $('pipelineTitle').textContent = current.phase === 'idle' ? 'How the pipeline works'
    : isMap ? 'Execution map' : 'Execution timeline';
  drawWires();
}

// Measure actual buttons rather than assuming a fixed label width or font size.
function drawWires() {
  if (!current || $('pipeline').dataset.view !== 'map') return;
  const vertical = !wide.matches;
  const svg = $('wires');
  const origin = svg.getBoundingClientRect();
  if (!origin.width) return;
  function point(id) {
    const r = nodes.get(id).button.getBoundingClientRect();
    return {
      left: r.left - origin.left, right: r.right - origin.left,
      x: r.left - origin.left + r.width / 2, y: r.top - origin.top + r.height / 2,
      top: r.top - origin.top, bottom: r.bottom - origin.top,
    };
  }
  const links = document.createDocumentFragment();
  function line(d, type) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', type);
    links.append(path);
    return path;
  }
  function pulse(d, style, delay = 0) {
    const pulse = line(d, 'particle ' + style);
    pulse.setAttribute('pathLength', '1');
    pulse.style.animationDelay = delay + 'ms';
  }
  for (const [from, to] of [
    ['planner', 'researcher'], ['researcher', 'critic'], ['researcher', 'cost_monitor'],
    ['critic', 'router_node'], ['cost_monitor', 'router_node'], ['router_node', 'executor'],
  ]) {
    const a = point(from), b = point(to);
    const active = expected(current, to) && current.latest.has(from);
    const type = current.latest.has(to) ? 'done' : active ? 'handoff' : '';
    const d = vertical ? connector(a.x, a.bottom, b.x, b.top, true)
      : connector(a.right, a.y, b.left, b.y, false);
    line(d + (vertical ? ' m-5 -7 l5 6 5 -6' : ' m-7 -5 l6 5 -6 5'), type);
    if (current.phase === 'idle') {
      const step = { planner: 0, researcher: 1, critic: 2, cost_monitor: 2, router_node: 3 }[from];
      pulse(d, 'preview-pulse', 400 + step * 550);
    } else if (active && !(from === 'planner' && current.attempt > 1)) {
      pulse(d, 'flow-pulse');
    } else if (to === 'executor' && current.latest.has(to)) {
      pulse(d, 'finish-pulse');
    }
  }
  if (current.attempt > 1) {
    const a = point('router_node'), b = point('researcher');
    const y = origin.height - 16, x = origin.width - 5;
    const d = vertical
      ? 'M' + a.right + ' ' + a.y + ' H' + (x - 10) + ' q10 0 10 -10 V' + (b.y + 10) +
        ' q0 -10 -10 -10 H' + (b.right + 2)
      : 'M' + a.x + ' ' + a.bottom + ' V' + (y - 18) + ' q0 18 -18 18 H' + (b.x + 18) +
        ' q-18 0 -18 -18 V' + (b.bottom + 2);
    line(d, 'return');
    if (expected(current, 'researcher')) pulse(d, 'flow-pulse retry-pulse');
    line(vertical ? 'M' + (b.right + 8) + ' ' + (b.y - 6) + ' l-6 6 6 6'
      : 'M' + (b.x - 6) + ' ' + (b.bottom + 8) + ' l6 -6 6 6', 'arrow');
  }
  svg.replaceChildren(links);
}

// Use the same rounded corner geometry in the horizontal and vertical maps.
function connector(x1, y1, x2, y2, vertical) {
  const [a, b, c, d] = vertical ? [y1, x1, y2, x2] : [x1, y1, x2, y2];
  const mid = (a + c) / 2;
  const radius = Math.min(14, (c - a) / 4, Math.abs(d - b) / 2);
  const turn = Math.sign(d - b) * radius;
  const xy = (along, across) => vertical ? across + ' ' + along : along + ' ' + across;
  let path = 'M' + xy(a, b);
  if (radius > 0.5) {
    path += ' L' + xy(mid - radius, b) + ' Q' + xy(mid, b) + ' ' + xy(mid, b + turn);
    path += ' L' + xy(mid, d - turn) + ' Q' + xy(mid, d) + ' ' + xy(mid + radius, d);
  }
  return path + ' L' + xy(c, d);
}

export function showPipeline(run) {
  if (current !== run) collapsed = false;
  if (run.phase === 'complete' && !$('stages').contains(document.activeElement)) collapsed = true;
  current = run;
  const inspected = stages.find(stage => stage.id === $('detail').dataset.agent);
  if ($('dialog').open && inspected) $('detail').replaceChildren(...inspectionContent(inspected));
  const idle = run.phase === 'idle';
  for (const stage of stages) {
    const { button, indicator, value } = nodes.get(stage.id);
    const event = run.latest.get(stage.id);
    const waiting = expected(run, stage.id);
    let text = idle ? stage.role : waiting ? 'Awaiting result' : run.phase === 'running' ? 'Waiting' : 'No result';
    if (event) {
      text = eventSummary(run, event);
      if (event.node === 'critic' && run.attempt > 1) {
        const scores = run.events.filter(item => item.node === 'critic').map(item => item.meta.hallucination_score);
        if (scores.every(Number.isFinite)) text = scores.join(' → ') + ' / 10';
      }
    }
    value.textContent = text;
    const state = event ? 'done' : waiting ? 'active' : 'pending';
    // Preserve existing icons so an unrelated branch doesn't replay checkmarks.
    if (button.dataset.state !== state) {
      button.dataset.state = state;
      indicator.replaceChildren();
      if (event || waiting) indicator.append(icon(event ? 'check' : 'loader'));
    }
    button.classList.toggle('revised', stage.id === 'critic' && !!event && run.attempt > 1);
    button.setAttribute('aria-label', [stage.name, event ? 'Complete' : '', text, 'Details'].filter(Boolean).join(', '));
  }
  $('retry').hidden = run.attempt === 1;
  $('retry').replaceChildren(icon('repeat'), (run.attempt - 1) + (run.attempt === 2 ? ' retry' : ' retries'));
  const [label, symbol] = {
    idle: ['', 'info'], running: ['Running', 'wave'], complete: ['Complete', 'check'],
    error: ['Interrupted', 'alert'], stopped: ['Disconnected', 'stop'],
  }[run.phase];
  $('phase').hidden = idle;
  $('phase').replaceChildren(icon(symbol), label);
  layout();
}

export function appendActivity(run, event) {
  // A Router completion has no payload. Fill in its decision only when the
  // next node confirms which path was taken.
  const previous = run.events.at(-2);
  if (previous?.node === 'router_node') {
    const last = $('events').lastElementChild;
    last.querySelector('summary span').textContent = routeLabel(run, previous);
  }
  const li = element('li');
  const row = element('details');
  const summary = element('summary');
  summary.append(icon('arrow'), element('strong', names.get(event.node)),
    element('small', 'Attempt ' + event.attempt), element('span', eventSummary(run, event)));
  row.append(summary, element('p', event.output || 'No preview available.', 'preview'));
  li.append(row);
  $('events').append(li);
  $('count').textContent = run.events.length;
  $('waiting').hidden = true;
}

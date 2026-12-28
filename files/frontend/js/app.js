import { $, announce, icon, setupUI } from './ui.js?v=20261226-2';
import { health, getRunOptions } from './api.js?v=20261226-2';
import { setupKnowledge } from './knowledge.js?v=20261226-2';
import { appendSources } from './sources.js?v=20261226-2';
import { setupHistory } from './history.js?v=20261226-2';
import { streamRun } from './stream.js?v=20261226-2';
import { createRun, finish, names, recordStage } from './state.js?v=20261226-2';
import { appendActivity, setupPipeline, showPipeline, layout } from './pipeline.js?v=20261226-2';
import { setupWorkspace } from './workspace.js?v=20261226-2';
import { setupAnalytics } from './analytics.js?v=20261226-2';
import { showMetrics, updateClock } from './metrics.js?v=20261226-2';
import { renderAnswer } from './answer.js?v=20261226-2';

let run = createRun();
let disconnect;
let clock;
let copyReset;
let readingActivity = false;

function showAnswer(visible, split = false) {
  $('output').dataset.split = String(split);
  $('split').setAttribute('aria-pressed', String(split));
  $('readFocus').hidden = $('split').hidden = !run.answer;
  $('answerView').setAttribute('aria-pressed', String(visible));
  $('activityView').setAttribute('aria-pressed', String(split || !visible));
  $('answerView').querySelector('span').textContent = visible || !run.answer ? 'Answer' : 'View answer';
  $('answer').hidden = $('copy').hidden = !visible;
  $('activity').hidden = visible && !split;
  $('copyHint').hidden = true;
}

function updateDraft() {
  const field = $('query');
  const changed = field.value.trim() !== run.query;
  const rerun = run.phase !== 'idle' && !changed;
  const label = rerun ? 'Run again' : 'Run task';
  if ($('submit').textContent !== label) {
    $('submit').replaceChildren(icon(rerun ? 'repeat' : 'run'), label);
  }
  if (!$('workspace').hidden) {
    field.style.height = 'auto';
    field.style.height = field.scrollHeight + 'px';
  }
  $('previousQuestion').hidden = !changed || !run.query;
  if (!$('previousQuestion').hidden) $('previousQuestion').textContent = 'Results for “' + run.query + '”';
}

function renderRun() {
  const idle = run.phase === 'idle';
  const active = run.phase === 'running';
  $('workspace').dataset.phase = run.phase;
  $('newRun').hidden = idle || active || $('workspace').hidden;
  $('query').readOnly = active;
  $('submit').disabled = active;
  $('settingsFields').disabled = active;
  $('stopControls').hidden = !active;
  $('results').hidden = idle;
  $('answerView').disabled = !run.answer;
  $('notice').hidden = !run.issue;
  $('notice').querySelector('span').textContent = run.issue;
  if (run.phase === 'error') $('notice').setAttribute('role', 'alert');
  else $('notice').removeAttribute('role');
  showPipeline(run);
  showMetrics(run);
  updateDraft();
}

function clearOutput() {
  clearTimeout(copyReset);
  $('copy').querySelector('svg').replaceWith(icon('copy'));
  $('copy').querySelector('span').textContent = 'Copy';
  $('query').removeAttribute('aria-invalid');
  $('validation').textContent = '';
  $('events').replaceChildren();
  $('answer').replaceChildren();
  $('count').textContent = '0';
  $('waiting').hidden = false;
  $('waiting').textContent = 'Waiting for the first result…';
  readingActivity = false;
  showAnswer(false);
}

function newRun(question = '', options = {}) {
  if (run.phase === 'running') return false;
  $('dialog').close();
  run = createRun();
  $('query').value = question;
  if (Object.keys(options).length) settingsChanged = true;
  setOptions(options);
  clearOutput();
  if ($('workspace').hidden) location.hash = 'workspace';
  renderRun();
  requestAnimationFrame(() => {
    updateDraft();
    $('query').focus();
  });
  return true;
}

function endRun(phase, message) {
  clearInterval(clock);
  finish(run, phase, message);
  analytics.record(run);
  const preserve = readingActivity || $('dialog').open || $('activity').contains(document.activeElement);
  if (run.answer) {
    renderAnswer($('answer'), run.answer);
    appendSources($('answer'), run.sources, run.citationIds, run.ragStatus);
    showAnswer(!preserve);
    announce('Answer ready. ' + (preserve ? 'Choose View answer to read it.' : ''));
  } else {
    $('waiting').textContent = 'No agent results were received.';
    if (phase === 'stopped') announce(run.issue);
  }
  renderRun();
}

function submit(event) {
  event.preventDefault();
  if (run.phase === 'running') return;
  const query = $('query').value.trim();
  // The SSE endpoint accepts only a GET. Keep its request line below the
  // default Nginx buffer limit even for percent-encoded non-ASCII text.
  const options = readOptions();
  if (!$('runThreshold').checkValidity() || !$('runRetries').checkValidity()) {
    $('runOptions').open = true;
    $('validation').textContent = 'Use a threshold from 1 to 10 and a retry limit from 0 to 3.';
    return;
  }
  const tooLong = new URLSearchParams({ query, ...options }).toString().length > 7900;
  if (!query || tooLong) {
    $('query').setAttribute('aria-invalid', 'true');
    $('validation').textContent = tooLong
      ? 'This question is too long for the streaming endpoint. Shorten it and try again.'
      : 'Enter a question or choose an example.';
    $('query').focus();
    return;
  }
  run = createRun(query);
  run.options = options;
  const ownRun = run;
  $('query').value = query;
  clearOutput();
  renderRun();
  $('query').focus({ preventScroll: true });
  announce('Run started. Waiting for the Planner.');
  clock = setInterval(() => {
    updateClock(run);
    if (!run.events.length && performance.now() - run.started > 10000) {
      $('waiting').textContent = 'Still waiting for the first result. Initial setup may take a little longer.';
    }
  }, 250);
  disconnect = streamRun(query, message => {
    if (ownRun !== run) return;
    if (message.event === 'start') { run.id = message.run_id; return; }
    const event = recordStage(run, message);
    if (!event) return;
    appendActivity(run, event);
    showPipeline(run);
    showMetrics(run);
    announce(event.node === 'increment_retry'
      ? 'Retrying research. Attempt ' + run.attempt + '.'
      : names.get(event.node) + ' complete.');
  }, (phase, result) => {
    if (ownRun === run) endRun(phase, result);
  }, options);
}

async function copyAnswer() {
  const owner = run;
  clearTimeout(copyReset);
  try {
    await navigator.clipboard.writeText($('answer').innerText);
    if (owner !== run) return;
    $('copy').querySelector('span').textContent = 'Copied';
    $('copy').querySelector('svg').replaceWith(icon('check'));
    $('copyHint').hidden = true;
    announce('Answer copied.');
    copyReset = setTimeout(() => {
      $('copy').querySelector('span').textContent = 'Copy';
      $('copy').querySelector('svg').replaceWith(icon('copy'));
    }, 2000);
  } catch {
    if (owner !== run) return;
    const message = 'Copy unavailable. Select the answer and use your device’s Copy command.';
    $('copyHint').textContent = message;
    $('copyHint').hidden = false;
    announce(message);
    window.getSelection()?.selectAllChildren($('answer'));
  }
}

async function checkHealth() {
  if ($('health').disabled) return;
  $('health').disabled = true;
  let ok = false;
  try {
    ok = (await health())?.status === 'ok';
  } catch {
    // Health checks are independent of the workflow. Leave Run available.
  }
  const label = ok ? 'API online' : 'API unavailable';
  $('health').dataset.ok = String(ok);
  $('healthLabel').textContent = label;
  $('health').setAttribute('aria-label', label + '. Check again');
  $('health').disabled = false;
}

setupUI();
setupPipeline();
setupWorkspace(layout);
const saved = setupHistory(newRun);
const analytics = setupAnalytics();
const knowledge = setupKnowledge(newRun);

function readOptions() {
  const options = { rag_enabled: $('ragEnabled').checked,
    hallucination_threshold: Number($('runThreshold').value),
    max_retry_loops: Number($('runRetries').value) };
  const collection = $('runCollection').value.trim();
  if (collection) options.rag_collection = collection;
  return options;
}

function setOptions(options) {
  if ('rag_enabled' in options) $('ragEnabled').checked = options.rag_enabled;
  if ('rag_collection' in options) $('runCollection').value = options.rag_collection;
  if ('hallucination_threshold' in options) $('runThreshold').value = options.hallucination_threshold;
  if ('max_retry_loops' in options) $('runRetries').value = options.max_retry_loops;
}
let settingsChanged = false;
$('settingsFields').oninput = () => { settingsChanged = true; };
getRunOptions().then(options => {
  if (!settingsChanged && run.phase === 'idle') setOptions(options);
  $('modelLabel').textContent = 'Model: ' + options.model;
}).catch(() => {});


function navigate() {
  const pages = { workspace: 'Workspace', saved: 'Saved runs', analytics: 'Analytics', knowledge: 'Knowledge Base' };
  const hash = location.hash.slice(1);
  const page = Object.hasOwn(pages, hash) ? hash : 'workspace';
  $('dialog').close();
  $('viewer').close();
  for (const name of Object.keys(pages)) {
    $(name).hidden = name !== page;
    if (name === page) $(name + 'Link').setAttribute('aria-current', 'page');
    else $(name + 'Link').removeAttribute('aria-current');
  }
  $('newRun').hidden = page !== 'workspace' || ['idle', 'running'].includes(run.phase);
  document.title = pages[page] + ' · Sourcewright';
  if (page === 'saved') saved.load();
  else saved.stop();
  if (page === 'analytics') analytics.load();
  else analytics.stop();
  if (page === 'knowledge' || page === 'workspace') knowledge.load();
  if (page === 'workspace') {
    updateDraft();
    layout();
  }
  window.scrollTo(0, 0);
}

$('composer').onsubmit = submit;
$('query').oninput = () => {
  $('query').removeAttribute('aria-invalid');
  $('validation').textContent = '';
  updateDraft();
};
$('query').onkeydown = event => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    if (!event.repeat) $('composer').requestSubmit();
  }
};
if (/Mac|iPhone|iPad/.test(navigator.platform)) $('shortcut').textContent = 'Cmd + Enter';
for (const button of document.querySelectorAll('[data-prompt]')) {
  button.onclick = () => {
    $('query').value = button.dataset.prompt;
    $('query').oninput();
    $('query').focus();
  };
}
$('newRun').onclick = () => newRun();
$('stop').onclick = () => {
  if (run.phase !== 'running') return;
  disconnect();
  endRun('stopped', { data: 'You stopped viewing. Completed stages remain in Saved runs.' });
  $('query').focus();
};
$('answerView').onclick = () => showAnswer(true);
$('split').onclick = () => showAnswer(true, $('output').dataset.split !== 'true');
$('activityView').onclick = () => { readingActivity = true; showAnswer(false); };
$('activity').addEventListener('focusin', () => { readingActivity = true; });
$('activity').addEventListener('click', () => { readingActivity = true; });
$('activity').addEventListener('scroll', () => { readingActivity = true; });
$('copy').onclick = copyAnswer;
$('health').onclick = checkHealth;
window.addEventListener('hashchange', () => {
  navigate();
  if (document.activeElement !== $('query')) $('main').focus({ preventScroll: true });
});
window.addEventListener('resize', updateDraft);
window.addEventListener('pagehide', () => {
  saved.stop();
  analytics.stop();
  if (run.phase === 'running') {
    disconnect();
    endRun('stopped', { data: 'Live updates stopped when you left the page. Completed stages remain in Saved runs.' });
  }
});
window.addEventListener('pageshow', event => {
  if (event.persisted) navigate();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkHealth(); });
setInterval(() => { if (!document.hidden) checkHealth(); }, 60000);
renderRun();
navigate();
document.fonts?.ready.then(updateDraft);
checkHealth();

import { $, element } from './ui.js?v=20261226-2';

export const seconds = ms => Number.isFinite(ms) ? (ms / 1000).toFixed(2) + ' s' : '—';
export const dollars = value => Number.isFinite(value)
  ? value.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 5, maximumFractionDigits: 8 })
  : '—';
export const count = n => Number.isFinite(n) ? n.toLocaleString() : '—';
export const score = n => Number.isFinite(n) ? n + ' / 10' : '—';
export const tokens = usage => Number.isFinite(usage?.prompt) && Number.isFinite(usage?.completion)
  ? count(usage.prompt + usage.completion) : '—';

export function updateClock(run) {
  const elapsed = seconds(run.elapsed ?? performance.now() - run.started);
  $('timer').textContent = run.phase === 'running' ? elapsed : '';
  $('duration').textContent = run.phase === 'idle' ? '—' : elapsed;
}

export function showMetrics(run) {
  updateClock(run);
  $('tokens').textContent = tokens(run.usage);
  $('cost').textContent = dollars(run.cost);
  $('costLabel').textContent = run.phase === 'complete' ? 'Final estimate' : 'Partial estimate';
  const value = run.score;
  $('risk').textContent = score(value);
  $('scale').replaceChildren();
  $('risk').parentElement.dataset.tone = !Number.isFinite(value) ? '' :
    value <= 3 ? 'low' : value <= 6 ? 'medium' : 'high';
  if (!Number.isFinite(value)) return;
  for (let i = 1; i <= 10; i++) {
    $('scale').append(element('span', '', i <= value ? 'filled' : ''));
  }
}

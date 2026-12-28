import { $, icon } from './ui.js?v=20261226-2';

function themeControls() {
  const root = document.documentElement;
  function label() {
    const light = root.dataset.theme === 'light';
    const title = light ? 'Switch to dark mode' : 'Switch to light mode';
    $('theme').title = title;
    $('theme').setAttribute('aria-label', title);
    $('theme').replaceChildren(icon(light ? 'moon' : 'sun'));
    document.querySelector('meta[name="theme-color"]').content = light ? '#f3f7fb' : '#090f1f';
  }
  label();
  $('theme').onclick = () => {
    root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    try {
      localStorage.setItem('multiagent-theme', root.dataset.theme);
    } catch { /* Keep the choice for this page only. */ }
    label();
  };
}

function reflections() {
  const enable = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  let frame = 0;
  let active;
  function clear() {
    cancelAnimationFrame(frame);
    active?.classList.remove('lit');
    active = null;
  }
  document.addEventListener('pointermove', event => {
    if (!enable.matches || event.pointerType === 'touch') return;
    const card = event.target.closest('.input-box, .stage button, .examples button, .chart-card, .metrics');
    if (card !== active) clear();
    if (!card) return;
    active = card;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--x', Math.round(event.clientX - rect.left) + 'px');
      card.style.setProperty('--y', Math.round(event.clientY - rect.top) + 'px');
      card.classList.add('lit');
    });
  }, { passive: true });
  document.addEventListener('pointerleave', clear);
  window.addEventListener('blur', clear);
  enable.addEventListener('change', clear);
}

export function setupWorkspace(onLayout) {
  themeControls();
  reflections();
  const viewer = $('viewer');
  function bind(trigger, panel, title) {
    trigger.onclick = () => {
      const parent = panel.parentNode;
      const next = panel.nextSibling;
      $('viewerTitle').textContent = title;
      // Move the original element so live events, selections and listeners survive.
      viewer.append(panel);
      viewer.addEventListener('close', () => {
        parent.insertBefore(panel, next);
        onLayout();
        if (!parent.closest('[hidden]')) trigger.focus({ preventScroll: true });
      }, { once: true });
      viewer.showModal();
      onLayout();
      viewer.scrollTop = 0;
    };
  }
  bind($('graphFocus'), $('pipeline'), 'Pipeline');
  bind($('readFocus'), $('output'), 'Run output');
  $('exitViewer').onclick = () => viewer.close();
}

export const $ = id => document.getElementById(id);

export function element(tag, text, className) {
  const result = document.createElement(tag);
  if (text != null) result.textContent = text;
  if (className) result.className = className;
  return result;
}

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', 'assets/icons/sprite.svg#' + name);
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

export function announce(text) {
  $('announcement').textContent = text;
}

export function openDetails(title, ...content) {
  $('dialogTitle').textContent = title;
  $('detail').replaceChildren(...content);
  $('dialog').showModal();
}

const help = {
  session: ['Saved automatically', 'Completed stages and final answers are saved on the server. Open Saved runs to inspect them.'],
  cost: ['Cost estimate', 'During research the estimate covers work reported so far. The final estimate includes reported usage from all model stages. Actual provider billing may differ.'],
  risk: ['Critic risk', 'The Critic scores the research from 1 to 10. Lower scores indicate fewer suspected hallucinations. This is a model assessment, not a guarantee of accuracy.'],
};

export function setupUI() {
  for (const placeholder of document.querySelectorAll('[data-icon]')) {
    placeholder.replaceWith(icon(placeholder.dataset.icon));
  }
  for (const button of document.querySelectorAll('[data-info]')) {
    button.onclick = () => {
      const [title, description] = help[button.dataset.info];
      openDetails(title, element('p', description));
    };
  }
  $('close').onclick = () => $('dialog').close();
  $('dialog').onclick = event => {
    if (event.target !== $('dialog')) return;
    const box = event.target.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) event.target.close();
  };
}

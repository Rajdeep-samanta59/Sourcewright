import { element } from './ui.js?v=20261226-2';

const notices = {
  disabled: 'RAG is disabled for this run.',
  empty: 'No knowledge base passages were returned. The answer may use general knowledge.',
  unavailable: 'Knowledge retrieval was unavailable. The answer may use general knowledge.',
};

export function sourceCard(source, label) {
  const card = element('section', null, 'source-card');
  card.tabIndex = -1;
  card.append(element('h3', label + ' · ' + source.source));
  const metadata = [source.page != null ? 'Page ' + source.page : '',
    Number.isFinite(source.score) ? 'Relevance ' + source.score : '',
    source.chunk_index != null ? 'Chunk ' + source.chunk_index : ''].filter(Boolean);
  if (metadata.length) card.append(element('small', metadata.join(' · ')));
  card.append(element('p', source.text));
  return card;
}

export function appendSources(container, sources = [], citationIds = null, status) {
  if (!status && !sources.length) return;
  const panel = element('section', null, 'sources-panel');
  const cards = new Map();
  panel.append(element('h3', 'Knowledge sources'));
  const cited = new Set(citationIds ?? []);
  if (notices[status]) panel.append(element('p', notices[status], 'hint'));
  else if (citationIds !== null && !cited.size) panel.append(element('p', 'Retrieved passages are shown below. No sources were cited in the answer.', 'hint'));
  for (const source of sources) {
    const card = sourceCard(source, source.id + (cited.has(source.id) ? ' · Cited' : ''));
    cards.set(source.id, card);
    panel.append(card);
  }
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (node.parentElement.closest('pre, code, a, button')) continue;
    if (!/\[S\d+\]/.test(node.data)) continue;
    const parts = node.data.split(/(\[S\d+\])/g);
    node.replaceWith(...parts.map(part => {
      const id = part.slice(1, -1);
      if (!cited.has(id) || !cards.has(id)) return document.createTextNode(part);
      const button = element('button', part, 'citation-link');
      button.type = 'button';
      button.onclick = () => { cards.get(id).focus(); cards.get(id).scrollIntoView({ block: 'nearest' }); };
      return button;
    }));
  }
  container.append(panel);
}

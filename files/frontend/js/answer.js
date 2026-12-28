import { element } from './ui.js?v=20261226-2';
import Prism from '../vendor/prism.js';

// Create explicit DOM nodes throughout. Neither model HTML nor highlighted
// source is interpreted as markup. Remote images never load automatically.
function inline(container, text, depth = 0) {
  if (depth >= 4) {
    container.append(text);
    return;
  }
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/gi;
  for (const [index, part] of text.split(pattern).entries()) {
    if (index % 2 === 0) {
      if (part) container.append(part);
      continue;
    }
    if (part.startsWith('`')) {
      container.append(element('code', part.slice(1, -1)));
    } else if (part.startsWith('[')) {
      const end = part.indexOf('](');
      const link = element('a', part.slice(1, end));
      link.href = part.slice(end + 2, -1);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      container.append(link);
    } else {
      const italic = part.startsWith('*') && !part.startsWith('**');
      const tag = element(italic ? 'em' : part.startsWith('~') ? 'del' : 'strong');
      inline(tag, italic ? part.slice(1, -1) : part.slice(2, -2), depth + 1);
      container.append(tag);
    }
  }
}

function highlight(parent, token) {
  if (typeof token === 'string') {
    parent.append(token);
  } else if (Array.isArray(token)) {
    for (const item of token) highlight(parent, item);
  } else {
    const span = element('span', null, 'token ' + token.type);
    highlight(span, token.content);
    parent.append(span);
  }
}

function codeBlock(lines, language) {
  const frame = element('div', null, 'code-frame');
  const pre = element('pre');
  const code = element('code');
  const source = lines.join('\n');
  const lang = language === 'c++' ? 'cpp' : language;
  const grammar = Object.hasOwn(Prism.languages, lang) && Prism.languages[lang];
  if (grammar && typeof grammar === 'object' && source.length < 40000) {
    try {
      highlight(code, Prism.tokenize(source, grammar));
    } catch {
      code.textContent = source;
    }
  } else {
    code.textContent = source;
  }
  pre.append(code);
  frame.append(element('div', language || 'Code', 'code-label'), pre);
  return frame;
}

function cells(line) {
  return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(value => value.trim().replaceAll('\\|', '|'));
}

function tableBlock(lines, start) {
  const area = element('div', null, 'answer-table');
  area.tabIndex = 0;
  area.setAttribute('role', 'region');
  area.setAttribute('aria-label', 'Answer table');
  const table = element('table');
  const head = element('thead');
  const body = element('tbody');
  area.append(table);
  table.append(head, body);
  function row(line, header) {
    const tr = element('tr');
    for (const text of cells(line)) {
      const cell = element(header ? 'th' : 'td');
      if (header) cell.scope = 'col';
      inline(cell, text);
      tr.append(cell);
    }
    (header ? head : body).append(tr);
  }
  row(lines[start], true);
  let end = start + 2;
  while (end < lines.length && lines[end].includes('|') && !lines[end].startsWith('```')) {
    row(lines[end++], false);
  }
  return { area, end };
}

export function renderAnswer(container, text) {
  const fragment = document.createDocumentFragment();
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  const lists = [];
  let paragraph;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.+)/);
    if (item) {
      paragraph = null;
      const indent = item[1].length;
      const tag = /^\d/.test(item[2]) ? 'ol' : 'ul';
      while (lists.length && lists.at(-1).indent > indent) lists.pop();
      if (lists.at(-1)?.indent === indent && lists.at(-1).tag !== tag) lists.pop();
      if (lists.at(-1)?.indent !== indent) {
        const list = element(tag);
        if (tag === 'ol') list.start = parseInt(item[2], 10);
        (lists.at(-1)?.list.lastElementChild || fragment).append(list);
        lists.push({ indent, list, tag });
      }
      const li = element('li');
      inline(li, item[3]);
      lists.at(-1).list.append(li);
      continue;
    }
    lists.length = 0;
    const previous = paragraph;
    paragraph = null;
    if (!line.trim()) continue;
    const fence = line.match(/^\s*(`{3,}|~{3,})\s*([\w+.#-]*)/);
    const heading = line.match(/^(#{1,6})\s+(.+)/);
    if (fence) {
      const code = [];
      while (++i < lines.length && !lines[i].trimStart().startsWith(fence[1])) code.push(lines[i]);
      fragment.append(codeBlock(code, fence[2].toLowerCase()));
    } else if (heading) {
      const title = element('h' + Math.min(heading[1].length + 1, 4));
      inline(title, heading[2]);
      fragment.append(title);
    } else if (line.includes('|') && lines[i + 1]?.includes('|') &&
               cells(lines[i + 1]).every(cell => /^:?-{3,}:?$/.test(cell))) {
      const { area, end } = tableBlock(lines, i);
      fragment.append(area);
      i = end - 1;
    } else if (/^\s*(---+|___+|\*\*\*+)\s*$/.test(line)) {
      fragment.append(element('hr'));
    } else {
      const tag = line.startsWith('>') ? 'blockquote' : 'p';
      if (previous?.localName === tag) {
        paragraph = previous;
        paragraph.append(element('br'));
      } else {
        paragraph = element(tag);
        fragment.append(paragraph);
      }
      inline(paragraph, line.replace(/^>\s?/, ''));
    }
  }
  container.replaceChildren(fragment);
}

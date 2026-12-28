import { $, element } from './ui.js?v=20261226-2';
import { getCollections, ingestKnowledge, searchKnowledge, deleteCollection } from './api.js?v=20261226-2';
import { sourceCard } from './sources.js?v=20261226-2';

const demoCollection = 'portfolio_demo';
const demo = [
  ['How many paid leave days does RajTech offer?', '45 days', 'RajTech provides employees 45 days of paid leave annually.'],
  ['How long does expense approval take at RajTech?', '7 business days', 'RajTech expense approval takes 7 business days.'],
  ['How long is employee onboarding training at RajTech?', '3 days', 'RajTech employee onboarding training lasts 3 days.'],
];

function feedback(id, message = '', tone = '') {
  $(id).textContent = message;
  $(id).dataset.tone = tone;
}

export function setupKnowledge(reuse) {
  let mode = 'text';
  let writing = false;
  let listRequest;
  let searchRequest;
  const modes = ['text', 'url', 'file'];

  function selectMode(next) {
    if (writing) return;
    mode = next;
    for (const name of modes) {
      const title = name[0].toUpperCase() + name.slice(1);
      $('kb' + title + 'Mode').setAttribute('aria-pressed', String(name === mode));
      const fields = $('kb' + title + 'Fields');
      fields.hidden = name !== mode;
      for (const field of fields.querySelectorAll('input, textarea')) field.disabled = name !== mode;
    }
    feedback('ingestFeedback');
  }
  for (const name of modes) {
    const title = name[0].toUpperCase() + name.slice(1);
    $('kb' + title + 'Mode').onclick = () => selectMode(name);
  }

  selectMode('text');

  function collectionRow(col) {
    const row = element('div', null, 'kb-collection');
    const info = element('div');
    info.append(element('h3', col.name), element('small',
      (col.vectors_count ?? 'Unknown') + ' vectors · ' + col.status));
    const actions = element('div', null, 'kb-actions');
    const search = element('button', 'Search', 'outline');
    search.onclick = () => { $('kbSearchCollection').value = col.name; $('kbQuery').focus(); };
    const remove = element('button', 'Delete', 'outline kb-danger');
    remove.onclick = async () => {
      if (writing || !window.confirm('Delete collection "' + col.name + '" and all its stored chunks?')) return;
      setWriting(true);
      try {
        await deleteCollection(col.name);
        feedback('collectionFeedback', 'Deleted ' + col.name + '.', 'success');
        await load();
      } catch (error) { feedback('collectionFeedback', error.message, 'error'); }
      finally { setWriting(false); }
    };
    actions.append(search, remove);
    row.append(info, actions);
    return row;
  }

  async function load() {
    listRequest?.abort();
    const controller = new AbortController();
    listRequest = controller;
    try {
      const data = await getCollections(controller.signal);
      if (controller.signal.aborted) return;
      $('kbDefault').textContent = 'Default collection: ' + data.default_collection;
      const names = new Set([data.default_collection, ...data.collections.map(col => col.name)]);
      $('collectionNames').replaceChildren(...[...names].filter(Boolean).map(name => {
        const option = element('option');
        option.value = name;
        return option;
      }));
      $('kbCollections').replaceChildren(...(data.collections.length ? data.collections.map(collectionRow)
        : [element('p', 'No collections yet. Ingest text or a file to create one.', 'empty')]));
    } catch (error) {
      if (!controller.signal.aborted) $('kbCollections').replaceChildren(element('p', error.message, 'hint'));
    }
  }

  $('kbRefresh').onclick = load;

  function setWriting(value) {
    writing = value;
    $('ingestFields').disabled = $('ingestSubmit').disabled = $('demoLoad').disabled = value;
    for (const name of modes) $('kb' + name[0].toUpperCase() + name.slice(1) + 'Mode').disabled = value;
    for (const button of $('kbCollections').querySelectorAll('.kb-danger')) button.disabled = value;
  }

  $('ingestForm').onsubmit = async event => {
    event.preventDefault();
    if (writing) return;
    const collection = $('kbCollection').value.trim();
    let payload;
    if (mode === 'text') {
      const text = $('kbText').value.trim();
      if (!text) return feedback('ingestFeedback', 'Enter some text.', 'error');
      payload = { text, source: $('kbSource').value.trim() || 'manual' };
    } else if (mode === 'url') {
      const url = $('kbUrl').value.trim();
      if (!/^https?:\/\//i.test(url)) return feedback('ingestFeedback', 'Enter an HTTP or HTTPS URL.', 'error');
      payload = { url };
    } else {
      const file = $('kbFile').files[0];
      if (!file) return feedback('ingestFeedback', 'Choose a document.', 'error');
      if (file.size > 5 * 1024 * 1024) return feedback('ingestFeedback', 'Maximum file size is 5 MB.', 'error');
      payload = new FormData();
      payload.append('file', file);
    }
    if (collection) {
      if (mode === 'file') payload.append('collection', collection);
      else payload.collection = collection;
    }
    setWriting(true);
    feedback('ingestFeedback', 'Ingesting… initial model loading may take a minute.');
    try {
      const data = await ingestKnowledge(mode, payload);
      feedback('ingestFeedback', data.vectors_added + ' chunks ingested into ' + data.collection + '.', 'success');
      $('kbSearchCollection').value = data.collection;
      await load();
    } catch (error) { feedback('ingestFeedback', error.message, 'error'); }
    finally { setWriting(false); }
  };

  $('kbSearchForm').onsubmit = async event => {
    event.preventDefault();
    searchRequest?.abort();
    const controller = new AbortController();
    searchRequest = controller;
    const query = $('kbQuery').value.trim();
    if (!query) return feedback('searchFeedback', 'Enter a query.', 'error');
    const params = { query, top_k: $('kbTopK').value };
    if ($('kbSearchCollection').value.trim()) params.collection = $('kbSearchCollection').value.trim();
    $('kbResults').replaceChildren();
    feedback('searchFeedback', 'Searching…');
    $('kbSearchSubmit').disabled = true;
    try {
      const data = await searchKnowledge(params, controller.signal);
      if (controller.signal.aborted) return;
      $('kbResults').replaceChildren(...data.results.map((source, i) => sourceCard(source, 'Result ' + (i + 1))));
      feedback('searchFeedback', data.total ? data.total + ' matching chunks.' : 'No matching chunks.');
    } catch (error) {
      if (!controller.signal.aborted) feedback('searchFeedback', error.message, 'error');
    } finally {
      if (!controller.signal.aborted) $('kbSearchSubmit').disabled = false;
    }
  };

  $('demoLoad').onclick = async () => {
    if (writing) return;
    setWriting(true);
    feedback('demoFeedback', 'Loading demo data…');
    try {
      await ingestKnowledge('text', { text: demo.map(item => item[2]).join('\n\n'), source: 'RajTech fictional policy', collection: demoCollection });
      feedback('demoFeedback', 'Demo collection ready.', 'success');
      $('kbSearchCollection').value = demoCollection;
      await load();
    } catch (error) { feedback('demoFeedback', error.message, 'error'); }
    finally { setWriting(false); }
  };
  for (const [question, expected] of demo) {
    const card = element('div', null, 'demo-case');
    const button = element('button', 'Use question', 'outline');
    button.onclick = () => {
      if (!reuse(question, { rag_enabled: true, rag_collection: demoCollection }))
        feedback('demoFeedback', 'Stop viewing or finish your current run first.', 'error');
    };
    card.append(element('p', question), element('small', 'Expected: ' + expected), button);
    $('demoCases').append(card);
  }
  return { load };
}

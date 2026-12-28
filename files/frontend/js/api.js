async function request(path, signal, { timeoutMs = 12000, ...options } = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timeout = setTimeout(cancel, timeoutMs);
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const response = await fetch(path, { ...options, signal: controller.signal, cache: 'no-store' });
    if (!response.ok) {
      let detail;
      try { detail = (await response.json()).detail; } catch {}
      throw new Error(typeof detail === 'string' ? detail : 'Request failed (' + response.status + ')');
    }
    return await response.json();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}

export const health = () => request('/health');
export const getStats = signal => request('/api/history/stats', signal);
export const getDetail = (id, signal) => request('/api/history/' + encodeURIComponent(id), signal);
export const pageSize = 10;

export async function listRuns(page, status, signal) {
  // Ask for one extra row so a full last page doesn't offer an empty next page.
  const params = new URLSearchParams({ limit: pageSize + 1, offset: page * pageSize });
  if (status) params.set('status', status);
  const rows = await request('/api/history?' + params, signal);
  if (!Array.isArray(rows)) throw new Error('Invalid history response');
  return { rows: rows.slice(0, pageSize), more: rows.length > pageSize };
}


export const getRunOptions = () => request('/api/run/options');
export const getCollections = signal => request('/rag/collections', signal, { timeoutMs: 300000 });
export function ingestKnowledge(mode, payload) {
  const options = { method: 'POST', timeoutMs: 300000 };
  if (mode === 'file') options.body = payload;
  else {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(payload);
  }
  return request('/rag/ingest/' + mode, undefined, options);
}
export const searchKnowledge = (params, signal) =>
  request('/rag/search?' + new URLSearchParams(params), signal, { timeoutMs: 300000 });
export const deleteCollection = name =>
  request('/rag/collection?' + new URLSearchParams({ name }), undefined, { method: 'DELETE', timeoutMs: 300000 });

// Connecting starts a new workflow. Never let EventSource retry by itself.
export function streamRun(query, onStage, onEnd, options = {}) {
  let source;
  let closed = false;
  function close() {
    closed = true;
    source?.close();
  }
  function end(phase, message) {
    if (closed) return;
    close();
    onEnd(phase, message);
  }
  const fail = data => end('error', { data });

  try {
    source = new EventSource('/stream?' + new URLSearchParams({ query, ...options }));
  } catch {
    fail('Could not start a live connection. Check your connection and try again.');
    return close;
  }

  source.onerror = () => fail('Connection lost. Completed stages may be available in Saved runs. Run again to start a new one.');
  source.onmessage = ({ data }) => {
    if (closed) return;
    if (data === '[DONE]') {
      fail('The stream ended before an answer arrived. Review the activity or run again.');
      return;
    }
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      fail('Could not read a response from the server. Your question is still available.');
      return;
    }
    switch (event?.event) {
      case 'start':
        onStage(event);
        break;
      case 'agent_complete':
        if (typeof event.node !== 'string') fail('An agent result was incomplete. Try running again.');
        else onStage(event);
        break;
      case 'final':
        if (typeof event.data === 'string' && event.data.trim()) end('complete', event);
        else fail('The run finished without an answer. Try rephrasing the question.');
        break;
      case 'error':
        fail(typeof event.data === 'string' && event.data.trim()
          ? event.data + ' Review the activity before running again.'
          : 'The workflow failed. Review the activity or run again.');
        break;
    }
  };
  return close;
}

// Load the preferred palette before the first paint.
try {
  if (localStorage.getItem('multiagent-theme') === 'light') {
    document.documentElement.dataset.theme = 'light';
  }
} catch {
  // Theme switching also works without browser storage.
}

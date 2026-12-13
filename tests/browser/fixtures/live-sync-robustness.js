// One tab of a live sync session in real Chromium: the test edits this page
// (real typing, real focus and form state), then a peer's page arrives as a
// frame and merges in. Each scenario loads this page in a fresh frame.
window.lsr = (async () => {
  window.clayEditMode = true;
  const saved = [];
  const warns = [];
  const response = (body) => Promise.resolve(new Response(JSON.stringify(body), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  }));
  window.fetch = (input, options = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const method = (options.method || 'GET').toUpperCase();
    if (url.pathname === '/_/meta') return response({ spec: 1, extensions: ['sync', 'conditional'], document: { etag: 'E0' } });
    if (method === 'POST' && url.pathname === '/_/save') {
      saved.push(String(options.body || ''));
      return response({ msg: 'Saved' });
    }
    if (method === 'POST' && url.pathname === '/_/sync') return response({ success: true });
    return Promise.reject(new Error('Unexpected fixture request: ' + method + ' ' + url.href));
  };
  window.EventSource = class extends EventTarget {
    constructor(url) { super(); this.url = url; this.readyState = 0; }
    close() { this.readyState = 2; }
  };
  const warn = console.warn;
  console.warn = (...args) => { warns.push(args.join(' ')); warn(...args); };
  const live = await import('/src/sync/live-sync.js');
  const { conflicts, liveSync } = live;
  liveSync.stop();
  await import('/src/core/admin-attrs.js');
  await import('/src/core/admin-contenteditable.js');
  await import('/src/core/persist.js');
  const snapshot = await import('/src/core/snapshot.js');
  const gate = await import('/src/lib/dirty-gate.js');
  const save = await import('/src/core/save.js');
  const etag = await import('/src/core/etag.js');
  await etag.seedEtag();
  etag.recordEtag('E0');
  document.documentElement.removeAttribute('autosave');
  document.documentElement.setAttribute('savestatus', 'saved');
  const frameOf = () => snapshot.serializeForSync(snapshot.captureSnapshot({ flushUndo: false }));
  let sync;
  let seq = 4;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    saved,
    warns,
    conflicts: () => conflicts.list(),
    dirty: () => gate.pageMaybeDirty(),
    async setup(body) {
      sync = new live.LiveSync();
      sync.lane = 'live';
      sync._requestFrame = () => null;
      document.body.innerHTML = body;
      const { forComparison, forDirty } = snapshot.captureForComparisonAndDirty({ flushUndo: false });
      save.setLastSavedBaselines(forComparison, forDirty);
      save.setUnsavedChanges(false);
      await Promise.resolve();
      gate.gateClearIfUnchanged(gate.gateCaptureToken());
      sync.lastHtml = frameOf();
    },
    async remote(body) {
      await settle();
      const incoming = sync.lastHtml.replace(/(<body[^>]*>)[\s\S]*(<\/body>)/, (_, open, close) => open + body + close);
      if (incoming === sync.lastHtml) throw new Error('the remote page equals the base page');
      await sync._doApplyUpdate(incoming, ++seq, null);
      await settle();
    },
  };
})();

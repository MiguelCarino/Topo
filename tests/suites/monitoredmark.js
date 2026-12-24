// @realtime
// Which devices are monitored, on the map (docs/SCOPE.md D470, amending
// D380; js/checks.js markLook, checkMarkEl, renderCheckKey). Covered:
//   1. on the website (no window.__TAURI__): a device with checks carries
//      the hollow ring at the dot's place, its tooltip "Monitored" and
//      nothing else; a device with none carries no mark, nor does a retired
//      or a planned one with checks (no monitor checks it, monitorPlan);
//   2. the key: shown only while a mark is drawn, listing only the looks
//      drawn, each beside its own mark and word; a button with
//      aria-expanded and aria-controls folds it to one small button, kept in
//      this browser, and opens it again; gone with the last mark; hidden over
//      the table; drawn in the map's ink on the dark map;
//   3. the exports: the SVG and PNG markup and the SVG file carry neither
//      the ring, nor the dot, nor the key;
//   4. the Simple view shows the ring too;
//   5. the app's monitor (stubbed as tests/suites/checks.js stubs it): a
//      device with a status shows the dot, its tooltip only the status's
//      word, never a line per check; one not checked yet "Not known yet"; a
//      retired or planned one no dot at all; the key follows the looks drawn;
//   6. a server's site monitors (TopoMonitors stubbed): the ring before the
//      device's first status, the dot after; a visit monitor the same;
//   7. redrawn only on a change: a status that changes no mark redraws
//      nothing, the signature holds the ring;
//   8. translated: the ring's word and the key's in every language.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const errors = [];
  const cerr = console.error;
  console.error = function () { errors.push([...arguments].map(String).join(' ').slice(0, 160)); return cerr.apply(console, arguments); };
  window.addEventListener('error', (e) => errors.push('error: ' + e.message));
  const el = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const settle = async () => { await frame(); await frame(); await wait(60); };
  const until = async (cond, n = 150) => { for (let i = 0; i < n * (window.TOPO_TIME_SCALE || 1) && !(await cond()); i++) await wait(30); return cond(); };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const CK = window.TopoChecks;
  const mark = (id) => { const g = el('ui-node-' + id); return g ? g.querySelector('.node-status') : null; };
  const lookOf = (id) => { const m = mark(id); return m ? m.getAttribute('data-look') : null; };
  const tipOf = (id) => { const m = mark(id); const tt = m && m.querySelector(':scope > title'); return tt ? tt.textContent : null; };
  const keyLooks = () => (el('checkKey').hidden ? [] : [...el('checkKeyList').querySelectorAll('.ck-key-item')].map((li) => li.dataset.look));
  const keyWords = () => [...el('checkKeyList').querySelectorAll('.ck-key-item')].map((li) => li.textContent);
  const keyShown = () => !el('checkKey').hidden && getComputedStyle(el('checkKey')).display !== 'none';
  const savedProfile = state.settings.profile, savedAdvanced = state.settings.advanced, savedInk = state.settings.mapInk;
  const M = window.TopoMonitors, V = window.TopoVisitMonitor;
  const heldM = M && { siteOfOpen: M.siteOfOpen, combinedStatus: M.combinedStatus };
  const heldV = V && { active: V.active, statusOf: V.statusOf };
  const heldKey = (() => { try { return localStorage.getItem(CK.KEY_OPEN_KEY); } catch (e) { return null; } })();
  try { localStorage.removeItem(CK.KEY_OPEN_KEY); } catch (e) { /* blocked */ }
  CK.state.keyOpen = undefined;

  const N = (id, x, extra) => Object.assign({ id, type: 'server', name: id.toUpperCase(), x, y: 120, interfaces: [{ id: 'i1', name: 'eth0', ip: `10.0.0.${x / 10}/24` }] }, extra || {});
  const doc = { v: DOC_VERSION,
    nodes: [N('a', 100, { checks: [{ id: 'p', proto: 'ping' }, { id: 'w', proto: 'https' }] }), N('b', 250), N('c', 400, { checks: [{ id: 'p', proto: 'ping' }] }),
      N('d', 550, { status: 'retired', checks: [{ id: 'p', proto: 'ping' }] }), N('e', 700, { status: 'planned', checks: [{ id: 'p', proto: 'ping' }] })],
    links: [{ id: 'l1', source: 'a', target: 'b' }, { id: 'l2', source: 'b', target: 'c' }] };

  try {
    state.settings.profile = savedProfile; state.settings.advanced = true; applyProfile();
    persistLibrary({ km: { id: 'km', name: 'Clinic', doc: clone(doc), created: 1, updated: Date.now() - 1000 } });
    replaceDocument(libraryEntry('km').doc, { libraryId: 'km', origin: 'library' });
    renderCanvasOnly(); await settle();

    // ---- 1. The website ----
    ok('1.1 on the website: no host', !window.__TAURI__ && !CK.hasHost());
    ok('1.2 a device with checks carries the ring at the dot\'s place', lookOf('a') === 'configured' && lookOf('c') === 'configured'
      && mark('a').getAttribute('class') === 'node-status ck-configured' && mark('a').getAttribute('transform') === 'translate(0, -27)', String(lookOf('a')));
    const ring = mark('a') && mark('a').querySelector('circle.ck-ring');
    ok('1.3 hollow: an outline of the dot\'s size, no fill, unlike "Not known yet"', !!ring && ring.getAttribute('r') === '5.5' && ring.getAttribute('fill') === 'none'
      && [...mark('a').querySelectorAll('circle')].every((c) => c.getAttribute('fill') === 'none'));
    ok('1.4 its tooltip is "Monitored", and only that', tipOf('a') === 'Monitored' && tipOf('c') === 'Monitored', String(tipOf('a')));
    ok('1.5 a device with no checks has no mark', mark('b') === null && checkMarkEl(getNode('b')) === null);
    ok('1.6 nor has a retired or a planned device with checks, which no monitor checks', !!el('ui-node-d') && mark('d') === null && mark('e') === null
      && CK.markLook(getNode('d')) === null && CK.markLook(getNode('e')) === null, String(lookOf('d')) + ' ' + String(lookOf('e')));

    // ---- 2. The key ----
    ok('2.1 the key shows while a mark is drawn', keyShown());
    ok('2.2 it lists only the looks drawn: the ring', JSON.stringify(keyLooks()) === '["configured"]' && JSON.stringify(keyWords()) === '["Monitored"]', JSON.stringify(keyWords()));
    ok('2.3 each line beside its own mark', !!el('checkKeyList').querySelector('.ck-key-item svg circle.ck-ring'));
    const kb = el('checkKeyBtn');
    ok('2.4 a button: open, saying what it controls', kb.tagName === 'BUTTON' && kb.type === 'button' && kb.getAttribute('aria-expanded') === 'true'
      && kb.getAttribute('aria-controls') === 'checkKeyList' && kb.getAttribute('aria-label') === 'Monitoring key' && !el('checkKeyList').hidden);
    kb.focus();
    ok('2.5 reached by the keyboard', document.activeElement === kb && kb.tabIndex === 0);
    kb.click(); await settle();
    ok('2.6 folded to one small button', kb.getAttribute('aria-expanded') === 'false' && el('checkKeyList').hidden && el('checkKey').classList.contains('closed')
      && el('checkKey').getBoundingClientRect().width < 60, String(el('checkKey').getBoundingClientRect().width));
    ok('2.7 kept in this browser', localStorage.getItem(CK.KEY_OPEN_KEY) === '0');
    renderCanvasOnly(); await settle();
    ok('2.8 and still folded after a redraw', kb.getAttribute('aria-expanded') === 'false' && el('checkKeyList').hidden);
    CK.state.keyOpen = undefined; renderCanvasOnly(); await settle();
    ok('2.9 folded is read back from this browser', kb.getAttribute('aria-expanded') === 'false');
    kb.click(); await settle();
    ok('2.10 and opens again', kb.getAttribute('aria-expanded') === 'true' && !el('checkKeyList').hidden && localStorage.getItem(CK.KEY_OPEN_KEY) === null);
    const pane = el('canvasContainer').getBoundingClientRect(), kr = el('checkKey').getBoundingClientRect();
    const zr = el('canvasContainer').querySelector(':scope > .zoom-ctl').getBoundingClientRect();
    ok('2.11 over the zoom buttons, at the map\'s right edge, inside the map', kr.bottom <= zr.top && kr.right <= pane.right && kr.right > pane.right - 40 && kr.top >= pane.top,
      [kr.top, kr.bottom, zr.top, kr.right, pane.right].map(Math.round).join());
    document.body.classList.add('table-view');
    ok('2.12 hidden over the table', getComputedStyle(el('checkKey')).display === 'none');
    document.body.classList.remove('table-view');
    setMapInk('dark'); await settle();
    ok('2.13 on the dark map, drawn in the map\'s ink', getComputedStyle(el('checkKey')).backgroundColor === 'rgb(10, 10, 10)'
      && getComputedStyle(el('checkKeyList').querySelector('circle.ck-ring')).stroke === 'rgb(250, 250, 250)'
      && getComputedStyle(mark('a').querySelector('circle.ck-ring')).stroke === 'rgb(250, 250, 250)');
    setMapInk(savedInk || ''); await settle();

    // ---- 3. The exports ----
    const markup = canvasSvgMarkup(1).markup;
    ok('3.1 the SVG and PNG markup carries no ring and no key', !/node-status|ck-configured|ck-ring|checkKey|ck-key|Monitored/.test(markup));
    const file = canvasSvgFile();
    ok('3.2 nor does the SVG file', !!file && !/node-status|ck-ring|ck-key|Monitored/.test(typeof file === 'string' ? file : JSON.stringify(file)));
    ok('3.3 the page still shows them after an export', lookOf('a') === 'configured' && keyShown());

    // ---- 4. The Simple view ----
    state.settings.profile = 'simple'; state.settings.advanced = false; applyProfile(); renderCanvasOnly(); await settle();
    ok('4.1 the Simple view shows the ring', document.body.classList.contains('simple-mode') && lookOf('a') === 'configured'
      && getComputedStyle(mark('a')).display !== 'none' && tipOf('a') === 'Monitored');
    ok('4.2 and the key', keyShown() && JSON.stringify(keyLooks()) === '["configured"]');
    state.settings.profile = savedProfile; state.settings.advanced = true; applyProfile(); renderCanvasOnly(); await settle();

    // ---- 7. Redrawn only on a change (on the website) ----
    let draws = 0;
    const realRender = window.renderCanvasOnly;
    window.renderCanvasOnly = function () { draws++; return realRender.apply(this, arguments); };
    CK.redrawDots(); await wait(400);
    draws = 0;
    CK.onStatuses([{ key: 'a/p', nodeId: 'a', state: 'down', since: Date.now(), checked: Date.now(), status: '' }]);
    await wait(400);
    ok('7.1 a status this page does not show changes no mark, and redraws nothing', draws === 0 && lookOf('a') === 'configured', String(draws));
    ok('7.2 the signature holds the ring', /(^|\|)a:configured(\||$)/.test(CK.state.dots) && /(^|\|)c:configured(\||$)/.test(CK.state.dots), CK.state.dots);
    CK.state.status.clear();

    // ---- 5. The app's monitor, stubbed ----
    const info = { on: true, running: true, elsewhere: false, retentionDays: 360, tray: false, autostart: false, networkId: 'km', networkName: 'Clinic', count: 3,
      quiet: { site: 0, nodes: {}, groups: {} }, platform: 'linux', statsFile: '' };
    let listener = null;
    CK.state.invoke = async (cmd) => {
      if (cmd === 'monitor_info' || cmd === 'monitor_plan' || cmd === 'monitor_set') return clone(info);
      if (cmd === 'monitor_status') return [];
      if (cmd === 'monitor_history') return { kept: true, samples: [] };
      if (cmd === 'this_computer') return { hostname: 'mon', interfaces: [] };
      return null;
    };
    CK.state.listen = async (name, cb) => { if (name === 'topo-monitor') listener = cb; return () => {}; };
    await CK.refreshInfo();
    ok('5.1 the stubbed monitor watches this network', CK.hasHost() && CK.live() && typeof listener === 'function');
    const now = Date.now();
    const st = (key, nodeId, s, extra) => Object.assign({ key, nodeId, state: s, slow: false, flapping: false, since: now - 60000, checked: now, rttMs: null, status: '', via: 'icmp', certNotAfter: null, quietUntil: null }, extra || {});
    draws = 0;
    listener({ payload: [st('a/p', 'a', 'up', { rttMs: 2 }), st('a/w', 'a', 'up', { rttMs: 9, status: '200' })] });
    ok('5.2 a device with a status shows the dot', await until(() => lookOf('a') === 'up'), String(lookOf('a')));
    ok('5.3 redrawn for the change', draws >= 1, String(draws));
    ok('5.4 its tooltip is only the status\'s word, no line per check', tipOf('a') === 'Answering' && !/\n|Ping|HTTPS|ms/.test(tipOf('a')), JSON.stringify(tipOf('a')));
    ok('5.5 a device not checked yet: "Not known yet", no ring while this PC monitors', lookOf('c') === 'unknown' && tipOf('c') === 'Not known yet');
    ok('5.5b a retired or planned device: no dot, not even "Not known yet"', mark('d') === null && mark('e') === null);
    ok('5.6 the key lists the two looks drawn, worst first, and no ring', JSON.stringify(keyLooks()) === '["unknown","up"]'
      && JSON.stringify(keyWords()) === '["Not known yet","Answering"]', JSON.stringify(keyWords()));
    listener({ payload: [st('a/w', 'a', 'down')] });
    ok('5.7 the worst check is the dot\'s word', await until(() => lookOf('a') === 'down') && tipOf('a') === 'Not answering', String(tipOf('a')));
    listener({ payload: [st('c/p', 'c', 'up', { flapping: true, rttMs: 3 })] });
    ok('5.8 flapping says "Flapping"', await until(() => lookOf('c') === 'flapping') && tipOf('c') === 'Flapping');
    ok('5.9 the key follows', await until(() => JSON.stringify(keyLooks()) === '["down","flapping"]'), JSON.stringify(keyLooks()));
    ok('5.10 no dot in an export, nor the key', !/node-status|ck-key|checkKey/.test(canvasSvgMarkup(1).markup));
    draws = 0;
    listener({ payload: [st('a/w', 'a', 'down', { checked: now + 60000 })] });
    await wait(400);
    ok('5.11 a status that changes no mark redraws nothing', draws === 0, String(draws));
    info.elsewhere = true; await CK.refreshInfo(); renderCanvasOnly(); await settle();
    ok('5.12 the monitor running in another Topo: the ring again', lookOf('a') === 'configured' && JSON.stringify(keyLooks()) === '["configured"]');
    info.elsewhere = false;
    CK.state.invoke = null; CK.state.listen = null; CK.state.info = null; CK.state.status.clear(); CK.state.listening = false;
    renderCanvasOnly(); await settle();

    // ---- 6. A server's site monitors, then a visit monitor (stubbed) ----
    if (M) {
      const server = new Map();
      M.siteOfOpen = () => 's_test';
      M.combinedStatus = (node) => (node && server.has(node.id) ? [server.get(node.id)] : []);
      renderCanvasOnly(); await settle();
      ok('6.1 a server\'s site, before any status: the ring', CK.serverMode() && lookOf('a') === 'configured' && lookOf('c') === 'configured' && tipOf('a') === 'Monitored');
      server.set('a', st('a/p', 'a', 'down'));
      CK.serverStatusChanged();
      ok('6.2 after the first status: the dot, its word only', await until(() => lookOf('a') === 'down') && tipOf('a') === 'Not answering' && lookOf('c') === 'configured');
      ok('6.3 the key lists the dot and the ring', JSON.stringify(keyLooks()) === '["down","configured"]' && JSON.stringify(keyWords()) === '["Not answering","Monitored"]', JSON.stringify(keyWords()));
      Object.assign(M, heldM);
      renderCanvasOnly(); await settle();
    }
    if (V) {
      const visit = new Map();
      V.active = () => true;
      V.statusOf = (key) => visit.get(key) || null;
      renderCanvasOnly(); await settle();
      ok('6.4 a visit, before any status: the ring', lookOf('a') === 'configured' && lookOf('c') === 'configured');
      visit.set('c/p', st('c/p', 'c', 'up', { slow: true }));
      renderCanvasOnly(); await settle();
      ok('6.5 a visit\'s status: the dot, "Slow"', lookOf('c') === 'slow' && tipOf('c') === 'Slow' && lookOf('a') === 'configured');
      Object.assign(V, heldV);
      renderCanvasOnly(); await settle();
    }
    window.renderCanvasOnly = realRender;

    // ---- 2 again: the key goes with the last mark ----
    replaceDocument({ v: DOC_VERSION, nodes: [N('b', 250)], links: [] }, { origin: 'file' });
    renderCanvasOnly(); await settle();
    ok('2.14 no device with checks: no mark and no key', !document.querySelector('#layer-nodes .node-status') && el('checkKey').hidden);

    // ---- 8. Translated ----
    const strings = ['Monitored', 'Monitoring key', 'Hide the monitoring key', 'Show the monitoring key', 'Monitoring'];
    const missing = [];
    CarinoI18N.locales.filter((l) => l !== 'en').forEach((l) => strings.forEach((s) => { if (!CarinoI18N.has(l, s)) missing.push(`${l}: ${s}`); }));
    ok('8.1 the ring\'s and the key\'s words in every language', !missing.length, missing.join(' | '));
    replaceDocument(clone(doc), { origin: 'file' });
    setLocale('es'); applyLocale(); await settle();
    ok('8.2 in Spanish', tipOf('a') === 'Monitoreado' && JSON.stringify(keyWords()) === '["Monitoreado"]' && el('checkKeyBtn').getAttribute('aria-label') === 'Leyenda del monitoreo', JSON.stringify(keyWords()));
    setLocale('en'); applyLocale(); await settle();
    ok('8.3 and back in English', tipOf('a') === 'Monitored');
    ok('no console error', !errors.length, errors.slice(0, 3).join(' | '));
  } catch (err) {
    ok('the suite ran to the end', false, err && (err.stack || err.message));
  } finally {
    if (M && heldM) Object.assign(M, heldM);
    if (V && heldV) Object.assign(V, heldV);
    CK.state.invoke = null; CK.state.listen = null; CK.state.info = null; CK.state.status.clear(); CK.state.listening = false;
    try { if (heldKey === null) localStorage.removeItem(CK.KEY_OPEN_KEY); else localStorage.setItem(CK.KEY_OPEN_KEY, heldKey); } catch (e) { /* blocked */ }
    CK.state.keyOpen = undefined;
    state.settings.profile = savedProfile; state.settings.advanced = savedAdvanced; applyProfile();
    setMapInk(savedInk || '');
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

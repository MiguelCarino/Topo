// @realtime
// The Rack and Table views start with the rail collapsed, and the map gets
// the user's own choice back (TopoRail.viewShown, js/rail.js, from applyView
// in js/table.js; docs/ui-workflow-review.md, build step 5). @realtime for
// run-cross.mjs's window (__viewport, 1366x768). What is held:
//   1. docked by choice: Table and Rack collapse it, the map docks it again,
//      and nothing is kept (topo-rail-collapsed stays as the user left it);
//   2. collapsed by choice: Table keeps it collapsed and the map too;
//   3. », P and « in the Table act on the Table's state only, for the visit;
//      the map still gets the user's choice, and the Table starts collapsed
//      again next time;
//   4. a document opened while the Table is up (applyView again) leaves the
//      Table's state alone;
//   5. a peek works over the Table (a strip icon, Esc);
//   6. Settings' line in the Table is the user's choice, kept, and drawn;
//   7. the map's drawing is where it was before the Table.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const rail = () => document.querySelector('.topo-rail');
  const shown = (node) => !!node && getComputedStyle(node).display !== 'none' && node.getBoundingClientRect().width > 0;
  const docked = () => shown(rail()) && !shown(el('railStrip'));
  const strip = () => shown(el('railStrip')) && !shown(rail());
  const key = (k) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const stored = () => { try { return localStorage.getItem('topo-rail-collapsed'); } catch (e) { return 'n/a'; } };
  const N = (id, type, x, y, extra) => Object.assign({ id, type, name: id.toUpperCase(), x, y, gw: '', dns: '', os: '', notes: '', nat: false, interfaces: [{ id: 'e1', name: 'eth0', ip: '' }] }, extra || {});
  const doc = (id) => ({ v: DOC_VERSION,
    nodes: [N('sw', 'switch', 200, 200, { group: 'rk', rackU: 40 }), N('srv', 'server', 520, 360, { group: 'rk', rackU: 30, rackHeight: 2 })],
    links: [{ id: 'l1', source: 'sw', target: 'srv' }],
    groups: [{ id: 'rk', name: 'Rack 1', kind: 'rack', uHeight: 42 }], _id: id });
  const at = (id) => {
    const n = getNode(id), r = el('networkCanvas').getBoundingClientRect(), z = state.camera.zoom;
    return { x: r.left + n.x * z + state.camera.x, y: r.top + n.y * z + state.camera.y };
  };
  try {
    if (typeof window.__viewport !== 'function') throw new Error('needs run-cross.mjs (__viewport)');
    await window.__viewport(1366, 768); await wait(150);
    try { localStorage.removeItem('topo-rail-collapsed'); } catch (e) { /* private mode */ }
    replaceDocument(doc(), { origin: 'file', docId: 'doc-railviews' });
    setView('map'); renderCanvasOnly(); select(null, null);
    TopoRail.setCollapsed(false, { user: true }); await wait(30);

    // ---- 1. Docked by choice ----
    ok('on the map, docked by choice', docked() && stored() === null);
    const p0 = at('srv');
    setView('table'); await wait(60);
    ok('the Table starts with it collapsed', strip() && TopoRail.collapsedNow());
    ok('…and keeps nothing', stored() === null && !TopoRail.isCollapsed());
    setView('map'); await wait(60);
    ok('back on the map: docked again', docked());
    const p1 = at('srv');
    ok('the map\'s drawing is where it was before the Table', Math.abs(p0.x - p1.x) < 1 && Math.abs(p0.y - p1.y) < 1, `${p0.x},${p0.y} → ${p1.x},${p1.y}`);
    ok('the Rack view is offered', rackViewOffered());
    openRackView('rk'); await wait(60);
    ok('the Rack view starts with it collapsed too', rackShown() && strip());
    setView('map'); await wait(60);
    ok('…and the map docks it again', docked() && !rackShown());

    // ---- 2. Collapsed by choice ----
    TopoRail.setCollapsed(true); await wait(30);
    ok('collapsed by choice on the map', strip() && stored() === '1');
    setView('table'); await wait(60);
    ok('the Table: collapsed', strip());
    setView('map'); await wait(60);
    ok('the map: still collapsed, as chosen', strip() && stored() === '1');
    TopoRail.setCollapsed(false); await wait(30);

    // ---- 3. », P and « in the Table ----
    setView('table'); await wait(60);
    el('railDockBtn').click(); await wait(30);
    ok('» in the Table docks it there', docked() && tableShown());
    ok('…for the visit only: nothing kept', stored() === null && !TopoRail.isCollapsed());
    document.body.focus(); key('p'); await wait(30);
    ok('P in the Table collapses it there', strip() && stored() === null);
    key('P'); await wait(30);
    ok('and docks it again', docked());

    // ---- 4. A document opened in the Table ----
    replaceDocument(doc('again'), { origin: 'file', docId: 'doc-railviews-2' }); await wait(60);
    ok('a document opened while the Table is up keeps the Table\'s state', tableShown() && docked());
    el('railCollapseBtn').click(); await wait(30);
    ok('« in the Table collapses it there', strip() && stored() === null);
    setView('map'); await wait(60);
    ok('the map: the user\'s choice (docked)', docked());
    TopoRail.setCollapsed(true); await wait(30);
    setView('table'); await wait(60);
    el('railDockBtn').click(); await wait(30);
    setView('map'); await wait(60);
    ok('docked in the Table, the map still gets the user\'s choice (collapsed)', strip() && stored() === '1');
    TopoRail.setCollapsed(false); await wait(30);
    setView('table'); await wait(60);
    ok('next time, the Table starts collapsed again', strip());

    // ---- 5. A peek over the Table ----
    document.querySelector('#railStripTabs [data-strip="config"]').click(); await wait(60);
    ok('a strip icon peeks over the Table', TopoRail.peeking() && shown(rail()) && tableShown());
    document.body.focus(); key('Escape'); await wait(30);
    ok('Esc closes the peek; still the Table, still collapsed', !TopoRail.peeking() && strip() && tableShown());

    // ---- 6. Settings in the Table ----
    openSettings(); await wait(30);
    const box = el('setRailCollapsed');
    ok('Settings shows the user\'s choice (docked), not the Table\'s', box.checked === false);
    box.click(); await wait(30);
    ok('its line is the user\'s choice, kept', TopoRail.isCollapsed() && stored() === '1' && strip());
    box.click(); await wait(30);
    ok('…and drawn in the Table too: docked', !TopoRail.isCollapsed() && stored() === null && docked());
    closeSettings(); await wait(30);
    setView('map'); await wait(60);
    ok('back on the map: docked', docked());
  } catch (e) {
    ok('the suite ran to its end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e));
  }
  try { localStorage.removeItem('topo-rail-collapsed'); } catch (e) { /* private mode */ }
  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}, 600); });

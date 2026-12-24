// @realtime
// The library's fold and the rail's tabs on a desktop (js/ui.js
// updateRailWrap; docs/ui-workflow-review.md), and four fixes found with them.
// @realtime for its 1280x720 window (run-cross.mjs), as railboxes.js: the
// docked rail, not the phone's drawer.
//   1. A panel about the whole network (Subnets, Findings…) has the whole
//      rail whether or not something is selected; a selection made from
//      inside it neither unfolds nor refolds the library, nor changes the tab.
//   2. A device or cable picked on the map while such a panel is up keeps
//      the panel, which narrows to it (D471; tests/suites/tabselection.js).
//   3. The row shows the library once (until the selection changes) and keeps
//      nothing; the 📌 keeps it open; 1, 2 and 3 show it once on their tab.
//   4. The panel tabs stay at the top of their panel while it scrolls, and a
//      tab change starts its panel at the top.
//   5. Backspace with the focus on a panel tab deletes nothing; on the map it
//      still deletes.
//   6. An Esc that closes a menu leaves the selection alone.
//   7. A click on the report dialog's backdrop closes it only while nothing
//      was typed in the header.
//   8. The rack view's stroke picking gets an SVGPoint, which Chromium takes
//      (it refuses a DOMPoint).
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const tick = () => new Promise((r) => setTimeout(r, 30));
  const rail = () => document.querySelector('.topo-rail');
  const folded = () => rail().classList.contains('lib-wrapped');
  const N = (id, type, x, ip) => ({ id, type, name: id.toUpperCase(), x, y: 200, gw: '', dns: '', os: '', notes: '', nat: false,
    interfaces: [{ id: 'i1', name: 'eth0', ip }] });
  const key = (k, target) => (target || document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const shiftKey = (k, code, target) => (target || document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, code, shiftKey: true, bubbles: true, cancelable: true }));
  try {
    ok('this run is wider than the phone breakpoint', !matchMedia('(max-width: 900px)').matches, String(innerWidth));
    const heldPin = libraryPinned();
    setLibraryPinned(false);
    replaceDocument({ v: DOC_VERSION, nodes: [N('sw', 'switch', 200, '10.0.0.2/24'), N('a', 'pc', 400, '10.0.0.10/24'), N('b', 'pc', 600, '10.0.0.11/24')],
      links: [{ id: 'l1', source: 'sw', target: 'a' }, { id: 'l2', source: 'sw', target: 'b' }] }, { origin: 'file', docId: 'doc-railfold' });
    setView('map'); renderCanvasOnly();
    showConfigTab('config'); select(null, null); await tick();

    // ---- 1. Network-wide panels ----
    ok('nothing selected on Configuration: the library is open', !folded());
    showConfigTab('networks'); await tick();
    ok('Subnets with nothing selected: the panel has the whole rail', folded() && !el('libWrapRow').classList.contains('hidden'));
    select('a', 'node'); await tick();
    ok('a selection made from the panel keeps it folded and keeps the tab', folded() && activeConfigTab() === 'networks');
    select(null, null); await tick();
    ok('and a deselect does not unfold it there', folded());
    showConfigTab('config'); await tick();
    ok('back on Configuration with nothing selected, it is open again', !folded());

    // ---- 2. A pick on the map ----
    showConfigTab('findings'); await tick();
    pressNode(new MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 10, bubbles: true }), getNode('a'));
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: 10, clientY: 10, bubbles: true }));
    await tick();
    ok('a device picked on the map keeps Findings up, narrowed to it', state.selectedId === 'a' && activeConfigTab() === 'findings'
       && !!TopoScope.current() && TopoScope.current().nodeIds.has('a'), activeConfigTab());
    showConfigTab('config'); select(null, null); await tick();

    // ---- 3. Once, pin, keys ----
    select('a', 'node'); await tick();
    ok('a selection folds it', folded());
    el('libWrapRow').click(); await tick();
    ok('the row shows it, and keeps nothing', !folded() && !libraryPinned());
    ok('…its words say Fold now', el('libWrapRow').querySelector('.lw-hint').textContent === t('Fold'));
    select('b', 'node'); await tick();
    ok('another selection folds it again', folded());
    el('libPinBtn').click(); await tick();
    ok('the 📌 keeps it open', !folded() && libraryPinned() && el('libPinBtn').getAttribute('aria-pressed') === 'true');
    select('a', 'node'); await tick();
    ok('…whatever is selected', !folded());
    el('libPinBtn').click(); await tick();
    ok('and a second click lets it fold', folded() && !libraryPinned());
    document.body.focus();
    shiftKey('@', 'Digit2', document.body); await tick();
    ok('Shift+2 shows the library on Templates', !folded() && state.settings.libraryTab === 'templates');
    select('b', 'node'); await tick();
    ok('until the selection changes', folded());
    shiftKey('!', 'Digit1', document.body); await tick();
    ok('Shift+1 shows it on Nodes', !folded() && state.settings.libraryTab === 'nodes');
    select(null, null); await tick();

    // ---- 4. Sticky tabs and scroll ----
    select('a', 'node'); await tick();
    const props = document.querySelector('.rail-props'), tabs = document.querySelector('.rail-props > .cfg-bar');
    props.scrollTop = 400; await tick();
    const scrolled = props.scrollTop > 0;
    const gap = Math.abs(tabs.getBoundingClientRect().top - props.getBoundingClientRect().top);
    ok('scrolled down, the tabs stay at the top of the panel', scrolled && gap <= 1, `scrollTop ${props.scrollTop}, gap ${gap}`);
    showConfigTab('diagnostics'); await tick();
    ok('a tab change starts the panel at its top', props.scrollTop === 0, String(props.scrollTop));
    showConfigTab('config'); await tick();

    // ---- 5. Backspace in the panel ----
    select('b', 'node'); await tick();
    const n0 = state.nodes.length;
    const tabBtn = document.querySelector('.cfg-tab[data-cfgtab="config"]');
    tabBtn.focus();
    key('Backspace', tabBtn); await tick();
    ok('Backspace on a panel tab deletes nothing', state.nodes.length === n0 && state.selectedId === 'b');
    tabBtn.blur(); document.body.focus();
    key('Backspace', document.body); await tick();
    ok('on the map it still deletes', state.nodes.length === n0 - 1 && !getNode('b'));
    undo(); await tick();
    ok('(and undoes)', state.nodes.length === n0 && !!getNode('b'));

    // ---- 6. Esc on a menu ----
    select('a', 'node'); await tick();
    el('exportMenuBtn').click(); await tick();
    ok('the Export menu is open', !el('exportMenu').hidden);
    key('Escape', document.body); await tick();
    ok('Esc closes the menu and keeps the selection', el('exportMenu').hidden && state.selectedId === 'a');
    document.body.focus();
    key('Escape', document.body); await tick();
    ok('the next Esc deselects, as ever', state.selectedId === null);

    // ---- 7. The report dialog's backdrop ----
    const dlg = el('reportDialog');
    openReportDialog(); await tick();
    ok('the report dialog opens', !dlg.classList.contains('hidden'));
    dlg.dispatchEvent(new MouseEvent('click', { bubbles: true })); await tick();
    ok('nothing typed: a click on the backdrop closes it', dlg.classList.contains('hidden'));
    openReportDialog(); await tick();
    const site = el('report-site');
    site.value = 'Clínica Norte'; site.dispatchEvent(new Event('input', { bubbles: true }));
    dlg.dispatchEvent(new MouseEvent('click', { bubbles: true })); await tick();
    ok('a header typed: the backdrop click leaves it open, with the text', !dlg.classList.contains('hidden') && el('report-site').value === 'Clínica Norte');
    el('reportCancelBtn').click(); await tick();
    ok('Cancel still closes it', dlg.classList.contains('hidden'));

    // ---- 8. The rack view's stroke point ----
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', '100'); svg.setAttribute('height', '100');
    Object.assign(svg.style, { position: 'fixed', left: '0', top: '0' });
    const line = document.createElementNS(svgNS, 'line');
    [['x1', 0], ['y1', 50], ['x2', 100], ['y2', 50], ['stroke', 'black'], ['stroke-width', 4]].forEach(([k, v]) => line.setAttribute(k, String(v)));
    svg.appendChild(line); document.body.appendChild(svg);
    let hit = null, err = '';
    try { const pt = rvStrokePoint(svg, { clientX: 50, clientY: 50 }); hit = line.isPointInStroke(pt) && !line.isPointInStroke(rvStrokePoint(svg, { clientX: 50, clientY: 80 })); } catch (e) { err = e.message; }
    svg.remove();
    ok('the stroke point is one isPointInStroke takes, at the right place', hit === true, err);

    setLibraryPinned(heldPin);
  } catch (e) {
    ok('the suite ran to its end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e));
  }
  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}, 600); });

// @realtime
// The side panel's numbered tabs, and a pick that keeps the tab (docs/SCOPE.md
// D472, js/paneltabs.js). @realtime for its 1280x720 window (run-cross.mjs),
// as tabselection.js: the docked rail, and __viewport for the drawer. Held:
//   1. 1 to 9 reach the tabs of PANEL_TAB_KEYS; the caps and
//      aria-keyshortcuts say the same; Wi-Fi follows Findings;
//   2. a tab not shown keeps its number, and its key does nothing;
//   3. a digit is the field's, the dialog's or the browser's in a field, a
//      contenteditable, under a question, the shortcut list or a dialog, and
//      with Ctrl, Alt or Meta; from a focused tab it works and the focus follows;
//   4. Shift+1, 2, 3 (the physical key) are the library's;
//   5. the digit of the tab shown keeps the scroll;
//   6. a collapsed rail peeks;
//   7. the strip is three equal columns, and no label is cut in five languages;
//   8. Left, Right, Home and End move along the shown tabs, one tabindex 0;
//   9. the head line names the subject;
//  10. a pick keeps the tab, on the map, the table, the rack view; the port
//      picker is a request and goes to Configuration;
//  11. Simple: no strip, the library on 1 and 2, no 1–9 in the list;
//  12. the drawer: one row that scrolls sideways, no caps for a finger;
//  13. Diagnostics with a cable: a button for each end's checks;
//  14. one button set in the rail;
//  15. the words, in every language.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const json = (v) => JSON.stringify(v);
  const tick = () => new Promise((r) => setTimeout(r, 30));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const blur = () => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); };
  // A key pressed with the focus where it is (or on `on`); -> the event.
  const key = (k, extra = {}, on) => {
    const e = new KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, extra));
    (on || document.activeElement || document.body).dispatchEvent(e);
    return e;
  };
  const shiftDigit = (d) => key({ 1: '!', 2: '@', 3: '#' }[d], { code: `Digit${d}`, shiftKey: true });
  const tabBtn = (name) => document.querySelector(`#cfgTabs [data-cfgtab="${name}"]`);
  const shownTabs = () => [...document.querySelectorAll('#cfgTabs .cfg-tab')].filter((b) => TopoTabs.available(b.dataset.cfgtab));
  const head = () => el('cfgHeadSubj').textContent;
  const P = (id, type, name, x, y, ifaces, extra = {}) => Object.assign({ id, type, name, x, y, gw: '', dns: '', os: '', notes: '', nat: false, interfaces: ifaces }, extra);
  const site = (wifi = true) => ({ v: DOC_VERSION,
    networks: [{ id: 'nA', cidr: '10.0.0.0/24', name: 'LAN' }],
    groups: [{ id: 'hq', name: 'HQ', kind: 'building' }, { id: 'rk', name: 'Rack A', kind: 'rack', parent: 'hq', uHeight: 12 }],
    wifi: wifi ? [{ id: 'wS', ssid: 'Staff', security: 'wpa2', network: 'nA' }] : [],
    nodes: [
      P('sw', 'switch', 'Switch', 0, 0, [{ id: 'p1', name: 'p1' }, { id: 'p2', name: 'p2' }, { id: 'p3', name: 'p3' }, { id: 'p4', name: 'p4' }], { group: 'rk', rackU: 10 }),
      P('A', 'pc', 'A', -160, 220, [{ id: 'e0', name: 'eth0', ip: '10.0.0.10/24' }, { id: 'e1', name: 'eth1' }], { group: 'rk', rackU: 4 }),
      P('B', 'pc', 'B', 160, 220, [{ id: 'e0', name: 'eth0', ip: '10.0.0.11/24' }, { id: 'e1', name: 'eth1' }], { group: 'rk', rackU: 2 })
    ].concat(wifi ? [P('ap', 'ap', 'AP-1', 420, 0, [{ id: 'w1', name: 'wlan0', ip: '10.0.0.3/24', radio: { standard: 'ax', bands: [{ band: '5', ssids: ['wS'] }] } }])] : []),
    links: [{ id: 'l1', source: 'sw', target: 'A', sourceIface: 'p1', targetIface: 'e0' }, { id: 'lAB', source: 'A', target: 'B', sourceIface: 'e1', targetIface: 'e1' }]
      .concat(wifi ? [{ id: 'l2', source: 'sw', target: 'ap', sourceIface: 'p3', targetIface: 'w1' }] : []),
    incidents: [{ id: 'in1', at: 1762600000000, status: 'open', symptom: 'printer', nodeIds: ['A'], text: 'Cannot print' }] });

  // A pick on the map, as tabselection.js makes it.
  const at = (x, y, extra) => {
    const rect = el('networkCanvas').getBoundingClientRect();
    return Object.assign({ clientX: rect.left + state.camera.x + x * state.camera.zoom, clientY: rect.top + state.camera.y + y * state.camera.zoom, bubbles: true, button: 0 }, extra || {});
  };
  const up = () => window.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: 10, clientY: 10, bubbles: true }));
  const pickNode = async (id) => { const n = getNode(id); pressNode(new MouseEvent('mousedown', at(n.x, n.y)), n); up(); await tick(); };
  const pickLink = async (id) => { el(`ui-link-${id}`).dispatchEvent(new MouseEvent('mousedown', at(0, 0))); up(); await tick(); };
  const pickFrame = async (gid) => {
    const tab = el('layer-groups').querySelector(`.grp-frame[data-grp="${gid}"] .grp-tab`);
    tab.dispatchEvent(new MouseEvent('mousedown', at(0, 0))); up(); await tick();
  };
  const props = () => document.querySelector('.topo-rail .rail-props');

  const wasAdvanced = state.settings.advanced;
  const heldPin = libraryPinned();
  try {
    if (typeof window.__viewport !== 'function') throw new Error('needs run-cross.mjs (__viewport)');
    await window.__viewport(1280, 720); await wait(120);
    setLocale('en');
    state.settings.advanced = true; applyProfile();
    setLibraryPinned(false);
    if (TopoRail.isCollapsed()) TopoRail.setCollapsed(false);
    replaceDocument(site(), { origin: 'file', docId: 'doc-paneltabs' });
    setView('map'); renderCanvasOnly(); select(null, null); showConfigTab('config'); await tick();
    ok('every tab is up: Wi-Fi and Problems too', shownTabs().length === 9, shownTabs().map((b) => b.dataset.cfgtab).join());

    // ---- 1. The digits ----
    blur();
    const K = TopoTabs.PANEL_TAB_KEYS;
    const reached = Object.keys(K).filter((name) => { key(K[name]); return activeConfigTab() === name; });
    ok('1 to 9 reach the tabs of the table', reached.length === 9, reached.join());
    ok('…the table is the fixed one', json(K) === json({ config: '1', diagnostics: '2', networks: '3', groups: '4', providers: '5', watch: '6', findings: '7', wifi: '8', incidents: '9' }));
    const caps = Object.keys(K).filter((name) => tabBtn(name).querySelector('.kbd').textContent === K[name] && tabBtn(name).getAttribute('aria-keyshortcuts') === K[name]);
    ok('each cap and aria-keyshortcuts is the tab\'s number', caps.length === 9, caps.join());
    ok('Problem report has no number', !tabBtn('visit').querySelector('.kbd') && !tabBtn('visit').hasAttribute('aria-keyshortcuts'));
    ok('Wi-Fi follows Findings, Problems last', el('findTabBtn').nextElementSibling === el('wifiTabBtn') && el('wifiTabBtn').nextElementSibling === el('incTabBtn'));
    ok('the title says the number', el('netTabBtn').title === 'Subnets · 3', el('netTabBtn').title);
    ok('the selected tab\'s cap is the accent one', tabBtn('incidents').querySelector('.kbd').classList.contains('accent')
       && document.querySelectorAll('#cfgTabs .kbd.accent').length === 1);
    ok('the panels name their tabs', el('cfgPanel-groups').getAttribute('role') === 'tabpanel' && el('cfgPanel-groups').getAttribute('aria-labelledby') === 'groupTabBtn'
       && el('groupTabBtn').getAttribute('aria-controls') === 'cfgPanel-groups');
    const zoom0 = state.camera.zoom;
    key('0');
    ok('0 is still Reset zoom, not a tab', activeConfigTab() === 'incidents' && state.camera.zoom === 1, String(state.camera.zoom));
    state.camera.zoom = zoom0; applyCamera();

    // ---- 2. A tab not shown ----
    replaceDocument(site(false), { origin: 'file', docId: 'doc-paneltabs-2' });
    renderCanvasOnly(); select(null, null); showConfigTab('config'); await tick();
    blur();
    const capsBefore = [...document.querySelectorAll('#cfgTabs .kbd')].map((k) => k.textContent).join();
    const e8 = key('8');
    ok('no Wi-Fi: 8 does nothing, and is left to the browser', !TopoTabs.available('wifi') && activeConfigTab() === 'config' && !e8.defaultPrevented);
    key('7');
    ok('…7 is still Findings', activeConfigTab() === 'findings');
    ok('…and no cap changed', [...document.querySelectorAll('#cfgTabs .kbd')].map((k) => k.textContent).join() === capsBefore, capsBefore);
    replaceDocument(site(), { origin: 'file', docId: 'doc-paneltabs' });
    renderCanvasOnly(); select(null, null); showConfigTab('config'); await tick();

    // ---- 3. When a digit is ignored ----
    select('A', 'node'); await tick();
    const inert = (what, focusEl) => {
      showConfigTab('config');
      if (focusEl) focusEl.focus();
      const e = key('3');
      ok(`${what}: 3 is not a tab`, activeConfigTab() === 'config' && !e.defaultPrevented, activeConfigTab());
      blur();
    };
    inert('in the Name field', el('propName'));
    inert('in a textarea', el('propNotes'));
    inert('in a select', el('propGroup'));
    const ce = document.createElement('div'); ce.contentEditable = 'true'; ce.textContent = 'note'; document.body.appendChild(ce);
    inert('in a contenteditable', ce);
    ce.focus(); key('Escape');
    ok('Esc leaves a contenteditable', document.activeElement !== ce);
    ce.remove();
    {
      const held = setDialogResponder(null);
      const p = askConfirm('Sure?');
      await tick();
      ok('a question is open', !!CarinoUI.modal.top());
      showConfigTab('config');
      const e = key('3', {}, window);
      ok('under a question: 3 is not a tab', activeConfigTab() === 'config' && !e.defaultPrevented);
      const cancel = [...document.querySelectorAll('#topoAskFoot button')].find((b) => b.textContent === 'Cancel');
      if (cancel) cancel.click();
      await p; setDialogResponder(held); await tick();
    }
    toggleShortcutHelp(true); await tick();
    showConfigTab('config'); blur();
    { const e = key('3', {}, window); ok('with the shortcut list open: 3 is not a tab', helpShown() && activeConfigTab() === 'config' && !e.defaultPrevented); }
    toggleShortcutHelp(false); await tick();
    openModePicker(); await tick();
    showConfigTab('config'); blur();
    { const e = key('3', {}, window); ok('behind a dialog: 3 is not a tab', !!document.querySelector('.topo-dlg:not(.hidden)') && activeConfigTab() === 'config' && !e.defaultPrevented); }
    closeModePicker(); await tick();
    ['ctrlKey', 'altKey', 'metaKey'].forEach((m) => {
      showConfigTab('config'); blur();
      key('3', { [m]: true });
      ok(`with ${m.replace('Key', '')} held: 3 is not a tab`, activeConfigTab() === 'config');
    });
    showConfigTab('config');
    el('configTabBtn').focus();
    const eTab = key('3');
    ok('from a focused tab a digit works, and the focus follows', activeConfigTab() === 'networks' && document.activeElement === el('netTabBtn') && eTab.defaultPrevented);
    blur();

    // ---- 4. Shift and the physical key: the library ----
    showConfigTab('groups'); select('A', 'node'); await tick();
    ok('a selection folds the library', document.querySelector('.topo-rail').classList.contains('lib-wrapped'));
    shiftDigit(2); await tick();
    ok('Shift+2 opens Templates and unfolds the library', state.settings.libraryTab === 'templates' && !document.querySelector('.topo-rail').classList.contains('lib-wrapped'));
    shiftDigit(3); await tick();
    ok('Shift+3 opens Blocks', state.settings.libraryTab === 'blocks');
    shiftDigit(1); await tick();
    ok('Shift+1 opens Nodes', state.settings.libraryTab === 'nodes');
    ok('…and the panel\'s tab stayed', activeConfigTab() === 'groups');
    ok('the library\'s caps read ⇧1 ⇧2 ⇧3', [...document.querySelectorAll('.lib-tab .kbd')].map((k) => k.textContent).join() === '⇧1,⇧2,⇧3'
       && document.querySelector('.lib-tab[data-tab="nodes"]').getAttribute('aria-keyshortcuts') === 'Shift+1');
    key('2');
    ok('plain 2 shows Diagnostics', activeConfigTab() === 'diagnostics' && state.settings.libraryTab === 'nodes');

    // ---- 5. The tab shown: its digit keeps the scroll ----
    showConfigTab('config'); select('A', 'node'); await tick();
    props().scrollTop = 200; await tick();
    const top0 = props().scrollTop;
    key('1'); await tick();
    ok('the digit of the tab shown keeps the scroll', top0 > 0 && props().scrollTop === top0, `${top0} -> ${props().scrollTop}`);

    // ---- 6. Collapsed: a peek ----
    TopoRail.setCollapsed(true); await tick();
    blur();
    key('3'); await tick();
    ok('collapsed, 3 gives a peek on Subnets', TopoRail.peeking() && activeConfigTab() === 'networks');
    const peekE = key('3'); await tick();
    ok('…and 3 again leaves the peek as it is', TopoRail.peeking() && activeConfigTab() === 'networks' && peekE.defaultPrevented);
    TopoRail.setCollapsed(false); await tick();

    // ---- 7. The grid ----
    showConfigTab('config');
    const cols = {};
    shownTabs().forEach((b, i) => { (cols[i % 3] = cols[i % 3] || []).push(Math.round(b.getBoundingClientRect().left)); });
    ok('three columns, each tab of a column at one left edge', Object.keys(cols).length === 3 && Object.values(cols).every((xs) => xs.every((x) => Math.abs(x - xs[0]) <= 1)), json(cols));
    const rows = new Set(shownTabs().map((b) => Math.round(b.getBoundingClientRect().top)));
    ok('nine tabs: three rows', rows.size === 3, [...rows].join());
    ok('the rail is 340px', Math.round(document.querySelector('.topo-rail').getBoundingClientRect().width) === 340, String(document.querySelector('.topo-rail').getBoundingClientRect().width));
    for (const loc of ['en', 'es', 'pt-BR', 'ru', 'ja']) {
      setLocale(loc); applyLocale(); await tick();
      const cut = shownTabs().map((b) => b.querySelector('.cfg-lbl')).filter((l) => l.scrollWidth > l.clientWidth).map((l) => `${l.textContent} ${l.scrollWidth}/${l.clientWidth}`);
      ok(`${loc}: no label is cut`, !cut.length, cut.join(' | '));
    }
    setLocale('en'); applyLocale(); await tick();

    // ---- 8. The arrows ----
    showConfigTab('config');
    el('configTabBtn').focus();
    key('ArrowRight');
    ok('Right: the next tab, shown and focused', activeConfigTab() === 'diagnostics' && document.activeElement === el('diagTabBtn'));
    key('End');
    ok('End: the last tab shown (not provider mode\'s)', activeConfigTab() === 'incidents' && document.activeElement === el('incTabBtn'));
    key('ArrowRight');
    ok('Right from the last wraps to the first', activeConfigTab() === 'config');
    key('ArrowLeft');
    ok('Left from the first wraps to the last', activeConfigTab() === 'incidents');
    key('Home');
    ok('Home: the first', activeConfigTab() === 'config' && document.activeElement === el('configTabBtn'));
    ok('exactly one tab has tabindex 0, the selected one', [...document.querySelectorAll('#cfgTabs .cfg-tab')].filter((b) => b.getAttribute('tabindex') === '0').map((b) => b.id).join() === 'configTabBtn');
    showLibraryTab('nodes');
    document.querySelector('.lib-tab[data-tab="nodes"]').focus();
    key('ArrowRight');
    ok('the library\'s row too', state.settings.libraryTab === 'templates' && document.activeElement === document.querySelector('.lib-tab[data-tab="templates"]'));
    showLibraryTab('nodes'); blur();

    // ---- 9. The head line ----
    select(null, null); showConfigTab('networks'); await tick();
    ok('nothing selected, on Subnets: the whole network', head() === 'Whole network', head());
    showConfigTab('config'); await tick();
    ok('nothing selected, on Configuration: nothing selected', head() === 'Nothing selected', head());
    selectNow('B', 'node');
    ok('a pick that announces nothing still names it, at once', head() === 'B', head());
    select('A', 'node'); await tick();
    ok('a device: its name', head() === 'A', head());
    ok('the line is no live region; a hidden one says the subject', !el('cfgHead').hasAttribute('aria-live') && !el('cfgHeadSubj').hasAttribute('aria-live')
       && el('cfgHeadLive').getAttribute('aria-live') === 'polite' && el('cfgHeadLive').textContent === 'A', el('cfgHeadLive').textContent);
    for (const v of ['A-', 'A-1']) { el('propName').value = v; el('propName').dispatchEvent(new Event('input', { bubbles: true })); }
    ok('…renamed, the line follows', head() === 'A-1', head());
    ok('…and nothing is said for each key typed', el('cfgHeadLive').textContent === 'A', el('cfgHeadLive').textContent);
    el('propName').value = 'A'; el('propName').dispatchEvent(new Event('input', { bubbles: true })); blur();
    select('lAB', 'link'); await tick();
    ok('a cable: its two ends', head() === 'Cable: A to B', head());
    ok('…a new subject is said once', el('cfgHeadLive').textContent === 'Cable: A to B', el('cfgHeadLive').textContent);
    selectEntries([{ type: 'node', id: 'A' }, { type: 'node', id: 'B' }, { type: 'node', id: 'ap' }]); await tick();
    ok('several devices: how many', head() === '3 devices', head());
    selectEntries([{ type: 'node', id: 'A' }, { type: 'link', id: 'l1' }]); await tick();
    ok('one device and one cable: the singular', head() === '1 device and 1 cable', head());
    selectEntries([{ type: 'node', id: 'A' }, { type: 'node', id: 'B' }, { type: 'link', id: 'l1' }, { type: 'link', id: 'lAB' }]); await tick();
    ok('…and the plural', head() === '2 devices and 2 cables', head());
    selectEntries([{ type: 'link', id: 'l1' }, { type: 'link', id: 'lAB' }]); await tick();
    ok('cables only', head() === '2 cables', head());
    select(null, null); await tick();
    await pickFrame('hq'); await tick();
    ok('a group\'s frame: its name and how many', head() === 'HQ · 3 devices', head());
    ok('the line has a title', el('cfgHeadSubj').title === head());
    select(null, null); await tick();
    // A frame round one device: "1 device".
    state.groups.push({ id: 'cl', name: 'Closet', kind: 'room' }); getNode('ap').group = 'cl'; renderCanvasOnly(); await tick();
    await pickFrame('cl'); await tick();
    ok('a frame round one device: the singular', head() === 'Closet · 1 device', head());
    select(null, null); delete getNode('ap').group; state.groups = state.groups.filter((g) => g.id !== 'cl'); renderCanvasOnly(); await tick();

    // ---- 10. Picks keep the tab ----
    for (const tab of ['diagnostics', 'networks', 'findings']) {
      setView('map'); renderCanvasOnly(); select(null, null); showConfigTab(tab); await tick();
      const kept = [];
      const check = (what) => { if (activeConfigTab() !== tab) kept.push(`${what}->${activeConfigTab()}`); };
      await pickNode('B'); check('map device');
      await pickLink('lAB'); check('map cable');
      focusOnMap({ type: 'node', id: 'A' }); await tick(); check('focusOnMap');
      selectEntries([{ type: 'node', id: 'sw' }]); await tick(); check('selectEntries');
      openRackView('rk'); await tick();
      rvSelect(new MouseEvent('click'), getNode('A')); await tick(); check('rvSelect');
      rvSelectCables(new MouseEvent('click'), ['l1']); await tick(); check('rvSelectCables');
      rvTraceCable('lAB'); await tick(); check('rvTraceCable');
      const made = createRackCable('sw', 'B', { from: 'p2', to: 'e0' }); await tick(); check('a rack cable with both ports');
      ok(`${tab}: every pick keeps the tab`, !!made && !kept.length && state.selectedId === made.id, kept.join(' | ') || (made && made.id));
      if (made) { state.links = state.links.filter((l) => l.id !== made.id); save(); renderCanvasOnly(); }
      setView('map'); await tick();
    }
    showConfigTab('findings');
    openCablePorts(getLink('l1')); await tick();
    ok('the port picker is a request: Configuration', activeConfigTab() === 'config');
    setView('map'); select(null, null); await tick();

    // ---- 13. Diagnostics with a cable ----
    showConfigTab('diagnostics'); select('lAB', 'link'); await tick();
    const ends = [...el('diagCableEnds').querySelectorAll('.diag-end')];
    ok('a cable: a button for each end\'s checks', ends.map((b) => b.textContent).join('|') === 'Checks of A|Checks of B' && el('diagNoSelection').classList.contains('hidden'),
       ends.map((b) => b.textContent).join('|'));
    ok('…saying why, as a pair of buttons on one row', /A cable has no checks of its own\./.test(el('diagCableEnds').textContent)
       && ends.every((b) => b.classList.contains('btn') && b.parentElement.classList.contains('btn-pair'))
       && ends.length === 2 && Math.round(ends[0].getBoundingClientRect().top) === Math.round(ends[1].getBoundingClientRect().top));
    if (ends[1]) ends[1].click();
    await tick();
    ok('…one selects that end, and the tab stays', state.selectedId === 'B' && activeConfigTab() === 'diagnostics' && !el('nodeDiagnosticsPanel').classList.contains('hidden')
       && el('diagCableEnds').classList.contains('hidden'));

    // ---- 14. One button set ----
    ok('no rail-btn and no gold field label remain', !document.querySelector('.rail-btn') && !document.querySelector('.prop-lbl.accent'));
    ok('Delete is the danger button', el('deleteElementBtn').classList.contains('btn-danger') && el('deleteSelectionBtn').classList.contains('btn-danger'));
    showConfigTab('config');
    selectEntries([{ type: 'node', id: 'A' }, { type: 'node', id: 'B' }]); await tick();
    const prim = [...document.querySelectorAll('.rail-props .btn-primary')].filter((b) => b.offsetParent);
    ok('the bulk panel up: one primary button, Preview', !el('bulkPanel').classList.contains('hidden') && prim.length === 1 && prim[0].id === 'bulkPreviewBtn', prim.map((b) => b.id).join());
    ok('Copy and Duplicate share a row', Math.round(el('selCopyBtn').getBoundingClientRect().top) === Math.round(el('selDuplicateBtn').getBoundingClientRect().top));
    const bt = [...el('bulkTabs').querySelectorAll('.tabbtn')].filter((b) => b.offsetParent);
    const bh = new Set(bt.map((b) => Math.round(b.getBoundingClientRect().height)));
    ok('the bulk tabs: three to a row, every row one height', new Set(bt.slice(0, 3).map((b) => Math.round(b.getBoundingClientRect().top))).size === 1
       && (bt.length <= 3 || Math.round(bt[3].getBoundingClientRect().left) === Math.round(bt[0].getBoundingClientRect().left)) && bh.size === 1,
       `${bt.length} ${[...bh].join()}`);
    select(null, null); await tick();

    // ---- 12. The drawer ----
    await window.__viewport(320, 640); await wait(200);
    select('A', 'node'); showConfigTab('config'); await tick();
    const tops = shownTabs().map((b) => Math.round(b.getBoundingClientRect().top));
    ok('320x640: the tabs are one row', tops.length === 9 && tops.every((y) => Math.abs(y - tops[0]) <= 1), tops.join());
    ok('…that scrolls sideways', el('cfgTabs').scrollWidth > el('cfgTabs').clientWidth && getComputedStyle(el('cfgTabs')).overflowX === 'auto',
       `${el('cfgTabs').scrollWidth}/${el('cfgTabs').clientWidth}`);
    // The row fades where more tabs are past the edge.
    el('cfgTabs').scrollLeft = 0; TopoTabs.syncEdges(); await tick();
    const fadeAt0 = [el('cfgTabs').classList.contains('more-left'), el('cfgTabs').classList.contains('more-right')];
    el('cfgTabs').scrollLeft = 99999; el('cfgTabs').dispatchEvent(new Event('scroll')); await tick();
    const fadeAtEnd = [el('cfgTabs').classList.contains('more-left'), el('cfgTabs').classList.contains('more-right')];
    ok('…and fades at an edge with more tabs past it', json(fadeAt0) === json([false, true]) && json(fadeAtEnd) === json([true, false])
       && /linear-gradient/.test(getComputedStyle(el('cfgTabs')).maskImage || getComputedStyle(el('cfgTabs')).webkitMaskImage || ''), json([fadeAt0, fadeAtEnd]));
    el('cfgTabs').scrollLeft = 0;
    key('9', {}, window); await tick();
    const ib = el('incTabBtn').getBoundingClientRect(), sb = el('cfgTabs').getBoundingClientRect();
    ok('…and the tab shown is brought into it', activeConfigTab() === 'incidents' && ib.right <= sb.right + 1 && ib.left >= sb.left - 1, json([ib.left, ib.right, sb.left, sb.right]));
    let fingerRule = false;
    for (const sh of document.styleSheets) {
      let rules = [];
      try { rules = [...sh.cssRules]; } catch (e) { continue; }
      rules.filter((r) => r.media && /pointer: coarse/.test(r.media.mediaText) && /hover: none/.test(r.media.mediaText))
        .forEach((m) => [...m.cssRules].forEach((r) => { if (/\.cfg-tab \.kbd/.test(r.selectorText) && r.style.display === 'none') fingerRule = true; }));
    }
    const coarse = matchMedia('(pointer: coarse)').matches;
    ok('a finger gets no caps', fingerRule && (!coarse || getComputedStyle(el('configTabBtn').querySelector('.kbd')).display === 'none'));
    if (TopoRail.isOpen()) TopoRail.conceal();
    await window.__viewport(1280, 720); await wait(200);
    select(null, null); showConfigTab('config'); await tick();

    // ---- 11. Simple ----
    state.settings.advanced = false; applyProfile(); await tick();
    select('A', 'node'); await tick();
    ok('Simple: one tab, so no strip', document.querySelector('.cfg-bar').classList.contains('single') && getComputedStyle(el('cfgTabs')).display === 'none');
    ok('…and the head line shows', !!el('cfgHead').offsetParent && head() === 'A', head());
    blur();
    key('1'); await tick();
    ok('1 opens Devices', state.settings.libraryTab === 'nodes' && !el('tabPanel-nodes').classList.contains('hidden'));
    key('2'); await tick();
    ok('2 opens Examples', state.settings.libraryTab === 'templates');
    const e3 = key('3'); await tick();
    ok('3 does nothing', state.settings.libraryTab === 'templates' && activeConfigTab() === 'config' && !e3.defaultPrevented);
    const libCaps = [...document.querySelectorAll('.lib-tab')].filter((b) => b.offsetParent).map((b) => b.querySelector('.kbd').textContent).join();
    ok('the library\'s caps read 1 and 2', libCaps === '1,2', libCaps);
    renderShortcutHelp();
    const rowsS = [...el('shortcutBody').querySelectorAll('.shortcut-row')];
    const devRow = rowsS.find((r) => /Devices tab/.test(r.textContent));
    ok('the list has no 1–9 row', !rowsS.some((r) => r.textContent.includes('1–9')));
    ok('…and shows 1 for Devices tab', !!devRow && [...devRow.querySelectorAll('kbd')].map((k) => k.textContent).join() === '1');
    showLibraryTab('nodes');
    state.settings.advanced = true; applyProfile(); await tick();
    renderShortcutHelp();
    const nodesRow = [...el('shortcutBody').querySelectorAll('.shortcut-row')].find((r) => /Nodes tab/.test(r.textContent));
    ok('Full: Shift 1 for Nodes tab, and the 1–9 row', !!nodesRow && [...nodesRow.querySelectorAll('kbd')].map((k) => k.textContent).join() === 'Shift,1'
       && [...el('shortcutBody').querySelectorAll('.shortcut-row')].some((r) => r.textContent.includes('1–9')));
    select(null, null); await tick();

    // ---- 16. The review's fixes ----
    showConfigTab('config'); select(null, null); await tick();
    // Problem report, unnumbered, gets a row of its own.
    document.body.classList.add('provider-mode'); await tick();
    const vb = el('visitTabBtn').getBoundingClientRect(), tb = el('cfgTabs').getBoundingClientRect(), ib2 = el('incTabBtn').getBoundingClientRect();
    ok('Problem report: a full row under the numbered tabs', Math.abs(vb.width - tb.width) <= 1 && vb.top >= ib2.bottom - 1, json([vb.width, tb.width, vb.top, ib2.bottom]));
    document.body.classList.remove('provider-mode'); await tick();
    // No gap between the rows: the sticky block stays short.
    const r1 = el('configTabBtn').getBoundingClientRect(), r2 = el('groupTabBtn').getBoundingClientRect();
    const barH = document.querySelector('.rail-props > .cfg-bar').getBoundingClientRect().height;
    ok('the sticky block (three rows and the head line) stays short', barH <= 106, String(barH));
    ok('no gap between the tab rows', r2.top - r1.bottom <= 0.5 && r2.top - r1.bottom >= -1.5, json([r1.bottom, r2.top]));
    // Hover: a neutral tint, the gold fill is the selected tab's alone.
    let hoverBg = '';
    for (const sh of document.styleSheets) {
      let rules = [];
      try { rules = [...sh.cssRules]; } catch (e) { continue; }
      rules.forEach((r) => { if (r.selectorText === '.cfg-tab:hover') hoverBg = r.style.background || r.style.backgroundColor; });
    }
    ok('a hovered tab is not tinted like the selected one', !!hoverBg && !/accent/.test(hoverBg), hoverBg);
    // The whole map's count under the line; Show all at the end of the first.
    const host = document.createElement('div'), before = document.createElement('div');
    host.appendChild(before); el('cfgPanel-config').appendChild(host);
    TopoScope.bar('zztest', before, { group: null, nodes: [getNode('A')], links: [] }, 0, 3);
    const zb = el('scopeBar-zztest');
    const zt = zb.querySelector('.scope-text').getBoundingClientRect(), za = zb.querySelector('.scope-all').getBoundingClientRect(), zw = zb.querySelector('.scope-whole').getBoundingClientRect();
    ok('nothing matches: Show all stays on the first line, the count goes under', Math.abs(za.top - zt.top) <= 4 && zw.top >= zt.bottom - 1
       && za.right >= zb.getBoundingClientRect().right - 1 && zb.querySelector('.scope-whole').textContent === '3 on the whole map', json([zt.top, za.top, zw.top]));
    host.remove();
    // Watched's Delete stands at the right of its card, like the others'.
    const acts = document.createElement('div');
    acts.className = 'net-actions';
    acts.innerHTML = '<button type="button" class="link-btn" data-wact="edit">Edit</button><button type="button" class="link-btn" data-wact="delete">Delete</button>';
    el('cfgPanel-config').appendChild(acts);
    const wd = acts.querySelector('[data-wact="delete"]').getBoundingClientRect();
    ok('Watched\'s Delete stands alone at the right', Math.abs(wd.right - acts.getBoundingClientRect().right) <= 1, json([wd.right, acts.getBoundingClientRect().right]));
    acts.remove();
    // A heading beside its box or pill has no margin under it.
    ok('Trace and Node diagnostics: no margin under them in their rows',
       [...document.querySelectorAll('.prop-check .rail-sec, .prop-headrow .rail-sec')].every((h) => getComputedStyle(h).marginBottom === '0px')
       && !!document.querySelector('#traceBox .prop-check .rail-sec'));
    // Folds: the caret at the right, the title where the other headings start.
    select('A', 'node'); showConfigTab('config'); await tick();
    const fold = [...document.querySelectorAll('#cfgPanel-config details > summary.fold-sum')].find((f) => f.offsetParent);
    const nameLbl = document.querySelector('label[for="propName"]');
    let foldLeft = NaN;
    if (fold) {
      const first = [...fold.childNodes].find((c) => (c.nodeType === 3 && c.textContent.trim()) || c.nodeType === 1);
      const rg = document.createRange(); rg.selectNodeContents(first); foldLeft = rg.getBoundingClientRect().left;
    }
    ok('a fold\'s caret is at its right end', !!fold && /▸/.test(getComputedStyle(fold, '::after').content) && getComputedStyle(fold, '::before').content === 'none');
    ok('…and its title starts where a field label does', fold && nameLbl && Math.abs(foldLeft - nameLbl.getBoundingClientRect().left) <= 1, json([foldLeft, nameLbl && nameLbl.getBoundingClientRect().left]));
    // Providers: one heading level on a device and on a cable.
    ok('Providers is a section heading on a device and a cable alike', document.querySelector('label[for="propProvider"]').classList.contains('rail-sec')
       && document.querySelector('label[for="propLinkProvider"]').classList.contains('rail-sec'));
    select(null, null); await tick();

    // ---- 15. The words ----
    const { has, locales } = window.CarinoI18N;
    const words = ['Side panel tab by its number', 'Whole network', 'Nothing selected', 'Cable: {a} to {b}', '{n} cable', '{n} cables',
      '{devices} and {cables}', 'Checks of {name}', '{total} on the whole map', 'Jump to gateway', 'Note', '{n} device', '{n} devices',
      'A cable has no checks of its own.'];
    locales.forEach((loc) => {
      const missing = words.filter((w) => !has(loc, w));
      ok(`${loc} carries the panel's words`, !missing.length, missing.join(' | '));
    });
  } catch (e) {
    ok('the suite ran to its end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e));
  }
  try {
    setLocale('en');
    setView('map'); showConfigTab('config');
    setLibraryPinned(heldPin);
    state.settings.advanced = wasAdvanced; applyProfile();
  } catch (e) { /* the page is thrown away */ }
  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}, 600); });

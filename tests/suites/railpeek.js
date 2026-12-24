// @realtime
// Peek: the collapsed rail shown over the map for a moment (TopoRail.openPeek
// / closePeek, js/rail.js; docs/ui-workflow-review.md, build step 4).
// @realtime for run-cross.mjs's window (__viewport, 1366x768). What is held:
//   1. the strip has an icon per panel tab and one for the library, with the
//      tabs' own words; a hidden tab's icon is hidden; the Findings count is
//      followed;
//   2. an icon opens the peek on its tab: the rail over the map, which is
//      neither resized nor moved; the focus on that tab; nothing kept; the
//      same icon again closes it, with the focus back on the icon;
//   3. the map stays live: another device picked keeps the peek open;
//   4. Enter on the map edits the selection (its first field, in a peek);
//      not from a button, nor with nothing selected;
//   5. Esc in layers: the field first, then the peek, then the selection;
//   6. a press on empty map closes the peek and does nothing else;
//   7. 1/2/3 open it on the library;
//   8. Fit leaves out what the peek covers (mapViewport);
//   9. » and P dock the rail from a peek, the map still; the peek's « closes
//      it and the rail stays collapsed;
//  10. the drawer's layout ends a peek;
//  11. the new words are in es, pt-BR, ja and ru; Enter is in the key list.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const rail = () => document.querySelector('.topo-rail');
  const shown = (node) => !!node && getComputedStyle(node).display !== 'none' && node.getBoundingClientRect().width > 0;
  const icon = (id) => document.querySelector(`#railStripTabs [data-strip="${id}"]`);
  const canvasBox = () => document.getElementById('networkCanvas').getBoundingClientRect();
  const key = (k, target) => (target || document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const shiftKey = (k, code, target) => (target || document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, code, shiftKey: true, bubbles: true, cancelable: true }));
  const stored = () => { try { return localStorage.getItem('topo-rail-collapsed'); } catch (e) { return 'n/a'; } };
  const N = (id, x, y, ip) => ({ id, type: 'pc', name: id.toUpperCase(), x, y, gw: '', dns: '', os: '', notes: '', nat: false, interfaces: [{ id: 'i1', name: 'eth0', ip }] });
  const at = (id) => {
    const n = getNode(id), r = canvasBox(), z = state.camera.zoom;
    return { x: r.left + n.x * z + state.camera.x, y: r.top + n.y * z + state.camera.y };
  };
  const still = (a, b) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;
  const fmt = (a, b) => `${a.x.toFixed(2)},${a.y.toFixed(2)} → ${b.x.toFixed(2)},${b.y.toFixed(2)}`;
  const press = (type, extra) => el('networkCanvas').dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type,
    Object.assign({ bubbles: true, cancelable: true, button: 0, clientX: canvasBox().left + 600, clientY: canvasBox().top + 500, pointerType: 'mouse' }, extra || {})));
  try {
    if (typeof window.__viewport !== 'function') throw new Error('needs run-cross.mjs (__viewport)');
    await window.__viewport(1366, 768); await wait(150);
    replaceDocument({ v: DOC_VERSION, nodes: [N('a', 200, 200, '10.0.0.10/24'), N('b', 520, 360, '10.0.0.11/24')], links: [{ id: 'l1', source: 'a', target: 'b' }] }, { origin: 'file', docId: 'doc-railpeek' });
    setView('map'); renderCanvasOnly(); select(null, null); showConfigTab('config');
    TopoRail.setCollapsed(true); await wait(30);
    ok('collapsed: the strip, no rail, no peek', shown(el('railStrip')) && !shown(rail()) && !TopoRail.peeking());

    // ---- 1. The strip's icons ----
    const tabs = [...document.querySelectorAll('.topo-rail .cfg-tab')];
    ok('an icon per panel tab, and the library first', icon('library') && tabs.every((t) => !!icon(t.dataset.cfgtab)) && el('railStripTabs').firstElementChild === icon('library'));
    // …and its number (js/paneltabs.js, D472): the key works while collapsed.
    ok('…with the tabs\' own words and number', icon('diagnostics').title === el('diagTabBtn').querySelector('.cfg-lbl').textContent.trim() + ' · 2'
       && icon('diagnostics').getAttribute('aria-label') === icon('diagnostics').title && icon('diagnostics').getAttribute('aria-keyshortcuts') === '2', icon('diagnostics').title);
    const hiddenTab = tabs.find((t) => t.classList.contains('hidden'));
    ok('a hidden tab\'s icon is hidden', !hiddenTab || !shown(icon(hiddenTab.dataset.cfgtab)), hiddenTab && hiddenTab.dataset.cfgtab);
    const fc = el('findTabCount'), fcText = fc.textContent, fcClass = fc.className;
    fc.textContent = '3'; fc.className = 'cfg-count bad'; await wait(30);
    const sc = icon('findings').querySelector('.rail-strip-count');
    ok('the Findings count is followed', shown(sc) && sc.textContent === '3' && sc.classList.contains('bad'), sc.textContent);
    fc.textContent = fcText; fc.className = fcClass; await wait(30);

    // ---- 2. An icon ----
    select('a', 'node'); await wait(30);
    let c0 = canvasBox(), p0 = at('a');
    icon('diagnostics').click(); await wait(60);
    let c1 = canvasBox(), p1 = at('a');
    ok('an icon opens the peek on its tab', TopoRail.peeking() && shown(rail()) && el('diagTabBtn').getAttribute('aria-selected') === 'true');
    // offsetLeft: where it lies, without the slide-in's transform.
    ok('…over the map, beside the strip', rail().offsetLeft === 44 && getComputedStyle(rail()).position === 'absolute', `${rail().offsetLeft} ${getComputedStyle(rail()).position}`);
    ok('the map is neither resized nor moved', c0.left === c1.left && c0.width === c1.width && still(p0, p1), `${c0.left},${c0.width} → ${c1.left},${c1.width}; ${fmt(p0, p1)}`);
    ok('the focus is on that tab', document.activeElement === el('diagTabBtn'), document.activeElement && document.activeElement.id);
    ok('its icon says so; nothing is kept', icon('diagnostics').getAttribute('aria-pressed') === 'true' && TopoRail.isCollapsed() && stored() === '1');
    icon('diagnostics').click(); await wait(30);
    ok('the same icon again closes it', !TopoRail.peeking() && !shown(rail()));
    ok('…with the focus back on the icon', document.activeElement === icon('diagnostics'), document.activeElement && (document.activeElement.dataset.strip || document.activeElement.id));

    // ---- 3. The map stays live ----
    icon('config').click(); await wait(30);
    select('b', 'node'); await wait(30);
    ok('another device picked keeps the peek, on its editor', TopoRail.peeking() && state.selectedId === 'b' && shown(el('propertiesPane')));
    TopoRail.closePeek(); await wait(30);

    // ---- 4. Enter ----
    document.activeElement.blur(); document.body.focus();
    select('a', 'node'); await wait(30);
    key('Enter', document.body); await wait(60);
    const f = document.activeElement;
    ok('Enter on the map edits the selection in a peek', TopoRail.peeking() && activeConfigTabIs('config'));
    ok('…its first field focused', !!f && ['INPUT', 'SELECT', 'TEXTAREA'].includes(f.tagName) && rail().contains(f), f && (f.id || f.tagName));

    // ---- 5. Esc in layers ----
    key('Escape', f); await wait(30);
    ok('the first Esc leaves the field, the peek stays', document.activeElement !== f && TopoRail.peeking());
    key('Escape', document.body); await wait(30);
    ok('the next Esc closes the peek and keeps the selection', !TopoRail.peeking() && state.selectedId === 'a');
    document.body.focus();
    key('Escape', document.body); await wait(30);
    ok('the next deselects', state.selectedId === null);

    // Enter's guard
    select('a', 'node'); await wait(30);
    const zoomIn = el('zoomInBtn'); zoomIn.focus();
    key('Enter', zoomIn); await wait(30);
    ok('Enter on a button is the button\'s', !TopoRail.peeking());
    zoomIn.blur(); document.body.focus(); select(null, null); await wait(30);
    key('Enter', document.body); await wait(30);
    ok('Enter with nothing selected does nothing', !TopoRail.peeking());

    // ---- 6. A press on empty map ----
    select('a', 'node'); await wait(30);
    icon('config').click(); await wait(30);
    const cam0 = JSON.stringify(state.camera);
    press('pointerdown'); press('mousedown'); press('mousemove', { clientX: canvasBox().left + 660 });
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    await wait(30);
    ok('a press on empty map closes the peek', !TopoRail.peeking());
    ok('…and does nothing else: no deselect, no pan', state.selectedId === 'a' && JSON.stringify(state.camera) === cam0, JSON.stringify(state.camera));
    press('pointerdown'); press('mousedown');
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    await wait(30);
    ok('the next press is the map\'s again (it deselects)', state.selectedId === null);

    // ---- 7. Shift+1, Shift+2 (the library since D472) ----
    document.body.focus();
    shiftKey('@', 'Digit2', document.body); await wait(30);
    ok('Shift+2 opens it on the library\'s Templates', TopoRail.peeking() && state.settings.libraryTab === 'templates' && shown(el('tabPanel-templates')) && icon('library').getAttribute('aria-pressed') === 'true');
    shiftKey('!', 'Digit1', document.body); await wait(30);
    ok('Shift+1 on Nodes', TopoRail.peeking() && shown(el('tabPanel-nodes')));

    // ---- 8. Fit ----
    const v = mapViewport();
    ok('the map\'s view leaves out what the peek covers', Math.abs(v.left - (document.querySelector('.topo-ws').getBoundingClientRect().left + rail().offsetLeft + rail().offsetWidth - canvasBox().left)) <= 1 && v.width < canvasBox().width, JSON.stringify(v));
    TopoRail.closePeek(); await wait(30);
    ok('…and is the whole map without it', mapViewport().left === 0);

    // ---- 9. Dock or close from a peek ----
    icon('config').click(); await wait(30);
    p0 = at('b');
    el('railDockBtn').click(); await wait(30);
    p1 = at('b');
    ok('» docks the rail from a peek', !TopoRail.isCollapsed() && !TopoRail.peeking() && shown(rail()) && stored() === null);
    ok('…and the map stays where it is', still(p0, p1), fmt(p0, p1));
    TopoRail.setCollapsed(true); icon('config').click(); await wait(30);
    p0 = at('b'); document.body.focus(); key('p', document.body); await wait(30); p1 = at('b');
    ok('P docks it from a peek too, the map still', !TopoRail.isCollapsed() && shown(rail()) && still(p0, p1), fmt(p0, p1));
    TopoRail.setCollapsed(true); icon('config').click(); await wait(30);
    el('railCollapseBtn').click(); await wait(30);
    ok('the peek\'s « closes it; the rail stays collapsed', !TopoRail.peeking() && TopoRail.isCollapsed() && !shown(rail()));

    // ---- 10. The drawer's layout ----
    icon('config').click(); await wait(30);
    await window.__viewport(800, 700); await wait(200);
    ok('the drawer\'s layout ends a peek', !TopoRail.peeking() && !document.querySelector('.topo-ws').classList.contains('rail-peek'));
    await window.__viewport(1366, 768); await wait(200);
    ok('wide again: collapsed, no peek', TopoRail.collapsedNow() && !TopoRail.peeking() && !shown(rail()));
    TopoRail.setCollapsed(false);

    // ---- 11. Words and keys ----
    const I = window.CarinoI18N;
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => {
      const miss = ['Close the panel shown over the map', 'Edit the selection', 'Panels'].filter((w) => !I.has(loc, w));
      ok(`the new words in ${loc}`, miss.length === 0, miss.join(' | '));
    });
    ok('Enter is in the key list', SHORTCUTS.some((s) => s.keys[0] === 'Enter'));
  } catch (e) {
    ok('the suite ran to its end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e));
  }
  try { localStorage.removeItem('topo-rail-collapsed'); } catch (e) { /* private mode */ }
  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
  function activeConfigTabIs(t) { return document.querySelector(`.cfg-tab[data-cfgtab="${t}"]`).getAttribute('aria-selected') === 'true'; }
}, 600); });

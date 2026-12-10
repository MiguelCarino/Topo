// @realtime
// Collapse: a desktop's docked rail folded to a 44px strip and back
// (TopoRail.setCollapsed, js/rail.js; docs/ui-workflow-review.md, build
// step 3). @realtime for run-cross.mjs's window, which __viewport sizes to a
// 1024 and a 1366 laptop; run.sh's own window is the drawer's layout.
//   1. Docked by default: the rail, its « and no strip.
//   2. P, «, » and the Settings line collapse and dock it; the choice is kept
//      in this browser (topo-rail-collapsed), and a device on the map moves
//      less than 1px on the screen across every toggle, at both widths.
//   3. Focus: from the « to the strip's », and back.
//   4. Nothing on the map changes it: selecting, deselecting, a resize.
//   5. TopoRail.reveal(tab) shows it on that tab over the map (a peek,
//      tests/suites/railpeek.js), and the choice stays collapsed.
//   6. In the drawer's layout the choice is kept but not drawn: no strip, no
//      «, P does nothing; wide again, it is collapsed again.
//   7. A fresh load (a frame of the page) starts collapsed when it was left so,
//      with the map beside the strip.
//   8. The new words are in es, pt-BR, ja and ru, and P is in the key list.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ws = () => document.querySelector('.topo-ws');
  const rail = () => document.querySelector('.topo-rail');
  const shown = (node) => !!node && getComputedStyle(node).display !== 'none' && node.getBoundingClientRect().width > 0;
  const canvasLeft = () => document.getElementById('networkCanvas').getBoundingClientRect().left;
  const key = (k) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const activeTab = () => document.querySelector('.cfg-tab[aria-selected="true"]')?.dataset.cfgtab;
  const stored = () => { try { return localStorage.getItem('topo-rail-collapsed'); } catch (e) { return 'n/a'; } };
  const N = (id, x, y) => ({ id, type: 'pc', name: id.toUpperCase(), x, y, gw: '', dns: '', os: '', notes: '', nat: false, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] });
  // Where a device is drawn on the screen.
  const at = (id) => {
    const n = getNode(id), r = document.getElementById('networkCanvas').getBoundingClientRect(), z = state.camera.zoom;
    return { x: r.left + n.x * z + state.camera.x, y: r.top + n.y * z + state.camera.y };
  };
  const still = (a, b) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;
  const fmt = (a, b) => `${a.x.toFixed(2)},${a.y.toFixed(2)} → ${b.x.toFixed(2)},${b.y.toFixed(2)}`;
  try {
    if (typeof window.__viewport !== 'function') throw new Error('needs run-cross.mjs (__viewport)');
    try { localStorage.removeItem('topo-rail-collapsed'); } catch (e) { /* private mode */ }
    TopoRail.setCollapsed(false, { save: false });
    replaceDocument({ v: DOC_VERSION, nodes: [N('a', 200, 200), N('b', 520, 360)], links: [{ id: 'l1', source: 'a', target: 'b' }] }, { origin: 'file', docId: 'doc-railcollapse' });
    setView('map'); renderCanvasOnly(); select(null, null);

    for (const w of [1024, 1366]) {
      await window.__viewport(w, 768); await wait(150);
      const tag = `[${w}] `;
      ok(tag + 'the window is wider than the drawer\'s layout', !TopoRail.isDrawer() && innerWidth === w, String(innerWidth));

      // ---- 1. Docked ----
      ok(tag + 'docked by default: the rail, its «, no strip', shown(rail()) && shown(el('railCollapseBtn')) && !shown(el('railStrip')) && stored() === null);
      const dockedLeft = canvasLeft();
      ok(tag + 'the map starts after the 340px rail', Math.abs(dockedLeft - rail().getBoundingClientRect().right) <= 1, String(dockedLeft));

      // ---- 2. P, «, » ----
      let p0 = at('a');
      document.body.focus(); key('p'); await wait(30);
      let p1 = at('a');
      ok(tag + 'P collapses it to the strip', !shown(rail()) && shown(el('railStrip')) && Math.abs(el('railStrip').getBoundingClientRect().width - 44) <= 1);
      ok(tag + 'the map takes the width, beside the strip', Math.abs(canvasLeft() - 44) <= 1, String(canvasLeft()));
      ok(tag + 'a device stays where it was on the screen', still(p0, p1), fmt(p0, p1));
      ok(tag + 'kept in this browser', stored() === '1');
      p0 = at('b'); key('P'); await wait(30); p1 = at('b');
      ok(tag + 'P again docks it, and the device stays', shown(rail()) && !shown(el('railStrip')) && still(p0, p1) && stored() === null, fmt(p0, p1));

      el('railCollapseBtn').focus(); el('railCollapseBtn').click(); await wait(30);
      ok(tag + '« collapses it', TopoRail.collapsedNow() && !shown(rail()));
      ok(tag + 'and the focus goes to the strip\'s »', document.activeElement === el('railDockBtn'), document.activeElement && document.activeElement.id);
      ok(tag + 'both say it is collapsed', el('railDockBtn').getAttribute('aria-expanded') === 'false');
      p0 = at('a'); el('railDockBtn').click(); await wait(30); p1 = at('a');
      ok(tag + '» docks it, the device stays, and the focus is back on «', shown(rail()) && still(p0, p1) && document.activeElement === el('railCollapseBtn'), fmt(p0, p1));

      // ---- 4. The map leaves it alone ----
      TopoRail.setCollapsed(true); await wait(30);
      select('a', 'node'); await wait(30); select(null, null); await wait(30);
      ok(tag + 'selecting and deselecting leave it collapsed', TopoRail.collapsedNow());

      // ---- 5. reveal ----
      p0 = at('b');
      TopoRail.reveal('diagnostics'); await wait(30); p1 = at('b');
      ok(tag + 'TopoRail.reveal(tab) shows it over the map on that tab, still collapsed', shown(rail()) && TopoRail.peeking() && el('diagTabBtn').getAttribute('aria-selected') === 'true' && TopoRail.isCollapsed() && stored() === '1');
      ok(tag + '…and the map stays', still(p0, p1), fmt(p0, p1));
      showConfigTab('findings'); TopoRail.setCollapsed(true); await wait(30);
      document.body.focus(); key('a'); await wait(30);
      ok(tag + 'A, with Findings the tab out of sight, shows it on Findings', shown(rail()) && TopoRail.peeking() && findingsTabShown(), activeTab());
      showConfigTab('config');
      TopoRail.setCollapsed(false); await wait(30);
    }

    // ---- 3b / 2b. Settings ----
    openSettings(); await wait(30);
    const box = el('setRailCollapsed');
    ok('Settings shows it docked', !!box && box.checked === false);
    box.click(); await wait(30);
    ok('its line collapses it', TopoRail.collapsedNow() && stored() === '1');
    box.click(); await wait(30);
    ok('and docks it again', !TopoRail.isCollapsed() && stored() === null);
    closeSettings(); await wait(30);

    // ---- 4b. A resize keeps it; 6. the drawer's layout ----
    TopoRail.setCollapsed(true);
    await window.__viewport(1024, 768); await wait(150);
    ok('a resize keeps it collapsed', TopoRail.collapsedNow());
    await window.__viewport(800, 700); await wait(200);
    ok('in the drawer\'s layout: no strip and no «', TopoRail.isDrawer() && !shown(el('railStrip')) && !shown(el('railCollapseBtn')) && !ws().classList.contains('rail-desk'));
    document.body.focus(); key('p'); await wait(30);
    ok('…P does nothing there, and the choice is kept', TopoRail.isCollapsed() && stored() === '1');
    await window.__viewport(1366, 768); await wait(200);
    ok('wide again, it is collapsed again', TopoRail.collapsedNow() && shown(el('railStrip')) && !shown(rail()));

    // ---- 7. A fresh load ----
    // The page's CSP lets a frame load blob: only (the report's preview), and
    // a blob: document keeps this origin, so it shares localStorage: the page
    // goes in as one, its paths made absolute (base-uri is 'none').
    const base = location.origin + '/';
    const html = (await (await fetch('index.html')).text())
      .replace(/\b(src|href)="(?![a-z]+:|#|\/\/)/gi, (m, a) => `${a}="${base}`);
    const frame = document.createElement('iframe');
    Object.assign(frame.style, { position: 'fixed', left: '0', top: '0', width: '1366px', height: '768px', border: '0', zIndex: '99999' });
    frame.src = URL.createObjectURL(new Blob([html], { type: 'text/html' })) + '#advanced';
    document.body.appendChild(frame);
    const t0 = performance.now();
    let fw = null;
    while (performance.now() - t0 < 15000 * (window.TOPO_TIME_SCALE || 1)) {
      await wait(100);
      fw = frame.contentWindow;
      const d = fw && fw.document;
      if (d && d.querySelector('.topo-ws.rail-desk') && d.getElementById('networkCanvas')) break;
    }
    await wait(800);
    const fws = fw && fw.document.querySelector('.topo-ws');
    ok('a fresh load starts collapsed', !!fws && fws.classList.contains('rail-collapsed') && fws.classList.contains('rail-desk')
       && getComputedStyle(fw.document.querySelector('.topo-rail')).display === 'none', fws && fws.className);
    const fl = fw && fw.document.getElementById('networkCanvas').getBoundingClientRect().left;
    ok('…with the map beside the strip', Math.abs(fl - 44) <= 1, String(fl));
    frame.remove();
    TopoRail.setCollapsed(false);

    // ---- 8. Words and keys ----
    const I = window.CarinoI18N;
    const words = ['Collapse the panel', 'Collapse the panel (P)', 'Show the panel', 'Show the panel (P)', 'Collapse or show the side panel', 'Collapse the side panel',
      'On a wide screen the map gets the whole width, and a narrow strip is left at the side. «, » and the P key do the same. Kept in this browser.'];
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => {
      const miss = words.filter((w) => !I.has(loc, w));
      ok(`the new words in ${loc}`, miss.length === 0, miss.join(' | '));
    });
    ok('P is in the key list', SHORTCUTS.some((s) => s.keys.length === 1 && s.keys[0] === 'P'));
  } catch (e) {
    ok('the suite ran to its end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e));
  }
  try { localStorage.removeItem('topo-rail-collapsed'); } catch (e) { /* private mode */ }
  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}, 600); });

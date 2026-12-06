// @realtime @touch 768x1024
// A tablet's drawer (TABLET_DRAWER_MQ, js/state.js; docs/ui-workflow-review.md,
// build step 6), on a 768x1024 touch screen through window.__touch:
//   1. the drawer's layout, a tablet's: the open drawer has no scrim, and the
//      map beside it is in sight;
//   2. a tap on another device there swaps the card, and the drawer stays;
//   3. a tap on empty map closes the drawer and does nothing else (no
//      deselect, no pan);
//   4. a palette tap adds the device with the drawer kept on the palette,
//      and the new device is in the map still in sight;
//   5. the map's view leaves out the open drawer (mapViewport);
//   6. a phone, upright (390x844) or on its side (844x390), keeps the scrim.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const settle = async () => { await frame(); await frame(); await wait(30); };
  const touch = (type, pts) => window.__touch(type, pts);
  const tap = async (x, y) => { await touch('touchStart', [{ x, y, id: 1 }]); await touch('touchEnd', []); await settle(); await wait(350); };
  const ws = document.querySelector('.ws');
  const rail = document.querySelector('.topo-rail');
  const drawerOpen = () => ws.classList.contains('drawer-open');
  const openDrawer = async () => { if (!drawerOpen()) el('handyMenu').click(); await wait(350); await settle(); };
  const closeDrawer = async () => { if (drawerOpen()) el('handyMenu').click(); await wait(350); await settle(); };
  const scrimShown = () => { const s = document.querySelector('.ws-scrim'); return !!s && getComputedStyle(s).display !== 'none'; };
  const N = (id, type, x, y, ip) => ({ id, type, name: id.toUpperCase(), x, y, gw: '', dns: '', os: '', notes: '', nat: false, interfaces: [{ id: 'i1', name: 'eth0', ip }] });
  // A device's middle on the screen.
  const at = (id) => {
    const n = getNode(id), r = el('networkCanvas').getBoundingClientRect(), z = state.camera.zoom;
    return { x: r.left + n.x * z + state.camera.x, y: r.top + n.y * z + state.camera.y };
  };
  const heldResponder = setDialogResponder(() => null);
  const savedView = state.settings.view;
  try {
    ok('the drawer\'s layout, a tablet\'s', TopoRail.isDrawer() && TopoRail.isTabletDrawer(), `${innerWidth}x${innerHeight}`);
    replaceDocument({ v: DOC_VERSION, nodes: [N('sw', 'switch', 0, 0, '10.0.0.2/24'), N('a', 'pc', 0, 160, '10.0.0.10/24'), N('b', 'pc', 160, 160, '10.0.0.11/24')],
      links: [{ id: 'l1', source: 'sw', target: 'a' }, { id: 'l2', source: 'sw', target: 'b' }] }, { origin: 'file', docId: 'doc-tabletdrawer' });
    setView('map'); select(null, null);
    // The devices to the right of where the open drawer will lie.
    state.camera.zoom = 1; state.camera.x = 480; state.camera.y = 300; applyCamera(); renderCanvasOnly();
    await settle();

    // ---- 1. No scrim ----
    select('a', 'node'); await settle();
    await openDrawer();
    const dr = rail.getBoundingClientRect();
    ok('the drawer opens', drawerOpen() && dr.right > 200, String(dr.right));
    ok('with no scrim', !scrimShown());
    ok('the devices beside it are in sight', at('b').x > dr.right + 20 && at('a').x > dr.right + 20, `${at('a').x} ${at('b').x} vs ${dr.right}`);

    // ---- 5. The map's view ----
    const v = mapViewport();
    ok('the map\'s view leaves out the open drawer', Math.abs(v.left - (dr.right - el('networkCanvas').getBoundingClientRect().left)) <= 1, JSON.stringify(v));

    // ---- 2. A tap on another device ----
    const pb = at('b');
    await tap(pb.x, pb.y);
    ok('a tap on another device selects it', state.selectedId === 'b', state.selectedId);
    ok('…and the drawer stays open, with its card', drawerOpen() && el('propName') && el('propName').value === 'B', el('propName') && el('propName').value);

    // ---- 3. A tap on empty map ----
    const cam = JSON.stringify(state.camera);
    const cr = el('networkCanvas').getBoundingClientRect();
    // A point of bare map: the canvas itself under it, right of the drawer,
    // clear of the devices and of the bars over the map.
    let empty = null;
    for (let y = cr.top + 140; y < cr.bottom - 140 && !empty; y += 20) {
      for (let x = dr.right + 40; x < cr.right - 80 && !empty; x += 20) {
        if (document.elementFromPoint(x, y) === el('networkCanvas') && ['sw', 'a', 'b'].every((id) => Math.hypot(at(id).x - x, at(id).y - y) > 90)) empty = [x, y];
      }
    }
    ok('(a point of bare map was found)', !!empty);
    await tap(empty[0], empty[1]);
    ok('a tap on empty map closes the drawer', !drawerOpen());
    ok('…and does nothing else: the selection and the camera stay', state.selectedId === 'b' && JSON.stringify(state.camera) === cam, `${state.selectedId} ${JSON.stringify(state.camera)}`);
    await tap(empty[0], empty[1]);
    ok('the next tap is the map\'s again (it deselects)', state.selectedId === null, state.selectedId);
    ok('…with the drawer closed, mapViewport is the whole map', mapViewport().left === 0);

    // ---- 4. The palette ----
    select('sw', 'node'); await settle();
    await openDrawer();
    if (rail.classList.contains('lib-wrapped')) { await tap(...(() => { const r = el('libWrapRow').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()); }
    const pc = document.querySelector('#nodePalette .palette-item[data-type="pc"]');
    pc.scrollIntoView({ block: 'center' }); await settle();
    const top0 = rail.scrollTop, pcTop0 = pc.getBoundingClientRect().top;
    const n0 = state.nodes.length;
    const pr = pc.getBoundingClientRect();
    await tap(pr.left + pr.width / 2, pr.top + pr.height / 2);
    const added = state.nodes[state.nodes.length - 1];
    ok('a palette tap adds a device, connected and selected', state.nodes.length === n0 + 1 && state.selectedId === added.id && state.links.some((l) => l.target === added.id || l.source === added.id));
    ok('the drawer stays open, on the palette', drawerOpen() && Math.abs(pc.getBoundingClientRect().top - pcTop0) <= 2 && !rail.classList.contains('lib-wrapped'), `${rail.scrollTop - top0}px`);
    const pa = at(added.id), dr2 = rail.getBoundingClientRect(), cr2 = el('networkCanvas').getBoundingClientRect();
    ok('the new device is in the map still in sight', pa.x > dr2.right && pa.x < cr2.right && pa.y > cr2.top && pa.y < cr2.bottom, `${pa.x},${pa.y} drawer ${dr2.right}`);
    const pc2 = document.querySelector('#nodePalette .palette-item[data-type="pc"]').getBoundingClientRect();
    await tap(pc2.left + pc2.width / 2, pc2.top + pc2.height / 2);
    ok('a second tap adds another, the palette still there', state.nodes.length === n0 + 2 && drawerOpen());
    await closeDrawer();

    // ---- 6. Phones keep the scrim ----
    for (const [w, h] of [[390, 844], [844, 390]]) {
      await window.__viewport(w, h); await wait(300); await settle();
      await openDrawer();
      ok(`a phone (${w}x${h}) keeps the scrim`, TopoRail.isDrawer() && !TopoRail.isTabletDrawer() && drawerOpen() && scrimShown());
      await closeDrawer();
    }
    await window.__viewport(768, 1024); await wait(300); await settle();
  } catch (e) {
    ok('the suite ran to its end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e));
  }
  setDialogResponder(heldResponder);
  if (savedView) state.settings.view = savedView;
  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}, 600); });

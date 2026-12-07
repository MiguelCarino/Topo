// Security zones, stage 4: the map (js/zonemap.js, drawn by drawCanvas in
// js/ui.js; docs/security-zones-plan.md). On the textbook IOS zone-based
// firewall, laid out as in docs/examples/topo_ios-zone-based-firewall.json:
//   1. no zones: nothing drawn;
//   2. a region per zone round the devices that lie in it (the firewall
//      left out), in its own layer under the subnet zones, with a name tab
//      "INSIDE · R1"; each zone its own colour, a zone's own slot kept;
//   3. a chip on each of the firewall's cables, past its card and labels:
//      "Fa0/0 · INSIDE"; a port in no zone says so, in red;
//   4. with the firewall selected, an arrow per rule that lets traffic
//      through, tab to tab: inspect solid, pass dashed, the ports on it; a
//      drop draws nothing; another device selected, none;
//   5. the dark map draws each in its own ink;
//   6. the SVG export carries them; the layers are the full editor's;
//   7. short port names, and 'no zone' translated.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const I = (id, name, ip) => ({ id, name, ip });
  const N = (id, type, name, x, y, ifaces, gw) => ({ id, type, name, x, y, gw: gw || '', dns: '', os: '', notes: '', nat: false, interfaces: ifaces });
  const L = (id, source, sourceIface, target, targetIface) => ({ id, source, target, sourceIface, targetIface });
  const ZBF = (zones) => {
    const nodes = [
      N('r1', 'router', 'R1', 400, 200, [I('i1', 'FastEthernet0/0', '10.1.1.1/8'), I('i2', 'Serial4/0', '192.168.1.1/24'), I('i3', 'GigabitEthernet0/2', '172.16.0.1/24')], '192.168.1.2'),
      N('r2', 'router', 'R2', 700, 160, [I('i1', 'Serial4/0', '192.168.1.2/24'), I('i2', 'Serial4/1', '192.168.2.2/24')]),
      N('r3', 'router', 'R3', 1000, 200, [I('i1', 'Serial4/1', '192.168.2.1/24'), I('i2', 'FastEthernet0/0', '30.1.1.1/8')], '192.168.2.2'),
      N('sw1', 'switch', 'Switch1', 400, 360, []), N('sw2', 'switch', 'Switch2', 1000, 360, []),
      N('pc1', 'pc', 'PC1', 300, 520, [I('i1', 'eth0', '10.1.1.10/8')], '10.1.1.1'), N('pc2', 'pc', 'PC2', 500, 520, [I('i1', 'eth0', '10.1.1.11/8')], '10.1.1.1'),
      N('s0', 'server', 'server', 1000, 520, [I('i1', 'eth0', '30.1.1.10/8')], '30.1.1.1'),
      N('web', 'server', 'Web', 160, 200, [I('i1', 'eth0', '172.16.0.10/24')], '172.16.0.1')];
    const links = [L('l_r1r2', 'r1', 'i2', 'r2', 'i1'), L('l_r2r3', 'r2', 'i2', 'r3', 'i1'), L('l_r1sw1', 'r1', 'i1', 'sw1', 'p1'), L('l_r3sw2', 'r3', 'i2', 'sw2', 'p1'),
      L('l_pc1', 'sw1', 'p2', 'pc1', 'i1'), L('l_pc2', 'sw1', 'p3', 'pc2', 'i1'), L('l_s0', 'sw2', 'p2', 's0', 'i1'), L('l_web', 'r1', 'i3', 'web', 'i1')];
    return Object.assign({ v: DOC_VERSION, nodes, links }, zones ? { zones } : {});
  };
  const ZONES = () => [
    { id: 'z1', name: 'INSIDE', device: 'r1', members: ['i1'], rules: [{ to: 'z2', action: 'inspect', ports: '80, 443' }, { to: 'z3', action: 'drop' }] },
    { id: 'z2', name: 'OUTSIDE', device: 'r1', members: ['i2'], rules: [{ to: 'z1', action: 'pass' }] },
    { id: 'z3', name: 'DMZ', device: 'r1', members: [], color: 5 }];
  const open = (doc) => { replaceDocument(doc, { origin: 'file', docId: 'doc-zonemap' }); select(null, null); renderCanvasOnly(); };
  const region = (id) => el('layer-szones').querySelector(`.sz-region[data-zone="${id}"] > rect`);
  const tag = (id) => el('layer-labels').querySelector(`.sz-tag[data-zone="${id}"]`);
  const inside = (r, n) => { const x = +r.getAttribute('x'), y = +r.getAttribute('y'); return n.x > x && n.x < x + +r.getAttribute('width') && n.y > y && n.y < y + +r.getAttribute('height'); };
  const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
  try {
    setLocale('en');
    const heldInk = state.settings.mapInk || '';
    if (heldInk) setMapInk('');

    // ---- 1. No zones ----
    open(ZBF());
    ok('no zones: nothing drawn', !el('layer-szones').children.length && !document.querySelector('.sz-tag, .sz-chip, .sz-arrows'));

    // ---- 2. Regions ----
    open(ZBF(ZONES()));
    ok('a region for each zone with devices in it (DMZ has none)', !!region('z1') && !!region('z2') && !region('z3'));
    const r1 = getNode('r1');
    ok('INSIDE goes round Switch1 and the PCs, not R1 nor R2', ['sw1', 'pc1', 'pc2'].every((id) => inside(region('z1'), getNode(id))) && !inside(region('z1'), r1) && !inside(region('z1'), getNode('r2')));
    ok('OUTSIDE round R2, R3, Switch2 and the server', ['r2', 'r3', 'sw2', 's0'].every((id) => inside(region('z2'), getNode(id))) && !inside(region('z2'), getNode('pc1')));
    ok('its own layer, at the bottom, under the subnet zones', el('layer-szones').nextElementSibling === el('layer-zones') && el('workspace').firstElementChild === el('layer-szones'));
    ok('a name tab: the zone and its firewall', tag('z1') && tag('z1').textContent === 'INSIDE · R1' && tag('z2').textContent === 'OUTSIDE · R1');
    const zc = (id) => el('layer-szones').querySelector(`.sz-region[data-zone="${id}"]`).style.getPropertyValue('--zc');
    ok('each zone its own colour', zc('z1') && zc('z2') && zc('z1') !== zc('z2'), `${zc('z1')} ${zc('z2')}`);
    state.zones[2].members = ['i3']; renderCanvasOnly();
    ok('a zone\'s own colour slot is kept', !!region('z3') && zc('z3') === ZONE_INKS[5], zc('z3'));
    state.zones[2].members = [];

    // ---- 3. Chips ----
    open(ZBF(ZONES()));
    const chips = [...el('layer-labels').querySelectorAll('.sz-chip[data-device="r1"]')];
    const chipOf = (link) => chips.find((c) => c.dataset.link === link);
    ok('a chip on each of R1\'s cables', chips.length === 3, String(chips.length));
    ok('…its port and zone, short names', chipOf('l_r1sw1').textContent === 'Fa0/0 · INSIDE' && chipOf('l_r1r2').textContent === 'Se4/0 · OUTSIDE', chips.map((c) => c.textContent).join(' | '));
    ok('a port in no zone says so, in red', chipOf('l_web').textContent === 'Gi0/2 · no zone' && chipOf('l_web').classList.contains('sz-chip-none'));
    const cb = chipOf('l_r1sw1').querySelector('rect').getBBox();
    ok('the chip is past R1\'s card and the addresses under it', cb.y > r1.y + 66, `${cb.y} vs ${r1.y + 66}`);
    ok('no chips on a device that is no firewall', !el('layer-labels').querySelector('.sz-chip[data-device="r2"]'));

    // ---- 4. Arrows ----
    ok('nothing selected: no arrows', !document.querySelector('.sz-arrows'));
    select('r1', 'node'); renderCanvasOnly();
    const arrows = [...document.querySelectorAll('.sz-arrows .sz-arrow')];
    ok('R1 selected: an arrow per rule that lets traffic through (the drop draws none)', arrows.length === 2, String(arrows.length));
    const insp = arrows.find((a) => a.dataset.from === 'z1'), pass = arrows.find((a) => a.dataset.from === 'z2');
    ok('inspect is solid, INSIDE → OUTSIDE', insp && insp.dataset.to === 'z2' && insp.classList.contains('sz-inspect') && !insp.getAttribute('stroke-dasharray'));
    ok('pass is dashed, OUTSIDE → INSIDE', pass && pass.dataset.to === 'z1' && pass.classList.contains('sz-pass') && !!pass.getAttribute('stroke-dasharray'));
    ok('the ports are on it', [...document.querySelectorAll('.sz-arrows .sz-arrow-ports')].map((x) => x.textContent).join() === '80, 443');
    ok('…and an arrowhead', insp.getAttribute('marker-end') === 'url(#szArrowHead)' && !!document.getElementById('szArrowHead'));
    select('pc1', 'node'); renderCanvasOnly();
    ok('another device selected: none', !document.querySelector('.sz-arrows'));

    // ---- 5. Dark ----
    setMapInk('dark'); select('r1', 'node'); renderCanvasOnly();
    const ink = zc('z1');
    ok('the dark map: the region\'s ring in the zone\'s own ink', getComputedStyle(region('z1')).stroke === rgb(ink), `${getComputedStyle(region('z1')).stroke} vs ${rgb(ink)}`);
    ok('…its tab\'s words too', getComputedStyle(tag('z1').querySelector('text')).fill === rgb(ink));
    ok('…and a port in no zone stays red', /^rgb\(25[0-5], 1[0-9]{2}, 1[0-9]{2}\)$/.test(getComputedStyle(chipOf('l_web').querySelector('text')).fill) || getComputedStyle(document.querySelector('.sz-chip-none text')).fill === 'rgb(252, 165, 165)',
      getComputedStyle(document.querySelector('.sz-chip-none text')).fill);
    setMapInk(heldInk);
    select(null, null); renderCanvasOnly();

    // ---- 6. Export and the full editor ----
    const svg = canvasSvgMarkup().markup;
    ok('the SVG export carries the regions, tabs and chips', /sz-region/.test(svg) && /INSIDE · R1/.test(svg) && /Fa0\/0 · INSIDE/.test(svg));
    select('r1', 'node'); renderCanvasOnly();
    ok('…but not a selection\'s arrows: it is drawn at rest', !!document.querySelector('.sz-arrows') && !/sz-arrows/.test(canvasSvgMarkup().markup));
    select(null, null); renderCanvasOnly();
    ok('the layers are the full editor\'s (data-adv)', el('layer-szones').hasAttribute('data-adv') && tag('z1').hasAttribute('data-adv') && document.querySelector('.sz-chip').hasAttribute('data-adv'));

    // ---- 7. Names and words ----
    ok('short port names', szShortName('FastEthernet0/0') === 'Fa0/0' && szShortName('GigabitEthernet1/0/24') === 'Gi1/0/24' && szShortName('Serial4/1') === 'Se4/1'
      && szShortName('TenGigabitEthernet1/1') === 'Te1/1' && szShortName('eth0') === 'eth0' && szShortName('Vlan10') === 'Vl10' && szShortName('Serial') === 'Serial');
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => ok(`'no zone' in ${loc}`, window.CarinoI18N.has(loc, 'no zone')));
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

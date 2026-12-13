// Security zones, stage 3: the editor (js/zones.js; js/query.js zone: and
// has:zone; docs/security-zones-plan.md). On the textbook IOS zone-based
// firewall (tests/suites/zonereach.js has the same):
//   1. Export -> Security zones…: empty at first, and the devices that can
//      take zones (routing ones, not a switch or a PC) offered;
//   2. a device's first zone, renamed (a name it already has refused), its
//      interfaces ticked, a second one; an interface is in one zone, so a
//      tick moves it; each change is one undo step;
//   3. the rule grid: a cell sets the pair's rule and its ports, and Does A
//      reach B? follows; Drop takes the rule away; the device itself has its
//      own column; a zone deleted takes the rules that named it;
//   4. the device's panel: + Zone on a routing device only, the Zone line
//      under each interface (shown by itself once it has zones), moving an
//      interface, and New zone… asking for a name;
//   5. search: zone:, has:zone and -has:zone on devices and interfaces;
//   6. read-only: nothing can be changed;
//   7. the words in es, pt-BR, ja and ru.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const el = (id) => document.getElementById(id);
  const tick = () => new Promise((r) => setTimeout(r, 20));
  const Z = window.TopoZones, TT = window.TopoTraceTarget;
  const I = (id, name, ip) => ({ id, name, ip });
  const N = (id, type, name, ifaces, gw) => ({ id, type, name, x: 0, y: 0, gw: gw || '', dns: '', os: '', notes: '', nat: false, interfaces: ifaces });
  const L = (id, source, sourceIface, target, targetIface) => ({ id, source, target, sourceIface, targetIface });
  const ZBF = () => {
    const nodes = [
      N('r1', 'router', 'R1', [I('i1', 'FastEthernet0/0', '10.1.1.1/8'), I('i2', 'Serial4/0', '192.168.1.1/24')], '192.168.1.2'),
      N('r2', 'router', 'R2', [I('i1', 'Serial4/0', '192.168.1.2/24'), I('i2', 'Serial4/1', '192.168.2.2/24')]),
      N('r3', 'router', 'R3', [I('i1', 'Serial4/1', '192.168.2.1/24'), I('i2', 'FastEthernet0/0', '30.1.1.1/8')], '192.168.2.2'),
      N('sw1', 'switch', 'Switch1', []), N('sw2', 'switch', 'Switch2', [])];
    const links = [L('l_r1r2', 'r1', 'i2', 'r2', 'i1'), L('l_r2r3', 'r2', 'i2', 'r3', 'i1'), L('l_r1sw1', 'r1', 'i1', 'sw1', 'p1'), L('l_r3sw2', 'r3', 'i2', 'sw2', 'p1')];
    [1, 2].forEach((k) => { nodes.push(N(`pc${k}`, 'pc', `PC${k}`, [I('i1', 'eth0', `10.1.1.${9 + k}/8`)], '10.1.1.1')); links.push(L(`l_pc${k}`, 'sw1', `p${k + 1}`, `pc${k}`, 'i1')); });
    nodes.push(N('s0', 'server', 'server', [I('i1', 'eth0', '30.1.1.10/8')], '30.1.1.1')); links.push(L('l_s0', 'sw2', 'p2', 's0', 'i1'));
    return { v: DOC_VERSION, nodes, links };
  };
  const body = () => el('zonesBody');
  const zoneEl = (id) => body().querySelector(`.sz-zone[data-zone="${id}"]`);
  const fire = (node, type) => node.dispatchEvent(new Event(type, { bubbles: true }));
  const cell = (fromName, toName) => {
    const sel = [...body().querySelectorAll('.sz-act')].find((s) => s.getAttribute('aria-label') === `${fromName} → ${toName}`);
    return sel ? { act: sel, ports: sel.parentElement.querySelector('.sz-ports') } : null;
  };
  const qIds = (text, kind = 'node') => { const p = parseQuery(text); return state.nodes.filter((n) => queryMatch(p, kind, n)).map((n) => n.id).sort().join(','); };
  const heldResponder = setDialogResponder(() => null);
  try {
    setLocale('en');
    replaceDocument(ZBF(), { origin: 'file', docId: 'doc-zoneeditor' });
    renderCanvasOnly();

    // ---- 1. The dialog, empty ----
    ok('This network has Security zones…', el('zonesBtn').textContent === 'Security zones…' && el('networkOverviewPane').contains(el('zonesBtn')));
    el('zonesBtn').click(); await tick();
    ok('it opens, empty', !el('zonesDialog').hidden && !el('zonesEmpty').classList.contains('hidden') && !body().children.length);
    const offered = [...el('zonesDevicePick').options].map((o) => o.value).join();
    ok('the devices that can take zones are offered: the routers, not a switch or a PC', offered === 'r1,r2,r3' && !el('zonesAddRow').classList.contains('hidden'), offered);

    // ---- 2. Zones ----
    const u0 = _undoStack.length;
    el('zonesDevicePick').value = 'r1'; el('zonesAddBtn').click(); await tick();
    ok('a device\'s first zone, in one undo step', state.zones.length === 1 && state.zones[0].device === 'r1' && state.zones[0].name === 'Zone 1' && _undoStack.length === u0 + 1);
    ok('…its card, and R1 no longer offered', !!body().querySelector('.sz-card[data-device="r1"]') && ![...el('zonesDevicePick').options].some((o) => o.value === 'r1'));
    const z1 = state.zones[0].id;
    let name = zoneEl(z1).querySelector('.sz-name');
    name.value = 'INSIDE'; fire(name, 'change'); await tick();
    ok('renamed', state.zones[0].name === 'INSIDE');
    let box = zoneEl(z1).querySelector('input[type="checkbox"][value="i1"]');
    box.checked = true; fire(box, 'change'); await tick();
    ok('FastEthernet0/0 ticked into INSIDE', show(state.zones[0].members) === '["i1"]');
    body().querySelector('.sz-card[data-device="r1"] .sz-add').click(); await tick();
    const z2 = state.zones[1].id;
    name = zoneEl(z2).querySelector('.sz-name');
    name.value = 'inside'; fire(name, 'change'); await tick();
    ok('a name R1 already has (any case) is refused', state.zones[1].name === 'Zone 2' && zoneEl(z2).querySelector('.sz-name').value === 'Zone 2', state.zones[1].name);
    name = zoneEl(z2).querySelector('.sz-name');
    name.value = 'OUTSIDE'; fire(name, 'change'); await tick();
    box = zoneEl(z2).querySelector('input[type="checkbox"][value="i2"]');
    box.checked = true; fire(box, 'change'); await tick();
    ok('a second zone, OUTSIDE, with Serial4/0', state.zones[1].name === 'OUTSIDE' && show(state.zones[1].members) === '["i2"]');
    box = zoneEl(z2).querySelector('input[type="checkbox"][value="i1"]');
    ok('…which says where FastEthernet0/0 is', /\(INSIDE\)/.test(box.parentElement.textContent));
    box.checked = true; fire(box, 'change'); await tick();
    ok('ticking it there moves it: one zone per interface', show(zoneById(z2).members) === '["i2","i1"]' && !zoneById(z1).members);
    undo(); await tick();
    ok('undo puts it back', show(zoneById(z1).members) === '["i1"]' && show(zoneById(z2).members) === '["i2"]');
    ok('the zone says how many devices lie behind it', /3 devices behind it/.test(zoneEl(z1).textContent) && /4 devices behind it/.test(zoneEl(z2).textContent), zoneEl(z1).querySelector('.al-count').textContent + ' / ' + zoneEl(z2).querySelector('.al-count').textContent);

    // ---- 3. The rule grid ----
    ok('two zones: the grid, with the device itself as a column', !!body().querySelector('.sz-grid') && !!cell('INSIDE', 'OUTSIDE') && !!cell('OUTSIDE', 'INSIDE') && !!cell('INSIDE', 'this device'));
    ok('no rule reads Drop between zones, Allow to the device', cell('INSIDE', 'OUTSIDE').act.selectedOptions[0].textContent === 'Drop' && cell('INSIDE', 'this device').act.selectedOptions[0].textContent === 'Allow (no rule)');
    ok('Does A reach B? before any rule: no', !TT.answer('pc1', 's0', '80').reaches);
    let c = cell('INSIDE', 'OUTSIDE');
    c.act.value = 'inspect'; fire(c.act, 'change'); await tick();
    ok('Inspect sets the rule', show(zoneById(z1).rules) === `[{"to":"${z2}","action":"inspect"}]`, show(zoneById(z1).rules));
    c = cell('INSIDE', 'OUTSIDE');
    ok('…and offers its ports', !c.ports.classList.contains('hidden'));
    c.ports.value = '80, 443'; fire(c.ports, 'change'); await tick();
    ok('ports limit it', zoneById(z1).rules[0].ports === '80, 443');
    ok('Does A reach B? follows: PC1 reaches the server on 80, not on 22', TT.answer('pc1', 's0', '80').reaches && !TT.answer('pc1', 's0', '22').reaches);
    c = cell('INSIDE', 'OUTSIDE');
    c.act.value = ''; fire(c.act, 'change'); await tick();
    ok('Drop takes the rule away', !zoneById(z1).rules);
    c = cell('OUTSIDE', 'this device');
    c.act.value = 'drop'; fire(c.act, 'change'); await tick();
    ok('the device\'s own column: a drop rule to self', show(zoneById(z2).rules) === '[{"to":"self","action":"drop"}]' && !TT.answer('r2', 'r1').reaches);
    c = cell('INSIDE', 'OUTSIDE'); c.act.value = 'pass'; fire(c.act, 'change'); await tick();
    zoneEl(z2).querySelector('.al-del').click(); await tick();
    ok('a zone deleted takes the rules that named it', state.zones.length === 1 && !zoneById(z1).rules && !body().querySelector('.sz-grid'));
    undo(); await tick();
    ok('(undone)', state.zones.length === 2 && zoneById(z1).rules[0].to === z2);
    Z.close(); await tick();

    // ---- 4. The panel ----
    select('pc1', 'node'); await tick();
    ok('a PC: no + Zone, no Zone lines', el('addZoneBtn').classList.contains('hidden') && !document.querySelector('#ifaceListContainer .if-zone'));
    select('r1', 'node'); await tick();
    const lines = () => [...document.querySelectorAll('#ifaceListContainer .if-zone select')];
    ok('a zone firewall: + Zone, and a Zone line under each interface by itself', !el('addZoneBtn').classList.contains('hidden') && lines().length === 2);
    ok('…each on its zone, with No zone, the zones and New zone…', lines()[0].value === z1 && lines()[1].value === z2
      && show([...lines()[0].options].map((o) => o.textContent)) === '["No zone","INSIDE","OUTSIDE","New zone…"]', show([...lines()[0].options].map((o) => o.textContent)));
    lines()[0].value = ''; fire(lines()[0], 'change'); await tick();
    ok('No zone takes the interface out', !zoneById(z1).members && lines()[0].value === '');
    lines()[0].value = z1; fire(lines()[0], 'change'); await tick();
    select('r2', 'node'); await tick();
    ok('a router with no zones: + Zone, no lines yet', !el('addZoneBtn').classList.contains('hidden') && !lines().length);
    el('addZoneBtn').click(); await tick();
    ok('+ Zone opens them', lines().length === 2 && el('addZoneBtn').getAttribute('aria-pressed') === 'true');
    setDialogResponder((req) => (req.kind === 'prompt' ? 'WAN' : null));
    lines()[0].value = '+'; fire(lines()[0], 'change'); await tick(); await tick();
    const wan = zonesOn(getNode('r2'))[0];
    ok('New zone… asks a name and puts the interface in it', !!wan && wan.name === 'WAN' && show(wan.members) === '["i1"]', show(wan));
    setDialogResponder(() => null);

    // ---- 5. Search ----
    ok('zone:inside: the firewall and what lies in it', qIds('zone:inside') === 'pc1,pc2,r1,sw1', qIds('zone:inside'));
    ok('zone:outside: the firewall and what lies beyond Serial4/0', qIds('zone:outside') === 'r1,r2,r3,s0,sw2', qIds('zone:outside'));
    ok('has:zone and -has:zone', qIds('has:zone').split(',').length === state.nodes.length && qIds('-has:zone') === '', qIds('-has:zone'));
    const p = parseQuery('-has:zone'), r1 = getNode('r1');
    zoneById(z1).members = undefined;
    ok('on an interface row, its own zone: -has:zone finds the unzoned one', r1.interfaces.filter((i) => queryMatch(p, 'iface', r1, i)).map((i) => i.name).join() === 'FastEthernet0/0');
    ok('zone: on an interface row', r1.interfaces.filter((i) => queryMatch(parseQuery('zone:outside'), 'iface', r1, i)).map((i) => i.id).join() === 'i2');
    zoneById(z1).members = ['i1'];
    ok('an unknown has: is still refused, and zone: parses', parseQuery('has:zones').errors.length === 0 && parseQuery('zone:x').errors.length === 0);

    // ---- 6. Read-only ----
    const doc = serializeDoc();
    replaceDocument(Object.assign(JSON.parse(JSON.stringify(doc)), { v: DOC_VERSION + 1 }), { origin: 'file' });
    ok('(read-only)', !!state.readOnly);
    el('zonesBtn').click(); await tick();
    ok('read-only: the dialog shows, nothing can be changed', !!body().querySelector('.sz-card') && [...body().querySelectorAll('input, select')].every((x) => x.disabled)
      && el('zonesAddRow').classList.contains('hidden') && !body().querySelector('.sz-add, .al-del'));
    Z.close(); state.readOnly = null;

    // ---- 7. Words ----
    const words = ['Security zones…', 'No security zones yet.', 'Add zones to', '+ Add a zone', 'Zone {n}', 'No zone', 'New zone…', 'New security zone', 'Allow (no rule)', 'Drop', 'Inspect',
      'Pass one way', 'All ports', 'this device', 'This device', 'Ports, {from} → {to}', 'Rules: from the zone on the left to the zone above', 'Passes', 'Zone name',
      '{name} already has a zone called {zone}.', '1 device behind it', '{n} devices behind it', 'Delete zone', 'Select it on the map', 'Add a second zone to say what may go from one to the other.',
      'Show the security zone of each interface: this device as a zone-based firewall'];
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => {
      const miss = words.filter((w) => !window.CarinoI18N.has(loc, w));
      ok(`the words in ${loc}`, miss.length === 0, miss.join(' | '));
    });
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    setDialogResponder(heldResponder);
    state.readOnly = null;
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

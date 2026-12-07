// Security zones, stage 5: the checks and the report (zoneFindings in
// js/diagnostics.js, reportZones / zonesSection in js/report.js;
// docs/security-zones-plan.md, docs/SCOPE.md D464). On the textbook IOS
// zone-based firewall (as zonereach.js), with a third port to a web server:
//   1. no zones: no zone finding, and the report prints nothing of them;
//   2. zone-gap (warn, counted): a cabled port in no zone, named, its cables
//      the finding's; a cable that carries no IP is none of its business, a
//      VPN tunnel is;
//   3. zone-return (info): a pass rule with no rule back; a rule back (any
//      ports) or inspect ends it; a drop back does not;
//   4. zone-empty (info): no interface; interfaces none in use; a
//      router-on-a-stick sub-interface (no cable, a device on its subnet)
//      counts as in use;
//   5. zone-overlap (info): a way round the firewall puts devices in two
//      zones, said once per pair of zones, naming the firewall;
//   6. the findings follow an edit made only in the zone editor (the memo),
//      and diagnoseDoc lends a copy's own zones and hands them back;
//   7. accepted: per port's cables and per rule, written and read back; a
//      merge carries a rule's acceptance to the merged zones' ids;
//   8. the report: its section per firewall (zones, interfaces, devices,
//      the rule grid, "replies dropped"), its own tick, nothing else
//      changed; the summary puts the unzoned port under What needs
//      attention in plain words, and not the notes;
//   9. 300 devices with zones on the core router: the findings within 400 ms,
//      the zone checks within 60 ms;
//  10. the words in es, pt-BR, ja and ru.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const I = (id, name, ip) => ({ id, name, ip });
  const N = (id, type, name, ifaces, gw) => ({ id, type, name, x: 0, y: 0, gw: gw || '', dns: '', os: '', notes: '', nat: false, interfaces: ifaces });
  const L = (id, source, sourceIface, target, targetIface, extra) => Object.assign({ id, source, target, sourceIface, targetIface }, extra || {});
  const ZBF = (zones, more) => {
    const nodes = [
      N('r1', 'router', 'R1', [I('i1', 'FastEthernet0/0', '10.1.1.1/8'), I('i2', 'Serial4/0', '192.168.1.1/24'), I('i3', 'GigabitEthernet0/2', '172.16.0.1/24')], '192.168.1.2'),
      N('r2', 'router', 'R2', [I('i1', 'Serial4/0', '192.168.1.2/24'), I('i2', 'Serial4/1', '192.168.2.2/24')]),
      N('r3', 'router', 'R3', [I('i1', 'Serial4/1', '192.168.2.1/24'), I('i2', 'FastEthernet0/0', '30.1.1.1/8')], '192.168.2.2'),
      N('sw1', 'switch', 'Switch1', []), N('sw2', 'switch', 'Switch2', []),
      N('pc1', 'pc', 'PC1', [I('i1', 'eth0', '10.1.1.10/8')], '10.1.1.1'), N('pc2', 'pc', 'PC2', [I('i1', 'eth0', '10.1.1.11/8')], '10.1.1.1'),
      N('s0', 'server', 'server', [I('i1', 'eth0', '30.1.1.10/8')], '30.1.1.1'),
      N('web', 'server', 'Web', [I('i1', 'eth0', '172.16.0.10/24')], '172.16.0.1')];
    const links = [L('l_r1r2', 'r1', 'i2', 'r2', 'i1'), L('l_r2r3', 'r2', 'i2', 'r3', 'i1'), L('l_r1sw1', 'r1', 'i1', 'sw1', 'p1'), L('l_r3sw2', 'r3', 'i2', 'sw2', 'p1'),
      L('l_pc1', 'sw1', 'p2', 'pc1', 'i1'), L('l_pc2', 'sw1', 'p3', 'pc2', 'i1'), L('l_s0', 'sw2', 'p2', 's0', 'i1'), L('l_web', 'r1', 'i3', 'web', 'i1')];
    const doc = { v: DOC_VERSION, nodes, links };
    if (zones) doc.zones = zones;
    if (more) more(doc);
    return doc;
  };
  const IN = (rules, members = ['i1']) => Object.assign({ id: 'z1', name: 'INSIDE', device: 'r1', members }, rules ? { rules } : {});
  const OUT = (rules, members = ['i2']) => Object.assign({ id: 'z2', name: 'OUTSIDE', device: 'r1', members }, rules ? { rules } : {});
  const open = (doc) => { replaceDocument(doc, { origin: 'file', docId: 'doc-zonechecks' }); renderCanvasOnly(); };
  const zf = (key) => currentDiagnosis().findings.filter((f) => (key ? f.key === key : /^zone-/.test(f.key)));
  try {
    setLocale('en');

    // ---- 1. No zones ----
    open(ZBF());
    ok('no zones: no zone finding', zf().length === 0);
    ok('…and the report prints nothing of them', reportModel().zones.length === 0 && zonesSection([]) === '' && zonesSection(undefined) === '');

    // ---- 2. zone-gap ----
    open(ZBF([IN(), OUT()]));
    let gap = zf('zone-gap');
    ok('a cabled port in no zone: one warn', gap.length === 1 && gap[0].level === 'warn' && isCountedFinding(gap[0]), show(gap.map((f) => f.detail)));
    ok('…naming the port, the firewall and its cable', gap[0].detail === 'GigabitEthernet0/2 is in no security zone: nothing passes between it and the zoned ports.'
      && gap[0].subject === 'R1' && gap[0].check === 'Unzoned port' && show(gap[0].nodeIds) === '["r1"]' && show(gap[0].linkIds) === '["l_web"]', show(gap[0]));
    open(ZBF([IN(), OUT()], (d) => { d.links.find((l) => l.id === 'l_web').medium = 'zigbee'; }));
    ok('a cable that carries no IP is none of its business', zf('zone-gap').length === 0);
    open(ZBF([IN(), OUT()], (d) => { d.links.find((l) => l.id === 'l_web').medium = 'vpn'; }));
    ok('a VPN tunnel is', zf('zone-gap').length === 1);
    open(ZBF([IN(), OUT(), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }]));
    ok('every cabled port zoned: none', zf('zone-gap').length === 0);

    // ---- 3. zone-return ----
    open(ZBF([IN([{ to: 'z2', action: 'pass' }]), OUT(), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }]));
    let ret = zf('zone-return');
    ok('a pass rule with no rule back: an info note', ret.length === 1 && ret[0].level === 'info' && !isCountedFinding(ret[0]) && ret[0].scope === 'z1:z2', show(ret));
    ok('…in words', ret[0].detail === 'Replies to INSIDE → OUTSIDE are dropped: the rule lets traffic one way only. Use inspect, or add OUTSIDE → INSIDE.', ret[0] && ret[0].detail);
    open(ZBF([IN([{ to: 'z2', action: 'pass' }]), OUT([{ to: 'z1', action: 'pass', ports: '9999' }]), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }]));
    ok('a rule back (whatever its ports): none', zf('zone-return').length === 0);
    open(ZBF([IN([{ to: 'z2', action: 'pass' }]), OUT([{ to: 'z1', action: 'drop' }]), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }]));
    ok('a drop back: still the note', zf('zone-return').length === 1);
    open(ZBF([IN([{ to: 'z2', action: 'inspect' }, { to: 'self', action: 'pass' }]), OUT(), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }]));
    ok('inspect, and a pass to the firewall itself: none', zf('zone-return').length === 0);

    // ---- 4. zone-empty ----
    open(ZBF([IN(), OUT(), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }, { id: 'z4', name: 'LAB', device: 'r1' }]));
    let emp = zf('zone-empty');
    ok('a zone with no interface: an info note', emp.length === 1 && emp[0].level === 'info' && emp[0].detail === 'LAB holds no interface.' && emp[0].scope === 'z4', show(emp));
    open(ZBF([IN(), OUT(), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }, { id: 'z4', name: 'LAB', device: 'r1', members: ['i4'] }],
      (d) => { d.nodes[0].interfaces.push(I('i4', 'GigabitEthernet0/3', '172.31.0.1/24')); }));
    emp = zf('zone-empty');
    ok('its interfaces none in use: the note says so', emp.length === 1 && emp[0].detail === 'No interface of LAB has a cable, nor a device on its subnet.', show(emp.map((f) => f.detail)));
    open(ZBF([IN(), OUT(), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }, { id: 'z4', name: 'VOICE', device: 'r1', members: ['i4'] }],
      (d) => { d.nodes[0].interfaces.push(I('i4', 'FastEthernet0/0.20', '10.20.0.1/24')); d.nodes.push(N('ph', 'voip', 'Phone', [I('i1', 'eth0', '10.20.0.5/24')], '10.20.0.1')); d.links.push(L('l_ph', 'sw1', 'p4', 'ph', 'i1')); }));
    ok('a router-on-a-stick sub-interface (no cable, a device on its subnet) is in use', zf('zone-empty').length === 0, show(zf('zone-empty').map((f) => f.detail)));

    // ---- 5. zone-overlap ----
    const way = (d) => { d.nodes.push(N('r4', 'router', 'R4', [I('i1', 'a', '10.1.1.2/8'), I('i2', 'b', '192.168.1.3/24')])); d.links.push(L('l_r4a', 'sw1', 'p9', 'r4', 'i1'), L('l_r4b', 'r4', 'i2', 'r2', 'i9')); };
    open(ZBF([IN(), OUT(), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }], way));
    const ov = zf('zone-overlap');
    ok('a way round R1: one note for the pair, naming R1', ov.length === 1 && ov[0].level === 'info' && show(ov[0].nodeIds) === '["r1"]' && ov[0].scope === 'z1:z2', show(ov.map((f) => f.scope)));
    ok('…and the devices in its words', /devices lie in both INSIDE and OUTSIDE \(.*PC1.*\): there is a way round R1 between them/.test(ov[0].detail), ov[0].detail);

    // ---- 6. The memo and diagnoseDoc ----
    // Asked while the document has a gap, so each answer can tell whose
    // zones were read.
    open(ZBF([IN(), OUT()]));
    ok('(the document has its gap)', zf('zone-gap').length === 1);
    const held = state.zones;
    const scratch = clone(serializeDoc()); scratch.zones = [];
    const dNone = diagnoseDoc(scratch);
    ok('diagnoseDoc reads a copy\'s own zones (none here: no zone finding)', !dNone.findings.some((f) => /^zone-/.test(f.key)));
    ok('…and hands back the document\'s', state.zones === held && zf('zone-gap').length === 1);
    const dAll = clone(serializeDoc()); dAll.zones = [IN(), OUT(), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }];
    ok('…a copy with other zones is read with them (every port zoned: no gap)', !diagnoseDoc(dAll).findings.some((f) => f.key === 'zone-gap'));
    const bare = clone(serializeDoc()); delete bare.zones;
    ok('…a copy with none of its own is read with the document\'s (the gap again)', diagnoseDoc(bare).findings.filter((f) => f.key === 'zone-gap').length === 1);
    TopoZones.setIfaceZone(getNode('r1'), 'i3', 'z1');
    ok('an edit made only in the zone editor changes the findings (the memo)', zf('zone-gap').length === 0 && zoneOfIface(getNode('r1'), 'i3').id === 'z1');

    // ---- 6b. Bonds: a member is in its bond's zone ----
    const bonded = (members) => ZBF([IN(null, members), OUT()], (d) => {
      const r1 = d.nodes[0];
      r1.interfaces[0] = Object.assign(I('b0', 'bond0', '10.1.1.1/8'), { bond: { mode: '802.3ad', members: ['e1', 'e2'] } });
      r1.interfaces.push(I('e1', 'GigabitEthernet0/0', ''), I('e2', 'GigabitEthernet0/1', ''));
      d.links.find((l) => l.id === 'l_r1sw1').sourceIface = 'e1';
      d.links.push(L('l_r1sw1b', 'r1', 'e2', 'sw1', 'p8'));
      d.zones[1].members = ['i2', 'i3'];
    });
    open(bonded(['b0']));
    ok('bond0 in INSIDE: its members\' cables are in it (no gap, no empty zone)', zf('zone-gap').length === 0 && zf('zone-empty').length === 0, show(zf().map((f) => f.detail)));
    ok('…the walk agrees: PC1 reaches the server through R1', TopoTraceTarget.answer('pc1', 'r1').reaches && zoneOfIface(getNode('r1'), 'e1').id === 'z1');
    ok('…and the region holds the LAN', zonesHolding(getNode('pc1')).some((z) => z.id === 'z1'));
    open(bonded(['e1', 'e2']));
    ok('the members zoned themselves: no "holds no interface"', zf('zone-empty').length === 0, show(zf('zone-empty').map((f) => f.detail)));
    open(bonded([]));
    ok('nothing in INSIDE: the bond is the unzoned port, with both its cables', zf('zone-gap').length === 1 && zf('zone-gap')[0].detail.startsWith('bond0 ') && zf('zone-gap')[0].linkIds.slice().sort().join() === 'l_r1sw1,l_r1sw1b', show(zf('zone-gap').map((f) => [f.detail, f.linkIds])));

    // ---- 6d. A router on a stick: zones on sub-interfaces over one trunk ----
    // R1's Fa0/0 has no address and carries two VLANs to Switch1: Fa0/0.10
    // (PC1's subnet) in INSIDE, Fa0/0.20 (a guest's) in GUEST.
    const stick = (guestZoned) => ZBF([IN(null, ['s10']), OUT(), { id: 'z3', name: 'DMZ', device: 'r1', members: ['i3'] }].concat(guestZoned ? [{ id: 'z4', name: 'GUEST', device: 'r1', members: ['s20'] }] : []), (d) => {
      const r1 = d.nodes[0];
      r1.interfaces[0].ip = '';
      r1.interfaces.push(I('s10', 'FastEthernet0/0.10', '10.1.1.1/8'), I('s20', 'FastEthernet0/0.20', '10.20.0.1/24'));
      d.nodes.push(N('g1', 'laptop', 'Guest', [I('i1', 'eth0', '10.20.0.7/24')], '10.20.0.1'));
      d.links.push(L('l_g1', 'sw1', 'p6', 'g1', 'i1'));
      d.nodes.find((n) => n.id === 'sw1').y = 300;   // room for the chip on the trunk
    });
    open(stick(true));
    ok('the trunk itself (no address) is no unzoned port', zf('zone-gap').length === 0, show(zf('zone-gap').map((f) => f.detail)));
    ok('the walk zones by the sub-interface: PC1 (INSIDE) does not reach the guest (no rule)', !TopoTraceTarget.answer('pc1', 'g1').reaches, TopoTraceTarget.answer('pc1', 'g1').why && TopoTraceTarget.answer('pc1', 'g1').why.text);
    ok('…and the regions follow the subnets', zonesHolding(getNode('pc1')).map((z) => z.name).join() === 'INSIDE' && zonesHolding(getNode('g1')).map((z) => z.name).join() === 'GUEST',
      zonesHolding(getNode('pc1')).map((z) => z.name).join() + ' / ' + zonesHolding(getNode('g1')).map((z) => z.name).join());
    const tchip = document.querySelector('.sz-chip[data-link="l_r1sw1"]');
    ok('on the map, the trunk\'s chip says so, not "no zone"', !!tchip && tchip.textContent === 'Fa0/0 · trunk' && tchip.classList.contains('sz-chip-trunk') && !tchip.classList.contains('sz-chip-none'), tchip && tchip.textContent);
    open(stick(false));
    const sg = zf('zone-gap');
    ok('an unzoned sub-interface in use (no cable, a device on its subnet) is said, by its name', sg.length === 1 && sg[0].detail.startsWith('FastEthernet0/0.20 ') && !sg[0].linkIds.length && sg[0].scope === 'if:FastEthernet0/0.20', show(sg.map((f) => [f.detail, f.scope])));

    // ---- 6c. Zones with nothing in them yet ----
    open(ZBF([IN(null, []), OUT(null, [])]));
    ok('zones just made, none holding an interface: no port is called unzoned', zf('zone-gap').length === 0 && zf('zone-empty').length === 2);

    // ---- 7. Accepted ----
    open(ZBF([IN([{ to: 'z2', action: 'pass' }]), OUT()], (d) => { d.nodes[0].interfaces.push(I('i5', 'GigabitEthernet0/5', '172.17.0.1/24')); d.nodes.push(N('cam', 'camera', 'Cam', [I('i1', 'eth0', '172.17.0.9/24')], '172.17.0.1')); d.links.push(L('l_cam', 'r1', 'i5', 'cam', 'i1')); }));
    gap = zf('zone-gap');
    ok('(two unzoned ports, two gaps)', gap.length === 2);
    acceptFindings([gap.find((f) => f.linkIds[0] === 'l_web')], 'The web server is wired for later.');
    gap = zf('zone-gap');
    ok('one accepted: the other stays open', gap.find((f) => f.linkIds[0] === 'l_web').accepted && !gap.find((f) => f.linkIds[0] === 'l_cam').accepted);
    acceptFindings(zf('zone-return'), 'Syslog goes one way.');
    const back = clone(serializeDoc());
    open(back);
    ok('written and read back: still accepted', zf('zone-gap').find((f) => f.linkIds[0] === 'l_web').accepted && zf('zone-return')[0].accepted
      && back.accepted.some((a) => a.check === 'zone-return' && a.scope === 'z1:z2'), show(back.accepted));
    const TM = window.TopoMerge;
    const mine = clone(back);
    mine.accepted = [];
    const theirs = clone(back);
    theirs.zones.forEach((z) => { z.id = z.id === 'z1' ? 'sz77' : 'sz88'; (z.rules || []).forEach((r) => { r.to = r.to === 'z2' ? 'sz88' : r.to === 'z1' ? 'sz77' : r.to; }); });
    theirs.accepted.forEach((a) => { if (a.check === 'zone-return') a.scope = 'sz77:sz88'; });
    const merged = TM.applyMergePlan(clone(mine), TM.planMerge(clone(mine), clone(theirs), null), {});
    const ma = (merged.doc.accepted || []).find((a) => a.check === 'zone-return');
    ok('a merge carries a rule\'s acceptance to the merged zones\' ids, both of them', !!ma && ma.scope === 'z1:z2', show(merged.doc.accepted));
    // A pair of zones accepted in a copy whose ids sort the other way: the
    // merge writes it in this document's order, as the check does.
    open(ZBF([IN(), OUT()], way));
    const ovMine = clone(serializeDoc());
    const ovTheirs = clone(ovMine);
    ovTheirs.zones.forEach((z) => { z.id = z.id === 'z1' ? 'zz9' : 'aa1'; });
    ovTheirs.accepted = [{ check: 'zone-overlap', nodeIds: ['r1'], linkIds: [], scope: 'aa1:zz9', reason: 'One fabric, two VLANs.' }];
    const ovMerged = TM.applyMergePlan(clone(ovMine), TM.planMerge(clone(ovMine), clone(ovTheirs), null), {});
    const oa = (ovMerged.doc.accepted || []).find((a) => a.check === 'zone-overlap');
    ok('…and a pair of zones, sorted again after the ids change', !!oa && oa.scope === 'z1:z2', show(ovMerged.doc.accepted));
    open(ovMerged.doc);
    ok('…so the merged note is still accepted', zf('zone-overlap').length === 1 && !!zf('zone-overlap')[0].accepted);

    // ---- 8. The report ----
    open(ZBF([IN([{ to: 'z2', action: 'pass', ports: '80, 443' }]), OUT([{ to: 'self', action: 'drop' }])], (d) => { d.nodes.push(N('r9', 'router', 'Edge', [I('i1', 'wan', '203.0.113.2/30')])); d.zones.push({ id: 'z9', name: 'WAN', device: 'r9', members: ['i1'] }); }));
    const model = reportModel();
    ok('the model: one entry per zone firewall, in name order', show(model.zones.map((f) => f.name)) === '["Edge","R1"]', show(model.zones.map((f) => f.name)));
    const r1m = model.zones[1];
    ok('…its zones, interfaces and devices', show(r1m.zones) === '[{"name":"INSIDE","ifaces":["FastEthernet0/0 · 10.1.1.1/8"],"devices":3},{"name":"OUTSIDE","ifaces":["Serial4/0 · 192.168.1.1/24"],"devices":4}]', show(r1m.zones));
    ok('…and its grid as the editor reads it', show(r1m.grid) === '[[{"kind":"same"},{"kind":"pass","ports":"80, 443","oneWay":true},{"kind":"allow"}],[{"kind":"drop"},{"kind":"same"},{"kind":"drop"}]]', show(r1m.grid));
    const sec = zonesSection(model.zones);
    ok('the section: its heading, a block per firewall, the grid, the note', /^\s*<h2>Security zones<\/h2>/.test(sec) && (sec.match(/<h3 class="rep-zones">/g) || []).length === 2
      && /Pass one way · <span class="mono">80, 443<\/span> · <i class="muted">replies dropped<\/i>/.test(sec) && /Allow \(no rule\)/.test(sec) && /not as read from a firewall/.test(sec));
    const esc = zonesSection([{ name: '<b>x</b>', zones: [{ name: '<i>', ifaces: ['<s>'], devices: 0 }], grid: [[{ kind: 'same' }, { kind: 'inspect', ports: '<script>' }]] }]);
    ok('…every word escaped', !/<b>x|<i>|<s>|<script>/.test(esc.replace(/<i class="muted">/g, '')) && /&lt;script&gt;/.test(esc));
    const full = reportHtml(model, null, { technical: true });
    ok('the report prints it after Addressing', full.indexOf('<h2>Security zones</h2>') > full.indexOf('<h2>Addressing</h2>') && full.indexOf('<h2>Addressing</h2>') > -1);
    const off = reportHtml(model, null, { technical: true, sections: { zones: false } });
    ok('its own tick takes out exactly it', !off.includes('Security zones') && off.replace(/\s+/g, '') === full.replace(sec, '').replace(/\s+/g, ''));
    const noAddr = reportHtml(model, null, { technical: true, sections: { addressing: false } });
    ok('…and unticking Addressing leaves it', noAddr.includes('<h2>Security zones</h2>') && !noAddr.includes('<h2>Addressing</h2>'));
    ok('it has a tick in the dialog\'s list, on by default', REPORT_SECTIONS.some((s) => s.key === 'zones' && s.on === true && s.label === 'Security zones'));
    const sum = summarySheet(model, {});
    ok('the summary: the unzoned port under What needs attention, in plain words', /A firewall port is in none of its security zones/.test(sum) && /Traffic between that port and the networks in the firewall(?:'|&#0?39;|&#x27;)s zones is blocked/.test(sum), (sum.match(/firewall port[^<]*<[^]*?<\/li>/) || [sum.slice(sum.indexOf('What needs attention'), sum.indexOf('What needs attention') + 600)])[0]);
    ok('(the document has a note too)', zf('zone-return').length === 1 && !isCountedFinding(zf('zone-return')[0]));
    // A note in the summary would be named by its check, having no plain words.
    ok('…and not the notes', !/One-way rule|Empty zone|Two zones/.test(sum) && (sum.match(/firewall port is in none/g) || []).length === 1);

    // ---- 9. 300 devices ----
    await new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = 'tests/fixtures/site300.js'; s.onload = resolve; s.onerror = reject; document.head.appendChild(s); });
    const site = topoSite300();
    const rt = site.nodes.find((n) => n.id === 'rt');
    site.zones = [{ id: 'szUp', name: 'UPLINK', device: 'rt', members: ['i0'] }]
      .concat(rt.interfaces.filter((i) => i.id !== 'i0').map((i, k) => ({ id: `szL${k}`, name: `LAN${k}`, device: 'rt', members: [i.id], rules: [{ to: 'szUp', action: k % 2 ? 'pass' : 'inspect', ports: '80, 443, dns' }] })));
    replaceDocument(site, { origin: 'file' });
    const median = (fn, runs = 3) => { const times = []; for (let i = 0; i < runs; i++) { const t0 = performance.now(); fn(); times.push(performance.now() - t0); } return times.sort((x, y) => x - y)[Math.floor(runs / 2)]; };
    const all = median(() => diagnoseDoc(null));
    ok('the findings with zones on the core router within 400 ms', all <= 400, `${Math.round(all)} ms`);
    let zcount = 0;
    const zms = median(() => { zcount = withLookupPass(zoneFindings).length; });
    ok('the zone checks over 300 devices within 60 ms', zms <= 60 && zcount > 0, `${Math.round(zms)} ms, ${zcount} findings`);

    // ---- 10. Words ----
    const words = ['Unzoned port', '{port} is in no security zone: nothing passes between it and the zoned ports.', 'One-way rule',
      'Replies to {from} → {to} are dropped: the rule lets traffic one way only. Use inspect, or add {to} → {from}.', 'Empty zone', '{zone} holds no interface.',
      'No interface of {zone} has a cable, nor a device on its subnet.', 'Two zones',
      '{name} lies in both {a} and {b}: there is a way round {fw} between them, or both zones reach one switch.',
      '{n} devices lie in both {a} and {b} ({names}): there is a way round {fw} between them, or both zones reach one switch.', 'replies dropped',
      'A firewall port is in none of its security zones', 'Traffic between that port and the networks in the firewall\'s zones is blocked.', 'Security zones'];
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => {
      const miss = words.filter((w) => !window.CarinoI18N.has(loc, w));
      ok(`the words in ${loc}`, miss.length === 0, miss.join(' | '));
    });
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

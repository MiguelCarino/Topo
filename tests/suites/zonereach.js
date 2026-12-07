// Security zones, stage 2: "Does A reach B?" and the Trace obey a zone
// firewall (reachWalk's zone firewall in js/diagnostics.js, zoneReason in
// js/tracetarget.js; docs/security-zones-plan.md). The fixture is the
// textbook IOS zone-based firewall (docs/examples/topo_ios-zone-based-
// firewall.json): R1's FastEthernet0/0 (INSIDE, PC1-PC4 behind Switch1) and
// Serial4/0 (OUTSIDE, toward R2, R3 and the servers).
//   1. without zones: R2 reaches PC2, PC1 reaches the server on 22;
//   2. with INSIDE → OUTSIDE inspected on 80 only: R2 no longer reaches PC2,
//      nor the server PC1, and the reason names R1 and the pair; PC1 reaches
//      the server on 80 (through R1, R2, R3) and with no port named, but not on
//      22, and the reason names the ports; PC1 still reaches PC2 and R1 itself;
//   3. the Trace obeys them (no cable behind R1 lights from R2), and the
//      checks' walks (a port named) stay zone-blind;
//   4. pass one way: the replies need a rule back; with one, it reaches;
//   5. a rule to self: R2 no longer reaches R1, traffic through R1 goes on;
//   6. an interface in no zone: nothing passes between it and a zone;
//   7. the address lists still apply beside the zones;
//   8. the 300-device site with zones on its core router: the trace within
//      100 ms, as the VLAN-aware one (tests/suites/perf.js);
//   9. the reasons are in es, pt-BR, ja and ru.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const TT = window.TopoTraceTarget;
  const I = (id, name, ip) => ({ id, name, ip });
  const N = (id, type, name, ifaces, gw) => ({ id, type, name, x: 0, y: 0, gw: gw || '', dns: '', os: '', notes: '', nat: false, interfaces: ifaces });
  const L = (id, source, sourceIface, target, targetIface) => ({ id, source, target, sourceIface, targetIface });
  const ZBF = (zones, lists) => {
    const nodes = [
      N('r1', 'router', 'R1', [I('i1', 'FastEthernet0/0', '10.1.1.1/8'), I('i2', 'Serial4/0', '192.168.1.1/24')], '192.168.1.2'),
      N('r2', 'router', 'R2', [I('i1', 'Serial4/0', '192.168.1.2/24'), I('i2', 'Serial4/1', '192.168.2.2/24')]),
      N('r3', 'router', 'R3', [I('i1', 'Serial4/1', '192.168.2.1/24'), I('i2', 'FastEthernet0/0', '30.1.1.1/8')], '192.168.2.2'),
      N('sw1', 'switch', 'Switch1', []), N('sw2', 'switch', 'Switch2', [])];
    const links = [L('l_r1r2', 'r1', 'i2', 'r2', 'i1'), L('l_r2r3', 'r2', 'i2', 'r3', 'i1'), L('l_r1sw1', 'r1', 'i1', 'sw1', 'p1'), L('l_r3sw2', 'r3', 'i2', 'sw2', 'p1')];
    [1, 2, 3, 4].forEach((k) => { nodes.push(N(`pc${k}`, 'pc', `PC${k}`, [I('i1', 'eth0', `10.1.1.${9 + k}/8`)], '10.1.1.1')); links.push(L(`l_pc${k}`, 'sw1', `p${k + 1}`, `pc${k}`, 'i1')); });
    [0, 1, 2, 3].forEach((k) => { nodes.push(N(`s${k}`, 'server', k ? `server${k}` : 'server', [I('i1', 'eth0', `30.1.1.${10 + k}/8`)], '30.1.1.1')); links.push(L(`l_s${k}`, 'sw2', `p${k + 2}`, `s${k}`, 'i1')); });
    return Object.assign({ v: DOC_VERSION, nodes, links }, zones ? { zones } : {}, lists ? { lists } : {});
  };
  const INSIDE = (rules) => Object.assign({ id: 'szIn', name: 'INSIDE', device: 'r1', members: ['i1'] }, rules ? { rules } : {});
  const OUTSIDE = (rules, members = ['i2']) => Object.assign({ id: 'szOut', name: 'OUTSIDE', device: 'r1', members }, rules ? { rules } : {});
  const open = (doc) => { replaceDocument(doc, { origin: 'file', docId: 'doc-zonereach' }); renderCanvasOnly(); };
  const A = (a, b, port) => TT.answer(a, b, port || '');
  try {
    setLocale('en');
    const heldVlan = state.settings.traceVlan;

    // ---- 1. Without zones ----
    open(ZBF());
    ok('without zones, R2 reaches PC2', A('r2', 'pc2').reaches);
    ok('…and PC1 reaches the server on 22', A('pc1', 's0', '22').reaches);

    // ---- 2. INSIDE → OUTSIDE inspected on 80 ----
    open(ZBF([INSIDE([{ to: 'szOut', action: 'inspect', ports: '80' }]), OUTSIDE()]));
    ok('the zones are read', state.zones.length === 2 && isZoneFirewall(getNode('r1')));
    let a = A('r2', 'pc2');
    ok('R2 no longer reaches PC2 (the walk arrives on Serial4/0, OUTSIDE)', !a.reaches);
    ok('…and the reason names R1 and the pair', a.why && a.why.key === 'zone' && a.why.text === 'R1 drops OUTSIDE → INSIDE: no rule for that pair.' && a.why.nodeId === 'r1', show(a.why));
    ok('…and the zones it is about', a.why && show(a.why.zoneIds) === '["szOut","szIn"]', a.why && show(a.why.zoneIds));
    a = A('s0', 'pc1');
    ok('the server does not reach PC1, for the same reason', !a.reaches && a.why.key === 'zone' && /OUTSIDE → INSIDE/.test(a.why.text), a.why && a.why.text);
    a = A('pc1', 's0', '80');
    ok('PC1 reaches the server on 80, through R1, R2 and R3', a.reaches && show(a.path.nodes) === '["pc1","sw1","r1","r2","r3","sw2","s0"]', a.reaches && show(a.path.nodes));
    ok('…and with no port named (the rule allows some ports)', A('pc1', 's0').reaches);
    a = A('pc1', 's0', '22');
    ok('…but not on 22', !a.reaches);
    ok('…and the reason names the ports', a.why && a.why.key === 'zone' && a.why.text === 'R1 lets INSIDE → OUTSIDE through on 80 only.', a.why && a.why.text);
    ok('PC1 still reaches PC2, which R1 is not between', A('pc1', 'pc2', '22').reaches);
    ok('PC1 and R2 reach R1 itself (no rule to self: it passes)', A('pc1', 'r1').reaches && A('r2', 'r1').reaches);
    ok('R2 reaches R3 and the servers, which R1 is not between', A('r2', 's0').reaches);

    // ---- 3. The Trace and the checks ----
    state.settings.traceVlan = false;
    const trace = calculateReachability('r2');
    ok('the Trace from R2 obeys the zones: no PC, no cable behind R1 lit', !trace.reachableNodes.has('pc2') && !trace.reachableLinks.has('l_pc2') && !trace.reachableLinks.has('l_r1sw1')
      && trace.reachableNodes.has('r1') && trace.reachableLinks.has('l_r1r2'), show([...trace.reachableLinks]));
    const fromPc = calculateReachability('pc1');
    ok('the Trace from PC1 (no port): the servers, through R1', fromPc.reachableNodes.has('s0') && fromPc.reachableLinks.has('l_r1r2'));
    ok('…and it says what R1 refused, if anything', Array.isArray(trace.zoneBlocks) && trace.zoneBlocks.some((x) => x.fw === 'r1' && x.verdict.reason === 'no-rule'));
    const check = calculateReachability('r2', { port: '' });
    ok('the checks\' walk (a port named) is zone-blind, for now', check.reachableNodes.has('pc2'));
    ok('…unless it asks', !calculateReachability('r2', { port: '', zones: true }).reachableNodes.has('pc2'));
    state.settings.traceVlan = heldVlan;

    // ---- 4. Pass one way ----
    open(ZBF([INSIDE([{ to: 'szOut', action: 'pass' }]), OUTSIDE()]));
    a = A('pc1', 's0', '443');
    ok('pass with no rule back: PC1 does not reach the server', !a.reaches && a.why.key === 'zone' && a.why.text === 'R1 lets INSIDE → OUTSIDE through one way only: the replies have no rule back.', a.why && a.why.text);
    open(ZBF([INSIDE([{ to: 'szOut', action: 'pass' }]), OUTSIDE([{ to: 'szIn', action: 'pass', ports: '9999' }])]));
    ok('…with a rule back (whatever its ports), it does', A('pc1', 's0', '443').reaches);
    a = A('s0', 'pc1', '443');
    ok('…and the way in follows that rule\'s ports', !a.reaches && /9999 only/.test(a.why.text), a.why && a.why.text);

    // ---- 5. A rule to self ----
    open(ZBF([INSIDE([{ to: 'szOut', action: 'inspect' }]), OUTSIDE([{ to: 'self', action: 'drop' }])]));
    a = A('r2', 'r1');
    ok('OUTSIDE → self dropped: R2 no longer reaches R1', !a.reaches && a.why.key === 'zone' && a.why.text === 'R1 drops traffic from OUTSIDE to itself.', a.why && a.why.text);
    ok('…traffic through R1 goes on', A('pc1', 's0', '22').reaches);
    ok('…and INSIDE still reaches R1', A('pc1', 'r1').reaches);

    // ---- 6. An interface in no zone ----
    open(ZBF([INSIDE([{ to: 'szOut', action: 'inspect' }]), OUTSIDE(null, [])]));
    a = A('pc1', 's0');
    ok('Serial4/0 in no zone: PC1 does not reach the server', !a.reaches);
    ok('…and the reason names the port', a.why && a.why.key === 'zone' && a.why.text === 'R1 drops it: Serial4/0 is in no security zone, so nothing passes between it and INSIDE.', a.why && a.why.text);
    a = A('r2', 'pc1');
    ok('…nor the other way', !a.reaches && /Serial4\/0 is in no security zone/.test(a.why.text), a.why && a.why.text);

    // ---- 7. The address lists beside them ----
    const lists = [{ id: 'al1', name: 'Inside', members: ['10.0.0.0/8'] }, { id: 'al2', name: 'Servers', members: ['30.0.0.0/8'], blocked: ['al1'] }];
    open(ZBF([INSIDE([{ to: 'szOut', action: 'inspect' }]), OUTSIDE([{ to: 'szIn', action: 'inspect' }])], lists));
    a = A('s0', 'pc1');
    ok('zones that allow it: the address lists still block it, and say so', !a.reaches && a.why.key === 'list', a.why && a.why.key);
    ok('…and what neither blocks reaches', A('pc1', 's0', '22').reaches);

    // ---- 8. 300 devices ----
    await new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = 'tests/fixtures/site300.js'; s.onload = resolve; s.onerror = reject; document.head.appendChild(s); });
    const site = topoSite300();
    const rt = site.nodes.find((n) => n.id === 'rt');
    site.zones = [{ id: 'szUp', name: 'UPLINK', device: 'rt', members: ['i0'], rules: [] }]
      .concat(rt.interfaces.filter((i) => i.id !== 'i0').map((i, k) => ({ id: `szL${k}`, name: `LAN${k}`, device: 'rt', members: [i.id], rules: [{ to: 'szUp', action: 'inspect', ports: '80, 443, dns' }] })));
    site.zones.forEach((z) => { if (!z.rules.length) delete z.rules; });
    replaceDocument(site, { origin: 'file' });
    ok('the site has its zones', state.zones.length === rt.interfaces.length && state.nodes.length === 300, String(state.zones.length));
    const median = (fn, runs = 3) => { const times = []; for (let i = 0; i < runs; i++) { const t0 = performance.now(); fn(); times.push(performance.now() - t0); } return times.sort((x, y) => x - y)[Math.floor(runs / 2)]; };
    const pc = state.nodes.find((n) => n.type === 'pc');
    let r;
    const ms = median(() => { r = withLookupPass(() => calculateReachability(pc.id, { port: '', vlan: true, zones: true })); });
    ok(`the zone-aware trace from a PC within 100 ms`, ms <= 100, `${Math.round(ms)} ms`);
    ok('…which reaches the way out, and no other LAN', r.reachableNodes.has('fw') && !state.nodes.some((n) => n.type === 'voip' && r.reachableNodes.has(n.id) && !getValidIps(n).some((x) => getValidIps(pc).some((y) => x.networkStr === y.networkStr))));
    const msRt = median(() => withLookupPass(() => calculateReachability('rt', { port: '', vlan: true, zones: true })));
    ok(`the zone-aware trace from the core router within 100 ms`, msRt <= 100, `${Math.round(msRt)} ms`);

    // ---- 9. Words ----
    const words = ['a cable bound to no port', '{fw} drops {from} → {to}: no rule for that pair.', '{fw} lets {from} → {to} through on {ports} only.',
      '{fw} lets {from} → {to} through one way only: the replies have no rule back.', '{fw} drops it: {port} is in no security zone, so nothing passes between it and {zone}.',
      '{fw} drops traffic from {from} to itself.', '{fw} drops {from} → {to}: its rule says so.'];
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => {
      const miss = words.filter((w) => !window.CarinoI18N.has(loc, w));
      ok(`the reasons in ${loc}`, miss.length === 0, miss.join(' | '));
    });
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

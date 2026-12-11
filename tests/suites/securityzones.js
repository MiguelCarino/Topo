// Security zones, stage 1: the format and the model (document v22;
// docs/security-zones-plan.md; ZONE_FIELDS, normalizeZones, serializeZones,
// zoneVerdict and zoneConnection in js/model.js). Nothing is drawn yet.
//   1. the version: 22, its schema named and published, a v21 document opens
//      with only its `v` changed and writes no zones, a newer one read-only;
//   2. reading: a name and a device required; a name once per device,
//      whatever the case (another device may reuse it); a member that is no
//      interface of the device, or is in another of its zones, dropped; a rule
//      to a zone the device lacks, to itself, or with an unknown action,
//      dropped; one rule per target; 'self' is never an id; ports kept as
//      written, never on a drop; colour 0 to 7;
//   3. writing: no key with no zones; saved, read back and saved again is the
//      same text; a zone whose device has gone, or a member that is no longer
//      an interface, is not written;
//   4. the helpers: zonesOn, isZoneFirewall, zoneOfIface;
//   5. zoneVerdict: same zone, a rule (limited to ports, or not), no rule, a
//      drop, a zoned and an unzoned interface, two unzoned, to and from the
//      firewall itself, ports that read as none;
//   6. zoneConnection: 'pass' needs a rule back, 'inspect' does not;
//   7. merge: a zone is matched by its device and name, whatever its id, and
//      its interfaces and rules follow the merged ids;
//   8. the schema: securityZone has every field, the actions, the limits; the
//      document lists `zones`; isDocShape refuses zones that are not a list.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const I = (id, name, ip) => ({ id, name, ip: ip || '' });
  const N = (id, type, ifaces) => ({ id, type, name: id.toUpperCase(), x: 0, y: 0, gw: '', dns: '', os: '', notes: '', nat: false, interfaces: ifaces });
  // The textbook diagram (docs/examples/topo_ios-zone-based-firewall.json):
  // R1 is the firewall, Fa0/0 inside, Se4/0 and Se4/1 outside.
  const R1 = () => N('r1', 'router', [I('f0', 'Fa0/0', '10.1.1.1/8'), I('s0', 'Se4/0', '20.1.1.1/30'), I('s1', 'Se4/1', '20.1.2.1/30'), I('u', 'Gi0/2', '172.16.0.1/24')]);
  const R2 = () => N('r2', 'router', [I('s0', 'Se4/0', '20.1.1.2/30'), I('f0', 'Fa0/0', '30.1.1.1/8')]);
  const ZDOC = () => ({ v: 22, nodes: [R1(), R2()], links: [],
    zones: [
      { id: 'sz1', name: 'INSIDE', device: 'r1', members: ['f0'], rules: [{ to: 'sz2', action: 'inspect', ports: '80, 443, dns' }], color: 1 },
      { id: 'sz2', name: 'OUTSIDE', device: 'r1', members: ['s0', 's1'] }
    ] });
  const open = (doc) => { replaceDocument(doc, { origin: 'file', docId: 'doc-securityzones' }); renderCanvasOnly(); };
  const saved = () => JSON.parse(JSON.stringify(serializeDoc()));
  try {
    setLocale('en');
    // ---- 1. The version ----
    ok('the document version is 22 or later', DOC_VERSION >= 22);
    ok('the schema it names is the current one', topoSchemaUrl() === `https://topo.carino.systems/schema/topo-v${DOC_VERSION}.json`);
    const schema = JSON.parse(await (await fetch(`schema/topo-v${DOC_VERSION}.json`)).text());
    ok('…and that file says so', schema.$id === topoSchemaUrl() && new RegExp(`document version ${DOC_VERSION}`).test(schema.description));
    const v21 = { v: 21, nodes: [R1()], links: [], lists: [{ id: 'al1', name: 'Cameras', members: ['10.0.0.0/24'] }] };
    const frozen = show(v21);
    const m = migrateDoc(v21);
    ok('a v21 document migrates with nothing but its v changed, input untouched', m.from === 21 && !m.newer && m.doc.v === DOC_VERSION && show(v21) === frozen
      && show(Object.assign({}, m.doc, { v: 21 })) === frozen);
    open(v21);
    ok('saved, it writes no zones', saved().v === DOC_VERSION && !('zones' in saved()) && state.zones.length === 0);
    const vNext = { v: DOC_VERSION + 1, nodes: [R1()], links: [], zones: [{ id: 'sz1', name: 'X', device: 'r1', future: true }] };
    ok('a newer document is newer', migrateDoc(vNext).newer === true);
    open(vNext);
    ok('…and opens read-only, kept as it arrived', !!state.readOnly && show(state.readOnly.doc) === show(vNext));
    state.readOnly = null;

    // ---- 2. Reading ----
    const z = (list, nodes) => normalizeZones(list, nodes || [R1(), R2()]);
    ok('the example reads as written', show(z(ZDOC().zones)) === show(ZDOC().zones), show(z(ZDOC().zones)));
    ok('a name and a device the document has are required', z([{ name: 'A', device: 'r1' }, { name: '', device: 'r1' }, { name: 'B', device: 'gone' }, { name: 'C' }, 'x', null, [1]]).map((x) => x.name).join() === 'A');
    ok('a name once per device, whatever the case', z([{ name: 'INSIDE', device: 'r1' }, { name: 'inside', device: 'r1' }, { name: 'Inside', device: 'r2' }]).map((x) => `${x.device}:${x.name}`).join() === 'r1:INSIDE,r2:Inside');
    const mem = z([{ id: 'a', name: 'A', device: 'r1', members: ['f0', 'nope', 'f0', 's0'] }, { id: 'b', name: 'B', device: 'r1', members: ['s0', 's1'] }, { id: 'c', name: 'C', device: 'r2', members: ['s0'] }]);
    ok('a member that is no interface of the device goes, and one interface is in one zone', show(mem.map((x) => x.members)) === '[["f0","s0"],["s1"],["s0"]]', show(mem.map((x) => x.members)));
    const rules = z([{ id: 'a', name: 'A', device: 'r1', rules: [{ to: 'b', action: 'PASS', ports: ' 22 ' }, { to: 'b', action: 'drop' }, { to: 'a', action: 'inspect' }, { to: 'c', action: 'inspect' },
      { to: 'self', action: 'drop', ports: '22' }, { to: 'b2', action: 'allow' }, { action: 'inspect' }, 'x'] }, { id: 'b', name: 'B', device: 'r1' }, { id: 'c', name: 'C', device: 'r2' }]);
    ok('one rule per target; to itself, to another device\'s zone, an unknown action: dropped', show(rules[0].rules) === '[{"to":"b","action":"pass","ports":"22"},{"to":"self","action":"drop"}]', show(rules[0].rules));
    ok('…and no rules left is no key', !('rules' in rules[1]));
    const self = z([{ id: 'self', name: 'S', device: 'r1' }]);
    ok('\'self\' is never a zone\'s id', self.length === 1 && self[0].id !== 'self' && /^sz/.test(self[0].id), self[0].id);
    ok('a duplicate id gets a new one', (() => { const d = z([{ id: 'q', name: 'A', device: 'r1' }, { id: 'q', name: 'B', device: 'r1' }]); return d[0].id === 'q' && d[1].id !== 'q'; })());
    const col = z([{ name: 'A', device: 'r1', color: 3 }, { name: 'B', device: 'r1', color: '7' }, { name: 'C', device: 'r1', color: 8 }, { name: 'D', device: 'r1', color: -1 }, { name: 'E', device: 'r1', color: 1.5 }]);
    ok('a colour is a slot 0 to 7', show(col.map((x) => x.color)) === '[3,7,null,null,null]', show(col.map((x) => x.color)));
    const long = z([{ name: 'N'.repeat(60), device: 'r1', rules: [], notes: ' a\u0000b ' }]);
    ok('the name is cut at 40, notes cleaned', long[0].name.length === ZONE_NAME_MAX && ZONE_NAME_MAX === 40 && long[0].notes === 'a b' && !('rules' in long[0]), show(long[0]));
    const many = z(Array.from({ length: 70 }, (_, i) => ({ name: `Z${i}`, device: 'r1' })));
    ok('at most 64 zones', many.length === ZONE_MAX && ZONE_MAX === 64);

    // ---- 3. Writing ----
    open({ v: 22, nodes: [R1()], links: [] });
    ok('no zones: no key', !('zones' in saved()));
    open(ZDOC());
    const one = show(serializeDoc());
    open(JSON.parse(one));
    ok('saved, read back and saved again is the same text', show(serializeDoc()) === one);
    ok('…with the zones as written', show(saved().zones) === show(ZDOC().zones), show(saved().zones));
    getNode('r1').interfaces = getNode('r1').interfaces.filter((i) => i.id !== 's1');
    ok('a member no longer an interface is not written', show(saved().zones[1].members) === '["s0"]');
    state.nodes = state.nodes.filter((n) => n.id !== 'r1');
    ok('a zone whose device has gone is not written', !('zones' in saved()));

    // ---- 4. The helpers ----
    open(ZDOC());
    const r1 = getNode('r1'), r2 = getNode('r2');
    ok('zonesOn: a device\'s zones', zonesOn(r1).map((x) => x.name).join() === 'INSIDE,OUTSIDE' && zonesOn(r2).length === 0 && zonesOn(null).length === 0);
    ok('isZoneFirewall', isZoneFirewall(r1) && !isZoneFirewall(r2));
    ok('zoneOfIface', zoneOfIface(r1, 'f0').name === 'INSIDE' && zoneOfIface(r1, 's1').name === 'OUTSIDE' && zoneOfIface(r1, 'u') === null && zoneOfIface(r2, 's0') === null);
    ok('zoneById and zoneLabel', zoneLabel(zoneById('sz2')) === 'OUTSIDE' && zoneById('nope') === null && zoneLabel(null) === '');

    // ---- 5. zoneVerdict ----
    const V = (inI, outI, port, zones) => { const v = zoneVerdict(r1, inI, outI, port, zones); return `${v.allow ? 'allow' : 'drop'}:${v.reason}${v.limited ? ':limited' : ''}`; };
    ok('a device with no zones: nothing to say', (() => { const v = zoneVerdict(r2, 's0', 'f0', '22'); return v.allow && v.reason === 'no-zones'; })());
    ok('INSIDE → OUTSIDE on 80: the rule, limited to its ports', V('f0', 's0', '80') === 'allow:rule:limited');
    ok('…on dns and https by name', V('f0', 's0', 'dns') === 'allow:rule:limited' && V('f0', 's0', 'https') === 'allow:rule:limited');
    ok('…on 22: not one of its ports', V('f0', 's0', '22') === 'drop:port:limited');
    ok('…any traffic: allowed, limited', V('f0', 's0') === 'allow:rule:limited');
    ok('OUTSIDE → INSIDE: no rule, dropped', V('s0', 'f0', '80') === 'drop:no-rule');
    ok('within OUTSIDE: passes', V('s0', 's1', '22') === 'allow:same-zone');
    ok('a zoned and an unzoned interface: dropped, both ways', V('f0', 'u') === 'drop:zone-gap' && V('u', 's0') === 'drop:zone-gap');
    const v = zoneVerdict(r1, 's0', 'f0', '80');
    ok('the verdict names the two zones', v.from && v.from.name === 'OUTSIDE' && v.to && v.to.name === 'INSIDE' && v.rule === null);
    const unz = [{ id: 'a', name: 'A', device: 'r1', members: ['f0'] }];
    ok('two unzoned interfaces pass, as on any router', zoneVerdict(r1, 's0', 'u', '22', unz).allow && zoneVerdict(r1, 's0', 'u', '22', unz).reason === 'unzoned');
    ok('to and from the firewall itself: passes with no rule', V('s0', null, '22') === 'allow:self' && V(null, 's0', '22') === 'allow:self' && V('u', null) === 'allow:self');
    const toSelf = normalizeZones([{ id: 'a', name: 'OUT', device: 'r1', members: ['s0'], rules: [{ to: 'self', action: 'drop' }] },
      { id: 'b', name: 'IN', device: 'r1', members: ['f0'], rules: [{ to: 'self', action: 'inspect', ports: '22' }] }], state.nodes);
    ok('…unless a rule to self says otherwise', V('s0', null, '22', toSelf) === 'drop:rule' && V('f0', null, '22', toSelf) === 'allow:rule:limited' && V('f0', null, '80', toSelf) === 'drop:port:limited');
    const dropRule = normalizeZones([{ id: 'a', name: 'A', device: 'r1', members: ['f0'], rules: [{ to: 'b', action: 'drop', ports: '80' }] }, { id: 'b', name: 'B', device: 'r1', members: ['s0'] }], state.nodes);
    ok('a drop rule drops, whatever the port (and keeps no ports)', V('f0', 's0', '80', dropRule) === 'drop:rule' && !('ports' in dropRule[0].rules[0]));
    const badPorts = normalizeZones([{ id: 'a', name: 'A', device: 'r1', members: ['f0'], rules: [{ to: 'b', action: 'inspect', ports: 'nothing' }] }, { id: 'b', name: 'B', device: 'r1', members: ['s0'] }], state.nodes);
    ok('ports that read as none limit the rule to nothing, never to everything', V('f0', 's0', '80', badPorts) === 'drop:port:limited' && V('f0', 's0', undefined, badPorts) === 'drop:port:limited');

    // ---- 6. zoneConnection ----
    const passOnly = normalizeZones([{ id: 'a', name: 'IN', device: 'r1', members: ['f0'], rules: [{ to: 'b', action: 'pass' }] }, { id: 'b', name: 'OUT', device: 'r1', members: ['s0'] }], state.nodes);
    const c1 = zoneConnection(r1, 'f0', 's0', '443', passOnly);
    ok('pass with no rule back: the replies are dropped', !c1.allow && c1.reason === 'no-return' && c1.back && c1.back.reason === 'no-rule');
    const passBoth = normalizeZones([{ id: 'a', name: 'IN', device: 'r1', members: ['f0'], rules: [{ to: 'b', action: 'pass' }] }, { id: 'b', name: 'OUT', device: 'r1', members: ['s0'], rules: [{ to: 'a', action: 'pass', ports: '9999' }] }], state.nodes);
    ok('pass with a rule back (any of its ports): allowed', zoneConnection(r1, 'f0', 's0', '443', passBoth).allow);
    ok('inspect: the replies come back on their own', zoneConnection(r1, 'f0', 's0', '443').allow && zoneConnection(r1, 'f0', 's0', '443').reason === 'rule');
    ok('a way there that is dropped stays dropped', zoneConnection(r1, 's0', 'f0', '443').reason === 'no-rule');

    // ---- 7. Merge ----
    const TM = window.TopoMerge;
    const mine = ZDOC();
    const theirs = ZDOC();
    theirs.zones = [{ id: 'sz77', name: 'inside', device: 'r1', members: ['f0', 'u'], rules: [{ to: 'sz88', action: 'inspect', ports: '80, 443, dns' }], color: 1 },
      { id: 'sz88', name: 'OUTSIDE', device: 'r1', members: ['s0', 's1'] }];
    const plan = TM.planMerge(clone(mine), clone(theirs), null);
    const zi = plan.items.filter((i) => i.kind === 'zones');
    ok('a zone is matched by its device and name, whatever its id', zi.length === 2 && !zi.some((i) => i.status === 'added'), show(zi.map((i) => `${i.key}:${i.status}`)));
    const res = TM.applyMergePlan(clone(mine), plan, {});
    const rz = (res.doc.zones || []);
    ok('…merged, still two zones, the rule still pointing at OUTSIDE', rz.length === 2 && rz[0].rules && rz[0].rules[0].to === rz.find((x) => x.name === 'OUTSIDE').id, show(rz));
    const other = { v: 22, nodes: [R1()], links: [], zones: [{ id: 'sz1', name: 'DMZ', device: 'r1', members: ['u'] }] };
    const p2 = TM.planMerge(clone(mine), clone(other), null);
    ok('an id match under another name is another zone', p2.items.some((i) => i.kind === 'zones' && i.status === 'added'), show(p2.items.filter((i) => i.kind === 'zones').map((i) => `${i.key}:${i.status}`)));

    // ---- 8. The schema ----
    const def = schema.$defs.securityZone;
    ok('securityZone lists every field, and no other', show(Object.keys(def.properties).sort()) === show(ZONE_FIELDS.map((f) => f.key).sort()) && def.additionalProperties === false);
    ok('…the actions, the limits', show(def.properties.rules.items.properties.action.enum) === show(ZONE_ACTIONS) && def.properties.rules.maxItems === ZONE_RULES_MAX
      && def.properties.members.maxItems === ZONE_MEMBERS_MAX && def.properties.name.maxLength === ZONE_NAME_MAX && def.properties.color.maximum === ZONE_COLORS - 1);
    ok('the document lists zones', schema.$defs.document.properties.zones.items.$ref === '#/$defs/securityZone' && schema.$defs.document.properties.zones.maxItems === ZONE_MAX);
    ok('isDocShape refuses zones that are not a list', isDocShape({ nodes: [], zones: [] }) && !isDocShape({ nodes: [], zones: {} }));
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    state.readOnly = null;
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

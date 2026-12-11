// Energy use, stage 1: the format and the arithmetic (document v23;
// docs/energy-use-plan.md; powerW and powerHours in NODE_FIELDS and
// GROUP_FIELDS, asBill and billDays in js/model.js, energyTotals in
// js/energy.js). Nothing is drawn yet.
//   1. the version: 23, its schema published, a v22 document opens with only
//      its `v` changed, a v24 one read-only;
//   2. reading and writing: watts and hours on devices and groups, none on a
//      cloud, a VM or a container; a bill read as it must be or not at all;
//      saved and read back the same;
//   3. what is typed: watts as PoE's ("12,5", "450 W"), hours ("8 h"), the
//      bill's kWh with thousands separators and never a decimal;
//   4. the plan's worked example to the decimal;
//   5. the rules one by one: planned and retired left out, PoE inside its
//      box, an area's whole use and its breakdown, a breakdown over the
//      figure, an area that is only its devices, the remainder, a declared
//      total over the bill, nothing scaled;
//   6. the spreadsheets: devices.csv and groups.csv round trips, "none" clears,
//      a VM's watts refused with a note;
//   7. merge: the bill is one value, the later one wins, the same last day
//      with other figures is one conflict; the change list says it;
//   8. the schema lists every new key.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const near = (a, b) => a !== null && b !== null && Math.abs(a - b) < 1e-6;
  const N = (id, type, more) => Object.assign({ id, type, name: id.toUpperCase(), x: 0, y: 0, gw: '', dns: '', os: '', notes: '', nat: false, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] }, more || {});
  const open = (doc) => { replaceDocument(doc, { origin: 'file', docId: 'doc-energy' }); renderCanvasOnly(); };
  const saved = () => JSON.parse(JSON.stringify(serializeDoc()));
  // The plan's worked example: 60 days, 412 kWh; the server room declares
  // 150 W, inside it the router, the switch (feeding the camera over PoE)
  // and the NAS; a PC on 8 hours a day; a printer with no figure.
  const BILL = { from: '2026-09-15', to: '2026-11-13', kwh: 412 };
  const EX = () => ({ v: 23, bill: clone(BILL),
    groups: [{ id: 'g1', name: 'Server room', kind: 'room', powerW: 150 }],
    nodes: [N('router', 'router', { group: 'g1', powerW: 12 }), N('sw', 'switch', { group: 'g1', powerW: 45, portCount: 8, portAttrs: { p2: { poe: 'af' } }, interfaces: [] }),
      N('cam', 'camera', { group: 'g1', poeDraw: 6.49 }), N('nas', 'server', { group: 'g1', powerW: 30 }),
      N('pc', 'pc', { powerW: 120, powerHours: 8 }), N('printer', 'printer')],
    links: [{ id: 'l1', source: 'sw', target: 'cam', sourceIface: 'p2', targetIface: 'i1' }] });
  try {
    setLocale('en');
    // ---- 1. The version ----
    ok('the document version is 23', DOC_VERSION === 23);
    ok('the schema it names is topo-v23.json', topoSchemaUrl() === 'https://topo.carino.systems/schema/topo-v23.json');
    const schema = JSON.parse(await (await fetch('schema/topo-v23.json')).text());
    ok('…and that file says so', schema.$id === topoSchemaUrl() && /document version 23/.test(schema.description));
    const v22 = { v: 22, nodes: [N('a', 'pc')], links: [] };
    const frozen = show(v22);
    const m = migrateDoc(v22);
    ok('a v22 document migrates with nothing but its v changed, input untouched', m.from === 22 && !m.newer && m.doc.v === 23 && show(v22) === frozen
      && show(Object.assign({}, m.doc, { v: 22 })) === frozen);
    open(v22);
    ok('saved, it writes no bill and no power', saved().v === 23 && !('bill' in saved()) && !/power/.test(show(saved())));
    ok('a v24 document is newer', migrateDoc({ v: 24, nodes: [] }).newer === true);

    // ---- 2. Reading and writing ----
    open({ v: 23, bill: { from: ' 2026-09-15 ', to: '2026-11-13', kwh: '412' }, groups: [{ id: 'g', name: 'G', kind: 'room', powerW: '75.5', powerHours: 10 }],
      nodes: [N('a', 'pc', { powerW: 120.125, powerHours: 8.25 }), N('v', 'vm', { powerW: 30 }), N('c', 'cloud', { powerW: 5 }), N('k', 'container', { powerHours: 4 }),
        N('x', 'server', { powerW: 0, powerHours: 25 }), N('y', 'server', { powerW: 100000 })], links: [] });
    const s1 = saved();
    const nd = (id) => s1.nodes.find((n) => n.id === id);
    ok('a device keeps its watts to two decimals and its hours to one', nd('a').powerW === 120.13 && nd('a').powerHours === 8.3, show(nd('a')));
    ok('a VM, a cloud and a container hold none', !('powerW' in nd('v')) && !('powerW' in nd('c')) && !('powerHours' in nd('k')));
    ok('0 W, 25 hours and 100 000 W are no figures', !('powerW' in nd('x')) && !('powerHours' in nd('x')) && !('powerW' in nd('y')));
    ok('a group keeps its own', s1.groups[0].powerW === 75.5 && s1.groups[0].powerHours === 10, show(s1.groups[0]));
    ok('the bill is read trimmed, its kWh a number', show(s1.bill) === show({ from: '2026-09-15', to: '2026-11-13', kwh: 412 }), show(s1.bill));
    open(s1);
    ok('saved, read back and saved again is the same text', show(saved()) === show(s1));
    const bad = [{ from: '2026-11-13', to: '2026-09-15', kwh: 1 }, { from: '2026-09-15', to: '2026-11-13', kwh: 0 }, { from: '2026-09-15', to: '2026-11-13', kwh: 1.5 },
      { from: '2026-02-30', to: '2026-03-01', kwh: 5 }, { from: '2025-01-01', to: '2026-12-31', kwh: 5 }, { to: '2026-11-13', kwh: 5 }, 'x', [1]];
    ok('a bill backwards, of no kWh, of part of one, on a day that is none, over 550 days or missing a date is no bill', bad.every((b) => asBill(b) === undefined), show(bad.map(asBill)));
    ok('the bill\'s days count both ends', billDays({ from: '2026-09-15', to: '2026-11-13' }) === 60 && billDays({ from: '2026-01-01', to: '2026-01-01' }) === 1
      && billDays({ from: '2026-03-01', to: '2026-03-31' }) === 31, String(billDays({ from: '2026-09-15', to: '2026-11-13' })));
    open({ v: 23, nodes: [], links: [] });
    ok('a document with no bill leaves none behind from the last one', state.bill === null && !('bill' in saved()));

    // ---- 3. What is typed ----
    ok('watts as PoE reads them', powerWFromText('12,5') === 12.5 && powerWFromText('450 W') === 450 && powerWFromText('30000') === 30000 && powerWFromText('0') === null && powerWFromText('1,234') === null);
    ok('hours a day', powerHoursFromText('8') === 8 && powerHoursFromText('8 h') === 8 && powerHoursFromText('7,5') === 7.5 && powerHoursFromText('24') === 24 && powerHoursFromText('25') === null && powerHoursFromText('0') === null);
    ok('the bill\'s kWh: whole, with or without thousands separators', billKwhFromText('1250') === 1250 && billKwhFromText('1,250') === 1250 && billKwhFromText('1.250') === 1250
      && billKwhFromText('1 250 kWh') === 1250 && billKwhFromText('12,500,000') === 12500000, [billKwhFromText('1,250'), billKwhFromText('1 250 kWh')].join());
    ok('…and never a decimal, which a bill does not print', billKwhFromText('1,25') === null && billKwhFromText('1.2') === null && billKwhFromText('12,50') === null && billKwhFromText('0') === null && billKwhFromText('') === null);

    // ---- 4. The worked example ----
    open(EX());
    const e = energyTotals();
    ok('60 days, 412 kWh', e.bill && e.bill.days === 60 && e.bill.kwh === 412, show(e.bill));
    ok('the router, the switch, the NAS and the PC, most kWh first', show(e.devices.map((d) => d.id)) === '["sw","pc","nas","router"]', show(e.devices.map((d) => d.id)));
    ok('…17.28, 64.8, 43.2 and 57.6 kWh', near(e.devices.find((d) => d.id === 'router').kwh, 17.28) && near(e.devices.find((d) => d.id === 'sw').kwh, 64.8)
      && near(e.devices.find((d) => d.id === 'nas').kwh, 43.2) && near(e.devices.find((d) => d.id === 'pc').kwh, 57.6));
    ok('the camera is powered through the switch, at its draw, and added to nothing', show(e.poe) === show([{ id: 'cam', name: 'CAM', draw: 6.49, via: 'sw', viaName: 'SW' }]), show(e.poe));
    ok('the printer counts, with no figure', show(e.unfigured) === '["printer"]');
    const room = e.areas.find((a) => a.id === 'g1');
    ok('the server room: 216 kWh declared, 125.28 listed inside, not over', room.declared && near(room.kwh, 216) && near(room.breakdownKwh, 125.28) && !room.over, show(room));
    ok('the site: the room and the PC, 273.6 kWh, 66 % of the bill', near(e.kwh, 273.6) && Math.round(e.share * 100) === 66, String(e.kwh));
    ok('not itemised: 138.4 kWh', near(e.notItemised, 138.4) && !e.overBill, String(e.notItemised));

    // ---- 5. The rules ----
    const doc = EX();
    doc.nodes.push(N('old', 'pc', { powerW: 500, status: 'retired' }), N('new', 'pc', { powerW: 500, status: 'planned' }), N('act', 'pc', { powerW: 10, status: 'active' }));
    open(doc);
    const r1 = energyTotals();
    ok('planned and retired devices are left out, and counted', r1.leftOut.planned === 1 && r1.leftOut.retired === 1 && !r1.devices.some((d) => d.id === 'old' || d.id === 'new') && r1.devices.some((d) => d.id === 'act'));
    const noPort = EX(); delete noPort.nodes[1].portAttrs;
    open(noPort);
    ok('a draw on a port that gives no PoE is no PoE power: the camera counts, with no figure', energyTotals().poe.length === 0 && energyTotals().unfigured.includes('cam'));
    const gone = EX(); gone.nodes.find((n) => n.id === 'sw').status = 'retired'; gone.nodes.find((n) => n.id === 'cam').powerW = 7;
    open(gone);
    const rg = energyTotals();
    ok('a camera behind a retired switch is fed by nothing: it counts with its own figure', !rg.poe.length && rg.devices.some((d) => d.id === 'cam'), show(rg.poe));
    const over = EX(); over.groups[0].powerW = 80;
    open(over);
    const r2 = energyTotals().areas.find((a) => a.id === 'g1');
    ok('a breakdown over the area\'s figure is said, and the figure still counts', r2.over && near(r2.kwh, 115.2), show(r2));
    const plain = EX(); delete plain.groups[0].powerW;
    plain.nodes.push(N('ws', 'pc', { group: 'g1' }));
    open(plain);
    const r3 = energyTotals();
    const a3 = r3.areas.find((a) => a.id === 'g1');
    ok('an area with no figure is what its devices add up to, and says how many have one', !a3.declared && near(a3.kwh, 125.28) && a3.counted === 4 && a3.covered === 3, show(a3));
    ok('…and the site adds it once', near(r3.kwh, 125.28 + 57.6), String(r3.kwh));
    const nested = EX();
    nested.groups = [{ id: 'b', name: 'Building', kind: 'building', powerW: 1000 }, { id: 'g1', name: 'Server room', kind: 'room', parent: 'b', powerW: 150 }];
    nested.nodes.find((n) => n.id === 'pc').group = 'b';
    open(nested);
    const r4 = energyTotals();
    const b4 = r4.areas.find((a) => a.id === 'b');
    ok('the outermost figure wins: the building is the site, its room and its PC its breakdown', near(r4.kwh, 1440) && near(b4.breakdownKwh, 216 + 57.6) && !b4.over, show(b4));
    ok('the declared total over the bill: no remainder, said instead', r4.overBill && r4.notItemised === null);
    open(Object.assign(EX(), { bill: undefined }));
    const r5 = energyTotals();
    ok('with no bill: kWh a day only, no share, no remainder', r5.bill === null && r5.kwh === null && near(r5.daily, 273.6 / 60) && r5.share === null && r5.notItemised === null && r5.devices[0].kwh === null);
    const tiny = EX(); tiny.groups = []; tiny.nodes = [N('r', 'router', { powerW: 12 })]; tiny.links = [];
    open(tiny);
    ok('nothing is scaled: a 12 W router stays 17.28 kWh against 412', near(energyTotals().devices[0].kwh, 17.28) && near(energyTotals().notItemised, 412 - 17.28));
    open({ v: 23, nodes: [N('p', 'pc')], links: [] });
    ok('nothing declared: any is false', energyTotals().any === false);

    // ---- 6. The spreadsheets ----
    open(EX());
    const want = show(saved().nodes.map((n) => [n.id, n.powerW, n.powerHours])) + show(saved().groups);
    const sheetOf = (text) => { const p = csvParse(text); return csvSheet(p, csvHasHeadingRow(p.rows)); };
    const dev = csvText(csvDevicesSheet()), grp = csvText(csvGroupsSheet());
    ok('devices.csv has power_w and power_hours_per_day', /power_w,power_hours_per_day/.test(dev.split('\n')[0]), dev.split('\n')[0]);
    ok('groups.csv too', /power_w,power_hours_per_day/.test(grp.split('\n')[0]), grp.split('\n')[0]);
    open(EX());
    [grp, dev].forEach((txt) => { const sh = sheetOf(txt); applyCsvPlan(csvPlan(sh, csvAutoMap(sh), { createGroups: true })); });
    ok('exported then imported changes nothing', show(saved().nodes.map((n) => [n.id, n.powerW, n.powerHours])) + show(saved().groups) === want);
    open(EX());
    const imp = (rows) => { const sh = sheetOf(rows); const p = csvPlan(sh, csvAutoMap(sh), {}); applyCsvPlan(p); return p; };
    imp('name,power draw,hours per day\nPC,"75,5",6\nNAS,none,\n');
    ok('"Power draw" and "hours per day" are read; "none" clears, a blank cell changes nothing', getNode('pc').powerW === 75.5 && getNode('pc').powerHours === 6 && asPowerW(getNode('nas').powerW) === undefined, show([getNode('pc').powerW, getNode('nas').powerW]));
    open({ v: 23, nodes: [N('v1', 'vm')], links: [] });
    const pv = imp('name,power_w\nV1,30\n');
    ok('a VM\'s watts are refused with a note', asPowerW(getNode('v1').powerW) === undefined && pv.rows.some((r) => (r.notes || []).some((x) => /no power figure/.test(x))), show(pv.rows.map((r) => r.notes)));
    open(EX());
    imp('group_id,name,power_w\ng1,Server room,none\n');
    ok('groups.csv: "none" clears an area\'s figure', state.groups[0].powerW === undefined || asPowerW(state.groups[0].powerW) === undefined, show(state.groups[0]));

    // ---- 7. Merge and the change list ----
    const TM = window.TopoMerge;
    const later = Object.assign(EX(), { bill: { from: '2026-11-14', to: '2027-01-13', kwh: 398 } });
    const p1 = TM.planMerge(EX(), clone(later), null);
    const bi = p1.items.filter((i) => i.kind === 'bill');
    ok('a later bill: one item, theirs taken', bi.length === 1 && bi[0].status === 'changed' && bi[0].fields[0].take === 'theirs', show(bi));
    ok('…merged, the later bill whole', show(TM.applyMergePlan(EX(), p1, {}).doc.bill) === show(later.bill));
    const p2 = TM.planMerge(clone(later), EX(), null);
    ok('an earlier bill: mine kept, nothing to say', !p2.items.some((i) => i.kind === 'bill' && i.status !== 'unchanged'), show(p2.items.filter((i) => i.kind === 'bill')));
    const same = Object.assign(EX(), { bill: Object.assign({}, BILL, { kwh: 420 }) });
    const p3 = TM.planMerge(EX(), clone(same), null);
    const c3 = p3.items.find((i) => i.kind === 'bill');
    ok('the same last day with other kWh: one conflict, mine unless answered', c3 && c3.status === 'conflict' && TM.applyMergePlan(EX(), p3, {}).doc.bill.kwh === 412
      && TM.applyMergePlan(EX(), p3, { [`${c3.key}#bill`]: 'theirs' }).doc.bill.kwh === 420, show(c3));
    const base = EX();
    const p4 = TM.planMerge(Object.assign(EX(), { bill: { from: '2026-01-01', to: '2026-01-31', kwh: 9 } }), EX(), base);
    ok('three-way: theirs unchanged since the base keeps mine, however old', !p4.items.some((i) => i.kind === 'bill' && i.status !== 'unchanged'));
    const ch = docChanges(EX(), later);
    ok('the change list says the bill changed', ch.bill === true && changeRows(ch).some((r) => r.what === 'Last electricity bill'), show(changeRows(ch).map((r) => r.what)));
    const ch2 = docChanges(EX(), Object.assign(EX(), { nodes: EX().nodes.map((n) => (n.id === 'pc' ? Object.assign({}, n, { powerW: 90 }) : n)) }));
    ok('…and a device\'s watts by their label', ch2.devices.changed.some((c) => c.fields.includes('Average power (W)')), show(ch2.devices.changed));

    // ---- 8. The schema ----
    ok('a device and a group list powerW and powerHours', ['node', 'group'].every((d) => schema.$defs[d].properties.powerW && schema.$defs[d].properties.powerHours
      && schema.$defs[d].properties.powerW.maximum === POWER_W_MAX && schema.$defs[d].properties.powerHours.maximum === 24));
    ok('the document lists the bill, its three keys and no other', show(Object.keys(schema.$defs.document.properties.bill.properties)) === '["from","to","kwh"]'
      && schema.$defs.document.properties.bill.additionalProperties === false && schema.$defs.document.properties.bill.properties.kwh.maximum === BILL_KWH_MAX);
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    state.readOnly = null;
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

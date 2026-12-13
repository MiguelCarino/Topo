// Energy use, stage 2: entering it (document v23; docs/energy-use-plan.md).
//   1. the device panel: Average power (W) and Hours a day beside the PoE
//      draw, read as typed ("12,5", "8 h"), one undo step each, blank clears;
//      none on a VM; a device powered over PoE says which box feeds it;
//   2. the Groups tab: an area's two fields, written when left, a slip
//      refused; its card line over the bill's days, what is listed inside,
//      "from n of m devices", a breakdown over the figure;
//   3. the Devices table: the columns offered once something declares watts
//      or there is a bill, a dash where they cannot be held, kWh worked out;
//      an edit in place;
//   4. Change all: watts on many, skipping a VM and a PoE-powered device and
//      saying why; a cleared figure leaves no key;
//   5. has:power (and has:watts, has:energy);
//   6. the samples: every one declares watts on what it can, none on a
//      PoE-powered device or a VM, no Watts column; two carry a bill.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const show = (v) => JSON.stringify(v);
  const fire = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
  const enter = (input) => input.dispatchEvent(new Event('focus'));
  const leave = (input) => { input.dispatchEvent(new Event('blur')); commitTyping(); };
  const steps = () => _undoStack.length;
  const quiet = setDialogResponder(() => null);
  const savedView = state.settings.view;
  const N = (id, type, more) => Object.assign({ id, type, name: id.toUpperCase(), x: 0, y: 0, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] }, more || {});
  const lab = () => ({ v: DOC_VERSION, bill: { from: '2026-09-15', to: '2026-11-13', kwh: 412 },
    groups: [{ id: 'g1', name: 'Server room', kind: 'room', powerW: 150 }, { id: 'g2', name: 'Office', kind: 'room' }],
    nodes: [N('sw', 'switch', { group: 'g1', powerW: 45, portCount: 8, portAttrs: { p2: { poe: 'af' } }, interfaces: [] }),
      N('cam', 'camera', { group: 'g1', poeDraw: 6.49 }), N('nas', 'server', { group: 'g1', powerW: 30 }),
      N('pc', 'pc', { group: 'g2', powerW: 120, powerHours: 8 }), N('pc2', 'pc', { group: 'g2' }), N('vm', 'vm')],
    links: [{ id: 'l1', source: 'sw', target: 'cam', sourceIface: 'p2', targetIface: 'i1' }] });
  const open = (doc) => { replaceDocument(doc || lab(), { origin: 'file' }); initHistory(); select(null, null); };
  setLocale('en');
  try {
    // ---- 0. The Power draw section: closed until opened, then open for every device ----
    try { localStorage.removeItem('nettopo_power_open'); } catch (e) { /* storage blocked */ }
    open();
    el('powerGroup').open = false;
    select('pc', 'node');
    ok('a PC has the Power draw section, closed, its summary saying what is set', !el('powerGroup').classList.contains('hidden') && !el('powerGroup').open
      && el('powerSummary').textContent === '120 W · 8 h a day', el('powerSummary').textContent);
    el('powerGroup').open = true;
    el('powerGroup').dispatchEvent(new Event('toggle'));
    select('nas', 'node');
    ok('opened once, it stays open on the next device, and is remembered', el('powerGroup').open && localStorage.getItem('nettopo_power_open') === '1');
    select('cam', 'node');
    ok('a PoE camera\'s summary names the box that feeds it', el('powerSummary').textContent === 'PoE 6.49 W through SW', el('powerSummary').textContent);
    select('vm', 'node');
    ok('a VM has no Power draw section', el('powerGroup').classList.contains('hidden'));
    el('powerGroup').open = false;
    el('powerGroup').dispatchEvent(new Event('toggle'));
    ok('closed again, it is remembered closed', localStorage.getItem('nettopo_power_open') === '0');
    el('powerGroup').open = true;

    // ---- 1. The device panel ----
    open();
    select('pc', 'node');
    const w = el('propPowerW'), h = el('propPowerHours');
    ok('a PC shows its watts and hours', !el('powerRow').classList.contains('hidden') && w.value === '120' && h.value === '8' && el('powerViaRow').classList.contains('hidden'));
    let before = steps();
    enter(w); fire(w, '95,5'); leave(w);
    ok('"95,5" is read as 95.5 W, one undo step', getNode('pc').powerW === 95.5 && steps() === before + 1, String(getNode('pc').powerW));
    enter(w); fire(w, '0');
    ok('0 W is marked and not written', w.classList.contains('bad') && getNode('pc').powerW === 95.5);
    fire(w, ''); leave(w);
    ok('blank clears it, no key left', !('powerW' in getNode('pc')));
    enter(h); fire(h, '10 h'); leave(h);
    ok('"10 h" is ten hours a day', getNode('pc').powerHours === 10);
    select('pc2', 'node');
    ok('another device shows its own (none), hours as 24 by placeholder', w.value === '' && h.value === '' && h.placeholder === '24');
    select('vm', 'node');
    ok('a VM has no power fields', el('powerRow').classList.contains('hidden') && el('powerViaRow').classList.contains('hidden'));
    select('cam', 'node');
    ok('a camera powered over PoE says which box feeds it', el('powerRow').classList.contains('hidden') && !el('powerViaRow').classList.contains('hidden')
      && /Powered through SW over PoE/.test(el('powerViaRow').textContent), el('powerViaRow').textContent);

    // ---- 2. The Groups tab ----
    open();
    state.settings.advanced = true; applyProfile();
    showConfigTab('groups');
    renderGroupsPanel(true);
    const card = (id) => document.querySelector(`#groupList .grp-card[data-grp="${id}"]`);
    const eline = (id) => { const c = card(id); const x = c && c.querySelector('.grp-energy'); return x ? x.textContent : ''; };
    ok('the server room: its figure over the bill\'s days and what is listed inside', eline('g1') === '≈ 216 kWh over the bill\'s days · 108 kWh of it listed inside', eline('g1'));
    ok('the office: what its devices add up to, from 1 of 2', eline('g2') === '≈ 57.6 kWh over the bill\'s days · from 1 of 2 devices', eline('g2'));
    card('g1').querySelector('[data-act="edit"]').click();
    const gw = card('g1').querySelector('[data-field="powerW"]');
    ok('Edit shows the area\'s watts', !!gw && gw.value === '150');
    before = steps();
    gw.value = '60'; gw.dispatchEvent(new Event('change', { bubbles: true }));
    ok('60 W written when left, one undo step', state.groups[0].powerW === 60 && steps() === before + 1);
    ok('…and the card says what is listed inside adds up to more', !!card('g1').querySelector('.grp-energy-over'));
    const gw2 = card('g1').querySelector('[data-field="powerW"]');
    gw2.value = 'lots'; gw2.dispatchEvent(new Event('change', { bubbles: true }));
    ok('a slip is refused and the figure kept', state.groups[0].powerW === 60);
    const gw3 = card('g1').querySelector('[data-field="powerW"]');
    gw3.value = ''; gw3.dispatchEvent(new Event('change', { bubbles: true }));
    ok('blank clears it, and the card adds up its devices again', !('powerW' in state.groups[0]) && eline('g1') === '≈ 108 kWh over the bill\'s days', eline('g1'));
    open({ v: DOC_VERSION, groups: [{ id: 'g', name: 'G', kind: 'room' }], nodes: [N('p', 'pc', { group: 'g' })], links: [] });
    renderGroupsPanel(true);
    ok('a card with nothing declared has no energy line', !card('g').querySelector('.grp-energy'));

    // ---- 3. The Devices table ----
    open();
    setView('table');
    showTableTab('devices');
    const heads = () => [...el('tvGrid').querySelectorAll('thead th[data-col]')].map((th) => th.dataset.col);
    const cell = (rk, col) => { const row = [...el('tvGrid').querySelectorAll('tbody tr[data-row]')].find((x) => x.dataset.row === rk); return row && row.querySelector(`td[data-col="${col}"]`); };
    const key = (target, k) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const edit = (rk, col, v) => { const td = cell(rk, col); if (!td) return false; td.focus(); key(td, 'Enter'); const ed = _tv.editor; if (!ed) return false; ed.el.value = v; key(ed.el, 'Enter'); return true; };
    ok('the columns are offered', heads().includes('powerW') && heads().includes('powerHours') && heads().includes('energyKwh'), show(heads()));
    ok('a dash on a VM and on the PoE-powered camera', cell('n:vm', 'powerW').textContent === '—' && cell('n:cam', 'powerW').textContent === '—');
    ok('the switch: 45 W, 64.8 kWh', cell('n:sw', 'powerW').textContent === '45' && cell('n:sw', 'energyKwh').textContent === '64.8', cell('n:sw', 'energyKwh').textContent);
    ok('watts edited in place', edit('n:pc2', 'powerW', '60') && getNode('pc2').powerW === 60);
    setView('map');
    replaceDocument({ v: DOC_VERSION, nodes: [N('a', 'pc')], links: [] }, { origin: 'file' });
    ok('a network with no power declared and no bill has no power columns', !tvCols('devices').some((c) => /^power|^energy/.test(c.key)));

    // ---- 4. Change all ----
    open();
    const plan = bulkPlanSet(['pc', 'pc2', 'vm', 'cam'], { powerW: { text: '70' } });
    const row = (id) => plan.rows.find((x) => x.nodeId === id);
    ok('Change all sets watts, skipping a VM and a PoE-powered camera with why', row('pc').status === 'change' && row('pc2').status === 'change'
      && row('vm').status === 'skip' && row('cam').status === 'skip' && /powered over PoE/.test(row('vm').why), show(plan.rows));
    const cleared = bulkPlanSet(['pc'], { powerW: { clear: true } });
    const doc = JSON.parse(JSON.stringify(serializeDoc()));
    bulkWrite(cleared, doc);
    ok('a cleared figure leaves no key', !('powerW' in doc.nodes.find((n) => n.id === 'pc')));

    // ---- 5. The search ----
    open();
    const matches = (text) => { const q = parseQuery(text); return state.nodes.filter((n) => queryMatch(q, 'node', n)).map((n) => n.id).sort().join(','); };
    ok('has:power finds what declares watts of its own', matches('has:power') === 'nas,pc,sw', matches('has:power'));
    ok('…as has:watts and has:energy', matches('has:watts') === matches('has:power') && matches('has:energy') === matches('has:power'));
    ok('-has:power the rest', matches('-has:power') === 'cam,pc2,vm');

    // ---- 6. The samples ----
    const noWatts = [], onPoe = [], cols = [];
    Object.keys(templatesData).forEach((k) => {
      const d = templatesData[k];
      if ((d.columns || []).some((c) => c.name === 'Watts')) cols.push(k);
      d.nodes.forEach((n) => {
        if (n.poeDraw !== undefined && n.powerW !== undefined) onPoe.push(`${k}:${n.id}`);
        else if (canHoldPower(n) && n.poeDraw === undefined && asPowerW(n.powerW) === undefined) noWatts.push(`${k}:${n.id}`);
      });
    });
    ok('every sample declares watts on everything that can hold them', !noWatts.length, noWatts.slice(0, 5).join());
    ok('…none on a PoE-powered device, and no Watts column left', !onPoe.length && !cols.length, onPoe.concat(cols).slice(0, 5).join());
    ok('Smart Home and the Imaging Centre carry a bill, the others none', !!asBill(templatesData.house.bill) && !!asBill(templatesData.imaging.bill)
      && Object.keys(templatesData).filter((k) => templatesData[k].bill).sort().join() === 'house,imaging');
    open(cloneData(templatesData.imaging));
    const e = energyTotals();
    ok('the Imaging Centre: its declared total under its bill, the rest not itemised', !e.overBill && e.notItemised > 0 && e.share > 0.3 && e.share < 1, `${e.kwh} of ${e.bill && e.bill.kwh}`);

    // ---- 7. The bill's dialog (stage 3) ----
    open(Object.assign(lab(), { bill: undefined }));
    el('billBtn').click();
    ok('This network, Electricity bill… opens the dialog, empty, nothing to remove', !el('billDialog').hidden && el('billKwh').value === '' && el('billRemoveBtn').classList.contains('hidden'));
    el('billFrom').value = '2026-09-15'; el('billTo').value = '2026-11-13'; el('billKwh').value = '1,25';
    el('billSaveBtn').click();
    ok('"1,25" kWh is refused, saying how to write it', state.bill === null && el('billKwh').classList.contains('bad') && /whole kWh/.test(el('billMsg').textContent), el('billMsg').textContent);
    el('billKwh').value = '412';
    before = steps();
    el('billSaveBtn').click();
    ok('saved: the bill, one undo step', show(state.bill) === show({ from: '2026-09-15', to: '2026-11-13', kwh: 412 }) && steps() === before + 1, show(state.bill));
    const lines = [...el('billSummary').querySelectorAll('p')].map((x) => x.textContent);
    ok('the summary: the days, what is declared and what is not itemised', /60 days, 412 kWh/.test(lines[0]) && /^Declared: .* kWh, \d+ % of the bill\.$/.test(lines[1]) && /^Not itemised:/.test(lines[2]), show(lines));
    ok('…and the device with no figure', lines.some((x) => x === 'One device that counts has no figure.'), show(lines));
    el('billFrom').value = '2026-11-13'; el('billTo').value = '2026-09-15';
    el('billSaveBtn').click();
    ok('a bill backwards is refused', state.bill.from === '2026-09-15' && /on or before the last/.test(el('billMsg').textContent));
    el('billRemoveBtn').click();
    ok('Remove takes it away', state.bill === null && !('bill' in JSON.parse(JSON.stringify(serializeDoc()))));
    el('billDialog').querySelector('[data-close]').click();

    // ---- 8. The report (stage 3) ----
    open();
    const m = reportModel();
    const on = reportHtml(m, null, { technical: true, sections: { energy: true } });
    const off = reportHtml(m, null, { technical: true });
    ok('the Energy use section is off unless ticked', !/<h2>Energy use<\/h2>/.test(off) && /<h2>Energy use<\/h2>/.test(on));
    ok('it gives the bill, what is declared, what is not itemised', /60 days, 412 kWh/.test(on) && /Not itemised/.test(on) && /Declared, not measured/.test(on));
    ok('the areas and the devices that declare the most', /Server room/.test(on) && /Devices that declare the most/.test(on) && /PC/.test(on));
    ok('PoE-powered devices are said to be counted in their box', /One device powered over PoE is counted in the box that feeds it/.test(on));
    const sum = reportHtml(m, null, { summary: true, technical: false, sections: { energy: true } });
    ok('the client summary says how much of the bill the equipment accounts for', /accounts for about \d+ of the 412 kWh on the last bill/.test(sum));
    ok('…only when ticked', !/on the last bill/.test(reportHtml(m, null, { summary: true, technical: false })));
    ok('a network with nothing declared and no bill prints no section', reportModel && (() => { open({ v: DOC_VERSION, nodes: [N('a', 'pc')], links: [] }); return !/<h2>Energy use<\/h2>/.test(reportHtml(reportModel(), null, { technical: true, sections: { energy: true } })); })());

    // ---- 9. The two notes ----
    const notes = (k) => topologyFindings().filter((f) => f.key === k);
    open(Object.assign(lab(), { bill: { from: '2026-09-15', to: '2026-11-13', kwh: 100 } }));
    const ob = notes('energy-over-bill');
    ok('declared over the bill: an info note, never counted', ob.length === 1 && ob[0].level === 'info' && !isCountedFinding(ob[0]) && /more than the bill's 100 kWh/.test(ob[0].detail), show(ob));
    open(lab());
    ok('under the bill: none', !notes('energy-over-bill').length);
    const over = lab(); over.groups[0].powerW = 50;
    open(over);
    const ao = notes('energy-area-over');
    ok('an area whose contents add up to more than its figure: an info note naming it', ao.length === 1 && ao[0].subject === 'Server room' && ao[0].level === 'info', show(ao));
    ok('the check name', findingCheckName('energy-area-over') === 'Energy use');
  } catch (err) {
    ok('the suite ran to the end', false, err && (err.stack || err.message));
  } finally {
    setView(savedView || 'map');
    setDialogResponder(quiet);
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

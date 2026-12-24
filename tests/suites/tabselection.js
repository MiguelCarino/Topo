// @realtime
// Every rail tab follows the selection (docs/SCOPE.md D471, js/tabscope.js).
// @realtime for its 1280x720 window (run-cross.mjs), as railfold.js: the
// docked rail, not the phone's drawer. What is held here:
//   1. each whole-network tab narrows to one device, several devices, a
//      cable and a group's frame, under "Showing n of N for …":
//      Subnets (with a count per card while several are selected), Groups
//      (the chains, the selection's group marked), Wi-Fi (an AP's SSIDs, a
//      client's and a wireless cable's), Providers (own, through a host or a
//      group, a cable's own, each card saying for which), Watched (reached
//      through a selected device), Findings (accepted ones too; the tab's
//      count reads "n of N"), Problems (reports about a selected device);
//   2. nothing for the selection: the line says so, the list is empty, and
//      the tab stays;
//   3. Show all brings the full list back until the selection changes;
//   4. a device, a cable, a group's frame or a Shift-click picked on the map
//      keeps the tab (no jump to Configuration) and narrows it;
//   5. a selection made from a line inside the panel keeps the list it shows,
//      while the other tabs follow it;
//   6. a click on empty map brings the full list back;
//   7. a hidden tab is not drawn on a selection, and narrows when shown;
//   8. Diagnostics with several devices: a row each, worst first, a row
//      selects its device, and the rows go with the selection;
//   9. the work a selection costs: Findings is not drawn twice for a pick,
//      and Diagnostics for a whole-site set is one diagnosis.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const json = (v) => JSON.stringify(v);
  const tick = () => new Promise((r) => setTimeout(r, 30));
  const N = (id, type, name, ip, extra = {}) => Object.assign({ id, type, name, x: 0, y: 0, gw: '', dns: '', os: '', notes: '', nat: false,
    interfaces: [{ id: 'i1', name: 'eth0', ip }] }, extra);
  const site = () => ({ v: DOC_VERSION,
    networks: [{ id: 'nA', cidr: '10.0.0.0/24', name: 'LAN' }, { id: 'nB', cidr: '10.1.0.0/24', name: 'Wireless' }],
    groups: [{ id: 'bld', name: 'HQ', kind: 'building' }, { id: 'rk', name: 'Rack A', kind: 'rack', parent: 'bld', uHeight: 12 },
      { id: 'rm', name: 'Room 1', kind: 'room', parent: 'bld', providers: ['pIT'] }, { id: 'far', name: 'Annex', kind: 'building' }],
    providers: [{ id: 'pI', name: 'Fibra', service: 'internet', phone: '1' }, { id: 'pIT', name: 'Andes IT', service: 'it', phone: '2' },
      { id: 'pC', name: 'Cablers', service: 'vendor', phone: '3' }, { id: 'pZ', name: 'Nobody', service: 'other', phone: '4' }],
    wifi: [{ id: 'wS', ssid: 'Staff', security: 'wpa3', network: 'nB' }, { id: 'wG', ssid: 'Guest', security: 'owe', network: 'nA' },
      { id: 'wX', ssid: 'Spare', security: 'wpa2' }],
    nodes: [
      N('rt', 'router', 'Router-1', '10.0.0.1/24', { x: 0, y: 0, group: 'rk', providers: ['pI'] }),
      N('sw', 'switch', 'Switch', '10.0.0.2/24', { x: 200, y: 0, group: 'rk' }),
      N('ap', 'ap', 'AP-1', '', { x: 400, y: 0, group: 'rm', interfaces: [{ id: 'w1', name: 'wlan0', ip: '10.0.0.3/24',
        radio: { standard: 'ax', bands: [{ band: '5', ssids: ['wS', 'wG'] }] } }] }),
      N('srv', 'server', 'Server', '10.2.0.5/24', { x: 400, y: 200, group: 'rm' }),
      N('lap', 'pc', 'Laptop', '', { x: 600, y: 0, interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.1.0.20/24', radio: { standard: 'ax' } }] }),
      N('pc', 'pc', 'Desk', '10.0.0.30/24', { x: 0, y: 300 }),
      N('pc2', 'pc', 'Desk-2', '10.0.0.30/24', { x: 200, y: 300, group: 'far' }),
      N('pc3', 'pc', 'Desk-3', '10.0.0.40/24', { x: 400, y: 400 }),
      N('pc4', 'pc', 'Desk-4', '10.0.0.40/24', { x: 600, y: 400 })
    ],
    links: [{ id: 'l1', source: 'rt', target: 'sw' }, { id: 'l2', source: 'sw', target: 'ap' }, { id: 'l3', source: 'sw', target: 'srv' },
      { id: 'lc', source: 'sw', target: 'pc', providers: ['pC'] }, { id: 'l5', source: 'sw', target: 'pc2' },
      { id: 'l6', source: 'sw', target: 'pc3' }, { id: 'l7', source: 'sw', target: 'pc4' },
      { id: 'lw', source: 'lap', target: 'ap', sourceIface: 'i1', targetIface: 'w1', medium: 'wireless' }],
    watch: [{ id: 'wa1', name: 'Public DNS', address: '1.1.1.1', via: 'rt' }, { id: 'wa2', name: 'Switch mgmt', address: '10.0.0.200', via: 'sw' },
      { id: 'wa3', name: 'Cloud', address: 'app.example.com' }],
    incidents: [{ id: 'inPC', at: 1762600000000, status: 'open', symptom: 'printer', nodeIds: ['pc'], text: 'Cannot print' },
      { id: 'inRT', at: 1762600100000, status: 'open', symptom: 'internet', nodeIds: ['rt'], text: 'No internet' }],
    accepted: [{ check: 'ip-conflict', nodeIds: ['pc', 'pc2'], reason: 'known' }] });

  // Workspace point -> the client point a real pointer would be at.
  const at = (x, y, extra) => {
    const rect = el('networkCanvas').getBoundingClientRect();
    return Object.assign({ clientX: rect.left + state.camera.x + x * state.camera.zoom, clientY: rect.top + state.camera.y + y * state.camera.zoom, bubbles: true, button: 0 }, extra || {});
  };
  const up = () => window.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: 10, clientY: 10, bubbles: true }));
  // A pick on the map: a device, a Shift-click, a cable, a frame's tab.
  const pickNode = async (id, extra) => { const n = getNode(id); pressNode(new MouseEvent('mousedown', at(n.x, n.y, extra)), n); up(); await tick(); };
  const pickLink = async (id) => { el(`ui-link-${id}`).dispatchEvent(new MouseEvent('mousedown', at(0, 0))); up(); await tick(); };
  const pickFrame = async (gid) => {
    const tab = el('layer-groups').querySelector(`.grp-frame[data-grp="${gid}"] .grp-tab`);
    tab.dispatchEvent(new MouseEvent('mousedown', at(0, 0))); up(); await tick();
  };
  const emptyMap = async () => {
    el('networkCanvas').dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 5, clientY: 5, bubbles: true })); up(); await tick();
  };
  const bar = (tab) => el(`scopeBar-${tab}`);
  const barShown = (tab) => !!bar(tab) && !bar(tab).hidden;
  const barText = (tab) => (barShown(tab) ? bar(tab).querySelector('.scope-text').textContent : '');
  const nets = () => [...el('networkList').querySelectorAll('.net-card')].map((c) => c.dataset.net)
    .concat([...el('undeclaredBox').querySelectorAll('[data-act="declare"]')].map((b) => b.dataset.net));
  const grps = () => [...el('groupList').querySelectorAll('.grp-card')].map((c) => c.dataset.grp);
  const wifis = () => [...el('wifiList').querySelectorAll('.wifi-card')].map((c) => c.dataset.wf);
  const pvs = () => [...el('providerList').querySelectorAll('.pv-card')].map((c) => c.dataset.pv);
  const wts = () => [...el('watchList').querySelectorAll('.wt-card')].map((c) => c.dataset.wt);
  const incs = () => [...el('incidentList').querySelectorAll('.inc-row')].length;
  const touches = (f, nodes, links = []) => f.nodeIds.some((id) => nodes.includes(id)) || f.linkIds.some((id) => links.includes(id));

  try {
    setLocale('en');
    const wasAdvanced = state.settings.advanced;
    state.settings.advanced = true; applyProfile();
    const heldPin = libraryPinned();
    setLibraryPinned(false);
    replaceDocument(site(), { origin: 'file', docId: 'doc-tabselection' });
    setView('map'); renderCanvasOnly();
    showConfigTab('config'); select(null, null); await tick();
    ok('the network loaded whole', state.nodes.length === 9 && state.wifi.length === 3 && state.incidents.length === 2 && state.watch.length === 3,
       json([state.nodes.length, state.wifi.length, state.incidents.length, state.watch.length]));

    // ---- 1. Subnets ----
    showConfigTab('networks'); await tick();
    ok('Subnets, nothing selected: every subnet, no line', json(nets()) === json(['nA', 'nB', '10.2.0.0/24']) && !barShown('networks'), json(nets()));
    await pickNode('rt');
    ok('a device picked on the map keeps Subnets up (no jump to Configuration)', activeConfigTab() === 'networks' && state.selectedId === 'rt', activeConfigTab());
    ok('…narrowed to its subnet', json(nets()) === json(['nA']), json(nets()));
    ok('…under one line with Show all', barText('networks') === 'Showing 1 of 3 for Router-1' && bar('networks').querySelector('.scope-all').textContent === 'Show all', barText('networks'));
    ok('one device: no count on the card', !el('networkList').querySelector('.scope-count'));
    selectEntries([{ type: 'node', id: 'rt' }, { type: 'node', id: 'sw' }, { type: 'node', id: 'lap' }]); await tick();
    ok('several devices: each one\'s subnet', json(nets()) === json(['nA', 'nB']), json(nets()));
    ok('…with how many of them are on each card', el('networkList').querySelector('.net-card[data-net="nA"] .scope-count').textContent === '2 selected'
       && el('networkList').querySelector('.net-card[data-net="nB"] .scope-count').textContent === '1 selected');
    ok('…and the line counts them', barText('networks') === 'Showing 2 of 3 for 3 devices', barText('networks'));
    await pickLink('lc');
    ok('a cable picked on the map: its two ends\' subnet', state.selectedType === 'link' && json(nets()) === json(['nA']) && barText('networks') === 'Showing 1 of 3 for this cable'
       && activeConfigTab() === 'networks', `${barText('networks')} ${json(nets())}`);
    await pickFrame('rm');
    ok('a group\'s frame picked on the map: its members\' subnets, named by the group', json(nets()) === json(['nA', '10.2.0.0/24'])
       && barText('networks') === 'Showing 2 of 3 for Room 1' && activeConfigTab() === 'networks', `${barText('networks')} ${json(nets())}`);
    bar('networks').querySelector('.scope-all').click(); await tick();
    ok('Show all: the full list, the line gone', json(nets()) === json(['nA', 'nB', '10.2.0.0/24']) && !barShown('networks'));
    renderCanvasOnly(); await tick();
    ok('…until the selection changes (a redraw keeps it)', nets().length === 3);
    await pickNode('srv');
    ok('the next selection narrows again', json(nets()) === json(['10.2.0.0/24']), json(nets()));
    await pickNode('rt', { shiftKey: true });
    ok('a Shift-click adds to it, and the tab stays and follows', activeConfigTab() === 'networks' && state.selection.size === 2
       && json(nets()) === json(['nA', '10.2.0.0/24']) && barText('networks') === 'Showing 2 of 3 for 2 devices', `${activeConfigTab()} ${barText('networks')}`);
    await emptyMap();
    ok('a click on empty map clears the selection and shows the full list', state.selection.size === 0 && nets().length === 3 && !barShown('networks'));

    // ---- 2. Groups ----
    showConfigTab('groups'); await tick();
    ok('Groups, nothing selected: every group', json(grps().slice().sort()) === json(['bld', 'far', 'rk', 'rm']), json(grps()));
    await pickNode('rt');
    ok('a device: its group and every group round it', json(grps().slice().sort()) === json(['bld', 'rk']) && barText('groups') === 'Showing 2 of 4 for Router-1', `${json(grps())} ${barText('groups')}`);
    ok('…its own group marked, not the building round it', el('groupList').querySelector('[data-grp="rk"]').classList.contains('scope-hit')
       && !el('groupList').querySelector('[data-grp="bld"]').classList.contains('scope-hit'));
    selectEntries([{ type: 'node', id: 'rt' }, { type: 'node', id: 'pc2' }]); await tick();
    ok('several devices: each one\'s chain', json(grps().slice().sort()) === json(['bld', 'far', 'rk']), json(grps()));
    await pickLink('l2');
    ok('a cable: its ends\' groups', json(grps().slice().sort()) === json(['bld', 'rk', 'rm']), json(grps()));
    await pickFrame('rm');
    ok('a group\'s frame: its chain, the group marked', json(grps().slice().sort()) === json(['bld', 'rm'])
       && el('groupList').querySelector('[data-grp="rm"]').classList.contains('scope-hit') && barText('groups') === 'Showing 2 of 4 for Room 1', `${json(grps())} ${barText('groups')}`);
    await pickNode('lap');
    ok('nothing for the selection: the line says so, the list is empty, the tab stays', barText('groups') === 'Nothing here for Laptop' && grps().length === 0
       && activeConfigTab() === 'groups' && !!bar('groups').querySelector('.scope-all'), barText('groups'));
    await emptyMap();

    // ---- 3. Wi-Fi ----
    showConfigTab('wifi'); await tick();
    ok('Wi-Fi, nothing selected: every network', json(wifis()) === json(['wS', 'wG', 'wX']), json(wifis()));
    await pickNode('ap');
    ok('an AP: the networks it broadcasts', json(wifis()) === json(['wS', 'wG']) && barText('wifi') === 'Showing 2 of 3 for AP-1', `${json(wifis())} ${barText('wifi')}`);
    await pickNode('lap');
    ok('a client: the network it joins', json(wifis()) === json(['wS']), json(wifis()));
    await pickLink('lw');
    ok('a wireless cable: the network it is on', json(wifis()) === json(['wS']) && barText('wifi') === 'Showing 1 of 3 for this cable', `${json(wifis())} ${barText('wifi')}`);
    selectEntries([{ type: 'node', id: 'lap' }, { type: 'node', id: 'pc' }]); await tick();
    ok('several devices: the union', json(wifis()) === json(['wS']), json(wifis()));
    await pickFrame('rk');
    ok('a group\'s frame with no radio: nothing here', barText('wifi') === 'Nothing here for Rack A' && wifis().length === 0, barText('wifi'));
    await emptyMap();

    // ---- 4. Providers ----
    showConfigTab('providers'); await tick();
    ok('Providers, nothing selected: every one', json(pvs()) === json(['pI', 'pIT', 'pC', 'pZ']), json(pvs()));
    await pickNode('rt');
    const why = (id) => (el('providerList').querySelector(`.pv-card[data-pv="${id}"] .scope-why`) || {}).textContent || '';
    ok('a device: the providers it names', json(pvs()) === json(['pI']) && why('pI') === 'For Router-1' && barText('providers') === 'Showing 1 of 4 for Router-1', `${json(pvs())} ${why('pI')}`);
    await pickNode('srv');
    ok('…and the ones it has through its group, saying so', json(pvs()) === json(['pIT']) && why('pIT') === 'For Server (through Room 1)', why('pIT'));
    await pickLink('lc');
    ok('a cable: its own', json(pvs()) === json(['pC']) && why('pC') === 'For Switch ↔ Desk', why('pC'));
    selectEntries([{ type: 'node', id: 'rt' }, { type: 'node', id: 'srv' }]); await tick();
    ok('several devices: the union', json(pvs()) === json(['pI', 'pIT']), json(pvs()));
    await pickFrame('rm');
    ok('a group\'s frame: what its devices have', json(pvs()) === json(['pIT']) && why('pIT') === 'For AP-1 (through Room 1), Server (through Room 1)', why('pIT'));
    await pickNode('lap');
    ok('nothing: the line, an empty list, no presets', barText('providers') === 'Nothing here for Laptop' && pvs().length === 0 && !el('providerList').querySelector('[data-act="preset"]'));
    await emptyMap();

    // ---- 5. Watched ----
    showConfigTab('watch'); await tick();
    ok('Watched, nothing selected: every address', json(wts()) === json(['wa1', 'wa2', 'wa3']), json(wts()));
    await pickNode('rt');
    ok('a device: the addresses reached through it', json(wts()) === json(['wa1']) && barText('watch') === 'Showing 1 of 3 for Router-1', `${json(wts())} ${barText('watch')}`);
    selectEntries([{ type: 'node', id: 'rt' }, { type: 'node', id: 'sw' }]); await tick();
    ok('several devices', json(wts()) === json(['wa1', 'wa2']), json(wts()));
    await pickLink('l1');
    ok('a cable: through either end', json(wts()) === json(['wa1', 'wa2']) && barText('watch') === 'Showing 2 of 3 for this cable', barText('watch'));
    await pickFrame('rm');
    ok('a group\'s frame with none: nothing here', barText('watch') === 'Nothing here for Room 1' && wts().length === 0, barText('watch'));
    await emptyMap();

    // ---- 6. Findings ----
    showConfigTab('findings'); await tick();
    const all = topologyFindings();
    const open = all.filter((f) => !f.accepted);
    const openCount = findingCounts(all).open;
    ok('the network has findings on several devices, one accepted', open.length > 1 && all.some((f) => f.accepted), json(all.map((f) => [f.key, f.nodeIds, !!f.accepted])));
    ok('nothing selected: the tab counts them all', el('findTabCount').textContent === String(openCount) && !barShown('findings'));
    await pickNode('pc3');
    const mine = open.filter((f) => touches(f, ['pc3']));
    const shownF = panelGroups.flatMap((g) => g.findings);
    ok('a device: only the findings that name it', shownF.length === mine.length && shownF.every((f) => touches(f, ['pc3'])), json(shownF.map((f) => f.key)));
    ok('…the tab\'s count reads n of N', el('findTabCount').textContent === `${findingCounts(all.filter((f) => touches(f, ['pc3']))).open} of ${openCount}`, el('findTabCount').textContent);
    ok('…the map\'s pill still counts them all', el('conflictPillCount').textContent === String(openCount));
    ok('…the line', barText('findings') === `Showing ${mine.length} of ${open.length} for Desk-3`, barText('findings'));
    ok('…and the accepted one is not about it', el('acceptedBox').classList.contains('hidden') || panelAccepted.length === 0);
    await pickNode('pc');
    ok('a device with an accepted finding: it is listed', panelAccepted.length === 1 && !el('acceptedBox').classList.contains('hidden'));
    selectEntries([{ type: 'node', id: 'pc3' }, { type: 'node', id: 'pc' }]); await tick();
    ok('several devices: what names any of them', panelGroups.flatMap((g) => g.findings).length === open.filter((f) => touches(f, ['pc3', 'pc'])).length);
    // A pick from a line of the panel itself keeps the list under the pointer:
    // from a set of two, a line selects one device, a new selection.
    el('conflictMsgList').querySelectorAll('.ca-group-head[aria-expanded="false"]').forEach((h) => h.click());
    const keyBefore = selectionKey(), beforeBar = barText('findings');
    const linesBefore = [...el('conflictMsgList').querySelectorAll('.ca-line')].map((b) => b.textContent);
    el('conflictMsgList').querySelector('.ca-line').click(); await tick();
    ok('a line of the panel selects what it is about, a new selection', selectionKey() !== keyBefore && state.selection.size === 1, `${keyBefore} -> ${selectionKey()}`);
    ok('…and the list stays as it was, not narrowed again', barText('findings') === beforeBar
       && json([...el('conflictMsgList').querySelectorAll('.ca-line')].map((b) => b.textContent)) === json(linesBefore), `${beforeBar} / ${barText('findings')}`);
    const picked = selectedOf('node')[0];
    showConfigTab('incidents'); await tick();
    ok('…while another tab follows the new selection', barText('incidents').endsWith(`for ${locPlainName(getNode(picked))}`), barText('incidents'));
    showConfigTab('findings'); await tick();
    ok('…and the panel, left and shown again, narrows to it', barText('findings').endsWith(`for ${locPlainName(getNode(picked))}`)
       && panelGroups.flatMap((g) => g.findings).every((f) => touches(f, [picked])), barText('findings'));
    await emptyMap();
    ok('empty map: every finding again, the plain count', panelGroups.flatMap((g) => g.findings).length === open.length && el('findTabCount').textContent === String(openCount));
    // Nothing open on the map, every finding accepted: narrowed, the line
    // still says so and has Show all.
    const heldAccepted = state.accepted;
    state.accepted = topologyFindings().filter(isOpenFinding).concat(all.filter((f) => f.accepted))
      .map((f) => ({ check: f.key, nodeIds: f.nodeIds.slice(), linkIds: (f.linkIds || []).slice(), scope: f.scope || '', reason: 'known' }));
    validateTopology(); await tick();
    const entries = state.accepted.length, aboutPc3 = state.accepted.filter((e) => e.nodeIds.includes('pc3')).length;
    ok('every finding accepted: none open', topologyFindings().filter(isOpenFinding).length === 0 && aboutPc3 > 0 && aboutPc3 < entries,
       json(topologyFindings().filter(isOpenFinding).map((f) => f.key)));
    await pickNode('pc3');
    ok('…an accepted one about the device: narrowed under a line with Show all', panelAccepted.length === aboutPc3
       && barText('findings') === `Showing ${aboutPc3} of ${entries} for Desk-3` && !!bar('findings').querySelector('.scope-all'), `${panelAccepted.length} ${barText('findings')}`);
    bar('findings').querySelector('.scope-all').click(); await tick();
    ok('…and Show all brings them all back', panelAccepted.length === entries && !barShown('findings'));
    await emptyMap();
    state.accepted = heldAccepted;
    validateTopology(); await tick();

    // ---- 7. Problems ----
    showConfigTab('incidents'); await tick();
    ok('Problems, nothing selected: every report', incs() === 2 && !barShown('incidents'));
    await pickNode('pc');
    ok('a device: the reports about it', incs() === 1 && el('incidentList').textContent.includes('Cannot print') && barText('incidents') === 'Showing 1 of 2 for Desk', barText('incidents'));
    selectEntries([{ type: 'node', id: 'pc' }, { type: 'node', id: 'rt' }]); await tick();
    ok('several devices', incs() === 2 && barText('incidents') === 'Showing 2 of 2 for 2 devices', barText('incidents'));
    await pickLink('l1');
    ok('a cable: its ends\'', incs() === 1 && el('incidentList').textContent.includes('No internet'));
    await pickFrame('rm');
    ok('a group\'s frame with none: nothing here', incs() === 0 && barText('incidents') === 'Nothing here for Room 1', barText('incidents'));
    await emptyMap();

    // ---- 8. A pick from inside the panel keeps the full list ----
    showConfigTab('groups'); await tick();
    el('groupList').querySelector('[data-act="members"][data-grp="rm"]').click(); await tick();
    ok('Select members in the Groups tab selects the group\'s devices', json(selectedOf('node').sort()) === json(['ap', 'srv']));
    ok('…and the tab keeps its full list, with no line', grps().length === 4 && !barShown('groups'), json(grps()));
    renderGroupsPanel(true);
    ok('…drawn again while it shows, it still does', grps().length === 4 && !barShown('groups'), json(grps()));
    showConfigTab('networks'); await tick();
    ok('another tab, shown afterwards, narrows to the new selection', json(nets()) === json(['nA', '10.2.0.0/24']) && barShown('networks'), `${json(nets())} ${barText('networks')}`);
    showConfigTab('groups'); await tick();
    ok('…and so does the panel, once left and shown again', json(grps().slice().sort()) === json(['bld', 'rm']), json(grps()));
    await emptyMap();
    // A narrowed panel: a line in it keeps the list it shows, not the full one.
    await pickNode('rt');
    el('groupList').querySelector('[data-act="members"][data-grp="rk"]').click(); await tick();
    ok('Select members from a narrowed Groups tab keeps its narrowed list and line', json(selectedOf('node').sort()) === json(['rt', 'sw'])
       && json(grps().slice().sort()) === json(['bld', 'rk']) && barText('groups') === 'Showing 2 of 4 for Router-1', barText('groups'));
    showConfigTab('incidents'); await tick();
    ok('…while another tab goes by the devices now selected', barText('incidents') === 'Showing 1 of 2 for Rack A', barText('incidents'));
    await emptyMap();

    // ---- 9. Hidden tabs are not drawn on a selection ----
    showConfigTab('config'); await tick();
    el('groupList').innerHTML = '<p id="tabselMark"></p>';
    await pickNode('rt');
    ok('a pick on the map with Configuration up turns nothing (its editor shows)', activeConfigTab() === 'config' && !el('propertiesPane').classList.contains('hidden'));
    ok('…and leaves a hidden tab undrawn', !!el('tabselMark'));
    showConfigTab('groups'); await tick();
    ok('…which narrows once shown', !el('tabselMark') && json(grps().slice().sort()) === json(['bld', 'rk']) && barText('groups') === 'Showing 2 of 4 for Router-1', barText('groups'));
    await emptyMap();

    // ---- 10. Diagnostics with several devices ----
    showConfigTab('diagnostics'); await tick();
    ok('Diagnostics, nothing selected: the placeholder', !el('diagNoSelection').classList.contains('hidden') && el('diagDevicesPanel').classList.contains('hidden'));
    getNode('lap').gw = '10.9.9.9';   // off its subnet: its worst is Issues, the others' Warnings
    selectEntries([{ type: 'node', id: 'rt' }, { type: 'node', id: 'pc3' }, { type: 'node', id: 'lap' }]); await tick();
    const rows = [...el('diagDevicesList').querySelectorAll('.diag-dev')];
    ok('several devices: a row each, no placeholder', rows.length === 3 && el('diagNoSelection').classList.contains('hidden') && !el('diagDevicesPanel').classList.contains('hidden')
       && el('nodeDiagnosticsPanel').classList.contains('hidden'), String(rows.length));
    ok('…headed by how many', el('diagDevicesTitle').textContent === '3 devices');
    const rank = { bad: 0, warn: 1, good: 2 };
    const lv = rows.map((r) => ['bad', 'warn', 'good'].find((k) => r.querySelector('.diag-pill').classList.contains(k)));
    const worstOf = (id) => { const c = nodeChecks(getNode(id)); return c.some((x) => x.level === 'bad') ? 'bad' : c.some((x) => x.level === 'warn') ? 'warn' : 'good'; };
    ok('…each with its worst level', lv.every((x, i) => x === worstOf(rows[i].dataset.node)), json(lv));
    ok('…the levels differ, the worst first', json(lv) === json(['bad', 'warn', 'warn']) && rows[0].dataset.node === 'lap', json(lv));
    ok('…then by name', lv.every((x, i) => !i || rank[lv[i - 1]] < rank[x]
       || (rank[lv[i - 1]] === rank[x] && rows[i - 1].textContent.trim().localeCompare(rows[i].textContent.trim()) <= 0)), json(rows.map((r) => r.textContent.trim())));
    rows.find((r) => r.dataset.node === 'lap').click(); await tick();
    ok('a row selects its device, whose checks then show', state.selectedId === 'lap' && state.selection.size === 1 && !el('nodeDiagnosticsPanel').classList.contains('hidden')
       && el('diagDevicesPanel').classList.contains('hidden'));
    showConfigTab('config'); await tick();
    selectEntries([{ type: 'node', id: 'rt' }, { type: 'node', id: 'sw' }]); await tick();
    showConfigTab('diagnostics'); await tick();
    ok('selected on another tab: drawn when Diagnostics comes up', el('diagDevicesList').querySelectorAll('.diag-dev').length === 2);
    await pickLink('l1');
    // D472: a cable shows a way to each end's checks instead of the placeholder.
    ok('a cable: a button for each end, no placeholder', el('diagNoSelection').classList.contains('hidden') && !el('diagCableEnds').classList.contains('hidden')
       && el('diagCableEnds').querySelectorAll('.diag-end').length === 2 && el('diagDevicesPanel').classList.contains('hidden'));
    selectEntries([{ type: 'node', id: 'rt' }, { type: 'node', id: 'sw' }]); await tick();
    await emptyMap();
    ok('a click on empty map takes the rows away, the placeholder back', state.selection.size === 0 && el('diagDevicesPanel').classList.contains('hidden')
       && !el('diagNoSelection').classList.contains('hidden'));
    selectEntries([{ type: 'node', id: 'rt' }, { type: 'node', id: 'sw' }]); await tick();
    select(null, null); await tick();
    ok('…as does any clearing of the selection', el('diagDevicesPanel').classList.contains('hidden'));
    delete getNode('lap').gw;

    // ---- 10b. What a selection costs ----
    // Diagnostics with a whole-site set: one diagnosis for every row, not one
    // per device (each would key the memo over the whole document).
    selectEntries(state.nodes.map((n) => ({ type: 'node', id: n.id }))); await tick();
    let diagnosed = 0;
    const heldNow = window.currentDiagnosisNow;
    window.currentDiagnosisNow = function () { diagnosed++; return heldNow.apply(this, arguments); };
    try { refreshSelectedNodeDiagnostics(); } finally { window.currentDiagnosisNow = heldNow; }
    ok('Diagnostics for a whole-site set asks for the diagnosis once', diagnosed === 1 && el('diagDevicesList').querySelectorAll('.diag-dev').length === 9, String(diagnosed));
    await emptyMap();
    // Findings is drawn by the map's own redraw; the scope's catch-up draws
    // it again only when what it was drawn for changed.
    const countFindings = async (fn) => {
      let n = 0; const held = window.validateTopology;
      window.validateTopology = function () { n++; return held.apply(this, arguments); };
      try { await fn(); } finally { window.validateTopology = held; }
      return n;
    };
    showConfigTab('config'); await tick();
    const fullMap = await countFindings(async () => { await pickNode('rt'); await pickNode('sw'); await pickNode('srv'); });
    await emptyMap();
    state.settings.advanced = false; applyProfile(); await tick();
    const simple = await countFindings(async () => { await pickNode('rt'); await pickNode('sw'); await pickNode('srv'); });
    await emptyMap();
    state.settings.advanced = true; applyProfile(); await tick();
    ok('the Simple view draws Findings no more often for a pick than the Full editor', simple <= fullMap, `${simple} vs ${fullMap}`);

    // ---- 11. The Simple view ----
    state.settings.advanced = false; applyProfile(); await tick();
    ok('the Simple view has no narrowing', TopoScope.current() === null);
    await pickNode('rt');
    ok('…and a pick there shows the device as ever', state.selectedId === 'rt' && activeConfigTab() === 'config');
    await emptyMap();
    state.settings.advanced = true; applyProfile();

    // ---- 12. Words ----
    setLocale('es');
    selectEntries([{ type: 'node', id: 'rt' }]); await tick();
    ok('the line speaks Spanish', TopoScope.barText(TopoScope.current(), 1, 3) === 'Mostrando 1 de 3 para Router-1' && TopoScope.barText(TopoScope.current(), 0, 3) === 'Nada aquí para Router-1');
    setLocale('en');
    await emptyMap();

    showConfigTab('config');
    setLibraryPinned(heldPin);
    state.settings.advanced = wasAdvanced; applyProfile();
  } catch (e) {
    ok('the suite ran to its end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e));
  }
  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}, 600); });

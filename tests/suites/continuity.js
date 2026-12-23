// What stops if this fails (docs/continuity-plan.md stages 3-5, D468;
// js/whatif.js, js/providers.js, js/report.js):
//   1. a provider's failure: an internet company's own cloud and cable, a
//      power company's devices through their group, nothing for a provider
//      the rules leave out; the watched addresses lost through a device that
//      goes dark or credited to the provider; whom to call;
//   2. the bar: a provider asked about from its card, its devices marked and
//      the rest dimmed, "Also unreachable" and "Call", nothing written; the
//      card's button only for internet, power and cloud providers that look
//      after something; the bar's ✕ and the provider going away end it; a
//      device's answer names the outside services too;
//   3. the report's rows: providers, the cable into the internet, routers,
//      switches that take at least three devices, biggest first, a point that
//      stops nothing left out, the backup line said where the way out fails;
//   4. the section off by default, printed when ticked and escaped, the
//      summary's line only with the tick;
//   5. the strings in every locale.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const tick = () => new Promise((r) => setTimeout(r, 20));
  const N = (id, type, extra = {}) => Object.assign({ id, type, name: id.toUpperCase(), x: 0, y: 0, gw: '', dns: '', os: '', notes: '', nat: false,
    interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] }, extra);
  const L = (id, a, b, extra = {}) => Object.assign({ id, source: a, target: b }, extra);
  // net - rt - core - (acc1 - pc1, pc2) (acc2 - pc3) ; srv on core with a VM
  const site = (more = {}) => ({ v: DOC_VERSION,
    nodes: [N('net', 'cloud', { x: 400, y: 0, providers: ['pv1'] }), N('rt', 'router', { x: 400, y: 120 }), N('core', 'switch', { x: 400, y: 240, portCount: 8, interfaces: [], providers: ['pv3'] }),
      N('acc1', 'switch', { x: 200, y: 360, group: 'east', portCount: 8, interfaces: [] }), N('acc2', 'switch', { x: 600, y: 360, group: 'west', portCount: 8, interfaces: [] }),
      N('pc1', 'pc', { x: 100, y: 480, group: 'east' }), N('pc2', 'pc', { x: 300, y: 480, group: 'east' }), N('pc3', 'pc', { x: 600, y: 480, group: 'west' }),
      N('srv', 'server', { x: 800, y: 360 }), N('vm1', 'vm', { x: 800, y: 480, host: 'srv' })].concat(more.nodes || []),
    links: [L('l1', 'net', 'rt', { providers: ['pv1'] }), L('l2', 'rt', 'core'), L('l3', 'core', 'acc1'), L('l4', 'core', 'acc2'), L('l5', 'acc1', 'pc1'), L('l6', 'acc1', 'pc2'),
      L('l7', 'acc2', 'pc3'), L('l8', 'core', 'srv')].concat(more.links || []),
    groups: [{ id: 'east', name: 'East wing', kind: 'room', providers: ['pv2'] }, { id: 'west', name: 'West wing', kind: 'room' }],
    providers: [{ id: 'pv1', name: 'Fibra Norte', service: 'internet', phone: '555-0100' }, { id: 'pv2', name: 'Power Co', service: 'power' },
      { id: 'pv3', name: 'IT Desk', service: 'it', phone: '555-0199' }, { id: 'pv4', name: 'Books <b>Cloud</b>', service: 'cloud' }].concat(more.providers || []),
    watch: [{ id: 'wa1', name: 'Accounting SaaS', address: 'acct.example.org', via: 'rt', providers: ['pv4'] },
      { id: 'wa2', name: 'Public DNS', address: '1.1.1.1', via: 'rt' }] });
  const open = (doc) => { replaceDocument(doc, { origin: 'file', docId: 'doc-continuity' }); renderCanvasOnly(); };
  const ids = (set) => [...set].sort().join();
  try {
    setLocale('en');
    open(site());
    const W = TopoWhatIf;

    // ---- 1. A provider's failure ----
    const fibre = W.providerFailure('pv1');
    ok('an internet company fails its own cloud and cable', fibre.nodeIds.join() === 'net' && fibre.linkIds.join() === 'l1', JSON.stringify(fibre));
    const pf = W.plan(state.nodes, state.links, fibre);
    ok('…and everything behind them loses its way out', pf.kind === 'internet' && ids(pf.dark) === 'acc1,acc2,core,pc1,pc2,pc3,rt,srv,vm1' && ids(pf.down) === 'net', ids(pf.dark));
    ok('…with the outside services reached through the router', W.watchLost(pf, state.watch).map((w) => w.id).join() === 'wa1,wa2');
    const power = W.providerFailure('pv2');
    ok('a power company fails the devices of the room it covers', power.nodeIds.sort().join() === 'acc1,pc1,pc2' && !power.linkIds.length, JSON.stringify(power));
    const pp = W.plan(state.nodes, state.links, power);
    ok('…which stop, and nothing else loses its way', ids(pp.down) === 'acc1,pc1,pc2' && pp.dark.size === 0);
    const books = W.plan(state.nodes, state.links, W.providerFailure('pv4'));
    ok('a cloud provider that covers nothing on the map loses its credited service', books.dark.size === 0 && W.watchLost(books, state.watch).map((w) => w.id).join() === 'wa1');
    ok('who to call: the provider, or the failed device\'s own', W.callFor({ type: 'provider', id: 'pv1' }).map((p) => p.id).join() === 'pv1'
       && W.callFor({ type: 'node', id: 'core' }).map((p) => p.id).join() === 'pv3' && !W.callFor({ type: 'link', id: 'l3' }).length);
    ok('askable: internet, power and cloud providers that look after something', W.providerAskable(providerById('pv1')) && W.providerAskable(providerById('pv2'))
       && W.providerAskable(providerById('pv4')) && !W.providerAskable(providerById('pv3')));
    ok('the single form still answers as before', ids(W.plan(state.nodes, state.links, { type: 'node', id: 'acc1' }).dark) === 'pc1,pc2');

    // ---- 2. The bar and the cards ----
    showConfigTab('providers'); renderProvidersPanel(true);
    const cardBtn = (id) => document.querySelector(`[data-act="whatif"][data-pv="${id}"]`);
    ok('the button is on the internet, power and cloud cards, not the IT one', !!cardBtn('pv1') && !!cardBtn('pv2') && !!cardBtn('pv4') && !cardBtn('pv3'));
    const undoAt = _undoStack.length;
    cardBtn('pv1').click(); await tick();
    const bar = el('whatIfBar');
    ok('the bar names the provider and what stops', !bar.hidden && /If Fibra Norte stops: 9 devices lose their way to the internet\./.test(bar.textContent), bar.textContent);
    ok('…the outside services and whom to call', /Also unreachable: Accounting SaaS, Public DNS\./.test(bar.textContent) && /Call Fibra Norte, 555-0100\./.test(bar.textContent), bar.textContent);
    ok('…a cloud it stands for is not counted as a device it looks after', !/looks after/.test(bar.textContent));
    ok('on the map: its cloud marked and its cable cut, the rest dimmed', /wi-failed/.test(el('ui-node-net').getAttribute('class') || '')
       && el('ui-link-l1').classList.contains('wi-failed-link') && /wi-dark/.test(el('ui-node-pc3').getAttribute('class') || ''));
    ok('nothing written by asking', _undoStack.length === undoAt);
    cardBtn('pv2').click(); await tick();
    ok('a power company: the devices it looks after stop', /If Power Co stops: 3 devices it looks after stop\./.test(bar.textContent) && /East wing: ACC1, PC1, PC2/.test(bar.textContent), bar.textContent);
    bar.querySelector('[data-wi="close"]').click(); await tick();
    ok('the bar\'s ✕ ends it', !W.asked() && bar.hidden);
    cardBtn('pv4').click(); await tick();
    ok('a cloud provider: only its service is lost', /If Books <b>Cloud<\/b> stops:/.test(bar.textContent) && /Also unreachable: Accounting SaaS\./.test(bar.textContent) && !/Public DNS/.test(bar.textContent), bar.textContent);
    ok('…and the bar escapes the name', !bar.querySelector('b'));
    batch(() => { state.providers = state.providers.filter((p) => p.id !== 'pv4'); save(); renderCanvasOnly(); });
    await tick();
    ok('the provider going away ends it', !W.asked() && bar.hidden);
    undo(); await tick();
    select('rt', 'node'); await tick();
    W.toggle(); await tick();
    ok('a device\'s answer names the outside services too', /If RT fails: 8 devices lose their way to the internet\./.test(bar.textContent) && /Also unreachable: Accounting SaaS, Public DNS\./.test(bar.textContent), bar.textContent);
    W.stop(); select(null, null); await tick();

    // ---- 3. The report's rows ----
    const rows = W.continuity();
    const label = (r) => `${r.what}:${r.label}:${r.devices}:${r.lost.length}`;
    ok('the points, biggest first', rows.map(label).join(' | ') === 'provider:Fibra Norte:9:2 | cable:the cable between NET and RT:9:2 | router:RT:8:2 | switch:CORE:7:0 | provider:Power Co:3:0 | provider:Books <b>Cloud</b>:0:1',
       rows.map(label).join(' | '));
    ok('an access switch with two devices is left out, and so is the IT company', !rows.some((r) => r.label === 'ACC1' || r.label === 'IT Desk'));
    ok('no backup line marked on the way out', rows[0].backup === false && rows[1].backup === false && rows[3].backup === null);
    ok('names and whom to call travel with a row', rows[3].names.length === 6 && rows[3].call.map((c) => c.name).join() === 'IT Desk' && rows[0].call[0].reach === '555-0100');
    open(site({ nodes: [N('lte', 'cloud', { x: 700, y: 0 })], links: [L('lu', 'lte', 'core', { uplink: 'backup' })] }));
    const round = W.continuity();
    ok('a backup line into the core: neither line alone stops anything, so neither is a row', !round.some((r) => r.what === 'cable'), round.map(label).join(' | '));
    open(site({ nodes: [N('lte', 'cloud', { x: 700, y: 0 }), N('rt2', 'router', { x: 700, y: 120 })], links: [L('lu', 'lte', 'rt2', { uplink: 'backup' })] }));
    const standby = W.continuity().find((r) => r.what === 'cable' && /NET/.test(r.label));
    ok('a backup marked on a standby router not cabled in: said, and the fibre still stops everything', !!standby && standby.backup === true && standby.devices === 9, JSON.stringify(standby));

    // ---- 4. The report ----
    open(site());
    ok('the section is off by default', reportParts().sections.continuity === false);
    const m = reportModel();
    ok('the model carries the rows', (m.continuity || []).length === 6);
    const off = reportSheet(m, null), on = reportSheet(m, null, { sections: { continuity: true } });
    ok('not printed unless ticked', !/If something fails/.test(off) && /<h2>If something fails<\/h2>/.test(on));
    ok('printed with its rows, escaped', /Fibra Norte/.test(on) && /Books &lt;b&gt;Cloud&lt;\/b&gt;/.test(on) && !/Books <b>Cloud/.test(on) && /None marked/.test(on));
    ok('it says it is read off the map', /From the map, not a live test\./.test(on));
    const sumOff = summarySheet(m, {}), sumOn = summarySheet(m, { continuityLine: true });
    ok('the summary line only with the tick', !/If something fails/.test(sumOff)
       && /If Fibra Norte stops, 9 devices are affected\. Also unreachable: Accounting SaaS, Public DNS\. Call Fibra Norte, 555-0100\./.test(sumOn), sumOn.slice(sumOn.indexOf('If something'), sumOn.indexOf('If something') + 220));
    open({ v: DOC_VERSION, nodes: [N('a', 'pc'), N('b', 'pc')], links: [L('x', 'a', 'b')] });
    const empty = reportModel();
    ok('a map with nothing that stops anything: no rows, no section', !empty.continuity.length && !/If something fails/.test(reportSheet(empty, null, { sections: { continuity: true } })));

    // ---- 5. Translations ----
    const { has, locales } = window.CarinoI18N;
    const strings = ['If {name} stops:', '1 device it looks after stops.', '{n} devices it looks after stop.', 'What would stop on the map if they stopped',
      'Also unreachable: {list}.', 'Call {who}.', 'If something fails', 'What stops when one thing fails, and whom to call.', 'What fails', 'What stops',
      'Also unreachable', 'Backup line', 'Marked', 'None marked', 'If {name} stops, 1 device is affected.', 'If {name} stops, {n} devices are affected.',
      'What stops when a provider, the line out or a key device fails, read off the map.'];
    locales.forEach((loc) => ok(`${loc} carries the strings`, strings.every((s) => has(loc, s)), strings.filter((s) => !has(loc, s)).join(' | ')));
    open(site());
    setLocale('es');
    showConfigTab('providers'); renderProvidersPanel(true);
    cardBtn('pv1').click(); await tick();
    ok('the bar follows the language', /Si Fibra Norte deja de dar servicio:/.test(el('whatIfBar').textContent) && /Llame a Fibra Norte, 555-0100\./.test(el('whatIfBar').textContent), el('whatIfBar').textContent);
    W.stop();
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    try { setLocale('en'); } catch (e) { /* leave */ }
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

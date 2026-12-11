// The technical sheet's sections, a tick each (an owner request, 2026-11-04,
// docs/BACKLOG.md "Decisions taken": "Make ports table optional, we will make
// check marks for more specific reports"). What is held here:
//   1. reportParts().sections: every REPORT_SECTIONS key at its default
//      (all on but the Capacity Ports table, the Network log and the
//      Address history), a
//      boolean given for a key winning, unknown keys and non-booleans
//      ignored, no map meaning the defaults;
//   2. the default report: on every shipped template and a nearly full
//      switch, byte for byte the report with every section ticked minus
//      the Ports table (and the Capacity heading when that was all of it);
//      the summary sheet itself the same whatever is ticked;
//   3. each tick removes exactly its own section: the sheet cut at its h2
//      headings is the same list of pieces minus that section's (findings
//      takes To check on the next visit and Known / accepted with it), the
//      Capacity tables likewise at their h3; a diagram on a sheet of its
//      own goes with the Topology tick; with nothing in Capacity ticked no
//      Capacity heading is left; with everything off the sheet keeps its
//      Summary and Scope and method only;
//   4. the binder: nothing said is the defaults (no Ports table), its
//      sections map reaches every site's sheet;
//   5. buildSiteReport, dated: the dialog's sections reach the built
//      report and the dated counts are those of reportModel at that date;
//   6. the dialog: a tick per section starting from its default (the
//      Address history's too, off), read by readReportParts, the row hidden
//      with Technical details, the saved-search ticks hidden with the Saved
//      searches section, nothing kept between openings, a language switch
//      rewording the ticks and keeping them, the binder dialog listing them
//      too;
//   7. every tick's words in es, pt-BR, ja and ru;
//   8. pinned to the output from before the ticks existed: every shipped
//      template's report (both parts; technical with a diagram; and with
//      the Large map), the Ports table ticked, hashed against the hashes
//      the earlier reportSheet gave, with the clock held at 2026-11-05
//      (they were taken that day: ages and services count to it);
//   9. the review's fixes: a Ports table printed without Switch ports does
//      not point at it; the Large map's note prints with Topology unticked;
//      the binder cover's estate findings, addressing and topology follow
//      their ticks; a report without Changes (and no summary) does not move
//      a kept network's report baseline, site or binder.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const el = (id) => document.getElementById(id);
  const heldResponder = setDialogResponder((req) => (req.kind === 'confirm' ? true : null));
  setLocale('en');
  const KEYS = REPORT_SECTIONS.map((s) => s.key);
  const allOn = Object.fromEntries(KEYS.map((k) => [k, true]));
  const allOff = Object.fromEntries(KEYS.map((k) => [k, false]));
  const img = { url: 'data:image/png;base64,AAAA', width: 600, height: 400, scale: 1 };
  // A sheet cut at its h2 headings: [heading, piece] in order, each piece
  // trimmed (a section left out leaves only blank lines behind).
  const cut = (html, tag = 'h2') => html.split(`<${tag}>`).map((piece, i) => {
    const end = piece.indexOf(`</${tag}>`);
    return [i === 0 || end < 0 ? '' : piece.slice(0, end), piece.replace(/\s+$/, '')];
  });
  const HEADS = {
    findings: ['Findings', 'To check on the next visit', 'Known / accepted'], providers: ['Providers'], diagram: ['Topology'],
    devices: ['Device inventory'], inventory: ['Inventory'], racks: ['Racks'], ports: ['Switch ports'], cables: ['Connections'],
    wifi: ['Wi-Fi'], addressing: ['Addressing'], zones: ['Security zones'], vlans: ['VLANs'], searches: ['Saved searches'],
    changes: ['Changes since the last back-up', 'Changes since the last report']
  };
  const H3 = { capAddresses: 'Addresses', capPorts: 'Ports', capPoe: 'PoE' };
  const closet = () => {
    // A make and model (the Inventory section) and a trunk (VLANs).
    const sw = { id: 'sw', type: 'switch', name: 'Closet switch', x: 0, y: 0, portCount: 8, vendor: 'Cisco', model: 'C9200-24P',
      portAttrs: { p1: { vlan: 1, tagged: '10,20' } }, interfaces: [] };
    const nodes = [sw], links = [];
    for (let p = 1; p <= 7; p++) {
      nodes.push({ id: `h${p}`, type: 'pc', name: `H${p}`, x: 0, y: 0, interfaces: [{ id: 'i1', name: 'eth0', ip: `10.0.9.${p}/28` }] });
      links.push({ id: `l${p}`, source: 'sw', target: `h${p}`, sourceIface: `p${p}`, targetIface: 'i1' });
    }
    return { v: DOC_VERSION, networks: [{ id: 'n4', cidr: '10.0.9.0/28', name: 'Cams' }], nodes, links };
  };
  const portsOnly = () => {
    const d = closet();
    d.networks = [];
    d.nodes.forEach((n) => { n.interfaces.forEach((i) => { delete i.ip; }); });
    return d;
  };
  // Every shipped template, and two built here, each with a search marked
  // to print and a Changes section, so every section shows somewhere.
  const candidates = [...Object.keys(templatesData).sort().map((k) => [k, () => cloneData(templatesData[k])]), ['closet', closet], ['portsOnly', portsOnly]];
  const modelOf = (make) => {
    const d = make();
    d.searches = [{ id: 'sq_rs', name: 'Every PC', query: 'type:pc', print: true }];
    replaceDocument(d, { origin: 'file' });
    const m = reportModel();
    m.changes = { kind: 'backup', rows: [], at: Date.now() };
    return m;
  };

  try {
    // ---- 1. reportParts().sections ----
    const def = reportParts().sections;
    ok('every section key is in the map', show(Object.keys(def)) === show(KEYS), show(def));
    ok('every one on by default but the Ports table, the Problems and visits, the Network log and the Address history', KEYS.every((k) => def[k] === !(k === 'capPorts' || k === 'history' || k === 'log' || k === 'incidents')), show(def));
    ok('history is no longer reserved: it has a tick (stage 5)', REPORT_SECTIONS.find((s) => s.key === 'history').on === false
       && REPORT_SECTIONS.filter((s) => s.reserved).length === 0);
    const given = reportParts({ sections: { devices: false, capPorts: true, bogus: false, racks: 'no', history: true } }).sections;
    ok('a boolean wins; unknown keys and non-booleans are ignored', given.devices === false && given.capPorts === true && given.history === true
       && given.racks === true && !('bogus' in given), show(given));
    ok('no map, an empty one and a non-object all mean the defaults', [undefined, {}, null, 'x', 7, []].every((s) => show(reportParts({ sections: s }).sections) === show(def)));
    ok('the summary-only and the both reports carry the map too', show(reportParts({ summary: true, technical: false }).sections) === show(def));

    // ---- 2. the default report ----
    const differs = [], summaryDiffers = [];
    candidates.forEach(([name, make]) => {
      const m = modelOf(make);
      [null, img].forEach((image) => {
        const on = reportHtml(m, image, { summary: true, technical: true, sections: allOn });
        const dflt = reportHtml(m, image, { summary: true, technical: true });
        const ports = capacityPorts(m.capacity.ports || []);
        let want = on;
        if (ports) {
          const whole = `\n    <h2>Capacity</h2>\n    ${ports}\n`;
          want = on.includes(whole) ? on.replace(whole, '') : on.replace(ports, '');
        }
        if (dflt !== want) differs.push(`${name}${image ? ' +image' : ''}`);
        const sum = summarySheet(m, { image });
        const none = reportHtml(m, image, { summary: true, technical: true, sections: allOff });
        if (!on.includes(sum) || !none.includes(sum) || !dflt.includes(sum)) summaryDiffers.push(name);
      });
    });
    ok(`the default is every section but the Ports table, byte for byte (${candidates.length} documents, with and without a diagram)`, !differs.length, show(differs));
    ok('the summary sheet is the same whatever is ticked', !summaryDiffers.length, show(summaryDiffers));
    const cm = modelOf(closet);
    const cHtml = reportHtml(cm, null, { technical: true });
    ok('a nearly full switch: Addresses in Capacity, no Ports table by default', cHtml.includes('<h3>Addresses</h3>') && !cHtml.includes('<h3>Ports</h3>')
       && reportHtml(cm, null, { technical: true, sections: { capPorts: true } }).includes('<h3>Ports</h3>'));
    const pm = modelOf(portsOnly);
    ok('a Capacity holding only the Ports table has no heading by default', pm.capacity.ports.length === 1 && !reportHtml(pm, null).includes('<h2>Capacity</h2>')
       && reportHtml(pm, null, { sections: { capPorts: true } }).includes('<h2>Capacity</h2>'), show(pm.capacity.ports));

    // ---- 3. each tick removes exactly its section ----
    const seen = new Set(), wrong = [];
    candidates.forEach(([name, make]) => {
      const m = modelOf(make);
      const on = reportSheet(m, img, { sections: allOn });
      const pieces = cut(on);
      Object.entries(HEADS).forEach(([key, heads]) => {
        if (!pieces.some(([h]) => heads.includes(h))) return;
        seen.add(key);
        const off = cut(reportSheet(m, img, { sections: Object.assign({}, allOn, { [key]: false }) }));
        // The last piece (Scope and method) carries a diagram sheet of the
        // diagram's own: the Topology tick takes that too.
        // Without Switch ports the Capacity Ports table's intro stops
        // pointing at it, and that one sentence is all that changes there.
        const unpoint = (p) => p.replace(' Every port of every switch is under Switch ports.', '');
        const want = pieces.filter(([h]) => !heads.includes(h)).map(([h, p]) => [h, key === 'ports' && h === 'Capacity' ? unpoint(p) : p]);
        // Only there: every other tick leaves the pages after the sheet
        // (the diagram's own page, the Large map) byte for byte.
        const strip = (list) => show(list.map(([h, p]) => (key === 'diagram' && h === 'Scope and method' ? p.split('</footer>')[0] : p)));
        if (strip(off) !== strip(want)) wrong.push(`${name}: ${key}`);
      });
      const cap = pieces.find(([h]) => h === 'Capacity');
      if (cap) {
        const capOn = cut(cap[1], 'h3');
        Object.entries(H3).forEach(([key, h3]) => {
          if (!capOn.some(([h]) => h === h3)) return;
          seen.add(key);
          const offCap = cut(reportSheet(m, img, { sections: Object.assign({}, allOn, { [key]: false }) })).find(([h]) => h === 'Capacity');
          const want = capOn.filter(([h]) => h !== h3);
          const got = offCap ? cut(offCap[1], 'h3') : [];
          if (want.length > 1 ? show(got) !== show(want) : !!offCap) wrong.push(`${name}: ${key}`);
        });
      }
    });
    // The Address history needs a kept network's trail, which these models
    // have not: tests/suites/addresshistory.js holds it.
    // The Network log needs a log, which no shipped template has: it is
    // held just below (and in tests/suites/mergeapply.js).
    // The Problems and visits need a report, which no shipped template has
    // either: held below too. Nor do any have security zones: their section
    // and its tick are held in tests/suites/zonechecks.js.
    const printable = KEYS.filter((k) => !REPORT_SECTIONS.find((s) => s.key === k).reserved && k !== 'history' && k !== 'log' && k !== 'incidents' && k !== 'zones');
    ok('every section turns up in some document here', printable.every((k) => seen.has(k)), show(printable.filter((k) => !seen.has(k))));
    ok('each tick takes out exactly its own section and leaves every other byte for byte', !wrong.length, show(wrong));
    {
      // A network with a log: the Network log tick prints it after Changes
      // and takes out only it.
      const lm = modelOf(closet);
      lm.log = [{ id: 'lg_rs1', at: Date.UTC(2026, 10, 9, 12), kind: 'merge', source: 'tech.json', counts: { added: 2, changed: 1, removed: 0, conflicts: 0 }, mode: 'two-way' }];
      const lOn = reportSheet(lm, null, { sections: allOn });
      const lOff = reportSheet(lm, null, { sections: Object.assign({}, allOn, { log: false }) });
      const hs = cut(lOn).map(([h]) => h);
      ok('a network with a log: its section after Changes', hs.indexOf('Network log') === hs.indexOf('Changes since the last back-up') + 1, show(hs));
      ok('and its tick takes out only it', show(cut(lOn).filter(([h]) => h !== 'Network log')) === show(cut(lOff)));
      ok('off by default', !reportSheet(lm, null, {}).includes('<h2>Network log</h2>'));
    }
    {
      // A network with a problem report and a visit (docs/SCOPE.md step 4):
      // the Problems and visits tick prints them after Changes, before the
      // Network log, the visit read from the log by id.
      const im = modelOf(closet);
      im.incidents = [{ id: 'inrs1', at: Date.UTC(2026, 10, 9, 9), status: 'visited', symptom: 'internet', nodeIds: [], text: 'Nothing loads.',
        reporter: { name: 'Ana', phone: '555-1' }, routedTo: [], visits: ['lg_rsv', 'lg_gone'] }];
      im.log = [{ id: 'lg_rsv', at: Date.UTC(2026, 10, 9, 12), kind: 'visit', incidentId: 'inrs1', providerId: 'pX', provider: 'Fibra', by: 'Juan', outcome: 'fixed', notes: 'New cable.' }];
      const iOn = reportSheet(im, null, { sections: allOn });
      const iOff = reportSheet(im, null, { sections: Object.assign({}, allOn, { incidents: false }) });
      const hs = cut(iOn).map(([h]) => h);
      ok('a network with a report: Problems and visits after Changes, before the Network log',
         hs.indexOf('Problems and visits') === hs.indexOf('Changes since the last back-up') + 1 && hs.indexOf('Network log') === hs.indexOf('Problems and visits') + 1, show(hs));
      ok('it prints the words, the reporter, the visit and its notes, and says a visit it does not hold',
         iOn.includes('Nothing loads.') && iOn.includes('Ana · 555-1') && iOn.includes('Visit by Juan (Fibra)') && iOn.includes('New cable.') && iOn.includes('A visit recorded elsewhere.'));
      ok('its tick takes out only it', show(cut(iOn).filter(([h]) => h !== 'Problems and visits')) === show(cut(iOff)));
      ok('off by default', !reportSheet(im, null, {}).includes('<h2>Problems and visits</h2>'));
    }
    // A diagram too big for the text goes on a landscape page of its own;
    // its tick takes that page as well.
    const big = modelOf(() => cloneData(templatesData[Object.keys(templatesData).sort()[0]]));
    const bigImg = { url: img.url, width: 6000, height: 800, scale: 1 };
    const away = reportSheet(big, bigImg, { sections: allOn });
    const noAway = reportSheet(big, bigImg, { sections: Object.assign({}, allOn, { diagram: false }) });
    ok('a diagram on a page of its own goes with the Topology tick', reportDiagramLayout(bigImg, big.counts.devices).kind === 'sheet'
       && away.includes('class="sheet land"') && !noAway.includes('class="sheet land"') && !noAway.includes('<h2>Topology</h2>'));
    ok('while the Large map, asked for, still prints', reportSheet(big, bigImg, { sections: Object.assign({}, allOn, { diagram: false }), largeMap: true }).includes('class="sheet land'));
    const capNone = reportSheet(cm, null, { sections: Object.assign({}, allOn, { capAddresses: false, capPorts: false, capPoe: false }) });
    ok('nothing in Capacity ticked: no Capacity heading', !capNone.includes('<h2>Capacity</h2>') && reportSheet(cm, null, { sections: allOn }).includes('<h2>Capacity</h2>'));
    const bare = reportSheet(modelOf(() => cloneData(templatesData[Object.keys(templatesData).sort()[0]])), img, { sections: allOff });
    ok('everything off: the Summary and Scope and method, no other heading', show(cut(bare).slice(1).map(([h]) => h)) === show(['Summary', 'Scope and method']), show(cut(bare).map(([h]) => h)));

    // ---- 4. the binder ----
    const entries = [{ id: 'c1', name: 'Closet', updated: 1, doc: closet() }, { id: 'c2', name: 'Spare', updated: 1, doc: portsOnly() }];
    const binder = binderModel(entries, { site: 'Estate', client: '', engineer: '', ref: '', date: '', scope: '' });
    const bDefault = binderHtml(binder, {});
    ok('a binder with nothing said prints the defaults: no Ports table', bDefault === binderHtml(binder, {}, { technical: true, sections: {} })
       && !bDefault.includes('<h3>Ports</h3>') && (bDefault.match(/<h2>Capacity<\/h2>/g) || []).length === 1);
    ok('and with it ticked, each site\'s table', (binderHtml(binder, {}, { technical: true, sections: { capPorts: true } }).match(/<h3>Ports<\/h3>/g) || []).length === 2);
    const bNoDev = binderHtml(binder, {}, { technical: true, sections: { devices: false, cables: false } });
    ok('a binder\'s sections reach every site\'s sheet', (bDefault.match(/<h2>Device inventory<\/h2>/g) || []).length === 2
       && !bNoDev.includes('<h2>Device inventory</h2>') && !bNoDev.includes('<h2>Connections</h2>') && bNoDev.includes('<h2>Estate addressing</h2>'));

    // ---- 5. buildSiteReport, dated ----
    replaceDocument(closet(), { origin: 'file' });
    const heldCapture = window.captureReportDiagram;
    window.captureReportDiagram = async () => null;
    try {
      const meta = normalizeReportMeta({ site: 'Closet', date: '2024-01-15' });
      const built = await buildSiteReport(meta, { technical: true, sections: { devices: false, capPorts: true } });
      const dated = reportModel(meta);
      ok('the dialog\'s sections reach the built report', !built.html.includes('<h2>Device inventory</h2>') && built.html.includes('<h3>Ports</h3>')
         && built.html.includes('<h2>Connections</h2>'));
      ok('and a dated report counts to its date as before', built.html.includes(`<b>${dated.counts.devices}</b><span>Devices</span>`) && built.meta.date === '2024-01-15', built.meta.date);
    } finally { window.captureReportDiagram = heldCapture; }

    // ---- 6. the dialog ----
    const d = closet();
    d.searches = [{ id: 'sq_rs', name: 'Every PC', query: 'type:pc', print: true }];
    replaceDocument(d, { origin: 'file' });
    openReportDialog();
    const ticks = () => [...document.querySelectorAll('#reportSectionsList [data-section]')];
    ok('a tick per section, the Address history\'s too', show(ticks().map((c) => c.dataset.section)) === show(KEYS));
    ok('each starting from its default', ticks().every((c) => c.checked === def[c.dataset.section]));
    ok('readReportParts reads them as the defaults', show(readReportParts().sections) === show(def));
    const tick = (key) => ticks().find((c) => c.dataset.section === key);
    tick('devices').checked = false; tick('devices').dispatchEvent(new Event('change', { bubbles: true }));
    tick('capPorts').checked = true; tick('capPorts').dispatchEvent(new Event('change', { bubbles: true }));
    const read = readReportParts().sections;
    ok('an unticked one and a ticked one reach readReportParts', read.devices === false && read.capPorts === true && read.history === false, show(read));
    ok('the row shows with Technical details', !el('reportSectionsRow').classList.contains('hidden') && !el('reportSearchesRow').classList.contains('hidden'));
    tick('searches').checked = false; tick('searches').dispatchEvent(new Event('change', { bubbles: true }));
    ok('the saved-search ticks hide with the Saved searches section', el('reportSearchesRow').classList.contains('hidden'));
    tick('searches').checked = true; tick('searches').dispatchEvent(new Event('change', { bubbles: true }));
    ok('and come back with it', !el('reportSearchesRow').classList.contains('hidden'));
    el('reportTechnical').checked = false; el('reportTechnical').dispatchEvent(new Event('change'));
    ok('the row hides with Technical details', el('reportSectionsRow').classList.contains('hidden') && el('reportSearchesRow').classList.contains('hidden'));
    el('reportTechnical').checked = true; el('reportTechnical').dispatchEvent(new Event('change'));
    ok('and shows again with it', !el('reportSectionsRow').classList.contains('hidden'));
    setLocale('es');
    renderReportDialog();
    const esTick = tick('devices');
    ok('a language switch rewords the ticks and keeps them', !esTick.checked && tick('capPorts').checked
       && esTick.parentElement.textContent.includes('Inventario de dispositivos'), esTick.parentElement.textContent);
    setLocale('en');
    renderReportDialog();
    closeReportDialog();
    openReportDialog();
    ok('nothing is kept between openings', ticks().every((c) => c.checked === def[c.dataset.section]));
    closeReportDialog();
    openReportDialog('binder');
    ok('the binder dialog lists them too', ticks().length === KEYS.length && !el('reportSectionsRow').classList.contains('hidden'));
    closeReportDialog();
    // Phone widths (44px ticks, the list wrapping, no horizontal scroll) are
    // checked in the Playwright pass at 360, 390 and 1280, not here: the
    // instrumented page cannot frame a second copy of itself.

    // ---- 7. words ----
    const words = REPORT_SECTIONS.filter((s) => !s.reserved).map((s) => s.label)
      .concat(['Sections', 'Untick a section to leave it out of the technical details. The summary does not change.', 'The nearly full switches only; Switch ports lists every port.',
        'Switches and access points with few or no free ports left.']);
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => {
      const missing = words.filter((w) => !window.CarinoI18N.has(loc, w));
      ok(`every tick's words in ${loc}`, !missing.length, show(missing));
    });

    // ---- 8. pinned to the output from before the ticks ----
    // FNV-1a and length of each report, as js/report.js printed them before
    // REPORT_SECTIONS (the Ports table then always printed). A change to a
    // template or to what a report says changes these on purpose: take them
    // again then, from the code before that change.
    // Taken again for document v18 (several providers per item, inherited
    // per service): bank and hospital name two providers on their edge
    // firewall, and the devices of callcenter, datacenter and imaging that
    // name a provider of their own now also list their group's provider of
    // another service.
    // Taken again for the samples' power (js/data.js "Power in the samples"):
    // every template prints its Watts column, and those with cameras, phones
    // or access points on a switch their PoE.
    const GOLD = {
    bank: ['b033b741:36076', '24ca61e1:33239', 'f0d4c7e1:39033'],
    bank_simple: ['f773214d:30794', '2b4b100:28841', 'b47e7b4:34635'],
    callcenter: ['d96662ad:47710', '963c06cd:44010', 'b6c2a589:49804'],
    callcenter_simple: ['c4b03f3c:34751', 'ff01b127:32486', '8c289a95:38280'],
    campus: ['1e7c5ffb:38848', '7b4bd59f:36130', 'f173d2e3:41924'],
    campus_simple: ['8f3218e7:33779', 'fd06d112:31697', '60b1ab7e:37491'],
    datacenter: ['af347aa8:59508', '79147e7e:55553', '43b1993a:61347'],
    datacenter_simple: ['7dffb44b:32441', 'acc59d2:30592', '3fb5feac:36386'],
    errors: ['5d258fc9:34405', 'fbe620cd:31348', '43187f33:37142'],
    errors_simple: ['ccc8be0b:26688', '46f6a08c:24826', 'fec8a1ce:30620'],
    factory: ['89606d24:34409', '988780b0:31899', '305bc746:37693'],
    factory_simple: ['6e50afe1:32822', '424c594b:30655', '1b436e1b:36449'],
    hospital: ['405ca52c:40025', '92264666:36840', '444a04ce:42634'],
    hospital_simple: ['94742a0d:36276', '1d8cee93:33875', 'd3efea9d:39669'],
    hotel: ['9f048a40:42580', '47f4b268:39543', 'cb9c35fe:45337'],
    hotel_simple: ['7539cf9f:34160', '307a76af:31909', '51bb326b:37703'],
    house: ['32bdabfa:29283', '8cbf8f2c:27401', 'f09d3560:33195'],
    house_simple: ['27b058cc:25745', '5c97e425:24287', '1620de21:30081'],
    imaging: ['e404fa3e:54800', 'c0cea937:50173', '52abae0b:55967'],
    imaging_simple: ['b44059e8:32069', '611e5a8a:29960', '39600da4:35754'],
    military: ['c9a49c7e:47756', 'bc89ad75:44800', '92ed17b1:50594'],
    military_simple: ['b08529bc:32627', '3906d5b9:30486', '634b1d8b:36280'],
    offlineBalanced: ['9090afdd:31700', 'a976e3a4:29981', 'cc9ff796:35775'],
    offlineBalanced_simple: ['750c9c2e:30069', 'b916c048:28280', 'ac9fad24:34074'],
    offlineExtended: ['b0aeb627:35610', '93eaa996:33633', '1ef3aac4:39427'],
    offlineExtended_simple: ['7d15b8a8:31166', '1fb1846:29285', '5a47d8f4:35079'],
    offlineLean: ['8dcc654:27481', 'ff37ed7:26054', 'd7f923b7:31848'],
    offlineLean_simple: ['89278cc2:24625', 'f2d79230:23266', '79b38a54:29060'],
    retail: ['5494a2f3:39343', '58ba6b14:36533', '4b18c45a:42327'],
    retail_simple: ['4aadde8:35785', '102a37f9:33527', '7a270e99:39321'],
    // Taken again for VLAN stage 2a: the Showcase's Studio trunk (its port
    // map's Untagged/Tagged columns and the VLANs section); with the old
    // Showcase the old values still held.
    showcase: ['bd150c91:102212', '1b8b7add:95062', 'a30cfe6d:100856'],
    studio: ['88ba082a:32757', '5ffd6c70:30338', 'a2521a:36132'],
    studio_simple: ['e3ff1d8d:32575', '1e8ef328:30519', 'db1c59da:36313'],
    vessel: ['36df971e:37583', 'f03051fc:35013', '3afa9324:40807'],
    vessel_simple: ['af378988:34827', 'd178d206:32664', '4641e3a4:38458'],
    warehouse: ['ede71809:36653', 'b6f98496:34193', 'ec63e:39987'],
    warehouse_simple: ['cd782eb8:32737', '39bd92bc:30592', '83e4c4a2:36386'],
    // The textbook zone-based firewall (stage 7 of docs/security-zones-plan.md);
    // Bank Branch's values above changed with its zones (its Security zones section).
    zbf: ['f35fbe1f:35053', '3eb68a88:33454', 'e15152aa:39248'],
    };
    const fnv = (str) => { let x = 2166136261; for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x.toString(16) + ':' + str.length; };
    const goldImg = { url: 'data:image/png;base64,AAAA', width: 3000, height: 2000, scale: 1 };
    const RealDate = window.Date;
    const at = new RealDate('2026-11-05T12:00:00').getTime();
    window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(at); } static now() { return at; } };
    const goldOff = [];
    try {
      Object.keys(templatesData).sort().forEach((k) => {
        replaceDocument(cloneData(templatesData[k]), { origin: 'file' });
        const m = reportModel();
        const ex = { sections: { capPorts: true } };
        const got = [reportHtml(m, null, Object.assign({ summary: true, technical: true }, ex)),
          reportHtml(m, goldImg, Object.assign({ technical: true }, ex)),
          reportHtml(m, goldImg, Object.assign({ technical: true, largeMap: true }, ex))].map(fnv);
        if (show(got) !== show(GOLD[k])) goldOff.push(`${k} ${got.join(' ')}`);
      });
    } finally { window.Date = RealDate; }
    ok(`every template's report is the one printed before the ticks (${Object.keys(GOLD).length} templates, 3 reports each)`,
       !goldOff.length && Object.keys(GOLD).length === Object.keys(templatesData).length, show(goldOff));

    // ---- 9. the review's fixes ----
    const capOnly = reportSheet(cm, null, { sections: { capPorts: true, ports: false } });
    const capBoth = reportSheet(cm, null, { sections: { capPorts: true } });
    ok('a Ports table without Switch ports does not point at it', capOnly.includes('<h3>Ports</h3>') && !capOnly.includes('<h2>Switch ports</h2>')
       && !capOnly.includes('under Switch ports') && capOnly.includes('Switches and access points with few or no free ports left.</p>')
       && capBoth.includes('Every port of every switch is under Switch ports.'));
    const largeOnly = reportSheet(big, bigImg, { sections: { diagram: false }, largeMap: true });
    const largeNote = t('A large map is at the end: an overview with each sheet marked, then {n} landscape sheets.', { n: reportDiagramLayout(bigImg, big.counts.devices, { large: true }).tiles.length });
    ok('the Large map with Topology unticked still says it is at the end', largeOnly.includes(escapeHtml(largeNote)) && largeOnly.includes('<h2>Topology</h2>')
       && !largeOnly.includes('class="figure"') && !reportSheet(big, bigImg, { sections: { diagram: false } }).includes('<h2>Topology</h2>'));
    const COVER = { findings: 'Findings across the estate', addressing: 'Estate addressing', diagram: 'Estate topology' };
    const coverOn = binderCoverSheet(binder, reportSections({}));
    const coverWrong = Object.entries(COVER).filter(([key, head]) => {
      const off = binderCoverSheet(binder, reportSections({ [key]: false }));
      return !coverOn.includes(`<h2>${head}</h2>`) || off.includes(`<h2>${head}</h2>`)
        || Object.values(COVER).some((h) => h !== head && !off.includes(`<h2>${h}</h2>`));
    });
    ok('the binder cover\'s estate findings, addressing and topology follow their ticks', !coverWrong.length && coverOn === binderCoverSheet(binder), show(coverWrong));
    const bCover = binderHtml(binder, {}, { technical: true, sections: { findings: false, addressing: false, diagram: false } });
    ok('and the binder passes its ticks to the cover', !Object.values(COVER).some((h) => bCover.includes(`<h2>${h}</h2>`)) && bCover.includes('<h2>Sites</h2>'));
    ok('a report shows changes with the summary or the Changes tick', reportShowsChanges(reportParts({}))
       && reportShowsChanges(reportParts({ summary: true, technical: false })) && reportShowsChanges(reportParts({ summary: true, sections: { changes: false } }))
       && !reportShowsChanges(reportParts({ technical: true, sections: { changes: false } })));
    replaceDocument(closet(), { origin: 'file' });
    const heldCap = window.captureReportDiagram, heldSnap = window.takeSnapshot, heldLib = state.libraryId, heldRO = state.readOnly;
    const snaps = [];
    window.captureReportDiagram = async () => null;
    window.takeSnapshot = (id, kind) => { snaps.push(`${id}:${kind}`); };
    try {
      state.libraryId = 'rs_kept'; state.readOnly = false;
      const keptOn = await buildSiteReport(null, { technical: true });
      const keptOff = await buildSiteReport(null, { technical: true, sections: { changes: false } });
      const keptSum = await buildSiteReport(null, { summary: true, technical: true, sections: { changes: false } });
      if (keptOn.onKept) keptOn.onKept();
      ok('a site report with Changes moves the baseline when handed over', snaps.join() === 'rs_kept:report', snaps.join());
      ok('without Changes (and no summary) it does not', keptOff.onKept === null && typeof keptSum.onKept === 'function');
      state.libraryId = heldLib;
      const heldEntries = window.libraryEntries;
      window.libraryEntries = () => entries.map((e) => Object.assign({}, e, { doc: cloneData(e.doc) }));
      try {
        snaps.length = 0;
        const bOn = await buildBinderReport({}, { images: false, parts: { technical: true } });
        const bOff = await buildBinderReport({}, { images: false, parts: { technical: true, sections: { changes: false } } });
        const bSum = await buildBinderReport({}, { images: false, parts: { summary: true, technical: true, sections: { changes: false } } });
        bOn.onKept();
        ok('the binder likewise', snaps.join() === 'c1:report,c2:report' && bOff.onKept === null && typeof bSum.onKept === 'function', snaps.join());
      } finally { window.libraryEntries = heldEntries; }
    } finally {
      window.captureReportDiagram = heldCap; window.takeSnapshot = heldSnap; state.libraryId = heldLib; state.readOnly = heldRO;
    }
  } catch (e) {
    ok('suite ran to the end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e));
  } finally {
    setDialogResponder(heldResponder);
    setLocale('en');
  }

  const pre = document.createElement('pre');
  pre.id = 'TESTOUT';
  pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}, 300); });

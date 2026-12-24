// The Monitoring Lab, the samples' answer checks, and the checks made
// mature (docs/SCOPE.md D469; js/data.js checksLab and SAMPLE_EXTRAS,
// js/checks.js reasonText, checkWarnings and certWarnText, has:check and
// has:watch in js/query.js, the Checks column in js/table.js):
//   1. the lab: an Examples card just before the Full Showcase, with no
//      simple version; it loads, satisfies the schema, opens with no
//      finding at all, has a check of each of the 15 kinds on documentation
//      addresses only (TEST-NET-1, -2 and -3), its check ids the same on two
//      loads and as written, every device Record only and its three
//      watched addresses (a ping, a DNS question, HTTPS) reached through
//      the router and Record only; the plan says so on every item;
//   2. the samples: the Imaging Centre, Retail POS, Hospital and Full
//      Showcase carry checks with ids of their own, Record only; no simple
//      sample has a check or a watched address;
//   3. the warnings on a check card for a check that can never run: a DNS
//      check with no name, a TCP check with no port, an address the device
//      does not have, a device with no address; none on the lab's other
//      checks or its watched addresses; drawn in the card on the website;
//      not findings;
//   4. every reason the app can send said in a sentence, an unknown one as
//      sent; the line of a check that is not answering; Spanish, and every
//      sentence in es, pt-BR, ru and ja, Japanese saying PC;
//   5. the certificate: a warning line once it has ended or ends within 14
//      days, none past that or with no date; on the card;
//   6. has:check (checks, monitored) and has:watch (watched); the search
//      box's tooltip names has:check;
//   7. the Table's Checks column: the count and the kinds, blank for none,
//      sorted; offered only while a device has a check.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const el = (id) => document.getElementById(id);
  const tick = () => new Promise((r) => setTimeout(r, 20));
  const CK = window.TopoChecks;
  const { MESSAGES } = window.CarinoI18N;
  const heldResponder = setDialogResponder((req) => (req.kind === 'confirm' ? true : null));
  const heldView = state.settings.view;
  const open = (key) => { replaceDocument(cloneData(templatesData[key]), { origin: 'template' }); renderCanvasOnly(); };
  const checksOf = () => state.nodes.flatMap((n) => (n.checks || []).map((c) => ({ n, c })));
  try {
    state.settings.advanced = true; applyProfile();

    // ---- 1. The lab ----
    const metaKeys = TEMPLATE_META.map((m) => m.key);
    const meta = TEMPLATE_META.find((m) => m.key === 'checksLab');
    ok('the lab is an Examples card just before the Full Showcase', !!meta && meta.example === true && metaKeys.indexOf('checksLab') === metaKeys.indexOf('showcase') - 1
       && meta.name === 'Monitoring Lab' && !!meta.blurb, show(meta));
    ok('it has no simple version', !!templatesData.checksLab && !templatesData['checksLab' + SIMPLE_SUFFIX]);
    renderLibrary();
    const exRows = [...el('exampleTemplateList').querySelectorAll('.lib-item')];
    ok('the card is the last of the Examples, one button', exRows.length > 0 && exRows[exRows.length - 1].textContent.includes('Monitoring Lab') && !exRows[exRows.length - 1].querySelector('.tpl-btn'));

    open('checksLab');
    ok('it loads', !!getNode('cl_rtr') && state.nodes.length === 21, String(state.nodes.length));
    const schema = JSON.parse(await (await fetch(`schema/topo-v${DOC_VERSION}.json`)).text());
    const typeOk = (t, v) => (Array.isArray(t) ? t : [t]).some((x) => (x === 'integer' ? Number.isInteger(v) : x === 'array' ? Array.isArray(v)
      : x === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v) : x === 'null' ? v === null : x === 'number' ? typeof v === 'number' && Number.isFinite(v) : typeof v === x));
    const check = (s, v, path = '$') => {
      if (s === true || s === undefined) return [];
      if (s.$ref) return check(s.$ref.replace('#/$defs/', '').split('/').reduce((o, k) => o[k], schema.$defs), v, path);
      if (s.anyOf) { const errs = s.anyOf.map((x) => check(x, v, path)); return errs.some((e) => !e.length) ? [] : [`${path}: none of anyOf`]; }
      if ('const' in s && v !== s.const) return [`${path}: not ${s.const}`];
      if (s.enum && !s.enum.includes(v)) return [`${path}: ${show(v)} not in enum`];
      if (s.type && !typeOk(s.type, v)) return [`${path}: ${show(v)} not ${s.type}`];
      const errs = [];
      if (typeof v === 'number' && ((s.minimum !== undefined && v < s.minimum) || (s.maximum !== undefined && v > s.maximum))) errs.push(`${path}: out of range`);
      if (typeof v === 'string' && s.pattern && !new RegExp(s.pattern).test(v)) errs.push(`${path}: not /${s.pattern}/`);
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        (s.required || []).forEach((k) => { if (!(k in v)) errs.push(`${path}: no ${k}`); });
        Object.keys(v).forEach((k) => {
          if (v[k] === undefined) return;
          if (s.properties && k in s.properties) { errs.push(...check(s.properties[k], v[k], `${path}.${k}`)); return; }
          const pp = s.patternProperties && Object.keys(s.patternProperties).find((re) => new RegExp(re).test(k));
          if (pp) { errs.push(...check(s.patternProperties[pp], v[k], `${path}.${k}`)); return; }
          if (s.additionalProperties === false && (s.properties || s.patternProperties)) errs.push(`${path}: extra ${k}`);
          else if (s.additionalProperties && typeof s.additionalProperties === 'object') errs.push(...check(s.additionalProperties, v[k], `${path}.${k}`));
        });
      }
      if (Array.isArray(v)) {
        if (s.maxItems !== undefined && v.length > s.maxItems) errs.push(`${path}: too many`);
        if (s.items) v.forEach((x, i) => errs.push(...check(s.items, x, `${path}[${i}]`)));
      }
      return errs;
    };
    const file = withTopoSchema({ kind: 'nettopology', version: 1, name: 'Monitoring Lab', doc: canonicalDoc(templatesData.checksLab) });
    const schemaErrs = check(schema, file).concat(check(schema.$defs.networkFile, file));
    ok('it satisfies the schema, its checks and watched addresses written', !schemaErrs.length && (file.doc.watch || []).length === 3 && file.doc.nodes.some((n) => (n.checks || []).length),
       schemaErrs.slice(0, 3).join(' | '));
    const fs = topologyFindings();
    ok('it opens with no finding at all', !fs.length, fs.map((f) => `${f.key} ${f.subject}`).join(' / '));
    const kinds = [...new Set(checksOf().map((x) => x.c.proto))].sort();
    ok('a check of each of the 15 kinds', kinds.length === 15 && show(kinds) === show(CHECK_PROTOCOLS.slice().sort()), kinds.join(','));
    const testNet = (ip) => /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+(\/\d+)?$/.test(ip);
    const offNet = state.nodes.flatMap((n) => (n.interfaces || []).map((i) => i.ip).filter(Boolean)).filter((ip) => !testNet(ip))
      .concat(checksOf().map((x) => x.c.ip).filter(Boolean).filter((ip) => !testNet(ip)))
      .concat((state.watch || []).map((w) => w.address).filter((a) => !testNet(a)));
    ok('every address is a documentation one, so nothing ever answers', !offNet.length, offNet.join(','));
    const ids = () => checksOf().map((x) => `${x.n.id}/${x.c.id}`).concat((state.watch || []).flatMap((w) => [w.id].concat((w.checks || []).map((c) => `${w.id}/${c.id}`))));
    const first = ids();
    const written = templatesData.checksLab.nodes.flatMap((n) => (n.checks || []).map((c) => `${n.id}/${c.id}`));
    open('checksLab');
    ok('every check id is its own and the same on a second load', show(ids()) === show(first) && first.length === 25 && first.every((k) => !/\/ck\d/.test(k))
       && show(checksOf().map((x) => `${x.n.id}/${x.c.id}`)) === show(written), first.slice(0, 4).join(','));
    const raising = state.nodes.filter((n) => (n.checks || []).length && !nodeRecordsOnly(n)).map((n) => n.id);
    ok('every device with a check is Record only', !raising.length && state.nodes.filter((n) => (n.checks || []).length).length === 16, raising.join(','));
    const w = state.watch || [];
    ok('three watched addresses: a ping, a DNS question and HTTPS, through the router, Record only',
       w.length === 3 && show(w.map((x) => x.checks.map((c) => c.proto).join())) === show(['ping', 'dns', 'https']) && w.every((x) => x.via === 'cl_rtr' && watchRecordsOnly(x) && !x.outage),
       show(w));
    const plan = CK.monitorPlan({ nodes: state.nodes, links: state.links, groups: state.groups, watch: state.watch });
    ok('the plan asks every check, each one Record only', plan.items.length === 22 && plan.items.every((i) => i.recordOnly === true), `${plan.items.length}`);

    // ---- 2. The samples ----
    const want = { imaging: ['dicom', 'https'], retail: ['https', 'tcp'], hospital: ['dicom', 'mllp'], showcase: ['dicom', 'https', 'ping', 'rtsp', 'sip', 'tcp'] };
    Object.entries(want).forEach(([k, protos]) => {
      open(k);
      const all = checksOf();
      const got = [...new Set(all.map((x) => x.c.proto))].sort();
      const own = all.every((x) => templatesData[k].nodes.some((n) => n.id === x.n.id && (n.checks || []).some((c) => c.id === x.c.id)) && !/^ck\d/.test(x.c.id));
      ok(`${k}: realistic checks with ids of their own, Record only`, show(got) === show(protos) && own && all.every((x) => nodeRecordsOnly(x.n)) && !topologyFindings().filter(isCountedFinding).length,
         `${got} ${own}`);
    });
    const simpleWith = Object.keys(templatesData).filter((k) => k.endsWith(SIMPLE_SUFFIX))
      .filter((k) => templatesData[k].nodes.some((n) => n.checks) || (templatesData[k].watch || []).length);
    ok('no simple sample has a check or a watched address', !simpleWith.length && Object.keys(templatesData).some((k) => k.endsWith(SIMPLE_SUFFIX)), simpleWith.join(','));

    // ---- 3. The warnings ----
    open('checksLab');
    const node = (id) => getNode(id);
    const ckOf = (id, cid) => node(id).checks.find((c) => c.id === cid);
    const warn = (id, cid) => CK.checkWarnings(node(id), ckOf(id, cid));
    ok('a DNS check with no name: it never runs', show(warn('cl_dns', 'ck_dns_noname')) === show(['No name to ask: a DNS check needs one, so it never runs.']) && !warn('cl_dns', 'ck_dns').length);
    ok('a TCP check with no port: it never runs', show(warn('cl_tcp', 'ck_tcp_noport')) === show(['No port: a TCP check needs one, so it never runs.']) && !warn('cl_tcp', 'ck_tcp').length);
    ok('an address the device does not have: the first one is asked instead',
       show(warn('cl_http', 'ck_http_otherip')) === show(['192.0.2.180 is not one of this device\'s addresses, so the check asks 192.0.2.80 instead.']), show(warn('cl_http', 'ck_http_otherip')));
    ok('a device with no address: its checks never run', show(warn('cl_noaddr', 'ck_noaddr')) === show(['This device has no address, so its checks never run.']));
    const warned = checksOf().filter((x) => CK.checkWarnings(x.n, x.c).length).map((x) => x.c.id).sort();
    ok('the lab\'s other checks have none', show(warned) === show(['ck_dns_noname', 'ck_http_otherip', 'ck_noaddr', 'ck_tcp_noport']), warned.join(','));
    ok('nor have its watched addresses', (state.watch || []).every((x) => { const h = CK.watchHolder(x); return h.checks.every((c) => !CK.checkWarnings(h, c).length); }));
    ok('a port of its own or the protocol\'s is enough', !CK.checkWarnings(node('cl_dicom'), { id: 'x', proto: 'dicom' }).length && !CK.checkWarnings(node('cl_ping'), { id: 'x', proto: 'ping' }).length);
    select('cl_dns', 'node');
    el('checkGroup').open = true; renderCheckSection(node('cl_dns'));
    for (let i = 0; i < 50 && !el('checkBody').querySelector('.ck-card'); i++) await tick();
    const card = (cid) => el('checkBody').querySelector(`.ck-card[data-check="${cid}"]`);
    ok('on the website, the card says so in a warning line', !!card('ck_dns_noname') && /No name to ask/.test((card('ck_dns_noname').querySelector('.ck-never') || {}).textContent || '')
       && !card('ck_dns').querySelector('.ck-never'));
    ok('and they are not findings', !topologyFindings().length);
    select(null, null);

    // ---- 4. The reasons ----
    const CODES = ['timeout', 'refused', 'closed', 'unreachable', 'error', 'tls', 'bad-reply', 'aborted', 'no-verification', 'unsynchronized',
      'NOANSWER', 'NXDOMAIN', 'SERVFAIL', 'REFUSED', 'FORMERR', 'NOTIMP', 'BYE', '-ERR', 'resolve', 'address', 'no-name', 'no-port', 'no-icmp', 'protocol',
      'rejected 1/1/7', 'rejected 1/1/3', 'rejected 2/3/1', 'rejected 1/2/2', 'KoD RATE', 'KoD', 'RCODE9', 'http 503', '503', '421', '0110', '0500 stopped media-jam'];
    const notSentences = CODES.filter((c) => { const s = CK.reasonText(c); return s === c || !/^[A-Z0-9].*[.)]$/.test(s) || !/ /.test(s); });
    ok(`every reason the app can send is a sentence (${CODES.length})`, !notSentences.length, notSentences.map((c) => `${c} → ${CK.reasonText(c)}`).join(' | '));
    ok('the DICOM rejections name the AE title', /called AE title/.test(CK.reasonText('rejected 1/1/7')) && /calling AE title/.test(CK.reasonText('rejected 1/1/3')) && /1\/2\/2/.test(CK.reasonText('rejected 1/2/2')));
    ok('a code keeps its number', /503/.test(CK.reasonText('503')) && /KoD RATE/.test(CK.reasonText('KoD RATE')) && /9/.test(CK.reasonText('RCODE9')) && /0110/.test(CK.reasonText('0110')));
    ok('an unknown code is shown as sent', CK.reasonText('weird-thing') === 'weird-thing' && CK.reasonText('') === '');
    const down = { key: 'cl_dicom/ck_dicom', nodeId: 'cl_dicom', state: 'down', since: Date.now() - 60000, status: 'rejected 1/1/7' };
    ok('the line of a check that is not answering says why', /^Not answering since .* · It refused the DICOM association: the called AE title is not one it knows\.$/.test(CK.nowText(down, node('cl_dicom'))), CK.nowText(down, node('cl_dicom')));
    ok('a skipped one too', /The device has no address to ask/.test(CK.nowText({ key: 'cl_noaddr/ck_noaddr', state: 'unknown', status: 'address' }, node('cl_noaddr'))));
    const english = CODES.map((c) => CK.reasonText(c));
    setLocale('es'); applyLocale();
    ok('es: said in Spanish', CK.reasonText('timeout') === 'No respondió a tiempo.' && /^Rechazó la asociación DICOM/.test(CK.reasonText('rejected 1/1/7'))
       && CK.reasonText('503') === 'Respondió con el error 503.' && CK.reasonText('weird-thing') === 'weird-thing', CK.reasonText('timeout'));
    ok('es: the warnings too', /^Sin nombre que preguntar/.test(CK.checkWarnings(node('cl_dns'), ckOf('cl_dns', 'ck_dns_noname'))[0]));
    setLocale('en'); applyLocale();
    const keys = [
      'No answer in time.', 'The connection was refused: nothing listens on that port.', 'The connection was closed before an answer came.',
      'There is no way to it from this PC (unreachable).', 'The network gave an error this PC could not name.', 'The secure (TLS) connection could not be set up.',
      'It answered, but not as this check expects.', 'It broke off the DICOM association (A-ABORT).', 'It does not accept a DICOM echo (Verification) from this AE title.',
      'The time server is not synchronised itself.', 'The DNS server has no address for the name.', 'The DNS server says the name does not exist.',
      'The DNS server failed to look the name up.', 'The DNS server refused to answer this PC.', 'The DNS server did not understand the question.',
      'The DNS server does not answer this kind of question.', 'The mail server said goodbye at once (BYE).', 'The mail server answered with an error (-ERR).',
      'This app does not know how to ask that. Update the desktop app.', 'It refused the DICOM association: the called AE title is not one it knows.',
      'It refused the DICOM association: the calling AE title is not one it accepts.', 'It refused the DICOM association for now: it is busy or at its limit.',
      'It refused the DICOM association ({code}).', 'The time server told this PC to stop asking ({code}).', 'The time server told this PC to stop asking.', 'The DNS server answered with error {code}.',
      'The printer\'s web server answered with error {code}.', 'It answered with error {code}.', 'It answered with failure status {code}.',
      'No name to ask: a DNS check needs one, so it never runs.', 'No port: a {proto} check needs one, so it never runs.', 'This device has no address, so its checks never run.',
      '{ip} is not one of this device\'s addresses, so the check asks {first} instead.', 'The certificate has ended. Renew it: clients refuse an ended certificate.',
      'The certificate ends within 14 days. Renew it before then.', 'Checks'];
    ok('the English reasons are these keys', english.every((s) => !/[{}]/.test(s)) && keys.length === 36);
    ['es', 'pt-BR', 'ru', 'ja'].forEach((loc) => {
      const miss = keys.filter((k) => !MESSAGES[loc][k] || MESSAGES[loc][k] === k);
      ok(`${loc}: every new sentence is translated`, !miss.length, miss.slice(0, 3).join(' | '));
    });
    ok('ja says PC, never コンピューター', keys.filter((k) => /\bPC\b/.test(k)).every((k) => /PC/.test(MESSAGES.ja[k]) && !/コンピューター/.test(MESSAGES.ja[k])));
    ok('the card\'s name and blurb are translated', ['es', 'pt-BR', 'ru', 'ja'].every((loc) => { setLocale(loc); return t('Monitoring Lab') !== 'Monitoring Lab' && t(meta.blurb) !== meta.blurb; }));
    setLocale('en'); applyLocale();

    // ---- 5. The certificate ----
    const now = Date.now() / 1000, DAY = 86400;
    ok('an ended certificate: a warning line', /^The certificate has ended\./.test(CK.certWarnText({ certNotAfter: now - 2 * DAY })));
    ok('one ending within 14 days: a warning line', /^The certificate ends within 14 days\./.test(CK.certWarnText({ certNotAfter: now + 5 * DAY })));
    ok('none 30 days out, nor with no date', CK.certWarnText({ certNotAfter: now + 30 * DAY }) === '' && CK.certWarnText({ state: 'up' }) === '' && CK.certWarnText(null) === '');
    {
      const held = { invoke: CK.state.invoke, info: CK.state.info, lib: state.libraryId };
      try {
        CK.state.invoke = () => null; CK.state.info = { on: true, networkId: 'lab-net' }; state.libraryId = 'lab-net';
        CK.state.status.set('cl_https/ck_https', { key: 'cl_https/ck_https', nodeId: 'cl_https', state: 'up', rttMs: 4, status: '200', certNotAfter: now + 3 * DAY });
        const h = CK.checkCardHtml(node('cl_https'), ckOf('cl_https', 'ck_https'), false);
        CK.state.status.set('cl_https/ck_https', { key: 'cl_https/ck_https', nodeId: 'cl_https', state: 'up', rttMs: 4, status: '200', certNotAfter: now + 90 * DAY });
        const h2 = CK.checkCardHtml(node('cl_https'), ckOf('cl_https', 'ck_https'), false);
        ok('on the card, where the monitor read the date', /class="rail-note ck-note ck-warn ck-cert">The certificate ends within 14 days/.test(h) && !/ck-cert/.test(h2));
        // A status that comes while the card is open: the line follows it.
        CK.state.status.clear();
        select('cl_https', 'node');
        el('checkGroup').open = true; renderCheckSection(node('cl_https'));
        for (let i = 0; i < 50 && !el('checkBody').querySelector('.ck-card[data-check="ck_https"]'); i++) await tick();
        const httpsCard = () => el('checkBody').querySelector('.ck-card[data-check="ck_https"]');
        const certLine = () => { const c = httpsCard(); return c && c.querySelector('.ck-cert'); };
        const noneBefore = !!httpsCard() && !certLine();
        const st = (days) => ({ key: 'cl_https/ck_https', nodeId: 'cl_https', state: 'up', rttMs: 4, status: '200', certNotAfter: now + days * DAY });
        CK.onStatuses([st(5)]);
        const near = certLine();
        const placed = !!near && near.previousElementSibling === httpsCard().querySelector('.ck-now') && /^The certificate ends within 14 days/.test(near.textContent);
        CK.onStatuses([st(-2)]);
        const ended = certLine() && /^The certificate has ended/.test(certLine().textContent) && httpsCard().querySelectorAll('.ck-cert').length === 1;
        CK.onStatuses([st(365)]);
        ok('an open card gains, changes and drops the line as statuses come', noneBefore && placed && ended && !certLine(), show({ noneBefore, placed, ended, after: !!certLine() }));
        select(null, null);
      } finally { CK.state.invoke = held.invoke; CK.state.info = held.info; state.libraryId = held.lib; CK.state.status.clear(); }
    }

    // ---- 6. Search ----
    const matches = (text) => { const q = parseQuery(text); return state.nodes.filter((n) => queryMatch(q, 'node', n)).map((n) => n.id).sort().join(','); };
    const checked = state.nodes.filter((n) => (n.checks || []).length).map((n) => n.id).sort().join(',');
    ok('has:check finds the devices with checks', matches('has:check') === checked && checked.split(',').length === 16, matches('has:check'));
    ok('and so do has:checks and has:monitored', matches('has:checks') === checked && matches('has:monitored') === checked);
    ok('-has:check the others', matches('-has:check') === 'cl_net,cl_rtr,cl_swc,cl_swm,cl_sws', matches('-has:check'));
    ok('has:watch finds the device a watched address is reached through', matches('has:watch') === 'cl_rtr' && matches('has:watched') === 'cl_rtr' && matches('type:server has:watch') === '');
    open('house');
    ok('on a network with none, neither finds anything', matches('has:check') === '' && matches('has:watch') === '');
    ok('the search box\'s tooltip names has:check', /has:check/.test(el('queryInput').title), el('queryInput').title);

    // ---- 7. The Table ----
    open('checksLab');
    setView('table'); showTableTab('devices');
    const grid = () => el('tvGrid');
    const rowEl = (key) => [...grid().querySelectorAll('tbody tr[data-row]')].find((r) => r.dataset.row === key) || null;
    const cellEl = (key, col) => { const r = rowEl(key); return r ? [...r.querySelectorAll('td[data-col]')].find((td) => td.dataset.col === col) || null : null; };
    const head = grid().querySelector('thead th[data-col="checks"]');
    ok('a Checks column', !!head && /Checks/.test(head.textContent));
    ok('the count and the kinds, blank for none', cellEl('n:cl_dicom', 'checks').textContent === '1 · DICOM' && cellEl('n:cl_http', 'checks').textContent === '2 · HTTP, Ping'
       && cellEl('n:cl_tcp', 'checks').textContent === '2 · TCP' && cellEl('n:cl_sws', 'checks').textContent === '',
       `${cellEl('n:cl_dicom', 'checks').textContent} | ${cellEl('n:cl_http', 'checks').textContent}`);
    const col = tvCols('devices').find((c) => c.key === 'checks');
    const rows = ['cl_sws', 'cl_tcp', 'cl_dicom', 'cl_http'].map((id) => ({ key: `n:${id}`, rec: 'node', ref: { nodeId: id }, data: {} }));
    const sorted = rows.slice().sort((a, b) => compareRows(col, a, b)).map((r) => r.ref.nodeId).join(',');
    ok('it sorts by the count, then the kinds, a blank last', sorted === 'cl_dicom,cl_http,cl_tcp,cl_sws', sorted);
    setQuery('has:check');
    for (let i = 0; i < 20 && grid().querySelectorAll('tbody tr[data-row^="n:"]').length !== 16; i++) await tick();
    ok('has:check filters the table to them', grid().querySelectorAll('tbody tr[data-row^="n:"]').length === 16, String(grid().querySelectorAll('tbody tr[data-row^="n:"]').length));
    setQuery('');
    setLocale('es'); applyLocale(); showTableTab('devices');
    ok('es: the header', /Comprobaciones/.test((grid().querySelector('thead th[data-col="checks"]') || {}).textContent || ''));
    setLocale('en'); applyLocale();
    open('house'); showTableTab('devices');
    ok('a network with no check has no Checks column', !grid().querySelector('thead th[data-col="checks"]'));
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    try { setQuery(''); setView('map'); state.settings.view = heldView; setLocale('en'); applyLocale(); } catch (e) { /* the report still goes out */ }
    setDialogResponder(heldResponder);
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

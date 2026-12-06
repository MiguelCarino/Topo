// Security zones, stage 7: the samples (js/data.js; docs/security-zones-plan.md).
//   1. Zone-based Firewall (zbf), the textbook diagram: R1's INSIDE and
//      OUTSIDE, opens with no finding at all, the map draws its two regions;
//      R2 does not reach PC2 (R1 drops OUTSIDE → INSIDE), PC1 reaches the
//      servers on 80 and not on 22; one card in the library (no simple
//      version), its name and blurb translated;
//   2. Bank Branch: the Core Router keeps the card network apart; a teller
//      does not reach an ATM and the answer says why; both reach the uplink,
//      the ATMs on 443 only; no zone finding;
//   3. the DMZ block: inserted, its firewall has its three zones under new
//      ids, the rules following, twice over without a clash; a selection
//      saved as a block keeps its firewall's zones.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const TT = window.TopoTraceTarget;
  const open = (k) => { replaceDocument(cloneData(templatesData[k]), { origin: 'file' }); renderCanvasOnly(); };
  const zoneFindings = () => topologyFindings().filter((f) => /^zone-/.test(f.key));
  try {
    setLocale('en');

    // ---- 1. Zone-based Firewall ----
    ok('the sample is listed, with its own data', TEMPLATE_META.some((m) => m.key === 'zbf' && m.name === 'Zone-based Firewall') && !!templatesData.zbf && !templatesData['zbf' + SIMPLE_SUFFIX]);
    open('zbf');
    ok('R1 has INSIDE and OUTSIDE', show(zonesOn(getNode('r1')).map((z) => z.name)) === '["INSIDE","OUTSIDE"]');
    const fs = topologyFindings().filter((f) => f.key !== 'provider');
    ok('it opens with no finding at all', fs.length === 0, fs.map((f) => f.line).join(' | '));
    ok('the map draws its two regions', document.querySelectorAll('#layer-szones .sz-region').length === 2);
    let a = TT.answer('r2', 'pc2', '');
    ok('R2 does not reach PC2: R1 drops OUTSIDE → INSIDE', !a.reaches && a.why.text === 'R1 drops OUTSIDE → INSIDE: no rule for that pair.', a.why && a.why.text);
    ok('PC1 reaches the server on 80, not on 22', TT.answer('pc1', 's0', '80').reaches && !TT.answer('pc1', 's0', '22').reaches);
    renderLibrary();
    const card = document.querySelector('#exampleTemplateList .lib-item');
    const cards = [...document.querySelectorAll('#exampleTemplateList .lib-item, #templateList .lib-item')].filter((x) => /Zone-based Firewall/.test(x.textContent));
    ok('one card in the library, the full version only', cards.length === 1 && !cards[0].querySelector('.tpl-btn'), String(cards.length) + (card ? '' : ' (no list)'));
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => ok(`its name and blurb in ${loc}`, ['Zone-based Firewall', 'INSIDE and OUTSIDE security zones on a Cisco router', 'Firewall + security zones'].every((w) => window.CarinoI18N.has(loc, w))));

    // ---- 2. Bank Branch ----
    open('bank');
    ok('the Core Router has UPLINK, STAFF and CARDHOLDER', show(zonesOn(getNode('b3')).map((z) => z.name)) === '["UPLINK","STAFF","CARDHOLDER"]');
    ok('no zone finding', zoneFindings().length === 0, zoneFindings().map((f) => f.line).join(' | '));
    a = TT.answer('b5', 'b9', '');
    ok('a teller does not reach the lobby ATM, and the answer says why', !a.reaches && a.why.key === 'zone' && /Core Router drops STAFF → CARDHOLDER/.test(a.why.text), a.why && a.why.text);
    ok('…nor the ATM the teller', !TT.answer('b9', 'b5', '').reaches);
    ok('a teller reaches the uplink; an ATM on 443, not on 22', TT.answer('b5', 'b1', '').reaches && TT.answer('b9', 'b1', '443').reaches && !TT.answer('b9', 'b1', '22').reaches);
    ok('and the tellers still reach their DNS server, in their own zone', TT.answer('b5', 'b11', '53').reaches);

    // ---- 3. The DMZ block ----
    replaceDocument({ v: DOC_VERSION, nodes: [], links: [] }, { origin: 'file' });
    const blk = { key: 'dmz', doc: BUILTIN_BLOCKS.dmz, builtin: true };
    ok('the block carries its zones', (BUILTIN_BLOCKS.dmz.zones || []).length === 3);
    insertBlock(blk, { at: { x: 0, y: 0 } });
    const fw1 = state.nodes.find((n) => n.type === 'firewall');
    const z1 = zonesOn(fw1);
    ok('inserted: its firewall has OUTSIDE, INSIDE and DMZ, under new ids', show(z1.map((z) => z.name)) === '["OUTSIDE","INSIDE","DMZ"]' && z1.every((z) => z.device === fw1.id && !/^sz[123]$/.test(z.id)), show(z1.map((z) => z.id)));
    const zid = (n) => z1.find((z) => z.name === n).id;
    ok('…the rules following', show(z1.find((z) => z.name === 'INSIDE').rules) === `[{"to":"${zid('OUTSIDE')}","action":"inspect"},{"to":"${zid('DMZ')}","action":"inspect"}]`, show(z1.find((z) => z.name === 'INSIDE').rules));
    ok('…on its own interfaces (a copy keeps its interface ids)', show(z1.find((z) => z.name === 'DMZ').members) === '["i3"]' && fw1.interfaces.some((i) => i.id === 'i3' && !!parseValidCIDR(i.ip)));
    insertBlock(blk, { at: { x: 600, y: 0 } });
    const fws = state.nodes.filter((n) => n.type === 'firewall');
    ok('twice: each firewall its own three zones, no id shared', fws.length === 2 && fws.every((f) => zonesOn(f).length === 3) && new Set(state.zones.map((z) => z.id)).size === 6);
    undo(); undo();
    ok('(undone)', !state.zones.length && !state.nodes.length);
    insertBlock(blk, { at: { x: 0, y: 0 } });
    const saved = blockFromNodes(state.nodes.slice());
    ok('a selection saved as a block keeps its firewall\'s zones', (saved.zones || []).length === 3 && saved.zones.every((z) => z.device === state.nodes.find((n) => n.type === 'firewall').id));
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

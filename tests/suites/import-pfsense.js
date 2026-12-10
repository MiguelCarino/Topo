// pfSense / OPNsense config.xml to Topo (js/importers/pfsense.js; the
// importer docs/security-zones-plan.md left for last, D465), on hand-written
// backups in tests/fixtures/import/: pfsense-oficina.xml (WAN with its
// gateway and a spoofed MAC, LAN, a guest VLAN, a DMZ on a LACP LAGG, a
// disabled spare port, DHCP with a static mapping, aliases, rules of every
// kind, secrets and sections not read), opnsense-lab.xml (a DHCP WAN, the
// loopback and the OpenVPN group as interfaces, an interface group's rule,
// no anti-lockout, the newer Automation rules) and pfsense-encrypted.xml.
// Covered:
//   1. detection, by nothing else; an encrypted backup refused; a broken
//      file said;
//   2. the firewall, its interfaces (VLAN on its parent, tagged; the LAGG a
//      bond), the subnets with gateway, DHCP range and DNS, the static
//      mapping a client left out by default, aliases as address lists with
//      their block rule;
//   3. the zones: every assigned interface is one; the rules first match, a
//      pass inspect (one way with state type none), block and reject drop,
//      ports gathered until a rule decides the rest, the anti-lockout
//      rule's ports, the default deny to the firewall itself; rules on
//      addresses, ICMP, a VPN's tab counted; floating rules counted apart;
//      IPv6-only and disabled rules left alone; what the firewall then lets
//      through, by zoneVerdict;
//   4. OPNsense: the loopback and groups are not interfaces, an interface
//      group's rule comes before the interface's own, no anti-lockout;
//   5. secrets counted, sections named, the disabled port noted;
//   6. the import opens as a network with its zones; the new sentences in
//      es, pt-BR, ja and ru.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const load = async (n) => { const text = await (await fetch(`tests/fixtures/import/${n}`)).text(); return { name: n, text, bytes: new TextEncoder().encode(text) }; };
  const file = (name, text) => ({ name, text, bytes: new TextEncoder().encode(text) });
  try {
    setLocale('en');
    const I = TopoImporters;
    const iface = (n, name) => (n.interfaces || []).find((i) => i.name === name);
    const zoneNamed = (doc, name) => (doc.zones || []).find((z) => z.name === name);
    const rule = (doc, from, to) => { const a = zoneNamed(doc, from), z = to === 'self' ? { id: 'self' } : zoneNamed(doc, to); return a && z ? (a.rules || []).find((r) => r.to === z.id) || null : null; };
    const note = (res, code) => (res.notes || []).find((n) => n.code === code);

    // ---- 1. Detection ----
    const pf = await load('pfsense-oficina.xml'), opn = await load('opnsense-lab.xml'), enc = await load('pfsense-encrypted.xml');
    ok('both backups are detected as pfSense / OPNsense, by nothing else', [pf, opn].every((f) => I.sniff(f).importer === 'pfsense' && I.list().filter((x) => x.detect(f) > 0.5).length === 1),
      [pf, opn].map((f) => show(I.sniff(f))).join());
    ok('an encrypted backup is refused, with its sentence', I.sniff(enc).kind === 'refused' && I.sniff(enc).reason === 'pfsense-encrypted', show(I.sniff(enc)));
    const broken = I.parse('pfsense', [file('broken.xml', '<?xml version="1.0"?>\n<pfsense><system><hostname>x</system>')]);
    ok('a broken file is said, and adds nothing', broken.warnings.some((w) => w.code === 'file-unknown') && !broken.doc.nodes.length, show(broken.warnings));

    // ---- 2. The firewall and what is around it ----
    const r = I.parse('pfsense', [pf]);
    r.parts.forEach((p) => { p.on = true; });
    I.applyParts(r);
    const d = r.doc;
    const fw = d.nodes.find((n) => n.name === 'fw-oficina');
    ok('the firewall: its host name, type and system', fw && fw.type === 'firewall' && fw.os === 'pfSense' && r.name === 'fw-oficina', show(fw && { type: fw.type, os: fw.os }));
    ok('WAN: its port, address and spoofed MAC', iface(fw, 'igb0').ip === '203.0.113.2/30' && iface(fw, 'igb0').mac === '00:08:A2:00:00:01', show(iface(fw, 'igb0')));
    ok('the guest VLAN on its own interface, its parent carrying it tagged', iface(fw, 'igb1.20').ip === '10.0.20.1/24' && iface(fw, 'igb1.20').vlan === 20 && iface(fw, 'igb1').tagged === '20' && iface(fw, 'igb1').ip === '192.168.1.1/24');
    const lagg = iface(fw, 'lagg0');
    ok('the LAGG is a LACP bond of its two ports, with the DMZ address', lagg && lagg.ip === '10.0.50.1/24' && lagg.bond.mode === '802.3ad' && show(lagg.bond.members) === show([iface(fw, 'igb2').id, iface(fw, 'igb3').id]), show(lagg));
    ok('the disabled spare port is still there, with no address', iface(fw, 'igb4') && !iface(fw, 'igb4').ip);
    const net = (c) => d.networks.find((n) => n.cidr === c) || {};
    ok('WAN\'s subnet: named, its gateway the one the interface names', net('203.0.113.0/30').name === 'WAN' && net('203.0.113.0/30').gateway === '203.0.113.1' && !net('203.0.113.0/30').dhcp, show(net('203.0.113.0/30')));
    ok('LAN\'s: the firewall its gateway and DNS, the DHCP range', net('192.168.1.0/24').name === 'LAN' && net('192.168.1.0/24').gateway === '192.168.1.1' && net('192.168.1.0/24').dns === '192.168.1.1'
      && net('192.168.1.0/24').dhcp && net('192.168.1.0/24').dhcpFirst === '192.168.1.100' && net('192.168.1.0/24').dhcpLast === '192.168.1.199', show(net('192.168.1.0/24')));
    ok('GUESTS: its VLAN and the DNS servers handed out', net('10.0.20.0/24').name === 'GUESTS' && net('10.0.20.0/24').vlan === 20 && net('10.0.20.0/24').dns === '1.1.1.1, 9.9.9.9' && net('10.0.20.0/24').dhcpFirst === '10.0.20.50', show(net('10.0.20.0/24')));
    ok('DMZ: no DHCP', net('10.0.50.0/24').name === 'DMZ' && !net('10.0.50.0/24').dhcp);
    const prn = d.nodes.find((n) => n.name === 'Impresora recepcion');
    ok('the static mapping is a client in its subnet, not cabled', prn && prn.interfaces[0].ip === '192.168.1.20/24' && prn.interfaces[0].mac === '3C:2A:F4:00:00:21' && !d.links.length, show(prn && prn.interfaces));
    ok('…and starts left out', r.parts.find((p) => p.key === 'leases').ids.length === 1 && !I.parse('pfsense', [pf]).doc.nodes.some((n) => n.name === 'Impresora recepcion'));
    const lists = d.lists || [];
    const L = (n) => lists.find((l) => l.name === n) || {};
    ok('host and network aliases are address lists; a URL table is not', lists.length === 2 && show(L('Servers').members) === '["10.0.50.10","10.0.50.11"]' && show(L('Cameras').members) === '["192.168.1.64/28"]', show(lists));
    ok('the block between two aliases is the lists\' rule', show(L('Cameras').blocked) === show([L('Servers').id]), show(L('Cameras')));

    // ---- 3. The zones ----
    ok('every assigned interface is a zone, on the firewall', show((d.zones || []).map((z) => z.name)) === '["WAN","LAN","GUESTS","DMZ","SPARE"]' && d.zones.every((z) => z.device === fw.id), show(d.zones));
    ok('…each holding its interface', show(zoneNamed(d, 'GUESTS').members) === show([iface(fw, 'igb1.20').id]) && show(zoneNamed(d, 'DMZ').members) === show([lagg.id]));
    ok('WAN: a NAT rule (an address) and a disabled rule are no zone rules, so WAN reaches nothing, the firewall neither', show(zoneNamed(d, 'WAN').rules) === '[{"to":"self","action":"drop"}]', show(zoneNamed(d, 'WAN').rules));
    ok('LAN: blocked from GUESTS by the rule before the default allow', rule(d, 'LAN', 'GUESTS').action === 'drop');
    ok('…the default allow inspects to the rest, the firewall with every port (it widens the anti-lockout rule\'s)', ['WAN', 'DMZ', 'SPARE', 'self'].every((z) => rule(d, 'LAN', z) && rule(d, 'LAN', z).action === 'inspect' && !rule(d, 'LAN', z).ports),
      show(zoneNamed(d, 'LAN').rules));
    ok('…and the IPv6-only block before it is left alone', rule(d, 'LAN', 'WAN').action === 'inspect');
    ok('GUESTS: DNS to the firewall, nothing else to it (a block after the pass)', rule(d, 'GUESTS', 'self').action === 'inspect' && rule(d, 'GUESTS', 'self').ports === '53', show(rule(d, 'GUESTS', 'self')));
    ok('…reject and block drop to LAN and DMZ; out to WAN and SPARE (inet46)', rule(d, 'GUESTS', 'LAN').action === 'drop' && rule(d, 'GUESTS', 'DMZ').action === 'drop' && rule(d, 'GUESTS', 'WAN').action === 'inspect' && rule(d, 'GUESTS', 'SPARE').action === 'inspect');
    ok('DMZ: two port rules to WAN gathered as one', rule(d, 'DMZ', 'WAN').action === 'inspect' && rule(d, 'DMZ', 'WAN').ports === 'tcp/80, tcp/443', show(rule(d, 'DMZ', 'WAN')));
    ok('…state type none is one way (pass)', rule(d, 'DMZ', 'LAN').action === 'pass');
    ok('…no rule to GUESTS, and the default deny to the firewall', !rule(d, 'DMZ', 'GUESTS') && rule(d, 'DMZ', 'self').action === 'drop');
    ok('rules on addresses, ICMP and a VPN tab are counted (4); floating rules apart (1)', note(r, 'zone-rules-skipped') && note(r, 'zone-rules-skipped').params.n === 4 && note(r, 'zone-floating-skipped') && note(r, 'zone-floating-skipped').params.n === 1,
      show(r.notes));
    const id = (n) => iface(fw, n).id;
    const V = (a, z, port) => zoneVerdict(fw, a ? id(a) : null, z ? id(z) : null, port, d.zones).allow;
    ok('what it lets through: LAN out, not WAN in, not LAN to GUESTS', V('igb1', 'igb0') && !V('igb0', 'igb1') && !V('igb1', 'igb1.20'));
    ok('…GUESTS to the firewall on 53 only; DMZ out on 443, not on 22; LAN and not WAN to the firewall', V('igb1.20', null, '53') && !V('igb1.20', null, '443') && V('lagg0', 'igb0', '443') && !V('lagg0', 'igb0', '22') && V('igb1', null) && !V('igb0', null));

    // ---- 4. OPNsense ----
    const o = I.parse('pfsense', [opn]);
    const od = o.doc, ofw = od.nodes.find((n) => n.name === 'opn-lab');
    ok('the firewall, OPNsense; the loopback and the OpenVPN group are no interfaces', ofw && ofw.os === 'OPNsense' && show(ofw.interfaces.map((i) => i.name)) === '["vtnet0","vtnet1"]', show(ofw && ofw.interfaces));
    ok('a DHCP WAN is a zone with no address', show(od.zones.map((z) => z.name)) === '["WAN","LAN"]' && !iface(ofw, 'vtnet0').ip);
    ok('the interface group\'s block comes first: no anti-lockout, LAN does not reach the firewall', rule(od, 'LAN', 'self').action === 'drop' && rule(od, 'LAN', 'WAN').action === 'inspect', show(zoneNamed(od, 'LAN').rules));
    ok('the Automation rules are counted as floating, the disabled one not', note(o, 'zone-floating-skipped') && note(o, 'zone-floating-skipped').params.n === 1 && !note(o, 'zone-rules-skipped'), show(o.notes));

    // ---- 5. Secrets, sections, a disabled port ----
    ok('secrets counted, never read', note(r, 'secrets') && note(r, 'secrets').params.n === 4 && !show(d).includes('notarealsecret') && !show(d).includes('$2y$') && note(o, 'secrets').params.n === 1, show(r.notes.map((n) => n.code + ':' + show(n.params))));
    ok('sections not read are named; quiet ones not', note(r, 'sections-not-read') && note(r, 'sections-not-read').params.list === 'nat, ipsec, cert, snmpd, unbound', note(r, 'sections-not-read') && note(r, 'sections-not-read').params.list);
    ok('the disabled interface is noted', note(r, 'iface-disabled') && note(r, 'iface-disabled').params.n === 1);
    ok('a WireGuard public key is no secret', !TopoImportPfsense.isSecretTag('publickey') && TopoImportPfsense.isSecretTag('privatekey') && TopoImportPfsense.isSecretTag('prv'));

    // ---- 6. Opened as a network; the words ----
    replaceDocument(cloneData(TopoImporters.withoutTransientIds(r.doc)), { origin: 'file' });
    renderCanvasOnly();
    const sfw = state.nodes.find((n) => n.name === 'fw-oficina');
    ok('opened, the firewall has its five zones and their rules', zonesOn(sfw).length === 5 && zonesOn(sfw).find((z) => z.name === 'DMZ').rules.length === 3, show(zonesOn(sfw).map((z) => [z.name, (z.rules || []).length])));
    ok('the checks run over it', Array.isArray(topologyFindings()));
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => ok(`the new sentences in ${loc}`, ['{n} floating rules were not read: one can apply to several interfaces, either way, so it is no rule between two zones.',
      'An encrypted pfSense or OPNsense backup is a locked file Topo cannot read. Download the backup again with encryption turned off.'].every((w) => window.CarinoI18N.has(loc, w))));
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

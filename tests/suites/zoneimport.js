// Security zones, stage 6: the importers (docs/security-zones-plan.md;
// js/importers/cisco.js configImporter, unifi.js, mikrotik.js, common.js
// importedZones). Each reads a firewall's zones and rules into doc.zones:
//   1. Cisco IOS running-config: the router, its interfaces and addresses,
//      zone-member security, zone-pairs and the inspect policy-maps and
//      class-maps behind them, read as ports (http 80, https 443, dns); a
//      class that is not just ports is kept as allowing every port, and
//      said; destination self is a rule to the router itself, source self
//      is said; passwords are counted, never read; it is told from a CDP or
//      MAC capture;
//   2. merged into a network that has that router: the zones land on its
//      interfaces;
//   3. UniFi (Network 9+): zones as the gateway's interfaces on their
//      networks (External its WAN, Gateway the gateway itself), policies as
//      rules (allow inspect, or pass when replies are not let back; block
//      drop; specific ports); a policy naming addresses is said, a second
//      one for a pair too; zones with no gateway in the files go on a new one;
//   4. MikroTik: interface lists as zones, the forward chain's rules between
//      them (inspect with an established,related accept), what no rule
//      decides recorded as allowed and said, the input chain as rules to the
//      router itself, a rule on addresses said;
//   5. what an import holds counts its zones;
//   6. the notes in es, pt-BR, ja and ru.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const show = (v) => JSON.stringify(v);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const file = (name, text) => ({ name, text, bytes: new TextEncoder().encode(text) });
  const zoneNamed = (doc, name) => (doc.zones || []).find((z) => z.name === name);
  const ifaceIdNamed = (node, name) => (node.interfaces.find((i) => i.name === name) || {}).id;
  const codes = (res) => (res.notes || []).map((n) => n.code);
  try {
    setLocale('en');
    const CI = window.TopoImportCisco, UF = window.TopoImportUnifi, MT = window.TopoImportMikrotik, C = window.TopoImportCommon;

    // ---- 1. Cisco IOS running-config ----
    const IOS = `R1#show running-config
Building configuration...

Current configuration : 2412 bytes
!
version 15.2
hostname R1
!
enable secret 5 $1$abcd$EFGHIJKLMNOPQRSTUVWX
!
class-map type inspect match-any WEB
 match protocol http
 match protocol https
 match protocol dns
class-map type inspect match-any MGMT
 match access-group name ADMINS
!
policy-map type inspect IN-OUT
 class type inspect WEB
  inspect
 class type inspect MGMT
  pass
 class class-default
  drop
policy-map type inspect DROP-ALL
 class class-default
  drop
!
zone security INSIDE
 description the office
zone security OUTSIDE
zone-pair security IN-OUT source INSIDE destination OUTSIDE
 service-policy type inspect IN-OUT
zone-pair security OUT-SELF source OUTSIDE destination self
 service-policy type inspect DROP-ALL
zone-pair security SELF-OUT source self destination OUTSIDE
 service-policy type inspect IN-OUT
!
interface FastEthernet0/0
 ip address 10.1.1.1 255.0.0.0
 zone-member security INSIDE
!
interface Serial4/0
 ip address 192.168.1.1 255.255.255.0
 zone-member security OUTSIDE
!
interface Serial4/1
 no ip address
 shutdown
!
end
`;
    const f1 = file('r1-running-config.txt', IOS);
    ok('a running-config is told from a CDP or MAC capture', CI.configImporter.detect(f1) > 0.9 && CI.importer.detect(f1) < CI.configImporter.detect(f1), `${CI.configImporter.detect(f1)} / ${CI.importer.detect(f1)}`);
    let res = CI.configImporter.parse([f1]);
    let doc = res.doc;
    const r1 = doc.nodes[0];
    ok('one router, named by its hostname', doc.nodes.length === 1 && r1.name === 'R1' && r1.type === 'router' && r1.vendor === 'Cisco' && res.name === 'R1');
    ok('its interfaces, with their addresses', show(r1.interfaces.map((i) => [i.name, i.ip || ''])) === '[["FastEthernet0/0","10.1.1.1/8"],["Serial4/0","192.168.1.1/24"],["Serial4/1",""]]', show(r1.interfaces.map((i) => [i.name, i.ip])));
    const ins = zoneNamed(doc, 'INSIDE'), outz = zoneNamed(doc, 'OUTSIDE');
    ok('its zones, each with its interface', !!ins && !!outz && ins.device === r1.id && show(ins.members) === show([ifaceIdNamed(r1, 'FastEthernet0/0')]) && show(outz.members) === show([ifaceIdNamed(r1, 'Serial4/0')]));
    ok('INSIDE → OUTSIDE: inspect, and every port (a class is an access list)', show(ins.rules) === `[{"to":"${outz.id}","action":"inspect"}]`, show(ins.rules));
    ok('…which the note says', codes(res).includes('zone-class-all') && /R1 MGMT/.test(show(res.notes)));
    ok('OUTSIDE → the router itself: drop', show(outz.rules) === '[{"to":"self","action":"drop"}]', show(outz.rules));
    ok('a rule from the router itself is said, not kept', codes(res).includes('zone-from-self') && /SELF-OUT/.test(show(res.notes)));
    ok('the secret is counted, never read', codes(res).includes('secrets') && !/abcd\$EFGH/.test(show(doc)));
    ok('a shut interface is said', codes(res).includes('iface-disabled'));
    const webOnly = CI.configImporter.parse([file('r1.txt', IOS.replace(' class type inspect MGMT\n  pass\n', ''))]);
    ok('with only the WEB class: its ports (http 80, https 443, dns)', show(zoneNamed(webOnly.doc, 'INSIDE').rules[0]) === `{"to":"${zoneNamed(webOnly.doc, 'OUTSIDE').id}","action":"inspect","ports":"80, 443, dns"}`, show(zoneNamed(webOnly.doc, 'INSIDE').rules));
    const passOnly = CI.configImporter.parse([file('r1.txt', IOS.replace(' class type inspect WEB\n  inspect\n', ''))]);
    ok('a pass class alone: pass', zoneNamed(passOnly.doc, 'INSIDE').rules[0].action === 'pass');
    const noPolicy = CI.configImporter.parse([file('r1.txt', IOS.replace(' service-policy type inspect IN-OUT\nzone-pair security OUT-SELF', 'zone-pair security OUT-SELF'))]);
    ok('a zone-pair with no policy: drop', zoneNamed(noPolicy.doc, 'INSIDE').rules[0].action === 'drop');
    replaceDocument(clone(webOnly.doc), { origin: 'file' });
    ok('it opens: the zones are read as written', state.zones.length === 2 && zoneVerdict(state.nodes[0], ifaceIdNamed(state.nodes[0], 'FastEthernet0/0'), ifaceIdNamed(state.nodes[0], 'Serial4/0'), '443').allow
      && !zoneVerdict(state.nodes[0], ifaceIdNamed(state.nodes[0], 'FastEthernet0/0'), ifaceIdNamed(state.nodes[0], 'Serial4/0'), '22').allow);

    // ---- 2. Merged into a network that has R1 ----
    const I = (id, name, ip) => ({ id, name, ip });
    const mine = { v: DOC_VERSION, nodes: [
      { id: 'r1', type: 'router', name: 'R1', x: 0, y: 0, interfaces: [I('i1', 'FastEthernet0/0', '10.1.1.1/8'), I('i2', 'Serial4/0', '192.168.1.1/24')] },
      { id: 'pc1', type: 'pc', name: 'PC1', x: 0, y: 200, gw: '10.1.1.1', interfaces: [I('i1', 'eth0', '10.1.1.10/8')] }],
      links: [{ id: 'l1', source: 'r1', target: 'pc1', sourceIface: 'i1', targetIface: 'i1' }] };
    const TM = window.TopoMerge;
    const merged = TM.applyMergePlan(clone(mine), TM.planMerge(clone(mine), clone(webOnly.doc), null), {}).doc;
    const mz = (merged.zones || []).find((z) => z.name === 'INSIDE');
    ok('merged into a network with R1: the zones land on its interfaces', merged.nodes.filter((n) => n.name === 'R1').length === 1 && !!mz && mz.device === 'r1' && show(mz.members) === '["i1"]'
      && show((merged.zones || []).find((z) => z.name === 'OUTSIDE').members) === '["i2"]', show(merged.zones));

    // ---- 3. UniFi (Network 9+) ----
    const UNIFI = { meta: { rc: 'ok' }, data: [
      { _id: 'n1', name: 'Default', purpose: 'corporate', ip_subnet: '192.168.1.1/24', vlan_enabled: false },
      { _id: 'n2', name: 'IoT', purpose: 'corporate', ip_subnet: '192.168.20.1/24', vlan_enabled: true, vlan: 20 },
      { _id: 'd1', type: 'udm', mac: 'aa:bb:cc:00:00:01', name: 'UDM Pro', model: 'UDMPRO', ip: '192.168.1.1',
        port_table: [{ port_idx: 9, name: 'WAN', ip: '203.0.113.5', netmask: '255.255.255.0' }, { port_idx: 1, name: 'Port 1' }] },
      { _id: 'zi', name: 'Internal', zone_key: 'internal', network_ids: ['n1'] },
      { _id: 'zo', name: 'IoT', zone_key: '', network_ids: ['n2'] },
      { _id: 'ze', name: 'External', zone_key: 'external', network_ids: [] },
      { _id: 'zg', name: 'Gateway', zone_key: 'gateway', network_ids: [] },
      { _id: 'p1', name: 'out', enabled: true, index: 10, action: 'ALLOW', create_allow_respond: true, protocol: 'all', source: { zone_id: 'zi', matching_target: 'ANY' }, destination: { zone_id: 'ze', matching_target: 'ANY', port_matching_type: 'ANY' } },
      { _id: 'p2', name: 'iot no', enabled: true, index: 20, action: 'BLOCK', source: { zone_id: 'zo', matching_target: 'ANY' }, destination: { zone_id: 'zi', matching_target: 'ANY' } },
      { _id: 'p3', name: 'iot web', enabled: true, index: 30, action: 'ALLOW', protocol: 'tcp', source: { zone_id: 'zi', matching_target: 'ANY' }, destination: { zone_id: 'zo', matching_target: 'ANY', port_matching_type: 'SPECIFIC', port: '80,443' } },
      { _id: 'p4', name: 'iot out', enabled: true, index: 40, action: 'ALLOW', create_allow_respond: false, source: { zone_id: 'zo', matching_target: 'ANY' }, destination: { zone_id: 'ze', matching_target: 'ANY' } },
      { _id: 'p5', name: 'wan gw', enabled: true, index: 50, action: 'REJECT', source: { zone_id: 'ze', matching_target: 'ANY' }, destination: { zone_id: 'zg', matching_target: 'ANY' } },
      { _id: 'p6', name: 'one host', enabled: true, index: 60, action: 'ALLOW', source: { zone_id: 'zo', matching_target: 'IP', ips: ['192.168.20.5'] }, destination: { zone_id: 'zi', matching_target: 'ANY' } },
      { _id: 'p7', name: 'again', enabled: true, index: 70, action: 'BLOCK', source: { zone_id: 'zi', matching_target: 'ANY' }, destination: { zone_id: 'ze', matching_target: 'ANY' } },
      { _id: 'p8', name: 'off', enabled: false, index: 5, action: 'BLOCK', source: { zone_id: 'zi', matching_target: 'ANY' }, destination: { zone_id: 'ze', matching_target: 'ANY' } }
    ] };
    const uf = file('unifi.json', JSON.stringify(UNIFI));
    ok('UniFi: the zones export is UniFi\'s', UF.importer.detect(file('zones.json', JSON.stringify({ meta: { rc: 'ok' }, data: UNIFI.data.slice(3) }))) > 0.5);
    res = UF.importer.parse([uf]);
    doc = res.doc;
    const gw = doc.nodes.find((n) => n.name === 'UDM Pro');
    const z = (name) => zoneNamed(doc, name);
    const ifOn = (cidr) => (gw.interfaces.find((i) => { const p = parseValidCIDR(i.ip); return p && p.networkStr === cidr; }) || {}).id;
    ok('the zones are the gateway\'s (Gateway is the gateway itself)', !!gw && show(doc.zones.map((x) => x.name)) === '["Internal","IoT","External"]' && doc.zones.every((x) => x.device === gw.id), show((doc.zones || []).map((x) => x.name)));
    ok('…each network its gateway interface on it (a new one where none was)', show(z('Internal').members) === show([ifOn('192.168.1.0/24')]) && show(z('IoT').members) === show([ifOn('192.168.20.0/24')])
      && gw.interfaces.some((i) => i.name === 'IoT' && i.ip === '192.168.20.1/24'), show(gw.interfaces.map((i) => [i.name, i.ip])));
    ok('…External its WAN port', show(z('External').members) === show([ifaceIdNamed(gw, 'WAN')]));
    ok('allow, with the replies let back: inspect; the first policy for a pair counts', show(z('Internal').rules.find((r) => r.to === z('External').id)) === `{"to":"${z('External').id}","action":"inspect"}`);
    ok('…specific ports, with the protocol', show(z('Internal').rules.find((r) => r.to === z('IoT').id)) === `{"to":"${z('IoT').id}","action":"inspect","ports":"tcp/80, tcp/443"}`);
    ok('…block: drop; allow with no replies: pass', z('IoT').rules.find((r) => r.to === z('Internal').id).action === 'drop' && z('IoT').rules.find((r) => r.to === z('External').id).action === 'pass');
    ok('…to the Gateway zone: a rule to the gateway itself', show(z('External').rules) === '[{"to":"self","action":"drop"}]', show(z('External').rules));
    ok('a policy naming addresses is said; so is a second one for a pair; a turned-off one is not read', codes(res).includes('zone-policies-skipped') && codes(res).includes('zone-policies-later')
      && res.notes.find((n) => n.code === 'zone-policies-skipped').params.n === 1 && /Internal → External/.test(show(res.notes)));
    const bare = UF.importer.parse([file('zones.json', JSON.stringify({ meta: { rc: 'ok' }, data: UNIFI.data.slice(0, 2).concat(UNIFI.data.slice(3)) }))]);
    ok('no gateway in the files: the zones go on a new one, and that is said', bare.doc.nodes.some((n) => n.name === 'Gateway' && n.type === 'router') && codes(bare).includes('zone-gateway-made') && bare.doc.zones.length === 3);

    // ---- 4. MikroTik ----
    const RSC = `# 2026-12-06 by RouterOS 7.16
# model = RB5009UG+S+
/interface bridge
add name=bridge
/interface list
add name=WAN
add name=LAN
add name=GUEST
/interface list member
add interface=ether1 list=WAN
add interface=bridge list=LAN
add interface=vlan30 list=GUEST
/interface vlan
add interface=bridge name=vlan30 vlan-id=30
/ip address
add address=192.168.88.1/24 interface=bridge
add address=203.0.113.2/30 interface=ether1
add address=10.30.0.1/24 interface=vlan30
/ip firewall filter
add action=accept chain=forward connection-state=established,related
add action=drop chain=forward connection-state=invalid
add action=accept chain=forward in-interface-list=LAN out-interface-list=WAN
add action=accept chain=forward in-interface-list=LAN out-interface-list=GUEST protocol=tcp dst-port=80,443
add action=drop chain=forward in-interface-list=WAN
add action=accept chain=forward src-address=10.30.0.5
add action=drop chain=input in-interface-list=!LAN
/system identity
set name=GW
`;
    res = MT.importer.parse([file('gw.rsc', RSC)]);
    doc = res.doc;
    const gwm = doc.nodes.find((n) => n.name === 'GW');
    const mz2 = (name) => zoneNamed(doc, name);
    ok('MikroTik: the interface lists are the router\'s zones', !!gwm && show(doc.zones.map((x) => x.name)) === '["WAN","LAN","GUEST"]' && doc.zones.every((x) => x.device === gwm.id)
      && show(mz2('LAN').members) === show([ifaceIdNamed(gwm, 'bridge')]), show(doc.zones));
    const rule = (a, b) => (mz2(a).rules || []).find((r) => r.to === (b === 'self' ? 'self' : mz2(b).id));
    ok('LAN → WAN: inspect (an established,related accept is in the chain)', rule('LAN', 'WAN').action === 'inspect' && !rule('LAN', 'WAN').ports);
    ok('LAN → GUEST: its ports, with the protocol', rule('LAN', 'GUEST').ports === 'tcp/80, tcp/443');
    ok('WAN → LAN and WAN → GUEST: drop', rule('WAN', 'LAN').action === 'drop' && rule('WAN', 'GUEST').action === 'drop');
    ok('what no rule decides is allowed, and said', rule('GUEST', 'LAN').action === 'inspect' && codes(res).includes('zone-default-accept') && /GUEST → LAN/.test(show(res.notes)) && !/LAN → WAN/.test(show(res.notes.find((n) => n.code === 'zone-default-accept'))));
    ok('the input chain: WAN and GUEST → the router itself, drop', rule('WAN', 'self').action === 'drop' && rule('GUEST', 'self').action === 'drop' && !rule('LAN', 'self'));
    ok('a rule on an address is said, not read', codes(res).includes('zone-rules-skipped') && res.notes.find((n) => n.code === 'zone-rules-skipped').params.n === 1);
    ok('the interface lists are read (not in the sections not read)', !/interface list/.test(show(res.notes.filter((n) => n.code === 'sections-not-read'))));
    const stateless = MT.importer.parse([file('gw.rsc', RSC.replace('add action=accept chain=forward connection-state=established,related\n', ''))]);
    ok('with no established,related accept: one way (pass)', zoneNamed(stateless.doc, 'LAN').rules.find((r) => r.to === zoneNamed(stateless.doc, 'WAN').id).action === 'pass');

    // ---- 5. Counts ----
    ok('what an import holds counts its zones', C.countDoc(doc).zones === 3 && C.countDoc({ nodes: [] }).zones === 0);

    // ---- 6. Words ----
    const words = ['Classes that are not just ports (an access list, a whole protocol, ICMP) are kept as allowing every port: {list}.',
      'Rules from the router itself are not recorded; Topo lets it reach every zone: {list}.',
      '{n} firewall rules match more than zones (addresses, single interfaces, connection states), so they were not read as zone rules.',
      'MikroTik lets through what no rule drops, so these pairs are recorded as allowed: {list}.',
      '{n} zone policies name particular addresses, devices or networks, so they were not read as zone rules.',
      'More than one policy runs between these zones; the first one counts: {list}.',
      'No gateway was in these files, so the zones were put on a new device, Gateway.', 'Security zones', 'trunk'];
    ['es', 'pt-BR', 'ja', 'ru'].forEach((loc) => {
      const miss = words.filter((w) => !window.CarinoI18N.has(loc, w));
      ok(`the words in ${loc}`, miss.length === 0, miss.join(' | '));
    });
  } catch (e) {
    ok('the suite ran to the end', false, e && (e.stack || e.message));
  } finally {
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

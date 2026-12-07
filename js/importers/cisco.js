// ---- Cisco CDP and MAC table to Topo (docs/SCOPE.md step 6, D114, D119) ----
// Text captured from a Cisco switch (IOS, IOS-XE or NX-OS):
//   - "show cdp neighbors detail": the switch, its neighbours (type from
//     their capabilities, model from the platform, address, the serial NX-OS
//     puts in the Device ID) and a cable between the two named interfaces,
//     with the native VLAN on the local port;
//   - "show mac address-table": each address on an access port becomes a
//     device ("{vendor} {last 4}", from the address's maker) cabled to that
//     port, with the port's VLAN. The merge then finds the devices already
//     in the network by their MAC, which is the point.
// A port with more than 3 addresses, a port-channel, or a port with a CDP
// neighbour is an uplink: its addresses are left out and said (D119). A
// port seen in two VLANs (a phone and a PC behind it) takes the VLAN with
// more addresses; the other is carried tagged, and said.
// Interface names are written long (Gi1/0/1 is GigabitEthernet1/0/1) so the
// two captures agree. The switch's name comes from the prompt
// ("SW1#show cdp neighbors detail"); several prompts in one file are several
// switches. With no prompt, the dialog asks for it (opts.switchName).

(function () {
'use strict';
const C = window.TopoImportCommon;
const lc = (s) => String(s == null ? '' : s).trim().toLowerCase();

const IF_NAMES = [['twe', 'TwentyFiveGigE'], ['tw', 'TwoGigabitEthernet'], ['te', 'TenGigabitEthernet'], ['fa', 'FastEthernet'], ['fi', 'FiveGigabitEthernet'],
    ['fo', 'FortyGigabitEthernet'], ['gi', 'GigabitEthernet'], ['hu', 'HundredGigE'], ['eth', 'Ethernet'], ['et', 'Ethernet'], ['po', 'Port-channel'],
    ['vl', 'Vlan'], ['mgmt', 'mgmt']];
// An interface name in its long form.
function ifName(text) {
    const s = String(text || '').trim();
    const m = /^([A-Za-z][A-Za-z-]*?)\s*(\d[\d/.:]*)$/.exec(s);
    if (!m) return s;
    const L = m[1].toLowerCase();
    const hit = L === 'port' ? null : IF_NAMES.find(([short, long]) => L === long.toLowerCase() || (L.startsWith(short) && long.toLowerCase().startsWith(L)));
    return hit ? hit[1] + m[2] : s;
}
const ifKey = (text) => lc(ifName(text));

function detect(file) {
    const s = String(file.text || '').slice(0, 20000);
    if (/Device ID\s*:/.test(s) && /Port ID \(outgoing port\)/.test(s)) return 0.96;
    if (/Mac Address Table/i.test(s) || /^\s*vlan\s+mac address\s+type\s+/im.test(s) || /^\s*VLAN\s+MAC Address\s+Type\s+age/im.test(s)) return 0.94;
    if (/show (cdp neighbors|mac address-table)/i.test(s)) return 0.8;
    return 0;
}

const PROMPT_RE = /^([A-Za-z0-9][\w.-]{0,62})(?:\([\w-]+\))?[#>]\s*(\S.*)?$/;
// The file in pieces, one per prompt: { host, cmd, lines: [{ text, line }] }.
function segments(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let cur = { host: '', cmd: '', lines: [] };
    out.push(cur);
    lines.forEach((t, i) => {
        const m = PROMPT_RE.exec(t.trim());
        if (m && (!m[2] || /^(sh|show|term|terminal)\b/i.test(m[2]))) {
            cur = { host: m[1], cmd: m[2] || '', lines: [] };
            out.push(cur);
            return;
        }
        cur.lines.push({ text: t, line: i + 1 });
    });
    return out.filter((s) => s.lines.some((l) => l.text.trim()));
}

// "show cdp neighbors detail" -> [{ id, name, serial, ip, platform, caps, local, remote, native, line }]
function cdpEntries(seg) {
    const blocks = [];
    let cur = null;
    seg.lines.forEach(({ text, line }) => {
        if (/^-{5,}\s*$/.test(text.trim())) { cur = null; return; }
        const m = /^\s*Device ID\s*:\s*(.+?)\s*$/.exec(text);
        if (m) { cur = { id: m[1], line, ips: [] }; blocks.push(cur); return; }
        if (!cur) return;
        let x;
        if ((x = /^\s*(?:IP address|IPv4 Address|IPv6 address)\s*:\s*(\S+)/i.exec(text))) { cur.ips.push(x[1]); return; }
        if ((x = /^\s*Platform\s*:\s*([^,]+?)\s*,\s*Capabilities\s*:\s*(.*)$/i.exec(text))) { cur.platform = x[1]; cur.caps = x[2].trim(); return; }
        if ((x = /^\s*Platform\s*:\s*(.+?)\s*$/i.exec(text))) { cur.platform = x[1]; return; }
        if ((x = /^\s*Capabilities\s*:\s*(.*)$/i.exec(text))) { cur.caps = x[1].trim(); return; }
        if ((x = /^\s*Interface\s*:\s*([^,]+?)\s*,\s*Port ID \(outgoing port\)\s*:\s*(.+?)\s*$/i.exec(text))) { cur.local = x[1]; cur.remote = x[2]; return; }
        if ((x = /^\s*Native VLAN\s*:\s*(\d+)/i.exec(text))) { cur.native = Number(x[1]); return; }
        if ((x = /^\s*System Name\s*:\s*(\S+)/i.exec(text))) { cur.sysName = x[1]; return; }
    });
    return blocks.map((bk) => {
        let name = bk.sysName || bk.id, serial = '';
        const ser = /^(.*?)\(([A-Za-z0-9]+)\)$/.exec(bk.id);
        if (ser) { name = bk.sysName || ser[1]; serial = ser[2]; }
        if (!C.isIp(name) && !/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(name)) name = name.split('.')[0];
        const ip = bk.ips.find((x) => C.isIp(x)) || '';
        return { id: bk.id, name, serial, ip, platform: bk.platform || '', caps: bk.caps || '', local: bk.local || '', remote: bk.remote || '', native: bk.native, line: bk.line };
    });
}

const SKIP_PORT = /^(cpu|router|drop|switch|sup-eth\S*|vpc\s*peer-link|vpc|peer-link|\(r\)|po\d.*|port-channel\S*)$/i;
// "show mac address-table" -> { rows: [{ vlan, mac, port, line }], unread: [line] }
function macRows(seg) {
    const rows = [], unread = [];
    let inTable = false;
    seg.lines.forEach(({ text, line }) => {
        const t = text.trim();
        if (!t) return;
        if (/mac address/i.test(t) && /vlan/i.test(t)) { inTable = true; return; }
        if (/^[-+\s]+$/.test(t) || /^Total Mac Addresses/i.test(t) || /^Legend/i.test(t) || /^\s*(age\b|G -|\(T\)|\* -|primary entry)/i.test(t) || /Mac Address Table/i.test(t)) return;
        if (/^(age -|g -|\(t\) -|\+ -|~ -|vpc|nb)/i.test(t) || /^\s*\S+\s+-\s+/.test(t) && !/[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}/i.test(t)) return;
        const tok = t.split(/\s+/);
        const mi = tok.findIndex((w) => /^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(w) || /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(w));
        if (mi < 1) { if (inTable) unread.push(line); return; }
        const vlanTok = tok[mi - 1];
        if (!/^\d+$/.test(vlanTok)) return;   // "All" (the switch's own) and the like
        const mac = C.macText(tok[mi]);
        if (!mac) return;
        const after = tok.slice(mi + 1);
        const port = after[after.length - 1] || '';
        // Several ports (multicast): "Gi1/0/1,Gi1/0/2" or more than one port word.
        const portWords = after.filter((w) => /^[A-Za-z][A-Za-z-]*\d[\d/.:]*,?$/.test(w));
        if (/,/.test(port) || portWords.length > 1) return;
        rows.push({ vlan: Number(vlanTok), mac, port, line });
    });
    return { rows, unread };
}

const isMulticast = (mac) => (parseInt(mac.slice(0, 2), 16) & 1) === 1;

function typeOfCaps(caps, platform) {
    const c = lc(caps);
    if (/phone/.test(c)) return 'voip';
    if (/trans-bridge/.test(c) || /^air-|aironet|\bap\b|access point/i.test(platform)) return 'ap';
    if (/^(cisco\s+)?(ISR|ASR|C8\d{2,3}|C1\d{3}|CISCO\d{4})/i.test(platform)) return 'router';
    if (/router/.test(c) && /switch/.test(c)) return 'l3switch';
    if (/router/.test(c)) return 'router';
    if (/switch/.test(c)) return 'switch';
    if (/host/.test(c)) return 'server';
    return C.typeFromWords(platform) || 'custom';
}

function parse(files, opts = {}) {
    const b = C.builder();
    const warnings = [], notes = [];
    let askName = false;
    const fallbackName = String(opts.switchName || '').trim();
    // Phase 1: what each capture says.
    const devs = new Map();     // key -> { name, type, info, ifaces: Map(key -> long name) }
    const cables = [], macs = [], natives = [];
    const devOf = (name, info = {}) => {
        const key = lc(name);
        let d = devs.get(key);
        if (!d) { d = { name, ifaces: new Map(), info: {} }; devs.set(key, d); }
        Object.keys(info).forEach((k) => { if (info[k] && !d.info[k]) d.info[k] = info[k]; });
        return d;
    };
    const touch = (d, name) => { if (name) d.ifaces.set(ifKey(name), ifName(name)); };
    files.forEach((f) => {
        segments(f.text).forEach((seg) => {
            let host = seg.host;
            const isCdp = seg.lines.some((l) => /Device ID\s*:/.test(l.text));
            const isMac = seg.lines.some((l) => /[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}/i.test(l.text) && !/Device ID/.test(l.text));
            if (!isCdp && !isMac) return;   // a banner, a login line: nothing to name
            if (!host) {
                askName = true;
                host = fallbackName || String(f.name || 'Switch').replace(/\.[^.]+$/, '');
            }
            const local = devOf(host, { type: 'switch', local: true });
            local.info.local = true;
            if (isCdp) {
                cdpEntries(seg).forEach((e) => {
                    if (!e.local) { warnings.push(C.issue('line-unread', { file: f.name, line: e.line })); return; }
                    const type = typeOfCaps(e.caps, e.platform);
                    const model = e.platform.replace(/^cisco\s+/i, '').trim();
                    const vendor = /cisco|^N\dK|^WS-|^C9\d|^AIR-|^ISR|^IP Phone/i.test(e.platform) ? 'Cisco' : '';
                    // A Cisco phone's Device ID is SEP and its MAC.
                    const sep = /^SEP([0-9A-F]{12})$/i.exec(e.id);
                    const nd = devOf(e.name, { type, model, vendor, serial: e.serial, ip: e.ip, mac: sep ? C.macText(sep[1]) : '', fullId: e.id !== e.name ? e.id : '' });
                    touch(local, e.local);
                    touch(nd, e.remote);
                    cables.push({ a: local, ai: ifKey(e.local), z: nd, zi: ifKey(e.remote), infra: ['switch', 'l3switch', 'router', 'ap', 'firewall'].includes(type) });
                    if (e.native && e.native > 1) natives.push({ d: local, i: ifKey(e.local), vlan: e.native });
                });
            }
            if (isMac) {
                const r = macRows(seg);
                r.unread.forEach((line) => warnings.push(C.issue('line-unread', { file: f.name, line })));
                r.rows.forEach((row) => macs.push(Object.assign({ d: local, file: f.name }, row)));
            }
        });
    });

    // Uplinks (D119): a port-channel, a port with a CDP neighbour, a port with
    // more than 3 addresses.
    const perPort = new Map();      // dev key + port key -> rows
    macs.forEach((m) => {
        if (SKIP_PORT.test(m.port) || /^port-channel/i.test(ifName(m.port)) || isMulticast(m.mac)) return;
        const k = lc(m.d.name) + '|' + ifKey(m.port);
        const a = perPort.get(k) || [];
        a.push(m);
        perPort.set(k, a);
    });
    // Only a switch, router or AP behind a port makes it an uplink: a phone
    // with a PC behind it is an access port in two VLANs.
    const cdpPorts = new Set(cables.filter((c) => c.infra).map((c) => lc(c.a.name) + '|' + c.ai));
    const uplinks = [];
    const twoVlans = [];
    const access = [];
    perPort.forEach((rows, k) => {
        const uniq = new Set(rows.map((r) => r.mac));
        if (cdpPorts.has(k) || uniq.size > 3) { uplinks.push(`${rows[0].d.name} ${ifName(rows[0].port)}`); return; }
        const byVlan = new Map();
        rows.forEach((r) => byVlan.set(r.vlan, (byVlan.get(r.vlan) || 0) + 1));
        const vlans = [...byVlan.entries()].sort((a, z) => z[1] - a[1] || a[0] - z[0]);
        const vlan = vlans[0][0];
        const other = vlans.slice(1).map((x) => x[0]);
        if (other.length) twoVlans.push(`${rows[0].d.name} ${ifName(rows[0].port)}`);
        touch(rows[0].d, rows[0].port);
        access.push({ d: rows[0].d, port: ifKey(rows[0].port), vlan, tagged: other, macs: [...uniq] });
    });

    // Phase 2: devices, their port grids, interfaces, cables.
    const nodeOf = new Map();
    devs.forEach((d, key) => {
        const i = d.info;
        const init = { type: i.type || 'switch', name: d.name };
        if (i.model) init.model = i.model;
        if (i.vendor) init.vendor = i.vendor;
        if (i.serial) init.serial = i.serial;
        if (i.fullId) init.notes = `CDP Device ID: ${i.fullId}`;
        const n = b.node({ key: 'cisco:' + key, name: d.name, ip: i.ip, mac: i.mac }, init);
        nodeOf.set(d, n);
        // The grid: the prefix most of its named ports share.
        const ends = new Map();     // iface key -> id
        if (hasPortGrid(n)) {
            const groups = new Map();
            d.ifaces.forEach((long, k) => {
                const m = /^(.*?)(\d+)$/.exec(long);
                if (!m || /^(port-channel|vlan|mgmt)/i.test(long)) return;
                const g = groups.get(m[1]) || [];
                g.push({ k, num: Number(m[2]) });
                groups.set(m[1], g);
            });
            let best = null;
            groups.forEach((g, prefix) => { if (!best || g.length > best.g.length) best = { prefix, g }; });
            if (best) {
                n.portScheme = { prefix: best.prefix, start: 1 };
                best.g.forEach(({ k, num }) => ends.set(k, b.port(n, num)));
            }
        }
        d.ifaces.forEach((long, k) => { if (!ends.has(k)) ends.set(k, b.iface(n, { name: long }).id); });
        if (i.mac) b.iface(n, Object.assign({ mac: i.mac }, n.interfaces.length === 1 ? { id: n.interfaces[0].id } : { name: 'LAN' }));
        if (i.ip) {
            const mgmt = n.interfaces.find((x) => /^(vlan|mgmt)/i.test(x.name)) || b.iface(n, { name: n.type === 'voip' || n.type === 'ap' ? (n.interfaces[0] || {}).name || 'LAN' : 'Management' });
            if (!mgmt.ip) mgmt.ip = b.addr(i.ip);
        }
        d.ends = ends;
    });
    cables.forEach((c) => b.link(nodeOf.get(c.a), c.a.ends.get(c.ai), nodeOf.get(c.z), c.z.ends.get(c.zi), {}));
    const setAttr = (d, k, attr) => {
        const n = nodeOf.get(d), id = d.ends.get(k);
        const m = /^p(\d+)$/.exec(id || '');
        if (m && hasPortGrid(n)) b.port(n, Number(m[1]), attr);
        else {
            const i = n.interfaces.find((x) => x.id === id);
            if (i && attr.vlan && !i.vlan) i.vlan = attr.vlan;
            if (i && attr.tagged) i.tagged = attr.tagged;
        }
    };
    natives.forEach((x) => setAttr(x.d, x.i, { vlan: x.vlan }));
    let clients = 0;
    access.forEach((a) => {
        const sw = nodeOf.get(a.d);
        const attr = {};
        if (a.vlan > 1) attr.vlan = a.vlan;
        if (a.tagged.length) attr.tagged = asVlanList(a.tagged);
        if (Object.keys(attr).length) setAttr(a.d, a.port, attr);
        a.macs.forEach((mac) => {
            let vendor = '';
            if (window.CarinoOUI) { const v = CarinoOUI.lookupVendor(CarinoOUI.normalizeMac(mac)); if (v && v.kind === 'oui') vendor = v.vendor; }
            const init = { type: 'custom', name: `${vendor || 'Device'} ${mac.replace(/:/g, '').slice(-4)}` };
            if (vendor) init.vendor = vendor;
            const n = b.node({ mac }, init);
            const ni = b.iface(n, { mac });
            if (!b.doc.links.some((l) => (l.source === n.id || l.target === n.id))) b.link(sw, a.d.ends.get(a.port), n, ni.id, { medium: 'utp' });
            clients++;
        });
    });
    if (uplinks.length) notes.push(C.issue('uplinks-skipped', null, { n: uplinks.length, list: uplinks.slice(0, 12).join(', ') }));
    if (twoVlans.length) notes.push(C.issue('port-two-vlans', null, { list: twoVlans.slice(0, 12).join(', ') }));
    b.notes(notes);
    const doc = b.finish();
    const locals = [...devs.values()].filter((d) => d.info.local);
    return { doc, warnings, notes, name: locals.length === 1 ? locals[0].name : '', askName, switchName: fallbackName, counts: { macDevices: clients } };
}

// ---- A Cisco IOS running configuration (docs/security-zones-plan.md, stage 6) ----
// "show running-config" (or a saved startup-config) is one router: its name
// (hostname), its interfaces with their addresses, and its zone-based
// firewall, which is what this is for:
//   - "zone security INSIDE": a zone; "zone-member security INSIDE" under an
//     interface puts it in;
//   - "zone-pair security IN-OUT source INSIDE destination OUTSIDE" with
//     "service-policy type inspect POLICY": the rule from one zone to the
//     other (destination self: to the router itself);
//   - "policy-map type inspect POLICY": its classes in order, each
//     "inspect", "pass" or "drop"; class-default drops unless it says
//     otherwise;
//   - "class-map type inspect match-any CLASS": "match protocol http" and the
//     like, read as ports (http 80, https 443, dns 53…). A class that cannot
//     be read as ports (an access list, a whole protocol such as tcp, icmp,
//     a match-all of several matches) is kept as allowing every port, and
//     the note says which.
// The rule is the pair's widest allowing action (inspect over pass), with
// the ports of the classes that allow; a pair whose classes all drop is a
// drop. A rule from the router itself (source self) is not recorded: the
// router reaches every zone in Topo. Passwords and keys are never read.
const PROTO_PORTS = { http: '80', https: '443', dns: 'dns', domain: 'dns', ssh: '22', telnet: '23', ftp: '21', tftp: 'udp/69', smtp: '25', pop3: '110', imap: '143', imap3: '143',
    ntp: 'udp/123', snmp: 'udp/161', 'snmptrap': 'udp/162', syslog: 'udp/514', ldap: '389', ldaps: '636', 'microsoft-ds': '445', netbios: '139', 'ms-sql': '1433', mysql: '3306',
    sip: '5060', h323: '1720', rtsp: '554', isakmp: 'udp/500', bootps: 'udp/67', kerberos: '88', rdp: '3389', 'ms-rdp': '3389', pptp: '1723', l2tp: 'udp/1701', 'http-alt': '8080', 'https-alt': '8443' };
function detectConfig(file) {
    const s = String(file.text || '').slice(0, 60000);
    const iface = /^interface\s+\S+/m.test(s), host = /^hostname\s+\S+/m.test(s);
    if (iface && /^zone(-pair)? security\s+\S+/m.test(s)) return 0.97;
    if (iface && host && (/^Building configuration/m.test(s) || /^version \d+\.\d+/m.test(s))) return 0.92;
    if (iface && host && /^\s+ip address \d/m.test(s)) return 0.88;
    return 0;
}
// The configuration as blocks: { head, line, body: [{ text, line }] } for each
// line at column 0, with the indented lines under it.
function configBlocks(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let cur = null;
    lines.forEach((raw, i) => {
        if (!raw.trim() || raw.trim() === '!') { if (!/^\s/.test(raw)) cur = null; return; }
        if (/^\S/.test(raw)) { cur = { head: raw.trim(), line: i + 1, body: [] }; out.push(cur); return; }
        if (cur) cur.body.push({ text: raw.trim(), line: i + 1, depth: raw.length - raw.replace(/^\s+/, '').length });
    });
    return out;
}
function parseConfig(files) {
    const b = C.builder();
    const warnings = [], notes = [];
    const specs = [];
    const unreduced = [], fromSelf = [];
    let disabled = 0, secrets = 0;
    files.forEach((f) => {
        const blocks = configBlocks(f.text);
        const host = (blocks.find((x) => /^hostname\s+/i.test(x.head)) || { head: '' }).head.replace(/^hostname\s+/i, '').trim();
        if (blocks.some((x) => /\b(password|secret|key-string|pre-shared-key)\b/i.test(x.head) || x.body.some((l) => /\b(password|secret|key-string|pre-shared-key)\b/i.test(l.text)))) secrets++;
        const name = host || String(f.name || 'Router').replace(/\.[^.]+$/, '');
        const dev = b.node({ key: 'cisco:' + lc(name), name }, { type: 'router', name, vendor: 'Cisco' });
        // Interfaces, their addresses and zones.
        const zoneOfIf = new Map();   // iface id -> zone name
        blocks.filter((x) => /^interface\s+/i.test(x.head)).forEach((x) => {
            const ifn = ifName(x.head.replace(/^interface\s+/i, ''));
            const i = b.iface(dev, { name: ifn });
            x.body.forEach(({ text }) => {
                let m;
                if ((m = /^ip address\s+(\S+)\s+(\S+)(\s+secondary)?\s*$/i.exec(text)) && !m[3] && C.isIp(m[1])) {
                    const bits = C.maskBits(m[2]);
                    if (bits !== undefined && !i.ip) i.ip = b.addr(m[1], bits);
                } else if ((m = /^zone-member security\s+(\S+)/i.exec(text))) zoneOfIf.set(i.id, m[1]);
                else if (/^shutdown$/i.test(text)) disabled++;
            });
        });
        // class-maps -> { all, matches: [{ ports | null }] } ; policy-maps -> [{ cls, action }]
        const classes = new Map(), policies = new Map();
        blocks.forEach((x) => {
            let m;
            if ((m = /^class-map\s+type\s+inspect\s+(?:(match-any|match-all)\s+)?(\S+)/i.exec(x.head))) {
                const matches = x.body.map(({ text }) => {
                    const p = /^match\s+protocol\s+(\S+)/i.exec(text);
                    if (p) return { what: lc(p[1]), ports: PROTO_PORTS[lc(p[1])] || null };
                    const c = /^match\s+class-map\s+(\S+)/i.exec(text);
                    if (c) return { what: c[1], ref: c[1] };
                    return /^match\s+/i.test(text) ? { what: text.replace(/^match\s+/i, ''), ports: null } : null;
                }).filter(Boolean);
                classes.set(m[2], { all: lc(m[1]) === 'match-all', matches });
            } else if ((m = /^policy-map\s+type\s+inspect\s+(\S+)/i.exec(x.head))) {
                const list = [];
                let cur = null;
                x.body.forEach(({ text }) => {
                    const c = /^class\s+(?:type\s+inspect\s+)?(\S+)/i.exec(text);
                    if (c) { cur = { cls: c[1], action: '' }; list.push(cur); return; }
                    const a = /^(inspect|pass|drop)\b/i.exec(text);
                    if (a && cur && !cur.action) cur.action = lc(a[1]);
                });
                policies.set(m[1], list);
            }
        });
        // A class as ports: a list, '' for every port, or null when it cannot be read as ports.
        const portsOf = (name, seen = new Set()) => {
            if (lc(name) === 'class-default') return '';
            const c = classes.get(name);
            if (!c || seen.has(name)) return null;
            seen.add(name);
            const each = c.matches.map((mt) => (mt.ref ? portsOf(mt.ref, seen) : mt.ports));
            if (!each.length || each.some((p) => p === null)) return null;
            if (each.some((p) => p === '')) return '';
            if (c.all && each.length > 1) return null;   // every match at once: narrower than ports
            return [...new Set(each.join(', ').split(/\s*,\s*/))].join(', ');
        };
        // Zone-pairs -> rules.
        const zones = new Map();   // name -> { key, name, members, rules }
        const zoneOf = (zn) => {
            if (!zones.has(lc(zn))) zones.set(lc(zn), { key: lc(zn), name: zn, members: [], rules: [] });
            return zones.get(lc(zn));
        };
        blocks.forEach((x) => { const m = /^zone security\s+(\S+)/i.exec(x.head); if (m) zoneOf(m[1]); });
        zoneOfIf.forEach((zn, id) => zoneOf(zn).members.push(id));
        blocks.forEach((x) => {
            const m = /^zone-pair security\s+(\S+)\s+source\s+(\S+)\s+destination\s+(\S+)/i.exec(x.head);
            if (!m) return;
            const [, pair, src, dst] = m;
            if (lc(src) === 'self') { fromSelf.push(pair); return; }
            const sp = x.body.map(({ text }) => /^service-policy\s+type\s+inspect\s+(\S+)/i.exec(text)).find(Boolean);
            const list = sp ? policies.get(sp[1]) || [] : [];
            let action = '', ports = [], any = false;
            list.forEach((c) => {
                const act = c.action || 'drop';   // a class with no action drops, class-default too
                if (act === 'drop') return;
                action = action === 'inspect' || act === 'inspect' ? 'inspect' : 'pass';
                const p = portsOf(c.cls);
                if (p === null) { any = true; unreduced.push(`${name} ${c.cls}`); } else if (p === '') any = true;
                else ports.push(p);
            });
            const rule = { to: lc(dst) === 'self' ? 'self' : lc(dst), action: action || 'drop' };
            if (action && !any && ports.length) rule.ports = [...new Set(ports.join(', ').split(/\s*,\s*/))].join(', ');
            zoneOf(src).rules.push(rule);
            if (lc(dst) !== 'self') zoneOf(dst);
        });
        if (zones.size) specs.push({ device: dev.id, zones: [...zones.values()] });
    });
    if (disabled) notes.push(C.issue('iface-disabled', null, { n: disabled }));
    if (unreduced.length) notes.push(C.issue('zone-class-all', null, { list: [...new Set(unreduced)].slice(0, 12).join(', ') }));
    if (fromSelf.length) notes.push(C.issue('zone-from-self', null, { list: fromSelf.slice(0, 12).join(', ') }));
    b.stats.secrets += secrets;
    b.notes(notes);
    const doc = b.finish();
    const zones = C.zones(specs);
    if (zones.length) doc.zones = zones;
    return { doc, warnings, notes, name: doc.nodes.length === 1 ? doc.nodes[0].name : '' };
}

const importer = { id: 'cisco', label: 'Cisco CDP / MAC table', family: 'cisco', multi: true, detect, parse };
const configImporter = { id: 'cisco-config', label: 'Cisco IOS running-config', family: 'cisco', multi: true, detect: detectConfig, parse: parseConfig };
if (window.TopoImporters) { TopoImporters.register(importer); TopoImporters.register(configImporter); }
window.TopoImportCisco = { importer, configImporter, ifName, segments, cdpEntries, macRows, configBlocks, PROTO_PORTS };
})();

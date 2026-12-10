// ---- pfSense / OPNsense config.xml to Topo (docs/security-zones-plan.md,
// the importer the plan left for last; D465) ----
// One configuration backup (Diagnostics ▸ Backup & Restore on pfSense,
// System ▸ Configuration ▸ Backups on OPNsense), unencrypted, is one
// firewall: its host name, and what the file says about the network
// around it:
//   - the assigned interfaces (WAN, LAN, OPT1…): the port each sits on, its
//     address and subnet, VLAN interfaces with their parent carrying the
//     VLAN tagged, LAGGs as bonds of their member ports;
//   - each interface's subnet, named after the interface, with the gateway
//     (the firewall, or the gateway an upstream interface names), the DHCP
//     range and DNS servers from the DHCP server;
//   - DHCP static mappings as client devices, not cabled (they start left
//     out, as leases do: amendment 36);
//   - host and network aliases as address lists, with a block or a pass
//     between two of them as the list rule (doc.lists, D444);
//   - the security zones (doc.zones, D464): every assigned interface is a
//     zone of its own, as pfSense and OPNsense think of them, and the rules
//     on each interface's tab, the interface groups' first, are the rules
//     from that zone. They are read as the firewall reads them, first match:
//     a pass keeps state (inspect; "state type none" is one way, pass), a
//     block or reject drops, a pass for some ports adds those ports until a
//     rule decides the rest. What no rule passes is dropped (the default
//     deny), and that includes the firewall itself, except the anti-lockout
//     rule's ports on LAN. A rule that matches on more than zones (an
//     address, an alias, a protocol without ports, a schedule…) is not a zone
//     rule and is counted; floating rules are counted apart; IPv6-only rules
//     are left alone.
// Passwords, keys and certificates' private halves are never read, only
// counted. Sections it does not read are named in a note. An encrypted
// backup is refused before it gets here (js/importers/registry.js).

(function () {
'use strict';
const C = window.TopoImportCommon;
const lc = (s) => String(s == null ? '' : s).trim().toLowerCase();

function detect(file) {
    const s = String(file.text || '').slice(0, 4000);
    if (/^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<(pfsense|opnsense)>/.test(s)) return 0.98;
    return 0;
}

// Direct children of an element by tag, and their text.
const kids = (el, tag) => (el ? [...el.children].filter((c) => !tag || c.tagName === tag) : []);
const one = (el, tag) => kids(el, tag)[0] || null;
const txt = (el, tag) => { const c = one(el, tag); return c ? c.textContent.trim() : ''; };
const has = (el, tag) => !!one(el, tag);
// <disabled/>, <disabled>1</disabled>, <disabled>yes</disabled>; "0" is not.
const flagOn = (el, tag) => { const c = one(el, tag); return !!c && !/^(0|no|false)$/i.test(c.textContent.trim()); };

// Never read, only counted: passwords, keys, the private half of a
// certificate, hashes of passwords, SNMP communities.
const SECRET_TAG = /password|passwd|passphrase|psk|secret|private|community|hash$|[-_]key$/i;
const SECRET_EXACT = new Set(['prv', 'tls', 'key', 'authkey', 'shared_key', 'privatekey', 'encryption-key', 'apikey']);
const isSecretTag = (tag) => !/pub/i.test(tag) && (SECRET_TAG.test(tag) || SECRET_EXACT.has(lc(tag)));
function countSecrets(root) {
    let n = 0;
    root.querySelectorAll('*').forEach((el) => { if (!el.children.length && el.textContent.trim() && isSecretTag(el.tagName)) n++; });
    return n;
}

// The sections read, and those that say nothing about the network.
const READ = new Set(['system', 'interfaces', 'vlans', 'laggs', 'dhcpd', 'filter', 'aliases', 'gateways', 'ifgroups']);
const QUIET = new Set(['version', 'lastchange', 'revision', 'theme', 'widgets', 'rrd', 'sysctl', 'cron', 'diag', 'syslog', 'notifications', 'wizardtemp', 'hasync', 'trigger_initial_wizard']);

const isVlan = (n) => Number.isInteger(n) && n >= 1 && n <= 4094;
const asPort = (p) => /^\d{1,5}(-\d{1,5})?$/.test(p) && p.split('-').every((x) => Number(x) >= 1 && Number(x) <= 65535);

function parseOne(b, f, warnings, notes, counters) {
    let xml = null;
    try { xml = new DOMParser().parseFromString(String(f.text || ''), 'application/xml'); } catch (e) { xml = null; }
    const root = xml && xml.documentElement;
    if (!root || root.getElementsByTagName('parsererror').length || !/^(pfsense|opnsense)$/.test(root.tagName)) {
        warnings.push(C.issue('file-unknown', { file: f.name }));
        return;
    }
    const product = root.tagName === 'opnsense' ? 'OPNsense' : 'pfSense';
    counters.secrets += countSecrets(root);
    const notRead = kids(root).map((c) => c.tagName).filter((t) => !READ.has(t) && !QUIET.has(t));

    const sys = one(root, 'system');
    const host = txt(sys, 'hostname');
    const domain = txt(sys, 'domain');
    const init = { type: 'firewall', name: host || String(f.name || '').replace(/\.[^.]+$/, ''), os: product };
    const dev = b.node({ key: `pf:${lc(host || f.name)}${domain ? '.' + lc(domain) : ''}`, name: host }, init);

    // Gateways by name, for the interfaces that name one (an upstream).
    const gws = new Map();
    kids(one(root, 'gateways'), 'gateway_item').forEach((g) => {
        const ip = txt(g, 'gateway');
        if (txt(g, 'name') && C.isIp(ip)) gws.set(txt(g, 'name'), ip);
    });

    // Ports and the interfaces on them, by the operating system's name (igb0,
    // igb1.20, lagg0…).
    const byOs = new Map();
    const ifaceOf = (osName) => {
        if (!osName) return null;
        if (!byOs.has(osName)) byOs.set(osName, b.iface(dev, { name: osName }));
        return byOs.get(osName);
    };
    const vlanOf = new Map();   // VLAN interface -> { parent, tag }
    const tagged = new Map();   // parent -> Set of tags
    kids(one(root, 'vlans'), 'vlan').forEach((v) => {
        const tag = Number(txt(v, 'tag')), parent = txt(v, 'if');
        const vif = txt(v, 'vlanif') || (parent && tag ? `${parent}.${tag}` : '');
        if (!vif || !parent || !isVlan(tag)) return;
        vlanOf.set(vif, { parent, tag });
        if (!tagged.has(parent)) tagged.set(parent, new Set());
        tagged.get(parent).add(tag);
    });
    kids(one(root, 'laggs'), 'lagg').forEach((l) => {
        const name = txt(l, 'laggif');
        const members = txt(l, 'members').split(/[\s,]+/).filter(Boolean).map((m) => ifaceOf(m).id);
        if (!name || !members.length) return;
        const proto = lc(txt(l, 'proto'));
        ifaceOf(name).bond = { mode: proto === 'failover' ? 'active-backup' : '802.3ad', members };
    });

    // The assigned interfaces: each a port's address, and a zone.
    const zones = new Map();   // key (lan, opt1…) -> { key, name, members, rules, iface, cidr }
    kids(one(root, 'interfaces')).forEach((x) => {
        const key = x.tagName, osName = txt(x, 'if');
        // Loopback, and OPNsense's interface groups shown as interfaces.
        if (!osName || /^lo\d*$/.test(osName) || lc(txt(x, 'type')) === 'group' || flagOn(x, 'virtual')) return;
        if (!flagOn(x, 'enable')) counters.disabled++;
        const i = ifaceOf(osName);
        const ip = txt(x, 'ipaddr'), bits = txt(x, 'subnet');
        const cidr = C.isIp(ip) && /^\d{1,2}$/.test(bits) ? `${ip}/${bits}` : '';
        const descr = txt(x, 'descr');
        const v = vlanOf.get(osName);
        if (cidr) {
            const p = parseValidCIDR(cidr);
            if (!p) warnings.push(C.issue('ip-bad', { file: f.name }, { address: cidr }));
            else if (!i.ip) i.ip = cidr;
            else warnings.push(C.issue('ip-extra', { file: f.name }, { address: cidr }));
            // The firewall is its subnet's gateway, unless the interface
            // names one of its own (an upstream: WAN).
            const gwName = txt(x, 'gateway');
            if (p) b.network(cidr, { name: descr || key.toUpperCase(), vlan: v ? v.tag : undefined, gateway: gwName ? gws.get(gwName) : ip });
        }
        if (v) i.vlan = v.tag;
        const mac = C.macText(txt(x, 'spoofmac'));
        if (mac && !i.mac) i.mac = mac;
        zones.set(key, { key, name: descr || key.toUpperCase(), members: [i.id], rules: [], iface: i, cidr });
    });
    tagged.forEach((set, parent) => {
        const i = ifaceOf(parent);
        if (!i.wireless) i.tagged = asVlanList([...set].sort((a, z) => a - z));
    });

    // DHCP: the range, the DNS servers handed out, and the static mappings
    // as clients.
    kids(one(root, 'dhcpd')).forEach((d) => {
        const z = zones.get(d.tagName);
        const net = z && z.cidr ? b.network(z.cidr, {}) : null;
        if (net && flagOn(d, 'enable')) {
            net.dhcp = true;
            const range = one(d, 'range');
            const first = txt(range, 'from'), last = txt(range, 'to');
            if (C.isIp(first) && C.isIp(last)) { net.dhcpFirst = first; net.dhcpLast = last; }
            const dns = kids(d, 'dnsserver').map((e) => e.textContent.trim()).filter(C.isIp);
            net.dns = dns.length ? dns.join(', ') : z.cidr.split('/')[0];
            if (C.isIp(txt(d, 'gateway'))) net.gateway = txt(d, 'gateway');
        }
        kids(d, 'staticmap').forEach((m) => {
            const mac = C.macText(txt(m, 'mac'));
            const ip = C.isIp(txt(m, 'ipaddr')) ? txt(m, 'ipaddr') : '';
            if (!mac && !ip) { warnings.push(C.issue('no-address', { file: f.name })); return; }
            const name = txt(m, 'descr') || txt(m, 'hostname');
            let vendor = '';
            if (mac && window.CarinoOUI) { const o = CarinoOUI.lookupVendor(CarinoOUI.normalizeMac(mac)); if (o && o.kind === 'oui') vendor = o.vendor; }
            const ninit = { type: C.typeFromWords(name) || 'custom', name: name || `${vendor || 'Client'} ${(mac || ip).slice(-5).replace(':', '')}` };
            if (ninit.type === 'cloud' || ninit.type === 'router' || ninit.type === 'firewall') ninit.type = 'custom';
            if (vendor) ninit.vendor = vendor;
            const n = b.node({ mac, ip, name }, ninit);
            b.iface(n, { mac, ip: ip ? b.addr(ip) : undefined });
            b.part('leases', n);
            counters.leases++;
        });
    });

    // Aliases of hosts and networks as address lists.
    const aliases = new Map();
    kids(one(root, 'aliases'), 'alias').forEach((a) => {
        const name = txt(a, 'name'), type = lc(txt(a, 'type'));
        if (!name || !/^(host|network)$/.test(type)) return;
        aliases.set(name, { key: name, name, members: txt(a, 'address').split(/\s+/).filter(Boolean) });
    });

    // The rules, in the firewall's order: interface groups' tabs before the
    // interface's own (floating rules are not read).
    const groups = new Map();   // group name -> member keys
    kids(one(root, 'ifgroups'), 'ifgroupentry').forEach((g) => {
        if (txt(g, 'ifname')) groups.set(txt(g, 'ifname'), txt(g, 'members').split(/\s+/).filter(Boolean));
    });
    const fromGroups = new Map(), own = new Map();   // zone key -> [rule elements]
    const push = (m, k, r) => { if (!m.has(k)) m.set(k, []); m.get(k).push(r); };
    const listRules = [];
    let skipped = 0, floating = 0;
    kids(one(root, 'filter'), 'rule').forEach((r) => {
        if (flagOn(r, 'disabled')) return;
        if (lc(txt(r, 'ipprotocol')) === 'inet6') return;
        // A block or pass between two aliases is a rule between two lists.
        const sa = txt(one(r, 'source'), 'address'), da = txt(one(r, 'destination'), 'address');
        if (aliases.has(sa) && aliases.has(da) && !has(one(r, 'source'), 'not') && !has(one(r, 'destination'), 'not')) {
            const ty = lc(txt(r, 'type'));
            if (ty === 'block' || ty === 'reject') listRules.push({ from: sa, to: da, action: 'block' });
            else if (ty === 'pass' && !txt(one(r, 'destination'), 'port')) listRules.push({ from: sa, to: da, action: 'allow' });
        }
        if (lc(txt(r, 'floating')) === 'yes') { floating++; return; }
        txt(r, 'interface').split(',').map((s) => s.trim()).filter(Boolean).forEach((k) => {
            if (groups.has(k)) groups.get(k).forEach((m) => { if (zones.has(m)) push(fromGroups, m, r); });
            else if (zones.has(k)) push(own, k, r);
            else skipped++;   // a VPN's tab (OpenVPN, IPsec, WireGuard) or an interface not assigned
        });
    });
    // OPNsense's newer rules (Firewall ▸ Automation) are floating in all but name.
    const mvc = one(one(one(one(root, 'OPNsense'), 'Firewall'), 'Filter'), 'rules');
    floating += kids(mvc, 'rule').filter((r) => !/^0$/.test(txt(r, 'enabled'))).length;

    const keys = [...zones.keys()];
    // A side of a rule as the zones it names, null when it names more than
    // zones. selfOk: a destination may be the firewall itself.
    const side = (el, selfOk) => {
        if (!el) return null;
        if (txt(el, 'address')) return null;
        const not = has(el, 'not');
        let set;
        if (has(el, 'any')) set = keys.concat(selfOk ? ['self'] : []);
        else {
            const n = txt(el, 'network');
            if (!n) return null;
            if (zones.has(n)) set = [n];
            else if (n === '(self)' || (/ip$/.test(n) && zones.has(n.slice(0, -2)))) set = selfOk ? ['self'] : null;
            else return null;
            if (set && not) set = keys.concat(selfOk ? ['self'] : []).filter((k) => !set.includes(k));
        }
        return set;
    };
    // The anti-lockout rule: the web interface's port (and SSH's, when it is
    // on) to the firewall from LAN, else from the only interface, first.
    const web = one(sys, 'webgui');
    const antiLockout = !has(web, 'noantilockout') && (zones.has('lan') ? 'lan' : keys.length === 1 ? keys[0] : '');
    const lockPorts = [];
    if (antiLockout) {
        const proto = lc(txt(web, 'protocol')) || 'https';
        lockPorts.push(txt(web, 'port') && asPort(txt(web, 'port')) ? txt(web, 'port') : proto === 'http' ? '80' : '443');
        if (proto === 'https' && !lockPorts.includes('80')) lockPorts.push('80');
        const ssh = one(sys, 'ssh');
        if (ssh && (flagOn(ssh, 'enable') || lc(txt(ssh, 'enable')) === 'enabled')) lockPorts.push(asPort(txt(ssh, 'port')) ? txt(ssh, 'port') : '22');
    }

    zones.forEach((z, key) => {
        const decided = new Map();   // to -> { action, ports: [] | null, final }
        const decide = (to, accept, ports, oneWay) => {
            if (to === key) return;
            const d = decided.get(to);
            if (d && d.final) return;
            if (accept) {
                if (!d) decided.set(to, { action: oneWay ? 'pass' : 'inspect', ports: ports ? ports.slice() : null, final: !ports });
                else if (!ports) { d.ports = null; d.final = true; }
                else if (d.ports) ports.forEach((p) => { if (!d.ports.includes(p)) d.ports.push(p); });
            } else if (!ports) {
                if (d) d.final = true;
                else decided.set(to, { action: 'drop', ports: null, final: true });
            }
        };
        if (antiLockout === key) decide('self', true, lockPorts.map((p) => `tcp/${p}`), false);
        (fromGroups.get(key) || []).concat(own.get(key) || []).forEach((r) => {
            const ty = lc(txt(r, 'type'));
            if (ty !== 'pass' && ty !== 'block' && ty !== 'reject') return;
            const src = side(one(r, 'source'), false);
            const dst = side(one(r, 'destination'), true);
            if (!src || !src.includes(key) || txt(one(r, 'source'), 'port') || !dst || txt(r, 'sched') || txt(r, 'icmptype')) { skipped++; return; }
            const proto = lc(txt(r, 'protocol'));
            const port = txt(one(r, 'destination'), 'port');
            let ports = null;
            if (proto && proto !== 'any') {
                // One protocol, every port, or a port this cannot read: narrower than a zone rule.
                if (!/^(tcp|udp|tcp\/udp)$/.test(proto) || !port || !asPort(port) || ty !== 'pass') { skipped++; return; }
                ports = [proto === 'tcp/udp' ? port : `${proto}/${port}`];
            }
            dst.forEach((to) => decide(to, ty === 'pass', ports, lc(txt(r, 'statetype')) === 'none'));
        });
        // The default deny: the firewall itself too (Topo lets a zone reach
        // its firewall when no rule says otherwise).
        if (!decided.has('self')) decided.set('self', { action: 'drop', ports: null });
        decided.forEach((d, to) => {
            const rule = { to, action: d.action };
            if (d.ports && d.action !== 'drop') rule.ports = d.ports.join(', ');
            z.rules.push(rule);
        });
    });
    if (zones.size) (b.zoneSpecs || (b.zoneSpecs = [])).push({ device: dev.id, zones: [...zones.values()] });
    if (aliases.size) (b.addressGroups || (b.addressGroups = { groups: [], rules: [] })) && (b.addressGroups.groups.push(...aliases.values()), b.addressGroups.rules.push(...listRules));
    if (skipped) notes.push(C.issue('zone-rules-skipped', { file: f.name }, { n: skipped }));
    if (floating) notes.push(C.issue('zone-floating-skipped', { file: f.name }, { n: floating }));
    if (notRead.length) notes.push(C.issue('sections-not-read', { file: f.name }, { list: notRead.slice(0, 12).join(', ') + (notRead.length > 12 ? '…' : '') }));
}

function parse(files) {
    const b = C.builder();
    const warnings = [], notes = [];
    const counters = { secrets: 0, disabled: 0, leases: 0 };
    files.forEach((f) => parseOne(b, f, warnings, notes, counters));
    if (counters.disabled) notes.push(C.issue('iface-disabled', null, { n: counters.disabled }));
    b.stats.secrets += counters.secrets;
    b.notes(notes);
    const doc = b.finish();
    if (b.addressGroups) {
        const al = C.addressLists(b.addressGroups.groups, b.addressGroups.rules);
        if (al.lists.length) doc.lists = al.lists;
    }
    const zones = C.zones(b.zoneSpecs);
    if (zones.length) doc.zones = zones;
    return { doc, warnings, notes, name: files.length === 1 && doc.nodes[0] ? doc.nodes[0].name : '', parts: b.partList(), counts: { leases: counters.leases } };
}

const importer = { id: 'pfsense', label: 'pfSense / OPNsense config.xml', family: 'pfsense', multi: true, detect, parse };
if (window.TopoImporters) TopoImporters.register(importer);
window.TopoImportPfsense = { importer, isSecretTag };
})();

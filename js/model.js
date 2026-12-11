// The engine: interfaces/ports, link geometry, L2 analysis, parsing.
// No DOM.
// Load order: state -> model -> data -> diagnostics -> ui -> app

const GRID_SNAP = 20;

// The open read-only lookup pass, or null. See withLookupPass() below.
let lookupPass = null;
const NO_LINKS = Object.freeze([]);

// Virtual endpoints (VM/container) get the bridged/host attachment on their links.
const isVirtualType = (t) => t === 'vm' || t === 'container';

// Architecture Helpers — routing family now includes the L3 derivatives.
// Two questions about a switch or an access point, kept apart (docs/BACKLOG.md
// landing order step 6). isL2Forwarder: does it carry frames between its
// ports? A switch or AP always does, whatever its address: a management
// address only makes it a host on that subnet as well. isDumbDevice: does it
// have no address of its own (an "L2 backplane")? The reachability walk, the
// broadcast segment and the trace port's transit rule ask the first; the
// gateway, DNS, interface and multi-homing checks, the trace count, the map's
// address labels and the L2 loop check (a managed switch is where STP runs)
// ask the second.
const isL2Forwarder = (node) => !!node && ['switch', 'ap'].includes(node.type);
const isDumbDevice = (node) => isL2Forwarder(node) && getValidIps(node).length === 0;
const isRoutingDevice = (type) => ['router', 'firewall', 'cloud', 'loadbalancer', 'vpn', 'l3switch', 'edge'].includes(type);

// ---- Interface / port binding model ----
// A link binds to a specific interface on each end (link.sourceIface /
// link.targetIface hold interface ids). Both are optional: diagrams saved
// before this existed load as unbound and get auto-bound on load.

// Switch/AP faceplates are implicit: a 24-port switch stores `portCount: 24`,
// not 24 interface objects, so the shared URL hash stays small. A port only
// materializes into node.interfaces once it gets a name or an IP (a mgmt VLAN).
//
// Two kinds of count, and they behave differently when one more cable arrives:
//   - Explicit (node.portCount is a number: typed into the faceplate field, or
//     stored by a template or an older build). It describes real hardware, so
//     it is never grown behind the user's back. A 33rd cable on a 32-port
//     switch is still accepted, because Topo documents networks as they are,
//     and it lands on a port past the faceplate, which evaluatePorts() reports
//     as a finding.
//   - Implicit (no portCount: a switch dropped from the palette). Nobody has
//     said how big it is yet, so it is the default size or as many ports as
//     are in use, whichever is larger. It grows by being plugged into, and
//     stores nothing, so it stays implicit and keeps growing.
// Growing used to store the grown number, which turned an implicit count into
// an explicit one and made every count silently elastic.
const DEFAULT_PORT_COUNT = { switch: 8, ap: 1 };
const hasPortGrid = (node) => !!node && (node.type === 'switch' || node.type === 'ap');
// Whether an interface is a physical socket that takes one cable: a switch or
// AP faceplate port, or a NIC on a device that does not route. A router's L3
// interface is a subnet gateway, and diagrams routinely hang several hosts off
// one (the switch is simply not drawn, as autoPickIface reads it), so two
// cables there are shorthand, not a fault. The cabling check (js/diagnostics.js)
// and the rack view's and the report's port rings (rackPortsOf's `doubled`)
// ask this one question, so a port is never ringed red where Findings is clean.
const isSocketPort = (node, ifaceId) => hasPortGrid(node) ? /^p\d+$/.test(ifaceId) : !isRoutingDevice(node && node.type);
// A count is a whole number of sockets, and no switch has more than a few
// hundred: the cap is the CSV importer's (js/csv.js), not the faceplate
// field's 96, so a stack documented from a sheet still loads. Without it a
// file or shared link holding "portCount": 1e9 hung the tab on its first
// render, because getInterfaces() and faceplatePortIds() walk every port.
// Anything else (negative, fractional, a string) is no count, so the switch
// falls back to its implicit size.
const PORT_COUNT_MAX = 4096;
const asPortCount = (v) => (Number.isInteger(v) && v >= 0 && v <= PORT_COUNT_MAX ? v : undefined);
// Asked of the value itself, not only trusted from the loader: a count that
// slipped in some other way still cannot make the loops below run away.
const hasExplicitPortCount = (node) => asPortCount(node?.portCount) !== undefined;
const portCountOf = (node) => hasExplicitPortCount(node) ? node.portCount
    : Math.max(DEFAULT_PORT_COUNT[node?.type] ?? 0, hasPortGrid(node) ? highestPortInUse(node) : 0);

// The highest faceplate port anything sits on: a cable bound to pN, or a port
// materialized into node.interfaces because it was given a name or an address.
//
// Capped at PORT_COUNT_MAX like an explicit count, since this is what the
// faceplate grows to when there is none: the ids are raw text on load, so a
// file or link naming "p1000000000" would otherwise hang getInterfaces() just
// as "portCount": 1e9 did. A port past the cap is not lost; getInterfaces()
// lists it after the faceplate with the other extras.
// links: a document's own cables instead of the open one's (uplinkOf on a
// back-up or a copy).
function highestPortInUse(node, links) {
    let max = 0;
    const take = (id) => {
        const m = PORT_ID_RE.exec(id || '');
        if (m && Number(m[1]) <= PORT_COUNT_MAX) max = Math.max(max, Number(m[1]));
    };
    (node.interfaces || []).forEach((i) => take(i.id));
    (links || (lookupPass ? linksAtNode(node.id) : (state.links || []))).forEach((l) => {
        if (l.source === node.id) take(l.sourceIface);
        if (l.target === node.id) take(l.targetIface);
    });
    return max;
}

// Wirelessness is a property of the interface, not the node: an AP uplinks to a
// switch by cable and serves clients by radio. Names follow the kernel's
// conventions — wl* covers wlan0/wlp1s0/wlo1, plus the older ath*/ra*.
const WIRELESS_NAME_RE = /^(wl|wifi|wi-fi|ath|ra\d)/i;
// Default wired names only: a deliberately named interface is left alone.
const WIRED_DEFAULT_RE = /^(eth|eno|enp|ens|enx|em|igb|ix|bge|re)\d/i;

// Explicit flag wins, else infer from the name — the same tri-state as a
// network's drawZone.
const ifaceIsWireless = (iface) => !iface ? false
    : (iface.wireless !== undefined ? !!iface.wireless : WIRELESS_NAME_RE.test(iface.name || ''));

// Date.now() alone collides when a node + link + iface are created in one tick.
// The clock and the counter alone collide across PCs: the counter starts at 0
// on every page load, so two PCs minting in the same millisecond make the same
// id. Four random base-36 characters follow (docs/SCOPE.md D152.3, D178); ids
// are opaque strings, so the format does not change.
let idSeq = 0;
let _idClock = null;    // set by withFixedIds: a fixed clock instead of Date.now()
const ID_RANDOM_SPAN = 36 ** 4;
const idRandom = () => (crypto.getRandomValues(new Uint32Array(1))[0] % ID_RANDOM_SPAN).toString(36).padStart(4, '0');
const nextId = (prefix) => (_idClock !== null
    ? `${prefix}_${_idClock.toString(36)}${(idSeq++).toString(36)}`
    : `${prefix}_${Date.now().toString(36)}${(idSeq++).toString(36)}${idRandom()}`);
// fn() with the ids it mints made the same way every time: a fixed clock and
// a sequence from 0, and no random part (the ids of before D178), the live
// sequence put back after. For comparing two
// documents through the serializer (canonicalDoc): a record with no id, or a
// repeated one, gets an id there, and two passes over the same document must
// give it the same one or the copy looks changed.
function withFixedIds(fn) {
    const seq = idSeq, clock = _idClock;
    idSeq = 0; _idClock = 0;
    try { return fn(); } finally { idSeq = seq; _idClock = clock; }
}
// For ids that must not collide across machines (a library card, a history
// entry), where a per-tab counter is not enough: 64 random bits, base 36.
const randomToken = () => Array.from(crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(36)).join('');

// Two records under one id (a merged or hand-edited file): every lookup finds
// the first, so the second could never be cabled, selected or edited. The
// first holder keeps the id and each later one gets an id of its own, which
// joins the ids seen so a record further on cannot take it too; the cables
// and references naming the id stay with the first. In place; returns items.
function keepIdsUnique(items, prefix) {
    const seen = new Set();
    items.forEach((x) => { if (seen.has(x.id)) x.id = nextId(prefix); seen.add(x.id); });
    return items;
}

// Every interface on a node: materialized ones, plus the implicit faceplate
// ports for switches/APs. Implicit entries are flagged so the editor knows
// they aren't in node.interfaces yet.
function getInterfaces(node) {
    if (!node) return [];
    const explicit = (node.interfaces || []).map((i) => ({ ...i, implicit: false }));
    if (!hasPortGrid(node)) return explicit;

    const byId = new Map(explicit.map((i) => [i.id, i]));
    const out = [];
    // Once, not in the loop condition: an implicit count scans every link
    // (highestPortInUse), and this runs for every ifaceOn() on every render.
    const total = portCountOf(node);
    for (let p = 1; p <= total; p++) {
        const id = `p${p}`;
        // A port materialized with no name of its own (or its bare number)
        // still answers to the switch's naming scheme (portNameOf).
        const own = byId.get(id);
        out.push(own ? (own.name && own.name !== String(p) ? own : { ...own, name: portNameOf(node, p) })
            : { id, name: portNameOf(node, p), ip: '', implicit: true });
        byId.delete(id);
    }
    byId.forEach((i) => out.push(i)); // extras (mgmt VLAN) sit after the faceplate
    return out;
}

function ifaceOn(node, ifaceId) { return getInterfaces(node).find((i) => i.id === ifaceId) || null; }
// A cable past an explicit faceplate (port overflow) sits on a pN that
// getInterfaces() does not list; it is still a numbered socket, so it reads
// "33" like every other port rather than leaking its id "p33".
function ifaceLabel(node, ifaceId) {
    const own = ifaceOn(node, ifaceId)?.name;
    if (own) return own;
    const port = hasPortGrid(node) && /^p(\d+)$/.exec(ifaceId || '');
    return port ? portNameOf(node, Number(port[1])) : ifaceId || '—';
}

// ---- Port names, labels and access VLANs (plan section 4, document v6) ----
// A port is stored by its position, pN, and that never changes: a cable
// names p12 whatever the box calls it. What the box calls it is the scheme,
// node.portScheme { prefix, start }: "Gi1/0/" from 1 reads p12 as Gi1/0/12,
// "ge-0/0/" from 0 reads it as ge-0/0/11. No scheme reads as the bare number,
// as every port did before. Only the name changes, so a switch renamed this
// way keeps every cable on the port it was on.
//
// What is written on or about one port is node.portAttrs, sparse, keyed by
// pN: { label, vlan, tagged, poe }. The label is the jack or the desk at the
// other end of the run ("Reception 2", "PP-A:12"). vlan is the port's
// untagged VLAN: an access port's VLAN and a trunk's native VLAN are the same
// fact, so the key kept its name when trunks came in (document v16,
// docs/BACKLOG.md feature 4). tagged is the VLANs it carries tagged, as one
// canonical text ("10,20,30-39", or "all": vlanListText below), and a port
// with tagged VLANs is a trunk; there is no mode field. poe is what the port
// can give a powered device: a standard's key ('af', 'at', 'bt3', 'bt4':
// POE_CLASSES) or a number of watts at the switch. A port nobody said
// anything about has no entry, so a 48-port switch with three labels carries
// three. The checks read them (vlanFindings and poeFindings in
// js/diagnostics.js, on vlanPath below), and a port or a NIC with no VLAN
// recorded carries every VLAN (portVlans, endCarries), so a file that never said
// anything about VLANs reads as it always did.
const PORT_ID_RE = /^p([1-9]\d{0,3})$/;
const PORT_PREFIX_MAX = 32;
// One line, control characters out: it is printed on a report and a label.
const portText = (v) => asText(v).replace(/[\u0000-\u001f\u007f]+/g, ' ');
// A prefix may not end in a digit. The name is prefix + number, so "Port 0"
// counted from 1 would print "Port 01", and that text reads back as "Port "
// counted from 1: devices.csv's first_port would not survive its own round
// trip, and nothing can tell the two apart. Where a box really names its
// ports with a padded number, the scheme cannot say so (README, "Ports").
const portPrefixOk = (prefix) => !/\d$/.test(String(prefix == null ? '' : prefix));
function normalizePortScheme(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const prefix = portText(v.prefix).replace(/^\s+/, '').slice(0, PORT_PREFIX_MAX);
    // Only a hand-edited file gets here with one (both editors refuse it):
    // the scheme is dropped rather than guessed at, so the ports read by
    // their numbers, and the page says nothing it cannot write back.
    if (!portPrefixOk(prefix)) return undefined;
    const n = typeof v.start === 'string' && /^\s*\d+\s*$/.test(v.start) ? Number(v.start) : v.start;
    const start = Number.isInteger(n) && n >= 0 && n <= 9999 ? n : 1;
    // The default scheme is no scheme: nothing to store.
    return prefix || start !== 1 ? { prefix, start } : undefined;
}
function normalizePortAttrs(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const out = {};
    Object.keys(v).filter((k) => PORT_ID_RE.test(k)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).forEach((k) => {
        const a = v[k];
        if (!a || typeof a !== 'object' || Array.isArray(a)) return;
        const rec = {};
        const label = portText(a.label).trim().slice(0, 64);
        if (label) rec.label = label;
        const vlan = asVlan(a.vlan);
        if (vlan !== undefined) rec.vlan = vlan;
        const tagged = asVlanList(a.tagged);
        if (tagged !== undefined) rec.tagged = tagged;
        const poe = asPortPoe(a.poe);
        if (poe !== undefined) rec.poe = poe;
        // A provider's part only: a cable left out of it uses the port
        // (js/providerpart.js, D364). Never in the client's network.
        if (a.partUsed === true) rec.partUsed = true;
        if (Object.keys(rec).length) out[k] = rec;
    });
    return Object.keys(out).length ? out : undefined;
}
// Port n (its 1-based position) as the box names it.
function portNameOf(node, n) {
    const s = node && node.portScheme;
    if (!s || typeof s !== 'object') return String(n);
    const start = Number.isInteger(s.start) ? s.start : 1;
    return (typeof s.prefix === 'string' ? s.prefix : '') + String(start + n - 1);
}
// What is written about one port: { label: '', vlan: null, tagged: null,
// poe: null } when nothing is. vlan is the untagged VLAN, tagged the
// canonical text of the tagged ones, poe a POE_CLASSES key or watts.
function portAttrOf(node, portId) {
    const own = node && node.portAttrs && PORT_ID_RE.test(portId || '') && Object.prototype.hasOwnProperty.call(node.portAttrs, portId);
    const a = own ? node.portAttrs[portId] : null;
    const vlan = a ? asVlan(a.vlan) : undefined;
    const tagged = a ? asVlanList(a.tagged) : undefined;
    const poe = a ? asPortPoe(a.poe) : undefined;
    return { label: a && typeof a.label === 'string' ? a.label : '', vlan: vlan === undefined ? null : vlan,
        tagged: tagged === undefined ? null : tagged, poe: poe === undefined ? null : poe };
}
// A port a cable left out of a provider's part uses (D364): in use, though
// no cable here lands on it.
const portUsedAway = (node, portId) => !!(node && node.portAttrs && PORT_ID_RE.test(portId || '')
    && Object.prototype.hasOwnProperty.call(node.portAttrs, portId) && node.portAttrs[portId] && node.portAttrs[portId].partUsed === true);
// Whether anything is written about the port: the faceplate's dot, its
// list's count and the report's free-port rows read this.
const hasPortAttrs = (node, portId) => { const a = portAttrOf(node, portId); return !!a.label || a.vlan !== null || a.tagged !== null || a.poe !== null; };
// Sets (or, with a blank value, clears) one fact of one port; the entry, and
// then the whole map, go when they end up saying nothing.
const PORT_ATTR_KEYS = ['label', 'vlan', 'tagged', 'poe'];
function setPortAttr(node, portId, key, value) {
    if (!node || !PORT_ID_RE.test(portId || '') || !PORT_ATTR_KEYS.includes(key)) return node;
    const next = Object.assign({}, node.portAttrs || {});
    next[portId] = Object.assign({}, next[portId] || {}, { [key]: value });
    const norm = normalizePortAttrs(next);
    if (norm) node.portAttrs = norm; else delete node.portAttrs;
    return node;
}
// The port a person or a sheet names: the scheme's name ("Gi1/0/12"), a bare
// number ("12") or a plain "port 12", counted from the scheme's first number.
// -> 'pN' | null.
//
// Once a box has a prefix, whatever stands before the number has to be that
// prefix (or a plain word for "port"). Reading only the trailing number would
// put a stacked switch's "Gi2/0/5" on this member's Gi1/0/5 without a word;
// refusing it lets the sheet's review say so. A box with no prefix reads any
// name by its number, as it always did ("Gi1/0/12" is port 12).
const PORT_WORD_RE = /^(?:ports?|p|puerto|porta|порт|ポート)?\s*[#.:-]?$/i;
const portTextKey = (v) => String(v || '').replace(/\s+/g, '').toLowerCase();
function portIdByText(node, text) {
    const v = String(text == null ? '' : text).trim();
    if (!v || !hasPortGrid(node)) return null;
    const m = /(\d+)\s*$/.exec(v);
    if (!m) return null;
    const s = node.portScheme;
    const start = s && Number.isInteger(s.start) ? s.start : 1;
    const prefix = s && typeof s.prefix === 'string' ? s.prefix : '';
    const rest = v.slice(0, m.index).trim();
    if (prefix.trim() && rest && !PORT_WORD_RE.test(rest) && portTextKey(rest) !== portTextKey(prefix)) return null;
    const n = Number(m[1]) - start + 1;
    return Number.isInteger(n) && n >= 1 && n <= 9999 ? 'p' + n : null;
}
// Every faceplate port worth listing, in port order: the faceplate itself,
// then any port past it that a cable sits on or that something is written
// about (a count lowered under a labelled port keeps the label in view).
function faceplatePortIds(node) {
    if (!hasPortGrid(node)) return [];
    const total = portCountOf(node);
    const extra = new Set();
    const take = (id) => { const m = PORT_ID_RE.exec(id || ''); if (m && Number(m[1]) > total) extra.add(Number(m[1])); };
    linksAtNode(node.id).forEach((l) => take(ifaceIdOn(l, node.id)));
    Object.keys(node.portAttrs || {}).forEach(take);
    const out = [];
    for (let p = 1; p <= total; p++) out.push('p' + p);
    [...extra].sort((a, b) => a - b).forEach((p) => out.push('p' + p));
    return out;
}

// Give a node somewhere to plug a link in. opts.wireless yields a radio, since a
// Wi-Fi association cannot land on a socket. Otherwise opts.grow gains a switch a
// faceplate port, and everything else gains an addressed NIC — a switch's
// management VLAN is a NIC, not a port.
//
// On a switch the port handed back is the next one past everything in use. An
// explicit count is only raised when opts.user says a person asked for the port
// ("+ Port"); auto-binding a cable never raises it (see DEFAULT_PORT_COUNT).
function createIfaceFor(node, opts = {}) {
    node.interfaces = node.interfaces || [];
    const taken = new Set(node.interfaces.map((i) => i.name));
    const nextName = (stem) => { let n = 0; while (taken.has(`${stem}${n}`)) n++; return `${stem}${n}`; };

    if (opts.wireless) {
        const radio = { id: nextId('i'), name: nextName('wlan'), ip: '' };
        node.interfaces.push(radio);
        if (lookupPass) lookupPass.ifx.delete(node);
        return radio;
    }
    if (opts.grow && hasPortGrid(node)) {
        const next = Math.max(portCountOf(node), highestPortInUse(node)) + 1;
        if (hasExplicitPortCount(node) && opts.user && next <= PORT_COUNT_MAX) node.portCount = next;
        return { id: `p${next}`, name: portNameOf(node, next), ip: '', implicit: true };
    }
    const iface = { id: nextId('i'), name: nextName('eth'), ip: '', mac: '' };
    node.interfaces.push(iface);
    if (lookupPass) lookupPass.ifx.delete(node);
    return iface;
}

// ---- MAC addresses ----
// Topo has always TALKED about MACs — the flapping diagnostic, the bond's "one
// MAC, one address" — while inferring all of it from IP co-location. An
// interface can now hold the real address, which makes two things checkable
// that inference never could: who the vendor is, and whether the same address
// appears twice on the drawing.
//
// normMac is the one reader every MAC goes through: twelve hex digits, upper
// case, or fewer when the value is not an address. macOS and the BSDs drop an
// octet's leading zero ('0:1b:2c:3d:4e:5f'), so a value split by one
// consistent separator has each group padded first; the Seen import always
// read it that way, and the CSV, the table and the field check refused it.
// Mixed separators are not padded: '0:1b-2c...' is no format anything prints.
function normMac(v) {
    const s = String(v || '').trim();
    if (/^[0-9a-f]{1,2}([:-])[0-9a-f]{1,2}(?:\1[0-9a-f]{1,2}){4}$/i.test(s)) {
        return s.split(/[:-]/).map((p) => p.padStart(2, '0')).join('').toUpperCase();
    }
    return s.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
}
const hasMac = (iface) => normMac(iface && iface.mac).length === 12;
// The colon form every view shows, or the value as typed when it is not an
// address (a half-typed MAC stays what the person wrote).
function fmtColonSafe(v) {
    const hex = normMac(v);
    return hex.length === 12 ? hex.match(/.{2}/g).join(':') : String(v || '');
}
// The two bits of the first octet that say what kind of address this is:
// I/G (a group, i.e. broadcast or multicast) and U/L (locally administered,
// i.e. randomised or hand-set). A value that is not hex reads as neither.
const macFirstOctet = (v) => parseInt(normMac(v).slice(0, 2), 16);
const macIsGroup = (v) => !!(macFirstOctet(v) & 0x01);
const macIsLocal = (v) => !!(macFirstOctet(v) & 0x02);
// A word written as a MAC in one of the formats devices print: six pairs with
// one optional separator, or Cisco's three dotted quads. Stricter than
// normMac's length, which any word with twelve hex digits in it passes.
function macShaped(s) {
    const v = String(s == null ? '' : s).trim();
    return /^[0-9a-f]{2}([:\-.]?[0-9a-f]{2}){5}$|^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(v);
}

// Every (node, iface) holding a given address. A duplicate is a fact about the
// whole map, not about either interface, so this is keyed across all nodes.
function macIndex(nodes) {
    const seen = new Map();
    (nodes || []).forEach((n) => (n.interfaces || []).forEach((i) => {
        if (!hasMac(i)) return;
        const k = normMac(i.mac);
        if (!seen.has(k)) seen.set(k, []);
        seen.get(k).push({ node: n, iface: i });
    }));
    return seen;
}
// Broadcast and multicast addresses are SUPPOSED to repeat — an interface
// configured with one is its own error, reported separately, and counting it as
// a duplicate would bury the real ones.
function duplicateMacs(nodes) {
    const out = [];
    macIndex(nodes).forEach((holders, hex) => {
        if (holders.length < 2) return;
        if (macIsGroup(hex)) return;
        out.push({ hex, holders });
    });
    return out;
}

// ---- Bonds ----
// A bond is a virtual interface that owns member NICs. The bond carries the
// address; its members carry none. Cables still plug into the members, because
// a bond has no socket to plug into — which is the whole point of the shape:
// two cables, two NICs, one MAC and one IP, so nothing has cause to ARP twice.
// That is why bonding cures the flapping that evaluateMultiHoming reports.
const BOND_MODES = {
    'active-backup': 'Active-Backup',   // one link carries traffic, the other waits — works to two switches
    '802.3ad': 'LACP (802.3ad)'         // both links carry traffic — needs one switch, or MLAG/stacking
};
const isBond = (iface) => !!(iface && iface.bond);
const bondOf = (node, ifaceId) =>
    (node?.interfaces || []).find((i) => isBond(i) && (i.bond.members || []).includes(ifaceId)) || null;
const isBondMember = (node, ifaceId) => !!bondOf(node, ifaceId);
const bondMembers = (node, bond) => (bond?.bond?.members || []).map((id) => ifaceOn(node, id)).filter(Boolean);
// The interface whose address applies to a cable landing here: a member defers
// to its bond, everything else speaks for itself.
const l3IfaceFor = (node, ifaceId) => bondOf(node, ifaceId) || ifaceOn(node, ifaceId);

// The NICs createBond() would fold together: every free wired one.
const bondCandidates = (node) => getInterfaces(node).filter(
    (i) => !i.implicit && !isBond(i) && !isBondMember(node, i.id) && !ifaceIsWireless(i));
// One entry per distinct address the candidates carry, with the NICs that
// carry it: [{ ip, names }]. Two spellings of one address are one entry, and
// text that does not parse is an entry of its own, because it is still what
// somebody typed and clearing it would lose it just the same.
function bondAddresses(node) {
    const byKey = new Map();
    bondCandidates(node).forEach((i) => {
        const text = String(i.ip || '').trim();
        if (!text) return;
        const p = parseValidCIDR(text);
        const key = p ? `${p.ip.toString()}/${p.prefix}` : text;
        const had = byKey.get(key);
        if (had) had.names.push(i.name || i.id);
        else byKey.set(key, { ip: text, names: [i.name || i.id] });
    });
    return [...byKey.values()];
}

// Fold every free wired NIC on `node` into one bond. This is the remedy the
// MAC-flapping diagnostic names, so it has to move the address off the members
// and onto the bond — leaving it behind is the misconfiguration, not the fix.
//
// A bond holds one address, and an interface here holds one too, so when the
// members carry two different ones (a NAS with .10 and .11) one of them has to
// go. That used to be decided silently, the first one kept and the rest
// cleared. Now the caller says which with opts.keep (the address text), and
// without it the bond is refused: the sidebar asks the person (bondAddresses()
// lists the choice), since only they know which one the clients point at.
function createBond(node, opts = {}) {
    if (!node) return null;
    const candidates = bondCandidates(node);
    if (candidates.length < 2) return null;

    const addresses = bondAddresses(node);
    let kept = addresses.length === 1 ? addresses[0].ip : '';
    if (addresses.length > 1) {
        const want = String(opts.keep == null ? '' : opts.keep).trim();
        const chosen = addresses.find((a) => a.ip === want);
        if (!chosen) return null;
        kept = chosen.ip;
    }
    const bond = {
        id: nextId('b'),
        name: opts.name || `bond${(node.interfaces || []).filter(isBond).length}`,
        ip: kept,
        bond: { mode: opts.mode || 'active-backup', members: candidates.map((i) => i.id) }
    };
    candidates.forEach((i) => {
        const real = (node.interfaces || []).find((x) => x.id === i.id);
        if (real) real.ip = '';
    });
    node.interfaces.push(bond);
    return bond;
}

// Dissolve a bond, handing its address back to the first member so the node does
// not silently lose its L3 identity. If the bond has already been emptied, fall
// back to any plain NIC rather than bin the address: losing a node's only
// address is the one outcome this function exists to prevent, so it should not
// depend on the caller unlisting members in the right order.
function removeBond(node, bondId) {
    const bond = (node?.interfaces || []).find((i) => i.id === bondId && isBond(i));
    if (!bond) return false;
    const heir = bondMembers(node, bond)[0]
        || getInterfaces(node).find((i) => !isBond(i) && !i.implicit && !parseValidCIDR(i.ip));
    if (heir) {
        const real = node.interfaces.find((x) => x.id === heir.id);
        if (real) real.ip = bond.ip || '';
    }
    node.interfaces = node.interfaces.filter((i) => i.id !== bondId);
    return true;
}

// Deleting a NIC takes its cables with it: a cable into a socket that no longer
// exists is not a cable. Node deletion already drops attached links this way.
// Without it the link keeps a dangling interface id, and the node badges red
// over a NIC the sidebar can no longer show you.
function deleteIface(node, ifaceId) {
    if (!node) return;
    const bond = bondOf(node, ifaceId);
    if (bond) {
        bond.bond.members = (bond.bond.members || []).filter((id) => id !== ifaceId);
        if (!bond.bond.members.length) removeBond(node, bond.id);
    }
    state.links = state.links.filter((l) => !(
        (l.source === node.id && l.sourceIface === ifaceId) ||
        (l.target === node.id && l.targetIface === ifaceId)));
    node.interfaces = (node.interfaces || []).filter((i) => i.id !== ifaceId);
}

// Which interface a link lands on at a given node.
const ifaceKeyFor = (link, nodeId) => (link.source === nodeId ? 'sourceIface' : 'targetIface');
const ifaceIdOn = (link, nodeId) => link[ifaceKeyFor(link, nodeId)] || null;

// What an unlabelled link touching an AP most likely is. An AP uplinks to
// infrastructure by cable (often PoE) and serves endpoints by radio; two APs
// are a mesh backhaul.
function apMediumGuess(src, tgt) {
    const ap = src.type === 'ap' ? src : tgt.type === 'ap' ? tgt : null;
    if (!ap) return 'utp';
    const other = ap === src ? tgt : src;
    if (other.type === 'ap') return 'wireless';
    if (other.type === 'switch' || isRoutingDevice(other.type)) return 'utp';
    return 'wireless';
}

// Cheap lookup that skips implicit faceplate ports — they are never radios.
// Inside a lookup pass, indexed once per node of the document (inLookupDoc):
// every cable's medium asks it, and a node with a NIC per cable made that a
// walk per cable per cable.
// createIfaceFor() drops the index of a node it adds to.
const explicitIface = (node, ifaceId) => {
    if (!node) return null;
    if (lookupPass && inLookupDoc(node)) {
        let ix = lookupPass.ifx.get(node);
        if (!ix) {
            ix = new Map();
            (node.interfaces || []).forEach((i) => { if (!ix.has(i.id)) ix.set(i.id, i); });   // find() returns the first
            lookupPass.ifx.set(node, ix);
        }
        return ix.get(ifaceId) || null;
    }
    return (node.interfaces || []).find((i) => i.id === ifaceId) || null;
};

function effectiveMedium(link, src, tgt) {
    if (link.medium) return link.medium;
    src = src || getNode(link.source);
    tgt = tgt || getNode(link.target);
    if (!src || !tgt) return 'utp';
    // A link landing on a radio is wireless whatever the node types suggest.
    if (ifaceIsWireless(explicitIface(src, link.sourceIface)) || ifaceIsWireless(explicitIface(tgt, link.targetIface))) return 'wireless';
    return apMediumGuess(src, tgt);
}

// A cable owns its port; a radio, a tunnel and a bridge do not.
function isExclusiveLink(link) {
    const medium = effectiveMedium(link);
    if (medium === 'wireless' || isOffNetMedium(medium)) return false;
    return link.attachment !== 'bridged';
}

// In a pass the indexed list itself, not a copy: callers filter and iterate
// it, none of them changes it.
const linksAtNode = (nodeId) => lookupPass ? (lookupPass.at.get(nodeId) || NO_LINKS)
    : state.links.filter((l) => l.source === nodeId || l.target === nodeId);
const linkOnIface = (nodeId, ifaceId) => linksAtNode(nodeId).find((l) => ifaceIdOn(l, nodeId) === ifaceId) || null;

// Names in the order a person reads them: "SW 2" before "SW 10", any case.
const naturalCompare = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });

// Where a device is patched in: of its links onto a faceplate (a switch or an
// AP, hasPortGrid), the one onto the lowest-named such peer by naturalCompare,
// then onto the lowest port there (a pN; a link on no numbered port comes
// after every numbered one). Two peers whose names compare equal but are not
// the same text keep the first met, in the order of the links. The devices
// sheet's switch/port columns (csvUplink, js/csv.js) and the bulk panel's
// "by switch port" order (patchPoint, js/bulk.js) both read it, so they
// cannot disagree.
// opts:
//   skipNoPort: pass over a wired link with no port picked at the peer (the
//     rack view's "no port" spot); a radio's association has no port at the
//     AP by nature and still counts (the devices sheet, csvUplink forSheet);
//   nameOrId: compare peers by name, else id, so unnamed switches still sort
//     apart (patchPoint); without it by name alone (csvUplink);
//   links, nodes: a document's own lists instead of the open one's (state),
//     nodes as an array or a Map by id, so it works on a back-up or a copy.
//     Either one alone still reads no state: the other counts as empty. In
//     this form nothing of the open document is read, whatever ids it shares.
// Returns { peer, link, portId, label, own } or null: peer the node, link the
// cable, portId its end at the peer (a pN, or null), label that port's name
// (ifaceLabel's answer; worked out only when read, as the bulk panel's sort
// asks for this on every comparison and never reads it), own the device's
// end (an interface id, or null).
function uplinkOf(node, opts = {}) {
    if (!node) return null;
    const inDoc = !!(opts.links || opts.nodes);
    const docLinks = opts.links || [], docNodes = opts.nodes || [];
    const nodeOf = !inDoc ? getNode
        : docNodes instanceof Map ? (id) => docNodes.get(id)
        : (id) => docNodes.find((n) => n.id === id);
    const at = inDoc ? docLinks.filter((l) => l.source === node.id || l.target === node.id) : linksAtNode(node.id);
    const key = (peer) => (opts.nameOrId ? peer.name || peer.id : peer.name);
    let best = null;
    at.forEach((l) => {
        const peerId = l.source === node.id ? l.target : l.source;
        const peer = nodeOf(peerId);
        if (!hasPortGrid(peer)) return;
        const portId = ifaceIdOn(l, peerId);
        // Both ends as this document has them: the device is the one passed
        // in, and effectiveMedium is never left to look either up in state.
        if (opts.skipNoPort && !portId && effectiveMedium(l, l.source === node.id ? node : peer, l.target === node.id ? node : peer) !== 'wireless') return;
        const m = /^p(\d+)$/.exec(portId || '');
        const here = { peer, link: l, portId, rank: m ? Number(m[1]) : Infinity, key: key(peer) };
        if (!best || naturalCompare(here.key, best.key) < 0 || (here.key === best.key && here.rank < best.rank)) best = here;
    });
    if (!best) return null;
    const { peer, link, portId } = best;
    let label;
    return {
        peer, link, portId,
        get label() {
            if (label === undefined) label = inDoc ? docPortLabel(peer, portId, docLinks) : ifaceLabel(peer, portId);
            return label;
        },
        own: ifaceIdOn(link, node.id) || null
    };
}
// ifaceLabel(peer, portId) for a faceplate peer of a document that is not
// the open one: the same answer, with the faceplate's size (getInterfaces,
// portCountOf) read from that document's own cables.
function docPortLabel(peer, portId, links) {
    let own = null;
    (peer.interfaces || []).forEach((i) => { if (i.id === portId) own = i; });   // getInterfaces keeps the last
    const m = /^p(\d+)$/.exec(portId || '');
    const n = m ? Number(m[1]) : 0;
    if (own && n >= 1 && portId === 'p' + n) {
        const total = hasExplicitPortCount(peer) ? peer.portCount : Math.max(DEFAULT_PORT_COUNT[peer.type] ?? 0, highestPortInUse(peer, links));
        // On the faceplate a bare number reads by the scheme; past it, as written.
        if (n <= total) return own.name && own.name !== String(n) ? own.name : portNameOf(peer, n);
    }
    if (own && own.name) return own.name;
    return m ? portNameOf(peer, n) : portId || '—';
}

function ifaceIsOccupied(nodeId, ifaceId, excludeLinkId) {
    return linksAtNode(nodeId).some((l) => l.id !== excludeLinkId && ifaceIdOn(l, nodeId) === ifaceId && isExclusiveLink(l));
}

// Pick the interface on `node` that should carry a link to `otherNode`.
//
// On a routing device, subnet agreement outranks availability: a router drawn
// with several hosts on one interface is shorthand for an unmodelled switch,
// and binding those cables to a free-but-wrong-subnet NIC would be a worse lie
// than sharing the right one. On a host, an interface is a physical socket, so
// a free NIC outranks the right subnet — a second cable means a second NIC.
function autoPickIface(node, otherNode, opts = {}) {
    // Kind comes first and is non-negotiable: a Wi-Fi association belongs on a
    // radio and a cable belongs on a socket, whatever the addressing says.
    const wantWireless = opts.medium === 'wireless';
    // A bond is not a socket: it has no faceplate, so a cable cannot land on it.
    // Its members are the real NICs, and they stay pickable.
    const interfaces = getInterfaces(node).filter((i) => !isBond(i) && ifaceIsWireless(i) === wantWireless);
    if (!interfaces.length) return createIfaceFor(node, { grow: true, wireless: wantWireless }).id;

    // ifaceIsOccupied() for every interface, read off the node's cables once:
    // asked per interface it walked every cable per interface, so a node
    // that gains a NIC per cable (a sheet hanging 1000 devices off one
    // custom box, js/csv.js) bound its cables in cubic time.
    const busy = new Set();
    linksAtNode(node.id).forEach((l) => { if (l.id !== opts.excludeLinkId && isExclusiveLink(l)) busy.add(ifaceIdOn(l, node.id)); });
    const isFree = (i) => !busy.has(i.id);
    const otherNets = new Set(getValidIps(otherNode).map((i) => i.networkStr));
    // l3IfaceFor() for each interface, from one walk of the bonds: asked per
    // interface it listed every interface per interface (the same cubic bind).
    const bondFor = new Map();
    (node.interfaces || []).forEach((b) => { if (isBond(b)) (b.bond.members || []).forEach((m) => { if (!bondFor.has(m)) bondFor.set(m, b); }); });
    const onOtherSubnet = (i) => {
        // A member holds no address of its own; ask the bond it answers to.
        const parsed = parseValidCIDR((bondFor.get(i.id) || i).ip);
        return parsed && otherNets.has(parsed.networkStr);
    };

    const matching = interfaces.filter(onOtherSubnet);
    const match = matching.find(isFree) || (isRoutingDevice(node.type) ? matching[0] : null);
    if (match) return match.id;

    const free = interfaces.filter(isFree);
    const bare = free.find((i) => !i.ip || !i.ip.trim());
    if (bare) return bare.id;
    if (free.length) return free[0].id;

    return createIfaceFor(node, { grow: true, wireless: wantWireless }).id;
}

// Bind both ends of a link, skipping ends that are already bound.
function bindLink(link) {
    const src = getNode(link.source), tgt = getNode(link.target);
    if (!src || !tgt) return link;
    const medium = effectiveMedium(link, src, tgt);
    if (isNonIpMedium(medium)) return link;   // no IP travels over it: it takes no port (v21, D441)
    if (!link.sourceIface) link.sourceIface = autoPickIface(src, tgt, { excludeLinkId: link.id, medium });
    if (!link.targetIface) link.targetIface = autoPickIface(tgt, src, { excludeLinkId: link.id, medium });
    return link;
}

// A single-NIC device associated to an AP by radio has a wireless NIC whatever
// the seed data called it. Rename rather than invent a second interface, so the
// address stays on the interface that actually carries the traffic. Only
// touches default kernel-style wired names, never one the user chose.
//
// This and autoBindLinks() below used to run on every load, every undo and
// every withDoc(), guessing from the document's shape each time — so a NIC the
// user had deliberately named eth0 on a radio link was renamed wlan0 again on
// the next reload. They are now the v1 -> v2 step of MIGRATIONS (end of this
// file), which runs once per old document, plus construction: a stamped block
// binds its own new cables (insertBlock, js/add.js), and `nodeIds` limits the rename to
// the nodes it just placed.
function reconcileWirelessNames(nodeIds) {
    state.nodes.forEach((node) => {
        if (nodeIds && !nodeIds.has(node.id)) return;
        if (hasPortGrid(node) || isRoutingDevice(node.type)) return;
        const interfaces = node.interfaces || [];
        if (interfaces.length !== 1) return;
        const only = interfaces[0];
        if (ifaceIsWireless(only) || !WIRED_DEFAULT_RE.test(only.name || '')) return;

        const links = linksAtNode(node.id);
        if (links.length !== 1 || effectiveMedium(links[0]) !== 'wireless') return;
        only.name = 'wlan0';
    });
}

// Bind every cable that names no interface — diagrams drawn before links
// carried interface refs. With `nodeIds`, only those nodes are renamed and only
// the cables touching them are bound.
function autoBindLinks(nodeIds) {
    reconcileWirelessNames(nodeIds);
    state.links.forEach((l) => { if (!nodeIds || nodeIds.has(l.source) || nodeIds.has(l.target)) bindLink(l); });
}

// ---- Link geometry ----
// Redundant cables between the same pair would stack into one invisible line,
// so parallel runs bow apart. Shared by the renderer and the drag handler so a
// bowed link keeps its shape while you move its endpoints.
const PARALLEL_BOW = 34;

// Trace-flow animation per medium; see the keyframes in <style>. FLOW_DASH mirrors
// each class's stroke-dasharray as an attribute: exported SVG/PNG carries no
// stylesheet, so without it a traced link rasterises as a plain solid line.
// v21 (D441) adds the kinds that carry no IP: Thread, Zigbee, Z-Wave and
// Bluetooth move as a radio link does, a serial line as a cable.
const FLOW_CLASS = { utp: 'flow-utp', fiber: 'flow-fiber', wireless: 'flow-wireless', powerline: 'flow-powerline', vpn: 'flow-vpn',
    thread: 'flow-wireless', zigbee: 'flow-wireless', zwave: 'flow-wireless', bluetooth: 'flow-wireless', serial: 'flow-utp' };
const FLOW_DASH = { utp: '7 5', fiber: '22 8', wireless: 'none', powerline: '9 3 2 3 2 3', vpn: '12 4 2 4',
    thread: 'none', zigbee: 'none', zwave: 'none', bluetooth: 'none', serial: '7 5' };
// The kinds of link no IP address travels over (document v21, D441).
const NONIP_MEDIA = ['thread', 'zigbee', 'zwave', 'bluetooth', 'serial'];
const isNonIpMedium = (m) => NONIP_MEDIA.includes(m);
// A link the network's own walks leave out: a VPN tunnel (it rides whatever
// is underneath) and a link that carries no IP (frames, VLANs, cabling and
// ports are not its business).
const isOffNetMedium = (m) => m === 'vpn' || isNonIpMedium(m);
// A device joined to the network only by links that carry no IP: a sensor on
// its hub, a console on a serial line. It has no address to ask for.
function isOffIpDevice(node) {
    if (!node) return false;
    const at = linksAtNode(node.id).filter((l) => l.source !== l.target);
    return at.length > 0 && at.every((l) => isNonIpMedium(l.medium)) && !getValidIps(node).length;
}
// A wireless link at rest is dashed 4 4; one on 6 GHz is a finer 2 3 of the
// same purple, so the band reads off the line itself (js/ui.js). Traced, every
// radio link drops its dash for the ))) arcs, as before.
const WIFI_6G_DASH = '2 3';

// One ")))" wave repeat, and its measured width in px (filled on first use).
const WAVE_UNIT = ')  ';
let waveAdvance = 0;

function linkGeometry(link) {
    const src = getNode(link.source), tgt = getNode(link.target);
    if (!src || !tgt) return null;

    const siblings = linkSiblings(link);
    const rank = siblings.indexOf(link.id);
    // Fan symmetrically around the straight path, so a lone link stays straight,
    // unless a device stands in its way (linkDetour): then the fan bows round it.
    // Both are worked out one way round for the pair (its lower id first) and
    // turned for a cable drawn the other way: measured off each cable's own
    // direction, two cables entered either way round fanned onto one curve.
    const way = src.id <= tgt.id ? 1 : -1;
    const fan = siblings.length > 1 ? (rank - (siblings.length - 1) / 2) * PARALLEL_BOW : 0;
    // A detour clears the whole fan: its middle bows past by half the fan's
    // spread, so the innermost cable clears too.
    const off = way > 0 ? linkDetour(src, tgt) : linkDetour(tgt, src);
    const detour = off ? off + Math.sign(off) * ((siblings.length - 1) / 2) * PARALLEL_BOW : 0;
    const bow = way * (fan + detour);

    const dx = tgt.x - src.x, dy = tgt.y - src.y;
    const len = Math.hypot(dx, dy) || 1;
    const ctrl = { x: (src.x + tgt.x) / 2 + (-dy / len) * bow, y: (src.y + tgt.y) / 2 + (dx / len) * bow };

    return {
        src, tgt, ctrl, bow,
        // With ctrl at the midpoint this reduces to the straight-line point,
        // so labels use one formula either way.
        pointAt: (t) => ({
            x: (1 - t) * (1 - t) * src.x + 2 * (1 - t) * t * ctrl.x + t * t * tgt.x,
            y: (1 - t) * (1 - t) * src.y + 2 * (1 - t) * t * ctrl.y + t * t * tgt.y
        })
    };
}

// ---- Cables round devices ----
// A straight cable drawn through a device it does not reach reads as if it
// plugged into it, and buries the device's name. linkDetour(src, tgt) is the
// bow (the same measure as PARALLEL_BOW: how far the curve's control point
// sits off the middle, along the left-hand normal of src -> tgt) that carries
// the run clear of every device in its way, on whichever side needs less;
// 0 when nothing is in the way. A device's footprint is its card and the
// name and address under it (DETOUR_BOX), with DETOUR_GAP to spare. Only
// devices drawn on the map count: one folded into a collapsed group or its
// host is not there to cross.
// A bow is at most DETOUR_MAX of the run's length and DETOUR_REACH px (the
// curve's middle then sits half that off the straight line): a long cable
// bowed by its length alone swung a wide arc round half the map, across far
// more than the one device it avoided, and read as some other cable.
const DETOUR_BOX = { x1: -34, y1: -30, x2: 34, y2: 52 }, DETOUR_GAP = 8, DETOUR_MAX = 0.7, DETOUR_REACH = 220;
function detourObstacles() {
    if (lookupPass && lookupPass.obstacles) return lookupPass.obstacles;
    const gv = typeof groupMapNow === 'function' ? groupMapNow() : null;
    const out = state.nodes.filter((n) => !(gv && (gv.hidden.has(n.id) || gv.guestHidden.has(n.id))));
    if (lookupPass) lookupPass.obstacles = out;
    return out;
}
function linkDetour(src, tgt) {
    const dx = tgt.x - src.x, dy = tgt.y - src.y, len = Math.hypot(dx, dy);
    if (len < 1) return 0;
    const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    const cap = Math.min(len * DETOUR_MAX, DETOUR_REACH);
    // Only a device whose footprint reaches across the run no further than
    // the largest bow can push its middle (cap / 2) can ever be hit, so one
    // whose footprint lies further from the run's box than that, plus the
    // footprint's own reach, is passed over before any projection: the same
    // answer, without the four-corner sum for every device per cable (a
    // redraw was cables × devices of it, most of a redraw at 400 devices).
    const fx = (DETOUR_BOX.x1 + DETOUR_BOX.x2) / 2, fy = (DETOUR_BOX.y1 + DETOUR_BOX.y2) / 2;
    const reach = cap / 2 + 2 * (Math.hypot((DETOUR_BOX.x2 - DETOUR_BOX.x1) / 2, (DETOUR_BOX.y2 - DETOUR_BOX.y1) / 2) + DETOUR_GAP);
    const bx0 = Math.min(src.x, tgt.x) - reach, bx1 = Math.max(src.x, tgt.x) + reach;
    const by0 = Math.min(src.y, tgt.y) - reach, by1 = Math.max(src.y, tgt.y) + reach;
    // Each device near the run: where along it (t, 0..1) and its footprint's
    // extent across it (lo..hi, signed along the normal).
    const near = [];
    const corners = [[DETOUR_BOX.x1, DETOUR_BOX.y1], [DETOUR_BOX.x2, DETOUR_BOX.y1], [DETOUR_BOX.x1, DETOUR_BOX.y2], [DETOUR_BOX.x2, DETOUR_BOX.y2]];
    const obstacles = detourObstacles();
    for (let k = 0; k < obstacles.length; k++) {
        const n = obstacles[k];
        const cx = n.x + fx, cy = n.y + fy;
        if (cx < bx0 || cx > bx1 || cy < by0 || cy > by1) continue;
        if (n === src || n === tgt || n.id === src.id || n.id === tgt.id) continue;
        let lo = Infinity, hi = -Infinity, a0 = Infinity, a1 = -Infinity;
        for (let c = 0; c < 4; c++) {
            const rx = n.x + corners[c][0] - src.x, ry = n.y + corners[c][1] - src.y;
            const along = rx * ux + ry * uy, across = rx * nx + ry * ny;
            if (along < a0) a0 = along;
            if (along > a1) a1 = along;
            if (across < lo) lo = across;
            if (across > hi) hi = across;
        }
        // Past either end, or tucked against one (a device stacked on an
        // end's own card): a bow cannot help there.
        if (a1 < 24 || a0 > len - 24) continue;
        const t = Math.min(0.85, Math.max(0.15, ((n.x - src.x) * ux + (n.y - src.y) * uy) / len));
        near.push({ t, lo: lo - DETOUR_GAP, hi: hi + DETOUR_GAP });
    }
    if (!near.length) return 0;
    const hits = (bow) => near.filter((o) => { const off = 2 * o.t * (1 - o.t) * bow; return off > o.lo && off < o.hi; });
    if (!hits(0).length) return 0;
    // Bow further one way until the run clears what it then crosses (a
    // device passed clear straight may be met on the bow), or it would bow
    // too far to read as this cable.
    const tryside = (sign) => {
        let bow = 0;
        for (let i = 0; i < 6; i += 1) {
            const now = hits(bow);
            if (!now.length) return { bow, left: 0 };
            const need = now.reduce((m, o) => {
                const k = 2 * o.t * (1 - o.t);
                return sign > 0 ? Math.max(m, o.hi / k) : Math.min(m, o.lo / k);
            }, bow);
            if (Math.abs(need) > cap) return { bow: sign * cap, left: hits(sign * cap).length };
            bow = need;
        }
        return { bow, left: hits(bow).length };
    };
    const a = tryside(1), b = tryside(-1);
    const best = a.left !== b.left ? (a.left < b.left ? a : b) : (Math.abs(a.bow) <= Math.abs(b.bow) ? a : b);
    // Still through a device whichever way, within the reach: straight, as
    // drawn before. A bent cable through a device is worse than a straight one.
    return best.left ? 0 : best.bow;
}

// The ids of every cable between the same two devices, either way round, in
// document order (their rank is their place in the fan). Asked for every
// cable on every redraw and every drag step: a scan of all cables each time
// made a redraw quadratic in cables. Inside a lookup pass the pairs are
// indexed once, on first use, so a pass that never draws pays nothing.
const pairKey = (a, b) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
function linkSiblings(link) {
    if (lookupPass) {
        if (!lookupPass.pairs) {
            const pairs = new Map();
            state.links.forEach((l) => {
                const k = pairKey(l.source, l.target);
                if (pairs.has(k)) pairs.get(k).push(l.id); else pairs.set(k, [l.id]);
            });
            lookupPass.pairs = pairs;
        }
        return lookupPass.pairs.get(pairKey(link.source, link.target)) || [link.id];
    }
    return state.links
        .filter((l) => (l.source === link.source && l.target === link.target) || (l.source === link.target && l.target === link.source))
        .map((l) => l.id);
}

function applyLinkGeometry(el, geo) {
    const d = `M ${geo.src.x} ${geo.src.y} Q ${geo.ctrl.x} ${geo.ctrl.y} ${geo.tgt.x} ${geo.tgt.y}`;
    el.setAttribute('d', d);
    // A traced cable's moving twin on the trace layer (drawTraceFlow, js/ui.js) follows a drag.
    const twin = el.id && el.id.startsWith('ui-link-') && typeof document !== 'undefined' ? document.getElementById('ui-flow-' + el.id.slice(8)) : null;
    if (twin) twin.setAttribute('d', d);
}

// ---- L2 topology analysis ----

// Broadcast domain reachable from a node by hopping switches/APs (managed
// or not: isL2Forwarder) and VM passthrough links. Mirrors getL2Domain() inside calculateReachability(),
// but callable from diagnostics.
function l2DomainOf(originId) {
    const nodes = new Set([originId]), queue = [originId], seen = new Set();
    while (queue.length) {
        const currentId = queue.shift();
        if (seen.has(currentId)) continue;
        seen.add(currentId);

        linksAtNode(currentId).forEach((link) => {
            if (isOffNetMedium(effectiveMedium(link))) return; // overlay, or no IP: not physical adjacency
            const nextNodeId = link.source === currentId ? link.target : link.source;
            const next = getNode(nextNodeId);
            if (!next) return;
            if (isL2Forwarder(next) || link.attachment === 'passthrough') {
                if (!nodes.has(nextNodeId)) { nodes.add(nextNodeId); queue.push(nextNodeId); }
            }
        });
    }
    return nodes;
}

// Canonical id for the broadcast segment a link drops into, seen from one end.
// Through a switch (managed or not) it is the whole switched fabric (so two
// NICs landing on trunked switches share a key); on a direct cable it is just
// that cable.
function segmentKeyOf(link, fromNodeId) {
    const otherId = link.source === fromNodeId ? link.target : link.source;
    const other = getNode(otherId);
    if (!other || !isL2Forwarder(other)) return `link:${link.id}`;
    return `seg:${[...l2DomainOf(otherId)].sort().join(',')}`;
}


function isPrivateIP(ipObj) {
    if (ipObj.kind() !== 'ipv4') return false;
    const octets = ipObj.octets;
    if (octets[0] === 10) return true;
    if (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) return true;
    if (octets[0] === 192 && octets[1] === 168) return true;
    return false;
}

function cloneData(data) { return JSON.parse(JSON.stringify(data)); }

function escapeHtml(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}

// ---- Read-only lookup pass ----
// The findings engine (js/diagnostics.js) runs every check on every device,
// and each check asks the same questions over and over: which node has this
// id, which links touch it, what does this "ip/prefix" parse to. Unindexed,
// a 500-device map made that quadratic per reachability walk. A pass builds
// the indexes once and the lookups below consult them while it is open.
//
// Only valid while nothing changes the document, which is why the engine is
// the only thing that opens one: it reads and never writes. A nested call
// over the same arrays (the query's matches, the report, a second diagnosis
// inside drawCanvas's pass) reuses the open pass, its indexes and its
// diagnosis, so one render builds them once. A swapped document has other
// arrays and gets its own: diagnoseDoc() on a scratch copy, withDoc and
// csvWrite (js/library.js, js/csv.js). The finally puts the outer pass back,
// so a throwing check cannot leave stale indexes behind for the editor.
// diag: an optional seed, the caller's word that it is this document's
// diagnosis from the same synchronous render; only a fresh pass takes it.
// (lookupPass itself is declared at the top of this file, ahead of the
// helpers that read it.)
// state.zones too (v22): zoneRegions keeps its answer on the pass.
const lookupPassRefs = () => [state.nodes, state.links, state.networks, state.groups, state.wifi, state.accepted, state.expectedLife, state.zones];
function withLookupPass(fn, diag) {
    const outer = lookupPass;
    const refs = lookupPassRefs();
    if (outer && refs.every((r, i) => r === outer.refs[i])) return fn();
    const byId = new Map();
    state.nodes.forEach((n) => { if (!byId.has(n.id)) byId.set(n.id, n); }); // find() returns the first
    const linkById = new Map(), at = new Map();
    const touch = (id, l) => { if (!at.has(id)) at.set(id, []); at.get(id).push(l); };
    // One walk for both: linkById's first holder wins too, as find() does.
    state.links.forEach((l) => {
        if (!linkById.has(l.id)) linkById.set(l.id, l);
        touch(l.source, l); if (l.target !== l.source) touch(l.target, l);
    });
    // nets: the declared networks, parsed and ordered most specific first
    // (networkTable); eff: each device's effective gateway and DNS. Both are
    // asked on every step of every reachability walk (isGatewayOf, natInfo).
    // pairs: the cables between each two devices (linkSiblings), built on
    // first use. diag: the document's diagnosis (currentDiagnosis, in
    // js/diagnostics.js), whose memo key serializes the whole document, so
    // it is asked once per pass rather than once per row or badge.
    // rackLinks: each rack's cables (rackCableLinks), built on first use.
    // locate: each device's locatePath, built on first use.
    lookupPass = { refs, byId, linkById, at, cidr: new Map(), ips: new Map(), nets: null, eff: new Map(), ifx: new Map(), pairs: null, diag: diag || null, rackLinks: null, locate: null, zoneRegions: null };
    try { return fn(); } finally { lookupPass = outer; }
}
// For code that swaps the document in and must not read the live one's
// indexes, whatever pass its caller has open (js/library.js, js/csv.js,
// js/bulk.js). The finally puts the outer pass back.
function withoutLookupPass(fn) {
    const outer = lookupPass;
    lookupPass = null;
    try { return fn(); } finally { lookupPass = outer; }
}
// A write inside a pass breaks its contract, and with reuse the stale indexes
// would reach every nested pass too. save() and saveTyping() ask this (js/app.js).
// Logged in the field; thrown under the suites' window.TOPO_CHECKS.
function assertNoLookupPass(where) {
    if (!lookupPass) return;
    console.error(`${where} inside a lookup pass`);
    if (window.TOPO_CHECKS) throw new Error(`${where} inside a lookup pass`);
}
// Memoize only the document's own objects: a record a caller built (a CSV
// row's fresh device, a preview) may change while the pass is open.
const inLookupDoc = (node) => !!node && lookupPass.byId.get(node.id) === node;
// The one write a pass may outlive: binding new cables (js/csv.js, csvWrite).
// A cable pushed while the pass is open is entered here, so `at` stays true;
// binding only ever adds blank interfaces (no address, no gateway), so the
// address, network and gateway memos stay true as well. The ones that a new
// cable does change, the pairs, the racks' cables and the diagnosis, are
// dropped to be rebuilt if asked. Anything else that writes closes the pass first.
function lookupPassAddLink(l) {
    if (!lookupPass) return;
    lookupPass.pairs = null;
    lookupPass.diag = null;
    lookupPass.rackLinks = null;
    lookupPass.locate = null;
    lookupPass.zoneRegions = null;   // a new cable can widen a zone's region
    if (!lookupPass.linkById.has(l.id)) lookupPass.linkById.set(l.id, l);
    const touch = (id) => { const list = lookupPass.at.get(id); if (list) list.push(l); else lookupPass.at.set(id, [l]); };
    touch(l.source);
    if (l.target !== l.source) touch(l.target);
}

function getNode(id) {
    if (lookupPass) return lookupPass.byId.get(id) || null;
    return state.nodes.find((n) => n.id === id) || null;
}
function getLink(id) {
    if (lookupPass) return lookupPass.linkById.get(id) || null;
    return state.links.find((l) => l.id === id) || null;
}

function findNodeByIp(ipString) {
    const clean = String(ipString || '').trim();
    if (!clean) return null;

    // parseIpText(), not ipaddr.parse(): the lenient parser reads "10.1" as
    // 10.0.0.1 and "010.0.0.1" as 8.0.0.1, so a gateway typed that way found a
    // device while the field's own check called the text invalid.
    const target = parseIpText(clean);
    if (!target) return null;
    try {
        const targetIp = target.toString();
        const holders = state.nodes.filter((node) =>
            getValidIps(node).some((ipData) => ipData.ip.toString() === targetIp));
        // A retired device hands its address back (STATUS_VALUES): when its
        // replacement holds the same one, the replacement is who answers,
        // wherever either sits in document order.
        return holders.find((node) => !isRetired(node)) || holders[0] || null;
    } catch (e) {
        return null;
    }
}

function parseDnsList(value) {
    return String(value || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}

// Inside a lookup pass, once per document node (inLookupDoc): isDumbDevice()
// asks it of every neighbour on every step of every walk. Shared like
// parseValidCIDR()'s results, so callers only read it.
function getValidIps(node) {
    if (!node || !node.interfaces) return [];
    if (lookupPass && inLookupDoc(node)) {
        const memo = lookupPass.ips;
        if (!memo.has(node)) memo.set(node, node.interfaces.map(iface => parseValidCIDR(iface.ip)).filter(Boolean));
        return memo.get(node);
    }
    return node.interfaces.map(iface => parseValidCIDR(iface.ip)).filter(Boolean);
}

// Inside a lookup pass the same string parses once. The result is shared, so
// nothing may mutate it — nothing does: every caller reads ip, prefix, kind,
// cidrObj and networkStr.
function parseValidCIDR(cidrStr) {
    if (lookupPass && typeof cidrStr === 'string') {
        const memo = lookupPass.cidr;
        if (!memo.has(cidrStr)) memo.set(cidrStr, parseCIDRNow(cidrStr));
        return memo.get(cidrStr);
    }
    return parseCIDRNow(cidrStr);
}
// Strict on purpose. This used ipaddr.parse() and parseInt(), which read
// "192.168.1.010/24" as .8, "010.0.0.1/24" as a public 8.0.0.1, "10.1/24" as
// 10.0.0.1 and "3232235777/24" as 192.168.1.1, and took "10.0.0.5/24abc" and
// "/24/9" as well: the sidebar showed one address while the conflict, subnet
// and zone checks used another. An address is four plain decimals or a valid
// IPv6 one (the same rule as isIpText), and the prefix is digits and nothing
// else. A document that already holds such text gets the usual "Invalid CIDR"
// finding, which is the honest reading of it.
function parseCIDRNow(cidrStr) {
    try {
        if (typeof cidrStr !== 'string') return null;
        const parts = cidrStr.trim().split('/');
        if (parts.length !== 2) return null;
        const ipStr = parts[0].trim(), prefixStr = parts[1].trim();
        if (!/^\d{1,3}$/.test(prefixStr)) return null;
        const prefix = Number(prefixStr);
        // The family is decided here, so its own parser: ipaddr.parseCIDR()
        // tries IPv6 first and catches the throw, and for every IPv4 address
        // that throw was most of the cost of reading one (a fifth of a
        // 300-device report).
        const v4 = ipaddr.IPv4.isValidFourPartDecimal(ipStr);
        if (!v4 && !ipaddr.IPv6.isValid(ipStr)) return null;
        if (prefix > (v4 ? 32 : 128)) return null;
        const family = v4 ? ipaddr.IPv4 : ipaddr.IPv6;
        const ip = family.parse(ipStr);
        const cidrObj = family.parseCIDR(`${ip.toString()}/${prefix}`);
        // The masked network, in both families. IPv6 used to keep the host
        // address here ("2001:db8::5/64"), so two hosts on one /64 never
        // compared equal: every IPv6 cable was a subnet mismatch and every
        // IPv6 host its own row in the report's addressing table.
        let networkStr;
        if (ip.kind() === 'ipv6') {
            networkStr = `${ipaddr.IPv6.networkAddressFromCIDR(`${ip.toString()}/${prefix}`).toString()}/${prefix}`;
        } else {
            const octets = ip.octets;
            const ipNum = ((octets[0] << 24) >>> 0) | (octets[1] << 16) | (octets[2] << 8) | octets[3];
            const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
            const netNum = (ipNum & mask) >>> 0;
            networkStr = `${[(netNum >>> 24) & 255, (netNum >>> 16) & 255, (netNum >>> 8) & 255, netNum & 255].join('.')}/${prefix}`;
        }
        return { ip, prefix, kind: ip.kind(), cidrObj, networkStr, isPrivate: isPrivateIP(ip) };
    } catch (e) { return null; }
}

function normalizePortToken(token) {
    const aliases = {
        http: '80',
        https: '443',
        ssh: '22',
        dns: '53',
        rdp: '3389',
        smb: '445',
        ldap: '389',
        ldaps: '636',
        mysql: '3306',
        postgres: '5432',
        postgresql: '5432',
        dicom: '104',
        dicomweb: '443',
        pacs: '11112',
        hl7: '2575',
        mqtt: '1883',
        rtsp: '554',
        ipp: '631',
        jetdirect: '9100'
    };

    let raw = String(token || '').trim().toLowerCase();
    if (!raw) return [];

    let proto = null;

    if (raw.includes('/')) {
        const parts = raw.split('/');
        if (parts.length === 2) {
            proto = parts[0].trim();
            raw = parts[1].trim();
        }
    }

    // Special case: DICOM commonly uses both 104 and 11112. Tested on the
    // service name after the protocol is split off, and before the alias table
    // turns it into 104 alone, so 'tcp/dicom' means both ports as 'dicom' does.
    if (raw === 'dicom') {
        return [
            { proto, start: 104, end: 104, label: '104' },
            { proto, start: 11112, end: 11112, label: '11112' }
        ];
    }

    if (aliases[raw]) raw = aliases[raw];

    if (raw.includes('-')) {
        const [startRaw, endRaw] = raw.split('-');
        const start = Number.parseInt(startRaw, 10);
        const end = Number.parseInt(endRaw, 10);

        if (Number.isInteger(start) && Number.isInteger(end) && start > 0 && end >= start && end <= 65535) {
            return [{ proto, start, end, label: `${start}-${end}` }];
        }
    }

    const port = Number.parseInt(raw, 10);
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
        return [{ proto, start: port, end: port, label: String(port) }];
    }

    return [];
}

function parsePortExpression(value) {
    return String(value || '')
        .split(',')
        .map((token) => normalizePortToken(token))
        .flat();
}

function portEntriesMatch(queryEntry, allowedEntry) {
    if (!queryEntry || !allowedEntry) return false;

    if (queryEntry.proto && allowedEntry.proto && queryEntry.proto !== allowedEntry.proto) {
        return false;
    }

    return queryEntry.start >= allowedEntry.start && queryEntry.start <= allowedEntry.end;
}

function acceptsPort(node, portQuery) {
    return getPortStatus(node, portQuery).ok;
}

function getPortStatus(node, portQuery) {
    const query = String(portQuery || '').trim();

    if (!query) {
        return {
            ok: true,
            level: 'info',
            text: t('No trace port requested.')
        };
    }

    const queryPorts = parsePortExpression(query);

    if (!queryPorts.length) {
        return {
            ok: false,
            level: 'bad',
            text: t('Invalid trace port: {port}', { port: query })
        };
    }

    // An addressed switch/AP is an endpoint for its own services (DNS, the
    // trace port asked of it), so only an unaddressed one is pure transit.
    if (!node || isDumbDevice(node) || isRoutingDevice(node.type)) {
        return {
            ok: true,
            level: 'info',
            text: t('Transit device; service port is not evaluated as an endpoint.')
        };
    }

    if (!node.ports || node.ports.trim() === '') {
        return {
            ok: true,
            level: 'warn',
            text: t('No allowed ports defined; treating as open.')
        };
    }

    const allowedPorts = parsePortExpression(node.ports);

    if (!allowedPorts.length) {
        return {
            ok: false,
            level: 'bad',
            text: t('Allowed Ports field is invalid: {ports}', { ports: node.ports })
        };
    }

    const match = queryPorts.some((queryEntry) =>
        allowedPorts.some((allowedEntry) => portEntriesMatch(queryEntry, allowedEntry))
    );

    return {
        ok: match,
        level: match ? 'good' : 'bad',
        text: t(match
            ? 'Port {port} is allowed by this node.'
            : "Port {port} is not listed in this node's Allowed Ports.", { port: query })
    };
}

// ============================================================================
// The field schema
// ============================================================================
// One table per record kind, and every reader that used to list the fields by
// hand reads the table instead: the serializer and the normalizer in app.js,
// the inventory rows in report.js, the table view (js/table.js) and (later)
// the CSV headers. Four hand-kept lists had already drifted apart — the serializer
// dropped `mac` while the sidebar, the report and the duplicate-MAC check all
// used it, and the normalizer passed `node.interfaces` through unchecked, so a
// number in an `ip` crashed the sidebar, the filter and the gateway jump.
//
// A row is { key, kind, omit, label, keys, report, csv, bulk, table, validate }:
//   kind      how the value is read on load and written on save (FIELD_KINDS).
//   omit      the `|| undefined` rule: written only when it holds something, so
//             a document that never used the field serializes exactly as it did
//             before the field existed. Fields that were ALWAYS written (gw,
//             dns, os, ports, notes, nat) keep being written even when empty —
//             dropping them now would change the bytes of every saved
//             document, every undo comparison and every test fixture. Every
//             field added from now on is `omit: true`.
//   label     the English key for t(). Technical vocabulary stays English in
//             the full editor (see applyProfile in app.js); the label is still
//             passed through t() so a non-technical one can be translated.
//   keys      the keyboard a phone shows for it (KEYBOARDS, js/ui.js): what
//             the value is made of, so the rail, the table and the bulk panel
//             type a field alike. A schema property, never written to a file.
//   report    { key, column?, mono? }: the property on reportDevices()' rows,
//             and when `column` is set, a column of the inventory table.
//   csv       the header this field round-trips under. Unmapped CSV columns
//             are ignored on import, as NetBox does: the schema is the
//             allowlist, and there is deliberately no free-form attrs map.
//   bulk      whether the bulk panel may set it on many records at once.
//   table     'edit' or 'show': a column of the table view (js/table.js),
//             edited in place there or only shown. Its header is the label,
//             and an edit is accepted only when `validate` says yes. Which
//             columns a tab shows, and in what order, is the table's choice;
//             whether one may be typed into is this table's.
//   validate  (value) => true when the value is acceptable (empty always is:
//             an empty field means "unknown", never "wrong").
//
// The order of each table is the key order of the serialized JSON, and that
// order is part of the byte-identity promise above. Append; never reorder.

// Present-but-wrong-type is coerced; text is never invented. A number typed
// into a hand-edited file becomes its digits, anything else becomes empty.
const asText = (v) => (typeof v === 'string' ? v : (Number.isFinite(v) ? String(v) : ''));
const asOptionalText = (v) => (typeof v === 'string' ? v : (Number.isFinite(v) ? String(v) : undefined));
const isBlank = (v) => typeof v !== 'string' || v.trim() === '';

// read(value, source) runs on load; write(value) runs on save and returns
// undefined to leave the key out. `raw` exists for ids and references: an id
// that is coerced stops matching every link that names it.
const FIELD_KINDS = {
    raw: { read: (v) => v, write: (v) => v },
    text: { read: asText, write: (v) => v || '' },
    bool: { read: (v) => !!v, write: (v) => !!v },
    // true or absent, never `false`.
    flag: { read: (v) => (v ? true : undefined), write: (v) => (v ? true : undefined) },
    // The interface tri-states (drawZone, wireless): unset means "infer it".
    tristate: { read: (v) => (typeof v === 'boolean' ? v : undefined), write: (v) => (typeof v === 'boolean' ? v : undefined) },
    count: { read: (v) => (Number.isFinite(v) ? v : undefined), write: (v) => (Number.isFinite(v) ? v : undefined) },
    coord: { read: (v) => (Number.isFinite(v) ? v : 200), write: (v) => v }
};

// Four dotted decimals, not ipaddr.isValid(): that also accepts "10" and
// "10.1" as IPv4 shorthands, which nobody means in a gateway field.
// isValidFourPartDecimal() also refuses a leading zero, which ipaddr.parse()
// reads as octal ("010" is 8). parseCIDRNow() holds interface addresses to
// the same rule, so a gateway and an address are judged alike.
const isIpText = (s) => ipaddr.IPv4.isValidFourPartDecimal(s) || ipaddr.IPv6.isValid(s);
const fieldOk = {
    any: () => true,
    ip: (v) => isBlank(v) || isIpText(String(v).trim()),
    ipList: (v) => isBlank(v) || parseDnsList(v).every(isIpText),
    cidr: (v) => isBlank(v) || !!parseValidCIDR(String(v).trim()),
    ports: (v) => isBlank(v) || String(v).split(',').map((tok) => tok.trim()).filter(Boolean)
        .every((tok) => normalizePortToken(tok).length > 0),
    mac: (v) => isBlank(v) || normMac(v).length === 12,
    // An identifier written on a sticker (an asset tag, a serial, a cable
    // label): one line, and short enough to print. What it says is the
    // owner's business; `#asset/<tag>` carries any of it, URL-encoded.
    tag: (v) => isBlank(v) || (String(v).trim().length <= 64 && !/[\u0000-\u001f\u007f]/.test(String(v)))
};

// A text field that is left out of the record when it says nothing, so a
// device that never had a serial does not carry `serial: ''` in memory or in
// the file. Every field added from the Asset group on reads this way.
const asOmittedText = (v) => { const s = asText(v); return isBlank(s) ? undefined : s; };

// A device's life cycle (plan section 4). Unset means nobody said, which reads
// as in service. A retired device is kept for the register (where it was, its
// serial, its tag) but is no longer on the network: the canvas dims it and the
// reachability walk neither reaches it nor goes through it (js/diagnostics.js).
// The readers of a device's group and rack fields (NODE_FIELDS), here ahead of
// the table that names them. The group itself is GROUP_FIELDS, further down.
// A rack is at most RACK_U_MAX units: real ones stop near 58, so anything past
// this is a typing slip, not a rack.
const RACK_U_MAX = 99;
const RACK_U_DEFAULT = 42;
const RACK_FACES = ['front', 'rear'];
// A whole number of units, or a string of digits (a hand-edited file, a
// typed field); anything else is not one.
const asUnits = (v) => {
    const n = typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
    return Number.isInteger(n) ? n : undefined;
};
const asGroupRef = (v) => { const s = asOptionalText(v); return s && s.trim() ? s.trim() : undefined; };
// Kept rather than dropped or pulled into range: U 0 or U 120 in a typed field
// or a hand-edited file is a slip somebody has to see, and the out-of-rack
// finding says so once the rack is known (placeFindings, js/diagnostics.js).
// Bounded only to +/-RACK_U_MAX, so a stray 1e9 cannot make a rack view or a
// span text absurd. Unlike a count, a unit may be typed with a minus sign.
const asRackU = (v) => {
    const n = typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? Number(v) : v;
    return Number.isInteger(n) ? Math.min(RACK_U_MAX, Math.max(-RACK_U_MAX, n)) : undefined;
};
// One unit is the default and is not stored.
const asRackHeight = (v) => { const n = asUnits(v); return n === undefined || n <= 1 ? undefined : Math.min(RACK_U_MAX, n); };
const asRackFace = (v) => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return RACK_FACES.includes(s) ? s : undefined; };
// How deep it is, front to back. A device in a rack fills its depth unless
// it is set to one face: a long server, a UPS, a switch with its PSUs at the
// back all take their units on both faces, so nothing can hang on the rear
// behind them, and the owner wants that as the default (Review-Packs/
// Topo-groups.md, "Round 2", item 3), so full is not stored. 'half' is a
// device on one face only (a patch panel, a shallow switch, a PDU at the
// back), which leaves the other face's units free. rackFace is the face its
// front is on either way (the agreed scope). Before v8 the stored value was
// the other way round ('full', shallow by default); that step drops it.
// "half", "half depth", "shallow", "one face" and false are read as half;
// anything else, "full" included, is the default.
const asRackDepth = (v) => {
    if (v === false) return 'half';
    const s = typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_-]+/g, ' ') : '';
    return ['half', 'half depth', 'shallow', 'one face', 'single face'].includes(s) ? 'half' : undefined;
};
// Which side of the box its ports are on (Review-Packs/Topo-groups.md,
// "Round 5"; document v11): 'front' or 'rear' of the DEVICE, not of the
// rack, so a server keeps its ports on its back whichever face it is
// mounted on, and the rack view finds the rack face from that (rackPortsFace
// below). Network gear has its ports on its front and everything else on its
// back: that is the default, by type, and is not stored, so only a device
// that differs from its type carries the key (a server with front ports, a
// switch mounted ports-to-the-back). Read through the type, the value the
// type already says is dropped, so a sheet or a file that spells every
// device's face out comes back as the same document as one that says none.
// A VM or a container has no box and no ports of its own: never kept.
const PORTS_FRONT_TYPES = ['switch', 'l3switch', 'router', 'edge', 'firewall', 'vpn', 'ap', 'loadbalancer'];
const defaultPortsFace = (type) => (PORTS_FRONT_TYPES.includes(type) ? 'front' : 'rear');
const asPortsFace = (v, src) => {
    const f = asRackFace(v);
    return !f || !src || isVirtualType(src.type) || f === defaultPortsFace(src.type) ? undefined : f;
};

const STATUS_VALUES = ['planned', 'active', 'retired'];
const asStatus = (v) => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return STATUS_VALUES.includes(s) ? s : undefined; };
const isRetired = (node) => !!node && node.status === 'retired';

// A site reference is a caption with a pointer attached, in that order of
// importance: `id` only resolves in the browser that holds that binder card,
// while `name` is what the recipient of a shared link has to read. So a ref
// with neither is not a claim about anything and is dropped, and a ref with
// only a name is still perfectly good — it says what the cloud stands for,
// which is more than the bare "cloud named Torre A" it replaces.
function normalizeSiteRef(v) {
    if (!v || typeof v !== 'object') return null;
    const id = typeof v.id === 'string' ? v.id.trim() : '';
    const name = typeof v.name === 'string' ? v.name.trim() : '';
    return (id || name) ? { id, name } : null;
}

// A bond is rebuilt field by field, like siteRef: it used to be copied whole,
// which let any key a hand-edited file put inside it ride into the URL.
function normalizeBondSpec(v) {
    if (!v || typeof v !== 'object') return undefined;
    return {
        mode: typeof v.mode === 'string' && v.mode ? v.mode : 'active-backup',
        members: Array.isArray(v.members) ? v.members.map(asOptionalText).filter((id) => id !== undefined) : []
    };
}

const IFACE_FIELDS = [
    // A link names an interface by id, so a missing id is minted rather than
    // left blank: two blank ids on one node would bind the same cable twice.
    { key: 'id', kind: 'raw', read: (v) => asOptionalText(v) || nextId('i'), label: 'Interface ID', csv: 'interface_id' },
    { key: 'name', kind: 'text', label: 'Interface', keys: 'code', csv: 'interface', table: 'edit', write: (v) => v },
    { key: 'ip', kind: 'text', label: 'IP / CIDR', keys: 'code', csv: 'ip', bulk: false, table: 'edit', validate: fieldOk.cidr, write: (v) => v },
    // mac was the field the hand-kept list forgot. Omitted when empty, so a
    // document that never held a MAC serializes exactly as it did before.
    { key: 'mac', kind: 'text', omit: true, label: 'MAC', keys: 'code', csv: 'mac', table: 'edit', validate: fieldOk.mac,
      read: (v) => (typeof v === 'string' ? v : undefined) },
    // drawZone used to sit here, one flag per interface, so a /24 of forty
    // hosts had forty switches for one bubble. It belongs to the network now
    // (NETWORK_FIELDS); the v2 -> v3 migration moves it there, and an
    // interface no longer carries it.
    { key: 'wireless', kind: 'tristate', label: 'Wireless', csv: 'wireless', table: 'show' },
    // In a spreadsheet (interfaces.csv) one cell: the mode, then the member
    // interfaces by id, "802.3ad n1 n2" (the ids the sheet's interface_id
    // column gives them). Without it a bonded NAS came back from the
    // spreadsheet as two NICs and an address on a third, and flapping.
    { key: 'bond', kind: 'raw', omit: true, label: 'Bond', csv: 'bond', read: normalizeBondSpec,
      write: (v) => (v ? { mode: v.mode, members: v.members } : undefined),
      toText: (v) => (v ? [v.mode].concat(v.members || []).join(' ') : ''),
      fromText: (text) => {
          const [mode, ...members] = String(text == null ? '' : text).trim().split(/[\s,;]+/).filter(Boolean);
          return mode && Object.prototype.hasOwnProperty.call(BOND_MODES, mode) && members.length ? { mode, members } : null;
      } },
    // A wired interface's untagged VLAN when its address does not say it
    // (the declared network's VLAN is the default: portVlans), and the VLANs
    // it carries tagged, as the canonical text a port's are (document v16,
    // docs/BACKLOG.md feature 4): a router on a stick, a hypervisor's uplink.
    // Read and written on a wired interface only, as the radio is only a
    // wireless one's.
    { key: 'vlan', kind: 'raw', omit: true, label: 'VLAN', keys: 'int', csv: 'untagged_vlan',
      read: (v, src) => (ifaceIsWireless(src) ? undefined : asVlan(v)),
      write: (v, rec) => (rec && !ifaceIsWireless(rec) ? asVlan(v) : undefined) },
    { key: 'tagged', kind: 'raw', omit: true, label: 'Tagged VLANs', keys: 'code', csv: 'tagged_vlans',
      read: (v, src) => (ifaceIsWireless(src) ? undefined : asVlanList(v)),
      write: (v, rec) => (rec && !ifaceIsWireless(rec) ? asVlanList(v) : undefined) },
    // The radio's standard, bands, channels and broadcast SSIDs ("Wi-Fi"
    // below; document v12). Read and written on a wireless interface only,
    // as a faceplate's port names are only a switch's: a NIC made wired in
    // this session keeps it in memory, but it does not leave in a file or a
    // sealed link. In a spreadsheet it is several columns (RADIO_CSV_PARTS).
    { key: 'radio', kind: 'raw', omit: true, label: 'Radio',
      read: (v, src) => (ifaceIsWireless(src) ? normalizeRadio(v) : undefined),
      write: (v, rec) => (rec && ifaceIsWireless(rec) ? normalizeRadio(v) : undefined) }
];

// ---- Answer checks (document v19, docs/SCOPE.md D155-D156, D227-D231) ----
// What a desktop app turned into a monitor asks a device, one question
// each: "are you answering?" (js/checks.js, desktop/src-tauri/src/checks.rs).
// A device holds a list of check blocks (node.checks, at most CHECKS_MAX):
// one for the device itself (a ping), or one per service it documents (a
// TCP port, a web page, a DNS server, a mail server, a DICOM node). Each:
//   id        stable within the device, for its states and statistics
//   proto     ping, tcp, http, https, dns, smtp, dicom, ntp, rtsp, sip,
//             mllp (HL7, a connect only), ipp, imap, pop or (v20, step 8e,
//             D375) tls: one handshake on any port, the certificate's end
//   ip        which of the device's own addresses (absent: its first)
//   port      1-65535 (absent: the protocol's own; a ping's TCP port when
//             this PC may not ping, "TCP, not ping")
//   path      http(s), rtsp: the page or stream asked for (absent: /);
//             ipp: the printer's path (absent: /ipp/print)
//   name      dns: the name asked for (required for a DNS check to run)
//   starttls  smtp: true to read the certificate's end date
//   tls       imap, pop: "starttls" (STARTTLS or STLS) or "implicit" (TLS
//             from the start, 993 and 995), to read the certificate's end
//             date (absent: neither)
//   transport sip: "tcp" (absent: UDP)
//   calledAe, callingAe  dicom: the AE titles (absent: ANY-SCP and TOPO)
//   interval  seconds, 30 to 900 (absent: 60)
//   slowMs    "slow above", milliseconds (absent: never slow)
//   monitors  which monitors check it (7h; absent: every monitor of the
//             site; a PC with no server checks every block)
// And a device's availability target (node.target, a percentage below
// 100, such as 99.5), which the reports compare against (7j).
// No secrets: no check takes a password. Each check block is written in
// this order, keys left out when absent, so a device with none serializes
// as before.
const CHECK_PROTOCOLS = ['ping', 'tcp', 'http', 'https', 'dns', 'smtp', 'dicom', 'ntp', 'rtsp', 'sip', 'mllp', 'ipp', 'imap', 'pop', 'tls'];
const CHECK_PORTS = { http: 80, https: 443, dns: 53, smtp: 25, dicom: 104, ntp: 123, rtsp: 554, sip: 5060, mllp: 2575, ipp: 631, imap: 143, pop: 110, tls: 443 };
// TLS from the start: IMAPS and POP3S.
const CHECK_TLS_PORTS = { imap: 993, pop: 995 };
const CHECK_TLS_MODES = ['starttls', 'implicit'];
const CHECK_INTERVAL_DEFAULT = 60;
const CHECK_INTERVAL_MIN = 30;
const CHECK_INTERVAL_MAX = 900;
const CHECK_SLOW_MAX = 600000;
const CHECKS_MAX = 8;
const CHECK_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const CHECK_AE_RE = /^[\x20-\x5b\x5d-\x7e]{1,16}$/;   // printable ASCII, no backslash
const CHECK_NAME_RE = /^(?=.{1,253}$)([A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?)(\.[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?)*\.?$/;
const asCheckPort = (v) => { const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v; return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : undefined; };
function asCheckInterval(v) {
    const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
    if (!Number.isFinite(n)) return undefined;
    const c = Math.min(CHECK_INTERVAL_MAX, Math.max(CHECK_INTERVAL_MIN, Math.round(n)));
    return c === CHECK_INTERVAL_DEFAULT ? undefined : c;
}
const asCheckSlow = (v) => { const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v; return Number.isInteger(n) && n >= 1 && n <= CHECK_SLOW_MAX ? n : undefined; };
const asCheckAe = (v) => { const s = typeof v === 'string' ? v.trim() : ''; return CHECK_AE_RE.test(s) ? s : undefined; };
function asCheckPath(v) {
    const s = typeof v === 'string' ? v.trim() : '';
    return s && s !== '/' && s.length <= 512 && s.startsWith('/') && !s.startsWith('//') && !/[\s\u0000-\u001f\u007f]/.test(s) ? s : undefined;
}
const asCheckName = (v) => { const s = typeof v === 'string' ? v.trim() : ''; return CHECK_NAME_RE.test(s) ? s.replace(/\.$/, '') : undefined; };
const asCheckIp = (v) => { const s = typeof v === 'string' ? v.trim() : ''; return s && isIpText(s) ? s : undefined; };
function asCheckMonitors(v) {
    if (!Array.isArray(v)) return undefined;
    const out = [...new Set(v.filter((x) => typeof x === 'string' && CHECK_ID_RE.test(x)))].slice(0, 8);
    return out.length ? out : undefined;
}
// One check block, or null when it is not one (no protocol Topo asks).
// `mint`: a block with no id gets one (reading); writing never mints.
function asCheck(v, mint) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const proto = typeof v.proto === 'string' ? v.proto.trim().toLowerCase() : '';
    if (!CHECK_PROTOCOLS.includes(proto)) return null;
    const id = typeof v.id === 'string' && CHECK_ID_RE.test(v.id) ? v.id : (mint ? nextId('ck') : null);
    if (!id) return null;
    const out = { id, proto, ip: asCheckIp(v.ip), port: asCheckPort(v.port) };
    if (proto === 'http' || proto === 'https' || proto === 'rtsp' || proto === 'ipp') out.path = asCheckPath(v.path);
    if (proto === 'dns') out.name = asCheckName(v.name);
    if (proto === 'smtp' && v.starttls === true) out.starttls = true;
    if ((proto === 'imap' || proto === 'pop') && CHECK_TLS_MODES.includes(v.tls)) out.tls = v.tls;
    if (proto === 'sip' && v.transport === 'tcp') out.transport = 'tcp';
    if (proto === 'dicom') { out.calledAe = asCheckAe(v.calledAe); out.callingAe = asCheckAe(v.callingAe); }
    out.interval = asCheckInterval(v.interval);
    out.slowMs = asCheckSlow(v.slowMs);
    out.monitors = asCheckMonitors(v.monitors);
    Object.keys(out).forEach((k) => { if (out[k] === undefined) delete out[k]; });
    return out;
}
// A device's list: the blocks that are ones, one per id (a repeated id is
// reminted when reading, dropped when writing), at most CHECKS_MAX, or
// undefined for none.
function asChecks(v, mint) {
    if (!Array.isArray(v)) return undefined;
    const seen = new Set(), out = [];
    v.forEach((x) => {
        if (out.length >= CHECKS_MAX) return;
        let c = asCheck(x, mint);
        if (!c) return;
        if (seen.has(c.id)) { if (!mint) return; c = Object.assign({}, c, { id: nextId('ck') }); }
        seen.add(c.id);
        out.push(c);
    });
    return out.length ? out : undefined;
}
// A target such as 99.5: above 0, below 100, at most three decimals.
function asTarget(v) {
    const n = typeof v === 'string' ? Number(v.trim().replace(',', '.').replace(/%$/, '')) : v;
    if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
    // Rounded first, so 99.9996 cannot become 100 (outside the v19 schema).
    const r = Math.round(n * 1000) / 1000;
    return r > 0 && r < 100 ? r : undefined;
}
const checkPortOf = (c) => (c && (c.port || (c.tls === 'implicit' && CHECK_TLS_PORTS[c.proto]) || CHECK_PORTS[c.proto])) || null;
// What an outage does (v20, D373): a device raises an issue unless it says
// 'record'; a watched address only records unless it says 'raise'.
const asNodeOutage = (v) => (v === 'record' ? 'record' : undefined);
// ---- Document v21 (docs/SCOPE.md step 9c, D440): three small facts ----
// A cable's part in the way out (D443): the primary uplink or a back-up one.
// Absent: nothing is said. Topo fails nothing over; it records what the
// equipment is set to do.
const asUplink = (v) => (v === 'primary' || v === 'backup' ? v : undefined);
// A device's own picture in place of its kind's icon (D442): an image kept in
// the document as a data: address, so a share link and a back-up carry it.
// Only the four kinds a browser draws as an image, base64, and at most
// ICON_MAX characters (about 24 KB of picture); anything else is dropped. It
// is only ever drawn as an image, never put into the page as markup, so an
// SVG's script cannot run.
const ICON_MAX = 32768;
const ICON_RE = /^data:image\/(?:svg\+xml|png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const asIcon = (v) => (typeof v === 'string' && v.length <= ICON_MAX && ICON_RE.test(v) ? v : undefined);
// How a device is reached (D446): a list of at most ACCESS_MAX ways, each
//   kind   'web', 'ssh', 'rdp', 'vnc' or 'telnet'
//   port   1 to 65535; absent: the kind's own (ACCESS_PORTS)
//   user   a user name to hand to the client, never a password
//   tls    web only: true for https
//   path   web only: where on the device, from "/"
// Passwords and keys have no field, as everywhere in the document.
const ACCESS_KINDS = ['web', 'ssh', 'rdp', 'vnc', 'telnet'];
const ACCESS_PORTS = { web: 80, ssh: 22, rdp: 3389, vnc: 5900, telnet: 23 };
const ACCESS_MAX = 8;
// The ways in as one cell of a sheet, and back (NODE_FIELDS access, below).
// One way: its kind (a web page is http or https), ":port" when it is not
// the kind's own, then a user name, or for a web page its path.
function accessToText(v) {
    const list = Array.isArray(v) ? v : [];
    return list.map((a) => {
        const kind = a.kind === 'web' ? (a.tls ? 'https' : 'http') : a.kind;
        return [kind + (a.port ? `:${a.port}` : ''), a.kind === 'web' ? a.path : a.user].filter(Boolean).join(' ');
    }).join('; ');
}
// -> the list, [] for "none", null when a way is not understood (the whole
// cell is refused: half a list would lose the rest on the way back).
function accessFromText(text) {
    const cell = String(text == null ? '' : text).trim();
    if (/^(none|-|—)$/i.test(cell)) return [];
    const out = [];
    for (const part of cell.split(';').map((p) => p.trim()).filter(Boolean)) {
        const [head, ...rest] = part.split(/\s+/);
        const hm = /^([a-z]+)(?::(\d{1,5}))?$/i.exec(head);
        if (!hm || rest.length > 1) return null;
        const word = hm[1].toLowerCase();
        const kind = word === 'http' || word === 'https' || word === 'web' ? 'web' : word;
        const a = { kind };
        if (word === 'https') a.tls = true;
        if (hm[2]) a.port = Number(hm[2]);
        if (rest[0]) { if (kind === 'web') a.path = rest[0]; else a.user = rest[0]; }
        const kept = asAccess([a]);
        // What the format would change (a kind it does not know, a port out of range, a path with no slash) is refused, not mended.
        if (!kept || accessToText(kept) !== accessToText([a])) return null;
        out.push(kept[0]);
    }
    if (!out.length || out.length > ACCESS_MAX) return null;
    return out;
}
function asAccess(v) {
    if (!Array.isArray(v)) return undefined;
    const out = [];
    v.forEach((a) => {
        if (!a || typeof a !== 'object' || Array.isArray(a) || !ACCESS_KINDS.includes(a.kind) || out.length >= ACCESS_MAX) return;
        const one = { kind: a.kind };
        const port = typeof a.port === 'string' && /^\d+$/.test(a.port.trim()) ? Number(a.port) : a.port;
        if (Number.isInteger(port) && port >= 1 && port <= 65535) one.port = port;
        const user = typeof a.user === 'string' ? a.user.trim() : '';
        if (user && user.length <= 64 && /^[^\s:@/\\'"<>]+$/.test(user)) one.user = user;
        if (a.kind === 'web') {
            if (a.tls === true) one.tls = true;
            const path = typeof a.path === 'string' ? a.path.trim() : '';
            if (path && path.length <= 200 && path[0] === '/' && !/\s/.test(path)) one.path = path;
        }
        out.push(one);
    });
    return out.length ? out : undefined;
}
const asWatchOutage = (v) => (v === 'raise' ? 'raise' : undefined);
const nodeRecordsOnly = (n) => !!n && n.outage === 'record';
const watchRecordsOnly = (w) => !!w && w.outage !== 'raise';

const NODE_FIELDS = [
    { key: 'id', kind: 'raw', read: (v) => v || nextId('n'), label: 'ID', csv: 'id' },
    { key: 'type', kind: 'raw', read: (v) => asOptionalText(v) || 'custom', label: 'Type', csv: 'type', bulk: true, table: 'show' },
    { key: 'name', kind: 'raw', read: (v) => asText(v) || 'Unnamed Node', label: 'Name', keys: 'name', csv: 'name', table: 'edit' },
    { key: 'x', kind: 'coord', label: 'X', csv: 'x' },
    { key: 'y', kind: 'coord', label: 'Y', csv: 'y' },
    { key: 'gw', kind: 'text', label: 'Gateway', keys: 'code', csv: 'gateway', bulk: true, table: 'edit', validate: fieldOk.ip,
      report: { key: 'gw', column: 'Gateway', mono: true } },
    { key: 'dns', kind: 'text', label: 'DNS', keys: 'code', csv: 'dns', bulk: true, table: 'edit', validate: fieldOk.ipList,
      report: { key: 'dns', column: 'DNS', mono: true } },
    // Who made the box and which model it is (document v16, docs/BACKLOG.md
    // feature 3): free text, omitted when blank, so a device that never used
    // them serializes byte for byte as before. The report prints them as one
    // "Model" column, vendor then model (reportColumns, js/report.js).
    { key: 'vendor', kind: 'text', omit: true, read: asOmittedText, label: 'Vendor', keys: 'name', csv: 'vendor', bulk: true, table: 'edit',
      report: { key: 'vendor' } },
    { key: 'model', kind: 'text', omit: true, read: asOmittedText, label: 'Model', keys: 'name', csv: 'model', bulk: true, table: 'edit',
      report: { key: 'model', column: 'Model' } },
    // The old OS field, relabelled "Model / firmware" with the Asset group
    // (plan section 4) and "Firmware / OS" once the model had a field of its
    // own (document v16). The key and the csv name stay `os`, so files, sealed
    // links and sheets from before still read; text written under the old
    // label stays where it is (nothing is split by the upgrade). Still
    // written when empty, as it always was.
    { key: 'os', kind: 'text', label: 'Firmware / OS', keys: 'name', csv: 'os', bulk: true, table: 'edit',
      report: { key: 'os', column: 'Firmware / OS' } },
    { key: 'ports', kind: 'text', label: 'Allowed Ports', keys: 'code', csv: 'allowed_ports', bulk: true, table: 'edit', validate: fieldOk.ports,
      report: { key: 'allowedPorts' } },
    { key: 'notes', kind: 'text', label: 'Notes', keys: 'prose', csv: 'notes', bulk: true, table: 'edit', report: { key: 'notes' } },
    // A routing type's NAT default applies only when the document never said
    // either way, so an explicit `nat: false` on a firewall stays false.
    { key: 'nat', kind: 'bool', label: 'NAT / Masquerade', csv: 'nat', bulk: true, table: 'edit', report: { key: 'nat' },
      read: (v, src) => !!(v || (initialDataDefaults[src.type] && initialDataDefaults[src.type].nat && v === undefined)) },
    // netcfg (the "Network config file" checkbox) is gone: the Netplan
    // hand-off is an action on the host types now (js/ui.js). A document
    // that carries `netcfg: true` still opens as before, and the key is
    // dropped on its next save like any other this table does not name.

    // The single enforcement point for "only a cloud stands for another site",
    // so every reader downstream — the canvas, the panel, the estate report —
    // may assume it without re-checking. A workstation that "is" another site
    // would be a lie: it still counts in this drawing's device total, its
    // subnet table and its findings.
    { key: 'siteRef', kind: 'raw', label: 'Stands for another site',
      read: (v, src) => (src.type === 'cloud' && normalizeSiteRef(v)) || undefined,
      write: (v) => (v ? { id: v.id, name: v.name } : undefined) },
    { key: 'portCount', kind: 'count', read: asPortCount, write: asPortCount, label: 'Ports', csv: 'port_count' },
    // Document v6 (see "Port names, labels and access VLANs" above). Only a
    // device with a faceplate has numbered ports, so only one keeps these.
    // The scheme is one spreadsheet cell, the name of port 1 ("Gi1/0/1"):
    // the prefix is what comes before its number, and the number is where
    // counting starts (toText / fromText, read by js/csv.js).
    { key: 'portScheme', kind: 'raw', label: 'Port names', csv: 'first_port',
    // Written only while the device still has a faceplate: a switch turned
    // into a PC in this session keeps them in memory (turning it back gives
    // them back), but its port labels are free text the page no longer
    // shows, so they must not leave in a file or a sealed link either.
      read: (v, src) => (hasPortGrid(src) ? normalizePortScheme(v) : undefined),
      write: (v, src) => (hasPortGrid(src) ? normalizePortScheme(v) : undefined),
      toText: (v) => { const sc = normalizePortScheme(v); return sc ? portNameOf({ portScheme: sc }, 1) : ''; },
      // The inverse of toText, and only of it: a number with a leading zero
      // ("Port 01") is a name no scheme prints, so it is refused rather than
      // read as a different one.
      fromText: (text) => {
          const m = /^(.*?)(\d+)\s*$/.exec(String(text == null ? '' : text));
          return m && !/^0\d/.test(m[2]) ? { prefix: m[1], start: Number(m[2]) } : null;
      } },
    { key: 'portAttrs', kind: 'raw', label: 'Port labels, VLANs and PoE',
      read: (v, src) => (hasPortGrid(src) ? normalizePortAttrs(v) : undefined),
      write: (v, src) => (hasPortGrid(src) ? normalizePortAttrs(v) : undefined) },
    // PoE (document v16, docs/BACKLOG.md feature 4): what a switch or an AP
    // can give all its PoE ports together, in watts, and what a powered
    // device draws, which is what makes it powered by its cable. Both left
    // out when unset, so a device without them saves as before; the budget
    // only on a box with a faceplate (as its port facts), the draw on
    // anything but a cloud, a VM or a container. fromText reads what a sheet
    // holds ("12,5", "12 W", and for a draw "class 4").
    { key: 'poeBudget', kind: 'raw', label: 'PoE budget (W)', keys: 'dec', csv: 'poe_budget', bulk: true, table: 'edit',
      read: (v, src) => (hasPortGrid(src) ? asPoeBudget(v) : undefined),
      write: (v, src) => (hasPortGrid(src) ? asPoeBudget(v) : undefined),
      fromText: (text) => poeBudgetFromText(text) },
    // The draw types on the exact keyboard, not the decimal pad: "class 2"
    // is as good an answer as watts (the rail's placeholder offers it), and
    // the iOS pad has no letters at all.
    { key: 'poeDraw', kind: 'raw', label: 'PoE draw (W)', keys: 'code', csv: 'poe_draw', bulk: true, table: 'edit',
      read: (v, src) => (src && canDrawPoe(src.type) ? asPoeDraw(v) : undefined),
      write: (v, src) => (src && canDrawPoe(src.type) ? asPoeDraw(v) : undefined),
      fromText: (text) => poeDrawFromText(text) },
    { key: 'interfaces', kind: 'raw', label: 'Interfaces', read: (v, src) => normalizeNodeInterfaces(src),
      write: (list) => (list || []).map((i) => writeFields(IFACE_FIELDS, i)) },
    // ---- The Asset group (plan section 4, document v4) ----
    // What a register holds about the box rather than its addressing. The
    // vendor, model and firmware are above (vendor, model, os); the notes are
    // `notes`. All omitted when empty, so a
    // device that never used them serializes as it did before they existed.
    // Serial and asset tag name one box each, so the bulk panel does not set
    // them on many (a duplicate tag is a finding instead); location and status
    // are what a set of devices often shares.
    { key: 'serial', kind: 'text', omit: true, read: asOmittedText, label: 'Serial number', keys: 'code', csv: 'serial', table: 'edit',
      validate: fieldOk.tag, report: { key: 'serial' } },
    // The id on the sticker, and the key of the `#asset/<tag>` route
    // (js/assets.js): a printed QR label opens this device.
    { key: 'assetTag', kind: 'text', omit: true, read: asOmittedText, label: 'Asset tag', keys: 'code', csv: 'asset_tag', table: 'edit',
      validate: fieldOk.tag, report: { key: 'assetTag' } },
    // Room / rack / U, as text: Topo draws no racks (plan, "Not doing").
    { key: 'location', kind: 'text', omit: true, read: asOmittedText, label: 'Location', keys: 'prose', csv: 'location', bulk: true, table: 'edit',
      report: { key: 'location' } },
    { key: 'status', kind: 'raw', read: asStatus, write: asStatus, label: 'Status', csv: 'status', bulk: true, table: 'edit',
      validate: (v) => isBlank(v) || asStatus(v) !== undefined, report: { key: 'status' } },
    // ---- Age and upkeep (document v14, "Age and upkeep" below) ----
    // When the box went into service (as much of the date as is known: a
    // year will do), when it was last serviced, and how often it should be,
    // in months. The age and the next service are worked out from these and
    // today's date, never stored. fromText reads what is typed or imported.
    { key: 'inService', kind: 'raw', read: asLooseDate, write: asLooseDate, label: 'In service since', keys: 'code', csv: 'in_service', bulk: true,
      fromText: looseDateFromText },
    { key: 'serviced', kind: 'raw', read: asLooseDate, write: asLooseDate, label: 'Last serviced', keys: 'code', csv: 'last_serviced', bulk: true,
      fromText: looseDateFromText },
    // The exact keyboard rather than the number pad, for the same reason:
    // "1 year" or "2 años" reads as well as 12. An expected life is in years
    // already, so its number pad loses nothing.
    { key: 'serviceEvery', kind: 'raw', read: asServiceMonths, write: asServiceMonths, label: 'Service every (months)', keys: 'code', csv: 'service_every_months', bulk: true,
      fromText: serviceMonthsFromText },
    // How many years this one is expected to last, when not its type's
    // (EXPECTED_LIFE_YEARS below): a server bought with a long contract.
    { key: 'lifeYears', kind: 'raw', read: asLifeYears, write: asLifeYears, label: 'Expected life (years)', keys: 'int', csv: 'expected_life_years', bulk: true,
      fromText: lifeYearsFromText },
    // ---- Groups and racks (document v7, "Groups" below) ----
    // The group a device sits in, by id; its ancestors follow from the
    // group's parent chain, so nothing else is stored. A reference to a group
    // the document does not hold is dropped by normalizeGroupRefs() on load,
    // which, unlike this reader, can see the whole document.
    //
    // In a spreadsheet (devices.csv) the group is its path, not its id: an id
    // means nothing to the person filling in a sheet, and "Building A /
    // Server room / Rack 3" is what they would type. Import resolves the
    // path back to a group (findGroupByPath below), and makes the ones the
    // map lacks only when the review says so (js/csv.js). The table and the
    // bulk panel show the path too; neither reads this raw field as text.
    // ---- Custom columns (document v13, "Custom columns" below) ----
    // A device's values for the columns the document defines (doc.columns),
    // by column id. Read here as plain values only; which keys are kept and
    // what each must be is the document's to say (normalizeCustomRefs), as a
    // device's group is checked against the groups.
    { key: 'extra', kind: 'raw', label: 'Custom columns', read: asCustomBag, write: asCustomBag },
    { key: 'group', kind: 'raw', label: 'Group', read: asGroupRef, write: asGroupRef, csv: 'group',
      toText: (v) => { const g = groupById(v); return g ? groupPath(g) : ''; } },
    // Where in its rack: the lowest unit it occupies (1-based, counted from
    // the bottom as the rails are numbered), how many units it takes (1 is
    // the default and is not stored) and which face it is mounted on. Only
    // meaningful while node.group is a rack; kept otherwise, so a finding can
    // say so rather than the fields vanishing (placeFindings, js/diagnostics.js).
    // rackU is counted from the bottom even in a rack numbered from the top
    // (rack.numbering), and so is the spreadsheet's rack_u: the numbering
    // is how the rails are printed, not where a device is ("How a rack's
    // units are numbered", below), so a sheet means the same unit whichever
    // way the rack is numbered when it comes back.
    { key: 'rackU', kind: 'count', label: 'Rack U', keys: 'int', read: asRackU, write: asRackU, csv: 'rack_u' },
    { key: 'rackHeight', kind: 'count', label: 'Rack height', keys: 'int', read: asRackHeight, write: asRackHeight, csv: 'rack_height' },
    { key: 'rackFace', kind: 'raw', label: 'Rack face', read: asRackFace, write: asRackFace, csv: 'rack_face' },
    // 'half' or nothing (full depth, the default): asRackDepth above.
    { key: 'rackDepth', kind: 'raw', label: 'Rack depth', read: asRackDepth, write: asRackDepth, csv: 'rack_depth' },
    // The side of the device its ports are on, when it is not its type's
    // (asPortsFace above; document v11). The box's own fact, not its place,
    // so it is not one of RACK_KEYS: a switch taken out of a rack and put in
    // another still has its ports where they were. ports_face in a sheet
    // says the face whatever it is (csvPortsFace, js/csv.js).
    { key: 'portsFace', kind: 'raw', label: 'Ports face', read: asPortsFace, write: asPortsFace, csv: 'ports_face' },
    // ---- The device a VM or a container runs on (document v10, "Hosts" below) ----
    // Its host's id, read and written only on a virtual device (isVirtualType),
    // as siteRef is only a cloud's: a server that "runs on" another server is
    // not a thing this register can draw. Which hosts are allowed, and what
    // follows from having one (no units of its own, its host's group), needs
    // the whole document, so repairHosts() keeps it, on load and on every save.
    //
    // In a spreadsheet the host is its name (its id when two devices share the
    // name), under `runs_on`, not `host`: "Host" heads the hostname column of
    // half the inventories there are (CSV_ALIASES.name, js/csv.js).
    { key: 'host', kind: 'raw', label: 'Runs on', csv: 'runs_on',
      read: (v, src) => (isVirtualType(src.type) ? asGroupRef(v) : undefined),
      write: (v, src) => (src && isVirtualType(src.type) ? asGroupRef(v) : undefined),
      toText: (v) => hostRefText(v) },
    // ---- Who is responsible for it (document v15, "Providers" below) ----
    // Providers in doc.providers, by id (a list since v18): the ISP for the
    // modem, the alarm company for the NVR, the IT firm too. A service it
    // names none for comes from its host or its group (nodeProviders). In a
    // spreadsheet it is the providers' names, separated by "; ".
    { key: 'providers', kind: 'raw', label: 'Providers', read: asProviderRefs, write: asProviderRefs, csv: 'provider', bulk: true,
      toText: (v) => providerRefsText(v) },
    // ---- Answer checks (document v19, "Answer checks" above) ----
    // Last, so a device without them serializes byte for byte as before. Not
    // in the spreadsheet: they are what this site's monitors ask, not the
    // register's facts (D229).
    { key: 'checks', kind: 'raw', label: 'Answer checks', read: (v) => asChecks(v, true), write: (v) => asChecks(v, false) },
    { key: 'target', kind: 'raw', label: 'Availability target (%)', read: asTarget, write: asTarget },
    // v20 (D373): what an outage of its checks does. Absent: Raise an issue
    // (as before); 'record': Record only (no issue, no banner, no alarm; the
    // outage is still recorded and reported, marked "recorded only").
    { key: 'outage', kind: 'raw', label: 'When it is not answering', read: asNodeOutage, write: asNodeOutage },
    // v21 (D442, D446), after everything older so a device without them
    // serializes as before. Not in the spreadsheet: a picture is no cell,
    // and the ways in are edited on the device.
    { key: 'icon', kind: 'raw', label: 'Own icon', read: asIcon, write: asIcon },
    // In a sheet (js/csv.js) the ways in are one cell, "; " between them:
    // "https:8443 /admin; ssh:2222 admin; rdp Admin; vnc". "none" clears them.
    { key: 'access', kind: 'raw', label: 'Reached by', csv: 'reached_by', read: asAccess, write: asAccess, toText: accessToText, fromText: accessFromText },
    // v23 (docs/energy-use-plan.md), last so a device without them saves as
    // before: its declared average watts and hours a day ("Energy use" above).
    // Not on a cloud, a VM or a container.
    { key: 'powerW', kind: 'raw', label: 'Average power (W)', keys: 'dec', csv: 'power_w', bulk: true, table: 'edit',
      read: (v, src) => (canHoldPower(src) ? asPowerW(v) : undefined),
      write: (v, src) => (canHoldPower(src) ? asPowerW(v) : undefined),
      fromText: (text) => powerWFromText(text) },
    { key: 'powerHours', kind: 'raw', label: 'Hours a day', keys: 'dec', csv: 'power_hours_per_day', bulk: true, table: 'edit',
      read: (v, src) => (canHoldPower(src) ? asPowerHours(v) : undefined),
      write: (v, src) => (canHoldPower(src) ? asPowerHours(v) : undefined),
      fromText: (text) => powerHoursFromText(text) }
];

// A cable's own facts (link.cable, plan section 4): the label on both ends of
// the run, its length and colour as written on the reel or the plan, and what
// it runs through, as free text ("PP-A:12 > WJ-3B"), because patch panels and
// wall jacks are not drawn as devices. Nested like a node's interfaces are, and
// read and written through this table the same way.
//
// The length is a number in metres or feet: typed as the number alone ("3",
// "2.5", "2,5") beside a pick of the unit (metres unless said otherwise),
// and kept as "2.5 m" or "8 ft", the text it always was, so files from
// before and builds from before read it unchanged. One written some other
// way in an older file ("about 3") is kept as it is until it is typed over.
const CABLE_UNITS = ['m', 'ft'];
const CABLE_UNIT_DEFAULT = 'm';
const CABLE_UNIT_WORDS = {
    m: ['m', 'mt', 'mts', 'meter', 'meters', 'metre', 'metres', 'metro', 'metros', 'м', 'метр', 'метра', 'метров', 'メートル'],
    ft: ['ft', 'feet', 'foot', "'", 'pie', 'pies', 'pé', 'pés', 'фут', 'фута', 'футов', 'フィート']
};
const CABLE_LENGTH_MAX = 10000;
const cableUnitOf = (word) => CABLE_UNITS.find((u) => CABLE_UNIT_WORDS[u].includes(String(word).toLowerCase())) || null;
// Typed or imported -> "2.5 m" / "8 ft", or null. A unit written after the
// number is that unit; with none, `unit` (the one picked beside the field).
function cableLengthFromText(text, unit = CABLE_UNIT_DEFAULT) {
    const r = /^(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:([^\d\s.,]+)\.?)?$/.exec(String(text == null ? '' : text).trim());
    if (!r) return null;
    const u = r[2] ? cableUnitOf(r[2]) : (CABLE_UNITS.includes(unit) ? unit : null);
    const n = Number(r[1].replace(',', '.'));
    return u && n > 0 && n <= CABLE_LENGTH_MAX ? String(n) + ' ' + u : null;
}
// A length kept as "2.5 m" or "8 ft" -> { n: '2.5', unit: 'm' }, or null
// for one written some other way.
function cableLengthParts(v) {
    const r = /^(\d+(?:\.\d+)?) (m|ft)$/.exec(String(v == null ? '' : v).trim());
    return r ? { n: r[1], unit: r[2] } : null;
}
// A length as its field opens on it: the number alone and its unit, or an
// old free-text one ("15 feet", "about 3") as it is written, the pick on
// metres. `legacy` says it is one of those, so leaving it as it opened can
// be told from typing it over (the table, bulk Set).
function cableLengthShown(v) {
    const s = String(v == null ? '' : v);
    const p = cableLengthParts(s);
    return { text: p ? p.n : s, unit: p ? p.unit : CABLE_UNIT_DEFAULT, legacy: !p && s.trim() !== '' };
}
// A reader that returns null for "cannot read" (a schema row's fromText,
// cableLengthFromText) as a parser's result: { value } or { error: true }.
// Extra arguments go to the reader (a cable length's unit).
function fromTextResult(read, text, ...args) {
    const v = read(text, ...args);
    return v === null || v === undefined ? { error: true } : { value: v };
}
// For sorting and adding up: the length in metres, or null.
const cableLengthMetres = (v) => { const p = cableLengthParts(v); return p ? Number(p.n) * (p.unit === 'ft' ? 0.3048 : 1) : null; };
// What a length field lets through as it is typed: digits and one decimal
// point or comma, nothing else (the unit is picked, never typed).
const cableLengthTyped = (text) => String(text == null ? '' : text).replace(/[^\d.,]/g, '')
    .replace(/^([^.,]*[.,])(.*)$/, (all, head, rest) => head + rest.replace(/[.,]/g, ''));
const CABLE_FIELDS = [
    { key: 'label', kind: 'text', omit: true, read: asOmittedText, label: 'Cable label', keys: 'code', csv: 'cable_label', table: 'edit', validate: fieldOk.tag },
    { key: 'length', kind: 'text', omit: true, read: asOmittedText, label: 'Length', keys: 'dec', csv: 'cable_length', bulk: true, table: 'edit',
      fromText: cableLengthFromText },
    { key: 'color', kind: 'text', omit: true, read: asOmittedText, label: 'Colour', keys: 'prose', csv: 'cable_color', bulk: true, table: 'edit' },
    { key: 'via', kind: 'text', omit: true, read: asOmittedText, label: 'Via', keys: 'code', csv: 'cable_via', bulk: true, table: 'edit' }
];
// Left off the link altogether when none of them says anything.
function readCable(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const c = readFields(CABLE_FIELDS, v);
    return Object.keys(c).length ? c : undefined;
}
function writeCable(v) {
    if (!v || typeof v !== 'object') return undefined;
    const c = writeFields(CABLE_FIELDS, v);
    Object.keys(c).forEach((k) => { if (c[k] === undefined) delete c[k]; });
    return Object.keys(c).length ? c : undefined;
}
// One fact of a cable, '' when unset: every reader (the canvas, the table,
// the CSV, the findings) asks this rather than reaching into link.cable.
const cableOf = (link, key) => (link && link.cable && typeof link.cable[key] === 'string' ? link.cable[key] : '');
// Sets one fact, dropping the object when it ends up empty. Returns the link.
function setCableField(link, key, value) {
    const next = Object.assign({}, link.cable || {}, { [key]: value });
    link.cable = readCable(next);
    if (!link.cable) delete link.cable;
    return link;
}

const LINK_FIELDS = [
    { key: 'id', kind: 'raw', read: (v) => v || nextId('l'), label: 'Cable ID', csv: 'cable_id' },
    { key: 'source', kind: 'raw', label: 'From', csv: 'from_device', table: 'show' },
    { key: 'target', kind: 'raw', label: 'To', csv: 'to_device', table: 'show' },
    { key: 'attachment', kind: 'raw', label: 'Attachment', csv: 'attachment' },
    { key: 'medium', kind: 'raw', label: 'Medium', csv: 'medium', bulk: true, table: 'edit',
      // The media the canvas can draw (FLOW_CLASS); unset is "guess".
      validate: (v) => isBlank(v) || Object.prototype.hasOwnProperty.call(FLOW_CLASS, v) },
    // Optional on load: links from older diagrams carry no interface refs, and
    // autoBindLinks() fills them in once every node is loaded. Held as null,
    // written only when bound.
    { key: 'sourceIface', kind: 'raw', label: 'From port', csv: 'from_port', table: 'show',
      read: (v) => asOptionalText(v) || null, write: (v) => v || undefined },
    { key: 'targetIface', kind: 'raw', label: 'To port', csv: 'to_port', table: 'show',
      read: (v) => asOptionalText(v) || null, write: (v) => v || undefined },
    // CABLE_FIELDS above; document v4.
    { key: 'cable', kind: 'raw', label: 'Cable', read: readCable, write: writeCable },
    // What a wireless association is: its SSID, band and signal ("Wi-Fi"
    // below; document v12). readLinkWifi both ways, so only those three
    // keys ever leave.
    { key: 'wifi', kind: 'raw', label: 'Wi-Fi', read: readLinkWifi, write: readLinkWifi },
    // The providers responsible for the run (document v15, a list since
    // v18): the carrier of a fibre circuit, the ISP of the line into the modem.
    { key: 'providers', kind: 'raw', label: 'Providers', read: asProviderRefs, write: asProviderRefs, csv: 'provider', bulk: true,
      toText: (v) => providerRefsText(v) },
    // v21 (D443): its part in the way out, 'primary' or 'backup'.
    { key: 'uplink', kind: 'raw', label: 'Way out', csv: 'way_out', read: asUplink, write: asUplink }
];

const fieldRead = (f) => f.read || FIELD_KINDS[f.kind].read;
const fieldWrite = (f) => f.write || FIELD_KINDS[f.kind].write;

// Save: every field in table order. JSON.stringify drops the undefineds, which
// is the whole of the `omit` rule for kinds whose writer already returns
// undefined when empty; text fields marked omit need the explicit test.
function writeFields(fields, rec) {
    const out = {};
    fields.forEach((f) => {
        const v = rec[f.key];
        out[f.key] = f.omit && f.kind === 'text' ? (isBlank(v) ? undefined : v) : fieldWrite(f)(v, rec);
    });
    return out;
}

// Load: every field in table order, coerced. A key whose reader returns
// undefined is left out of the record altogether rather than held as
// `key: undefined`, so `'portCount' in node` means what it says.
function readFields(fields, src) {
    const out = {};
    fields.forEach((f) => {
        const v = fieldRead(f)(src[f.key], src);
        if (v !== undefined) out[f.key] = v;
    });
    return out;
}

// Interfaces need the whole node: one that arrived with no interface list gets
// its type's. The two legacy shapes this used to convert on every load (`ips`,
// an AP with no radio) are the v1 -> v2 migration now; see legacyNodeShape().
function normalizeNodeInterfaces(node) {
    const def = initialDataDefaults[node.type] || { interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] };
    const list = Array.isArray(node.interfaces) ? node.interfaces : cloneData(def.interfaces);
    // Every entry is coerced, including the strings: this list used to be
    // passed through unchecked, and an `ip` that was a number reached
    // `iface.ip.trim()` in the sidebar.
    // One interface per id, too: removing or cabling 'i1' acts on every
    // interface holding it, so a second one could never be told apart.
    return keepIdsUnique(list.filter((i) => i && typeof i === 'object').map((i) => readFields(IFACE_FIELDS, i)), 'i');
}

// The schema rows that become columns of the report's inventory table, in
// table order, after the fixed Device / Type / Interfaces columns.
const reportColumns = () => NODE_FIELDS.filter((f) => f.report && f.report.column);

// ============================================================================
// Networks (R7)
// ============================================================================
// Subnets used to exist only as something inferred from host addresses, and
// the gateway and DNS server of a subnet were copied onto every host on it:
// forty hosts, forty copies, and changing the gateway meant editing forty
// devices (or, more often, thirty-eight). A network is now a record of its
// own, doc.networks, and a device belongs to one by containment: an address
// inside the network's CIDR makes it a member. Nothing stores a member list,
// so moving a device to another address moves it to another network.
//
// A device's own gateway and DNS fields are overrides now, empty by default.
// Every reader — the diagnostics, the trace, the report, the Netplan
// hand-off — asks effectiveGw()/effectiveDns(), never node.gw or node.dns,
// so an override and an inherited value cannot be read two different ways.

// Held canonical, the masked network ("10.0.1.0/24", not "10.0.1.7/24"), so two
// spellings of one subnet are one network and containment is a comparison.
// This is also the check a typed or imported cidr has to pass (the Subnets
// tab, the CSV importer), so text that does not parse is undefined here.
const canonicalCidr = (v) => {
    const p = typeof v === 'string' && v.includes('/') ? parseValidCIDR(v.trim()) : null;
    return p ? p.networkStr : undefined;
};
// Loading is gentler. A row with no cidr at all, or text with no prefix, is
// not a network, and normalizeNetworks() drops it. But a row written with a
// prefix that no longer parses ("192.168.010.0/24", "10.1/16": parseCIDRNow()
// stopped guessing at those) keeps its text, and with it its name, VLAN,
// gateway and the Wi-Fi that points at it. Dropping it would have lost all
// of that on the next save with nothing on screen to say so. Nothing reads
// it as an address (every lookup parses first), and fieldOk.cidr calls it
// invalid wherever it is shown.
const readNetworkCidr = (v) => {
    const text = typeof v === 'string' ? v.trim() : '';
    return canonicalCidr(text) || (text.includes('/') ? text : undefined);
};
// 802.1Q's usable range. A string of digits (a hand-edited file, a typed
// field) is read as its number; anything else is no VLAN rather than a guess.
const asVlan = (v) => {
    const n = typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
    return Number.isInteger(n) && n >= 1 && n <= 4094 ? n : undefined;
};

// ---- VLAN lists and PoE (document v16, docs/BACKLOG.md feature 4) ----
// A list of VLANs as a person or a switch writes it: "10,20,30-39" (commas,
// semicolons or spaces between, a range a-b with a <= b), or "all". ->
// { all: true } | Set of numbers | null when it is empty or anything in it
// is not a VLAN (0, 4095, a word, a reversed range): refused whole, never
// read in part, so a slip says so instead of trunking half the list.
const VLAN_LIST_MAX = 4094;
function parseVlanList(text) {
    if (Array.isArray(text)) text = text.join(',');
    else if (typeof text === 'number') text = String(text);
    if (typeof text !== 'string') return null;
    const v = text.trim().toLowerCase();
    if (!v) return null;
    if (v === 'all' || v === 'any') return { all: true };
    const out = new Set();
    // "10 - 20" is a range: the spaces round its hyphen go before the split.
    for (const part of v.replace(/\s*-\s*/g, '-').split(/[\s,;]+/).filter(Boolean)) {
        const r = /^(\d{1,4})(?:\s*-\s*(\d{1,4}))?$/.exec(part);
        if (!r) return null;
        const a = asVlan(Number(r[1])), b = r[2] === undefined ? a : asVlan(Number(r[2]));
        if (a === undefined || b === undefined || b < a) return null;
        for (let n = a; n <= b; n++) out.add(n);
    }
    return out.size ? out : null;
}
// The canonical text of a list: "all", or the numbers sorted, each once,
// three or more in a row as a range ("10,11,20-23"). '' for none.
function vlanListText(list) {
    if (!list) return '';
    if (list.all) return 'all';
    const nums = [...list].filter((n) => asVlan(n) !== undefined).sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < nums.length;) {
        let j = i;
        while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
        if (j - i >= 2) out.push(nums[i] + '-' + nums[j]);
        else for (let k = i; k <= j; k++) out.push(String(nums[k]));
        i = j + 1;
    }
    return out.join(',');
}
// What the record holds: the canonical text, or undefined for no list.
const asVlanList = (v) => { const l = parseVlanList(v); return l ? vlanListText(l) : undefined; };
// Whether a list (as parseVlanList reads it) holds VLAN n.
const vlanListHas = (list, n) => !!list && (list.all === true || (list instanceof Set && list.has(n)));

// What a PoE port gives, by standard: watts at the switch (pse) and what is
// left at the device after the cable (pd).
const POE_CLASSES = {
    af: { name: '802.3af', pse: 15.4, pd: 12.95 },
    at: { name: '802.3at (PoE+)', pse: 30, pd: 25.5 },
    bt3: { name: '802.3bt Type 3', pse: 60, pd: 51 },
    bt4: { name: '802.3bt Type 4', pse: 90, pd: 71.3 }
};
// A number of watts held to `places` decimals, inside [min, max]; digits as
// text are read as their number (a hand-edited file). Else undefined.
const asWatts = (v, min, max, places) => {
    const n = typeof v === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(v) ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
    const r = Math.round(n * 10 ** places) / 10 ** places;
    return r >= min && r <= max ? r : undefined;
};
// A port's PoE: a standard's key, or watts at the switch for a port that is
// none of them (0.5 to 100 W, one decimal).
const asPortPoe = (v) => {
    if (typeof v === 'string' && Object.prototype.hasOwnProperty.call(POE_CLASSES, v.trim().toLowerCase())) return v.trim().toLowerCase();
    return asWatts(v, 0.5, 100, 1);
};
// A typed or imported number of watts: "12", "12,5", "12.5 W", with at most
// `places` decimals (more is refused rather than rounded away). -> n | null.
function wattsFromText(text, min, max, places) {
    const r = /^(\d{1,5})(?:[.,](\d+))?\s*(?:w|watts?)?$/i.exec(String(text == null ? '' : text).trim());
    if (!r || (r[2] && r[2].length > places)) return null;
    const v = asWatts(Number(r[1] + '.' + (r[2] || '0')), min, max, places);
    return v === undefined ? null : v;
}
// A port's PoE as a sheet or a person writes it: the key, the standard
// (802.3af, 802.3at, 802.3bt type 3 / 4), the trade's names (PoE, PoE+,
// PoE++) or bare watts at the switch. -> a key, watts, or null.
const POE_WORDS = { af: 'af', poe: 'af', 'type 1': 'af', at: 'at', 'poe+': 'at', 'poe plus': 'at', 'type 2': 'at',
    bt3: 'bt3', 'poe++': 'bt3', 'type 3': 'bt3', 'bt type 3': 'bt3', bt4: 'bt4', 'type 4': 'bt4', 'bt type 4': 'bt4' };
function portPoeFromText(text) {
    const v = String(text == null ? '' : text).trim().toLowerCase().replace(/\s+/g, ' ').replace(/^(?:ieee )?802\.3 ?/, '');
    if (!v) return null;
    if (Object.prototype.hasOwnProperty.call(POE_WORDS, v)) return POE_WORDS[v];
    const named = Object.keys(POE_CLASSES).find((k) => POE_CLASSES[k].name.toLowerCase() === String(text).trim().toLowerCase());
    if (named) return named;
    return wattsFromText(v, 0.5, 100, 1);
}
// A switch's PoE budget (1 to 10000 W, one decimal) and a powered device's
// draw (0.1 to 100 W, two decimals: class 1 is 3.84 W).
const asPoeBudget = (v) => asWatts(v, 1, 10000, 1);
const asPoeDraw = (v) => asWatts(v, 0.1, 100, 2);
const poeBudgetFromText = (text) => wattsFromText(text, 1, 10000, 1);
// A draw is watts, or a class ("class 4"), held as the most a device of
// that class may draw.
const POE_CLASS_DRAW = [13, 3.84, 6.49, 13, 25.5, 40, 51, 62, 71.3];
function poeDrawFromText(text) {
    const c = /^class\s*([0-8])$/i.exec(String(text == null ? '' : text).trim());
    return c ? POE_CLASS_DRAW[Number(c[1])] : wattsFromText(text, 0.1, 100, 2);
}
// Who may hold a draw: anything with a socket for a cable that can carry
// power, so not a cloud (another site, the internet), a VM or a container.
const canDrawPoe = (type) => type !== 'cloud' && !isVirtualType(type);

// ---- Energy use (document v23, docs/energy-use-plan.md) ----
// What a device or an area (a group) draws on average while it is on, in
// watts, and how many hours a day it is on (absent: 24, network gear's day).
// Declared, never measured. The network keeps its last electricity bill
// (doc.bill), and js/energy.js works out kWh for the bill's days from these;
// nothing worked out is stored. Not "power" alone and never "powerline": the
// one is the Power / UPS provider, the other a cable's medium.
//
// Watts: 0.1 to 99 999 (a room's air conditioning, an MRI), two decimals;
// what wattsFromText reads, so "12,5" and "450 W" as a PoE draw is read.
// Hours: 0.1 to 24, one decimal. A cloud, a VM or a container takes neither
// (canDrawPoe): its host's figure covers it.
const POWER_W_MAX = 99999;
const asPowerW = (v) => asWatts(v, 0.1, POWER_W_MAX, 2);
const powerWFromText = (text) => wattsFromText(text, 0.1, POWER_W_MAX, 2);
const asPowerHours = (v) => asWatts(v, 0.1, 24, 1);
function powerHoursFromText(text) {
    const r = /^(\d{1,2})(?:[.,](\d))?\s*(?:h|hrs?|hours?|horas?|ч|時間)?$/i.exec(String(text == null ? '' : text).trim());
    const v = r ? asPowerHours(Number(r[1] + '.' + (r[2] || '0'))) : undefined;
    return v === undefined ? null : v;
}
const canHoldPower = (node) => !!node && canDrawPoe(node.type);
// The last electricity bill: { from, to, kwh }, both dates whole
// (YYYY-MM-DD) with from on or before to, at most a year and a half apart,
// and a whole number of kWh. Anything else is no bill.
const BILL_KWH_MAX = 99999999;
const BILL_DAYS_MAX = 550;
function asBill(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const from = typeof v.from === 'string' ? customDate(v.from.trim()) : null;
    const to = typeof v.to === 'string' ? customDate(v.to.trim()) : null;
    const kwh = typeof v.kwh === 'string' && /^\s*\d+\s*$/.test(v.kwh) ? Number(v.kwh) : v.kwh;
    if (!from || !to || !Number.isInteger(kwh) || kwh < 1 || kwh > BILL_KWH_MAX) return undefined;
    const days = billDays({ from, to });
    return days >= 1 && days <= BILL_DAYS_MAX ? { from, to, kwh } : undefined;
}
// Both dates count: the 15th to the 14th of the next month is a month.
const billDays = (bill) => Math.round((Date.UTC(...bill.to.split('-').map((x, i) => (i === 1 ? +x - 1 : +x)))
    - Date.UTC(...bill.from.split('-').map((x, i) => (i === 1 ? +x - 1 : +x)))) / 86400000) + 1;
// The bill's kWh as it is printed: a whole number, with or without
// thousands separators ("1250", "1,250", "1.250", "1 250"). A separator
// followed by one or two digits is a decimal, which a bill does not print:
// refused rather than read as 1.25 (customNumber's reading). -> n | null.
function billKwhFromText(text) {
    const v = String(text == null ? '' : text).trim().replace(/\s*kwh$/i, '');
    if (/^\d+$/.test(v)) return asBill({ from: '2000-01-01', to: '2000-01-01', kwh: Number(v) }) ? Number(v) : null;
    if (/^\d{1,3}(?:([,.   ])\d{3})(?:\1\d{3})*$/.test(v)) {
        const n = Number(v.replace(/[,.   ]/g, ''));
        return n >= 1 && n <= BILL_KWH_MAX ? n : null;
    }
    return null;
}
// How a port's PoE is said in one line (a tooltip, the rack tip, the port
// map): the trade's name and the watts at the switch, "PoE+ 30 W", or for a
// port that is none of the standards "PoE 25 W". '' for none. The names and
// the units stay English (FEATURES.md: the Full editor's vocabulary); the
// number takes the page's decimal mark (wattsText).
const POE_SHORT = { af: 'PoE', at: 'PoE+', bt3: 'PoE++ Type 3', bt4: 'PoE++ Type 4' };
const wattsText = (n) => {
    const loc = window.CarinoI18N && typeof CarinoI18N.current === 'function' ? CarinoI18N.current() : 'en';
    return String(n).replace('.', loc === 'es' || loc === 'pt-BR' || loc === 'ru' ? ',' : '.');
};
function poeText(poe) {
    const v = asPortPoe(poe);
    if (v === undefined) return '';
    return typeof v === 'string' ? `${POE_SHORT[v]} ${wattsText(POE_CLASSES[v].pse)} W` : `PoE ${wattsText(v)} W`;
}
// One end's VLANs in words, as a list of parts: ['VLAN 10'] on an access
// port (as before trunks), ['Untagged 1', 'Tagged 10,20'] on a trunk, [] for
// nothing. VLAN stays English; Untagged and Tagged are translated.
function portVlanFacts(vlan, tagged) {
    const has = (v) => v !== null && v !== undefined && v !== '';
    if (!has(tagged)) return has(vlan) ? [`VLAN ${vlan}`] : [];
    return [has(vlan) ? `${t('Untagged')} ${vlan}` : '', `${t('Tagged')} ${tagged}`].filter(Boolean);
}
// What a switch's or an AP's PoE ports are asked for: the draw of every
// device in service or planned cabled (isExclusiveLink) into a port that
// records PoE, each device once, against the box's budget. Only a device
// that may hold a draw (canDrawPoe): a camera retyped as a VM keeps its
// draw in memory until it is saved, and is not charged. A device cabled to
// the PoE ports of two boxes is charged in full to each, on purpose: Topo
// does not know which one feeds it, and each must be able to when the
// other is down. A device on a
// port that records no PoE is not counted here (the poe-none check,
// poeFindings in js/diagnostics.js, is about it). -> { budget: n | null, used: n, devices: [ids], ports: how
// many ports record PoE }, or null for a box that records neither a budget
// nor a PoE port, so a file that never said anything about PoE shows none.
function poeLoad(node) {
    if (!node || !hasPortGrid(node)) return null;
    const budget = asPoeBudget(node.poeBudget);
    const ports = Object.keys(node.portAttrs || {}).filter((id) => portAttrOf(node, id).poe !== null).length;
    if (budget === undefined && !ports) return null;
    const seen = new Set();
    let used = 0;
    linksAtNode(node.id).forEach((l) => {
        if (!isExclusiveLink(l)) return;
        const mine = ifaceIdOn(l, node.id);
        if (!PORT_ID_RE.test(mine || '') || portAttrOf(node, mine).poe === null) return;
        const far = getNode(l.source === node.id ? l.target : l.source);
        if (!far || far.id === node.id || seen.has(far.id) || isRetired(far) || !canDrawPoe(far.type)) return;
        const draw = asPoeDraw(far.poeDraw);
        if (draw === undefined) return;
        seen.add(far.id);
        used += draw;
    });
    return { budget: budget === undefined ? null : budget, used: Math.round(used * 100) / 100, devices: [...seen], ports };
}
// The live line under the budget and the port map's heading: "PoE: 47 of
// 120 W", or with no budget recorded "PoE: 47 W drawn".
function poeLoadText(load) {
    if (!load) return '';
    return load.budget === null ? t('PoE: {used} W drawn', { used: wattsText(load.used) })
        : t('PoE: {used} of {budget} W', { used: wattsText(load.used), budget: wattsText(load.budget) });
}

// The VLANs one end of a cable says it carries: a faceplate port (pN on a
// switch or an AP) by its portAttrs, any other interface by its own vlan and
// tagged, a bond member by its bond's. An interface with no vlan of its own
// is on its address's declared network's VLAN. -> { untagged: n | null,
// tagged: Set | 'all' | null, known, derived }: known is false when nothing
// is recorded, and such an end carries every VLAN (endCarries), so a file
// that never said anything about VLANs has nothing to disagree about.
// derived is true when the untagged VLAN is only the address's subnet's
// (nothing typed on the interface): what that NIC sends, but no fact anyone
// recorded about the cable, so vlanPath walks through such an end.
function portVlans(node, ifaceId) {
    const none = { untagged: null, tagged: null, known: false };
    if (!node) return none;
    const read = (untagged, taggedText, derived) => {
        const list = taggedText ? parseVlanList(taggedText) : null;
        const tagged = list ? (list.all ? 'all' : list) : null;
        const has = untagged !== undefined && untagged !== null;
        return { untagged: has ? untagged : null, tagged, known: has || !!tagged, derived: !!derived && has };
    };
    // A bond member reads its bond's VLANs when the bond records any: a
    // switch's LAG is a bond whose members are its pN ports, and a member port
    // with facts of its own but a silent bond keeps its own.
    const bond = bondOf(node, ifaceId);
    const bondSays = !!bond && !ifaceIsWireless(bond) && (asVlan(bond.vlan) !== undefined || asVlanList(bond.tagged) !== undefined);
    if (!bondSays && hasPortGrid(node) && PORT_ID_RE.test(ifaceId || '')) {
        const a = portAttrOf(node, ifaceId);
        return read(a.vlan === null ? undefined : a.vlan, a.tagged);
    }
    const iface = bond || ifaceOn(node, ifaceId);
    if (!iface || ifaceIsWireless(iface)) return none;
    let untagged = asVlan(iface.vlan);
    const taggedText = asVlanList(iface.tagged);
    const derived = untagged === undefined;
    if (untagged === undefined) {
        const p = parseValidCIDR(typeof iface.ip === 'string' ? iface.ip.trim() : '');
        const net = p ? networkOfIp(p.ip) : null;
        untagged = net ? asVlan(net.vlan) : undefined;
        // An address on a VLAN the interface lists as tagged is an SVI on a
        // trunk (an L3 switch's uplink, a router on a stick): that VLAN
        // travels tagged, so the subnet says nothing about the native one.
        if (untagged !== undefined && taggedText && vlanListHas(parseVlanList(taggedText), untagged)) untagged = undefined;
    }
    return read(untagged, taggedText, derived);
}
// Whether that end carries VLAN v: it records nothing, it is v untagged, or
// v is among its tagged ones.
function endCarries(node, ifaceId, v) {
    const e = portVlans(node, ifaceId);
    return !e.known || e.untagged === v || e.tagged === 'all' || (e.tagged instanceof Set && e.tagged.has(v));
}

// Whether an end lets VLAN v through when a walk crosses it (vlanPath, and
// the Trace's VLAN tick in reachL2Domain, js/diagnostics.js): as endCarries,
// and also when its only VLAN is its address's subnet's (nothing typed on
// it, no tagged list): that records nothing about the cable (a router drawn
// with one cable for several subnets, as many files are), so it lets every
// VLAN through, as an unknown end does.
function endPassesVlan(node, ifaceId, v) {
    return vlansPass(portVlans(node, ifaceId), v);
}
// The same, on what portVlans read for the end (so a walk can keep it).
function vlansPass(e, v) {
    if (!e.known || (e.derived && e.tagged === null)) return true;
    return e.untagged === v || e.tagged === 'all' || (e.tagged instanceof Set && e.tagged.has(v));
}

// ---- vlanPath (docs/BACKLOG.md feature 4, stage 2a) ----
// Whether VLAN v gets from one device to another over the switched fabric:
// a breadth-first walk from fromId over cables and radio links (not VPN
// tunnels) into switches and access points, managed or not (isL2Forwarder:
// a management address never stops the walk), and over passthrough links,
// as l2DomainOf walks them. A link is crossed only when both its ends carry
// v (as endCarries reads them: an end that records nothing carries every
// VLAN, and so does a NIC whose only VLAN is its subnet's, so a file with no
// VLAN facts on its ports and interfaces walks as l2DomainOf does). It succeeds on reaching
// toId through an end of toId's that carries v. A retired device forwards
// nothing. -> { ok: true } | { ok: false, link, near, far }: the link that
// alone keeps v from toId (a trunk first; else the first link on the
// shortest VLAN-blind path that does not carry v; near is the end the VLAN
// still reaches) | null when not even a VLAN-blind path leads
// there (not a VLAN question, so the caller says nothing). No DOM.
function vlanPath(fromId, v, toId) {
    if (fromId === toId) return { ok: true };
    const hop = (link, curId) => {
        if (link.source === link.target || isOffNetMedium(effectiveMedium(link))) return null;
        const farId = link.source === curId ? link.target : link.source;
        const far = getNode(farId);
        if (!far || isRetired(far)) return null;
        const through = link.attachment === 'passthrough';
        if (farId !== toId && !isL2Forwarder(far) && !through) return null;
        return { farId, far };
    };
    // An end whose only VLAN is its address's subnet's records nothing
    // about the cable (a router drawn with one cable for several subnets,
    // as many files are): it lets every VLAN through, as an unknown end does.
    const endOk = (node, ifaceId) => endPassesVlan(node, ifaceId, v);
    const carries = (link, curId, farId) => endOk(getNode(curId), ifaceIdOn(link, curId)) && endOk(getNode(farId), ifaceIdOn(link, farId));
    // A walk from startId: aware crosses only links that carry v. -> the
    // parent map, and whether goal was reached (it stops there).
    const walk = (aware, startId, goal, hopOf) => {
        const parent = new Map([[startId, null]]);
        const queue = [startId];
        for (let i = 0; i < queue.length; i++) {
            const curId = queue[i];
            for (const link of linksAtNode(curId)) {
                const h = hopOf(link, curId);
                if (!h || parent.has(h.farId)) continue;
                if (aware && !carries(link, curId, h.farId)) continue;
                parent.set(h.farId, { link, from: curId });
                if (h.farId === goal) return { parent, reached: true };
                queue.push(h.farId);
            }
        }
        return { parent, reached: false };
    };
    const start = getNode(fromId);
    if (!start || isRetired(start)) return null;
    const near = walk(true, fromId, toId, hop);
    if (near.reached) return { ok: true };
    const blind = walk(false, fromId, toId, hop);
    if (!blind.reached) return null;
    // Where it stops: a link that would close the gap on its own, between
    // what v reaches from the start and what reaches toId carrying v (the
    // walk from toId's side, through forwarders, back to fromId). Among
    // those, a trunk (an end with a tagged list) before a cable set up as an
    // access link for another VLAN: that is the one meant to carry several.
    // Failing that, the first link on the shortest VLAN-blind path that
    // does not carry v.
    const back = (link, curId) => {
        if (link.source === link.target || isOffNetMedium(effectiveMedium(link))) return null;
        const farId = link.source === curId ? link.target : link.source;
        const far = getNode(farId);
        if (!far || isRetired(far)) return null;
        if (farId !== fromId && !isL2Forwarder(far) && link.attachment !== 'passthrough') return null;
        return { farId, far };
    };
    const far = walk(true, toId, fromId, back).parent;
    const trunkish = (link) => [link.source, link.target].some((id) => { const e = portVlans(getNode(id), ifaceIdOn(link, id)); return e.tagged !== null; });
    let gap = null;
    for (const curId of near.parent.keys()) {
        for (const link of linksAtNode(curId)) {
            const h = hop(link, curId);
            if (!h || !far.has(h.farId) || near.parent.has(h.farId) || carries(link, curId, h.farId)) continue;
            const pick = { link, near: curId, far: h.farId, trunk: trunkish(link) };
            if (!gap || (pick.trunk && !gap.trunk)) gap = pick;
        }
        if (gap && gap.trunk) break;
    }
    if (gap) return { ok: false, link: gap.link, near: gap.near, far: gap.far };
    const steps = [];
    for (let at = toId; blind.parent.get(at); at = blind.parent.get(at).from) steps.unshift(Object.assign({ to: at }, blind.parent.get(at)));
    const stop = steps.find((s) => !carries(s.link, s.from, s.to));
    return stop ? { ok: false, link: stop.link, near: stop.from, far: stop.to } : { ok: true };
}

const parseIpText = (s) => {
    const text = typeof s === 'string' ? s.trim() : '';
    if (!text || !isIpText(text)) return null;
    try { return ipaddr.parse(text); } catch (e) { return null; }
};
// The same, for a try block that reads a throw as "not an address".
const parseIpOrThrow = (s) => { const ip = parseIpText(s); if (!ip) throw new Error(`not an address: ${s}`); return ip; };
const sameIp = (a, b) => { const x = parseIpText(a), y = parseIpText(b); return !!(x && y && x.kind() === y.kind() && x.toString() === y.toString()); };
const dnsKey = (v) => parseDnsList(v).map((s) => (parseIpText(s) || { toString: () => s }).toString()).join(',');

// Every field added here is `omit: true` (see the schema's header): a
// network that never said its VLAN does not carry `vlan` at all.
const NETWORK_FIELDS = [
    { key: 'id', kind: 'raw', read: (v) => asOptionalText(v) || nextId('net'), label: 'ID', csv: 'network_id' },
    { key: 'cidr', kind: 'raw', read: readNetworkCidr, label: 'CIDR', keys: 'code', csv: 'cidr', table: 'show', validate: fieldOk.cidr },
    { key: 'name', kind: 'text', omit: true, label: 'Name', keys: 'name', csv: 'name', table: 'edit' },
    { key: 'vlan', kind: 'count', read: asVlan, write: asVlan, label: 'VLAN', keys: 'int', csv: 'vlan', table: 'edit',
      validate: (v) => v === undefined || isBlank(String(v)) || asVlan(v) !== undefined },
    { key: 'purpose', kind: 'text', omit: true, label: 'Purpose', keys: 'prose', csv: 'purpose', table: 'edit' },
    { key: 'gateway', kind: 'text', omit: true, label: 'Gateway', keys: 'code', csv: 'gateway', table: 'edit', validate: fieldOk.ip },
    { key: 'dns', kind: 'text', omit: true, label: 'DNS', keys: 'code', csv: 'dns', table: 'edit', validate: fieldOk.ipList },
    // DHCP is served on this network: a fact for the register and the report.
    // Nothing infers addresses from it.
    { key: 'dhcp', kind: 'flag', label: 'DHCP', csv: 'dhcp', table: 'edit' },
    // The DHCP pool, its first and last address (document v16, docs/BACKLOG.md
    // feature 2): typed text, kept as written the way a bad gateway is, so
    // nothing is lost on save; absent is no pool. What it means is
    // dhcpPoolOf()'s: counted only with DHCP on and both ends sound. Add
    // devices still hands out addresses from the bottom of the subnet, pool
    // or not (docs/BACKLOG.md "Decisions taken").
    { key: 'dhcpFirst', kind: 'text', omit: true, label: 'DHCP first', keys: 'code', csv: 'dhcp_first', table: 'edit', validate: fieldOk.ip },
    { key: 'dhcpLast', kind: 'text', omit: true, label: 'DHCP last', keys: 'code', csv: 'dhcp_last', table: 'edit', validate: fieldOk.ip },
    // Tri-state, as the interface flag it replaces was: unset draws the zone
    // of a private network and not of a public one.
    { key: 'drawZone', kind: 'tristate', label: 'Zone', csv: 'draw_zone' }
];

// Load: coerced through the table, and one record per subnet. A second row
// for a CIDR already declared is dropped (containment could not tell the two
// apart), and a repeated id is reminted rather than left to alias.
function normalizeNetworks(list) {
    const cidrs = new Set();
    // The CIDR filter first, so a record dropped for its CIDR never claims an id.
    const kept = (Array.isArray(list) ? list : [])
        .filter((n) => n && typeof n === 'object')
        .map((n) => readFields(NETWORK_FIELDS, n))
        .filter((n) => {
            if (!n.cidr || cidrs.has(n.cidr)) return false;
            cidrs.add(n.cidr);
            return true;
        });
    return keepIdsUnique(kept, 'net');
}
// Save: left out altogether when there are none, so a document that never
// declared a network serializes as it did before networks existed.
const serializeNetworks = (list) => (list && list.length ? list.map((n) => writeFields(NETWORK_FIELDS, n)) : undefined);
const makeNetwork = (cidr, id) => readFields(NETWORK_FIELDS, { id: id || nextId('net'), cidr });

// Parsed, and ordered most specific first, so the first network that contains
// an address is the one it belongs to: a /24 declared inside a /16 keeps its
// own hosts. Cached for the length of a lookup pass when it is the live list.
//
// Outside a pass it is cached too, per list, for as long as the list still
// holds the same network objects with the same cidrs. Every membership
// question (networkOfIp, so effectiveGw, the library card summary and the
// v2 -> v3 migration) comes here, and rebuilding means parsing every cidr and
// sorting: done per address it made opening a 600-device file take seconds.
// The check is a walk of the list comparing references, far cheaper than the
// parse it saves, and it notices a push, a removal, a replaced entry or an
// edited cidr, so nothing has to remember to invalidate it.
const _netTables = new WeakMap();
function networkTable(networks = state.networks) {
    const list = networks || [];
    const build = () => list
        .map((net) => ({ net, p: parseValidCIDR(net.cidr) }))
        .filter((e) => e.p)
        .sort((a, b) => b.p.prefix - a.p.prefix);
    if (lookupPass && networks === state.networks) return lookupPass.nets || (lookupPass.nets = build());
    if (!Array.isArray(networks)) return build();
    const hit = _netTables.get(networks);
    if (hit && hit.nets.length === list.length
        && hit.nets.every((n, i) => n === list[i] && hit.cidrs[i] === (n && n.cidr))) return hit.table;
    const table = build();
    _netTables.set(networks, { nets: list.slice(), cidrs: list.map((n) => n && n.cidr), table });
    return table;
}
const ipInParsed = (ip, p) => !!ip && ip.kind() === p.kind && ip.match(p.cidrObj);
function networkOfIp(ip, networks = state.networks) {
    const addr = typeof ip === 'string' ? parseIpText(ip) : ip;
    if (!addr) return null;
    const hit = networkTable(networks).find((e) => ipInParsed(addr, e.p));
    return hit ? hit.net : null;
}
const networkById = (id) => state.networks.find((n) => n.id === id) || null;

// The network a device's gateway or DNS ('gateway' | 'dns') comes from: the
// first of its addresses, in interface order, whose network names one. A
// network this device is itself the gateway of is skipped: nothing routes
// through itself.
//
// A routing device (router, firewall, L3 switch…) inherits neither. Its
// gateway is its own default route and its DNS its own upstream resolver:
// configuration of the device, not something a network hands it. Inherited,
// it depended on which of its networks happened to come first (a router whose
// LAN names a firewall as gateway took the LAN's, not its uplink's), and
// editing a LAN's gateway silently moved the router's own default route off
// the internet. So a router keeps what it says, the migration leaves it on
// the router (clearInherited asks this function), and a blank one is blank.
function inheritingNetwork(node, key, networks = state.networks) {
    if (!node || isRoutingDevice(node.type)) return null;
    const own = getValidIps(node);
    if (!own.length) return null;
    const mine = new Set(own.map((p) => p.ip.toString()));
    for (const p of own) {
        const net = networkOfIp(p.ip, networks);
        if (!net) continue;
        const gw = parseIpText(net.gateway);
        if (gw && mine.has(gw.toString())) continue;
        if (!isBlank(net[key])) return net;
    }
    return null;
}
// The first network the device is a client of (not its gateway), named or
// not: where its DNS vote goes in adoptSubnets().
function clientNetwork(node, networks = state.networks) {
    const own = getValidIps(node);
    const mine = new Set(own.map((p) => p.ip.toString()));
    for (const p of own) {
        const net = networkOfIp(p.ip, networks);
        const gw = net && parseIpText(net.gateway);
        if (net && !(gw && mine.has(gw.toString()))) return net;
    }
    return null;
}

// { value, network }: the value in force and where it came from (network is
// null for the device's own override, or when there is none).
function gatewaySource(node, networks = state.networks) {
    const own = asText(node && node.gw).trim();
    if (own) return { value: own, network: null };
    const net = node ? inheritingNetwork(node, 'gateway', networks) : null;
    return { value: net ? net.gateway.trim() : '', network: net };
}
function dnsSource(node, networks = state.networks) {
    const own = asText(node && node.dns).trim();
    if (own) return { value: own, network: null };
    const net = node ? inheritingNetwork(node, 'dns', networks) : null;
    return { value: net ? net.dns.trim() : '', network: net };
}
function effectiveOf(node) {
    if (!node) return { gw: '', dns: '' };
    const memo = lookupPass && inLookupDoc(node) ? lookupPass.eff : null;
    if (memo && memo.has(node)) return memo.get(node);
    const out = { gw: gatewaySource(node).value, dns: dnsSource(node).value };
    if (memo) memo.set(node, out);
    return out;
}
// The one way to ask what gateway / DNS servers a device uses.
const effectiveGw = (node) => effectiveOf(node).gw;
const effectiveDns = (node) => effectiveOf(node).dns;

// Who is on a network, and with which addresses: every device holding an
// address whose most specific declared network is this one.
function networkMembers(net, nodes = state.nodes, networks = state.networks) {
    const out = [];
    nodes.forEach((node) => {
        const addrs = getValidIps(node).filter((p) => networkOfIp(p.ip, networks) === net);
        if (addrs.length) out.push({ node, addrs });
    });
    return out;
}

// The subnets the addressing implies that no declared network covers, in the
// order they are first met: what a migration declares, and what the Subnets
// tab offers to declare. A cloud stands for the outside (the internet, an ISP,
// another site), so its address says nothing about this site's networks; it
// never drew a zone either.
function undeclaredSubnets(nodes = state.nodes, networks = state.networks) {
    const out = new Map();
    nodes.forEach((node) => {
        if (!node || node.type === 'cloud') return;
        getValidIps(node).forEach((p) => {
            if (networkOfIp(p.ip, networks)) return;
            if (!out.has(p.networkStr)) out.set(p.networkStr, { cidr: p.networkStr, kind: p.kind, isPrivate: p.isPrivate, nodeIds: [] });
            const entry = out.get(p.networkStr);
            if (!entry.nodeIds.includes(node.id)) entry.nodeIds.push(node.id);
        });
    });
    return [...out.values()];
}

// Declare a network for every subnet the addressing implies and nothing covers
// yet, give each new one the gateway and DNS its devices agree on, and clear
// the device copies that are now simply inherited. The migration runs it over
// a whole old document; a stamped block and the setup wizard run it over the
// devices they just placed (opts.nodeIds), so what they bring in is described
// the same way an old document is.
//
// Agreement is a majority, ties to the first device drawn. A gateway votes
// only for a network of the device that contains it (one outside every
// subnet of its device is a fault, and stays on that device for the
// diagnostics to report). DNS votes come from clients only: a router's DNS
// field is its own upstream resolver, not what a client behind it is handed
// (the rule dnsForSubnet() in js/app.js always applied). Only new networks
// take votes: a network somebody declared says what it says.
//
// What a device keeps is exactly what differs from what it would inherit, so
// its effective gateway and DNS are unchanged — except on a device that had
// none, which now has its network's. That is the point of declaring one.
// A routing device inherits nothing (inheritingNetwork), so its gateway and
// DNS stay on it as written; its gateway still votes for its uplink network.
//
// Mutates `nodes` and `networks` in place (plain documents and live state
// alike). opts.mint names new networks (the migration's are deterministic).
function adoptSubnets(nodes, networks, opts = {}) {
    const mint = opts.mint || (() => nextId('net'));
    const inScope = (n) => n && typeof n === 'object' && (!opts.nodeIds || opts.nodeIds.has(n.id));
    const scoped = nodes.filter(inScope);
    const fresh = undeclaredSubnets(scoped, networks).map((s) => makeNetwork(s.cidr, mint()));
    networks.push(...fresh);
    voteNetworks(scoped, networks, new Set(fresh));
    clearInherited(scoped, networks);
    return fresh;
}

// The votes: each network in `fresh` takes the gateway and the DNS its
// devices (`nodes`) agree on. See adoptSubnets() for who votes for what.
function voteNetworks(nodes, networks, fresh) {
    const tally = (votes, net, value) => {
        if (!votes.has(net)) votes.set(net, new Map());
        const box = votes.get(net);
        box.set(value, (box.get(value) || 0) + 1);
    };
    const winner = (box) => {
        let best = '', most = 0;
        box.forEach((count, value) => { if (count > most) { best = value; most = count; } });
        return best;
    };

    const gwVotes = new Map();
    nodes.forEach((n) => {
        const gw = parseIpText(n.gw);
        if (!gw) return;
        const own = getValidIps(n);
        if (own.some((p) => p.ip.toString() === gw.toString())) return;   // its own address: a fault, not a gateway
        const net = own.map((p) => networkOfIp(p.ip, networks)).find((x) => x && fresh.has(x) && networkOfIp(gw, [x]));
        if (net) tally(gwVotes, net, gw.toString());
    });
    gwVotes.forEach((box, net) => { net.gateway = winner(box); });

    const dnsVotes = new Map();
    nodes.forEach((n) => {
        if (isRoutingDevice(n.type) || isBlank(n.dns)) return;
        const net = clientNetwork(n, networks);
        if (net && fresh.has(net)) tally(dnsVotes, net, parseDnsList(n.dns).join(', '));
    });
    dnsVotes.forEach((box, net) => { net.dns = winner(box); });
}

// Each device keeps a gateway or DNS of its own only where it differs from
// what it would inherit; a copy of its network's is cleared.
function clearInherited(nodes, networks) {
    nodes.forEach((n) => {
        if (!isBlank(n.gw)) {
            const from = inheritingNetwork(n, 'gateway', networks);
            if (from && sameIp(from.gateway, n.gw)) n.gw = '';
        }
        if (!isBlank(n.dns)) {
            const from = inheritingNetwork(n, 'dns', networks);
            if (from && dnsKey(from.dns) === dnsKey(n.dns)) n.dns = '';
        }
    });
}

// Declare one subnet ("10.0.1.0/24") as a network on the live document, the
// way adoptSubnets() would: the gateway and DNS its devices agree on, and
// their copies cleared. When no device names a gateway, a routing device on
// the subnet is the one the drawing says, as gatewayForSubnet() in js/app.js
// always took it. The Subnets tab's Declare and a device spawned onto an
// undeclared subnet both come here. Returns the network (an existing one when
// the subnet is already declared), or null for something that is not a subnet.
function declareSubnet(cidr) {
    const p = typeof cidr === 'string' ? parseValidCIDR(cidr) : null;
    if (!p) return null;
    const have = state.networks.find((n) => n.cidr === p.networkStr);
    if (have) return have;
    const onIt = state.nodes.filter((n) => n.type !== 'cloud' && getValidIps(n).some((x) => x.networkStr === p.networkStr));
    const net = makeNetwork(p.networkStr);
    voteNetworks(onIt, state.networks.concat(net), new Set([net]));
    if (isBlank(net.gateway)) {
        const router = onIt.find((n) => isRoutingDevice(n.type));
        const at = router && getValidIps(router).find((x) => x.networkStr === p.networkStr);
        if (at) net.gateway = at.ip.toString();
    }
    state.networks.push(net);
    clearInherited(onIt, state.networks);
    return net;
}

// What a network is called on screen: its name, else its address.
const networkLabel = (net) => (net ? (isBlank(net.name) ? net.cidr : net.name.trim()) : '');

// ---- Addresses as numbers ----
// BigInt, so one piece of arithmetic serves IPv4 and IPv6: a renumber keeps
// host bits, and the next free address counts up from the network address.
const ipToBig = (ip) => ip.toByteArray().reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
function bigToIp(big, kind) {
    const bytes = [];
    for (let i = 0; i < (kind === 'ipv6' ? 16 : 4); i++) { bytes.unshift(Number(big & 255n)); big >>= 8n; }
    return ipaddr.fromByteArray(bytes);
}
const hostBits = (p) => (p.kind === 'ipv6' ? 128 : 32) - p.prefix;
// The network address as a number. Not cidrObj[0]: a CIDR parsed from a host
// address ("10.0.1.7/24") keeps the host there.
const netBase = (p) => ipToBig(ipaddr.parse(p.networkStr.split('/')[0]));
// The addresses a host may hold: all but the network and broadcast addresses
// of an IPv4 subnet, except on a /31 or /32 (RFC 3021), where every one is a
// host. IPv6 has no broadcast; its subnet-router anycast (the all-zero host)
// is left out the same way.
function usableRange(p) {
    const base = netBase(p);
    const size = 1n << BigInt(hostBits(p));
    if (p.kind === 'ipv4' && p.prefix >= 31) return { first: base, last: base + size - 1n, size };
    if (p.kind === 'ipv6') return { first: base + 1n, last: base + size - 1n, size: size - 1n };
    return { first: base + 1n, last: base + size - 2n, size: size - 2n };
}

// The addresses taken anywhere on the map, plus a network's own gateway and
// resolvers: the gateway is often not drawn, and handing its address to the
// next device would be a conflict nobody could see. A retired device's address
// is not taken: it is off the network, and its address is the one its
// replacement is meant to get (the conflict findings agree, js/diagnostics.js).
function takenAddresses(net) {
    const taken = new Set();
    state.nodes.forEach((n) => { if (!isRetired(n)) getValidIps(n).forEach((p) => taken.add(p.ip.toString())); });
    if (net) [net.gateway, ...parseDnsList(net.dns)].forEach((s) => { const ip = parseIpText(s); if (ip) taken.add(ip.toString()); });
    return taken;
}

// The first free host address in a subnet ("10.0.1.0/24" or a declared
// network's cidr), or null when it is full. Bounded, so a /8 with nothing
// free near the bottom cannot hang the tab.
function nextFreeAddress(cidr, net = networkOfIp(String(cidr || '').split('/')[0])) {
    return freeAddresses(cidr, 1, net)[0] || null;
}
// The first `count` free host addresses, in order: what "Add devices" hands a
// dozen new phones (js/add.js). Fewer come back when the subnet runs out, and
// the same bound applies, counted over every address looked at.
function freeAddresses(cidr, count, net = networkOfIp(String(cidr || '').split('/')[0])) {
    const p = parseValidCIDR(cidr);
    if (!p || !(count > 0)) return [];
    const { first, last } = usableRange(p);
    const taken = takenAddresses(net && net.cidr === p.networkStr ? net : null);
    const out = [];
    let tries = 0;
    for (let h = first; h <= last && out.length < count && tries < 65536; h++, tries++) {
        const ip = bigToIp(h, p.kind).toString();
        if (!taken.has(ip)) out.push(ip);
    }
    return out;
}

// The device types that keep one address for good, which a DHCP server must
// never hand to somebody else: the routing and infrastructure gear (routers,
// firewalls, layer-3 switches, edge and VPN gateways, load balancers, the
// cloud), switches and access points (their management address), servers,
// printers, cameras and imaging modalities (a DICOM node is configured by its
// address on the PACS). Everything else (PCs, phones, IoT, VoIP handsets, VMs,
// containers, custom devices) is a client that may take a pool address.
// The owner's option C (docs/BACKLOG.md "Decisions taken", 2026-11-05).
const FIXED_ADDRESS_TYPES = new Set(['router', 'firewall', 'l3switch', 'edge', 'vpn', 'loadbalancer', 'cloud',
    'switch', 'ap', 'server', 'printer', 'camera', 'dicom']);
const keepsFixedAddress = (type) => FIXED_ADDRESS_TYPES.has(type);

// Hands out a subnet's free addresses one at a time, stepping round its
// declared DHCP pool for the devices that keep a fixed address: what Add
// devices, bulk Move and a single device dropped onto a switch use when the
// subnet's network records a pool that counts (dhcpPoolOf().valid). null
// when it records none, or one that does not count: the callers then hand
// out from the bottom exactly as freeAddresses() always has.
//   next(fixed) -> { ip, kept, pooled } | null
//     A client (fixed false) takes the lowest free address, pool or not. A
//     fixed device takes the lowest free one too when that is outside the
//     pool; when it is inside, the lowest free one outside instead (kept),
//     and when none is left outside, the lowest free one inside (pooled).
//   pool: the dhcpPoolOf() description, for the preview's words.
// opts.exclude: addresses already promised (Add devices' cabled ones, which
// its radio ones must not be handed again). Bounded like freeAddresses: each
// cursor looks at no more than 65536 addresses, and the pool is jumped over,
// never walked.
function poolDealer(cidr, opts = {}) {
    const p = parseValidCIDR(cidr);
    if (!p) return null;
    const net = opts.net !== undefined ? opts.net : networkOfIp(String(cidr || '').split('/')[0]);
    const own = net && net.cidr === p.networkStr ? net : null;
    const def = own ? dhcpPoolOf(own, p) : null;
    if (!def || !def.valid) return null;
    const taken = takenAddresses(own);
    (opts.exclude || []).forEach((ip) => taken.add(ip));
    const { first, last } = usableRange(p);
    const inPool = (h) => h >= def.firstBig && h <= def.lastBig;
    let any = first, anyTries = 0, out = first, outTries = 0;
    const lowest = () => {
        for (; any <= last && anyTries < 65536; any++, anyTries++) {
            if (!taken.has(bigToIp(any, p.kind).toString())) return any;
        }
        return null;
    };
    const lowestOutside = () => {
        for (; out <= last && outTries < 65536; out++, outTries++) {
            if (inPool(out)) { out = def.lastBig; continue; }
            if (!taken.has(bigToIp(out, p.kind).toString())) return out;
        }
        return null;
    };
    const take = (h, extra) => { const ip = bigToIp(h, p.kind).toString(); taken.add(ip); return { ip, kept: false, pooled: false, ...extra }; };
    return {
        pool: def,
        next(fixed) {
            const low = lowest();
            if (low === null) return null;
            if (!fixed || !inPool(low)) return take(low);
            const away = lowestOutside();
            return away !== null ? take(away, { kept: true }) : take(low, { pooled: true });
        }
    };
}
// A pool as the preview writes it: "10.0.1.100–10.0.1.199".
const poolRangeText = (def) => `${def.first}–${def.last}`;

// The next `count` faceplate ports a new cable could take on a switch or an
// AP, in port order: the free ones on the faceplate first, then the ones past
// it. `past` is how many of those lie beyond an explicit faceplate, which the
// findings report as a port overflow; an implicit faceplate grows by being
// plugged into (DEFAULT_PORT_COUNT), so nothing is past it.
// The faceplate's free ones are portCapacity()'s, so what Add devices hands
// out is what the panel, the inventory and the port map call free.
function freePorts(node, count) {
    if (!hasPortGrid(node) || !(count > 0)) return { ids: [], past: 0 };
    const cap = portCapacity(node);
    const total = cap.total;
    const ids = cap.freeIds.slice(0, count);
    let next = Math.max(total, highestPortInUse(node));
    let past = 0;
    while (ids.length < count) { ids.push(`p${++next}`); if (hasExplicitPortCount(node)) past++; }
    return { ids, past };
}

// How full a faceplate is: the one count of a switch's or an AP's ports that
// the node panel (evaluatePorts, js/diagnostics.js), the inventory
// (portUsage) and the port map (reportPortMaps, js/report.js) all print, so a
// "used port" means the same in each. A faceplate port is used when a link
// lands on it, whatever its medium (a numbered port is a socket: a link bound
// to one is a cable there, even one an AP-to-client guess would call radio),
// or it is a bond or a bond's member (portUsedTest); it is free otherwise, which is
// exactly what freePorts() hands out, in the same order (freeIds). Wireless
// clients on an AP's radio are not ports. A link past the faceplate (a count
// lowered by an older build, an overflow) is counted in `used` and in `past`,
// so used can exceed total, and free never goes below 0.
//   explicit   the count was set; an implicit one is max(default, highest
//              port in use), grows by being plugged into, and so is never
//              nearly full or full (its real size is not known);
//   nearlyFull an explicit faceplate of at least PORT_CAPACITY_MIN ports with
//              at most max(1, floor(total / 10)) free;
//   full       an explicit faceplate with none free.
// null for a device without a port grid.
const PORT_CAPACITY_MIN = 4;
// The "used port" test itself, for one node, read off its links once: a link
// lands on the port, or the port is a bond or a bond's member (a LAG's ports
// are taken by the LAG, cabled yet or not). portCapacity() counts with it and
// bulk Move to switch (js/bulk.js) hands out ports by it, so neither gives
// out a port the other calls used.
function portUsedTest(node) {
    const busy = new Set();
    linksAtNode(node.id).forEach((l) => busy.add(ifaceIdOn(l, node.id)));
    const test = (id) => busy.has(id) || isBond(explicitIface(node, id)) || isBondMember(node, id) || portUsedAway(node, id);
    test.busy = busy;
    return test;
}
function portCapacity(node) {
    if (!hasPortGrid(node)) return null;
    const total = portCountOf(node);
    const explicit = hasExplicitPortCount(node);
    const isUsed = portUsedTest(node);
    const freeIds = [];
    let used = 0, cabledIn = 0;
    for (let p = 1; p <= total; p++) {
        const id = `p${p}`;
        if (isUsed.busy.has(id)) cabledIn++;
        if (isUsed(id)) used++; else freeIds.push(id);
    }
    let past = 0;
    isUsed.busy.forEach((id) => { const m = /^p(\d+)$/.exec(id || ''); if (m && Number(m[1]) > total) past++; });
    const free = freeIds.length;
    const nearlyFull = explicit && total >= PORT_CAPACITY_MIN && free <= Math.max(1, Math.floor(total / 10));
    // cables: the numbered ports a link lands on, on the faceplate or past it,
    // bonds left out: the number the port-overflow finding prints as cables.
    return { total, explicit, used: used + past, past, cables: cabledIn + past, free, freeIds, nearlyFull, full: explicit && free === 0 };
}
// Whether a switch or an AP gets the port-capacity note (capacityFindings,
// js/diagnostics.js), which the report's Capacity section, the Simple
// summary's Room to grow line and has:full (js/query.js) read too: in service
// or planned (a retired box is off the network), its faceplate explicit and
// nearly full or full (portCapacity), and not already past it. A cable past
// the faceplate, or more cables than ports, is evaluatePorts' critical
// finding, and one problem gets one finding. Its portCapacity(), or null.
function portCapacityNote(node) {
    if (!node || isRetired(node)) return null;
    const cap = portCapacity(node);
    return cap && cap.nearlyFull && !cap.past && cap.cables <= cap.total ? cap : null;
}
// Port numbers as ranges, the way the box names them: "3, 5–8". The port
// map's Free line and the capacity note write free ports this way.
function portRangeText(node, nums) {
    const runs = [];
    [...nums].sort((a, b) => a - b).forEach((n) => {
        const last = runs[runs.length - 1];
        if (last && last[1] === n - 1) last[1] = n; else if (!last || last[1] !== n) runs.push([n, n]);
    });
    return runs.map(([a, b]) => (a === b ? portNameOf(node, a) : `${portNameOf(node, a)}–${portNameOf(node, b)}`)).join(', ');
}

// How much of a subnet is used and free, counted the way freeAddresses()
// hands addresses out, so "free" is what Add devices can really give: an
// address is used when an in-service device anywhere on the map holds it
// (a member, or a device of a network declared inside this one) or it is the
// network's own gateway or a DNS server, which is often not drawn (the
// takenAddresses rule). Only the usable range counts (usableRange: not the
// network or broadcast address). `reserved` lists the gateway and DNS
// addresses inside the range that no in-service device holds: the ones that
// made "free" one too high before. Takes a declared network, or an implied
// subnet's CIDR (the network declared with exactly that range lends its
// gateway and DNS, as in freeAddresses). Counted with a set and range
// arithmetic, never by walking the addresses, so a /8 costs what a /24 does.
// size and free are null past 2^24 addresses (an IPv6 /64 is shown as 2^64).
// pool is the DHCP pool's split (dhcpPoolOf), null when the network records
// none: { first, last, valid, problem } as dhcpPoolOf says, and when it is
// valid also its size, how many of its addresses are recorded as used
// (devices and the network's own gateway and DNS: recorded, never leases,
// which Topo cannot see) and how many are free; fixed is the part outside a
// valid pool, which is the whole subnet while there is none or it does not
// count. null when the range does not parse.
const SUBNET_COUNTABLE_MAX = 1n << 24n;
function subnetCapacity(netOrCidr) {
    const cidr = typeof netOrCidr === 'string' ? netOrCidr : netOrCidr && netOrCidr.cidr;
    const p = parseValidCIDR(cidr);
    if (!p) return null;
    let net = typeof netOrCidr === 'string' ? networkOfIp(String(cidr).split('/')[0]) : netOrCidr;
    if (net && parseValidCIDR(net.cidr)?.networkStr !== p.networkStr) net = null;
    const range = usableRange(p);
    const bigIn = (ip) => {
        if (!ip || ip.kind() !== p.kind) return null;
        const big = ipToBig(ip);
        return big >= range.first && big <= range.last ? big : null;
    };
    const held = new Map();   // address text -> its number, in the usable range
    state.nodes.forEach((n) => { if (!isRetired(n)) getValidIps(n).forEach((a) => { const big = bigIn(a.ip); if (big !== null) held.set(a.ip.toString(), big); }); });
    const reserved = [], reservedBig = [];
    if (net) [net.gateway, ...parseDnsList(net.dns)].forEach((text) => {
        const ip = parseIpText(text);
        const big = bigIn(ip);
        if (big === null) return;
        const key = ip.toString();
        if (!held.has(key) && !reserved.includes(key)) { reserved.push(key); reservedBig.push(big); }
    });
    const used = held.size + reserved.length;
    const countable = range.size <= SUBNET_COUNTABLE_MAX;
    const size = countable ? Number(range.size) : null;
    const free = countable ? Math.max(0, size - used) : null;
    const def = net ? dhcpPoolOf(net, p) : null;
    if (!def || !def.valid) return { size, used, free, reserved, pool: def ? poolFacts(def) : null, fixed: { size, used, free } };
    // A valid pool: its part of the count, by range arithmetic on what is
    // held, never by walking it.
    let inPool = 0;
    const inside = (big) => big >= def.firstBig && big <= def.lastBig;
    held.forEach((big) => { if (inside(big)) inPool++; });
    reservedBig.forEach((big) => { if (inside(big)) inPool++; });
    const poolBig = def.lastBig - def.firstBig + 1n;
    const poolSize = poolBig <= SUBNET_COUNTABLE_MAX ? Number(poolBig) : null;
    const pool = Object.assign(poolFacts(def), { size: poolSize, used: inPool, free: poolSize === null ? null : Math.max(0, poolSize - inPool) });
    const fixedSize = countable && poolSize !== null ? size - poolSize : null;
    const fixedUsed = used - inPool;
    return { size, used, free, reserved, pool,
        fixed: { size: fixedSize, used: fixedUsed, free: fixedSize === null ? null : Math.max(0, fixedSize - fixedUsed) } };
}
const poolFacts = (def) => ({ first: def.first, last: def.last, valid: def.valid, problem: def.problem });

// A declared network's DHCP pool (NETWORK_FIELDS dhcpFirst, dhcpLast;
// document v16), or null when it records neither end. It counts (valid)
// only when DHCP is on, both ends are addresses of the subnet's family,
// both lie in its usable range (not the network or broadcast address) and
// the first is not after the last. Otherwise `problem` says why, first
// match in this order:
//   'off'       DHCP is not ticked: the pool is kept but not counted;
//   'nocidr'    the subnet's own CIDR does not parse: its own finding says
//               so, and the pool raises nothing until it does;
//   'half'      only one end is written;
//   'unreadable' an end is not an address;
//   'family'    an end is not the subnet's address family;
//   'outside'   an end is outside the subnet;
//   'edge'      it takes in the network or broadcast address;
//   'reversed'  it ends before it starts.
// first and last are the addresses as written (trimmed); firstBig and
// lastBig their numbers when they parse. p: the subnet parsed, when the
// caller has it.
function dhcpPoolOf(net, p = net && parseValidCIDR(net.cidr)) {
    if (!net || (isBlank(net.dhcpFirst) && isBlank(net.dhcpLast))) return null;
    const first = isBlank(net.dhcpFirst) ? '' : net.dhcpFirst.trim();
    const last = isBlank(net.dhcpLast) ? '' : net.dhcpLast.trim();
    const a = parseIpText(first), b = parseIpText(last);
    const out = { first, last, firstBig: a ? ipToBig(a) : null, lastBig: b ? ipToBig(b) : null, valid: false, problem: null };
    const say = (problem) => Object.assign(out, { problem });
    if (!first || !last) return say(net.dhcp ? 'half' : 'off');
    if (!a || !b) return say(net.dhcp ? 'unreadable' : 'off');
    if (!net.dhcp) return say('off');
    if (!p) return say('nocidr');
    if (a.kind() !== p.kind || b.kind() !== p.kind) return say('family');
    if (!ipInParsed(a, p) || !ipInParsed(b, p)) return say('outside');
    const range = usableRange(p);
    const lo = out.firstBig < out.lastBig ? out.firstBig : out.lastBig;
    const hi = out.firstBig < out.lastBig ? out.lastBig : out.firstBig;
    if (lo < range.first || hi > range.last) return say('edge');
    if (out.firstBig > out.lastBig) return say('reversed');
    out.valid = true;
    return out;
}
// The network's own gateway and DNS servers that lie inside its valid DHCP
// pool, as [{ role: 'gateway' | 'dns', ip }]: the classic way a server hands
// out the router's address. [] when there is no valid pool.
function poolClashes(net, def = dhcpPoolOf(net)) {
    if (!def || !def.valid) return [];
    const out = [];
    const check = (role, text) => {
        const ip = parseIpText(text);
        if (!ip || ip.kind() !== parseValidCIDR(net.cidr).kind) return;
        const big = ipToBig(ip);
        if (big >= def.firstBig && big <= def.lastBig && !out.some((c) => c.ip === ip.toString())) out.push({ role, ip: ip.toString() });
    };
    check('gateway', net.gateway);
    parseDnsList(net.dns).forEach((s) => check('dns', s));
    return out;
}
// What is wrong with a network's DHCP pool, in sentences, for the Subnets
// card's advice line and the 'dhcp-pool' finding's detail (one wording for
// both): its problem (dhcpPoolOf; 'off' is the card's own line, never a
// finding), then every gateway or DNS server inside it. [] when it is sound.
function poolProblemTexts(net, def = dhcpPoolOf(net)) {
    if (!def) return [];
    const range = `${def.first || '?'}–${def.last || '?'}`;
    const cidr = net.cidr;
    const said = {
        half: () => t('The DHCP pool of {cidr} needs both its first and its last address.', { cidr }),
        unreadable: () => t('The DHCP pool {range} has an end that is not an address.', { range }),
        family: () => t('The DHCP pool {range} is not the same address family as {cidr}.', { range, cidr }),
        outside: () => t('The DHCP pool {range} is outside {cidr}.', { range, cidr }),
        edge: () => t('The DHCP pool {range} takes in the network or broadcast address of {cidr}.', { range, cidr }),
        reversed: () => t('The DHCP pool {range} ends before it starts.', { range })
    };
    if (def.problem && said[def.problem]) return [said[def.problem]()];
    return poolClashes(net, def).map((c) => (c.role === 'gateway'
        ? t('The gateway {ip} is inside the DHCP pool {range}.', { ip: c.ip, range })
        : t('The DNS server {ip} is inside the DHCP pool {range}.', { ip: c.ip, range })));
}

// Whether a subnet gets the address-capacity note (capacityFindings,
// js/diagnostics.js), which the report's Capacity section, the Simple
// summary's Room to grow line and the table's Subnets tab read too: a
// countable IPv4 subnet (IPv6 never runs out by hand) of at least
// ADDRESS_CAPACITY_MIN usable addresses (a /29 or smaller is a transit link,
// full by design), with at most max(2, ceil(size / 10)) of them free: 26 of
// a /24, 2 of a /28. It measures the part outside the DHCP pool (fixed),
// which is the whole subnet while it has no valid pool; a subnet the pool
// fills completely has no fixed part to run out of, and one whose pool
// leaves fewer than ADDRESS_CAPACITY_MIN fixed addresses is full by design. Never a note on how
// full a pool is: Topo cannot see leases. Its subnetCapacity(), or null.
const ADDRESS_CAPACITY_MIN = 8;
// cap: its subnetCapacity() when the caller has it already.
function addressCapacityNote(netOrCidr, cap) {
    const cidr = typeof netOrCidr === 'string' ? netOrCidr : netOrCidr && netOrCidr.cidr;
    const p = parseValidCIDR(cidr);
    if (!p || p.kind !== 'ipv4') return null;
    if (cap === undefined) cap = subnetCapacity(netOrCidr);
    if (!cap || cap.size === null || cap.size < ADDRESS_CAPACITY_MIN) return null;
    const part = cap.fixed;
    if (!part.size) return null;
    // A fixed part under ADDRESS_CAPACITY_MIN beside a valid pool (gateway
    // .1, pool .2-.254) is full by design, like a /29 transit link.
    if (cap.pool && cap.pool.valid && part.size < ADDRESS_CAPACITY_MIN) return null;
    return part.free <= Math.max(2, Math.ceil(part.size / 10)) ? cap : null;
}
// The in-service devices holding an address in a subnet's usable range, in
// map order: what subnetCapacity() counts as used, by device. The
// address-capacity note names them, so accepting it reopens when another
// device joins.
function subnetHolders(cidr) {
    const p = parseValidCIDR(cidr);
    if (!p) return [];
    const range = usableRange(p);
    return state.nodes.filter((n) => !isRetired(n) && getValidIps(n).some((a) => {
        if (a.ip.kind() !== p.kind) return false;
        const big = ipToBig(a.ip);
        return big >= range.first && big <= range.last;
    }));
}

// The numbers the Subnets tab shows for one network: subnetCapacity()'s, so
// the card's "free" is what Add devices can hand out (its gateway and DNS
// count as used, drawn or not).
function networkStats(net) {
    const p = parseValidCIDR(net.cidr);
    const members = networkMembers(net);
    const cap = p ? subnetCapacity(net) : null;
    return {
        parsed: p, members, used: cap ? cap.used : 0,
        size: cap ? cap.size : null,
        free: cap ? cap.free : null,
        bits: p ? hostBits(p) : 0,
        pool: cap ? cap.pool : null, fixed: cap ? cap.fixed : null,
        next: p ? nextFreeAddress(net.cidr, net) : null
    };
}

// ---- Renumber ----
// Moving a whole network to another range is one operation on the network,
// not an edit to each of its devices: every member keeps its host bits
// (10.0.1.37 in 10.0.1.0/24 becomes 10.0.9.37 in 10.0.9.0/24), and every
// reference into the old range — device gateway and DNS overrides, every
// network's gateway and DNS — is rewritten the same way, so nothing is left
// pointing at the old addresses.
//
// planRenumber() only looks: it returns what would change and why it cannot,
// and the Subnets tab (js/networks.js) applies the plan as one batch, one
// undo step. Refused, with every reason, when the new range is not a network
// of the same family, overlaps another declared network, would leave a
// network declared inside this one behind, cannot hold a member's host bits,
// would turn a member into the network or broadcast address, or would give a
// member, or a gateway or DNS reference, an address another device already
// holds.
//
// Exactly another declared network's range is a merge into it (D434):
// plan.into is that network, the members move as in any renumber, this
// network's record goes, what it says that the other leaves blank fills the
// blank (plan.fill), where both say something the other's stays
// (plan.kept), and a Wi-Fi network on this one moves to the other.
function planRenumber(netId, cidrText) {
    const net = networkById(netId);
    const from = net && parseValidCIDR(net.cidr);
    const text = String(cidrText || '').trim();
    const to = text.includes('/') ? parseValidCIDR(text) : null;
    const errors = [];
    const plan = { net, from, to, errors, ifaces: [], refs: [], into: null, fill: [], kept: [] };
    if (!from) { errors.push(t('That subnet no longer exists.')); return plan; }
    if (!to) { errors.push(t('{cidr} is not a subnet with a prefix, like 10.0.9.0/24.', { cidr: text || '—' })); return plan; }
    if (to.kind !== from.kind) { errors.push(t('{cidr} is not the same address family as {from}.', { cidr: to.networkStr, from: from.networkStr })); return plan; }
    if (to.networkStr === from.networkStr) { errors.push(t('{cidr} is already this subnet\'s address.', { cidr: to.networkStr })); return plan; }

    const contains = (outer, inner) => outer.kind === inner.kind && outer.prefix <= inner.prefix
        && ipaddr.parse(inner.networkStr.split('/')[0]).match(outer.cidrObj);
    state.networks.forEach((other) => {
        const o = other === net ? null : parseValidCIDR(other.cidr);
        if (!o) return;
        // Exactly another network's range is its own refusal: "overlaps
        // itself" read as nonsense, and a parent network containing both
        // ranges would otherwise let two networks share one cidr.
        if (o.networkStr === to.networkStr) plan.into = other;
        else if (contains(from, o)) errors.push(t('{other} is declared inside this subnet and would be left behind.', { other: o.networkStr }));
        else if ((contains(o, to) || contains(to, o)) && !(contains(o, from) && contains(o, to))) {
            errors.push(t('{cidr} overlaps {other}, which is already declared.', { cidr: to.networkStr, other: o.networkStr }));
        }
    });

    const fromBase = netBase(from), toBase = netBase(to);
    const room = 1n << BigInt(hostBits(to));
    const toRange = usableRange(to);
    const moved = new Map();   // old address -> new address, both as text
    const move = (ip) => {
        const key = ip.toString();
        if (moved.has(key)) return moved.get(key);
        const offset = ipToBig(ip) - fromBase;
        let out = null;
        if (offset >= room) errors.push(t('{ip} does not fit in {cidr}.', { ip: key, cidr: to.networkStr }));
        else {
            const big = toBase + offset;
            if (big < toRange.first || big > toRange.last) errors.push(t('{ip} would become the network or broadcast address of {cidr}.', { ip: key, cidr: to.networkStr }));
            else out = bigToIp(big, to.kind).toString();
        }
        moved.set(key, out);
        return out;
    };
    const inFrom = (ip) => !!ip && ipInParsed(ip, from);

    // The members' interfaces. A member whose own prefix is the network's
    // takes the new prefix with it; one written with another prefix keeps
    // its own, as it was.
    const memberIps = new Set();
    networkMembers(net).forEach(({ node }) => (node.interfaces || []).forEach((iface) => {
        const p = parseValidCIDR(iface.ip);
        if (!p || networkOfIp(p.ip) !== net) return;
        memberIps.add(p.ip.toString());
        const ip = move(p.ip);
        if (ip) plan.ifaces.push({ node, iface, ip: `${ip}/${p.prefix === from.prefix ? to.prefix : p.prefix}` });
    }));
    // Somebody else already there.
    const holders = new Map();
    state.nodes.forEach((n) => getValidIps(n).forEach((p) => { if (!memberIps.has(p.ip.toString())) holders.set(p.ip.toString(), n); }));
    plan.ifaces.forEach((c) => {
        const clash = holders.get(c.ip.split('/')[0]);
        if (clash) errors.push(t('{ip} is already used by {name}.', { ip: c.ip.split('/')[0], name: clash.name || clash.id }));
    });

    // References into the old range, wherever they are.
    const refText = (value, list) => {
        const parts = list ? parseDnsList(value) : [String(value || '').trim()];
        let changed = false;
        const out = parts.map((s) => {
            const ip = parseIpText(s);
            if (!inFrom(ip)) return s;
            const to2 = move(ip);
            if (!to2) return s;
            changed = true;
            return to2;
        });
        return changed ? out.join(', ') : null;
    };
    const ref = (obj, key, list) => {
        if (isBlank(obj[key])) return;
        const v = refText(obj[key], list);
        if (v !== null) plan.refs.push({ obj, key, value: v });
    };
    state.nodes.forEach((n) => { ref(n, 'gw', false); ref(n, 'dns', true); });
    state.networks.forEach((n) => { ref(n, 'gateway', false); ref(n, 'dns', true); });
    // The DHCP pool's ends too (document v16), so it keeps its host bits.
    // A pool end is a range boundary, not an address anybody holds, so it
    // never goes through move(): it cannot refuse the renumber, clash with a
    // device, or count as a moved address. Both ends move together, or, when
    // either would not fit or would land on the network or broadcast
    // address, both stay as written and the dhcp-pool finding says so after.
    const poolEnd = (ip) => {
        if (!inFrom(ip)) return null;
        const offset = ipToBig(ip) - fromBase;
        if (offset >= room) return null;
        const big = toBase + offset;
        return big < toRange.first || big > toRange.last ? null : bigToIp(big, to.kind).toString();
    };
    state.networks.forEach((n) => {
        if (isBlank(n.dhcpFirst) && isBlank(n.dhcpLast)) return;
        const ends = ['dhcpFirst', 'dhcpLast'].filter((k) => !isBlank(n[k]))
            .map((k) => ({ key: k, ip: parseIpText(String(n[k]).trim()) }))
            .filter((e) => inFrom(e.ip));
        if (!ends.length) return;
        const out = ends.map((e) => poolEnd(e.ip));
        if (out.some((v) => !v)) return;
        ends.forEach((e, i) => plan.refs.push({ obj: n, key: e.key, value: out[i] }));
    });
    // A rewritten reference can land on somebody too: a gateway nobody drew
    // (10.0.1.1) moves to 10.0.9.1, which a device outside the network may
    // already hold. Members' own addresses were checked above; this is every
    // other address the plan moves.
    moved.forEach((ip, old) => {
        if (!ip || memberIps.has(old)) return;
        const clash = holders.get(ip);
        if (clash) errors.push(t('{ip} is already used by {name}.', { ip, name: clash.name || clash.id }));
    });

    // A merge: this network's details, as the renumber leaves them, against
    // the other's. Only a blank is filled; the id and the range are the
    // other's own.
    if (plan.into) {
        const after = (key) => { const r = plan.refs.find((x) => x.obj === net && x.key === key); return r ? r.value : net[key]; };
        const blank = (v) => v === undefined || v === null || v === false || isBlank(String(v));
        NETWORK_FIELDS.forEach(({ key, label }) => {
            if (key === 'id' || key === 'cidr') return;
            const mine = after(key), theirs = plan.into[key];
            if (blank(mine)) return;
            if (blank(theirs)) plan.fill.push({ key, value: mine });
            else if (String(mine).trim() !== String(theirs).trim()) plan.kept.push({ key, label, value: theirs, dropped: mine });
        });
    }

    // One reason once: two members that both do not fit say so twice.
    plan.errors = [...new Set(errors)];
    return plan;
}

// ============================================================================
// Wi-Fi (Review-Packs/Topo-wifi.md, document v12)
// ============================================================================
// Three records, each where the fact lives:
//   iface.radio   what a wireless interface's radio is: its standard and the
//                 bands it works on, with an AP's channel, width and power
//                 per band and the SSIDs it broadcasts there. { standard,
//                 bands: [{ band, channel, width, power, ssids }] }, every
//                 key optional. Kept on a wireless interface only (the
//                 IFACE_FIELDS row reads and writes it through
//                 ifaceIsWireless), so a NIC turned into a wired one does not
//                 carry a radio into a file or a sealed link.
//   doc.wifi      the Wi-Fi networks, a list of their own like the subnets:
//                 { id, ssid, security, bands, network, hidden }
//                 (WIFI_FIELDS). `network` is a declared subnet, which gives
//                 the VLAN through that subnet. There is no passphrase or PSK
//                 field, and there never will be (the owner's decision): a
//                 document travels in files and links, and a key written into
//                 one is a key given to everyone who ever holds it.
//   link.wifi     what one association is: { ssid, band, signal }, the SSID
//                 by its id in doc.wifi, the band, and the signal in dBm.
//
// Defaults and inference come before fields, so very little of it needs
// typing (the owner: "simplify the UI wherever possible"):
//   - a radio with no bands listed offers its standard's bands; with no
//     standard either it is unknown, and unknown is never a fault;
//   - an AP broadcasts on each band every SSID whose own bands include that
//     band, unless the band lists its SSIDs (apBandSsids);
//   - a Wi-Fi network is on every band unless it says otherwise;
//   - a link's SSID is the AP's only one when it broadcasts exactly one, and
//     its band the best band the client, the AP and the SSID all have
//     (linkWifiSsid, linkWifiBand). Neither is stored until somebody picks.
// Nothing here is checked: the checks are the diagnostics' (W2), which read
// these helpers, so a band the editor shows and a band a finding names are
// one answer.
//
// The vocabulary is the trade's and stays English in the full editor (SSID,
// WPA3, 5 GHz, 802.11ax, dBm): a standard is shown by its Wi-Fi Alliance
// name with the IEEE letters, "Wi-Fi 6 (802.11ax)".

// n, ac, ax, ax on 6 GHz (6E) and be, in the order they arrived. 'axe' is
// 6E: the same 802.11ax, and the one generation the letters cannot tell
// apart, so it has a key of its own.
const WIFI_STANDARDS = ['n', 'ac', 'ax', 'axe', 'be'];
const WIFI_STANDARD_INFO = {
    n: { name: 'Wi-Fi 4', ieee: '802.11n', bands: ['2.4', '5'], maxWidth: 40 },
    // An 802.11ac radio is 5 GHz only, but every Wi-Fi 5 access point and
    // card sold has an 802.11n radio beside it on 2.4 GHz, and that pair is
    // what "Wi-Fi 5" means on a box.
    ac: { name: 'Wi-Fi 5', ieee: '802.11ac', bands: ['2.4', '5'], maxWidth: 160 },
    ax: { name: 'Wi-Fi 6', ieee: '802.11ax', bands: ['2.4', '5'], maxWidth: 160 },
    axe: { name: 'Wi-Fi 6E', ieee: '802.11ax', bands: ['2.4', '5', '6'], maxWidth: 160 },
    be: { name: 'Wi-Fi 7', ieee: '802.11be', bands: ['2.4', '5', '6'], maxWidth: 320 }
};
// "Wi-Fi 6 (802.11ax)", or '' for no standard.
const wifiStandardName = (key) => { const s = WIFI_STANDARD_INFO[key]; return s ? s.name + ' (' + s.ieee + ')' : ''; };
// "Wi-Fi 6": the summary line's short form.
const wifiStandardShort = (key) => { const s = WIFI_STANDARD_INFO[key]; return s ? s.name : ''; };
// A standard however it is written: its key, its IEEE letters (802.11ax),
// its Wi-Fi name (Wi-Fi 6, wifi6e, 6E, 7), or the whole label this page
// prints. '' when it is none of them.
// Controllers also write "11ax" and the PHY names: HT, VHT, HE, EHT.
const WIFI_STANDARD_WORDS = { n: 'n', 4: 'n', ac: 'ac', 5: 'ac', ax: 'ax', 6: 'ax', axe: 'axe', '6e': 'axe', ax6e: 'axe', be: 'be', 7: 'be',
    ht: 'n', vht: 'ac', he: 'ax', eht: 'be' };
function wifiStandardWord(t) {
    const s = t.replace(/wi-?fi|802\.11|ieee|[\s_-]+/g, '').replace(/^11(?=[a-z])/, '');
    return Object.prototype.hasOwnProperty.call(WIFI_STANDARD_WORDS, s) ? WIFI_STANDARD_WORDS[s] : '';
}
function wifiStandardKey(v) {
    // "Wi-Fi 6E (802.11ax)": the name before the brackets says which, as
    // the letters inside cannot for 6 and 6E. Written the other way round,
    // "802.11ax (Wi-Fi 6E)", the letters outside read as plain 6, so a 6E
    // in the brackets wins: it is the more exact of the two answers.
    const t = asText(v).toLowerCase();
    const outside = wifiStandardWord(t.replace(/\(.*\)/, ''));
    const inner = t.match(/\((.*)\)/);
    return outside === 'ax' && inner && wifiStandardWord(inner[1]) === 'axe' ? 'axe' : outside;
}
const standardBands = (key) => (WIFI_STANDARD_INFO[key] ? WIFI_STANDARD_INFO[key].bands.slice() : null);

// The bands, low to high, and best first: a link left to its default goes on
// the highest band every side has, which is the faster and the less crowded.
const WIFI_BANDS = ['2.4', '5', '6'];
const WIFI_BANDS_BEST = ['6', '5', '2.4'];
const wifiBandName = (band) => (WIFI_BANDS.includes(band) ? band + ' GHz' : '');
// A band however it is written: 2.4, "2.4 GHz", 2g, 2, 24, 5g, 6e...
function wifiBandKey(v) {
    const s = asText(v).toLowerCase().replace(/\s+/g, '').replace(/ghz$|g$|e$/, '');
    if (['2.4', '2', '24', '2,4'].includes(s)) return '2.4';
    if (s === '5' || s === '6') return s;
    return '';
}
// A list of bands, from a list or from one cell ("2.4 5", "2.4 GHz, 5 GHz"):
// each once, low to high. An unknown word makes it null, so a cell that says
// something else is refused rather than read as fewer bands.
// "2,4 GHz" is 2.4 written with a decimal comma (Spanish, Portuguese,
// Russian), and is read as one band before the commas between bands are.
function wifiBandList(v) {
    const words = Array.isArray(v) ? v : asText(v).replace(/(^|[^\d.])2,4(?!\d)/g, '$12.4').replace(/ghz/gi, ' ').split(/[\s,;/+&]+/).filter(Boolean);
    const keys = words.map(wifiBandKey);
    if (keys.some((k) => !k)) return null;
    return WIFI_BANDS.filter((b) => keys.includes(b));
}

// A 20 MHz channel is the unit everything below counts in. Wider ones are
// bonded blocks of them, and two radios on overlapping blocks share the air.
const WIFI_WIDTHS = [20, 40, 80, 160, 320];
// A whole number, or a string of one with its unit around it ("80 MHz").
const asWifiNumber = (v, unit) => {
    const s = typeof v === 'string' ? v.trim().toLowerCase().replace(unit, '').trim() : v;
    const n = typeof s === 'string' && /^-?\d+$/.test(s) ? Number(s) : s;
    return Number.isInteger(n) ? n : undefined;
};
// Kept when it is a channel number at all, valid for its band or not: a 5
// GHz channel 13 is a slip somebody has to see, and the channel check says so
// (wifiChannelValid). Blank or 0 is "auto", which is no value.
const asWifiChannel = (v) => { const n = asWifiNumber(v, /^ch(annel)?\s*/); return n !== undefined && n >= 1 && n <= 255 ? n : undefined; };
// One of the widths, or none ("auto").
const asWifiWidth = (v) => { const n = asWifiNumber(v, /\s*mhz$/); return WIFI_WIDTHS.includes(n) ? n : undefined; };
// Transmit power in dBm, as a controller shows it: optional, a whole number.
const asWifiPower = (v) => { const n = asWifiNumber(v, /\s*dbm$/); return n !== undefined && n >= -20 && n <= 40 ? n : undefined; };
// The signal of an association in dBm, -100 to 0. A signal is never
// positive, so a 67 typed without its sign is -67, not a refusal.
const asWifiSignal = (v) => {
    let n = asWifiNumber(v, /\s*dbm$/);
    if (n !== undefined && n > 0 && n <= 100) n = -n;
    return n !== undefined && n >= -100 && n <= 0 ? n : undefined;
};

// 2.4 GHz: 1 to 14. 5 GHz: the 20 MHz channels a regulator has ever opened,
// 36 to 177. 6 GHz: 1 to 233 in steps of 4 (1, 5, 9...).
const WIFI_5G_CHANNELS = [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144,
    149, 153, 157, 161, 165, 169, 173, 177];
function wifiChannelValid(band, channel) {
    if (!Number.isInteger(channel)) return false;
    if (band === '2.4') return channel >= 1 && channel <= 14;
    if (band === '5') return WIFI_5G_CHANNELS.includes(channel);
    if (band === '6') return channel >= 1 && channel <= 233 && (channel - 1) % 4 === 0;
    return false;
}
// 2.4 GHz is at most 40 MHz wide, 320 MHz is 6 GHz only, and a standard is
// at most as wide as it can bond (Wi-Fi 4: 40, Wi-Fi 5 and 6: 160, Wi-Fi 7:
// 320). No width is auto, and no standard is unknown: neither is a fault.
function wifiWidthValid(band, width, standard) {
    if (width === undefined || width === null) return true;
    if (!WIFI_WIDTHS.includes(width)) return false;
    if (band === '2.4' && width > 40) return false;
    if (width === 320 && band !== '6') return false;
    const s = WIFI_STANDARD_INFO[standard];
    return !s || width <= s.maxWidth;
}
// The frequencies a channel of this width takes, [low, high] in MHz, or null
// when the channel is unknown or invalid. 2.4 GHz channels are 5 MHz apart
// and 22 MHz wide, which is why only 1, 6 and 11 stay clear of each other; a
// 40 MHz one there bonds the channel four above it (four below from 8 up,
// where above would leave the band). On 5 and 6 GHz a wide channel is the
// aligned block its primary falls in: 36-48 for 80 MHz on 36, 40, 44 or 48,
// and from 149 up the blocks start again at 149.
function wifiChannelSpan(band, channel, width) {
    if (!wifiChannelValid(band, channel)) return null;
    const w = WIFI_WIDTHS.includes(width) ? width : 20;
    if (band === '2.4') {
        const centre = channel === 14 ? 2484 : 2407 + 5 * channel;
        if (w < 40) return [centre - 11, centre + 11];
        const mid = channel <= 7 ? centre + 10 : centre - 10;
        return [mid - 20, mid + 20];
    }
    const block = 4 * (w / 20);
    const base = band === '5' ? (channel >= 149 ? 149 : 36) : 1;
    const lo = base + Math.floor((channel - base) / block) * block;
    const hi = lo + block - 4;
    const f0 = band === '5' ? 5000 : 5950;
    return [f0 + 5 * lo - 10, f0 + 5 * hi + 10];
}
// Two radios' channels share air: the same band and overlapping spans. a and
// b are { band, channel, width }; an unknown channel overlaps nothing.
function wifiChannelsOverlap(a, b) {
    if (!a || !b || a.band !== b.band) return false;
    const x = wifiChannelSpan(a.band, a.channel, a.width), y = wifiChannelSpan(b.band, b.channel, b.width);
    return !!x && !!y && x[0] < y[1] && y[0] < x[1];
}

// Security, by key. WEP and WPA (TKIP) are here only so that a real site can
// be written down as it is and then flagged.
const WIFI_SECURITY = ['open', 'owe', 'wpa2', 'wpa3', 'wpa2/3', 'wpa2-ent', 'wpa3-ent', 'wep', 'wpa'];
const WIFI_SECURITY_NAMES = { open: 'Open', owe: 'OWE (Enhanced Open)', wpa2: 'WPA2-Personal', wpa3: 'WPA3-Personal', 'wpa2/3': 'WPA2/WPA3-Personal',
    'wpa2-ent': 'WPA2-Enterprise', 'wpa3-ent': 'WPA3-Enterprise', wep: 'WEP', wpa: 'WPA (TKIP)' };
const wifiSecurityName = (key) => WIFI_SECURITY_NAMES[key] || '';
// A security mode however a controller or a person writes it: its key, its
// name, WPA2-PSK, SAE, "WPA2/WPA3", "Enhanced Open"... '' when none of them.
const WIFI_SECURITY_WORDS = {
    open: 'open', none: 'open', opn: 'open', owe: 'owe', enhancedopen: 'owe', oweenhancedopen: 'owe',
    wpa2: 'wpa2', wpa2personal: 'wpa2', wpa2psk: 'wpa2', wpa3: 'wpa3', wpa3personal: 'wpa3', wpa3sae: 'wpa3', sae: 'wpa3',
    'wpa2/3': 'wpa2/3', 'wpa2/wpa3': 'wpa2/3', 'wpa2/wpa3personal': 'wpa2/3', wpa2wpa3: 'wpa2/3', wpa3transition: 'wpa2/3', 'wpa2/3personal': 'wpa2/3',
    wpa2ent: 'wpa2-ent', wpa2enterprise: 'wpa2-ent', wpa2eap: 'wpa2-ent', wpa3ent: 'wpa3-ent', wpa3enterprise: 'wpa3-ent', wpa3eap: 'wpa3-ent',
    wep: 'wep', wpa: 'wpa', wpapsk: 'wpa', wpatkip: 'wpa', wpa1: 'wpa', wpapersonal: 'wpa',
    // WPA/WPA2 mixed still lets TKIP clients on: it is as weak as WPA.
    'wpa/wpa2': 'wpa', 'wpa/wpa2personal': 'wpa', wpawpa2: 'wpa', 'wpapsk/wpa2psk': 'wpa',
    'wpa2psk/wpa3sae': 'wpa2/3', 'wpa2/wpa3sae': 'wpa2/3',
    noencryption: 'open', unencrypted: 'open', unsecured: 'open', disabled: 'open'
};
// The cipher and the "mixed" a controller adds after the mode say nothing
// the mode does not ("WPA2 PSK AES", "WPA2/WPA3 Personal Mixed").
const WIFI_SECURITY_NOISE = /aes|ccmp(128|256)?|gcmp(128|256)?|mixed|mode/g;
function wifiSecurityKey(v) {
    const t = asText(v).toLowerCase();
    // As written first ("OWE (Enhanced Open)"), then without what the
    // brackets add ("WPA2-Personal (AES)", "Open (no encryption)"), then
    // without the cipher too.
    const tries = [t, t.replace(/\(.*?\)/g, '')].map((x) => x.replace(/[\s_()-]+/g, ''));
    tries.push(...tries.map((x) => x.replace(WIFI_SECURITY_NOISE, '')));
    const hit = tries.find((x) => x && Object.prototype.hasOwnProperty.call(WIFI_SECURITY_WORDS, x));
    if (hit) return WIFI_SECURITY_WORDS[hit];
    // WPA3 "transition" mode is WPA2/WPA3 however it is dressed: "WPA3
    // Transition", "WPA2/WPA3 Transitional", "WPA3-Personal Transition".
    return tries.some((x) => /^(wpa2\/?(wpa)?|wpa)3(personal|sae|psk)*transition(al)?$/.test(x)) ? 'wpa2/3' : '';
}

// ---- iface.radio ----
// Rebuilt key by key, as a bond is: nothing a hand-edited file puts inside
// it rides along. Bands once each, low to high. Left off altogether when it
// says nothing, so a radio nobody described carries no key.
function normalizeRadio(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const standard = wifiStandardKey(v.standard);
    const bands = [];
    (Array.isArray(v.bands) ? v.bands : []).forEach((b) => {
        const entry = b && typeof b === 'object' ? b : { band: b };
        const band = wifiBandKey(entry.band);
        if (!band || bands.some((x) => x.band === band)) return;
        const out = { band };
        const channel = asWifiChannel(entry.channel), width = asWifiWidth(entry.width), power = asWifiPower(entry.power);
        if (channel !== undefined) out.channel = channel;
        if (width !== undefined) out.width = width;
        if (power !== undefined) out.power = power;
        // Which SSIDs this band broadcasts, by id. Absent is the default
        // (every SSID on the band); an empty list is a band that broadcasts
        // none (a mesh backhaul), and is kept.
        if (Array.isArray(entry.ssids)) out.ssids = [...new Set(entry.ssids.map(asGroupRef).filter(Boolean))];
        bands.push(out);
    });
    bands.sort((a, b) => WIFI_BANDS.indexOf(a.band) - WIFI_BANDS.indexOf(b.band));
    if (!standard && !bands.length) return undefined;
    const out = {};
    if (standard) out.standard = standard;
    if (bands.length) out.bands = bands;
    return out;
}
// A new access point's radio: Wi-Fi 6 on 2.4 and 5 GHz, channel and width
// left to auto (the agreed default). A new client's radio is left blank:
// unknown, and never flagged.
const defaultApRadio = () => ({ standard: 'ax', bands: [{ band: '2.4' }, { band: '5' }] });
const radioOf = (iface) => (iface && iface.radio && typeof iface.radio === 'object' ? iface.radio : null);
const radioBand = (radio, band) => (radio && Array.isArray(radio.bands) ? radio.bands.find((b) => b && b.band === band) || null : null);
// The bands a radio offers: the ones it lists, else its standard's, else
// null (unknown, which every check reads as "could be any").
function radioBands(radio) {
    if (radio && Array.isArray(radio.bands) && radio.bands.length) return WIFI_BANDS.filter((b) => radio.bands.some((x) => x && x.band === b));
    return radio ? standardBands(radio.standard) : null;
}
// The bands two radios (or any two band lists) have in common, best first;
// one unknown side leaves the other's, and both unknown is null.
function commonWifiBands(a, b) {
    if (!a && !b) return null;
    return WIFI_BANDS_BEST.filter((x) => (!a || a.includes(x)) && (!b || b.includes(x)));
}

// ---- doc.wifi ----
const WIFI_SSID_MAX = 64;
// One line, trimmed. An SSID is at most 32 bytes on the air; the record keeps
// a little more rather than cut a name somebody typed in another script.
const wifiSsidText = (v) => portText(v).trim().slice(0, WIFI_SSID_MAX);
// Every band is the default and is not stored, nor is a list that names none.
const asWifiBands = (v) => { const l = wifiBandList(v); return l && l.length && l.length < WIFI_BANDS.length ? l : undefined; };
const asWifiSecurity = (v) => wifiSecurityKey(v) || undefined;

// The order is the key order of the JSON (see the schema's header).
const WIFI_FIELDS = [
    // Links and radios name a network by id, so a missing one is minted.
    { key: 'id', kind: 'raw', read: (v) => asGroupRef(v) || nextId('wf'), label: 'ID', csv: 'wifi_id' },
    { key: 'ssid', kind: 'raw', read: wifiSsidText, write: wifiSsidText, label: 'SSID', keys: 'code', csv: 'ssid', table: 'edit' },
    { key: 'security', kind: 'raw', read: asWifiSecurity, write: asWifiSecurity, label: 'Security', csv: 'security', table: 'edit',
      validate: (v) => isBlank(v) || !!wifiSecurityKey(v) },
    { key: 'bands', kind: 'raw', read: asWifiBands, write: asWifiBands, label: 'Bands', keys: 'code', csv: 'bands', table: 'edit',
      validate: (v) => isBlank(v) || !!(wifiBandList(v) || []).length },
    // A declared subnet, by id (normalizeWifiRefs drops one the document
    // does not hold). In a spreadsheet it is the subnet's CIDR.
    { key: 'network', kind: 'raw', read: asGroupRef, write: asGroupRef, label: 'Subnet', csv: 'subnet' },
    { key: 'hidden', kind: 'flag', label: 'Hidden network', csv: 'hidden', table: 'edit' }
];
// Load: coerced through the table, one record per id (a repeated id is
// reminted, as a network's is). Mutates nothing it is given.
function normalizeWifi(list) {
    return keepIdsUnique((Array.isArray(list) ? list : [])
        .filter((w) => w && typeof w === 'object' && !Array.isArray(w))
        .map((w) => readFields(WIFI_FIELDS, w)), 'wf');
}
// Save: no key at all when there are none, so a document that never had a
// Wi-Fi network serializes as it did before they existed.
const serializeWifi = (list) => (list && list.length ? list.map((w) => writeFields(WIFI_FIELDS, w)) : undefined);
const makeWifi = (fields) => readFields(WIFI_FIELDS, Object.assign({ id: nextId('wf') }, fields));
// Every reference into doc.wifi and out of it must name a record the
// document holds: a network's subnet, a link's SSID, a radio band's SSID
// list. One that does not is dropped (the default answers instead). A band
// whose whole list named networks that are gone goes back to the default
// too: the list said nothing about the networks that are left. In place; on
// every load, and what the editor runs after deleting a Wi-Fi network or a
// subnet.
function normalizeWifiRefs(nodes = state.nodes, links = state.links, networks = state.networks, wifi = state.wifi) {
    const nets = new Set((networks || []).map((n) => n.id)), ids = new Set((wifi || []).map((w) => w.id));
    (wifi || []).forEach((w) => { if (w.network !== undefined && !nets.has(w.network)) delete w.network; });
    (links || []).forEach((l) => {
        if (!l || !l.wifi || l.wifi.ssid === undefined || ids.has(l.wifi.ssid)) return;
        delete l.wifi.ssid;
        if (!Object.keys(l.wifi).length) delete l.wifi;
    });
    (nodes || []).forEach((n) => (n && Array.isArray(n.interfaces) ? n.interfaces : []).forEach((i) => {
        const radio = radioOf(i);
        (radio && Array.isArray(radio.bands) ? radio.bands : []).forEach((b) => {
            if (!Array.isArray(b.ssids)) return;
            const kept = b.ssids.filter((id) => ids.has(id));
            if (kept.length === b.ssids.length) return;
            if (kept.length) b.ssids = kept; else delete b.ssids;
        });
    }));
}
const wifiById = (id, wifi = state.wifi) => (id ? (wifi || []).find((w) => w.id === id) || null : null);
// What a network is called where it is listed: its SSID, or a plain word
// while it has none.
const wifiLabel = (w) => (w ? (w.ssid || t('Wi-Fi network')) : '');
const wifiBandsOf = (w) => (w && Array.isArray(w.bands) && w.bands.length ? w.bands.slice() : WIFI_BANDS.slice());

// ---- What an access point broadcasts ----
// The SSIDs one band of a radio broadcasts: the ones it lists (those that
// still exist), else every network whose own bands include the band, so
// nobody has to tick boxes for the common case.
function apBandSsids(radio, band, wifi = state.wifi) {
    const entry = radioBand(radio, band);
    if (entry && Array.isArray(entry.ssids)) return entry.ssids.filter((id) => !!wifiById(id, wifi));
    return (wifi || []).filter((w) => wifiBandsOf(w).includes(band)).map((w) => w.id);
}
// Every SSID a radio broadcasts on any of its bands, in the list's order. A
// radio whose bands are unknown is taken to have them all.
function apSsids(radio, wifi = state.wifi) {
    const bands = radioBands(radio) || WIFI_BANDS;
    const on = new Set();
    bands.forEach((b) => apBandSsids(radio, b, wifi).forEach((id) => on.add(id)));
    return (wifi || []).filter((w) => on.has(w.id)).map((w) => w.id);
}

// The access points (and home routers) broadcasting a network: the Wi-Fi
// tab's "Broadcast by", and the devices a security finding names.
function wifiBroadcasters(id, nodes = state.nodes, wifi = state.wifi) {
    return nodes.filter((n) => radioServes(n)
        && (n.interfaces || []).some((i) => ifaceIsWireless(i) && apSsids(radioOf(i), wifi).includes(id)));
}

// ---- link.wifi ----
// Kept on any link, as a cable's facts are kept on a radio link: the editor
// shows it on a wireless one only, and a link turned back into a cable keeps
// it for when it is turned round again.
function readLinkWifi(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const out = {};
    const ssid = asGroupRef(v.ssid), band = wifiBandKey(v.band), signal = asWifiSignal(v.signal);
    if (ssid) out.ssid = ssid;
    if (band) out.band = band;
    if (signal !== undefined) out.signal = signal;
    return Object.keys(out).length ? out : undefined;
}
const linkWifiOf = (link, key) => (link && link.wifi && link.wifi[key] !== undefined ? link.wifi[key] : undefined);
// Sets one fact, dropping the object when it ends up empty. Returns the link.
function setLinkWifi(link, key, value) {
    link.wifi = readLinkWifi(Object.assign({}, link.wifi || {}, { [key]: value }));
    if (!link.wifi) delete link.wifi;
    return link;
}
// A device that serves clients by radio: an AP, or a router, firewall or the
// like with a radio of its own (a home router). wifiLinkEnds below ranks the
// two ends of an association the same way. The Wi-Fi tab (js/wifi.js) and
// the checks (js/diagnostics.js) both ask it who broadcasts a network.
const radioServes = (node) => !!node && (node.type === 'ap' || isRoutingDevice(node.type));
// The two ends of a wireless link, and which of them is the access point:
// an AP, else a router, firewall or the like with a radio (a home router),
// else neither (two clients, or a bridge). Between two APs (a mesh
// backhaul) the source is taken as the AP. Null for a link that is not
// wireless. -> { ends: [end, end], ap, client }, an end being { node, iface }.
function wifiLinkEnds(link, src, tgt) {
    src = src || getNode(link && link.source);
    tgt = tgt || getNode(link && link.target);
    if (!src || !tgt || effectiveMedium(link, src, tgt) !== 'wireless') return null;
    const a = { node: src, iface: explicitIface(src, link.sourceIface) }, b = { node: tgt, iface: explicitIface(tgt, link.targetIface) };
    const rank = (e) => (e.node.type === 'ap' ? 2 : isRoutingDevice(e.node.type) ? 1 : 0);
    if (!rank(a) && !rank(b)) return { ends: [a, b], ap: null, client: null };
    return rank(b) > rank(a) ? { ends: [a, b], ap: b, client: a } : { ends: [a, b], ap: a, client: b };
}
// The SSID a link is on: the one it names, else the AP's only one when it
// broadcasts exactly one, else the one of those whose subnet holds the
// client's address (a phone on 10.2.0.21 is on Guest, 10.2.0.0/24), else
// null (not known). The client's address is the one on its end of the link,
// else any of its own, but only when they all point at the same SSID.
// Between two devices that both serve radio (a mesh backhaul, an AP on a
// home router's radio) nothing is worked out: the far one is not a client
// joining a network, and taking the first AP's SSID would count it among
// that network's clients and test its management address against the
// SSID's subnet.
function linkWifiSsid(link, wifi = state.wifi) {
    const own = linkWifiOf(link, 'ssid');
    if (own && wifiById(own, wifi)) return own;
    const e = wifiLinkEnds(link);
    if (!e || !e.ap || radioServes(e.client.node)) return null;
    const all = apSsids(radioOf(e.ap.iface), wifi);
    if (all.length < 2) return all.length ? all[0] : null;
    const bySubnet = all.filter((id) => { const w = wifiById(id, wifi); return !!w && !!w.network; });
    if (!bySubnet.length) return null;
    const endIp = e.client.iface && parseValidCIDR(e.client.iface.ip);
    const ips = endIp ? [endIp] : getValidIps(e.client.node);
    const hits = new Set();
    ips.forEach((p) => {
        const net = networkOfIp(p.ip);
        if (net) bySubnet.forEach((id) => { if (wifiById(id, wifi).network === net.id) hits.add(id); });
    });
    return hits.size === 1 ? [...hits][0] : null;
}
// The band a link is on: the one it names, else the best band every side
// that is known has: the client's radio, the AP's radio (only the bands it
// broadcasts the link's SSID on, when that is known) and the SSID's own
// bands. Null when nothing is known, or when the sides have no band in
// common (a finding's business, not a guess's).
function linkWifiBand(link, wifi = state.wifi) {
    const e = wifiLinkEnds(link);
    if (!e) return null;
    const own = linkWifiOf(link, 'band');
    if (own) return own;
    const ssid = linkWifiSsid(link, wifi);
    const net = ssid ? wifiById(ssid, wifi) : null;
    const sides = e.ends.map((end) => {
        const radio = radioOf(end.iface);
        const bands = radioBands(radio);
        return bands && net && end === e.ap ? bands.filter((b) => apBandSsids(radio, b, wifi).includes(ssid)) : bands;
    });
    if (net) sides.push(wifiBandsOf(net));
    const known = sides.filter(Boolean);
    if (!known.length) return null;
    return WIFI_BANDS_BEST.find((b) => known.every((s) => s.includes(b))) || null;
}

// The radio in one line, for the collapsed editor and the table: "Wi-Fi 6 ·
// 2.4 GHz ch 6 · 5 GHz ch 36/80 · Staff, Guest". The SSIDs only on an AP
// (withSsids), where they are what it broadcasts. '' for a radio that says
// nothing.
function radioSummary(radio, withSsids = false, wifi = state.wifi) {
    if (!radio) return '';
    const parts = [];
    if (radio.standard) parts.push(wifiStandardShort(radio.standard));
    (radio.bands || []).forEach((b) => {
        const width = b.width ? '/' + b.width : '';
        const ch = b.channel !== undefined ? ' ch ' + b.channel + width : (b.width ? ' ' + b.width + ' MHz' : '');
        parts.push(wifiBandName(b.band) + ch);
    });
    if (withSsids) {
        const names = apSsids(radio, wifi).map((id) => wifiLabel(wifiById(id, wifi)));
        if (names.length) parts.push(names.join(', '));
    }
    return parts.join(' · ');
}

// ---- In a spreadsheet (interfaces.csv) ----
// A radio is one value and a row is cells, so it travels as parts: the
// standard, the bands it lists, and per band its channel, width, power and
// the SSIDs it broadcasts (ch_2g, width_5g, ssids_6g...). A blank cell says
// nothing, as everywhere in a sheet; a band's SSIDs are written by name
// ("none" for a band that broadcasts none, blank for the default).
const WIFI_BAND_CSV = { '2.4': '2g', 5: '5g', 6: '6g' };
const RADIO_CSV_PARTS = [
    { part: 'standard', csv: 'standard', label: 'Wi-Fi standard' },
    { part: 'bands', csv: 'bands', label: 'Bands' }
].concat(...[['channel', 'ch', 'Channel'], ['width', 'width', 'Width'], ['power', 'power', 'Power (dBm)'], ['ssids', 'ssids', 'SSID list']]
    .map(([attr, stem, label]) => WIFI_BANDS.map((band) => {
        const name = stem + '_' + WIFI_BAND_CSV[band];
        return { part: name, csv: name, label: label + ' ' + band + ' GHz', band, attr };
    })));
const radioCsvPart = (part) => RADIO_CSV_PARTS.find((p) => p.part === part) || null;
// The part's value as stored: the standard's key, the bands as "2.4 5", a
// band's number, or its SSID ids (an array). Undefined when it says nothing.
function radioPartValue(radio, part) {
    const p = radioCsvPart(part);
    if (!p || !radio) return undefined;
    if (part === 'standard') return radio.standard || undefined;
    if (part === 'bands') return radio.bands && radio.bands.length ? radio.bands.map((b) => b.band).join(' ') : undefined;
    const b = radioBand(radio, p.band);
    return b ? b[p.attr] : undefined;
}
// A radio with parts laid over it: the standard; the bands (those it lists
// now, keeping what each already says); then each band's facts, which list
// their band if it was not. -> the normalized radio, or undefined.
function applyRadioParts(radio, parts) {
    const r = cloneData(radio || {});
    r.bands = Array.isArray(r.bands) ? r.bands : [];
    if (parts.standard !== undefined) r.standard = parts.standard;
    if (parts.bands !== undefined) {
        const want = wifiBandList(parts.bands) || [];
        r.bands = want.map((band) => r.bands.find((b) => b.band === band) || { band });
    }
    RADIO_CSV_PARTS.forEach((p) => {
        if (!p.attr || parts[p.part] === undefined) return;
        let b = r.bands.find((x) => x.band === p.band);
        if (!b) { b = { band: p.band }; r.bands.push(b); }
        b[p.attr] = parts[p.part];
    });
    return normalizeRadio(r);
}

// ============================================================================
// Groups (Review-Packs/Topo-groups.md, document v7)
// ============================================================================
// Where devices physically or administratively sit: a building, a floor, a
// room, a rack, or a group of the user's own. A group is a record of its own,
// doc.groups, like a network, and a device names the one it is in
// (node.group); a group names its parent, so "Building A / Server room /
// Rack 3" is three records and one reference on the device. A device is in at
// most one group, and is in every ancestor of it by the chain.
//
// The words are chosen around the ones already taken: a "zone" is the subnet
// bubble on the map, a "block" a saved selection, a "network" the document.
//
// Collapsing a group on the map is a view, not data, and is not stored here.
// One card per site: groups go from the building down inside one document,
// and several sites stay the library's cards and the binder.
//
// A rack adds its size ("Round 2", item 4): its height in units (uHeight, 42
// by default), its width (10", 19" or 23"; 19" by default), how deep it is in
// millimetres (depthMm, optional: informative, printed in the rack view's
// head and the report, never checked against anything, since no device
// carries a depth to check) and which way its units are numbered (numbering
// 'top' for top-down; bottom-up, the default, is not stored). A device in one
// adds where it sits (rackU, rackHeight, rackFace, rackDepth in NODE_FIELDS).
const GROUP_KINDS = ['building', 'floor', 'room', 'rack', 'custom'];
const RACK_WIDTHS = ['10in', '19in', '23in'];
const RACK_WIDTH_DEFAULT = '19in';
// The heights racks are sold in, offered first; any other is a custom one.
const RACK_U_PRESETS = [4, 6, 9, 12, 18, 24, 27, 42, 45, 47, 48];
// A depth in mm: a wall box is about 300, a deep server rack 1200. Past this
// it is a slip (a depth typed in cm twice over), not a rack.
const RACK_DEPTH_MM_MAX = 3000;
const GROUP_NAME_MAX = 80;
const asGroupKind = (v) => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return GROUP_KINDS.includes(s) ? s : 'custom'; };
const isRackGroup = (g) => !!g && g.kind === 'rack';
// One line, as a path is printed on a report and a label.
const groupName = (v) => portText(v).trim().slice(0, GROUP_NAME_MAX);
// The rack fields are read off a rack and written only for one: a rack turned
// into a room in this session keeps its height in memory (turning it back
// gives it back), as a switch keeps its port labels.
const rackOnly = (fn) => (v, src) => (src && asGroupKind(src.kind) === 'rack' ? fn(v) : undefined);
const asRackSize = (v) => { const n = asUnits(v); return n === undefined ? RACK_U_DEFAULT : Math.min(RACK_U_MAX, Math.max(1, n)); };
// '19in', or the way a sheet or a person writes it: 19, 19", 19 in, 19″,
// 19 inch. Anything else is the default.
const rackWidthKey = (v) => {
    const s = String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, '').replace(/(["″”]|inch(es)?)$/, 'in');
    const k = /^\d+$/.test(s) ? `${s}in` : s;
    return RACK_WIDTHS.includes(k) ? k : undefined;
};
const asRackWidth = (v) => rackWidthKey(v) || RACK_WIDTH_DEFAULT;
// A whole number of millimetres, or nothing: a blank, a zero or a word is
// no depth given (it is optional), not a depth of zero.
const asRackDepthMm = (v) => { const n = asUnits(v); return n === undefined || n < 1 ? undefined : Math.min(RACK_DEPTH_MM_MAX, n); };
// Top-down is stored as 'top'; bottom-up, as the rails of most racks are
// printed, is the default and is not. "top down", "top-down", "descending"
// and the like are read as top; anything else is bottom-up.
const asRackNumbering = (v) => {
    const s = typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_-]+/g, ' ') : '';
    return ['top', 'top down', 'from the top', 'descending', 'top to bottom'].includes(s) ? 'top' : undefined;
};

// Every field is `omit` in spirit: a group that is not a rack carries no
// rack keys, and one at the top carries no parent.
const GROUP_FIELDS = [
    // Devices name a group by id, so a missing one is minted, as an
    // interface's is.
    { key: 'id', kind: 'raw', read: (v) => asGroupRef(v) || nextId('g'), label: 'ID', csv: 'group_id' },
    // A blank name reads as the kind ("Rack"; groupLabel) and is not stored.
    { key: 'name', kind: 'raw', read: groupName, write: (v) => groupName(v) || undefined, label: 'Name', keys: 'name', csv: 'name' },
    { key: 'kind', kind: 'raw', read: asGroupKind, write: asGroupKind, label: 'Kind', csv: 'kind',
      validate: (v) => isBlank(v) || GROUP_KINDS.includes(String(v).trim().toLowerCase()) },
    // Held as null at the top, written only when there is one (the way a
    // cable's port is). normalizeGroups() drops one that names no group or
    // closes a loop.
    { key: 'parent', kind: 'raw', read: (v) => asGroupRef(v) || null, write: (v) => v || undefined, label: 'Parent', csv: 'parent' },
    { key: 'uHeight', kind: 'count', read: rackOnly(asRackSize), write: rackOnly(asRackSize), label: 'Height (U)', keys: 'int', csv: 'u_height' },
    { key: 'width', kind: 'raw', read: rackOnly(asRackWidth), write: rackOnly(asRackWidth), label: 'Width', csv: 'width' },
    { key: 'depthMm', kind: 'count', read: rackOnly(asRackDepthMm), write: rackOnly(asRackDepthMm), label: 'Depth (mm)', keys: 'int', csv: 'depth_mm' },
    { key: 'numbering', kind: 'raw', read: rackOnly(asRackNumbering), write: rackOnly(asRackNumbering), label: 'Numbering', csv: 'numbering' },
    // The providers responsible for what is in it (document v15, a list
    // since v18): every device inside, at any depth, for each service it
    // names no provider of its own for.
    { key: 'providers', kind: 'raw', label: 'Providers', read: asProviderRefs, write: asProviderRefs, csv: 'provider',
      toText: (v) => providerRefsText(v) },
    // v23: the area's whole use, declared (docs/energy-use-plan.md, rule 5):
    // what is listed inside is its breakdown, not added to it.
    { key: 'powerW', kind: 'raw', label: 'Average power (W)', keys: 'dec', csv: 'power_w', read: asPowerW, write: asPowerW,
      fromText: (text) => powerWFromText(text) },
    { key: 'powerHours', kind: 'raw', label: 'Hours a day', keys: 'dec', csv: 'power_hours_per_day', read: asPowerHours, write: asPowerHours,
      fromText: (text) => powerHoursFromText(text) }
];

// Load: coerced through the table, one record per id (a repeated id is
// reminted, as a network's is: the first keeps its devices), and the parent
// chains made sound. A parent that is not a group is dropped, and a chain
// that comes back to itself is cut where it closes, walking the list in
// order so the same document always comes out the same. Mutates nothing
// it is given.
function normalizeGroups(list) {
    const out = keepIdsUnique((Array.isArray(list) ? list : [])
        .filter((g) => g && typeof g === 'object' && !Array.isArray(g))
        .map((g) => readFields(GROUP_FIELDS, g)), 'g');
    return repairGroupParents(out);
}
// The parent rule on its own, in place: no parent that is not in `groups`,
// none that is the group itself, and no loop. Returns the list. Every edit
// that re-parents asks groupParentOk() first, so in the editor this only
// ever has work to do on a document that arrived broken.
function repairGroupParents(groups) {
    const byId = new Map(groups.map((g) => [g.id, g]));
    groups.forEach((g) => { if (g.parent && (!byId.has(g.parent) || g.parent === g.id)) g.parent = null; });
    groups.forEach((g) => {
        const seen = new Set([g.id]);
        let cur = g;
        while (cur.parent) {
            if (seen.has(cur.parent)) { cur.parent = null; break; }
            seen.add(cur.parent);
            cur = byId.get(cur.parent);
        }
    });
    return groups;
}
// Each device's group must be one the document holds; a reference to one that
// is gone is dropped (the device is ungrouped, its rack fields kept for the
// finding to name). In place; `nodes` and `groups` as loaded.
function normalizeGroupRefs(nodes, groups) {
    const ids = new Set((groups || []).map((g) => g.id));
    (nodes || []).forEach((n) => { if (n && n.group !== undefined && !ids.has(n.group)) delete n.group; });
}
// Save: left out altogether when there are none, so a document that never
// made a group serializes as it did before groups existed.
const serializeGroups = (list) => (list && list.length ? list.map((g) => writeFields(GROUP_FIELDS, g)) : undefined);
const makeGroup = (fields) => readFields(GROUP_FIELDS, Object.assign({ id: nextId('g') }, fields));

// ---- Reading the tree ----
// `groups` defaults to the live list; the report and the binder pass their
// own. Every walk is bounded by a seen set, so even a list that skipped the
// normalizer (a scratch copy) cannot hang one.
const groupById = (id, groups = state.groups) => (id ? (groups || []).find((g) => g.id === id) || null : null);
// The group and its ancestors, outermost first.
function groupChain(group, groups = state.groups) {
    const out = [];
    const seen = new Set();
    for (let g = group; g && !seen.has(g.id); g = groupById(g.parent, groups)) { seen.add(g.id); out.unshift(g); }
    return out;
}
// What a group is called on screen: its name, else its kind ("Rack").
const GROUP_KIND_NAMES = { building: 'Building', floor: 'Floor', room: 'Room', rack: 'Rack', custom: 'Group' };
const groupKindName = (kind) => t(GROUP_KIND_NAMES[asGroupKind(kind)]);
const groupLabel = (g) => (g ? (g.name || groupKindName(g.kind)) : '');
// "Building A / Server room / Rack 3".
const groupPath = (group, groups = state.groups) => groupChain(group, groups).map(groupLabel).join(' / ');
// Every group below this one (not itself), at any depth.
function groupDescendantIds(id, groups = state.groups) {
    const out = new Set();
    let frontier = [id];
    while (frontier.length) {
        const next = [];
        (groups || []).forEach((g) => { if (g.parent && frontier.includes(g.parent) && !out.has(g.id) && g.id !== id) { out.add(g.id); next.push(g.id); } });
        frontier = next;
    }
    return out;
}
// Would `parentId` be a sound parent for group `id`? Not itself, not one of
// its own descendants (that is the loop), and a group that exists. null (the
// top) always is.
function groupParentOk(id, parentId, groups = state.groups) {
    if (!parentId) return true;
    if (parentId === id || !groupById(parentId, groups)) return false;
    return !groupDescendantIds(id, groups).has(parentId);
}
// The devices in a group: its own, and with `deep` those of every group below.
function groupMembers(id, deep = true, nodes = state.nodes, groups = state.groups) {
    const ids = deep ? groupDescendantIds(id, groups) : new Set();
    ids.add(id);
    return (nodes || []).filter((n) => n && n.group && ids.has(n.group));
}
// The tree in display order: each group followed by its children, by name,
// with its depth. A group whose parent is missing shows at the top.
function groupTree(groups = state.groups) {
    const list = groups || [];
    const ids = new Set(list.map((g) => g.id));
    const kids = new Map();
    list.forEach((g) => {
        const p = g.parent && ids.has(g.parent) && g.parent !== g.id ? g.parent : '';
        if (!kids.has(p)) kids.set(p, []);
        kids.get(p).push(g);
    });
    const byName = (a, b) => groupLabel(a).localeCompare(groupLabel(b), undefined, { numeric: true, sensitivity: 'base' });
    const out = [];
    const seen = new Set();
    const walk = (p, depth) => (kids.get(p) || []).slice().sort(byName).forEach((g) => {
        if (seen.has(g.id)) return;
        seen.add(g.id);
        out.push({ group: g, depth });
        walk(g.id, depth + 1);
    });
    walk('', 0);
    // A loop nothing above reaches (only in an unrepaired scratch list) is
    // still listed, at the top.
    list.forEach((g) => { if (!seen.has(g.id)) { seen.add(g.id); out.push({ group: g, depth: 0 }); walk(g.id, 1); } });
    return out;
}

// ---- A device's place ----
// The group a device is in, or null.
const groupOfNode = (node, groups = state.groups) => (node && node.group ? groupById(node.group, groups) : null);
// Its rack, when the group it is in is one.
const rackOfNode = (node, groups = state.groups) => { const g = groupOfNode(node, groups); return isRackGroup(g) ? g : null; };
const rackHeightOf = (node) => (node && Number.isInteger(node.rackHeight) && node.rackHeight > 1 ? node.rackHeight : 1);
const rackFaceOf = (node) => (node && node.rackFace === 'rear' ? 'rear' : 'front');
const hasRackFields = (node) => !!node && (node.rackU !== undefined || node.rackHeight !== undefined || node.rackFace !== undefined || node.rackDepth !== undefined);
// Full depth is the default; a device set to one face says 'half'.
const rackFullDepth = (node) => !!node && node.rackDepth !== 'half';

// ---- A device's ports in the rack (Review-Packs/Topo-groups.md, "Round 5") ----
// The side of the device its ports are on: its own, or its type's.
const portsFaceOf = (node) => (node && asRackFace(node.portsFace)) || defaultPortsFace(node && node.type);
// The rack face they are drawn on. A device that fills the depth has a box on
// both faces, its front on rackFace and its back on the other: its ports are
// on whichever its ports face says. A half-depth one has the one face only,
// so its ports are there whatever the field says (a half-depth server mounted
// at the back shows them on the rear).
function rackPortsFace(node) {
    const face = rackFaceOf(node);
    if (!rackFullDepth(node) || portsFaceOf(node) === 'front') return face;
    return face === 'rear' ? 'front' : 'rear';
}
// What the rack view draws as the device's ports, in order (the agreed
// scope: evenly spaced, in order, never at a faceplate position; there is no
// device-model library to know one):
//   a switch or an AP   its faceplate, port 1 up (faceplatePortIds: past the
//                       count too, where a cable or a label sits), named by
//                       its scheme and carrying its label and access VLAN
//                       (portNameOf, portAttrOf), as the map and the port
//                       picker name them;
//   anything else       its interfaces, in their order, but radios (a Wi-Fi
//                       association is not a socket in the rack) and bonds
//                       (a bond has no socket: its members are where the
//                       cables go). A bond's members are drawn together where
//                       the first of them is, marked with the bond, so the
//                       pair reads as one.
// Each: { id, name, label, vlan, tagged, poe (portAttrOf's; null on a NIC),
// links (the cables on it: isExclusiveLink,
// so not a radio's association, a VPN riding a cable, nor a VM's bridge onto
// its host's NIC), past (a faceplate port beyond the count), bond: { id,
// name } | null }. Pure but for the document it reads.
function rackPortsOf(node) {
    if (!node || isVirtualType(node.type)) return [];
    const at = new Map();
    linksAtNode(node.id).forEach((l) => {
        if (!isExclusiveLink(l)) return;
        const id = ifaceIdOn(l, node.id);
        if (!id) return;
        if (!at.has(id)) at.set(id, []);
        at.get(id).push(l);
    });
    const cables = (id) => at.get(id) || [];
    // Two cables on a socket (isSocketPort): the cabling check's own rule.
    const doubled = (id) => cables(id).length > 1 && isSocketPort(node, id);
    if (hasPortGrid(node)) {
        const total = portCountOf(node);
        return faceplatePortIds(node).map((id) => {
            const n = Number(id.slice(1));
            const a = portAttrOf(node, id);
            return { id, name: ifaceLabel(node, id), label: a.label, vlan: a.vlan, tagged: a.tagged, poe: a.poe, links: cables(id), past: n > total, doubled: doubled(id), bond: null };
        });
    }
    const list = getInterfaces(node).filter((i) => !ifaceIsWireless(i));
    const out = [];
    const done = new Set();
    const one = (i, bond) => {
        if (done.has(i.id)) return;
        done.add(i.id);
        out.push({ id: i.id, name: i.name || i.id, label: '', vlan: null, tagged: null, poe: null, links: cables(i.id), past: false, doubled: doubled(i.id), bond });
    };
    list.forEach((i) => {
        if (isBond(i)) return;
        const bond = bondOf(node, i.id);
        if (!bond) { one(i, null); return; }
        const tag = { id: bond.id, name: bond.name || bond.id };
        bondMembers(node, bond).filter((m) => !ifaceIsWireless(m)).forEach((m) => one(m, tag));
    });
    return out;
}
// ---- How a rack's units are numbered ----
// Stored, a unit is always counted from the bottom: rackU is a device's
// lowest unit, 1 the bottom one, and every check, every drag and the CSV's
// rack_u read it so. Top-down numbering ("Round 2", item 4) is only how the
// rack's rails are printed, so it changes what is shown (the numbers beside
// the units, a device's "U12", the path text, the findings, the report) and
// nothing that is stored: turning a rack's numbering round moves no device,
// and a file or a sheet means the same unit whichever way the rack is
// numbered when it is read back. The fields where a unit is typed (the
// device editor's U, the place dialog's) take and show the printed number
// and convert (rackStartNo, rackUnitFromNo).
const rackTopDown = (rack) => !!rack && rack.numbering === 'top';
// The number unit `u` (from the bottom) is printed with on this rack.
const rackUnitNo = (rack, u) => (rackTopDown(rack) ? rackTop(rack) - u + 1 : u);
// "U12–U13", "U7": a run of units lo..hi (from the bottom) as the rack's
// rails print them, the smaller number first either way.
function rackUnitsText(rack, lo, hi = lo) {
    const a = rackUnitNo(rack, lo), b = rackUnitNo(rack, hi);
    const x = Math.min(a, b), y = Math.max(a, b);
    return y > x ? `U${x}–U${y}` : `U${x}`;
}
// Where a device of `height` units starts, as the fields that take a unit
// say it: the smallest printed number it covers. That is its lowest unit on
// a rack numbered from the bottom, and its top one on a rack numbered from
// the top, where U1 is the top unit and a device "at U3" is the one whose
// first unit, reading down, is U3.
const rackStartNo = (rack, lo, height = 1) => (rackTopDown(rack) ? rackUnitNo(rack, lo + height - 1) : lo);
// And back: the printed start of a device of `height` units -> its lowest
// unit as stored. The inverse of rackStartNo.
const rackUnitFromNo = (rack, no, height = 1) => (rackTopDown(rack) ? rackTop(rack) - no - height + 2 : no);
const rackWidthInches = (rack) => Number(asRackWidth(rack && rack.width).replace('in', ''));
const rackWidthLabel = (w) => `${asRackWidth(w).replace('in', '')}″`;
// "42U · 19″ · 1000 mm": a rack's size on one line (the Groups tab's card,
// the rack view's head, the report). The depth only when one was given.
const rackSizeText = (rack) => [`${rackTop(rack)}U`, rackWidthLabel(rack && rack.width),
    rack && Number.isInteger(rack.depthMm) ? `${rack.depthMm} mm` : ''].filter(Boolean).join(' · ');

// "U12–U13 front", "U7 rear", "U1 rear, half depth": where in its rack, or ''
// when it is not in one or has no unit yet. Full depth is what every device
// is unless it says otherwise, so only the exception is spelled out. The
// units as the rack prints them (rackUnitsText).
// A VM or a container on a host has no units of its own: it is where its
// host is (repairHosts), so it reads its outermost host's.
function rackSpanText(node, groups = state.groups) {
    node = hostRootOf(node) || node;
    const rack = rackOfNode(node, groups);
    if (!rack || !Number.isInteger(node.rackU)) return '';
    const span = rackUnitsText(rack, node.rackU, node.rackU + rackHeightOf(node) - 1);
    return `${span} ${t(rackFaceOf(node) === 'rear' ? 'rear' : 'front')}${rackFullDepth(node) ? '' : `, ${t('half depth')}`}`;
}

// ---- A rack's units (step C: the rack view, js/rackview.js) ----
// Pure over their arguments, so the rack view's refusals and, later, the
// overlap findings read the same answer. A unit range is lo..hi, both
// counted from the bottom and inclusive, on one face. Front and rear are
// separate columns of units: a half-depth switch at the back does not take
// the units of a half-depth patch panel at the front. A device that fills the
// whole depth (the default; rackDepth 'half' is the exception) is filed under
// the face its front is on (the agreed scope) and takes its units on both: it
// clashes with anything on either.
// The units a placed device takes, or null while it has no unit.
function rackSpanOf(node) {
    if (!node || !Number.isInteger(node.rackU)) return null;
    return { lo: node.rackU, hi: node.rackU + rackHeightOf(node) - 1, face: rackFaceOf(node) };
}
const rackTop = (rack) => (rack && Number.isInteger(rack.uHeight) ? rack.uHeight : RACK_U_DEFAULT);
// Inside the rack: unit 1 at the bottom to its height at the top.
const rackSpanInside = (rack, lo, hi) => Number.isInteger(lo) && Number.isInteger(hi) && lo >= 1 && lo <= hi && hi <= rackTop(rack);
// The devices this rack holds itself (not those of a group inside it, which
// a rack does not have in practice), placed or not.
const rackMembers = (rack, nodes = state.nodes) => (rack ? (nodes || []).filter((n) => n && n.group === rack.id) : []);
// Whether two placed spans are in each other's way: overlapping units on the
// same face, or on either face when one of them is full depth.
const rackSpansMeet = (a, fullA, b, fullB) => !!a && !!b && (a.face === b.face || fullA || fullB) && a.lo <= b.hi && b.lo <= a.hi;
// The first device already in units lo..hi on `face` of the rack, or null.
// exceptId is the device being moved, which is never in its own way. `full`
// is whether the one being placed fills the depth; left out, it is what the
// device named by exceptId says, and a new one fills it, as every device does
// until it is set to one face.
function rackClash(rack, face, lo, hi, exceptId, nodes = state.nodes, full) {
    const me = exceptId ? (nodes || []).find((n) => n && n.id === exceptId) : null;
    const self = full !== undefined ? !!full : !me || rackFullDepth(me);
    const want = { lo, hi, face };
    return rackMembers(rack, nodes).find((n) => n.id !== exceptId && rackSpansMeet(want, self, rackSpanOf(n), rackFullDepth(n))) || null;
}
// Whether `height` units from `lo` on `face` are free: inside the rack and
// clear of every other device. -> { ok, clash, outside }.
function rackSpanCheck(rack, face, lo, height, exceptId, nodes = state.nodes, full) {
    const hi = lo + height - 1;
    if (!rackSpanInside(rack, lo, hi)) return { ok: false, clash: null, outside: true };
    const clash = rackClash(rack, face, lo, hi, exceptId, nodes, full);
    return { ok: !clash, clash, outside: false };
}
// The lowest unit where `height` units are free on `face`, or null when no
// run is that tall.
function rackFirstFree(rack, face, height, exceptId, nodes = state.nodes, full) {
    for (let lo = 1; lo + height - 1 <= rackTop(rack); lo++) {
        if (rackSpanCheck(rack, face, lo, height, exceptId, nodes, full).ok) return lo;
    }
    return null;
}
// Every two placed devices of a rack in each other's way, once per pair,
// lowest first. The rack view refuses to make one, but a spreadsheet, a
// hand-edited file or the device editor's fields can say so, and the findings
// (placeFindings, js/diagnostics.js) and the drawing name them.
// -> [{ a, b, full, both }], full when they meet because one of them fills
// the depth, which with full depth the default is most overlaps; false when
// both are half depth on the same face. both: on opposite faces and both
// full depth (a v7 front and rear pair after the v8 step), where making one
// of them half depth is not enough: both have to be.
function rackOverlaps(rack, nodes = state.nodes) {
    const placed = rackMembers(rack, nodes).filter((n) => rackSpanOf(n))
        .sort((x, y) => x.rackU - y.rackU || String(x.id).localeCompare(String(y.id)));
    const out = [];
    for (let i = 0; i < placed.length; i++) {
        const a = placed[i], sa = rackSpanOf(a), fa = rackFullDepth(a);
        for (let j = i + 1; j < placed.length; j++) {
            const b = placed[j], sb = rackSpanOf(b);
            if (sb.lo > sa.hi) break;   // sorted by lowest unit: nothing further up reaches a
            const fb = rackFullDepth(b);
            if (rackSpansMeet(sa, fa, sb, fb)) out.push({ a, b, full: fa || fb, both: fa && fb && sa.face !== sb.face });
        }
    }
    return out;
}

// ---- A rack's cables (step C; port to port since "Round 5") ----
// The first build drew one line per device pair and gathered the cables out
// of the rack into stubs by far device (rackCables, gone with that drawing on
// the owner's call). A rack's cables are now listed one by one: rackCableLinks
// below, which the rack view draws and the finding counts, and rackSchedule,
// the patch schedule the rack view's panel and the report print.

// One cable as the person at the rack reads it, from `from`'s end: its port
// there, its port at the other end, and its label and colour when set.
// -> { ports: 'eth0 ↔ Gi0/1', label: 'C-12', color: 'blue' }
function rackCableText(link, from) {
    const other = link.source === from.id ? link.target : link.source;
    const far = getNode(other);
    return { ports: `${ifaceLabel(from, ifaceIdOn(link, from.id))} ↔ ${far ? ifaceLabel(far, ifaceIdOn(link, other)) : '—'}`,
        label: cableOf(link, 'label').trim(), color: cableOf(link, 'color').trim() };
}
// The cables of a rack one by one, as the rack view draws them port to port
// ("Round 5", R5a) and as the untagged-cables finding counts them: every
// cable with an end on one of the rack's devices (a VM or a container is in
// its host's group, so its cables count where its host stands). Not a radio's
// association nor a VPN (neither is a cable in a rack), and not a guest's
// bridge onto its own host: that runs inside the host's box, with nothing to
// draw or tag. In the document's order. Pure over its arguments but for the
// lookups the medium and the hosts read. Inside a lookup pass over the
// document's own lists, once per rack: the list is shared, so callers only
// read it (each filters, maps or walks it).
function rackCableLinks(rack, links = state.links, nodes = state.nodes) {
    if (!rack) return [];
    if (lookupPass && links === state.links && nodes === state.nodes) {
        const memo = lookupPass.rackLinks || (lookupPass.rackLinks = new Map());
        if (!memo.has(rack)) memo.set(rack, rackCableLinksNow(rack, links, nodes));
        return memo.get(rack);
    }
    return rackCableLinksNow(rack, links, nodes);
}
function rackCableLinksNow(rack, links, nodes) {
    const byId = new Map();
    (nodes || []).forEach((n) => { if (n) byId.set(n.id, n); });
    const inRack = (n) => n.group === rack.id;
    const onOwnHost = (a, b) => hostChainOf(a).includes(b) || hostChainOf(b).includes(a);
    return (links || []).filter((l) => {
        if (!l || l.source === l.target) return false;
        const s = byId.get(l.source), d = byId.get(l.target);
        if (!s || !d || !(inRack(s) || inRack(d))) return false;
        const medium = effectiveMedium(l, s, d);
        return medium !== 'wireless' && !isOffNetMedium(medium) && !onOwnHost(s, d);
    });
}

// ---- A rack's patch schedule (Review-Packs/Topo-groups.md, "Round 5", R5b) ----
// The list a person patching the rack works from: one row per cable that
// touches it (rackCableLinks, so the same cables the rack view draws and the
// untagged-cables finding counts), read from the rack's end: the device here
// and its port, the cable's tag, the far device and its port (and where it
// is, when that is not this rack), the colour, the length and the via. A
// cable between two devices of this rack is read from the one higher up, so
// the rows run down the rack as it is read; a VM's or a container's cable is
// at its host's place and names it "guest on host", as the rack view's tags
// do. In the rack's order: the device's top unit, highest first (a member
// with no units yet after every placed one), then the device's order in the
// document (two devices beside each other, front and rear), then the port's
// place on its faceplate or among its interfaces, then the cables' order.
// The rack view's Schedule panel sorts it again by any column; the report
// prints it in this order after the rack's elevation. Every field of it is a
// column of the cables sheet (from and to name and port, label, colour,
// length, via: js/csv.js), which tests/suites/rackschedule.js holds by a
// round trip through a blank map. Pure but for the lookups the ports read.
// -> [{ link, node, box, port, far, farBox, farPort, farIn, where, tag,
//       color, length, via }]: node and far are the cable's devices, box and
//    farBox the device each is drawn in (its host's for a guest, else itself);
//    port and farPort the ports' names, '' where none was picked; farIn
//    whether the far device is in this rack; where, the far device's place
//    when it is not.
function rackSchedule(rack, links = state.links, nodes = state.nodes) {
    if (!rack) return [];
    const byId = new Map(), at = new Map();
    (nodes || []).forEach((n, i) => { if (n && !byId.has(n.id)) { byId.set(n.id, n); at.set(n.id, i); } });
    const inRack = (n) => !!n && n.group === rack.id;
    const boxOf = (n) => hostRootOf(n) || n;
    // The top unit of the box a device is drawn in; -1 with no units here.
    const level = (n) => { const b = boxOf(n); return inRack(b) && Number.isInteger(b.rackU) ? rackSpanOf(b).hi : -1; };
    const portOrder = new Map();
    const portAt = (n, id) => {
        if (!portOrder.has(n.id)) portOrder.set(n.id, new Map(rackPortsOf(n).map((p, k) => [p.id, k])));
        const k = id ? portOrder.get(n.id).get(id) : undefined;
        return k === undefined ? Number.MAX_SAFE_INTEGER : k;
    };
    const rows = rackCableLinks(rack, links, nodes).map((link, i) => {
        const s = byId.get(link.source), d = byId.get(link.target);
        const [a, b] = inRack(s) && inRack(d) ? (level(d) > level(s) ? [d, s] : [s, d]) : inRack(s) ? [s, d] : [d, s];
        const pa = ifaceIdOn(link, a.id), pb = ifaceIdOn(link, b.id);
        return { link, node: a, box: boxOf(a), port: pa ? ifaceLabel(a, pa) : '',
            far: b, farBox: boxOf(b), farPort: pb ? ifaceLabel(b, pb) : '', farIn: inRack(b), where: inRack(b) ? '' : nodePlaceText(b),
            tag: cableOf(link, 'label').trim(), color: cableOf(link, 'color').trim(), length: cableOf(link, 'length').trim(), via: cableOf(link, 'via').trim(),
            key: [-level(a), at.get(boxOf(a).id) ?? 0, at.get(a.id) ?? 0, portAt(a, pa), i] };
    });
    rows.sort((x, y) => { for (let k = 0; k < x.key.length; k++) if (x.key[k] !== y.key[k]) return x.key[k] - y.key[k]; return 0; });
    rows.forEach((r) => { delete r.key; });
    return rows;
}
// A schedule row's end as a person reads it: "SW-1 · 24", "Web 1 on HV-1 ·
// eth0", "PC-12 · no port". far: the far end, else the rack's.
function rackScheduleEnd(row, far = false) {
    const n = far ? row.far : row.node, box = far ? row.farBox : row.box;
    const name = (x) => (x.name && String(x.name).trim()) || x.id;
    const who = box && box !== n ? t('{guest} on {host}', { guest: name(n), host: name(box) }) : name(n);
    return `${who} · ${(far ? row.farPort : row.port) || t('no port')}`;
}
// "Building A / Server room / Rack 3", or '' when it is in no group.
const groupPathOf = (node, groups = state.groups) => { const g = groupOfNode(node, groups); return g ? groupPath(g, groups) : ''; };
// Where a device is, as one line: its group's path (and its units, in a
// rack), else the free-text location it was given. Every place that showed
// node.location shows this instead, so the text a person typed before groups
// existed stays readable on a device nobody has grouped yet.
function nodePlaceText(node, groups = state.groups) {
    const path = groupPathOf(node, groups);
    if (!path) return node && typeof node.location === 'string' ? node.location.trim() : '';
    const span = rackSpanText(node, groups);
    return span ? `${path} · ${span}` : path;
}

// ---- Locate: where a device is physically plugged in (docs/BACKLOG.md, feature 1) ----
// Worked out from what the register already holds: no field, no store, no
// guess. Stage 1 is this pure core; the panel, the search button, the Simple
// sentence and the print sheet (later stages) only read it.
//
// locatePath(node, {nodes, links, groups}) -> { start, legs, gaps }. The lists
// default to the open document's; given, nothing of the open one is read
// (getNode, linksAtNode, hostOf and the rest), so a back-up or a copy can be
// located the same way. Inside a lookup pass over the open document's own
// lists the answer is kept per device (lookupPass.locate), so a page of
// devices asks each once; callers only read it.
//
//   start  { node, hosts, place, retired }: the device, and for a VM or a
//          container its hosts, innermost first (hostChainOf's chain read in
//          these lists); place is where its outermost host is (a guest has no
//          units of its own, as rackSpanText says).
//   legs   [{ hops, stop, primary }], one per cable: every wired or wireless
//          link at the device (a guest's own, then each host's out to the
//          outermost one),
//          the one uplinkOf names first (skipNoPort, as the devices sheet's
//          switch/port columns read it, else without), the rest in the
//          document's order. Left out: VPN tunnels, a link between a guest
//          and its own host, a self-loop, and on a switch, an AP or a routing
//          device the links that hang below it (to a device that is none of
//          them, an AP below a switch or a router, by cable or by radio, a
//          Wi-Fi client it serves), since those are not where it is plugged
//          in. An AP's cable comes before its radio links. A bond's two
//          cables are two legs.
//   hops   [hop], the cables walked, the first the leg's own:
//          { from, nic, nicId, bond, link, cable: {tag, color, length, via},
//            far, farPort, farPortId, jack, vlan, tagged, overflow, medium,
//            wifi: {ssid, band, signal, ssidInferred, bandInferred} | null,
//            place: {groups, rack, units, location, host}, retired }
//          nic/farPort are the ports' names ('' where none is picked), jack,
//          vlan (untagged) and tagged (canonical text, or null) what
//          portAttrs says of the far port (a faceplate's pN only), overflow a port past an explicit faceplate. The cable's
//          text is as typed, never trimmed, split or reordered: Topo cannot
//          know which end of "PP-A:12 > WJ-3B" faces the device. The Wi-Fi
//          SSID and band are the link's own, else, on the open document,
//          what linkWifiSsid / linkWifiBand work out (flagged inferred).
//   stop   { reason, node }: why the walk ended, at which device:
//            faceplate   a switch or an AP reached by a cable (the port is
//                        the answer; switch-to-switch is topology, never walked)
//            routing     a router, firewall, l3switch and the like
//            depth       LOCATE_HOPS_MAX cables walked
//            loop        the next device was already on this leg
//            apUpstream  a radio link between two ends that both serve radio
//                        (AP to AP, a mesh or a bridge; an AP on a router's
//                        radio): which side is upstream is not recorded
//            radioUnknown a radio link with neither end an AP or a routing
//                        device: which side serves is not recorded
//            several     a device with more than one cable onward and none
//                        onto a faceplate: which one leads on is not recorded
//            end         nothing recorded leads up from it (a noUplink gap)
//   gaps   [{ code, leg, hop, node, link, portId, text }], typed, never
//          filled in: leg/hop index the hop (-1 for the device itself);
//            noCable      the device has no link recorded at all
//            noUplink     it has links, but none recorded leads up: all hang
//                         below it (a core switch), or the walk ran out at a
//                         device with nothing further
//            noPort       a cable onto a faceplate with no port picked there
//                         (the rack view's no-port spot; Pick a port)
//            noJack       a faceplate port with no label
//            noVia        a cable with no via written
//            notGrouped   the far device is in no group; text is the location
//                         typed on it, '' when none (shown as typed text)
//            notPlaced    in a rack with no unit set
//            radioUnknown a radio link with neither end an AP or a routing device
//            apUpstream   which access point is upstream is not recorded
//            retired      the device or a hop is retired: shown dimmed, and the
//                         walk goes on, as a retired box still has a place
//
// Multi-hop: from a far device that is no faceplate (a PC behind an IP
// phone), or from an AP reached by radio, the walk follows that device's own
// uplinkOf over the links that may lead up; from an AP reached by radio only
// over its cables, never on by radio and never down to a device below it.
// A device with no faceplate peer goes on only when exactly one cable leads
// on, and that hop stands only if the walk then gets somewhere (a faceplate,
// a routing device, a radio-serving pair, a loop or the depth cap): one that
// runs out at a dead end or a fork went down, not up, and is taken back.
const LOCATE_HOPS_MAX = 4;
// offNet (v21, D441) is no gap to fill: the device is joined by a link that
// carries no IP (Thread, Zigbee, Z-Wave, Bluetooth, a serial line), so it has
// no cable to a switch and none is expected. Its `far` is what it is joined
// to and `medium` how.
const LOCATE_GAPS = ['noCable', 'noUplink', 'offNet', 'noPort', 'noJack', 'noVia', 'notGrouped', 'notPlaced', 'radioUnknown', 'apUpstream', 'retired'];
function locatePath(node, opts = {}) {
    // As uplinkOf: once any list is given, a missing one counts as empty,
    // never as the open document's.
    const inDoc = !!(opts.nodes || opts.links || opts.groups);
    const nodes = (inDoc ? opts.nodes : state.nodes) || [];
    const links = (inDoc ? opts.links : state.links) || [];
    const groups = (inDoc ? opts.groups : state.groups) || [];
    const live = nodes === state.nodes && links === state.links;
    // The open pass's indexes only when it is over these very lists.
    const pass = lookupPass && lookupPass.refs[0] === nodes && lookupPass.refs[1] === links ? lookupPass : null;
    if (pass && pass.refs[3] === groups && node && inLookupDoc(node)) {
        const m = pass.locate || (pass.locate = new Map());
        if (!m.has(node)) m.set(node, locatePathNow(node, nodes, links, groups, live, pass));
        return m.get(node);
    }
    return locatePathNow(node, nodes, links, groups, live, pass);
}
function locatePathNow(node, nodes, links, groups, live, pass) {
    const out = { start: null, legs: [], gaps: [] };
    if (!node) return out;
    // The lists, indexed once: by id (the first holder, as find() answers)
    // and the cables at each device.
    let byId, at;
    if (pass) { byId = pass.byId; at = pass.at; } else {
        byId = new Map(); at = new Map();
        nodes.forEach((n) => { if (n && !byId.has(n.id)) byId.set(n.id, n); });
        const touch = (id, l) => { if (!at.has(id)) at.set(id, []); at.get(id).push(l); };
        links.forEach((l) => { if (!l) return; touch(l.source, l); if (l.target !== l.source) touch(l.target, l); });
    }
    const linksOf = (n) => at.get(n.id) || NO_LINKS;
    const other = (l, n) => byId.get(l.source === n.id ? l.target : l.source) || null;
    const ends = (l) => [byId.get(l.source) || null, byId.get(l.target) || null];
    const mediumOf = (l) => { const [s, d] = ends(l); return s && d ? effectiveMedium(l, s, d) : (l.medium || 'utp'); };
    // hostChainOf, read in these lists.
    const hostsOf = (n) => {
        const chain = [], seen = new Set([n.id]);
        for (let h = n.host ? byId.get(n.host) : null; h && !seen.has(h.id) && chain.length < HOST_DEPTH_MAX; h = h.host ? byId.get(h.host) : null) { seen.add(h.id); chain.push(h); }
        return chain;
    };
    const rootOf = (n) => { const c = hostsOf(n); return c.length ? c[c.length - 1] : n; };
    // Host and guest of each other, at any depth: not a cable in the rack sense.
    const kin = (a, b) => hostsOf(a).includes(b) || hostsOf(b).includes(a);
    const portName = (n, id) => (!id ? '' : hasPortGrid(n) ? docPortLabel(n, id, linksOf(n)) : ifaceLabel(n, id));
    const placeOf = (n) => {
        const root = rootOf(n);
        const g = groupOfNode(root, groups);
        const rack = rackOfNode(root, groups);
        const units = rack && Number.isInteger(root.rackU)
            ? `${rackUnitsText(rack, root.rackU, root.rackU + rackHeightOf(root) - 1)} ${t(rackFaceOf(root) === 'rear' ? 'rear' : 'front')}${rackFullDepth(root) ? '' : `, ${t('half depth')}`}`
            : '';
        const typed = (x) => (x && typeof x.location === 'string' ? x.location.trim() : '');
        return { groups: g ? groupChain(g, groups) : [], rack, units, location: typed(n) || (root !== n ? typed(root) : ''), host: root !== n ? root : null };
    };
    const gap = (code, leg, hop, n, extra = {}) => out.gaps.push(Object.assign({ code, leg, hop, node: n, link: null, portId: null, text: '' }, extra));

    const hosts = hostsOf(node);
    const root = hosts.length ? hosts[hosts.length - 1] : node;
    out.start = { node, hosts, place: placeOf(node), retired: isRetired(node) };
    [node, ...hosts].forEach((n) => { if (isRetired(n)) gap('retired', -1, -1, n); });

    // Which devices' cables are the device's own: a guest's, then each host's
    // in turn up to the outermost one (the box that is somewhere).
    const infra = (n) => hasPortGrid(n) || isRoutingDevice(n.type);
    // Whether a link at `from` may lead up from it, at the start and on the
    // walk alike. A Wi-Fi client it serves hangs below it. Up from a switch,
    // an AP or a routing device only to a switch or a routing device (an AP
    // is below them), by cable or by radio; from an AP, another AP too (a
    // mesh or a bridge), and a routing device's radio (an AP on a home
    // router's radio): which of two radio-serving ends is upstream is not
    // recorded, so that leg ends in apUpstream.
    const upFrom = (l, from, far, medium) => {
        if (medium === 'wireless') {
            const e = wifiLinkEnds(l, ...ends(l));
            if (e && e.ap && e.ap.node === from && !radioServes(far)) return false;
        }
        return !infra(from) || far.type === 'switch' || isRoutingDevice(far.type) || (from.type === 'ap' && far.type === 'ap');
    };
    const candidate = (l, from) => {
        if (l.source === l.target) return false;
        const far = other(l, from);
        if (!far || kin(from, far) || far === node || hosts.includes(far)) return false;
        const medium = mediumOf(l);
        if (isOffNetMedium(medium)) return false;
        return upFrom(l, from, far, medium);
    };
    // uplinkOf's pick; an AP's cable before its radio links, as from an AP
    // only a wired uplink is known to lead up.
    const firstOf = (n, list) => {
        const pick = (ls) => {
            const opt = { links: ls, nodes: byId };
            const u = uplinkOf(n, Object.assign({ skipNoPort: true }, opt)) || uplinkOf(n, opt);
            return u ? u.link : null;
        };
        const wiredFirst = n.type === 'ap' ? pick(list.filter((l) => mediumOf(l) !== 'wireless')) : null;
        return wiredFirst || pick(list);
    };
    const starts = [];
    [node, ...hosts].forEach((from) => {
        const own = linksOf(from).filter((l) => candidate(l, from));
        const first = firstOf(from, own);
        if (first) starts.push({ from, link: first });
        own.forEach((l) => { if (l !== first) starts.push({ from, link: l }); });
    });
    if (!starts.length) {
        // No cable at all, or cables that all hang below it (a core switch,
        // the root router): the second is no missing cable.
        const any = [node, ...hosts].some((n) => linksOf(n).some((l) => {
            const far = l.source !== l.target && other(l, n);
            return !!far && !kin(n, far) && !isOffNetMedium(mediumOf(l));
        }));
        // Joined by a link that carries no IP, and by nothing else: that is
        // where it is, and no cable is missing.
        let joined = null;
        if (!any) {
            [node, ...hosts].some((n) => linksOf(n).some((l) => {
                const far = l.source !== l.target && other(l, n);
                if (!far || kin(n, far) || !isNonIpMedium(mediumOf(l))) return false;
                joined = { link: l, far, medium: mediumOf(l) };
                return true;
            }));
        }
        if (joined) gap('offNet', -1, -1, root, joined);
        else gap(any ? 'noUplink' : 'noCable', -1, -1, root);
    }

    starts.forEach((s, li) => {
        const leg = { hops: [], stop: null, primary: li === 0 };
        out.legs.push(leg);
        const seen = new Set([node.id, ...hosts.map((h) => h.id)]);
        let from = s.from, link = s.link;
        // A hop taken only because it was the one cable on (no uplinkOf
        // answer) stands only if the walk then reaches somewhere up; a walk
        // that runs out at a dead end or a fork from there went down, not
        // up, so it is taken back to the device before it (guessed: the hop
        // index, gapAt: out.gaps' length as each hop began).
        let guessed = -1;
        const gapAt = [];
        for (;;) {
            const hi = leg.hops.length;
            gapAt.push(out.gaps.length);
            const far = other(link, from);
            const medium = mediumOf(link);
            const wired = medium !== 'wireless';
            const nicId = ifaceIdOn(link, from.id) || null;
            const farPortId = ifaceIdOn(link, far.id) || null;
            const grid = hasPortGrid(far);
            const pn = PORT_ID_RE.exec(farPortId || '');
            const attrs = grid && pn ? portAttrOf(far, farPortId) : { label: '', vlan: null, tagged: null };
            const bond = nicId ? bondOf(from, nicId) : null;
            let wifi = null, e = null;
            if (!wired) {
                e = wifiLinkEnds(link, ...ends(link));
                const ssid = linkWifiOf(link, 'ssid'), band = linkWifiOf(link, 'band');
                const ssidIn = ssid === undefined && live ? linkWifiSsid(link) : null;
                const bandIn = band === undefined && live ? linkWifiBand(link) : null;
                wifi = { ssid: ssid !== undefined ? ssid : ssidIn, band: band !== undefined ? band : bandIn,
                    signal: linkWifiOf(link, 'signal') ?? null, ssidInferred: ssid === undefined && ssidIn != null, bandInferred: band === undefined && bandIn != null };
            }
            const place = placeOf(far);
            const hop = { from, nic: portName(from, nicId), nicId, bond: bond ? (bond.name || bond.id) : '', link,
                cable: { tag: cableOf(link, 'label'), color: cableOf(link, 'color'), length: cableOf(link, 'length'), via: cableOf(link, 'via') },
                far, farPort: portName(far, farPortId), farPortId, jack: attrs.label, vlan: attrs.vlan, tagged: attrs.tagged,
                overflow: !!(grid && pn && hasExplicitPortCount(far) && Number(pn[1]) > far.portCount),
                medium, wifi, place, retired: isRetired(far) };
            leg.hops.push(hop);
            seen.add(far.id);
            const here = { link };
            if (wired) {
                if (grid && !farPortId) gap('noPort', li, hi, far, here);
                if (grid && pn && !attrs.label) gap('noJack', li, hi, far, { link, portId: farPortId });
                if (!hop.cable.via.trim()) gap('noVia', li, hi, far, here);
            }
            if (!place.groups.length) gap('notGrouped', li, hi, far, { link, text: place.location });
            else if (place.rack && !place.units) gap('notPlaced', li, hi, far, here);
            if (hop.retired) gap('retired', li, hi, far, here);
            const stop = (reason, n = far) => { leg.stop = { reason, node: n }; };
            // Nothing leads up from here: the dead end, unless it was reached
            // over a guessed hop, which is then taken back.
            const deadEnd = (reason) => {
                if (guessed > 0) {
                    leg.hops.length = guessed;
                    out.gaps.length = gapAt[guessed];
                    const back = leg.hops[guessed - 1];
                    gap('noUplink', li, guessed - 1, back.far, { link: back.link });
                    stop('end', back.far);
                    return;
                }
                if (reason === 'end') gap('noUplink', li, hi, far, here);
                stop(reason);
            };
            // Why the walk ends here, or where it goes on.
            if (!wired && (!e || !e.ap)) { gap('radioUnknown', li, hi, far, here); stop('radioUnknown'); break; }
            // Two ends that both serve radio (AP to AP, an AP on a router's radio).
            if (!wired && radioServes(e.client.node)) { gap('apUpstream', li, hi, far, here); stop('apUpstream'); break; }
            if (isRoutingDevice(far.type)) { stop('routing'); break; }
            if (grid && wired) { stop('faceplate'); break; }
            // Onward from the far device: an AP reached by radio over its
            // cables up only; anything else over every link up but the one it
            // came by.
            const byRadio = far.type === 'ap' && !wired;
            const onward = linksOf(far).filter((l) => l !== link && l.source !== l.target && candidateOnward(l, far, byRadio));
            const known = firstOf(far, onward);
            const next = known || (onward.length === 1 ? onward[0] : null);
            if (!next) {
                if (onward.length > 1) { deadEnd('several'); break; }
                // An AP whose only way on is by radio to another radio-serving
                // device: a mesh hop, or an AP on a router's radio.
                const meshOnly = byRadio && linksOf(far).some((l) => l !== link && mediumOf(l) === 'wireless' && radioServes(other(l, far)));
                if (meshOnly) { gap('apUpstream', li, hi, far, here); stop('apUpstream'); break; }
                deadEnd('end'); break;
            }
            const after = other(next, far);
            if (!after || seen.has(after.id)) { stop('loop', after || far); break; }
            if (leg.hops.length >= LOCATE_HOPS_MAX) { stop('depth'); break; }
            if (!known && guessed < 0) guessed = leg.hops.length;
            from = far; link = next;
        }
    });
    return out;

    function candidateOnward(l, n, wiredOnly) {
        const far = other(l, n);
        if (!far || kin(n, far)) return false;
        const medium = mediumOf(l);
        if (isOffNetMedium(medium)) return false;
        if (medium === 'wireless') {
            if (wiredOnly) return false;
            const e = wifiLinkEnds(l, ...ends(l));
            // Only up to the side that serves it, never down to a client.
            if (!(e && e.ap && e.ap.node === far)) return false;
        }
        // From an AP reached by radio, never down its cables to a device
        // below it (the start's own rule).
        return upFrom(l, n, far, medium);
    }
}

// ---- Locate in plain words (docs/BACKLOG.md, feature 1, stage 4) ----
// The Simple view's answer to "where is it plugged in", read from the same
// locatePath: one short sentence per step (Japanese and Russian read better
// that way than as one long chain), only the primary cable, no via, no VLAN
// and no rack units. The switch's port is a "socket", its jack label the
// "wall socket". Groups are named, never their kind: Simple has no Groups
// tab, but a document made in the Full editor still shows its rooms. A gap is
// said in plain words ("Which socket is not written down."), never guessed.
// Names, port names and jack labels are data and are never translated.
const locPlainName = (n) => (n && n.name && String(n.name).trim()) || (n ? n.id : '');
// A link that carries no IP, by the name people use (names, not translated;
// a serial line is a word).
const offNetMediumName = (m) => ({ thread: 'Thread', zigbee: 'Zigbee', zwave: 'Z-Wave', bluetooth: 'Bluetooth' }[m] || t('a serial line'));
function locatePlainSentence(path) {
    if (!path || !path.start) return '';
    const out = [];
    const hosts = path.start.hosts;
    if (hosts.length) out.push(t('Runs on {host}.', { host: locPlainName(hosts[hosts.length - 1]) }));
    const leg = path.legs[0];
    if (!leg) {
        const g = path.gaps.find((x) => x.code === 'noCable' || x.code === 'noUplink' || x.code === 'offNet');
        if (g && g.code === 'offNet') out.push(t('Joined to {device} by {medium}. No cable is expected.', { device: locPlainName(g.far), medium: offNetMediumName(g.medium) }));
        else out.push(t(g && g.code === 'noUplink' ? 'What it is plugged into is not written down.' : 'Not plugged into anything yet.'));
        return out.join(' ');
    }
    leg.hops.forEach((h, i) => {
        const who = locPlainName(h.from), far = locPlainName(h.far);
        const gapHere = (code) => path.gaps.some((g) => g.leg === 0 && g.hop === i && g.code === code);
        // The subject-less form only for the device itself: a VM's first
        // step starts from its host, which is then named.
        const own = h.from === path.start.node;
        if (h.medium === 'wireless') {
            const unknown = gapHere('radioUnknown');
            // Two ends that both serve radio (AP to AP, an AP on a router's
            // radio): which side is upstream is not held, so no "through".
            const peers = !unknown && gapHere('apUpstream') && radioServes(h.from) && radioServes(h.far);
            if (unknown || peers) out.push(own ? t('On Wi-Fi with {device}.', { device: far }) : t('{device} is on Wi-Fi with {other}.', { device: who, other: far }));
            else out.push(own ? t('On Wi-Fi through {ap}.', { ap: far }) : t('{device} is on Wi-Fi through {ap}.', { device: who, ap: far }));
            if (unknown) out.push(t('Which access point it uses is not written down.'));
        } else {
            // A "socket" is a switch's, an AP's or a router's port; a NIC on
            // a phone or a PC passed through is no socket anyone looks for.
            const k = h.farPort && (hasPortGrid(h.far) || isRoutingDevice(h.far.type)) ? (h.jack ? 'jack' : 'port') : 'none';
            const v = { device: who, switch: far, port: h.farPort, jack: h.jack };
            const first = { jack: 'Plugged into {switch}, socket {port} (wall socket {jack}).', port: 'Plugged into {switch}, socket {port}.', none: 'Plugged into {switch}.' };
            const later = { jack: '{device} is plugged into {switch}, socket {port} (wall socket {jack}).', port: '{device} is plugged into {switch}, socket {port}.', none: '{device} is plugged into {switch}.' };
            out.push(t((own ? first : later)[k], v));
            if (gapHere('noPort')) out.push(t('Which socket is not written down.'));
        }
        // A device on the path that is out of service, as Full flags it.
        if (gapHere('retired')) out.push(t('{device} is retired.', { device: far }));
    });
    const last = leg.hops[leg.hops.length - 1];
    if (last && last.place.groups.length) out.push(t('{device} is in {place}.', { device: locPlainName(last.far), place: last.place.groups.map((g) => g.name || '').filter(Boolean).join(' › ') }));
    // Why the walk ended short of a socket, where that is worth a line.
    const s = leg.stop;
    if (s && s.reason === 'apUpstream') out.push(t('Which access point is upstream is not written down.'));
    else if (s && ['end', 'several', 'loop'].includes(s.reason)) out.push(t('What {device} is plugged into is not written down.', { device: locPlainName(s.reason === 'loop' ? last.far : s.node) }));
    else if (s && s.reason === 'depth') out.push(t(leg.hops.length === 1 ? 'Stopped after {n} step.' : 'Stopped after {n} steps.', { n: leg.hops.length }));
    return out.join(' ');
}

// The socket an end device is plugged into, for the Simple summary's Where
// cell: "Office switch, socket 12 (Reception 2)", or '' when the register
// does not hold one. Only a cable path (a device on Wi-Fi is in no socket)
// that ends on a port that is picked, at a switch, an AP or a routing device.
// A switch, an AP or a routing device itself gets none: its uplink is
// topology, which the map shows. -> string
function locateSocketText(node, opts) {
    if (!node || hasPortGrid(node) || isRoutingDevice(node.type)) return '';
    const leg = locatePath(node, opts).legs[0];
    if (!leg || !leg.stop || !['faceplate', 'routing'].includes(leg.stop.reason)) return '';
    if (leg.hops.some((h) => h.medium === 'wireless')) return '';
    const h = leg.hops[leg.hops.length - 1];
    if (!h.farPort) return '';
    // A switch out of service says so: the socket is no working one.
    const v = { switch: locPlainName(h.far) + (h.retired ? ' (' + statusName('retired') + ')' : ''), port: h.farPort, jack: h.jack };
    return h.jack ? t('{switch}, socket {port} ({jack})', v) : t('{switch}, socket {port}', v);
}

// ---- Places typed as text ----
// A place written on one line: the free-text location a register held before
// groups ("Building A / Server room / Rack 3", "HQ > IT", "Floor 2, Room 4"),
// a spreadsheet's group column, a pasted table cell. Split on " / ", ">" or
// "," (the agreed scope): a slash needs its spaces, so "Rack A/B" is one name.
const PLACE_SPLIT_RE = /\s+\/\s+|\s*>\s*|\s*,\s*/;
const splitPlacePath = (text) => String(text == null ? '' : text).split(PLACE_SPLIT_RE).map(groupName).filter(Boolean);
// Compared the way a person reads them: case aside, a run of spaces as one,
// and " / " however it was spaced, so "server room/rack 3" finds the path.
const placeKey = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ').replace(/ ?\/ ?/g, ' / ').toLowerCase();

// A unit range at the end of a location ("U12", "U12-U13", "u 7–8"): where
// in its rack a device sits, not a group of its own. -> { u, height } | null.
const RACK_SPAN_RE = /^u\s?(\d{1,2})(?:\s*[-–]\s*u?\s?(\d{1,2}))?$/i;
function parseRackSpan(text) {
    const m = RACK_SPAN_RE.exec(String(text == null ? '' : text).trim());
    if (!m) return null;
    const u = Number(m[1]), top = m[2] === undefined ? u : Number(m[2]);
    if (u < 1 || top < u) return null;
    return { u, height: top - u + 1 };
}

// The kind a group named like this most likely is ("Rack 3" a rack, "2nd
// floor" a floor), in the languages Topo speaks, else custom. Only a guess,
// made where groups are made from text (Make groups from locations, a
// spreadsheet's group column); the kind is one change away in the Groups
// tab. Whole words, not substrings: "Storage" is no rack for holding "rack".
const GROUP_KIND_WORDS = [
    ['rack', /(?<![\p{L}\p{N}])(rack|cabinet|gabinete|bastidor|armário|armario|стойка|шкаф)(?!\p{L})|ラック/iu],
    ['floor', /(?<![\p{L}\p{N}])(floor|level|storey|piso|planta|andar|nivel|этаж)(?!\p{L})|階|フロア/iu],
    ['room', /(?<![\p{L}\p{N}])(room|sala|cuarto|closet|idf|mdf|office|oficina|escritório|escritorio|помещение|комната|серверная|кабинет)(?!\p{L})|室|部屋/iu],
    // A site is filed as a building: Topo has no kind above one, and the
    // top of a location path is the place somebody drives to.
    ['building', /(?<![\p{L}\p{N}])(building|bldg|edificio|edifício|prédio|predio|torre|tower|hq|headquarters|site|campus|branch|sede|matriz|sucursal|filial|здание|корпус|кампус|филиал)(?!\p{L})|棟|ビル|本社|支社|支店|拠点/iu]
];
// `fallback` is the kind when no word matches: 'custom', except where the
// caller knows more (the top of a typed path is nearly always a site).
function guessGroupKind(name, fallback = 'custom') {
    const hit = GROUP_KIND_WORDS.find(([, re]) => re.test(String(name || '')));
    return hit ? hit[0] : fallback;
}

// A place typed as text, against the groups: the group it names, or why not.
// Tried first as a whole path, as groupPath() prints it, so a name holding a
// separator ("Smith, J.") still finds its group; then as a group id (what a
// select hands over); then segment by segment. The first segment may be any
// group of that name (one, or it is ambiguous), and each one after it a group
// inside the one before. -> { group } | { ambiguous: n } | { missing:
// [segments still to make], parent: the deepest group found, or null } |
// { none: true } for blank.
function findGroupByPath(text, groups = state.groups) {
    const list = groups || [];
    const whole = placeKey(text);
    if (!whole) return { none: true };
    const byPath = list.filter((g) => placeKey(groupPath(g, list)) === whole);
    if (byPath.length === 1) return { group: byPath[0] };
    if (byPath.length > 1) return { ambiguous: byPath.length };
    const byId = groupById(String(text).trim(), list);
    if (byId) return { group: byId };
    const parts = splitPlacePath(text);
    if (!parts.length) return { none: true };
    const named = (seg, inside) => list.filter((g) => placeKey(groupLabel(g)) === placeKey(seg) && (inside === undefined || (g.parent || null) === inside));
    const first = named(parts[0]);
    if (first.length > 1) return { ambiguous: first.length };
    if (!first.length) return { missing: parts, parent: null };
    let cur = first[0];
    for (let i = 1; i < parts.length; i++) {
        const next = named(parts[i], cur.id);
        if (next.length > 1) return { ambiguous: next.length };
        if (!next.length) return { missing: parts.slice(i), parent: cur };
        cur = next[0];
    }
    return { group: cur };
}

// Paths resolved against `groups` and the groups this maker has planned to
// make, so a sheet naming "Building A / Rack 3" on ten rows makes each group
// once. Pure: nothing is added to `groups`; `made` is the list to add, in
// order, every parent ahead of its children. resolve(text, create) ->
// { group, made: n } | { ambiguous: n } | { missing: path } | { none: true }.
function groupPathMaker(groups = state.groups) {
    const made = [];
    const all = () => (groups || []).concat(made);
    // The top of a path with more below it ("HQ / Floor 2 / Sales") is a
    // site whatever it is called, so a name that says nothing is a building
    // there. A lone name ("Sales") is not known to be one, until a later
    // path puts something inside it: the order the paths come in does not
    // decide the kind.
    const loneTops = new Set();
    const resolve = (text, create) => {
        const r = findGroupByPath(text, all());
        if (!r.missing) return Object.assign({ made: 0 }, r);
        if (!create) return { missing: (r.parent ? [groupPath(r.parent, all())] : []).concat(r.missing).join(' / ') };
        let parent = r.parent;
        if (parent && loneTops.delete(parent.id) && parent.kind === 'custom') parent.kind = 'building';
        r.missing.forEach((seg, i) => {
            const said = guessGroupKind(seg, '');
            const top = !parent;
            const g = makeGroup({ name: seg, kind: said || (top && i < r.missing.length - 1 ? 'building' : 'custom'), parent: parent ? parent.id : null });
            if (top && !said && i === r.missing.length - 1) loneTops.add(g.id);
            made.push(g);
            parent = g;
        });
        return { group: parent, made: r.missing.length };
    };
    return { made, resolve, all };
}

// A device moved into another group: what it keeps of its place in a rack.
// Into a rack it keeps it all (moving a rack's contents to another keeps
// their units and faces), anywhere else it loses the lot, as the device
// editor's picker has it (setNodeGroup, js/groups.js). -> the keys to drop.
const RACK_KEYS = ['rackU', 'rackHeight', 'rackFace', 'rackDepth'];
const rackKeysLost = (node, toGroup) => (isRackGroup(toGroup) ? [] : RACK_KEYS.filter((k) => node && node[k] !== undefined));

// ============================================================================
// Hosts: the device a VM or a container runs on (Review-Packs/Topo-groups.md,
// "Round 3", item 2; document v10)
// ============================================================================
// node.host names, by id, the device a virtual one (isVirtualType) runs on. A
// VM runs on a computer (HOST_TYPES): a server (a hypervisor or a NAS is
// drawn as one), a workstation running a desktop hypervisor, or a custom
// device, the appliance Topo has no type for; a container runs on one of
// those or on a VM. That is the whole nesting: a container in a VM, one
// level, and no VM in a VM or anything in a container (the owner's rule).
// Network gear, phones, printers, cameras and the rest are not hosts: the
// rack view lights a host under a dragged VM and takes the drop, and a VM
// let go over the core switch must not end up running on it. A cloud stands
// for the internet or another site, not a box, so nothing runs on one.
//
// What follows from it, kept by repairHosts():
//   - a guest takes no rack units of its own: in a rack it is where its host
//     is (rackSpanText reads the host's units for it), so a VM never claims,
//     or overlaps on, a unit of the rack;
//   - its group is its host's (the outermost host's, for a container in a
//     VM): a VM sits in the room its hypervisor sits in. Moving a host into
//     another group takes its guests with it; a guest's own Group picker,
//     its table cell and the bulk panel's Move to group leave it to its host.
// Its map position and its cables are its own and stay as they are.
//
// The host types offered first by the pickers (the device editor's Runs on,
// the table, the bulk panel); any other device that canHost() is still a
// host, listed after them, since a PC can run containers too.
const HOST_SUGGESTED = { vm: ['server'], container: ['server', 'vm'] };
// May a device of guestType run on `host`? Types only: whether the host is
// itself on something is the next level's question, and the two rules
// together stop at one level.
const HOST_TYPES = ['server', 'pc', 'custom'];
function canHost(guestType, host) {
    if (!host || !isVirtualType(guestType)) return false;
    return HOST_TYPES.includes(host.type) || (guestType === 'container' && host.type === 'vm');
}
// How deep the chain may go: a container on a VM on a server. A walk stops
// there whatever a scratch copy that skipped the repair says.
const HOST_DEPTH_MAX = 2;
// The device it runs on, or null. Read through getNode, so a borrowed
// document (the report's binder sweep, a scratch copy) answers for itself.
const hostOf = (node) => (node && node.host ? getNode(node.host) || null : null);
// Its hosts, innermost first: [VM, server] for a container in a VM.
function hostChainOf(node) {
    const out = [];
    const seen = new Set([node && node.id]);
    for (let h = hostOf(node); h && !seen.has(h.id) && out.length < HOST_DEPTH_MAX; h = hostOf(h)) { seen.add(h.id); out.push(h); }
    return out;
}
// The outermost host, the one that is somewhere: null when it runs on nothing.
const hostRootOf = (node) => { const c = hostChainOf(node); return c.length ? c[c.length - 1] : null; };
// What runs on `host` itself (not on its guests), in document order.
const guestsOf = (host, nodes = state.nodes) => (host ? (nodes || []).filter((n) => n && n.host === host.id && n !== host) : []);
// Everything that runs on `host`, a VM's containers straight after the VM:
// what the rack view draws in its box and the report lists beside it.
const guestTreeOf = (host, nodes = state.nodes) => guestsOf(host, nodes).flatMap((g) => [g, ...guestsOf(g, nodes).filter((c) => c !== host)]);
// The devices `guest` may run on, suggested types first, then by name.
function hostCandidates(guest, nodes = state.nodes) {
    if (!guest || !isVirtualType(guest.type)) return [];
    const first = HOST_SUGGESTED[guest.type] || [];
    const rank = (n) => (first.includes(n.type) ? 0 : 1);
    return (nodes || []).filter((n) => n && n !== guest && n.id !== guest.id && canHost(guest.type, n))
        .sort((a, b) => rank(a) - rank(b) || String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { numeric: true, sensitivity: 'base' }));
}
const isSuggestedHost = (guestType, host) => !!host && (HOST_SUGGESTED[guestType] || []).includes(host.type);
// The host as a spreadsheet cell: its name, or its id when another device
// has the same name (an import would find two and refuse the row).
function hostRefText(id, nodes = state.nodes) {
    const h = id ? (nodes || []).find((n) => n && n.id === id) : null;
    if (!h) return '';
    const name = String(h.name || '').trim();
    const key = name.toLowerCase();
    return name && (nodes || []).filter((n) => n && String(n.name || '').trim().toLowerCase() === key).length === 1 ? name : h.id;
}

// The host rule, in place, on a list of devices as loaded or as edited:
//   1. a host that is not in the list, is the device itself or is not one
//      this device may run on (canHost) is dropped, and so is the host of a
//      device that is not virtual (the schema's reader drops that on load;
//      a VM retyped to a server in this session still holds it);
//   2. a chain that comes back round is cut where it closes (the type rule
//      makes one impossible, but a walk must never depend on that);
//   3. a virtual device keeps no rack units, host or not;
//   4. a guest's group is its outermost host's, or none.
// Runs on load (loadDocState), on every save() (so an edit anywhere, a
// host moved into a room, a host deleted, a guest retyped to a server,
// leaves the document sound without each path knowing the rule) and after
// the spreadsheet and the bulk panel write a scratch copy. The first device
// holding an id is the one a host reference means, as everywhere else.
// Returns the list.
function repairHosts(nodes) {
    const list = Array.isArray(nodes) ? nodes : [];
    const byId = new Map();
    list.forEach((n) => { if (n && typeof n === 'object' && !byId.has(n.id)) byId.set(n.id, n); });
    list.forEach((n) => {
        if (!n || typeof n !== 'object' || n.host === undefined) return;
        const h = isVirtualType(n.type) && typeof n.host === 'string' ? byId.get(n.host) : null;
        if (!h || h === n || !canHost(n.type, h)) delete n.host;
    });
    list.forEach((n) => {
        if (!n || !n.host) return;
        const seen = new Set([n]);
        for (let h = byId.get(n.host); h && h.host; h = byId.get(h.host)) {
            if (seen.has(h) || seen.size > HOST_DEPTH_MAX) { delete n.host; break; }
            seen.add(h);
        }
    });
    list.forEach((n) => {
        if (!n || !isVirtualType(n.type)) return;
        RACK_KEYS.forEach((k) => { if (n[k] !== undefined) delete n[k]; });
        if (!n.host) return;
        let root = byId.get(n.host);
        for (let i = 0; root && root.host && i < HOST_DEPTH_MAX; i++) root = byId.get(root.host) || root;
        if (root && root.group) { if (n.group !== root.group) n.group = root.group; } else if (n.group !== undefined) delete n.group;
    });
    return list;
}

// ---- A rack's height changed ("Round 2", item 4) ----
// A new height keeps every device on the units printed beside it. On a rack
// numbered from the bottom the units come and go at the top and nothing
// stored moves. On one numbered from the top they come and go at the bottom,
// so every device's stored unit (counted from the bottom, see "How a rack's
// units are numbered") moves by the change and "U3" is still U3: a rack
// drawn at the default 42U and corrected to the 24U it really is keeps the
// devices placed at its top where they were. A device that was inside the
// rack and would not be any more loses its unit and face (it stays in the
// rack, under Not placed yet, with its height and depth, as Clear its units
// leaves it) rather than hang outside as a finding; every way of changing
// the height asks first, naming them. One already outside is left outside,
// still a finding. Pure: -> { shift, lost: [node] }.
function rackResizePlan(rack, height, nodes = state.nodes) {
    const shift = rackTopDown(rack) ? height - rackTop(rack) : 0;
    const lost = rackMembers(rack, nodes).filter((n) => {
        const s = rackSpanOf(n);
        return s && rackSpanInside(rack, s.lo, s.hi) && !(s.lo + shift >= 1 && s.hi + shift <= height);
    });
    return { shift, lost };
}
// Where the devices a shorter rack would lose can go instead, so a rack drawn
// at 42U with its gear at the top, corrected to 24U, does not need each
// device dragged down first. Worked out on a copy of the rack as it will be
// (the others already on their new units): first all of them moved by one
// amount, down on a rack numbered from the bottom (its units go at the top),
// up on one numbered from the top, which keeps their order and the gaps
// between them; when that runs into another device or the end of the rack,
// one by one from the end they leave, each to the nearest free units on its
// own face, so the order still holds. One that finds no room stays lost.
// Pure: -> { moves: [{ node, rackU }], left: [node], up }.
function rackShrinkMoves(rack, height, nodes = state.nodes) {
    const plan = rackResizePlan(rack, height, nodes);
    const up = rackTopDown(rack);
    if (!plan.lost.length) return { moves: [], left: [], up };
    const lost = new Set(plan.lost);
    const after = { ...rack, uHeight: height };
    const members = rackMembers(rack, nodes);
    const copy = new Map(members.map((n) => [n, { ...n }]));
    const reset = () => members.forEach((n) => {
        const c = copy.get(n);
        if (lost.has(n) || !Number.isInteger(n.rackU)) delete c.rackU;
        else c.rackU = n.rackU + plan.shift;
    });
    const scratch = () => [...copy.values()];
    const fits = (n, lo) => rackSpanCheck(after, rackFaceOf(n), lo, rackHeightOf(n), n.id, scratch()).ok;
    const order = plan.lost.slice().sort((a, b) => (up ? a.rackU - b.rackU : b.rackU + rackHeightOf(b) - (a.rackU + rackHeightOf(a))));

    // 1. All by one amount, so the stack keeps its shape.
    reset();
    const los = plan.lost.map((n) => n.rackU + plan.shift), his = plan.lost.map((n) => n.rackU + plan.shift + rackHeightOf(n) - 1);
    const delta = up ? 1 - Math.min(...los) : height - Math.max(...his);
    if (order.every((n) => { const lo = n.rackU + plan.shift + delta; if (!fits(n, lo)) return false; copy.get(n).rackU = lo; return true; })) {
        return { moves: order.map((n) => ({ node: n, rackU: copy.get(n).rackU })), left: [], up };
    }
    // 2. One by one, the nearest free units to the end they leave.
    reset();
    const moves = [], left = [];
    order.forEach((n) => {
        const h = rackHeightOf(n);
        let at = null;
        if (up) { for (let lo = 1; lo + h - 1 <= height && at === null; lo++) if (fits(n, lo)) at = lo; }
        else { for (let lo = height - h + 1; lo >= 1 && at === null; lo--) if (fits(n, lo)) at = lo; }
        if (at === null) { left.push(n); return; }
        copy.get(n).rackU = at;
        moves.push({ node: n, rackU: at });
    });
    return { moves, left, up };
}

// Writes it, in place, on `rack` and `nodes`: the caller's batch() makes it
// one undo step. opts.move: the devices it would lose go where
// rackShrinkMoves puts them instead, those with no room still lose their
// units. -> the plan it followed (with its moves).
function applyRackHeight(rack, height, nodes = state.nodes, opts = {}) {
    const moved = opts.move ? rackShrinkMoves(rack, height, nodes) : { moves: [] };
    const to = new Map(moved.moves.map((m) => [m.node, m.rackU]));
    const plan = rackResizePlan(rack, height, nodes);
    const lost = new Set(plan.lost);
    rackMembers(rack, nodes).forEach((n) => {
        if (!Number.isInteger(n.rackU)) return;
        if (to.has(n)) { n.rackU = asRackU(to.get(n)); return; }
        if (lost.has(n)) { delete n.rackU; delete n.rackFace; return; }
        if (plan.shift) n.rackU = asRackU(n.rackU + plan.shift);
    });
    rack.uHeight = height;
    return { ...plan, moves: moved.moves };
}

// The question when the lost devices can be moved (rackShrinkMoves): each
// named with where it is and where it would go. '' when none is lost or
// none has room. -> { text, n, up } or null.
function rackShrinkChoice(rack, height, nodes = state.nodes, groups = state.groups) {
    const { lost } = rackResizePlan(rack, height, nodes);
    if (!lost.length) return null;
    const { moves, left, up } = rackShrinkMoves(rack, height, nodes);
    if (!moves.length) return null;
    const after = { ...rack, uHeight: height };
    const to = new Map(moves.map((m) => [m.node, m.rackU]));
    // Listed as they stand in the rack, top first.
    const lines = lost.slice().sort((a, b) => b.rackU - a.rackU).slice(0, RACK_LOST_LIST_MAX).map((n) => {
        const where = `• ${n.name || n.id} (${rackSpanText(n, groups)})`;
        return to.has(n) ? `${where} → ${rackUnitsText(after, to.get(n), to.get(n) + rackHeightOf(n) - 1)}` : where;
    });
    if (lost.length > RACK_LOST_LIST_MAX) lines.push(t('…and {n} more.', { n: lost.length - RACK_LOST_LIST_MAX }));
    const text = [t(lost.length === 1 ? '{rack} becomes {h}U. This device is in units it loses:' : '{rack} becomes {h}U. These {n} devices are in units it loses:',
        { rack: groupLabel(rack), h: height, n: lost.length }), ...lines,
    t(up ? 'Moving them up keeps them in the same order, in the units that are left.' : 'Moving them down keeps them in the same order, in the units that are left.')];
    if (left.length) text.push(t(left.length === 1 ? 'One of them has no room left and waits under Not placed yet.' : '{n} of them have no room left and wait under Not placed yet.', { n: left.length }));
    return { text: text.join('\n'), n: lost.length, up };
}
// The question asked before: which devices lose their units, by name and
// where they are now. '' when none does (a taller rack, or free units).
const RACK_LOST_LIST_MAX = 12;
function rackShrinkQuestion(rack, height, nodes = state.nodes, groups = state.groups) {
    const { lost } = rackResizePlan(rack, height, nodes);
    if (!lost.length) return '';
    const lines = lost.slice(0, RACK_LOST_LIST_MAX).map((n) => `• ${n.name || n.id} (${rackSpanText(n, groups)})`);
    if (lost.length > RACK_LOST_LIST_MAX) lines.push(t('…and {n} more.', { n: lost.length - RACK_LOST_LIST_MAX }));
    return [t(lost.length === 1
        ? '{rack} becomes {h}U. This device is in units it loses, so it loses its place and waits under Not placed yet:'
        : '{rack} becomes {h}U. These {n} devices are in units it loses, so they lose their places and wait under Not placed yet:',
    { rack: groupLabel(rack), h: height, n: lost.length }), ...lines].join('\n');
}

// ============================================================================
// Providers (document v15)
// ============================================================================
// Who is responsible for what, so someone new to the site knows whom to call:
// the ISP, the phone company, the IT support firm, the alarm company, the
// vendor under contract. doc.providers is a list of its own, like the Wi-Fi
// networks, and three records name one by id where the responsibility lies:
//   node.providers   a device (the modem, the PBX, the NVR);
//   link.providers   a cable or circuit (the fibre into the building);
//   group.providers  a site, room or rack: every device inside, at any depth.
// Several per item since v18 (the ISP and the IT firm on one router). There
// is no "main" one: a provider's role is its service. Inheritance is per
// service: what a device names covers the services it names, and for each
// service it names nobody for, its hosts (a container's VM, then the
// server), then its groups innermost first, answer (nodeProviders).
// Contact details are the provider's, never a person's private data the
// network needs: the visitor types what they want printed.
const PROVIDER_SERVICES = ['internet', 'phone', 'it', 'security', 'power', 'vendor', 'cloud', 'other'];
const PROVIDER_SERVICE_LABEL = {
    internet: 'Internet', phone: 'Phone / VoIP', it: 'IT support', security: 'CCTV / alarm',
    power: 'Power / UPS', vendor: 'Hardware vendor', cloud: 'Cloud / hosting', other: 'Other'
};
// What a sheet or a hand-edited file may say for each, in the five locales.
const PROVIDER_SERVICE_ALIASES = {
    internet: ['internet', 'isp', 'internet provider', 'internet service provider', 'broadband', 'fibre', 'fiber', 'wan', 'carrier', 'proveedor de internet', 'provedor de internet', 'интернет', 'インターネット'],
    phone: ['phone', 'phone / voip', 'phone/voip', 'voip', 'telephony', 'telephone', 'pbx', 'telefonía', 'telefonia', 'telefone', 'телефония', '電話'],
    it: ['it', 'it support', 'msp', 'managed service provider', 'support', 'soporte', 'soporte ti', 'suporte', 'suporte de ti', 'ит-поддержка', 'itサポート'],
    security: ['security', 'cctv', 'cctv / alarm', 'cctv/alarm', 'alarm', 'alarms', 'surveillance', 'cámaras', 'alarma', 'câmeras', 'alarme', 'видеонаблюдение', '防犯'],
    power: ['power', 'power / ups', 'power/ups', 'ups', 'electricity', 'electrical', 'energía', 'energia', 'электропитание', '電源'],
    vendor: ['vendor', 'hardware vendor', 'hardware', 'supplier', 'reseller', 'manufacturer', 'warranty', 'proveedor', 'fornecedor', 'поставщик', 'ベンダー'],
    cloud: ['cloud', 'cloud / hosting', 'cloud/hosting', 'hosting', 'saas', 'datacenter', 'data centre', 'nube', 'nuvem', 'облако', 'クラウド'],
    other: ['other', 'otro', 'outro', 'другое', 'その他']
};
const PROVIDER_NAME_MAX = 120;
const PROVIDER_TEXT_MAX = 200;     // a phone, an email, an account, the hours
const PROVIDER_NOTES_MAX = 2000;
const PROVIDER_MAX = 100;
function providerServiceKey(v) {
    const s = typeof v === 'string' ? v.trim().toLowerCase().replace(/\s+/g, ' ') : '';
    if (!s) return '';
    if (PROVIDER_SERVICES.includes(s)) return s;
    const hit = PROVIDER_SERVICES.find((k) => PROVIDER_SERVICE_ALIASES[k].includes(s)
        || (typeof t === 'function' && t(PROVIDER_SERVICE_LABEL[k]).toLowerCase() === s));
    return hit || '';
}
const asProviderService = (v) => providerServiceKey(v) || undefined;
const providerServiceLabel = (k) => (PROVIDER_SERVICE_LABEL[k] ? t(PROVIDER_SERVICE_LABEL[k]) : '');
// One line, trimmed and bounded; left out when blank.
const providerLine = (max) => (v) => { const x = portText(v).trim().slice(0, max); return x || undefined; };
const providerNotes = (v) => { const x = asText(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, PROVIDER_NOTES_MAX); return x || undefined; };
const providerEmailOk = (v) => isBlank(v) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim());

// The order is the key order of the JSON (see the schema's header).
const PROVIDER_FIELDS = [
    // Devices, cables and groups name a provider by id, so a missing one is minted.
    { key: 'id', kind: 'raw', read: (v) => asGroupRef(v) || nextId('pv'), label: 'ID', csv: 'provider_id' },
    { key: 'name', kind: 'raw', read: providerLine(PROVIDER_NAME_MAX), write: providerLine(PROVIDER_NAME_MAX), label: 'Name', keys: 'name', csv: 'name' },
    { key: 'service', kind: 'raw', read: asProviderService, write: asProviderService, label: 'Service', csv: 'service',
      validate: (v) => isBlank(v) || !!providerServiceKey(v) },
    { key: 'contact', kind: 'raw', read: providerLine(PROVIDER_TEXT_MAX), write: providerLine(PROVIDER_TEXT_MAX), label: 'Contact person', keys: 'words', csv: 'contact' },
    { key: 'phone', kind: 'raw', read: providerLine(PROVIDER_TEXT_MAX), write: providerLine(PROVIDER_TEXT_MAX), label: 'Phone', keys: 'tel', csv: 'phone' },
    { key: 'email', kind: 'raw', read: providerLine(PROVIDER_TEXT_MAX), write: providerLine(PROVIDER_TEXT_MAX), label: 'Email', keys: 'email', csv: 'email',
      validate: providerEmailOk },
    { key: 'account', kind: 'raw', read: providerLine(PROVIDER_TEXT_MAX), write: providerLine(PROVIDER_TEXT_MAX), label: 'Account / contract', keys: 'code', csv: 'account' },
    { key: 'hours', kind: 'raw', read: providerLine(PROVIDER_TEXT_MAX), write: providerLine(PROVIDER_TEXT_MAX), label: 'Support hours / SLA', keys: 'prose', csv: 'support_hours' },
    { key: 'notes', kind: 'raw', read: providerNotes, write: providerNotes, label: 'Notes', keys: 'prose', csv: 'notes' },
    // v19 (step 7j): the availability their devices are held to in the
    // reports, and whether it counts only during their support hours. A
    // contract's fact, so it travels in providers.csv (D299).
    { key: 'target', kind: 'raw', read: asTarget, write: asTarget, label: 'Availability target (%)', csv: 'availability_target' },
    { key: 'targetHours', kind: 'flag', label: 'Judge the target only during their support hours', csv: 'target_support_hours' }
];
// Load: coerced through the table, one record per id (a repeated id is
// reminted), at most PROVIDER_MAX. Mutates nothing it is given.
function normalizeProviders(list) {
    return keepIdsUnique((Array.isArray(list) ? list : [])
        .filter((p) => p && typeof p === 'object' && !Array.isArray(p))
        .slice(0, PROVIDER_MAX)
        .map((p) => readFields(PROVIDER_FIELDS, p)), 'pv');
}
// Save: no key at all when there are none, so a document that never named a
// provider serializes as it did before they existed.
const serializeProviders = (list) => (list && list.length ? list.map((p) => writeFields(PROVIDER_FIELDS, p)) : undefined);
const makeProvider = (fields) => readFields(PROVIDER_FIELDS, Object.assign({ id: nextId('pv') }, fields));

// ---- Watched addresses (document v20, docs/SCOPE.md D371-D374, step 8d) ----
// Addresses the owner wrote down to be checked, beside the devices: a public
// resolver, the ISP's gateway, a cloud service, a box not drawn. Never a
// scanner (D380): one address each, never a range, a subnet or a wildcard,
// and nothing is checked unless it has checks and a PC monitors. doc.watch,
// at most WATCH_MAX, each:
//   id         'wa' and a number, stable (its checks' states and statistics)
//   name       what it is ("Google DNS", "ISP gateway")
//   address    one IPv4 or IPv6 address, or one host name
//   group      the group it is in (its quiet windows, the site monitors'
//              assignment); absent: the whole site
//   via        the device on the map it is reached through (root cause:
//              not answering because that device is not answering)
//   providers  who answers for it (routing, targets, their report), by id
//   outage     'raise': an outage raises an issue; absent: Record only (a
//              new watched address starts there, D373)
//   target     its availability target, as a device's
//   notes      free text
//   checks     its answer checks, as a device's (no `ip`: it has one address)
// Not on the map and not in the findings. In the spreadsheet as
// watched.csv once there is one.
const WATCH_MAX = 64;
const WATCH_NAME_MAX = 120;
// One address, never more: an IP, or a host name whose last label has a
// letter (so "10.0.0.1-20" or "10.0.0.*" is not read as a name).
function asWatchAddress(v) {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s || s.length > 253) return undefined;
    if (isIpText(s)) return s;
    const name = asCheckName(s);
    if (!name) return undefined;
    const last = name.split('.').pop();
    return /[A-Za-z]/.test(last) ? name : undefined;
}
// A watched address's checks: a device's, without `ip`.
function asWatchChecks(v, mint) {
    const list = asChecks(v, mint);
    if (!list) return undefined;
    list.forEach((c) => { delete c.ip; });
    return list;
}
const WATCH_FIELDS = [
    { key: 'id', kind: 'raw', read: (v) => asGroupRef(v) || nextId('wa'), label: 'ID', csv: 'watch_id' },
    { key: 'name', kind: 'raw', read: providerLine(WATCH_NAME_MAX), write: providerLine(WATCH_NAME_MAX), label: 'Name', csv: 'name' },
    { key: 'address', kind: 'raw', read: asWatchAddress, write: asWatchAddress, label: 'Address', csv: 'address' },
    { key: 'group', kind: 'raw', read: asGroupRef, write: asGroupRef, label: 'Group', csv: 'group' },
    { key: 'via', kind: 'raw', read: asGroupRef, write: asGroupRef, label: 'Reached through', csv: 'reached_through' },
    { key: 'providers', kind: 'raw', read: asProviderRefs, write: asProviderRefs, label: 'Providers', csv: 'provider', toText: (v) => providerRefsText(v) },
    { key: 'outage', kind: 'raw', read: asWatchOutage, write: asWatchOutage, label: 'When it is not answering', csv: 'raise_issue' },
    { key: 'target', kind: 'raw', read: asTarget, write: asTarget, label: 'Availability target (%)', csv: 'availability_target' },
    { key: 'notes', kind: 'raw', read: providerNotes, write: providerNotes, label: 'Notes', csv: 'notes' },
    { key: 'checks', kind: 'raw', read: (v) => asWatchChecks(v, true), write: (v) => asWatchChecks(v, false), label: 'Answer checks' }
];
// Load: coerced, one per id, an address required, at most WATCH_MAX; with
// ctx { nodes, groups, providers }, a reference to one the document lacks
// is dropped (the providers kept in the document's order).
function normalizeWatch(list, ctx = {}) {
    const held = (l) => (Array.isArray(l) ? new Set(l.map((r) => r && r.id)) : null);
    const nodeIds = held(ctx.nodes), groupIds = held(ctx.groups);
    const rank = Array.isArray(ctx.providers) ? new Map(ctx.providers.map((p, i) => [p.id, i])) : null;
    const out = keepIdsUnique((Array.isArray(list) ? list : [])
        .filter((w) => w && typeof w === 'object' && !Array.isArray(w))
        .map((w) => readFields(WATCH_FIELDS, w))
        .filter((w) => !!w.address)
        .slice(0, WATCH_MAX), 'wa');
    out.forEach((w) => {
        if (w.via && nodeIds && !nodeIds.has(w.via)) delete w.via;
        if (w.group && groupIds && !groupIds.has(w.group)) delete w.group;
        if (w.providers && rank) {
            const kept = w.providers.filter((id) => rank.has(id)).sort((a, b) => rank.get(a) - rank.get(b));
            if (kept.length) w.providers = kept; else delete w.providers;
        }
    });
    return out;
}
// Save: no key when there are none (a v19 document's shape).
const serializeWatch = (list) => (list && list.length ? list.map((w) => writeFields(WATCH_FIELDS, w)) : undefined);
// ---- Address lists (document v21, docs/SCOPE.md D444, step 9h) ----
// Names for sets of addresses, as a firewall has them ("Cameras", "Guests",
// "Servers"), and what each may not reach. It documents the firewall; Topo
// reads and writes none. doc.lists, at most LIST_MAX, each:
//   id        'al' and a number, stable
//   name      what it is
//   members   addresses and subnets ("192.168.1.20", "10.0.20.0/24"), at
//             most LIST_MEMBERS_MAX; a subnet stands for every address in it
//   blocked   the lists this one may not reach, by id: "Does A reach B?"
//             stops there and names the two lists
//   allowed   the lists it is recorded as allowed to reach, by id: said in
//             the report, and an exception to a block when both hold
//   notes     free text
// A rule lives on the list traffic comes from, so there is one new list in
// the document and not two. A device is in a list when one of its addresses
// is a member or lies in a member subnet. Not on the map, not in the
// findings, not in the spreadsheet.
const LIST_MAX = 64;
const LIST_MEMBERS_MAX = 128;
const LIST_NAME_MAX = 80;
// One member: an address or a subnet, written the way the document writes
// addresses. Anything else is dropped.
function asListMember(v) {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s || s.length > 64) return undefined;
    if (isIpText(s)) return s;
    return /\//.test(s) && parseValidCIDR(s) ? s : undefined;
}
function asListMembers(v) {
    if (!Array.isArray(v)) return undefined;
    const out = [];
    v.forEach((m) => { const x = asListMember(m); if (x && !out.includes(x) && out.length < LIST_MEMBERS_MAX) out.push(x); });
    return out.length ? out : undefined;
}
function asListRefs(v) {
    if (!Array.isArray(v)) return undefined;
    const out = [];
    v.forEach((r) => { const x = asGroupRef(r); if (x && !out.includes(x) && out.length < LIST_MAX) out.push(x); });
    return out.length ? out : undefined;
}
// csv: the column in lists.csv (js/csv.js): the addresses and the two rules
// are "; " between entries, a rule naming a list by its name or its id.
const LIST_FIELDS = [
    { key: 'id', kind: 'raw', read: (v) => asGroupRef(v) || nextId('al'), label: 'ID', csv: 'list_id' },
    { key: 'name', kind: 'raw', read: providerLine(LIST_NAME_MAX), write: providerLine(LIST_NAME_MAX), label: 'Name', csv: 'name' },
    { key: 'members', kind: 'raw', read: asListMembers, write: asListMembers, label: 'Addresses', csv: 'addresses' },
    { key: 'blocked', kind: 'raw', read: asListRefs, write: asListRefs, label: 'May not reach', csv: 'may_not_reach' },
    { key: 'allowed', kind: 'raw', read: asListRefs, write: asListRefs, label: 'May reach', csv: 'may_reach' },
    { key: 'notes', kind: 'raw', read: providerNotes, write: providerNotes, label: 'Notes', csv: 'notes' }
];
// Load: coerced, one per id, a name required, at most LIST_MAX; a rule that
// names a list the document lacks, or the list itself, is dropped.
function normalizeLists(list) {
    const out = keepIdsUnique((Array.isArray(list) ? list : [])
        .filter((l) => l && typeof l === 'object' && !Array.isArray(l))
        .map((l) => readFields(LIST_FIELDS, l))
        .filter((l) => !!l.name)
        .slice(0, LIST_MAX), 'al');
    const ids = new Set(out.map((l) => l.id));
    out.forEach((l) => ['blocked', 'allowed'].forEach((k) => {
        if (!l[k]) return;
        const kept = l[k].filter((id) => id !== l.id && ids.has(id));
        if (kept.length) l[k] = kept; else delete l[k];
    }));
    return out;
}
// Save: no key when there are none (a v20 document's shape).
const serializeLists = (list) => (list && list.length ? list.map((l) => writeFields(LIST_FIELDS, l)) : undefined);
const listLabel = (l) => (l && (l.name || l.id)) || '';
const listById = (id, lists = state.lists) => (lists || []).find((l) => l.id === id) || null;
// The lists a device is in: by any of its addresses.
function listsHolding(node, lists = state.lists) {
    const ips = getValidIps(node);
    if (!ips.length) return [];
    return (lists || []).filter((l) => (l.members || []).some((m) => {
        if (m.includes('/')) { const p = parseValidCIDR(m); return !!p && ips.some((x) => ipInParsed(x.ip, p)); }
        return ips.some((x) => x.ip.toString() === m);
    }));
}
// What the lists say about traffic from one device to another:
// -> { from, to } (two lists) when a list holding the first may not reach a
// list holding the second and no list holding the first is recorded as
// allowed to; null when they say nothing against it.
function listBlockBetween(a, b, lists = state.lists) {
    if (!lists || !lists.length || !a || !b) return null;
    const from = listsHolding(a, lists), to = listsHolding(b, lists);
    if (!from.length || !to.length) return null;
    const toIds = new Set(to.map((l) => l.id));
    if (from.some((l) => (l.allowed || []).some((id) => toIds.has(id)))) return null;
    for (const l of from) {
        const hit = (l.blocked || []).find((id) => toIds.has(id));
        if (hit) return { from: l, to: listById(hit, lists) };
    }
    return null;
}
// ---- Security zones (document v22, docs/security-zones-plan.md) ----
// A zone-based firewall's zones, as Cisco IOS, UniFi, pfSense and the rest
// have them: names given to some interfaces of one device (the firewall:
// any router, firewall, L3 switch or edge gateway), and what may go from one
// zone to another through it. Like the address lists, it documents the
// firewall; Topo reads and writes none. Per device: two firewalls' INSIDE
// are two zones. doc.zones, at most ZONE_MAX, each:
//   id        'sz' and a number, stable
//   name      what it is (INSIDE, OUTSIDE, DMZ), unique on its device
//             whatever the case
//   device    the firewall's device id
//   members   interface ids on that device, at most ZONE_MEMBERS_MAX; an
//             interface is in one zone at most
//   rules     [{ to, action, ports }], at most ZONE_RULES_MAX, one per `to`:
//             `to` a zone of the same device, or 'self' (the firewall
//             itself); `action` 'inspect' (allowed, and the replies come
//             back), 'pass' (allowed one way only) or 'drop'; `ports` the
//             Allowed Ports text it is limited to (absent: every port)
//   color     a slot of the subnet zones' palette (0 to 7), for the map
//   notes     free text
// A rule lives on the zone the traffic comes from, as a list's does. What it
// means (zoneVerdict, below): within one zone, traffic passes; between two
// zones, by their rule, and a pair with no rule is dropped; an interface in
// no zone passes nothing to or from a zoned one (Cisco's behaviour), and two
// unzoned interfaces pass as on any router; to or from the firewall itself,
// it passes unless a rule to 'self' says otherwise.
const ZONE_MAX = 64;
const ZONE_MEMBERS_MAX = 64;
const ZONE_RULES_MAX = 64;
const ZONE_NAME_MAX = 40;
const ZONE_PORTS_MAX = 200;
const ZONE_ACTIONS = ['inspect', 'pass', 'drop'];
const ZONE_COLORS = 8;   // ZONE_INKS / ZONE_HUES in js/ui.js
const ZONE_SELF = 'self';
function asZoneRefs(v, max) {
    if (!Array.isArray(v)) return undefined;
    const out = [];
    v.forEach((r) => { const x = asGroupRef(r); if (x && !out.includes(x) && out.length < max) out.push(x); });
    return out.length ? out : undefined;
}
const asZoneMembers = (v) => asZoneRefs(v, ZONE_MEMBERS_MAX);
// One rule: a target and an action it knows, or nothing. Ports are kept as
// written (trimmed), as a device's Allowed Ports are: text that reads as no
// port at all limits the rule to nothing (zoneVerdict), never to everything.
function asZoneRule(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const to = asGroupRef(v.to);
    const action = typeof v.action === 'string' ? v.action.trim().toLowerCase() : '';
    if (!to || !ZONE_ACTIONS.includes(action)) return undefined;
    const ports = typeof v.ports === 'string' || typeof v.ports === 'number' ? String(v.ports).trim().slice(0, ZONE_PORTS_MAX) : '';
    return ports && action !== 'drop' ? { to, action, ports } : { to, action };
}
function asZoneRules(v) {
    if (!Array.isArray(v)) return undefined;
    const out = [];
    v.forEach((r) => { const x = asZoneRule(r); if (x && !out.some((o) => o.to === x.to) && out.length < ZONE_RULES_MAX) out.push(x); });
    return out.length ? out : undefined;
}
const asZoneColor = (v) => {
    const n = typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
    return Number.isInteger(n) && n >= 0 && n < ZONE_COLORS ? n : undefined;
};
const ZONE_FIELDS = [
    { key: 'id', kind: 'raw', read: (v) => { const x = asGroupRef(v); return x && x !== ZONE_SELF ? x : nextId('sz'); }, label: 'ID' },
    { key: 'name', kind: 'raw', read: providerLine(ZONE_NAME_MAX), write: providerLine(ZONE_NAME_MAX), label: 'Name' },
    { key: 'device', kind: 'raw', read: asGroupRef, write: asGroupRef, label: 'Firewall' },
    { key: 'members', kind: 'raw', read: asZoneMembers, write: asZoneMembers, label: 'Interfaces' },
    { key: 'rules', kind: 'raw', read: asZoneRules, write: asZoneRules, label: 'Rules' },
    { key: 'color', kind: 'raw', read: asZoneColor, write: asZoneColor, label: 'Colour' },
    { key: 'notes', kind: 'raw', read: providerNotes, write: providerNotes, label: 'Notes' }
];
// Load, after the devices: coerced, one per id, a name and a device the
// document has required, a name once per device (whatever the case), at
// most ZONE_MAX. A member that is no interface of the device, or is already
// in another of its zones, is dropped; so is a rule to a zone the device
// lacks, or to the zone itself.
function normalizeZones(list, nodes = state.nodes) {
    const byId = new Map((nodes || []).map((n) => [n.id, n]));
    const names = new Set();
    const out = keepIdsUnique((Array.isArray(list) ? list : [])
        .filter((z) => z && typeof z === 'object' && !Array.isArray(z))
        .map((z) => readFields(ZONE_FIELDS, z))
        .filter((z) => !!z.name && byId.has(z.device))
        .filter((z) => { const k = `${z.device}\u0000${z.name.toLowerCase()}`; if (names.has(k)) return false; names.add(k); return true; })
        .slice(0, ZONE_MAX), 'sz');
    const taken = new Set();
    out.forEach((z) => {
        const ifaces = new Set((byId.get(z.device).interfaces || []).map((i) => i.id));
        const kept = (z.members || []).filter((id) => ifaces.has(id) && !taken.has(`${z.device}\u0000${id}`));
        kept.forEach((id) => taken.add(`${z.device}\u0000${id}`));
        if (kept.length) z.members = kept; else delete z.members;
    });
    out.forEach((z) => {
        if (!z.rules) return;
        const peers = new Set(out.filter((o) => o.device === z.device && o.id !== z.id).map((o) => o.id));
        const kept = z.rules.filter((r) => r.to === ZONE_SELF || peers.has(r.to));
        if (kept.length) z.rules = kept; else delete z.rules;
    });
    return out;
}
// Save: no key when there are none (a v21 document's shape). Given the
// devices, a zone whose device has gone since, and a member that is no
// longer one of its interfaces, are not written.
function serializeZones(list, nodes) {
    if (!list || !list.length) return undefined;
    const byId = nodes ? new Map(nodes.map((n) => [n.id, n])) : null;
    const out = list.filter((z) => !byId || byId.has(z.device)).map((z) => {
        const rec = writeFields(ZONE_FIELDS, z);
        if (byId && rec.members) {
            const ifaces = new Set((byId.get(z.device).interfaces || []).map((i) => i.id));
            const kept = rec.members.filter((id) => ifaces.has(id));
            rec.members = kept.length ? kept : undefined;
        }
        return rec;
    });
    return out.length ? out : undefined;
}
const zoneLabel = (z) => (z && (z.name || z.id)) || '';
const zoneById = (id, zones = state.zones) => (zones || []).find((z) => z.id === id) || null;
// The zones of a device (a zone firewall has at least one).
const zonesOn = (device, zones = state.zones) => (device ? (zones || []).filter((z) => z.device === device.id) : []);
const isZoneFirewall = (device, zones = state.zones) => zonesOn(device, zones).length > 0;
// The zone an interface of a device is in, or null. A bond's member NIC (the
// cables plug into the members, a bond having no socket) is in its bond's
// zone unless it is listed in one itself: zone bond0, and the cables on e1
// and e2 are in it, for the walk, the regions and the checks alike.
function zoneOfIface(device, ifaceId, zones = state.zones) {
    if (!device || !ifaceId) return null;
    const own = zonesOn(device, zones);
    const hit = own.find((z) => (z.members || []).includes(ifaceId));
    if (hit) return hit;
    const bond = bondOf(device, ifaceId);
    return bond ? own.find((z) => (z.members || []).includes(bond.id)) || null : null;
}
// Does a rule's ports take this port? A rule with no ports takes every one;
// with no port asked (any traffic), the rule is said to be limited.
function zoneRulePorts(rule, port) {
    if (!rule || !rule.ports) return { ok: true, limited: false };
    const allowed = parsePortExpression(rule.ports);
    if (port === undefined || port === null || port === '') return { ok: allowed.length > 0, limited: true };
    const asked = parsePortExpression(String(port));
    return { ok: asked.length > 0 && asked.some((q) => allowed.some((a) => portEntriesMatch(q, a))), limited: true };
}
// What a zone firewall does with traffic in through one of its interfaces
// and out through another, one way. inIface null: from the firewall itself;
// outIface null: to it. port: a port or service ('443', 'tcp/22', 'dns'),
// or nothing for any traffic. Pure: the zones are passed or read from state.
// -> { allow, reason, from, to, rule, limited }
//   reason  'no-zones'   the device has no zones: nothing to say
//           'unzoned'    both ends in no zone: passes, as on any router
//           'self'       to or from the firewall, no rule against it
//           'same-zone'  in and out in one zone
//           'zone-gap'   one end in a zone, the other in none: dropped
//           'no-rule'    two zones with no rule for the pair: dropped
//           'rule'       the pair's rule (allow by its action)
//           'port'       the pair's rule, which does not take this port
//   from, to  the zones (a zone record, 'self', or null for no zone)
//   limited   the rule allows some ports only (rule.ports)
function zoneVerdict(fw, inIface, outIface, port, zones = state.zones) {
    const own = zonesOn(fw, zones);
    const base = { allow: true, reason: 'no-zones', from: null, to: null, rule: null, limited: false };
    if (!own.length) return base;
    const zoneOf = (id) => (id ? zoneOfIface(fw, id, zones) : ZONE_SELF);
    const from = zoneOf(inIface), to = zoneOf(outIface);
    const v = (allow, reason, rule = null, limited = false) => ({ allow, reason, from, to, rule, limited });
    if (from === ZONE_SELF && to === ZONE_SELF) return v(true, 'self');
    if (from === ZONE_SELF) return v(true, 'self');
    if (to === ZONE_SELF) {
        const rule = from ? (from.rules || []).find((r) => r.to === ZONE_SELF) : null;
        if (!rule) return v(true, 'self');
        if (rule.action === 'drop') return v(false, 'rule', rule);
        const p = zoneRulePorts(rule, port);
        return p.ok ? v(true, 'rule', rule, p.limited) : v(false, 'port', rule, true);
    }
    if (!from && !to) return v(true, 'unzoned');
    if (!from || !to) return v(false, 'zone-gap');
    if (from === to) return v(true, 'same-zone');
    const rule = (from.rules || []).find((r) => r.to === to.id);
    if (!rule) return v(false, 'no-rule');
    if (rule.action === 'drop') return v(false, 'rule', rule);
    const p = zoneRulePorts(rule, port);
    return p.ok ? v(true, 'rule', rule, p.limited) : v(false, 'port', rule, true);
}
// A connection through a zone firewall: there and, for the replies, back.
// 'inspect' lets the replies back on its own; 'pass' is one way, so the
// replies need a rule of their own the other way, any port (they come from
// the service's port, to whatever the client used).
// -> zoneVerdict's answer for the way there; when that allows and the way
// back does not, { allow: false, reason: 'no-return', back } instead.
function zoneConnection(fw, inIface, outIface, port, zones = state.zones) {
    const there = zoneVerdict(fw, inIface, outIface, port, zones);
    if (!there.allow || !there.rule || there.rule.action !== 'pass') return there;
    const back = zoneVerdict(fw, outIface, inIface, undefined, zones);
    if (back.allow) return there;
    return Object.assign({}, there, { allow: false, reason: 'no-return', back });
}
// Which devices lie in which zone: a device is in zone Z of firewall F when a
// way over the cables from one of Z's interfaces reaches it without crossing
// F (docs/security-zones-plan.md). Computed, never stored. A device reached
// from two zones of one firewall (a loop round it) is in both, which is a
// finding, not a guess. -> Map deviceId -> [zone, ...]; the firewall itself
// is in none. Kept for the length of a lookup pass (search runs in one).
function zoneRegions(zones = state.zones) {
    const own = zones === state.zones;
    if (lookupPass && own && lookupPass.zoneRegions) return lookupPass.zoneRegions;
    const out = new Map();
    (zones || []).forEach((z) => {
        const fwId = z.device, fw = getNode(fwId);
        const seen = new Set([fwId]), queue = [];
        const reach = (id) => { if (!seen.has(id)) { seen.add(id); queue.push(id); } };
        // The cables on its interfaces (a bond's on its members), when they
        // have an address: a trunk's carry several zones' subnets.
        linksAtNode(fwId).forEach((l) => {
            const end = ifaceIdOn(l, fwId), l3 = end ? l3IfaceFor(fw, end) : null;
            if (l3 && parseValidCIDR(l3.ip) && zoneOfIface(fw, end, zones) === z) reach(l.source === fwId ? l.target : l.source);
        });
        for (let i = 0; i < queue.length; i++) {
            const list = out.get(queue[i]) || [];
            if (!list.includes(z)) list.push(z);
            out.set(queue[i], list);
            linksAtNode(queue[i]).forEach((l) => reach(l.source === queue[i] ? l.target : l.source));
        }
        // And every device with an address on one of its interfaces' subnets
        // that the cables did not reach (a sub-interface or VLAN interface on
        // a trunk, a UniFi network): in the zone, and not walked on from, so
        // one switch fabric carrying several VLANs does not put each VLAN's
        // devices in every zone.
        const nets = new Set();
        ((fw && fw.interfaces) || []).forEach((i) => { if (zoneOfIface(fw, i.id, zones) === z) { const p = parseValidCIDR(i.ip); if (p) nets.add(p.networkStr); } });
        if (nets.size) state.nodes.forEach((n) => {
            if (n.id === fwId || seen.has(n.id) || !getValidIps(n).some((p) => nets.has(p.networkStr))) return;
            const list = out.get(n.id) || [];
            if (!list.includes(z)) list.push(z);
            out.set(n.id, list);
        });
    });
    if (lookupPass && own) lookupPass.zoneRegions = out;
    return out;
}
// The zones a device lies in (zoneRegions).
const zonesHolding = (node, zones = state.zones) => (node ? zoneRegions(zones).get(node.id) || [] : []);
const makeWatch = (fields) => readFields(WATCH_FIELDS, Object.assign({ id: nextId('wa') }, fields));
const watchById = (id, list = state.watch) => (id ? (list || []).find((w) => w.id === id) || null : null);
// What a watched address is called: its name, else its address.
const watchLabel = (w) => (w ? (w.name || w.address || w.id) : '');
// A watched address in the monitor, its issue records and its statistics
// goes by "w:" and its id, so it never meets a device's id (D371).
const WATCH_ITEM_PREFIX = 'w:';
const watchItemId = (id) => WATCH_ITEM_PREFIX + id;
const watchIdOfItem = (nodeId) => (typeof nodeId === 'string' && nodeId.startsWith(WATCH_ITEM_PREFIX) ? nodeId.slice(WATCH_ITEM_PREFIX.length) : null);
// A record's providers as stored (v18): a list of ids, unique, or undefined
// when it names none, so an item that names nobody writes no key. Tolerant:
// a single id (a hand-made file, a v17 field set straight onto a record) is a
// list of one, and a record with no `providers` that still says `provider`
// (a fixture or a block written before v18) is read as that one. The order
// is doc.providers' (normalizeProviderRefs, which knows the list). A
// declaration, not a const: the field tables above name it while they load.
function asProviderRefs(v, src) {
    let list = v;
    if (list === undefined && src && typeof src === 'object' && !Array.isArray(src) && src.provider !== undefined) list = src.provider;
    if (typeof list === 'string') list = [list];
    if (!Array.isArray(list)) return undefined;
    const out = [];
    list.forEach((x) => { const s = asGroupRef(x); if (s && !out.includes(s)) out.push(s); });
    return out.length ? out : undefined;
}
// A record's provider ids, [] when none.
const providerRefsOf = (rec) => (rec && Array.isArray(rec.providers) ? rec.providers : []);
// Every reference names a provider the document holds; one that does not is
// dropped, the rest put in doc.providers' order, and an empty list is no key
// (nor is the pre-v18 single `provider`). In place; on every load, and after
// a provider is deleted.
function normalizeProviderRefs(nodes = state.nodes, links = state.links, groups = state.groups, providers = state.providers) {
    const rank = new Map((providers || []).map((p, i) => [p.id, i]));
    [nodes, links, groups].forEach((list) => (list || []).forEach((x) => {
        if (!x || typeof x !== 'object') return;
        const refs = asProviderRefs(x.providers, x);
        delete x.provider;
        const kept = (refs || []).filter((id) => rank.has(id)).sort((a, b) => rank.get(a) - rank.get(b));
        if (kept.length) x.providers = kept; else delete x.providers;
    }));
}
const providerById = (id, providers = state.providers) => (id ? (providers || []).find((p) => p.id === id) || null : null);
// What a provider is called where it is listed: its name, else its service,
// else a plain word.
const providerLabel = (p) => (p ? (p.name || providerServiceLabel(p.service) || t('Provider')) : '');
// A reference as a sheet writes it: the name, or the id when two share it or
// when the name holds a ";" (the separator of a cell naming several).
function providerRefText(id, providers = state.providers) {
    const p = providerById(id, providers);
    if (!p) return '';
    const name = providerLabel(p);
    if (name.includes(';')) return p.id;
    return (providers || []).filter((x) => providerLabel(x).toLowerCase() === name.toLowerCase()).length > 1 ? p.id : name;
}
// A list of references as one cell: "Fibra Norte; Andes IT".
const providerRefsText = (ids, providers = state.providers) => (Array.isArray(ids) ? ids : asProviderRefs(ids) || [])
    .map((id) => providerRefText(id, providers)).filter(Boolean).join('; ');
// A sheet's or a typed reference back to an id: an id, else a name (case
// does not matter), else null.
function findProviderRef(text, providers = state.providers) {
    const s = String(text == null ? '' : text).trim();
    if (!s) return null;
    const byId = (providers || []).find((p) => p.id === s);
    if (byId) return byId;
    const low = s.toLowerCase();
    return (providers || []).find((p) => providerLabel(p).toLowerCase() === low) || null;
}
// A cell naming several, "A; B": the records in the cell's order (repeats
// once), or null when any piece names no provider. The whole cell is tried
// first, so a name typed with a ";" in it still reads.
function findProviderRefs(text, providers = state.providers) {
    const whole = findProviderRef(text, providers);
    if (whole) return [whole];
    const out = [];
    for (const piece of String(text == null ? '' : text).split(';').map((x) => x.trim()).filter(Boolean)) {
        const p = findProviderRef(piece, providers);
        if (!p) return null;
        if (!out.includes(p)) out.push(p);
    }
    return out.length ? out : null;
}

// The service a provider covers, as inheritance counts it: one named with no
// service is 'other', which blocks only 'other' (an unnamed own provider
// never hides the group's ISP).
const providerServiceOf = (p) => (p && p.service) || 'other';
// Who answers for a device: [{ provider, via, from }], nearest first. via is
// 'own' (the device names it), 'host' (a VM's or container's host does,
// innermost first: a container's VM, then the server) or 'group' (a group
// round it, or round its outermost host, innermost first); from is that
// record. Per service: the device's own list, then for each service nothing
// nearer covers, what the next one names. [] when nobody does.
function nodeProviders(node, ctx = {}) {
    if (!node) return [];
    const providers = ctx.providers || state.providers, groups = ctx.groups || state.groups;
    // The host through the lookup index when it is the live document's (a
    // scan per VM would make the table's every render quadratic).
    // ctx.nodeOf: a caller's own index over ctx.nodes (js/providerpart.js
    // asks for every device of a whole network).
    const nodeOf = typeof ctx.nodeOf === 'function' ? ctx.nodeOf
        : ctx.nodes ? (id) => ctx.nodes.find((n) => n && n.id === id) || null : (id) => getNode(id) || null;
    const out = [], covered = new Set(), seen = new Set();
    const take = (rec, via) => {
        const add = [];
        providerRefsOf(rec).forEach((id) => {
            const p = providerById(id, providers);
            if (!p || seen.has(p.id) || (via !== 'own' && covered.has(providerServiceOf(p)))) return;
            add.push(p);
        });
        add.forEach((p) => { seen.add(p.id); out.push({ provider: p, via, from: rec }); });
        add.forEach((p) => covered.add(providerServiceOf(p)));
    };
    take(node, 'own');
    let root = node;
    if (isVirtualType(node.type)) {
        const hostSeen = new Set([node.id]);
        for (let h = node.host ? nodeOf(node.host) : null; h && !hostSeen.has(h.id) && hostSeen.size <= HOST_DEPTH_MAX; h = h.host && isVirtualType(h.type) ? nodeOf(h.host) : null) {
            hostSeen.add(h.id);
            take(h, 'host');
            root = h;
        }
    }
    const g = groupById(root.group, groups);
    const chain = g ? groupChain(g, groups) : [];
    for (let i = chain.length - 1; i >= 0; i--) take(chain[i], 'group');
    return out;
}
// A cable's own providers (a cable inherits nothing), as records.
const linkProviders = (link, providers = state.providers) => providerRefsOf(link).map((id) => providerById(id, providers)).filter(Boolean);
// What a provider answers for: the devices (named or through a host or a
// group), the cables and the groups that name it, in the document's order.
// own: the devices naming it themselves.
function providerCovers(id, ctx = {}) {
    const nodes = ctx.nodes || state.nodes, links = ctx.links || state.links, groups = ctx.groups || state.groups;
    return {
        nodes: nodes.filter((n) => nodeProviders(n, ctx).some((r) => r.provider.id === id)),
        own: nodes.filter((n) => providerRefsOf(n).includes(id)),
        links: links.filter((l) => providerRefsOf(l).includes(id)),
        groups: groups.filter((g) => providerRefsOf(g).includes(id))
    };
}

// ============================================================================
// Saved searches (document v16)
// ============================================================================
// A search typed in the full editor's box, kept under a name in the network
// (doc.searches; docs/BACKLOG.md feature 6), with the Devices columns to
// print, an optional sort and whether the site report prints it. It is a
// view of the register, not a fact about the network: no finding reads it
// and the changes since the last back-up do not count it. It is the
// document's all the same, so it travels in the file, the link and the
// binder. Named apart from doc.report, which is the report's header.
//   id       'sq_…', minted when missing, one record per id;
//   name     one line, 1 to SEARCH_NAME_MAX characters, unique in any case
//            (a later duplicate is dropped, as a custom column's is);
//   query    the search language as typed, 1 to SEARCH_QUERY_MAX
//            characters. The prefixes are syntax, so it is never
//            translated. One that does not parse today is kept: a newer
//            Topo may know its prefixes. Longer than the limit it is
//            dropped, not cut, because a cut query matches something else;
//   columns  the Devices column keys to print after the device's name
//            (TABLE_VIEW_KEY_RE, no repeat, at most SEARCH_COLUMNS_MAX;
//            'name' is never stored, it always comes first). Absent: the
//            columns as the Devices table shows them;
//   sort     a column key ('name' too); absent: the document's order;
//   desc     true for descending; only with a sort;
//   print    true when the site report prints it by default.
const SEARCH_MAX = 30;            // per network (docs/BACKLOG.md "Decisions taken")
const SEARCH_NAME_MAX = 60;
const SEARCH_QUERY_MAX = 500;
const SEARCH_COLUMNS_MAX = 20;
const searchKeyOf = (v) => (typeof v === 'string' && TABLE_VIEW_KEY_RE.test(v) ? v : undefined);
const searchName = (v) => { const x = portText(v).replace(/\s+/g, ' ').trim().slice(0, SEARCH_NAME_MAX); return x || undefined; };
// As typed, but on one line and trimmed; over the limit is no query.
const searchQuery = (v) => { const x = portText(v).trim(); return x && x.length <= SEARCH_QUERY_MAX ? x : undefined; };
const searchColumns = (v) => {
    const keys = [...new Set((Array.isArray(v) ? v : []).map(searchKeyOf).filter((k) => k && k !== 'name'))].slice(0, SEARCH_COLUMNS_MAX);
    return keys.length ? keys : undefined;
};
const searchFlag = (v) => (v === true ? true : undefined);
// The order is the key order of the JSON.
const SEARCH_FIELDS = [
    // No id is minted here: normalizeSearches mints a missing one by place.
    { key: 'id', kind: 'raw', read: asGroupRef, label: 'ID', csv: 'search_id' },
    { key: 'name', kind: 'raw', read: searchName, write: searchName, label: 'Name', csv: 'name' },
    { key: 'query', kind: 'raw', read: searchQuery, write: searchQuery, label: 'Search', csv: 'query' },
    { key: 'columns', kind: 'raw', read: searchColumns, write: searchColumns, label: 'Columns', csv: 'columns' },
    { key: 'sort', kind: 'raw', read: searchKeyOf, write: searchKeyOf, label: 'Sort by', csv: 'sort' },
    { key: 'desc', kind: 'raw', read: (v, s) => (searchKeyOf(s && s.sort) ? searchFlag(v) : undefined),
      write: (v, s) => (searchKeyOf(s && s.sort) ? searchFlag(v) : undefined), label: 'Descending', csv: 'descending' },
    { key: 'print', kind: 'raw', read: searchFlag, write: searchFlag, label: 'Print in the site report', csv: 'in_report' }
];
// Load: coerced through the table; an entry with no name or no query, or
// that is no record, is dropped, and so is a later one whose name another
// already has in any case; at most SEARCH_MAX. A missing or repeated id is
// minted sq_1, sq_2... (the first free one), not from the clock, so the same
// hand-written file read twice gives the same searches and Update does not
// count a change that is not there (docChangeCount compares the list whole),
// as legacyNodeShape's i1, i2 do. Mutates nothing it is given.
function normalizeSearches(list) {
    const names = new Set();
    const kept = (Array.isArray(list) ? list : [])
        .filter((s) => s && typeof s === 'object' && !Array.isArray(s))
        .map((s) => readFields(SEARCH_FIELDS, s))
        .filter((s) => {
            if (!s.name || !s.query || names.has(s.name.toLowerCase())) return false;
            names.add(s.name.toLowerCase());
            return true;
        })
        .slice(0, SEARCH_MAX);
    const taken = new Set(kept.map((s) => s.id).filter(Boolean));
    const seen = new Set();
    let n = 0;
    return kept.map((s) => {
        let id = s.id;
        if (!id || seen.has(id)) {
            do { n++; id = 'sq_' + n; } while (taken.has(id));
            taken.add(id);
        }
        seen.add(id);
        const { id: _drop, ...rest } = s;
        return { id, ...rest };
    });
}
// Save: no key at all when there are none, so a network with no saved
// search serializes as it did before they existed, and its link is no longer.
const serializeSearches = (list) => (list && list.length ? list.map((s) => writeFields(SEARCH_FIELDS, s)) : undefined);
const makeSearch = (fields) => readFields(SEARCH_FIELDS, Object.assign({ id: nextId('sq') }, fields));
const searchById = (id, searches = state.searches) => (id ? (searches || []).find((s) => s.id === id) || null : null);
// A custom column's key (x:<id>) names a column the document defines; one
// whose column is gone is dropped from every search's columns and sort (and
// the sort's direction with it). Topo's own keys stay, known or not: one this
// build does not draw is skipped when printed, as the table view's are. In
// place; on every load, and when a custom column is deleted.
function normalizeSearchRefs(searches = state.searches, columns = state.columns) {
    const ids = new Set((columns || []).map((c) => c.id));
    const gone = (k) => typeof k === 'string' && k.startsWith('x:') && !ids.has(k.slice(2));
    (searches || []).forEach((s) => {
        if (!s) return;
        if (Array.isArray(s.columns)) {
            const keep = s.columns.filter((k) => !gone(k));
            if (keep.length) s.columns = keep; else delete s.columns;
        }
        if (gone(s.sort)) { delete s.sort; delete s.desc; }
    });
}

// ============================================================================
// Document versions and migrations
// ============================================================================
// The document carries its own schema version, `v`. Before it did, every load,
// undo and withDoc() re-ran a set of shape-guessing conversions (`ips` into
// interfaces, a radio for an AP with none, the wlan0 rename, binding unbound
// cables), and each one could undo something the user had done on purpose.
// Now the conversions are steps of one ordered chain that runs once, on a
// document older than this build; what comes out is stamped DOC_VERSION on its
// first save (serializeDoc) and from then on is only normalized.
//
//   v absent or 1   everything written before the version existed.
//   v 2             interfaces only (no `ips`), every cable bound to a port.
//   v 3             declared networks (doc.networks): every subnet the
//                   addressing implied is a network, gateway and DNS live on
//                   it and only differences stay on the devices, and the zone
//                   flag is the network's, not each interface's.
//   v 4             the Asset group (serial, assetTag, location, status on a
//                   device) and a cable's own facts (link.cable). Nothing to
//                   convert; the step exists so a v3 build, which would drop
//                   them on its next save, opens such a document read-only.
//   v 5             accepted findings (doc.accepted: { check, nodeIds,
//                   linkIds, reason }). Nothing to convert either; a v4 build
//                   would drop the reasons and count the findings again.
//   v 6             port names and port facts on a switch or an AP
//                   (node.portScheme, node.portAttrs). Nothing to convert; a
//                   v5 build would drop every label and VLAN on its next save.
//   v 7             groups (doc.groups, a tree of buildings, floors, rooms
//                   and racks) and a device's place in one (node.group,
//                   rackU, rackHeight, rackFace, rackDepth). Nothing to convert:
//                   the free-text location stays as it was, and making groups
//                   from it is a step the user confirms. A v6 build would
//                   drop the whole tree on its next save.
//   v 8             full depth is the default in a rack (Review-Packs/
//                   Topo-groups.md, "Round 2", item 3): rackDepth is 'half'
//                   for a device on one face and absent for one that fills
//                   the depth. v7 stored it the other way round ('full', and
//                   absent for shallow); the owner wants every existing rack
//                   device full depth, so the step drops rackDepth from
//                   every device, which makes them all full. A v7 build
//                   would read 'half' as nothing and absent as shallow, so
//                   it opens a v8 document read-only.
//   v 9             a rack's size ("Round 2", item 4): widths of 10" and
//                   23" beside 19", a depth in mm (rack.depthMm) and top-down
//                   numbering (rack.numbering 'top'). Nothing to convert; a
//                   v8 build would read 10" and 23" as 19" and drop the
//                   depth and the numbering on its next save.
//   v 10            the device a VM or a container runs on (node.host;
//                   "Hosts" above, "Round 3", item 2). Nothing to convert:
//                   no document before it said what runs where, and a
//                   virtual device's rack units, which it no longer keeps,
//                   are the normalizer's to drop (repairHosts), as a
//                   loaded document's every other unsound reference is. A
//                   v9 build would drop every host on its next save.
//   v 11            the side of a device its ports are on (node.portsFace,
//                   "Round 5": the rack view draws ports). Nothing to
//                   convert: absent is the type's side, which is what every
//                   device before it had. A v10 build would drop it.
//   v 13            custom columns ("Custom columns" above): the columns a
//                   document defines (doc.columns), each device's values for
//                   them (node.extra), and the Devices table's order and
//                   hidden columns (doc.tableView). Nothing to convert; a
//                   v12 build would drop all three on its next save.
//   v 12            Wi-Fi ("Wi-Fi" above, Review-Packs/Topo-wifi.md): the
//                   networks (doc.wifi), a wireless interface's radio
//                   (iface.radio) and an association's SSID, band and
//                   signal (link.wifi), and an accepted finding's scope
//                   (accepted[].scope: the network or band it was accepted
//                   on). Nothing to convert: an AP from before has no radio
//                   described, which reads as unknown and is never a fault,
//                   and an entry with no scope matches as before. A v11
//                   build would drop all four.
//   v 14            age and upkeep ("Age and upkeep" above): when a device
//                   went into service, when it was last serviced and how
//                   often it should be (node.inService, serviced,
//                   serviceEvery), and how long it is expected to last
//                   when not its type's usual (node.lifeYears); findings
//                   pinned for the next visit (doc.pinned) and an accepted
//                   finding's end date (accepted[].until, a schedule), and
//                   how long each type lasts in this network when not
//                   Topo's usual (doc.expectedLife).
//                   Nothing to convert; a v13 build would drop all of it on
//                   its next save, and read a schedule as accepted for good.
//   v 15            providers ("Providers" above): who is responsible for
//                   what, a list of its own (doc.providers: a name, a
//                   service, contact details, support hours, notes) and the
//                   references to one by id from a device, a cable and a
//                   group (node.provider, link.provider, group.provider).
//                   Nothing to convert; a v14 build would drop the list and
//                   every reference on its next save.
//   v 16            a network's DHCP pool (networks[].dhcpFirst and
//                   dhcpLast, docs/BACKLOG.md feature 2): its first and last
//                   address, as typed. Nothing to convert: a network from
//                   before has no pool, and saves byte for byte as it did.
//                   Saved searches too (doc.searches, "Saved searches"
//                   above, docs/BACKLOG.md feature 6), folded into this
//                   step because they landed in the same unpushed series: a
//                   list of its own (a name, a query, the columns to print,
//                   a sort, whether the report prints it). Nothing to
//                   convert: a document from before has none, and writes no
//                   key. A v15 build would drop both ends and every saved
//                   search on its next save.
//                   A device's vendor and model too (node.vendor, node.model,
//                   docs/BACKLOG.md feature 3), folded in for the same
//                   reason, with `os` relabelled "Firmware / OS". Nothing to
//                   convert: text typed under the old "Model / firmware"
//                   label stays in `os` (as the v7 locations did, splitting
//                   it is a step the user takes), and a device with neither
//                   writes neither key.
//                   VLANs, trunks and PoE too (docs/BACKLOG.md feature 4),
//                   folded in for the same reason: a port's tagged VLANs and
//                   PoE (node.portAttrs.pN.tagged, .poe; its vlan now reads
//                   as the untagged VLAN, which is what an access VLAN is), a
//                   wired interface's own untagged and tagged VLANs
//                   (interfaces[].vlan, .tagged) and a switch's PoE budget
//                   and a device's PoE draw (node.poeBudget, node.poeDraw).
//                   Nothing to convert: a port, an interface or a device
//                   from before has none of them and writes no key, and an
//                   end with no VLAN recorded carries every VLAN. A v15
//                   build would drop the pool, the saved searches, every
//                   vendor and model and every tagged list, PoE fact and
//                   budget, so it opens a v16 document read-only.
//   v 17            the network's log ("Network log" below, docs/SCOPE.md
//                   section 3): doc.log, an append-only list of what was
//                   done to the network from outside (a merge first; step 4
//                   adds incidents and visits). And a copy's revision as it
//                   leaves (rev), the revision it was started from (base) and
//                   the earlier revisions it carried (prior), which are
//                   identity, not content: written only where a copy leaves
//                   (identifiedDoc in js/app.js, a binder site's own keys),
//                   never by serializeDoc(), never an undo step (js/revisions.js).
//                   Nothing to convert: a document from before has no log,
//                   and writes no key. A v16 build would drop the log on its
//                   next save, so it opens a v17 document read-only.
//   v 18            several providers per item (docs/SCOPE.md step 4): a
//                   device's, a cable's and a group's provider id becomes a
//                   list (node.providers, link.providers, group.providers),
//                   and inheritance is per service ("Providers" above). The
//                   step lifts provider: x into providers: [x]. The problem
//                   reports (doc.incidents, "Problem reports" below) are a
//                   new list, and the network log gains two kinds, 'incident'
//                   and 'visit', in the same hash chain. Nothing else to
//                   convert: a document with no report writes no key. A v17
//                   build would read no provider at all and drop the reports,
//                   so it opens a v18 document read-only.
//   v 19            the log's 'decision' kind (an owner's answer on a
//                   provider's visit, D180) and a device's answer checks
//                   and availability target (node.checks, node.target,
//                   "Answer checks" above; D156), a provider's target and
//                   targetHours (D299), outages as incidents (kind
//                   'outage', D246) with their incident log events, and a
//                   visit entry's monitoring section (D289). Nothing to
//                   convert. A v18
//                   build would drop them, so it opens a v19 document
//                   read-only.
//   v 20            the watched addresses (doc.watch), a device's `outage`
//                   (Record only), an incident's `watchIds` and an outage's
//                   `recordOnly` (step 8d, D371-D374). Nothing to convert.
//   v 21            step 9c (docs/SCOPE.md D440): five more kinds of link,
//                   the ones no IP travels over (thread, zigbee, zwave,
//                   bluetooth, serial; D441), a cable's part in the way out
//                   (link.uplink, D443), a device's own picture (node.icon,
//                   D442), how it is reached (node.access, D446) and the
//                   address lists with what each may not reach (doc.lists,
//                   D444, "Address lists" above).
//                   Nothing to convert: a document from before has none of
//                   them and writes no key. A v20 build would drop the
//                   three keys and refuse the five kinds, so it opens a v21
//                   document read-only.
//
// A document with a higher `v` was written by a newer Topo. Its unknown fields
// cannot be kept — the serializer is an allowlist, and that is a privacy rule,
// not a convenience — and re-saving it through this build would silently drop
// them. So migrateDoc() says so (`newer`), and replaceDocument() opens it
// read-only: it can be looked at and exported exactly as it arrived.
//
// Adding a version: append a step { from: N, to: N + 1, run } and raise
// DOC_VERSION. A step takes a plain document and returns one, and never
// mutates its input. Never edit a shipped step: documents in the wild were
// read by it.
// ---- Custom columns (document v13) ----
// The columns a register needs and Topo has no field for: who uses the PC,
// the warranty date, the cost centre. The document defines them (doc.columns,
// a list of { id, name, kind }) and each device holds its values under the
// column's id (node.extra). A column is a document's, not a browser's: it
// travels in the file, the sealed link and the binder, so the technician who
// opens the client's file sees the client's columns.
//
// Four kinds, each held as the plain value a spreadsheet would hold:
//   text    a string, kept as typed (trimmed)
//   number  a finite number ("1,5" is read as 1.5: the decimal comma)
//   date    an ISO date, YYYY-MM-DD. Typed or imported as D/M/YYYY in every
//           language but English, which reads M/D/YYYY; written ISO always.
//   yesno   true or false, read from the same words as any tick (YES_RE)
// A value its kind refuses is not kept: what a column holds is always
// something it can show and export.
//
// The view of the table (doc.tableView: which Devices columns show, in what
// order) is the document's too, so the client's arrangement opens the same
// on the technician's screen. It is only a view: the spreadsheet export and
// import keep one order whatever it says (Topo's own columns, then the
// custom ones in the order they were made), so a sheet always reads back.
const CUSTOM_KINDS = ['text', 'number', 'date', 'yesno'];
const CUSTOM_MAX = 40;          // columns in one document
const CUSTOM_NAME_MAX = 60;
const CUSTOM_TEXT_MAX = 2000;   // one cell; notes are where long text goes
const asCustomKind = (v) => (CUSTOM_KINDS.includes(v) ? v : 'text');
const customName = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, CUSTOM_NAME_MAX);
const CUSTOM_ID_RE = /^c[0-9a-z]{1,12}$/;

// A device's bag of values as plain data: string keys, primitive values.
// Which keys mean anything is the document's (normalizeCustomRefs).
function asCustomBag(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const out = {};
    Object.keys(v).forEach((k) => {
        const x = v[k];
        if (CUSTOM_ID_RE.test(k) && (typeof x === 'string' || typeof x === 'boolean' || Number.isFinite(x))) out[k] = x;
    });
    return Object.keys(out).length ? out : undefined;
}

// The column definitions: an id each (unique), a name each (unique in any
// case), a kind. A damaged entry is dropped, never guessed at.
function normalizeCustomColumns(v) {
    const out = [], ids = new Set(), names = new Set();
    (Array.isArray(v) ? v : []).forEach((c) => {
        if (!c || typeof c !== 'object' || out.length >= CUSTOM_MAX) return;
        const id = typeof c.id === 'string' ? c.id : '';
        const name = customName(c.name);
        if (!CUSTOM_ID_RE.test(id) || ids.has(id) || !name || names.has(name.toLowerCase())) return;
        ids.add(id); names.add(name.toLowerCase());
        out.push({ id, name, kind: asCustomKind(c.kind) });
    });
    return out;
}
// No key when there are none; text, the default kind, is not written.
function serializeCustomColumns(list) {
    const l = normalizeCustomColumns(list);
    return l.length ? l.map((c) => ({ id: c.id, name: c.name, kind: c.kind === 'text' ? undefined : c.kind })) : undefined;
}
const customColumnById = (id, list = state.columns) => (list || []).find((c) => c.id === id) || null;
// The next id: c1, c2… past every id the list has, so the same list always
// mints the same id (an import is planned twice, once to review and once
// to apply, and both must name the new column alike).
function nextCustomId(list = state.columns) {
    let n = 0;
    (list || []).forEach((c) => { const m = /^c(\d+)$/.exec(c.id); if (m) n = Math.max(n, Number(m[1])); });
    return `c${n + 1}`;
}

// A date typed or imported -> 'YYYY-MM-DD', or null. Day-first unless the
// page is in English (see the header); a date that is not one (31/02) is
// refused rather than rolled over.
function customDate(text) {
    const v = String(text == null ? '' : text).trim();
    let y, m, d, r;
    if ((r = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(v))) { y = +r[1]; m = +r[2]; d = +r[3]; }
    else if ((r = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v))) {
        const monthFirst = !window.CarinoI18N || window.CarinoI18N.current() === 'en';
        y = +r[3]; m = monthFirst ? +r[1] : +r[2]; d = monthFirst ? +r[2] : +r[1];
    } else return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
// A number typed or imported: "12", "-3.5", "1,5" (decimal comma), "1 200".
function customNumber(text) {
    if (typeof text === 'number') return Number.isFinite(text) ? text : null;
    const v = String(text == null ? '' : text).trim().replace(/[\s ]/g, '');
    if (!/^-?\d+(?:[.,]\d+)?$/.test(v)) return null;
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
}
const CUSTOM_YES_RE = /^(1|y|yes|true|on|x|✓|si|sí|sim|да|はい)$/i;
const CUSTOM_NO_RE = /^(0|n|no|false|off|não|nao|нет|いいえ)$/i;

// What a column holds for a value typed, pasted or imported: { value } (blank
// is { value: undefined }, nothing kept) or { error: true }.
function parseCustomValue(col, raw) {
    if (raw === undefined || raw === null) return { value: undefined };
    if (typeof raw === 'boolean') return col.kind === 'yesno' ? { value: raw } : { error: true };
    const text = String(raw);
    if (!text.trim()) return { value: undefined };
    if (col.kind === 'number') { const n = customNumber(raw); return n === null ? { error: true } : { value: n }; }
    if (col.kind === 'date') { const d = customDate(text); return d ? { value: d } : { error: true }; }
    if (col.kind === 'yesno') {
        const v = text.trim();
        return CUSTOM_YES_RE.test(v) ? { value: true } : CUSTOM_NO_RE.test(v) ? { value: false } : { error: true };
    }
    return { value: text.trim().slice(0, CUSTOM_TEXT_MAX) };
}
// A value as one cell of text: what the table shows and the export writes.
function customText(col, v) {
    if (v === undefined || v === null || v === '') return '';
    if (col.kind === 'yesno') return v ? 'yes' : 'no';
    return String(v);
}
// One device's value for a column, and setting it (undefined clears it).
const customValueOf = (node, id) => (node && node.extra && Object.prototype.hasOwnProperty.call(node.extra, id) ? node.extra[id] : undefined);
function setCustomValue(node, id, value) {
    if (value === undefined || value === null || value === '') {
        if (node.extra) { delete node.extra[id]; if (!Object.keys(node.extra).length) delete node.extra; }
        return;
    }
    node.extra = Object.assign({}, node.extra, { [id]: value });
}

// Every device's values against the columns the document defines: a value
// for a column that is not there, or one its kind refuses, is dropped (a
// hand-edited file, or a column deleted in another copy). In place.
function normalizeCustomRefs(nodes, columns) {
    const byId = new Map((columns || []).map((c) => [c.id, c]));
    (nodes || []).forEach((n) => {
        if (!n.extra) return;
        const out = {};
        Object.keys(n.extra).forEach((k) => {
            const col = byId.get(k);
            if (!col) return;
            const r = parseCustomValue(col, n.extra[k]);
            if (!r.error && r.value !== undefined) out[k] = r.value;
        });
        if (Object.keys(out).length) n.extra = out; else delete n.extra;
    });
}

// ---- Age and upkeep (document v14) ----
// A device's age is from node.inService to today; its next service is
// node.serviceEvery months after it was last serviced (node.serviced), or
// after it went into service when it never was. Both are worked out from
// the clock of whoever has the file open, and are never stored: the file
// does not change by itself, and a copy opened next year is a year older.
//
// The dates are as much as is known: '2019', '2019-03' or '2019-03-15'.
// Clients often only know the year. A year alone counts from the middle of
// it (July 1st) and its age reads "about", a month from its first day.
const LOOSE_DATE_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const LOOSE_YEAR_MIN = 1950, LOOSE_YEAR_MAX = 2199;
const SERVICE_MONTHS_MAX = 240;
function asLooseDate(v) {
    const m = LOOSE_DATE_RE.exec(typeof v === 'string' ? v.trim() : '');
    if (!m || +m[1] < LOOSE_YEAR_MIN || +m[1] > LOOSE_YEAR_MAX) return undefined;
    if (m[3]) return customDate(m[0]) || undefined;
    if (m[2] && (+m[2] < 1 || +m[2] > 12)) return undefined;
    return m[0];
}
// Typed or imported -> a loose date, or null: what customDate reads, a year
// ("2019"), or a month ("2019-03", "03/2019").
function looseDateFromText(text) {
    const v = String(text == null ? '' : text).trim();
    let r;
    if ((r = /^(\d{4})$/.exec(v))) return asLooseDate(r[1]) || null;
    if ((r = /^(\d{4})[-/.](\d{1,2})$/.exec(v))) return asLooseDate(`${r[1]}-${r[2].padStart(2, '0')}`) || null;
    if ((r = /^(\d{1,2})[-/.](\d{4})$/.exec(v))) return asLooseDate(`${r[2]}-${r[1].padStart(2, '0')}`) || null;
    const d = customDate(v);
    return d ? asLooseDate(d) || null : null;
}
function asServiceMonths(v) {
    return Number.isInteger(v) && v >= 1 && v <= SERVICE_MONTHS_MAX ? v : undefined;
}
// "12", "12 months", "1 year", "2 años" -> months, or null.
const SERVICE_YEAR_WORDS = /^(y|yr|yrs|year|years|a|año|años|ano|anos|г|год|года|лет|年)$/i;
const SERVICE_MONTH_WORDS = /^(m|mo|mos|month|months|mes|meses|mês|мес|месяц|месяца|месяцев|か月|ヶ月|ヵ月|月)$/i;
function serviceMonthsFromText(text) {
    const r = /^(\d{1,3})\s*([^\d\s.]*)\.?$/.exec(String(text == null ? '' : text).trim());
    if (!r) return null;
    const n = +r[1] * (SERVICE_YEAR_WORDS.test(r[2]) ? 12 : 1);
    if (r[2] && !SERVICE_YEAR_WORDS.test(r[2]) && !SERVICE_MONTH_WORDS.test(r[2])) return null;
    return asServiceMonths(n) || null;
}

// Today as 'YYYY-MM-DD', by the LOCAL clock. toISOString() is UTC, so from
// late afternoon on in Mexico (UTC-6) every report, and its filename, was
// dated tomorrow. A parameter wherever an age is read, so the tests (and a
// report, as of its date) can set it.
function todayISO(now = new Date()) {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
// The day the date-relative checks (age, service, schedules) count to: today,
// or, inside onChecksDay(), a report's own date, so a report printed again
// later says what it said in its findings as well as in its inventory.
// Synchronous only, like withLookupPass: never wrap an await in it.
let _checksDay = null;
const checksDay = () => _checksDay || todayISO();
const checksDayIsToday = () => !_checksDay || _checksDay === todayISO();
// A lookup pass already open keeps its diagnosis on lookupPass.diag, worked
// out for the outer day; withLookupPass would reuse it on the same refs. So
// when the day changes the pass is set aside too, and the caller's
// withLookupPass builds one whose diagnosis is this day's. The finally puts
// both back, a throw included.
function onChecksDay(day, fn) {
    const outerDay = _checksDay, outerPass = lookupPass;
    const next = day || null;
    const moved = (next || todayISO()) !== checksDay();
    _checksDay = next;
    if (moved) lookupPass = null;
    try { return fn(); } finally { _checksDay = outerDay; lookupPass = outerPass; }
}
// A loose date as { y, m, d, approx }: the day it counts from.
function looseDateParts(v) {
    const s = asLooseDate(v);
    if (!s) return null;
    const [y, m, d] = s.split('-').map(Number);
    return m ? { y, m, d: d || 1, approx: false } : { y, m: 7, d: 1, approx: true };
}
// Whole months from a to b (parts), counting a month only once its day is reached.
const monthsBetween = (a, b) => (b.y - a.y) * 12 + (b.m - a.m) - (b.d < a.d ? 1 : 0);

// A device's age: { months, approx }, or null when it has no start date or
// starts after today (a planned device, or a typo the panel shows as is).
function deviceAge(node, today = todayISO()) {
    const from = node && looseDateParts(node.inService);
    if (!from) return null;
    const months = monthsBetween(from, looseDateParts(today));
    return months < 0 ? null : { months, approx: from.approx };
}
// "6 y 2 m", "about 7 y", "5 m", "under a month".
function ageText(age) {
    if (!age) return '';
    const y = Math.floor(age.months / 12), m = age.months % 12;
    if (age.approx) return y ? t('about {y} y', { y }) : t('under a year');
    if (!y) return m ? t('{m} m', { m }) : t('under a month');
    return m ? t('{y} y {m} m', { y, m }) : t('{y} y', { y });
}
// The date the next service falls due ('YYYY-MM-DD'), or null when the
// device has no interval, or nothing to count it from.
function nextServiceDate(node) {
    const every = node && asServiceMonths(node.serviceEvery);
    const from = every && looseDateParts(node.serviced || node.inService);
    if (!from) return null;
    const total = from.y * 12 + (from.m - 1) + every;
    const y = Math.floor(total / 12), m = total % 12 + 1;
    // The 31st of a month that has none is its last day.
    const d = Math.min(from.d, new Date(Date.UTC(y, m, 0)).getUTCDate());
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// How long a device of each type usually lasts, in years: when one in
// service longer is worth replacing (the Age finding, js/diagnostics.js).
// A rule of thumb, not a warranty: node.lifeYears says otherwise for one
// device. A type not listed (a VM, a container, a cloud, a custom box) has
// no expected life, so it is never "too old".
const EXPECTED_LIFE_YEARS = {
    pc: 5, ap: 5, iot: 5, printer: 6, camera: 6, voip: 7,
    switch: 8, l3switch: 8, router: 7, edge: 7, firewall: 6, vpn: 6, loadbalancer: 7, server: 7, dicom: 10
};
const LIFE_YEARS_MAX = 50;
function asLifeYears(v) {
    return Number.isInteger(v) && v >= 1 && v <= LIFE_YEARS_MAX ? v : undefined;
}
// "7", "7 years", "7 años" -> 7, or null.
function lifeYearsFromText(text) {
    const r = /^(\d{1,2})\s*([^\d\s.]*)\.?$/.exec(String(text == null ? '' : text).trim());
    if (!r || (r[2] && !SERVICE_YEAR_WORDS.test(r[2]))) return null;
    return asLifeYears(+r[1]) || null;
}
// What this network says a type lasts, where it says otherwise than Topo's
// usual (doc.expectedLife, { type: years }): a client who replaces every PC
// at four years. Only the types that have a usual life, each read as
// lifeYears is; nothing is no key.
function normalizeExpectedLife(v) {
    const out = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) {
        Object.keys(EXPECTED_LIFE_YEARS).forEach((type) => { const y = asLifeYears(v[type]); if (y) out[type] = y; });
    }
    return out;
}
function serializeExpectedLife(v) {
    const out = normalizeExpectedLife(v);
    return Object.keys(out).length ? out : undefined;
}
// A type's life in this network: its own setting, else Topo's usual, else null.
const typeLifeOf = (type) => ((state.expectedLife && asLifeYears(state.expectedLife[type])) || EXPECTED_LIFE_YEARS[type] || null);
// The device's own, else its type's in this network, else null.
const expectedLifeOf = (node) => (node && (asLifeYears(node.lifeYears) || typeLifeOf(node.type))) || null;

// Whole days from a to b ('YYYY-MM-DD'); negative when b is before a.
const isoDayUtc = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const daysBetween = (a, b) => Math.round((isoDayUtc(b) - isoDayUtc(a)) / 86400000);
const SERVICE_SOON_DAYS = 30;
// Where a device stands today, for the findings, the table and the panel:
//   old       { months, life } when it has been in service its expected
//             life or longer, else null;
//   service   null (no next date), or { due, days } (days until it is due,
//             negative once overdue) and `level`: 'bad' when a whole
//             interval has gone by since it was due (a service missed
//             twice over), 'warn' when overdue, 'info' when due within
//             SERVICE_SOON_DAYS, else null.
// A retired device is past caring, and a planned one not in service yet:
// neither is old nor due.
function upkeepState(node, today = todayISO()) {
    const out = { old: null, service: null };
    if (!node || isRetired(node) || node.status === 'planned') return out;
    const age = deviceAge(node, today), life = expectedLifeOf(node);
    if (age && life && age.months >= life * 12) out.old = { months: age.months, approx: age.approx, life };
    const due = nextServiceDate(node);
    if (due) {
        const days = daysBetween(today, due);
        const every = asServiceMonths(node.serviceEvery);
        const missedTwice = days < 0 && monthsBetween(looseDateParts(due), looseDateParts(today)) >= every;
        out.service = { due, days, level: missedTwice ? 'bad' : days < 0 ? 'warn' : days <= SERVICE_SOON_DAYS ? 'info' : null };
    }
    return out;
}

// The table's view of the Devices tab: { order: [column keys], hidden:
// [column keys] }, both optional. Only well-formed keys are kept; a key for a
// column that no longer exists is harmless and is dropped when it is drawn.
const TABLE_VIEW_KEY_RE = /^[A-Za-z][\w:.-]{0,40}$/;
function normalizeTableView(v) {
    const keys = (l) => [...new Set((Array.isArray(l) ? l : []).filter((k) => typeof k === 'string' && TABLE_VIEW_KEY_RE.test(k)))].slice(0, 120);
    const d = v && typeof v === 'object' && v.devices && typeof v.devices === 'object' ? v.devices : {};
    const order = keys(d.order), hidden = keys(d.hidden);
    return order.length || hidden.length ? { devices: { order: order.length ? order : undefined, hidden: hidden.length ? hidden : undefined } } : {};
}
function serializeTableView(v) {
    const n = normalizeTableView(v);
    return n.devices ? n : undefined;
}

// ---- Network log (document v17) ----
// What was done to the network from outside, kept in the document so it
// travels with it (docs/SCOPE.md section 3; js/changes.js says why the
// changes since a back-up are not kept this way). Append-only: an entry is
// never edited, the oldest go past LOG_MAX. Each entry is
// { id, at, kind, ...its kind's fields, prev? }: `prev` is the SHA-256 of
// the entry before it in this document (js/merge.js), so an entry edited by
// hand shows. The fields are an allowlist per kind (LOG_FIELDS), as every
// other list in the document is; an entry of a kind this build does not
// know is dropped (a document that has one comes from a newer Topo, and
// opens read-only). Step 4 adds its kinds (incidents, visits) here, and
// v19 the owner's decision on a visit (decision).
//   merge   source (a file's name, 'link', 'binder' or a card's name), by
//           (Settings' prepared-by name, if any), counts { added, changed,
//           removed, conflicts }, summary (English, the fallback text),
//           mode ('two-way' | 'three-way'), rev (the revision merged in:
//           the base a later copy of this network is compared with,
//           js/revisions.js outgoingBase).
const LOG_MAX = 500;
// A link carries the newest LOG_LINK_MAX (a binder link has a size cap); a
// file and a card keep LOG_MAX. Nothing is lost on the way back: entries are
// unioned by id.
const LOG_LINK_MAX = 50;
const LOG_SUMMARY_MAX = 160;
const LOG_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const LOG_HASH_RE = /^[0-9a-f]{64}$/;
const LOG_COUNT_KEYS = ['added', 'changed', 'removed', 'conflicts'];
const logText = (max) => (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
// Text with its line breaks kept (a visit's notes, a report's words).
const logProse = (v, max) => {
    if (typeof v !== 'string') return undefined;
    const x = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, max);
    return x || undefined;
};
const logRef = (v) => (typeof v === 'string' && LOG_ID_RE.test(v) ? v : undefined);
// A reference to a device, group or provider: their ids are free text (a CSV
// may name a device 'PC 3' or a provider 'isp.mx'), so only a loose check
// here; LOG_ID_RE stays for the ids Topo mints itself (log entries, reports).
const DOC_REF_MAX = 200;
const docRefOk = (v) => typeof v === 'string' && v.length > 0 && v.length <= DOC_REF_MAX && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v);
const logDocRef = (v) => (docRefOk(v) ? v : undefined);
const logRefs = (v, max) => {
    if (!Array.isArray(v)) return undefined;
    const out = [];
    v.forEach((x) => { if (logDocRef(x) && !out.includes(x) && out.length < max) out.push(x); });
    return out.length ? out : undefined;
};
const logTime = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);
const LOG_FIELDS = {
    merge: {
        source: logText(200),
        by: logText(120),
        counts: (v) => {
            const o = {};
            LOG_COUNT_KEYS.forEach((k) => { o[k] = v && typeof v === 'object' && Number.isInteger(v[k]) && v[k] >= 0 ? v[k] : 0; });
            return o;
        },
        summary: logText(LOG_SUMMARY_MAX),
        mode: (v) => (v === 'two-way' || v === 'three-way' ? v : undefined),
        rev: (v) => (typeof v === 'string' && LOG_ID_RE.test(v) ? v : undefined)
    },
    // A problem report's events (v18, "Problem reports" below): opened,
    // sent (to whom), closed, reopened. One entry per event.
    incident: {
        incidentId: (v) => logRef(v),
        event: (v) => (INCIDENT_EVENTS.includes(v) ? v : undefined),
        symptom: (v) => (INCIDENT_SYMPTOMS.includes(v) ? v : undefined),
        routedTo: (v) => logRefs(v, 20),
        summary: logText(LOG_SUMMARY_MAX)
    },
    // A provider's visit (v18): who came for whom, when, how it went, what
    // they wrote and what changed in the network since the copy they
    // received. provider is the provider's name as it was then: log entries
    // are never remapped by a merge, so the id alone may name nobody later.
    visit: {
        incidentId: (v) => logRef(v),
        providerId: (v) => logDocRef(v),
        provider: logText(PROVIDER_NAME_MAX),
        by: logText(120),
        arrived: (v) => logTime(v),
        left: (v) => logTime(v),
        outcome: (v) => (VISIT_OUTCOMES.includes(v) ? v : undefined),
        notes: (v) => logProse(v, VISIT_NOTES_MAX),
        changes: (v) => visitChanges(v),
        signoff: logText(120),
        // v19 (step 7i, docs/SCOPE.md D148): what the visit monitor saw.
        monitoring: (v) => visitMonitoring(v),
        summary: logText(LOG_SUMMARY_MAX)
    },
    // An owner's answer on a provider's visit (v19, docs/SCOPE.md D153,
    // D180): which visit entries it answers (visits, their ids; a rejected
    // visit's entries are not in this log, they stay in its copy), the
    // report, the provider (id, and name as it was), the technician
    // (visitBy), who decided (by), whether the changes were applied
    // (result) and how the visit went (outcome), the note to the provider,
    // and the file a rejected copy was kept as.
    decision: {
        visits: (v) => {
            if (!Array.isArray(v)) return undefined;
            const out = [];
            v.forEach((x) => { if (logRef(x) && !out.includes(x) && out.length < 20) out.push(x); });
            return out.length ? out : undefined;
        },
        incidentId: (v) => logRef(v),
        providerId: (v) => logDocRef(v),
        provider: logText(PROVIDER_NAME_MAX),
        visitBy: logText(120),
        by: logText(120),
        result: (v) => (VISIT_RESULTS.includes(v) ? v : undefined),
        outcome: (v) => (VISIT_JUDGEMENTS.includes(v) ? v : undefined),
        note: (v) => logProse(v, INCIDENT_TEXT_MAX),
        file: logText(200),
        summary: logText(LOG_SUMMARY_MAX)
    }
};
const LOG_KINDS = Object.keys(LOG_FIELDS);
// One entry as this build keeps it, or null when it is not one.
function normalizeLogEntry(e) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
    if (typeof e.id !== 'string' || !LOG_ID_RE.test(e.id) || !Number.isFinite(e.at) || e.at <= 0) return null;
    if (!Object.prototype.hasOwnProperty.call(LOG_FIELDS, e.kind)) return null;
    const out = { id: e.id, at: e.at, kind: e.kind };
    const fields = LOG_FIELDS[e.kind];
    Object.keys(fields).forEach((k) => { const v = fields[k](e[k]); if (v !== undefined) out[k] = v; });
    if (typeof e.prev === 'string' && LOG_HASH_RE.test(e.prev)) out.prev = e.prev;
    return out;
}
// The list in its order (the order is the chain's), the first of two
// entries under one id kept, the newest `max` kept.
function normalizeLog(list, max = LOG_MAX) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    list.forEach((e) => {
        const n = normalizeLogEntry(e);
        if (n && !seen.has(n.id)) { seen.add(n.id); out.push(n); }
    });
    return out.length > max ? out.slice(out.length - max) : out;
}
function serializeLog(list, max = LOG_MAX) {
    const n = normalizeLog(list, max);
    return n.length ? n : undefined;
}
// A document as it goes into a link: its log cut to the newest
// LOG_LINK_MAX. A copy; the document given is left as it is.
function withLinkLog(doc) {
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.log) || doc.log.length <= LOG_LINK_MAX) return doc;
    return Object.assign({}, doc, { log: doc.log.slice(doc.log.length - LOG_LINK_MAX) });
}
// Problem reports and visits name people and their phone numbers, so a copy
// that leaves for anyone else carries them only when asked (the share
// dialog's "Include problem reports and visits"; a report sent to its
// providers always does). This drops `incidents` and the 'incident' and
// 'visit' log entries. Safe both ways: a merge never removes an incident
// (D39) and logs are unioned by id. From the first dropped entry on, every
// kept entry loses its `prev` (a dropped entry changes the digest each later
// link was made from); relinkLog (js/share.js) chains them again before the
// copy leaves, so the recipient's verifyLog reads it as whole. A copy; the
// document given is left as it is.
const LOG_INCIDENT_KINDS = ['incident', 'visit'];
const docHasIncidentData = (doc) => !!doc && ((Array.isArray(doc.incidents) && doc.incidents.length > 0)
    || (Array.isArray(doc.log) && doc.log.some((e) => e && LOG_INCIDENT_KINDS.includes(e.kind))));
function withoutIncidents(doc) {
    if (!docHasIncidentData(doc)) return doc;
    const out = Object.assign({}, doc);
    delete out.incidents;
    if (Array.isArray(doc.log)) {
        const kept = [];
        let dropped = false;
        doc.log.forEach((e) => {
            if (e && LOG_INCIDENT_KINDS.includes(e.kind)) { dropped = true; return; }
            if (dropped && e && e.prev) { const c = Object.assign({}, e); delete c.prev; kept.push(c); }
            else kept.push(e);
        });
        if (kept.length) out.log = kept; else delete out.log;
    }
    return out;
}

// ============================================================================
// Problem reports (document v18, docs/SCOPE.md step 4)
// ============================================================================
// A client who is not technical says what is wrong, where; Topo says whom to
// call and sends the report with the network to them; a provider comes,
// works and records a visit (a 'visit' log entry); the visit comes back
// through the merge. doc.incidents is the list of reports, oldest first:
//   id        'in' + 10 base36, minted once; a merge matches by it alone
//   at        when it was reported (epoch ms)
//   status    open < sent < visited < closed: it only moves forward, so a
//             merge takes the later one (incidentRank) and never asks
//   reopened  how many times it was reopened: a reopen starts the order
//             again one round up, so a merge with an older closed copy
//             cannot undo it
//   symptom   one of INCIDENT_SYMPTOMS
//   nodeIds   the devices with the problem ([] for the whole place or a group)
//   groupId   the group, when the place is one
//   watchIds  the watched addresses with the problem (v20, D374): an outage
//             of a watched address names it here, and a report may too
//   text      the client's words (INCIDENT_TEXT_MAX)
//   reporter  { name, phone?, email? }
//   routedTo  the providers it was sent (or is to be sent) to, by id
//   sentAt    when it was first sent
//   visits    the 'visit' log entries recorded for it, by id; a copy may
//             hold fewer of them than this lists (a link carries the newest
//             LOG_LINK_MAX entries), so it is never checked against the log
//   closedAt, closedNote   when the client marked it fixed, and why
// An outage (v19, docs/SCOPE.md D158, step 7g) is an incident too: an issue
// record a monitoring PC raised, folded in by js/issues.js. Its id is the
// record's, so a fold never adds it twice. It has:
//   kind      'outage'
//   nodeIds   the device that is not answering (the root cause)
//   symptom   from the device's type (a printer 'printer', a router
//             'internet'...), so the lists and the routing read it as any
//   outages   [{ from, to? }]: each time it went down while the issue was
//             open (a repeat joins it), oldest first; no `to` while it goes
//             on, and the last `to` is "answering again since"
//   behind    the devices down because of it (root cause), by id
//   monitor   the PC that saw it ("Checked by monitor ...")
//   flapping  true when it kept going down and coming back
//   gone      true when the device left the monitored checks while down
//   recordOnly  true when the item was set to Record only (v20, D373): no
//             issue to act on, no banner, no alarm; still in the reports
//   acts      [{ act, at, by?, note?, reportId? }]: Acknowledge ('ack'),
//             Report a problem ('report', with the report's id) or Expected
//             ('expected', its time counted as maintenance), oldest first;
//             the first closes it (status 'closed', closedAt its time)
// Not a spreadsheet sheet, like the log. At most INCIDENT_MAX: the oldest
// closed go first, then the oldest of any status.
const INCIDENT_STATUSES = ['open', 'sent', 'visited', 'closed'];
const INCIDENT_SYMPTOMS = ['internet', 'wifi', 'phone', 'camera', 'printer', 'power', 'other'];
// 'outage' (an outage folded in) and the acts on one (v19, step 7g).
const INCIDENT_EVENTS = ['opened', 'sent', 'closed', 'reopened', 'outage', 'acknowledged', 'expected', 'reported'];
const OUTAGE_ACTS = ['ack', 'report', 'expected'];
const OUTAGE_ACT_EVENT = { ack: 'acknowledged', report: 'reported', expected: 'expected' };
const OUTAGE_SPANS_MAX = 50;
const OUTAGE_ACTS_MAX = 20;
const OUTAGE_BEHIND_MAX = 500;
const VISIT_OUTCOMES = ['fixed', 'partly', 'not-fixed', 'follow-up'];
// The owner's answer on a visit (v19 'decision' entries): the changes
// applied or not, and whether the visit succeeded.
const VISIT_RESULTS = ['approved', 'rejected'];
const VISIT_JUDGEMENTS = ['successful', 'not-successful', 'undecided'];
const INCIDENT_MAX = 200;
const INCIDENT_TEXT_MAX = 2000;
const VISIT_NOTES_MAX = 4000;
const VISIT_CHANGE_ITEMS_MAX = 200;
const VISIT_CHANGE_STATUSES = ['added', 'changed', 'removed', 'moved'];
// A visit's list of what changed: counts, and up to VISIT_CHANGE_ITEMS_MAX
// items in no language ({ kind, id, name, status }), translated when shown.
function visitChanges(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const counts = {};
    ['added', 'changed', 'removed'].forEach((k) => { counts[k] = v.counts && Number.isInteger(v.counts[k]) && v.counts[k] >= 0 ? v.counts[k] : 0; });
    const items = (Array.isArray(v.items) ? v.items : []).filter((x) => x && typeof x === 'object' && typeof x.kind === 'string' && VISIT_CHANGE_STATUSES.includes(x.status))
        .slice(0, VISIT_CHANGE_ITEMS_MAX).map((x) => {
            const o = { kind: x.kind.slice(0, 32) };
            if (typeof x.id === 'string' && x.id) o.id = x.id.slice(0, 64);
            if (typeof x.name === 'string' && x.name.trim()) o.name = x.name.trim().slice(0, 120);
            o.status = x.status;
            return o;
        });
    const out = { counts };
    if (items.length) out.items = items;
    return out;
}
// A visit's monitoring section (v19, step 7i, docs/SCOPE.md D148, D174):
// what "Monitor during this visit" saw on the provider's PC, in no
// language. { from, to, compared, items: [{ node, check, name, proto, via,
// asked, answered, loss, avail, coverage, med, p95, step, rtt, states,
// before }], outages: [{ node, name, from, to, cause, causeName }], more }.
// Times in ms, loss/avail/coverage as 0..1, response times in ms. `rtt`
// and `states` are the chart: one point per `step` ms from `from` (states:
// u up, s slow, d down, q quiet, - unknown). `before`: the site monitor's
// 7 days before the visit (`compared` says they were read). `more`: the
// checks left out past VISIT_MON_ITEMS_MAX.
const VISIT_MON_ITEMS_MAX = 60;
const VISIT_MON_OUTAGES_MAX = 100;
const VISIT_MON_POINTS_MAX = 48;
const VISIT_MON_PROTOS = ['ping', 'tcp', 'http', 'https', 'dns', 'smtp', 'dicom', 'ntp', 'rtsp', 'sip', 'mllp', 'ipp', 'imap', 'pop'];
function visitMonitoring(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const time = (x) => (Number.isFinite(x) && x > 0 ? Math.round(x) : undefined);
    const share = (x) => (Number.isFinite(x) && x >= 0 && x <= 1 ? Math.round(x * 1e6) / 1e6 : undefined);
    const ms = (x) => (Number.isFinite(x) && x >= 0 && x < 1e7 ? Math.round(x * 10) / 10 : undefined);
    const count = (x) => (Number.isInteger(x) && x >= 0 && x < 1e9 ? x : 0);
    const ref = (x) => (docRefOk(x) ? x : undefined);
    const name = (x) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 120) : undefined);
    const from = time(v.from), to = time(v.to);
    if (!from || !to || to < from) return undefined;
    const put = (o, k, x) => { if (x !== undefined) o[k] = x; };
    const figs = (x) => {
        const o = {};
        put(o, 'med', ms(x.med)); put(o, 'p95', ms(x.p95)); put(o, 'avail', share(x.avail)); put(o, 'coverage', share(x.coverage));
        return o;
    };
    const items = [];
    (Array.isArray(v.items) ? v.items : []).forEach((x) => {
        if (!x || typeof x !== 'object' || !ref(x.node) || items.length >= VISIT_MON_ITEMS_MAX) return;
        const o = { node: x.node };
        put(o, 'check', typeof x.check === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(x.check) ? x.check : undefined);
        put(o, 'name', name(x.name));
        o.proto = VISIT_MON_PROTOS.includes(x.proto) ? x.proto : 'ping';
        if (x.via === 'tcp') o.via = 'tcp';
        o.asked = count(x.asked);
        o.answered = Math.min(o.asked, count(x.answered));
        put(o, 'loss', share(x.loss)); put(o, 'avail', share(x.avail));
        o.coverage = share(x.coverage) || 0;
        put(o, 'med', ms(x.med)); put(o, 'p95', ms(x.p95));
        const states = typeof x.states === 'string' && /^[usdq-]*$/.test(x.states) ? x.states.slice(0, VISIT_MON_POINTS_MAX) : '';
        const rtt = Array.isArray(x.rtt) ? x.rtt.slice(0, states.length).map((r) => (r === null ? null : ms(r) === undefined ? null : ms(r))) : [];
        if (states && rtt.length === states.length && Number.isInteger(x.step) && x.step >= 1000 && x.step <= 864e5) { o.step = x.step; o.rtt = rtt; o.states = states; }
        if (x.before && typeof x.before === 'object' && !Array.isArray(x.before)) { const b = figs(x.before); if (Object.keys(b).length) o.before = b; }
        items.push(o);
    });
    const outages = [];
    (Array.isArray(v.outages) ? v.outages : []).forEach((x) => {
        if (!x || typeof x !== 'object' || !ref(x.node) || !time(x.from) || outages.length >= VISIT_MON_OUTAGES_MAX) return;
        const o = { node: x.node };
        put(o, 'name', name(x.name));
        o.from = time(x.from);
        if (time(x.to) && x.to >= x.from) o.to = time(x.to);
        put(o, 'cause', ref(x.cause));
        put(o, 'causeName', name(x.causeName));
        outages.push(o);
    });
    const out = { from, to, items, outages };
    if (v.compared === true) out.compared = true;
    else if (v.unread === true) out.unread = true;
    const more = count(v.more) + Math.max(0, (Array.isArray(v.items) ? v.items.length : 0) - VISIT_MON_ITEMS_MAX);
    if (more) out.more = more;
    return out;
}
const incidentStatusIndex = (s) => Math.max(0, INCIDENT_STATUSES.indexOf(s));
// Where an incident stands: a reopen is a round up, then its status.
const incidentRank = (inc) => (inc ? (Number.isInteger(inc.reopened) && inc.reopened > 0 ? inc.reopened : 0) * INCIDENT_STATUSES.length + incidentStatusIndex(inc.status) : -1);
function newIncidentId() {
    const n = 10;
    let out = '';
    const bytes = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto.getRandomValues(new Uint8Array(n)) : null;
    for (let i = 0; i < n; i++) out += (bytes ? bytes[i] % 36 : Math.floor(Math.random() * 36)).toString(36);
    return 'in' + out;
}
const incidentLine = (max) => (v) => { const x = typeof v === 'string' ? portText(v).trim().slice(0, max) : ''; return x || undefined; };
// One report as this build keeps it, or null. ctx { nodes, groups,
// providers }: a list given filters the references to ids it holds (a
// dangling one is dropped, the report kept); a list not given is not checked.
function normalizeIncident(x, ctx = {}) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    if (typeof x.id !== 'string' || !LOG_ID_RE.test(x.id) || !INCIDENT_SYMPTOMS.includes(x.symptom)) return null;
    const has = (list) => (Array.isArray(list) ? new Set(list.map((r) => r && r.id)) : null);
    const nodeIds = has(ctx.nodes), groupIds = has(ctx.groups), providerIds = has(ctx.providers), watchIds = has(ctx.watch);
    const ids = (v, held, ok = docRefOk) => {
        const out = [];
        (Array.isArray(v) ? v : []).forEach((id) => { if (ok(id) && !out.includes(id) && (!held || held.has(id))) out.push(id); });
        return out;
    };
    const out = { id: x.id, at: logTime(x.at) || 0, status: INCIDENT_STATUSES.includes(x.status) ? x.status : 'open', symptom: x.symptom };
    out.nodeIds = ids(x.nodeIds, nodeIds);
    if (docRefOk(x.groupId) && (!groupIds || groupIds.has(x.groupId))) out.groupId = x.groupId;
    const watched = ids(x.watchIds, watchIds);
    if (watched.length) out.watchIds = watched;
    const text = logProse(x.text, INCIDENT_TEXT_MAX);
    if (text) out.text = text;
    const r = x.reporter && typeof x.reporter === 'object' && !Array.isArray(x.reporter) ? x.reporter : {};
    out.reporter = {};
    const rName = incidentLine(PROVIDER_NAME_MAX)(r.name), rPhone = incidentLine(PROVIDER_TEXT_MAX)(r.phone), rEmail = incidentLine(PROVIDER_TEXT_MAX)(r.email);
    if (rName) out.reporter.name = rName;
    if (rPhone) out.reporter.phone = rPhone;
    if (rEmail) out.reporter.email = rEmail;
    out.routedTo = ids(x.routedTo, providerIds);
    if (logTime(x.sentAt)) out.sentAt = logTime(x.sentAt);
    out.visits = ids(x.visits, null, (id) => typeof id === 'string' && LOG_ID_RE.test(id));
    if (logTime(x.closedAt)) out.closedAt = logTime(x.closedAt);
    const note = logProse(x.closedNote, INCIDENT_TEXT_MAX);
    if (note) out.closedNote = note;
    if (Number.isInteger(x.reopened) && x.reopened > 0) out.reopened = Math.min(x.reopened, 9999);
    if (x.kind === 'outage') normalizeOutageFields(x, out, ids, nodeIds);
    return out;
}
// An outage's own fields (v19, "Problem reports" above), onto out.
function normalizeOutageFields(x, out, ids, nodeIds) {
    out.kind = 'outage';
    const spans = [];
    (Array.isArray(x.outages) ? x.outages : []).forEach((o) => {
        const from = o && logTime(o.from);
        if (!from) return;
        const r = { from };
        const to = logTime(o.to);
        if (to && to >= from) r.to = to;
        spans.push(r);
    });
    spans.sort((a, b) => a.from - b.from);
    if (spans.length) out.outages = spans.slice(-OUTAGE_SPANS_MAX);
    const behind = ids(x.behind, nodeIds).slice(0, OUTAGE_BEHIND_MAX);
    if (behind.length) out.behind = behind;
    const mon = incidentLine(120)(x.monitor);
    if (mon) out.monitor = mon;
    if (x.flapping === true) out.flapping = true;
    if (x.gone === true) out.gone = true;
    if (x.recordOnly === true) out.recordOnly = true;
    const acts = [];
    (Array.isArray(x.acts) ? x.acts : []).forEach((a) => {
        if (!a || !OUTAGE_ACTS.includes(a.act) || !logTime(a.at)) return;
        const r = { act: a.act, at: logTime(a.at) };
        const by = incidentLine(120)(a.by);
        if (by) r.by = by;
        const note = logProse(a.note, INCIDENT_TEXT_MAX);
        if (note) r.note = note;
        if (a.act === 'report' && typeof a.reportId === 'string' && LOG_ID_RE.test(a.reportId)) r.reportId = a.reportId;
        if (!acts.some((y) => outageActKey(y) === outageActKey(r))) acts.push(r);
    });
    acts.sort((a, b) => a.at - b.at);
    if (acts.length) out.acts = acts.slice(0, OUTAGE_ACTS_MAX);
}
// One act, as a key: the same act by the same person at the same time is one.
const outageActKey = (a) => `${a.act}|${a.at}|${a.by || ''}`;
const isOutage = (inc) => !!inc && inc.kind === 'outage';
// At most INCIDENT_MAX, in their order: over it, the oldest closed go first,
// then the oldest of any status. Mutates nothing it is given.
function capIncidents(list, max = INCIDENT_MAX) {
    if (list.length <= max) return list;
    const drop = new Set();
    const byAge = list.slice().sort((a, b) => (a.at - b.at));
    for (const inc of byAge) { if (list.length - drop.size <= max) break; if (inc.status === 'closed') drop.add(inc); }
    for (const inc of byAge) { if (list.length - drop.size <= max) break; drop.add(inc); }
    return list.filter((inc) => !drop.has(inc));
}
// The list as this build keeps it: one record per id (the first kept),
// coerced, capped.
function normalizeIncidents(list, ctx = {}) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    list.forEach((x) => {
        const n = normalizeIncident(x, ctx);
        if (n && !seen.has(n.id)) { seen.add(n.id); out.push(n); }
    });
    return capIncidents(out);
}
// Save: no key when there are none, so a network with no report saves as it
// did before they existed.
const serializeIncidents = (list) => {
    const n = normalizeIncidents(list);
    return n.length ? n : undefined;
};
// An 'incident' log entry: { id, at } from the caller, as a merge's are.
function incidentLogEntry({ id, at, incident, event, routedTo }) {
    const inc = incident || {};
    const summary = `Problem ${event || 'opened'}: ${inc.symptom || 'other'}${routedTo && routedTo.length ? ` (to ${routedTo.length})` : ''}.`;
    return normalizeLogEntry({ id, at, kind: 'incident', incidentId: inc.id, event, symptom: inc.symptom, routedTo: routedTo || inc.routedTo, summary });
}
// A 'visit' log entry.
function visitLogEntry({ id, at, incidentId, providerId, provider, by, arrived, left, outcome, notes, changes, signoff, monitoring }) {
    const c = changes && changes.counts ? changes.counts : null;
    const m = visitMonitoring(monitoring);
    const mon = m ? `; monitored ${m.items.length + (m.more || 0)} checks, ${m.outages.length} outages` : '';
    const summary = `Visit by ${by || 'a technician'}${provider ? ` (${provider})` : ''}: ${outcome || 'recorded'}${c ? `, ${(c.added || 0) + (c.changed || 0) + (c.removed || 0)} changes` : ''}${mon}.`;
    return normalizeLogEntry({ id, at, kind: 'visit', incidentId, providerId, provider, by, arrived, left, outcome, notes, changes, signoff, monitoring: m, summary });
}

// A 'decision' log entry (v19).
function decisionLogEntry({ id, at, visits, incidentId, providerId, provider, visitBy, by, result, outcome, note, file }) {
    const who = visitBy || provider || 'a provider';
    const short = note ? String(note).replace(/\s+/g, ' ').slice(0, 80) : '';
    const summary = result === 'rejected' ? `Visit by ${who} rejected${short ? `: ${short}` : '.'}`
        : `Visit by ${who} approved: ${outcome || 'undecided'}.`;
    return normalizeLogEntry({ id, at, kind: 'decision', visits, incidentId, providerId, provider, visitBy, by, result, outcome, note, file, summary });
}

const DOC_VERSION = 23;

// ---- What a Topo file says it is ----
// Every .json Topo writes (a network's back-up, a binder) opens with a
// "$schema" naming the format and the document version it was written at, so
// a file found in a folder or an email says what it is without a guess from
// its name. Never fetched: readers ignore the key, and older builds, which
// recognise a file by its shape and `kind`, open it as before. The schema
// file itself lives in the repo at schema/ and is served at this address.
// `v`: the version to name, never below this build's; a read-only document
// from a newer Topo goes out as it came (outgoingDoc, js/app.js) and is
// labelled with its own version, not this build's.
const topoSchemaUrl = (v = DOC_VERSION) => `https://topo.carino.systems/schema/topo-v${Math.max(DOC_VERSION, Number.isInteger(v) ? v : DOC_VERSION)}.json`;
// The media type of those files, beside their .json extension.
const TOPO_MEDIA_TYPE = 'application/vnd.carino.topo+json';
// The envelope as written: "$schema" first, then everything else in order.
// Its version is the highest of the document's (a network) or the sites'
// (a binder) and this build's.
function withTopoSchema(payload) {
    const p = payload || {};
    const docs = [p.doc, ...(Array.isArray(p.sites) ? p.sites.map((x) => x && x.doc) : [])];
    const v = Math.max(DOC_VERSION, ...docs.map((d) => docVersionOf(d)).filter(Number.isInteger));
    const url = topoSchemaUrl(v);
    return Object.assign({ $schema: url }, p, { $schema: url });
}

// A document's outline: an object whose lists, where present, are lists. The
// loader tolerates a missing list (a bare { nodes } file is a document), but a
// list that is something else is a damaged document, and saying so beats
// reading it as an empty, finding-free network. So is a version that is not
// a version: read as v1, it would rerun every migration over a current
// document (v7→v8 alone turns every half-depth device full).
const DOC_VERSION_RE = /^\s*[1-9]\d*\s*$/;
const isDocShape = (doc) => !!doc && typeof doc === 'object' && !Array.isArray(doc)
    && (doc.v === undefined || (Number.isInteger(doc.v) && doc.v >= 1) || (typeof doc.v === 'string' && DOC_VERSION_RE.test(doc.v)))
    && ['nodes', 'links', 'networks', 'groups', 'wifi', 'annotations', 'columns', 'pinned', 'accepted', 'searches', 'log', 'prior', 'incidents', 'watch', 'lists', 'zones'].every((k) => doc[k] === undefined || Array.isArray(doc[k]));

// A version written as text ("14", a hand-edited file) is that version.
const docVersionOf = (doc) => {
    const v = doc && typeof doc.v === 'string' && DOC_VERSION_RE.test(doc.v) ? Number(doc.v) : doc && doc.v;
    return Number.isInteger(v) && v >= 1 ? v : 1;
};

// The two node-level shapes older builds wrote. `ips` (a bare list of
// addresses) replaced whatever interface list sat beside it, as the old
// normalizer did; the ids are i1, i2… rather than the timestamps it minted, so
// migrating the same document twice gives the same document, and the shipped
// templates could be converted to exactly what this produces.
function legacyNodeShape(node) {
    const out = { ...node };
    if (Array.isArray(out.ips)) {
        out.interfaces = out.ips.map((ip, idx) => ({ id: `i${idx + 1}`, name: `eth${idx}`, ip }));
    }
    delete out.ips;
    // An AP without a radio cannot serve anyone; older diagrams stored none, so
    // its clients would otherwise all land in the uplink socket.
    if (out.type === 'ap' && Array.isArray(out.interfaces)
        && !out.interfaces.some((i) => i && typeof i === 'object' && ifaceIsWireless(i))) {
        out.interfaces = [{ id: 'w1', name: 'wlan0', ip: '' }, ...out.interfaces];
    }
    return out;
}

const MIGRATIONS = [
    {
        from: 1, to: 2,
        // The cable binding and the rename read the whole drawing (which
        // cable is radio, which port is free), so they run against state for
        // the length of the step and state is put back in the finally, the
        // way withDoc() borrows it.
        run(doc) {
            const held = { nodes: state.nodes, links: state.links };
            try {
                state.nodes = (Array.isArray(doc.nodes) ? doc.nodes : [])
                    .map((n) => readFields(NODE_FIELDS, n && typeof n === 'object' ? legacyNodeShape(n) : {}));
                state.links = (Array.isArray(doc.links) ? doc.links : [])
                    .map((l) => readFields(LINK_FIELDS, l && typeof l === 'object' ? l : {}))
                    .filter((l) => getNode(l.source) && getNode(l.target));
                autoBindLinks();
                // The interface zone flag is v2 data, and the next step reads
                // it. The interface table no longer names it (it moved to the
                // network in v3), so it is carried across by hand: this step's
                // output is what it was when it shipped. Nodes map one to one.
                const src = Array.isArray(doc.nodes) ? doc.nodes : [];
                return { ...doc, v: 2,
                    nodes: state.nodes.map((n, i) => withLegacyZones(writeFields(NODE_FIELDS, n), src[i])),
                    links: state.links.map((l) => writeFields(LINK_FIELDS, l)) };
            } finally {
                state.nodes = held.nodes; state.links = held.links;
            }
        }
    },

    {
        from: 2, to: 3,
        // Declares a network for every subnet the drawing uses, moves the
        // gateway and DNS its devices agree on into it, and keeps on each
        // device only what differs (adoptSubnets). Pure: works on a copy of
        // the plain document, and names the new networks net1, net2… so the
        // same document always migrates to the same document.
        run(doc) {
            // Copies, and only the interface entries the loader would keep
            // (it drops anything that is not an object), so a hand-edited
            // file's junk cannot trip the address reads below.
            const nodes = (Array.isArray(doc.nodes) ? doc.nodes : []).map((n) => (n && typeof n === 'object'
                ? { ...n, interfaces: Array.isArray(n.interfaces) ? n.interfaces.filter((i) => i && typeof i === 'object').map((i) => ({ ...i })) : undefined }
                : n));
            const networks = normalizeNetworks(doc.networks);
            const taken = new Set(networks.map((n) => n.id));
            let seq = 0;
            const mint = () => { let id; do { seq += 1; id = 'net' + seq; } while (taken.has(id)); return id; };
            const fresh = adoptSubnets(nodes, networks, { mint });
            // The zone: drawn before if any member interface drew it (unset
            // meant "if private"), so the network keeps that answer, and
            // stays unset when that is what unset would say anyway. One walk
            // over the interfaces, not one per network: per network it grew
            // with networks x devices.
            const drawn = new Set();
            nodes.forEach((n) => {
                if (!n || typeof n !== 'object' || n.type === 'cloud' || !Array.isArray(n.interfaces)) return;
                n.interfaces.forEach((i) => {
                    const ip = i && parseValidCIDR(i.ip);
                    if (ip && (typeof i.drawZone === 'boolean' ? i.drawZone : ip.isPrivate)) drawn.add(networkOfIp(ip.ip, networks));
                });
            });
            fresh.forEach((net) => {
                const p = parseValidCIDR(net.cidr);
                if (drawn.has(net) !== p.isPrivate) net.drawZone = drawn.has(net);
            });
            nodes.forEach((n) => (n && Array.isArray(n.interfaces) ? n.interfaces : []).forEach((i) => { if (i && typeof i === 'object') delete i.drawZone; }));
            return { ...doc, v: 3, nodes, networks: serializeNetworks(networks) };
        }
    },
    // The asset fields and link.cable are new keys, not a new shape.
    { from: 3, to: 4, run: (doc) => ({ ...doc, v: 4 }) },
    // Accepted findings are a new key, not a new shape.
    { from: 4, to: 5, run: (doc) => ({ ...doc, v: 5 }) },
    // Port names and port facts are new keys, not a new shape.
    { from: 5, to: 6, run: (doc) => ({ ...doc, v: 6 }) },
    // Groups and the rack fields are new keys, not a new shape.
    { from: 6, to: 7, run: (doc) => ({ ...doc, v: 7 }) },
    // Full depth becomes the default: v7's 'full' and v7's absent (shallow)
    // both become absent, full depth. Copies only the devices that carried
    // the key, so the rest of the document is passed through untouched.
    {
        from: 7, to: 8,
        run: (doc) => ({ ...doc, v: 8,
            nodes: Array.isArray(doc.nodes) ? doc.nodes.map((n) => {
                if (!n || typeof n !== 'object' || !Object.prototype.hasOwnProperty.call(n, 'rackDepth')) return n;
                const out = { ...n };
                delete out.rackDepth;
                return out;
            }) : doc.nodes })
    },
    // A rack's width, depth and numbering are new values and keys, not a
    // new shape.
    { from: 8, to: 9, run: (doc) => ({ ...doc, v: 9 }) },
    // A virtual device's host is a new key, not a new shape.
    { from: 9, to: 10, run: (doc) => ({ ...doc, v: 10 }) },
    // A device's ports face is a new key, not a new shape.
    { from: 10, to: 11, run: (doc) => ({ ...doc, v: 11 }) },
    // Wi-Fi networks, radios and associations are new keys, not a new shape.
    { from: 11, to: 12, run: (doc) => ({ ...doc, v: 12 }) },
    // Custom columns and the table's view are new keys, not a new shape.
    { from: 12, to: 13, run: (doc) => ({ ...doc, v: 13 }) },
    // A device's service dates and interval are new keys, not a new shape.
    { from: 13, to: 14, run: (doc) => ({ ...doc, v: 14 }) },
    // Providers and the references to them are new keys, not a new shape.
    { from: 14, to: 15, run: (doc) => ({ ...doc, v: 15 }) },
    // A network's DHCP pool is two new keys, the saved searches a new list,
    // a device's vendor and model two more keys, and the tagged VLANs and
    // PoE facts of ports, interfaces and devices more keys again (folded in:
    // same unpushed series), not a new shape.
    { from: 15, to: 16, run: (doc) => ({ ...doc, v: 16 }) },
    // The network log is a new list, and rev, base and prior are identity
    // keys beside id and updated: not a new shape.
    { from: 16, to: 17, run: (doc) => ({ ...doc, v: 17 }) },
    // A device's, a cable's and a group's provider becomes a list of them
    // (several per item): provider: 'pv_1' is providers: ['pv_1']. The
    // problem reports (doc.incidents) are a new list: nothing to convert.
    {
        from: 17, to: 18,
        run(doc) {
            const lift = (x) => {
                if (!x || typeof x !== 'object' || Array.isArray(x) || !('provider' in x)) return x;
                const out = { ...x };
                const was = out.provider;
                delete out.provider;
                if (out.providers === undefined && typeof was === 'string' && was.trim()) out.providers = [was.trim()];
                return out;
            };
            const out = { ...doc, v: 18 };
            ['nodes', 'links', 'groups'].forEach((k) => { if (Array.isArray(doc[k])) out[k] = doc[k].map(lift); });
            return out;
        }
    },
    // The log gains its 'decision' kind (an owner's answer on a provider's
    // visit, docs/SCOPE.md D153, D180), and a device its answer checks and
    // availability target (node.checks, node.target, D156): new keys and a
    // new kind of entry, nothing to convert. A build that reads only v18
    // would drop them (and break the log's chain with the entries), so it
    // opens a v19 document read-only.
    { from: 18, to: 19, run: (doc) => ({ ...doc, v: 19 }) },
    // v20 (step 8d, docs/SCOPE.md D371-D374): the watched addresses
    // (doc.watch), a device's `outage` (Record only), an incident's
    // `watchIds` and an outage's `recordOnly`. A v19 document has none of
    // them: nothing to convert. Older builds open a v20 document read-only.
    { from: 19, to: 20, run: (doc) => ({ ...doc, v: 20 }) },
    // v21 (step 9c, docs/SCOPE.md D440): the kinds of link that carry no IP,
    // a cable's `uplink`, a device's `icon` and `access`, and the address
    // lists (doc.lists, added in 9h before v21 was released). A v20 document has
    // none of them: nothing to convert. Older builds open a v21 document
    // read-only.
    { from: 20, to: 21, run: (doc) => ({ ...doc, v: 21 }) },
    // v22 (docs/security-zones-plan.md): the security zones (doc.zones). A
    // v21 document has none: nothing to convert. Older builds open a v22
    // document read-only.
    { from: 21, to: 22, run: (doc) => ({ ...doc, v: 22 }) },
    // v23 (docs/energy-use-plan.md): a device's and a group's declared
    // powerW and powerHours, and the last electricity bill (doc.bill). A v22
    // document has none: nothing to convert. Older builds open a v23 document
    // read-only.
    { from: 22, to: 23, run: (doc) => ({ ...doc, v: 23 }) }
];

// The v2 interface zone flags of `src`, put back on the same node as written.
function withLegacyZones(out, src) {
    const zones = new Map();
    (src && Array.isArray(src.interfaces) ? src.interfaces : []).forEach((i) => {
        if (i && typeof i === 'object' && typeof i.drawZone === 'boolean') zones.set(i.id, i.drawZone);
    });
    if (zones.size) (out.interfaces || []).forEach((i) => { if (zones.has(i.id)) i.drawZone = zones.get(i.id); });
    return out;
}

// doc -> { doc, from, newer }. The returned doc is at DOC_VERSION, or is the
// input untouched when it is newer than this build (or not a document at all).
function migrateDoc(doc) {
    if (!doc || typeof doc !== 'object') return { doc: { nodes: [], links: [] }, from: DOC_VERSION, newer: false };
    const from = docVersionOf(doc);
    if (from > DOC_VERSION) return { doc, from, newer: true };
    // A device or cable that is not an object is no device or cable: read
    // through the fields it would come back as an "Unnamed Node" at 200,200
    // with an id of its own, counted in the findings and the inventory.
    const isItem = (x) => x && typeof x === 'object' && !Array.isArray(x);
    const junk = (list) => Array.isArray(list) && !list.every(isItem);
    let out = doc, v = from;
    if (junk(doc.nodes) || junk(doc.links)) {
        out = { ...doc };
        if (junk(doc.nodes)) out.nodes = doc.nodes.filter(isItem);
        if (junk(doc.links)) out.links = doc.links.filter(isItem);
    }
    MIGRATIONS.forEach((m) => { if (m.from === v) { out = m.run(out); v = m.to; } });
    return { doc: out, from, newer: false };
}

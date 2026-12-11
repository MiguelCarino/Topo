// ---- Spreadsheets: the CSV / TSV round-trip (plan 3.5) ----
// A register is kept in spreadsheets as often as in Topo, and a site arrives
// as one (an inventory, a DHCP export, a patch list) more often than as a
// drawing. This is the way across, both ways, in the full editor's File menu.
//
// Export: seven sheets, each a UTF-8 CSV file with a byte-order mark (Excel
// reads a BOM-less UTF-8 file as the local code page, which turns "Cámara" and
// every Japanese name into mojibake), or the same rows as TSV on the clipboard
// to paste straight into an open sheet.
//
//   devices      one row per device: the NODE_FIELDS columns (js/model.js),
//                then one NIC (interface_id, interface, ip, mac) and where
//                it is patched (switch, port, and local_port, the device's
//                own end), so the common case, one address per device, is
//                one row. The NIC is the one the uplink is on, else the
//                first: a router's row is its LAN side. Where it sits is
//                five of the NODE_FIELDS columns: group (the group's path,
//                "Building A / Server room / Rack 3", not its id), rack_u,
//                rack_height, rack_face and rack_depth (full or half for
//                a device in a rack, blank elsewhere).
//   interfaces   one row per interface, keyed by the device's id AND the
//                interface's: interface ids repeat across devices (every PC
//                has an i1), so the interface id alone names nothing. With
//                the device's type, and a row with blank interface cells for
//                a device with none (a switch that is all faceplate), so the
//                sheet names every device on the map. A wired one's own
//                untagged VLAN and tagged VLANs (untagged_vlan, tagged_vlans;
//                blank on a wireless one). A wireless one's radio
//                follows (RADIO_CSV_PARTS, js/model.js): standard, bands,
//                and per band ch_2g/ch_5g/ch_6g, width_*, power_* and
//                ssids_* (the SSIDs it broadcasts there, by name; "none"
//                for none, blank for the default, every SSID on the band).
//   cables       one row per cable: both ends by id and by name, the port on
//                each as the map labels it ("3", "eth0"), the medium, an
//                association's ssid, band and signal (link.wifi; blank on a
//                cable), and the cable's own facts (CABLE_FIELDS: label,
//                length, colour, via).
//   ports        one row per faceplate port of every switch and access
//                point: the device, the port as the box names it
//                (node.portScheme: "Gi1/0/12"), its label, its untagged
//                VLAN, its tagged VLANs ("10,20,30-39" or "all") and its PoE
//                (af/at/bt3/bt4 or watts; node.portAttrs), and what is
//                plugged into it, for reading.
//                The patch list a technician walks the rack with.
//   subnets      one row per declared network (doc.networks, the Subnets
//                tab): its CIDR, name, VLAN, purpose, gateway, DNS, DHCP and
//                zone. A device inherits its gateway and DNS from here (R7),
//                so devices.csv leaves those cells blank on a device that
//                inherits them; without this sheet a site came back from a
//                spreadsheet with every network gone and every inheriting
//                device with no gateway or DNS at all.
//   wifi         one row per Wi-Fi network (doc.wifi): its id, SSID,
//                security, bands, subnet (by CIDR) and whether it is
//                hidden. Listed only once the document has one. Never a
//                passphrase: Topo keeps none (js/model.js "Wi-Fi").
//   groups       one row per group (doc.groups, the Groups tab), in tree
//                order: its id, name, kind, parent (by id) and, for a rack,
//                its height and width. devices.csv names a group by its path,
//                which is all a device needs; this sheet carries what the
//                path cannot (a group's kind, a rack's height, an empty one).
//   findings     the findings, as the panel and the report word them. Export
//                only: a finding is a conclusion, not a record.
//
// The headers are the schema's `csv` names, so a sheet exported here and
// imported again maps itself.
//
// Formula injection: a cell that starts with = + - @ (or a tab or a carriage
// return) is an instruction to a spreadsheet, not text, and a device name is
// whatever whoever typed it chose. Such a cell is written with a leading
// apostrophe, which every spreadsheet reads as "this is text" (OWASP's
// advice). A plain number is left alone: -40 is a coordinate, not a formula.
// Import takes the apostrophe off again, so the round-trip loses nothing; a
// value that really starts with an apostrophe and one of those characters gets
// a second one on the way out for the same reason.
//
// Import: a file, or rows pasted from a spreadsheet, in three steps.
//   1. Map the columns. Each column is matched to a field by its heading
//      (the schema's csv names and the usual spellings: "IP address",
//      "Hostname", "MAC address"…), or, with no heading row, by what its
//      values look like. Unmapped columns are ignored, as NetBox does: the
//      schema is the allowlist, and there is deliberately no free-form attrs
//      map to put the rest in (Review notes: it would carry any key into a
//      share link).
//   2. Each row is matched to a device by id, then asset tag (once that field
//      exists in NODE_FIELDS: the matcher is generated from it), then MAC,
//      then IP, then name, the first that finds exactly one device. A key
//      that finds two is a conflict, never a guess. Only mapped columns are
//      applied, and a blank cell leaves its field as it is (as in Paste a
//      column and the bulk panel: blank means "not saying", not "clear it").
//      A row that matches nothing becomes a new device, cabled to switch:port
//      when the sheet has those columns, and the new devices are laid out
//      among themselves, under the switch they hang off (a Tidy of the new
//      devices only: nothing already drawn moves). Rows of interfaces.csv
//      with the same unknown device id are one new device with several
//      interfaces.
//   3. Review: every row as added, changed, unchanged or conflict, with what
//      it changes and why a conflict is one, and the findings delta from the
//      pure engine on a scratch copy, as the bulk panel's preview has it.
//      Apply writes it as one transaction (batch: one undo step, one save,
//      one redraw), and every record it touched or made is read back through
//      the document's normalizer (readFields over NODE_FIELDS / LINK_FIELDS,
//      what replaceDocument and undo read through), so nothing the importer
//      wrote can be a shape a loaded document could not be.
//
// A row is applied whole or not at all: a value the schema refuses, a match
// that is ambiguous, a port already taken or a field another row sets
// differently makes the row a conflict, and nothing of it is written. What a
// row asks for that import does not do (moving a cable that is already
// plugged in elsewhere, NAT on a host) is said on the row and left as it is,
// and the rest of the row still applies.
//
// A device row's group column is a path (or a name one group has). A path
// the map lacks is not made on the quiet: the review lists the groups the
// sheet names that are missing and offers to make them (a tick, off until
// ticked), and until then those rows apply without their group. A row's
// rack_u, rack_height, rack_face and rack_depth apply only in a rack.
//
// A sheet is groups (groups.csv) when a heading names a group_id column,
// every column then against the group's fields (its "name" and "kind" are
// the group's). A group row is found by its id, then by its name inside its
// parent; an unknown one is a new group. Its parent is a group id (on the map
// or in the sheet) or a path on the map. A row that would make a group its
// own ancestor is a conflict.
//
// A sheet is devices (devices.csv, interfaces.csv, an inventory), cables
// (cables.csv, a patch list), ports (ports.csv) or subnets (subnets.csv): a
// heading row naming a network_id or a cidr column is read as subnets, every
// column against the network's fields (its "name" is the network's, not a
// device's). A subnet row is found by its id, then by its CIDR; an unknown
// one is a new network. Its CIDR is what it is found by, never rewritten:
// moving a network is Renumber, in the Subnets tab, which carries every
// member with it. Otherwise: mapping a cable_id,
// from_device or to_device column makes it cables, and a port label or access
// VLAN column makes it ports. A port row names its device (id, else name) and
// the port (as the box names it, or its number), and sets the label and the
// VLAN, blank leaving either as it is; it never cables anything. A cable row is matched by its id, then by its two
// ends; an unmatched one is a new cable between two devices already on the
// map; a matched one can change its medium and attachment. A port it names
// on a device without a faceplate that the device lacks is a NIC it gains.
//
// The round trip: devices.csv and interfaces.csv (in either order) and then
// cables.csv, imported into a blank map, rebuild it with every cable on the
// same ports, and subnets.csv, before them or after, gives back the networks
// and so every inherited gateway and DNS (tests/suites/csv.js runs it over
// every template). cables.csv joins devices already on the map, so it comes
// after one of the other two.
//
// A sheet is Wi-Fi networks (wifi.csv) when a heading names a wifi_id
// column, or an SSID column beside a security one (a controller's export).
// A row is found by its id, then by its SSID; an unknown one is a new
// network. Its subnet is a CIDR the map has declared. interfaces.csv and
// cables.csv name networks by SSID (or id), which must be on the map when
// they are read, so the order is subnets.csv, wifi.csv, then the rest
// (tests/suites/wificsv.js). An SSID, band or signal column is a cable
// sheet's only beside a cable's own columns: an inventory's SSID column
// leaves it a sheet of devices.
//
// The same box also takes an ARP table or a DHCP lease list pasted as it was
// printed, read by one tolerant extractor into rows of address, MAC and name
// ("Paste anything", below the plan's writer), into the same review.
//
// Nothing leaves the page: the file is read with FileReader, the export is a
// Blob download, and the clipboard is written only on a click.
//
// The full editor's, like the table and the bulk panel: technical vocabulary
// (IP / CIDR, MAC, Gateway, the csv names) stays English, as the comment in
// applyProfile (js/app.js) explains; plain words and sentences are translated
// (MESSAGES, js/i18n.js). A reduced view has no Export menu entry for it.
//
// Load order: ... bulk -> add -> csv -> app

// ============================================================================
// Encoding and parsing (pure)
// ============================================================================
const CSV_BOM = '﻿';
const CSV_TRIGGER_RE = /^[=+\-@\t\r]/;
const CSV_GUARDED_RE = /^'[=+\-@\t\r]/;
const CSV_NUMBER_RE = /^-?\d+(\.\d+)?$/;
const CSV_REVIEW_MAX = 500;   // rows the review lists; Apply writes every row (csvApplyDialog re-plans the whole sheet)

// The formula guard: see the header.
function csvGuard(value) {
    const s = value == null ? '' : String(value);
    if (CSV_GUARDED_RE.test(s)) return `'${s}`;
    return CSV_TRIGGER_RE.test(s) && !CSV_NUMBER_RE.test(s) ? `'${s}` : s;
}
// One apostrophe off, when what follows is a trigger or a guarded one.
const csvUnguard = (s) => (/^'(?='?[=+\-@\t\r])/.test(s) ? s.slice(1) : s);

// RFC 4180: quoted when it holds the separator, a quote or a line break, and
// a quote inside is doubled. Spreadsheets parse TSV the same way, so a note
// with a line break survives a paste as one cell.
function csvCell(value, sep) {
    const s = csvGuard(value);
    return s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csvText(sheet, sep = ',') {
    const eol = sep === ',' ? '\r\n' : '\n';
    return [sheet.headers, ...sheet.rows].map((r) => r.map((c) => csvCell(c, sep)).join(sep)).join(eol) + eol;
}

// The separator of a pasted or opened sheet, from its first line: a tab when
// there is one (a spreadsheet's copy), a semicolon when there are more of
// those than commas (Excel's CSV wherever the comma is the decimal mark),
// else a comma.
function csvSniff(text) {
    const first = text.split(/\r\n|\n|\r/, 1)[0] || '';
    if (first.includes('\t')) return '\t';
    const count = (ch) => first.split(ch).length - 1;
    return count(';') > count(',') ? ';' : ',';
}

// -> { sep, rows: [[cell]] }. Quotes as RFC 4180 has them; a BOM is dropped;
// rows with nothing in them are left out; ragged rows are padded on reading.
function csvParse(text) {
    let s = String(text == null ? '' : text);
    if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
    const sep = csvSniff(s);
    const rows = [];
    let row = [], cell = '', quoted = false, i = 0;
    const endCell = () => { row.push(cell); cell = ''; };
    const endRow = () => { endCell(); rows.push(row); row = []; };
    while (i < s.length) {
        const ch = s[i];
        if (quoted) {
            if (ch === '"') {
                if (s[i + 1] === '"') { cell += '"'; i += 2; continue; }
                quoted = false; i++; continue;
            }
            cell += ch; i++; continue;
        }
        if (ch === '"' && cell === '') { quoted = true; i++; continue; }
        if (ch === sep) { endCell(); i++; continue; }
        if (ch === '\r' || ch === '\n') { endRow(); i += ch === '\r' && s[i + 1] === '\n' ? 2 : 1; continue; }
        cell += ch; i++;
    }
    if (cell !== '' || row.length) endRow();
    return { sep, rows: rows.filter((r) => r.some((c) => c.trim() !== '')).map((r) => r.map(csvUnguard)) };
}

// ============================================================================
// Export (pure: the sheets as { headers, rows })
// ============================================================================
// A schema value as a cell. Booleans are true/false (any spreadsheet, any
// language, reads them back); an unset count is blank.
function csvValue(field, v) {
    // A field whose value is not one cell of text (the port naming scheme)
    // says how it is written as one.
    if (field.toText) return field.toText(v);
    if (field.kind === 'bool' || field.kind === 'flag') return v ? 'true' : 'false';
    if (field.kind === 'tristate') return typeof v === 'boolean' ? String(v) : '';
    if (v == null) return '';
    return String(v);
}
// rack_depth says both answers, so a sheet reads the same either way round:
// full (the default, not stored) or half for a device in a rack, and half
// for one that kept the field out of a rack (a finding); blank elsewhere.
const csvRackDepth = (node) => (node.rackDepth === 'half' ? 'half' : rackOfNode(node) ? 'full' : '');
// ports_face likewise: the face it is, its own or its type's, for a device
// with a box in a rack, and its own (a face that differs from its type's) for
// one elsewhere; blank for a device that has said nothing out of a rack and
// for a VM or a container, which has no ports of its own. Read back, a face
// that is the type's own is not stored (asPortsFace, js/model.js).
const csvPortsFace = (node) => (isVirtualType(node.type) ? '' : node.portsFace ? node.portsFace : rackOfNode(node) ? portsFaceOf(node) : '');
// The device columns: every NODE_FIELDS row with a csv name, in table order.
// interfaces is a list, not a cell; it is the interfaces sheet.
const csvNodeFields = () => NODE_FIELDS.filter((f) => f.csv && f.key !== 'interfaces');
const csvIfaceField = (key) => IFACE_FIELDS.find((f) => f.key === key);

// Where a device is patched (uplinkOf, js/model.js): its cable onto the
// lowest-named switch or AP, then the lowest port there, the same choice the
// bulk panel's "by switch port" order makes (patchPoint, js/bulk.js).
// own is the device's end of that cable (an interface id), so a sheet can say
// which of its NICs the cable is on: a router's LAN cable is on eth1, and a
// row that left that to the binder put it on whatever NIC was free (the WAN).
// forSheet: the devices sheet's own uplink, which passes over a cable with no
// port picked at the switch (the rack view's "no port" spot, "Round 5"). Its
// port cell was "—", which the import refused as a port the switch does not
// have, so the device's whole row was lost; written blank, the import's
// binder would pick a port nobody patched. The cables sheet carries that
// cable whole, its blank port read back as no port, so the patch schedule
// round-trips (tests/suites/rackschedule.js). A radio's association has no
// port at the AP by nature and stays an uplink.
function csvUplink(node, forSheet = false) {
    const up = uplinkOf(node, { skipNoPort: forSheet });
    return up ? { peer: up.peer, port: up.label, own: up.own } : null;
}

function csvDevicesSheet() {
    const fields = csvNodeFields();
    // The network's own columns last, by name, in the order they were made:
    // whatever order the table shows them in (a view), the sheet keeps one.
    const custom = state.columns || [];
    const headers = fields.map((f) => f.csv).concat(['interface_id', 'interface', 'ip', 'mac', 'switch', 'port', 'local_port'], custom.map((c) => c.name));
    const rows = state.nodes.map((node) => {
        const up = csvUplink(node, true);
        // The NIC the uplink is on, else the first: one row is one NIC and
        // where it is plugged in. A switch's own end is a faceplate port, not
        // a NIC, so its row keeps its first interface (a management VLAN).
        const list = node.interfaces || [];
        const nic = (up && up.own && list.find((i) => i.id === up.own)) || list[0] || null;
        // NAT means something only on a routing device (the sidebar, the
        // table and the bulk panel all say so); elsewhere the cell is blank.
        // Port names likewise only on a switch or an AP: one retyped to a PC
        // keeps its scheme in memory, but the file and the sealed link leave
        // it out (the schema's write), and a sheet that kept it would not
        // read back ("Only a switch or an access point has numbered ports").
        // PoE likewise: a budget only on a switch or an AP, a draw on
        // anything but a cloud, a VM or a container (the schema's write).
        const cells = fields.map((f) => ((f.key === 'nat' && !isRoutingDevice(node.type)) || (f.key === 'portScheme' && !hasPortGrid(node))
            || (f.key === 'poeBudget' && !hasPortGrid(node)) || (f.key === 'poeDraw' && !canDrawPoe(node.type))
            || ((f.key === 'powerW' || f.key === 'powerHours') && !canHoldPower(node)) ? ''
            : f.key === 'rackDepth' ? csvRackDepth(node) : f.key === 'portsFace' ? csvPortsFace(node) : csvValue(f, node[f.key])));
        return cells.concat([nic ? nic.id : '', nic ? nic.name || '' : '', nic ? nic.ip || '' : '', nic && !isBlank(nic.mac) ? fmtColonSafe(nic.mac) : '',
            up ? up.peer.name || up.peer.id : '', up ? up.port : '', up && up.own ? ifaceLabel(node, up.own) : ''], custom.map((c) => customText(c, customValueOf(node, c.id))));
    });
    return { name: 'devices', headers, rows };
}

// A device with no interface of its own (a switch that is all faceplate) is
// a row too, with the interface cells blank: interfaces.csv alone then names
// every device, and its type, so cables.csv after it has both ends of every
// cable and a switch is a switch (with a port grid), not a custom box.
// A radio is RADIO_CSV_PARTS (js/model.js) after the interface's own
// columns: standard, bands, then per band its channel, width, power and the
// SSIDs it broadcasts, blank where the radio says nothing (and on a wired
// interface, which has none).
function csvInterfacesSheet() {
    const keys = ['id', 'name', 'ip', 'mac', 'wireless', 'bond', 'vlan', 'tagged'];
    const headers = ['device_id', 'device', 'type'].concat(keys.map((k) => csvIfaceField(k).csv), RADIO_CSV_PARTS.map((p) => p.csv));
    const rows = [];
    state.nodes.forEach((node) => {
        const head = [node.id, node.name || '', node.type || ''];
        const list = node.interfaces || [];
        if (!list.length) { rows.push(head.concat(keys.map(() => ''), RADIO_CSV_PARTS.map(() => ''))); return; }
        list.forEach((iface) => {
            const radio = ifaceIsWireless(iface) ? radioOf(iface) : null;
            rows.push(head.concat(keys.map((k) => {
                if (k === 'mac') return isBlank(iface.mac) ? '' : fmtColonSafe(iface.mac);
                // A wired interface's VLANs only, as the file writes them.
                if (k === 'vlan' || k === 'tagged') { const f = csvIfaceField(k); const w = f.write(iface[k], iface); return w === undefined ? '' : String(w); }
                return csvValue(csvIfaceField(k), iface[k]);
            }), RADIO_CSV_PARTS.map((p) => csvRadioCell(radioPartValue(radio, p.part), p))));
        });
    });
    return { name: 'interfaces', headers, rows };
}
// A Wi-Fi network as a cell: its SSID, or its id when the SSID would read
// back as something else (the import reads either), so the cell always
// names this one network. The id when another network shares the SSID,
// when the SSID is another network's id (ids are matched first), when it
// holds the list separator ';' or is the "none" token of an SSID list
// (CSV_SSID_NONE), or has spaces at either end (cells are trimmed).
const CSV_SSID_NONE = /^\s*(none|-|—)\s*$/i;
function csvWifiRef(id) {
    const w = wifiById(id);
    if (!w) return '';
    const s = w.ssid;
    const plain = s && s === s.trim() && !s.includes(';') && !CSV_SSID_NONE.test(s)
        && state.wifi.filter((x) => x.ssid === s).length === 1 && !state.wifi.some((x) => x.id === s && x !== w);
    return plain ? s : w.id;
}
// One radio part as a cell. A band's SSID list is names, "none" for a band
// that broadcasts none; the rest are their values.
function csvRadioCell(v, p) {
    if (v === undefined || v === null) return '';
    if (p.attr === 'ssids') return v.length ? v.map(csvWifiRef).filter(Boolean).join('; ') : 'none';
    return String(v);
}

function csvCablesSheet() {
    const name = (id) => { const n = getNode(id); return n ? n.name || n.id : ''; };
    const port = (id, ifaceId) => { const n = getNode(id); return n && ifaceId ? ifaceLabel(n, ifaceId) : ''; };
    // An association's SSID, band and signal (link.wifi) come before the
    // cable's own facts: what the link is, then what is written on the cable.
    // As stored, not as inferred: a band nobody picked is blank, and comes
    // back as the default it was.
    // way_out (v21): primary or backup, on a line out to the internet.
    const headers = ['cable_id', 'from_device', 'from_name', 'from_port', 'to_device', 'to_name', 'to_port', 'medium', 'attachment']
        .concat(CSV_LINK_WIFI.map((w) => w.csv), CABLE_FIELDS.map((f) => f.csv), ['cable_provider', 'way_out']);
    const rows = state.links.filter((l) => getNode(l.source) && getNode(l.target)).map((l) => [
        l.id, l.source, name(l.source), port(l.source, l.sourceIface), l.target, name(l.target), port(l.target, l.targetIface),
        l.medium || '', l.attachment || ''].concat(
        CSV_LINK_WIFI.map((w) => { const v = linkWifiOf(l, w.key); return v === undefined ? '' : w.key === 'ssid' ? csvWifiRef(v) : String(v); }),
        CABLE_FIELDS.map((f) => cableOf(l, f.key)), [providerRefsText(l.providers), l.uplink || '']));
    return { name: 'cables', headers, rows };
}
// The three facts of link.wifi, under the names cables.csv gives them.
const CSV_LINK_WIFI = [
    { key: 'ssid', csv: 'ssid', label: 'SSID' },
    { key: 'band', csv: 'band', label: 'Band' },
    { key: 'signal', csv: 'signal', label: 'Signal (dBm)' }
];

// In the order the report lists them: critical first, then as the checks ran;
// the open ones, then those accepted with a reason, which the last column
// gives (empty on an open finding).
function csvFindingsSheet() {
    const order = (a, b) => (a.f.level === b.f.level ? a.seq - b.seq : (a.f.level === 'bad' ? -1 : 1));
    const all = topologyFindings().map((f, seq) => ({ f, seq }));
    const list = all.filter(({ f }) => !f.accepted).sort(order).concat(all.filter(({ f }) => f.accepted).sort(order));
    return { name: 'findings', headers: ['severity', 'subject', 'check', 'finding', 'accepted'],
        rows: list.map(({ f }) => [t(SEVERITY_NAMES[f.level] || f.level), f.subject || '', f.check || '', sentenceCase(f.detail || ''), f.accepted ? f.accepted.reason : '']) };
}

// Every faceplate port, free ones too: a free port with a label is the jack
// the next device goes in, and a free port with none is a free port, which
// is what the sheet is often wanted for. connected_device and
// connected_port are for reading; import ignores them (it never cables
// from this sheet), so their headings are not the ones the cabling columns
// answer to.
function csvPortsSheet() {
    const rows = [];
    state.nodes.filter(hasPortGrid).forEach((node) => {
        faceplatePortIds(node).forEach((id) => {
            const a = portAttrOf(node, id);
            const link = linkOnIface(node.id, id);
            const peerId = link ? (link.source === node.id ? link.target : link.source) : null;
            const peer = peerId ? getNode(peerId) : null;
            rows.push([node.id, node.name || '', ifaceLabel(node, id), a.label, a.vlan === null ? '' : String(a.vlan),
                a.tagged === null ? '' : a.tagged, a.poe === null ? '' : String(a.poe),
                peer ? peer.name || peer.id : '', peer ? ifaceLabel(peer, ifaceIdOn(link, peerId)) : '']);
        });
    });
    return { name: 'ports', headers: ['device_id', 'device', 'port', 'port_label', 'port_vlan', 'port_tagged', 'port_poe', 'connected_device', 'connected_port'], rows };
}

// The declared networks, in the Subnets tab's order (numeric, IPv4 first):
// every NETWORK_FIELDS column, under its csv name.
function csvSubnetsSheet() {
    const nets = state.networks.slice().sort((a, b) => compareCidr(a.cidr, b.cidr));
    return { name: 'subnets', headers: NETWORK_FIELDS.map((f) => f.csv),
        rows: nets.map((net) => NETWORK_FIELDS.map((f) => csvValue(f, net[f.key]))) };
}

// The groups, in the Groups tab's order (groupTree: every parent ahead of
// what is inside it, so the sheet imports top down): every GROUP_FIELDS
// column, under its csv name. A rack's size only on a rack: its height,
// width, depth in mm (blank when none was given) and numbering, which says
// "bottom" for the default rather than nothing, so the column reads.
function csvGroupsSheet() {
    return { name: 'groups', headers: GROUP_FIELDS.map((f) => f.csv),
        rows: groupTree().map(({ group: g }) => GROUP_FIELDS.map((f) => {
            const v = f.key === 'numbering' && isRackGroup(g) ? (rackTopDown(g) ? 'top' : 'bottom')
                : f.write ? f.write(g[f.key], g) : g[f.key];
            return csvValue(f, v === undefined ? '' : v);
        })) };
}

// The Wi-Fi networks, in the document's order: every WIFI_FIELDS column,
// under its csv name. The subnet is its CIDR (an id means nothing in a
// sheet), the bands every band it is on, its own or the default.
function csvWifiSheet() {
    return { name: 'wifi', headers: WIFI_FIELDS.map((f) => f.csv),
        rows: (state.wifi || []).map((w) => WIFI_FIELDS.map((f) => {
            if (f.key === 'bands') return wifiBandsOf(w).join(' ');
            if (f.key === 'network') { const net = networkById(w.network); return net ? net.cidr : ''; }
            return csvValue(f, w[f.key]);
        })) };
}

// The providers (js/model.js "Providers"), in the document's order: every
// PROVIDER_FIELDS column under its csv name, the service as its key.
function csvProvidersSheet() {
    return { name: 'providers', headers: PROVIDER_FIELDS.map((f) => f.csv),
        rows: (state.providers || []).map((p) => PROVIDER_FIELDS.map((f) => csvValue(f, p[f.key]))) };
}

// The watched addresses (v20, js/model.js "Watched addresses"), in the
// document's order: every WATCH_FIELDS column but the checks (as a device's,
// they are what the monitors ask, not the register's facts, D229); its group
// by path, the device it is reached through by name (its id when two share
// the name), raise_issue true or false.
const CSV_WATCH_COLS = WATCH_FIELDS.filter((f) => f.csv);
function csvWatchCell(f, w) {
    if (f.key === 'group') { const g = w.group ? groupById(w.group) : null; return g ? groupPath(g) : ''; }
    if (f.key === 'via') {
        const n = w.via ? getNode(w.via) : null;
        if (!n) return '';
        return state.nodes.filter((x) => csvLower(x.name) === csvLower(n.name)).length > 1 ? n.id : (n.name || n.id);
    }
    if (f.key === 'outage') return watchRecordsOnly(w) ? 'false' : 'true';
    return csvValue(f, w[f.key]);
}
// The address lists (v21, js/model.js "Address lists"), in the document's
// order: every LIST_FIELDS key under its csv name. The addresses and the two
// rules are "; " between entries; a rule names the other list by its name,
// or by its id when two lists share that name or the name holds a ";".
const CSV_LIST_COLS = LIST_FIELDS.filter((f) => f.csv);
function csvListRefText(id) {
    const l = listById(id);
    if (!l) return String(id);
    const twins = (state.lists || []).filter((x) => csvLower(x.name) === csvLower(l.name)).length;
    return twins > 1 || /;/.test(l.name) || listById(l.name) ? l.id : l.name;
}
function csvListCell(f, l) {
    const v = l[f.key];
    if (f.key === 'members') return (v || []).join('; ');
    if (f.key === 'blocked' || f.key === 'allowed') return (v || []).map(csvListRefText).join('; ');
    return v == null ? '' : String(v);
}
function csvListsSheet() {
    return { name: 'lists', headers: CSV_LIST_COLS.map((f) => f.csv),
        rows: (state.lists || []).map((l) => CSV_LIST_COLS.map((f) => csvListCell(f, l))) };
}
function csvWatchSheet() {
    return { name: 'watched', headers: CSV_WATCH_COLS.map((f) => f.csv),
        rows: (state.watch || []).map((w) => CSV_WATCH_COLS.map((f) => csvWatchCell(f, w))) };
}

// ---- Saved searches (doc.searches, SEARCH_FIELDS in js/model.js) ----
// A saved search's column, as a cell of searches.csv names it, and back.
// Topo's own columns go by their key; a custom one by its name, unless the
// name holds the separator (';') or would read back as another column (a
// file's custom column named 'serial'), when it goes by its key, x:<id>.
// Read back, a token is, in this order: one of Topo's keys as written, a
// custom column's key, a custom column's name in any case, one of Topo's
// keys in any case, or a Devices table heading in English or the page's
// language. allow: keys taken as they are even though this build draws no
// such column (the ones the search being updated already keeps), so a sheet
// exported and imported back changes nothing. -> the key, or null.
function csvSearchColumnKey(token, allow) {
    const v = String(token == null ? '' : token).trim();
    if (!v) return null;
    const cols = state.columns || [];
    const own = TV_COLS.devices.find((c) => c.key === v);
    if (own) return own.key;
    if (/^x:/.test(v) && cols.some((c) => `x:${c.id}` === v)) return v;
    const low = v.toLowerCase();
    const custom = cols.find((c) => String(c.name).toLowerCase() === low);
    if (custom) return `x:${custom.id}`;
    const byKey = TV_COLS.devices.find((c) => c.key.toLowerCase() === low);
    if (byKey) return byKey.key;
    const byLabel = TV_COLS.devices.find((c) => c.label && (c.label.toLowerCase() === low || tvLabel(c).toLowerCase() === low));
    if (byLabel) return byLabel.key;
    return allow && allow.has(v) ? v : null;
}
function csvSearchToken(key) {
    const m = /^x:(.+)$/.exec(String(key || ''));
    const def = m && (state.columns || []).find((c) => c.id === m[1]);
    if (def && !String(def.name).includes(';') && csvSearchColumnKey(def.name) === key) return def.name;
    return key;
}
// A column key as the review shows it: its heading, or the key itself.
function csvSearchColumnLabel(key) {
    const col = typeof tvDeviceColumn === 'function' ? tvDeviceColumn(key) : null;
    if (!col) return String(key);
    return col.custom ? ((customColumnById(col.custom) || {}).name || key) : tvLabel(col);
}
// One row per saved search, in the document's order: the columns as tokens
// joined by '; ' (blank: as the Devices table shows them), the sort as a
// token (blank: as listed), descending only beside a sort, and yes/no.
function csvSearchesSheet() {
    return { name: 'searches', headers: SEARCH_FIELDS.map((f) => f.csv),
        rows: (state.searches || []).map((s) => SEARCH_FIELDS.map((f) => {
            if (f.key === 'columns') return (s.columns || []).map(csvSearchToken).join('; ');
            if (f.key === 'sort') return s.sort ? csvSearchToken(s.sort) : '';
            if (f.key === 'desc') return s.sort ? (s.desc ? 'yes' : 'no') : '';
            if (f.key === 'print') return s.print ? 'yes' : 'no';
            return csvValue(f, s[f.key]);
        })) };
}

// shown: whether the export lists the sheet at all. The Wi-Fi sheet only
// once there is Wi-Fi to put in it, so a wired site's list stays as it was.
const CSV_SHEETS = [
    { key: 'devices', label: 'Devices', plain: true, build: csvDevicesSheet },
    { key: 'interfaces', label: 'Interfaces', build: csvInterfacesSheet },
    { key: 'cables', label: 'Cables', plain: true, build: csvCablesSheet },
    { key: 'ports', label: 'Ports', build: csvPortsSheet },
    { key: 'subnets', label: 'Subnets', build: csvSubnetsSheet },
    { key: 'wifi', label: 'Wi-Fi', build: csvWifiSheet, shown: () => (state.wifi || []).length > 0 },
    { key: 'groups', label: 'Groups', plain: true, build: csvGroupsSheet },
    // Only once there is a provider, as the Wi-Fi sheet.
    { key: 'providers', label: 'Providers', plain: true, build: csvProvidersSheet, shown: () => (state.providers || []).length > 0 },
    // Only once there is a watched address (v20), likewise.
    { key: 'watched', label: 'Watched addresses', plain: true, build: csvWatchSheet, shown: () => (state.watch || []).length > 0 },
    // Only once there is an address list (v21), likewise.
    { key: 'lists', label: 'Address lists', plain: true, build: csvListsSheet, shown: () => (state.lists || []).length > 0 },
    // Only once there is a saved search, likewise.
    { key: 'searches', label: 'Saved searches', plain: true, build: csvSearchesSheet, shown: () => (state.searches || []).length > 0 },
    { key: 'findings', label: 'Findings', plain: true, build: csvFindingsSheet }
];
const csvSheetLabel = (s) => (s.plain ? t(s.label) : s.label);

function downloadCsv(key) {
    const sheet = CSV_SHEETS.find((s) => s.key === key);
    if (!sheet) return;
    saveBlob(new Blob([CSV_BOM + csvText(sheet.build(), ',')], { type: 'text/csv;charset=utf-8' }), `${docFileStem(key)}.csv`);
}

async function copyTsv(key) {
    const sheet = CSV_SHEETS.find((s) => s.key === key);
    if (!sheet) return false;
    const text = csvText(sheet.build(), '\t');
    let done = false;
    try { await navigator.clipboard.writeText(text); done = true; } catch (e) { /* the fallback below */ }
    if (!done) {
        // A browser that refuses the async clipboard (an http page, an old
        // WebKit) still copies a selected textarea on a click.
        const ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try { done = document.execCommand('copy'); } catch (e) { done = false; }
        ta.remove();
    }
    const rows = done ? sheet.build().rows.length : 0;
    showToast(done ? t(rows === 1 ? 'Copied {n} row as TSV. Paste it into a sheet.' : 'Copied {n} rows as TSV. Paste them into a sheet.', { n: rows })
        : t('Could not copy to the clipboard.'), done ? 'ok' : 'err');
    return done;
}

// ============================================================================
// Import: the fields a column can be mapped to
// ============================================================================
// Generated from the schema: every NODE_FIELDS / IFACE_FIELDS / LINK_FIELDS row
// with a csv name is a target, under its csv name, its label and the usual
// spellings of it. A field added to the schema with a csv name can be imported
// with nothing else to write; the aliases are only extra spellings.
//   group  'device' | 'iface' | 'cabling' | 'cable': which records it writes,
//          and which kind of sheet it makes (see csvSheetKind).
//   parse  (text) -> { value } | { error } | { needsPrefix }
const csvNorm = (s) => String(s || '').trim().toLowerCase().replace(/[\s_\-./]+/g, ' ').trim();
const CSV_ALIASES = {
    id: ['device id', 'node id', 'device_id'],
    name: ['device', 'device name', 'hostname', 'host name', 'host', 'nombre', 'nome', 'имя', '名前', 'ホスト名'],
    type: ['kind', 'role', 'device type', 'tipo', 'тип', '種類'],
    gw: ['gw', 'default gateway', 'puerta de enlace'],
    dns: ['dns server', 'dns servers', 'nameserver', 'resolver'],
    // Vendor and model (document v16). "Model" and "modelo" were the old
    // field's; a column so headed is the model now.
    vendor: ['manufacturer', 'make', 'brand', 'maker', 'mfr', 'fabricante', 'marca', 'производитель', 'メーカー', '製造元'],
    model: ['model', 'modelo', 'model name', 'model number', 'product', 'модель', 'モデル', '型番', '機種'],
    // "Model / firmware" is the old label (csvNorm: "model firmware"), so a
    // sheet written by an older build still lands here.
    os: ['firmware', 'os firmware', 'model firmware', 'firmware version', 'fw', 'os version', 'software version', 'operating system',
        'sistema operativo', 'прошивка', 'ファームウェア'],
    ports: ['ports', 'allowed ports', 'open ports', 'services'],
    notes: ['note', 'comment', 'comments', 'description', 'notas', 'observaciones', 'заметки', 'メモ'],
    portCount: ['port count', 'ports count'],
    portScheme: ['first port', 'port 1', 'port naming', 'port scheme', 'port names'],
    // A port's own facts (node.portAttrs): ports.csv.
    // Not a bare "vlan" or "jack": an inventory with a VLAN column (the
    // device's network) would turn into a sheet of ports and be refused.
    'pt:label': ['port label', 'port description', 'etiqueta del puerto'],
    'pt:vlan': ['port vlan', 'access vlan', 'port access vlan', 'port untagged vlan', 'port native vlan'],
    // Its tagged VLANs and its PoE (document v16). Not a bare "poe" either:
    // an asset inventory's PoE column (or devices.csv's poe_draw) is a
    // device's, and would make the sheet one of ports.
    'pt:tagged': ['port tagged', 'port tagged vlans', 'port trunk vlans', 'port allowed vlans'],
    'pt:poe': ['port poe', 'poe class', 'port power'],
    // A switch's PoE budget and a device's draw (devices.csv, document v16).
    poeBudget: ['poe budget', 'poe budget w', 'poe power budget'],
    // Only headings that say PoE: an inventory's "Power draw" is the mains
    // supply's, and would refuse a 450 W server or mark a PC PoE-powered.
    poeDraw: ['poe draw', 'poe draw w'],
    // That one is the declared average power (document v23, energy use). Not
    // a bare "power" or "port power": the first says nothing of what, the
    // second is a port's PoE.
    powerW: ['power draw', 'power draw w', 'average power', 'average power w', 'consumption w', 'power w', 'consumo w', 'consumo (w)', 'potencia', 'potência'],
    powerHours: ['hours per day', 'hours on', 'hours a day', 'horas al día', 'horas por día', 'horas por dia'],
    // The Asset group (js/assets.js).
    serial: ['serial', 'serial no', 'serial number', 's n', 'sn', 'número de serie', 'numero de serie', 'número de série', 'серийный номер', 'シリアル番号'],
    assetTag: ['asset', 'asset id', 'asset tag', 'asset number', 'tag', 'inventory number', 'etiqueta', 'patrimonio', 'patrimônio', 'инвентарный номер', '資産番号'],
    location: ['room', 'rack', 'site location', 'ubicación', 'ubicacion', 'localização', 'местоположение', '場所', '設置場所'],
    status: ['state', 'lifecycle', 'estado', 'situação', 'статус', 'ステータス'],
    // Age and upkeep (js/model.js): when it went in, when it was last seen to.
    inService: ['in service', 'in service since', 'in use since', 'installed', 'install date', 'installation date', 'date installed',
        'purchase date', 'purchased', 'date purchased', 'bought', 'acquired', 'acquisition date', 'commissioned', 'deployed',
        'fecha de compra', 'fecha de instalación', 'fecha de instalacion', 'en servicio desde', 'data de compra', 'data de instalação',
        'em serviço desde', 'дата покупки', 'дата установки', 'в эксплуатации с', '購入日', '導入日', '設置日'],
    serviced: ['last service', 'last serviced', 'serviced', 'last maintenance', 'maintenance date', 'last maintained', 'last checked',
        'último mantenimiento', 'ultimo mantenimiento', 'último servicio', 'última manutenção', 'ultima manutencao',
        'последнее обслуживание', '最終保守日', '最終点検日'],
    serviceEvery: ['service every', 'service interval', 'maintenance interval', 'service months', 'interval months',
        'mantenimiento cada', 'intervalo de mantenimiento', 'manutenção a cada', 'intervalo de manutenção',
        'интервал обслуживания', '保守間隔', '点検間隔'],
    lifeYears: ['expected life', 'life expectancy', 'lifespan', 'useful life', 'life years', 'vida útil', 'vida util',
        'срок службы', '耐用年数'],
    // Groups (js/groups.js): where it sits, as a path, and its place in a rack.
    group: ['group path', 'grupo', 'группа', 'グループ'],
    rackU: ['rack u', 'u', 'rack unit', 'u position'],
    rackHeight: ['rack height', 'height u', 'units', 'u height'],
    rackFace: ['rack face', 'face', 'rack side', 'mounted on'],
    rackDepth: ['rack depth', 'depth', 'full depth', 'half depth', 'mount depth'],
    // Which side of the device its ports are on. Not a bare "ports": that
    // is the allowed ports (above).
    portsFace: ['ports face', 'port face', 'ports side', 'port side', 'ports on'],
    // What a VM or a container runs on (js/model.js "Hosts"). Not a bare
    // "host": that is the hostname (name, above).
    host: ['runs on', 'host device', 'vm host', 'hypervisor', 'hosted on', 'running on'],
    // A group's own (groups.csv). Guessed only in a sheet of groups.
    'grp:id': ['group id'],
    'grp:name': ['group', 'group name', 'nombre', 'nome', 'имя', '名前'],
    'grp:kind': ['type', 'tipo', 'тип', '種類'],
    'grp:parent': ['inside', 'parent group', 'parent id', 'in'],
    'grp:uHeight': ['height', 'height u', 'rack height', 'units'],
    'grp:width': ['rack width'],
    'grp:depthMm': ['depth', 'rack depth', 'depth (mm)', 'depth in mm'],
    'grp:numbering': ['unit numbering', 'u numbering', 'numbered'],
    'grp:powerW': ['power draw', 'power draw w', 'average power', 'average power w', 'consumption w', 'power w'],
    'grp:powerHours': ['hours per day', 'hours on', 'hours a day'],
    'lk:cable.label': ['label', 'cable label', 'cable id label', 'etiqueta del cable'],
    'lk:cable.length': ['length', 'cable length', 'longitud'],
    'lk:cable.color': ['color', 'colour', 'cable color', 'cable colour'],
    'lk:cable.via': ['via', 'patch', 'patch panel', 'path', 'run'],
    'if:name': ['iface', 'nic', 'interface name'],
    'if:ip': ['ip address', 'ipv4', 'ipv4 address', 'address', 'ip cidr', 'ip_address', 'dirección ip', 'endereço ip', 'ip адрес', 'ipアドレス'],
    'if:mac': ['mac address', 'hw address', 'hwaddr', 'hardware address', 'physical address', 'dirección mac', 'endereço mac'],
    // A wired interface's own VLANs (interfaces.csv, document v16). Not a
    // bare "vlan": an inventory's VLAN column is the device's network, which
    // its address already says, and is left unmapped as before.
    'if:vlan': ['untagged vlan', 'native vlan', 'interface vlan', 'nic vlan'],
    // On a sheet that names ports and nothing of an interface's, these are
    // the port's (csvPortShapedVlans): a switch's "Native VLAN" / "Tagged
    // VLANs" export is a sheet of ports.
    'if:tagged': ['tagged vlans', 'trunk vlans', 'allowed vlans', 'interface tagged vlans'],
    'cab:switch': ['switch', 'switch name', 'uplink', 'connected to', 'patched to'],
    'cab:port': ['port', 'switch port', 'switchport', 'switch_port'],
    'cab:local': ['local port', 'local interface', 'own port', 'device port'],
    'lk:source': ['from', 'source', 'a end', 'from device'],
    'lk:target': ['to', 'target', 'b end', 'to device'],
    'lk:sourceIface': ['from port', 'source port'],
    'lk:targetIface': ['to port', 'target port'],
    // A subnet's (subnets.csv). Guessed only in a sheet of subnets (see
    // csvAutoMap), so "name" and "gateway" there are the network's.
    'net:id': ['network id', 'subnet id'],
    'net:cidr': ['subnet', 'network', 'network address', 'prefix', 'red', 'rede', 'подсеть', 'サブネット'],
    'net:name': ['network name', 'subnet name', 'nombre', 'nome', 'имя', '名前'],
    'net:vlan': ['vlan id'],
    'net:gateway': ['gw', 'default gateway', 'router', 'puerta de enlace'],
    'net:dns': ['dns server', 'dns servers', 'nameserver', 'resolver'],
    'net:dhcpFirst': ['dhcp start', 'dhcp from', 'dhcp pool start', 'dhcp range start', 'pool start', 'pool first'],
    'net:dhcpLast': ['dhcp end', 'dhcp to', 'dhcp pool end', 'dhcp range end', 'pool end', 'pool last'],
    'net:drawZone': ['zone', 'draw zone'],
    // A radio's (interfaces.csv). Not a bare "channel": an inventory's
    // Channel column is as often a sales channel as a radio's.
    'if:radio.standard': ['wifi standard', 'wi fi standard', 'wireless standard', '802 11', 'phy mode'],
    'if:radio.bands': ['radio bands', 'wifi bands', 'wi fi bands'],
    'if:radio.ch_2g': ['channel 2 4', 'channel 2 4 ghz', '2 4 ghz channel', 'ch 2 4'],
    'if:radio.ch_5g': ['channel 5', 'channel 5 ghz', '5 ghz channel', 'ch 5'],
    'if:radio.ch_6g': ['channel 6', 'channel 6 ghz', '6 ghz channel', 'ch 6'],
    // An association's (cables.csv). Guessed only beside a cable's own
    // columns (csvAutoMap): an inventory's SSID column must not turn it
    // into a sheet of cables.
    'lk:wifi.ssid': ['wifi', 'wi fi', 'network name', 'wlan'],
    'lk:wifi.band': ['wifi band', 'frequency band', 'radio band'],
    'lk:wifi.signal': ['rssi', 'signal dbm', 'signal strength', 'dbm'],
    // A Wi-Fi network's own (wifi.csv). Guessed only in a sheet of them.
    'wf:id': ['wifi id', 'wi fi id', 'ssid id'],
    'wf:ssid': ['network name', 'name', 'wifi', 'wi fi', 'nombre', 'nome', 'имя', '名前'],
    'wf:security': ['encryption', 'auth', 'authentication', 'security mode', 'seguridad', 'segurança', 'безопасность', 'セキュリティ'],
    'wf:bands': ['band', 'radio bands', 'frequency'],
    'wf:network': ['network', 'vlan subnet', 'subred', 'sub rede', 'подсеть', 'サブネット'],
    'wf:hidden': ['hidden ssid', 'broadcast hidden', 'red oculta', 'rede oculta', 'oculta', 'oculto', 'скрытая сеть', 'скрытая', '非公開ネットワーク', '非公開']
};

const csvTextParse = (field) => (text) => {
    const v = String(text).trim();
    return field && field.validate && !field.validate(v) ? { error: true } : { value: v };
};
const csvNumber = (text) => { const n = Number(String(text).trim()); return Number.isFinite(n) ? { value: n } : { error: true }; };

// A type by its key, its palette name, the Add devices kind name, or a common
// word for it ("laptop", "access point").
const CSV_TYPE_WORDS = { computer: 'pc', workstation: 'pc', desktop: 'pc', laptop: 'pc', notebook: 'pc', pc: 'pc', phone: 'voip', 'ip phone': 'voip',
    'access point': 'ap', wifi: 'ap', 'wi fi': 'ap', nas: 'server', modality: 'dicom', 'ip camera': 'camera', cctv: 'camera', 'smart tv': 'iot', tv: 'iot' };
function csvTypeParse(text) {
    const v = csvNorm(text);
    const def = paletteDefs.find((d) => d.type === v || csvNorm(d.name) === v);
    if (def) return { value: def.type };
    const kind = ADD_KINDS.concat([ADD_HUB]).find((k) => csvNorm(k.name) === v);
    if (kind) return { value: kind.type };
    return CSV_TYPE_WORDS[v] ? { value: CSV_TYPE_WORDS[v] } : { error: true };
}
// An address without a prefix takes the one of the network it falls in: a
// declared network first, then a subnet already drawn. With neither, it is
// refused rather than given a /24 nobody said.
function csvIpParse(text) {
    const v = String(text).trim();
    if (parseValidCIDR(v)) return { value: v };
    const ip = parseIpText(v);
    if (!ip) return { error: true };
    const net = networkOfIp(ip);
    if (net) return { value: `${ip.toString()}/${parseValidCIDR(net.cidr).prefix}` };
    for (const n of state.nodes) {
        const hit = getValidIps(n).find((p) => p.kind === ip.kind() && ip.match(p.cidrObj));
        if (hit) return { value: `${ip.toString()}/${hit.prefix}` };
    }
    return { error: true, needsPrefix: true };
}
function csvCountParse(text) {
    const n = Number(String(text).trim());
    return Number.isInteger(n) && n >= 1 && n <= 4096 ? { value: n } : { error: true };
}

// ---- Dates, a column at a time ----
// customDate (js/model.js) reads 03/04/2019 month first in English and day
// first otherwise, one cell at a time. A sheet is written one way all down a
// column, and the column often says which: 25/12/2019 can only be day first,
// 12/25/2019 only month first. Read cell by cell, a Mexican clinic's sheet
// opened in English kept its 25/12 rows as errors and took its 03/04 rows as
// March 4th, with nothing said. So a date column's order is decided from the
// whole column before any cell is read, and its d/m/yyyy cells are handed on
// as yyyy-mm-dd, which every reader takes one way.
const CSV_DMY_RE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/;
// customDate's own rule, for a column that does not say.
const csvMonthFirst = () => !window.CarinoI18N || window.CarinoI18N.current() === 'en';
// A column a date is read from: the service dates, and the network's own
// columns of dates (one about to be made included).
function csvIsDateKey(key) {
    const tg = key ? csvTarget(key) : null;
    return !!tg && ((tg.field && tg.field.fromText === looseDateFromText) || (tg.def && tg.def.kind === 'date'));
}
// -> { cells, order: 'dmy' | 'mdy' | '', mixed, ambiguous }. cells is the
// column with its d/m/yyyy dates rewritten when the order is known; a cell
// that is no date that way is left as it was, for its own error. mixed: the
// column says both (it is left to the cells); ambiguous: it says neither,
// and has a date that reads two ways (the page's language decides).
function csvDateColumn(values) {
    let dayFirst = false, monthFirst = false, either = false;
    values.forEach((v) => {
        const r = CSV_DMY_RE.exec(String(v == null ? '' : v).trim());
        if (!r) return;
        const a = +r[1], b = +r[2];
        if (a > 12 && b > 12) return;   // no date either way: its own cell's error
        if (a > 12) dayFirst = true;
        else if (b > 12) monthFirst = true;
        else if (a !== b) either = true;
    });
    const order = dayFirst === monthFirst ? '' : dayFirst ? 'dmy' : 'mdy';
    const cells = !order ? values : values.map((v) => {
        const r = CSV_DMY_RE.exec(String(v == null ? '' : v).trim());
        if (!r) return v;
        const d = order === 'dmy' ? r[1] : r[2], m = order === 'dmy' ? r[2] : r[1];
        const iso = `${r[3]}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
        return customDate(iso) ? iso : v;
    });
    return { cells, order, mixed: dayFirst && monthFirst, ambiguous: !dayFirst && !monthFirst && either };
}

// A field read by its schema row's fromText (the service dates, the interval).
function csvFromText(key, text) {
    return fromTextResult(NODE_FIELDS.find((f) => f.key === key).fromText, text);
}
// Per field, where the schema row's own validator is not the whole story.
// The providers named in a sheet (devices.csv, cables.csv, groups.csv):
// their names or ids, separated by "; " (v18: several per item), each one
// the map has, or the whole cell is refused. Like an SSID, they must be on
// the map when the sheet is read, so providers.csv comes first. A sheet
// from before v18 names one, and reads as a list of one.
const csvProviderRefsParse = (text) => {
    const list = findProviderRefs(text);
    if (!list) return { error: true };
    const rank = new Map((state.providers || []).map((p, i) => [p.id, i]));
    return { value: list.map((p) => p.id).sort((a, b) => rank.get(a) - rank.get(b)) };
};
// A rule's lists as typed, "; " between them ("none" clears the rule).
function csvListRefsParse(text) {
    const parts = String(text).split(';').map((p) => p.trim()).filter(Boolean);
    if (parts.length === 1 && /^(none|-|—)$/i.test(parts[0])) return { value: null };
    return parts.length ? { value: { names: parts } } : { error: true };
}
const CSV_PARSERS = {
    type: csvTypeParse,
    providers: csvProviderRefsParse,
    'lk:providers': csvProviderRefsParse,
    'grp:providers': csvProviderRefsParse,
    'pv:service': (text) => { const k = providerServiceKey(text); return k ? { value: k } : { error: true }; },
    // watched.csv (v20): one address, never a range; a group by its path; a
    // device by its id or its name; the providers by name; raise_issue a yes.
    'wa:address': (text) => { const a = asWatchAddress(text); return a ? { value: a } : { error: true }; },
    'wa:group': (text) => { const r = findGroupByPath(text); return r.group ? { value: r.group.id } : { error: true }; },
    'wa:via': (text) => {
        const v = String(text).trim();
        const byId = getNode(v);
        if (byId) return { value: byId.id };
        const hits = state.nodes.filter((n) => csvLower(n.name) === csvLower(v));
        return hits.length === 1 ? { value: hits[0].id } : { error: true };
    },
    'wa:providers': csvProviderRefsParse,
    'wa:outage': (text) => { const r = tvBoolParse(text); return r.error ? r : { value: r.value ? 'raise' : null }; },
    'wa:target': (text) => { const n = asTarget(text); return n === undefined ? { error: true } : { value: n }; },
    'pv:email': (text) => (providerEmailOk(text) ? { value: String(text).trim() } : { error: true }),
    'pv:notes': (text) => ({ value: String(text) }),
    // A saved search's cells (searches.csv): the query as typed, and the
    // columns and sort as tokens, both read by csvPlanSearches, which knows
    // the search the row is about.
    'sq:name': (text) => { const v = searchName(text); return v ? { value: v } : { error: true }; },
    'sq:query': (text) => ({ value: String(text).trim() }),
    'sq:columns': (text) => ({ value: String(text) }),
    'sq:sort': (text) => ({ value: String(text).trim() }),
    'sq:desc': (text) => tvBoolParse(text),
    'sq:print': (text) => tvBoolParse(text),
    name: (text) => (String(text).trim() ? { value: String(text).trim() } : { error: true }),
    nat: (text) => tvBoolParse(text),
    // Kept as typed, line breaks and all, as the table's Notes cell does.
    notes: (text) => ({ value: String(text) }),
    portCount: csvCountParse,
    // The name of port 1, as devices.csv writes it: "Gi1/0/1" is the prefix
    // Gi1/0/ counted from 1. "1" (or blank on a new device) is no scheme.
    // A prefix the scheme cannot hold is refused here, not cut down to one
    // it can: normalizePortScheme() keeps the first PORT_PREFIX_MAX
    // characters and drops a prefix ending in a digit, so a 40-character
    // cell came back as "no scheme" and the review showed a change that
    // wiped the switch's port names instead of a conflict.
    // The ways in (v21), one cell (accessFromText, js/model.js).
    access: (text) => fromTextResult(accessFromText, text),
    'lk:uplink': (text) => { const v = csvLower(text).replace(/[\s_-]+/g, ''); return v === 'primary' || v === 'backup' ? { value: v } : v === 'none' || v === 'notsaid' ? { value: null } : { error: true }; },
    // lists.csv (v21): addresses and subnets, never a range or a name; a rule's lists are resolved once every row is read.
    'al:members': (text) => {
        const parts = String(text).split(/[;,\n]+/).map((p) => p.trim()).filter(Boolean);
        if (parts.length === 1 && /^(none|-|—)$/i.test(parts[0])) return { value: null };
        const kept = asListMembers(parts);
        return kept && kept.length === new Set(parts).size ? { value: kept } : { error: true };
    },
    'al:blocked': csvListRefsParse, 'al:allowed': csvListRefsParse,
    portScheme: (text) => {
        const sc = NODE_FIELDS.find((f) => f.key === 'portScheme').fromText(text);
        if (!sc) return { error: true };
        const prefix = String(sc.prefix).replace(/^\s+/, '');
        if (prefix.length > PORT_PREFIX_MAX || !portPrefixOk(prefix)) return { error: true };
        return { value: normalizePortScheme(sc) };
    },
    'pt:label': (text) => { const v = String(text).trim(); return fieldOk.tag(v) ? { value: v } : { error: true }; },
    'pt:vlan': (text) => { const n = asVlan(String(text).trim()); return n === undefined ? { error: true } : { value: n }; },
    // "10,20,30-39" or "all", held as its canonical text (vlanListText).
    'pt:tagged': (text) => { const v = asVlanList(String(text)); return v === undefined ? { error: true } : { value: v }; },
    // af / at / bt3 / bt4, the standard or the trade's name, or watts.
    'pt:poe': (text) => fromTextResult(portPoeFromText, text),
    poeBudget: (text) => csvFromText('poeBudget', text),
    poeDraw: (text) => csvFromText('poeDraw', text),
    // Declared watts and hours a day (v23): "450", "12,5 W", "8 h"; "none"
    // clears, as a blank cell never does.
    powerW: (text) => (CSV_SSID_NONE.test(text) ? { value: null } : csvFromText('powerW', text)),
    powerHours: (text) => (CSV_SSID_NONE.test(text) ? { value: null } : csvFromText('powerHours', text)),
    'grp:powerW': (text) => (CSV_SSID_NONE.test(text) ? { value: null } : fromTextResult(powerWFromText, text)),
    'grp:powerHours': (text) => (CSV_SSID_NONE.test(text) ? { value: null } : fromTextResult(powerHoursFromText, text)),
    // planned / active / retired, by key or by its name in the page's
    // language; a word that is none of them is refused, not blanked.
    status: (text) => { const r = tvStatusParse(text); return r.value === undefined ? { error: true } : r; },
    // Metres: "2.5", "2,5" or "2.5 m" (cableLengthFromText, js/model.js).
    'lk:cable.length': (text) => fromTextResult(cableLengthFromText, text),
    inService: (text) => csvFromText('inService', text),
    serviced: (text) => csvFromText('serviced', text),
    serviceEvery: (text) => csvFromText('serviceEvery', text),
    lifeYears: (text) => csvFromText('lifeYears', text),
    // A path as written; which group it is (or whether it is one to make) is
    // the plan's to say, against the map and the rest of the sheet.
    group: (text) => (splitPlacePath(text).length ? { value: String(text).trim() } : { error: true }),
    // A device's name or id as written; which device it is, and whether this
    // one may run on it, is the plan's to say once every row is read
    // (csvPlanHosts), since the host may be a new device further down.
    host: (text) => (String(text).trim() ? { value: String(text).trim() } : { error: true }),
    rackU: (text) => { const n = asRackU(String(text).trim()); return n === undefined ? { error: true } : { value: n }; },
    rackHeight: (text) => { const n = asUnits(String(text).trim()); return n === undefined || n < 1 || n > RACK_U_MAX ? { error: true } : { value: n > 1 ? n : undefined }; },
    // front / rear, or the word in the page's language.
    rackFace: (text) => {
        const v = csvLower(text);
        const f = asRackFace(v) || RACK_FACES.find((x) => t(x).toLowerCase() === v);
        return f ? { value: f } : { error: true };
    },
    // front / rear, as rack_face; whether that is the type's own (and so
    // not stored) is the plan's to say, which knows the device's type.
    portsFace: (text) => {
        const v = csvLower(text);
        const f = asRackFace(v) || RACK_FACES.find((x) => t(x).toLowerCase() === v);
        return f ? { value: f } : { error: true };
    },
    // full (or "full depth", a yes, the words in the page's language), the
    // default, which clears it, or half (half depth, shallow, one face, a no,
    // the words in the page's language), stored as 'half'.
    rackDepth: (text) => {
        const v = csvLower(text);
        if (['full', 'full depth', 'full-depth', csvLower(t('full depth'))].includes(v) || YES_RE.test(v)) return { value: undefined };
        if (asRackDepth(v) || v === csvLower(t('half depth')) || NO_RE.test(v)) return { value: 'half' };
        return { error: true };
    },
    'grp:id': (text) => ({ value: String(text).trim() }),
    'grp:name': (text) => { const v = groupName(text); return v ? { value: v } : { error: true }; },
    // A kind by its key or its name in the page's language ("Rack", "Sala").
    'grp:kind': (text) => {
        const v = csvLower(text);
        const k = GROUP_KINDS.find((x) => x === v || groupKindName(x).toLowerCase() === v);
        return k ? { value: k } : { error: true };
    },
    'grp:parent': (text) => ({ value: String(text).trim() }),
    'grp:uHeight': (text) => { const n = asUnits(String(text).trim()); return n === undefined || n < 1 || n > RACK_U_MAX ? { error: true } : { value: n }; },
    // 10in, 19in, 23in, or 19, 19", 19 inch... (rackWidthKey, js/model.js).
    'grp:width': (text) => { const v = rackWidthKey(text); return v ? { value: v } : { error: true }; },
    // A whole number of mm ("600", "600 mm"); not clamped, so a slip says so.
    'grp:depthMm': (text) => {
        const v = String(text).trim().replace(/\s*mm$/i, '');
        const n = asRackDepthMm(v);
        return n !== undefined && String(n) === String(Number(v)) ? { value: n } : { error: true };
    },
    // bottom (bottom up, the default) or top (top down), or the words in
    // the page's language.
    'grp:numbering': (text) => {
        const v = csvLower(text);
        if (['bottom', 'bottom up', 'bottom-up', 'from the bottom', 'ascending', csvLower(t('Bottom up'))].includes(v)) return { value: 'bottom' };
        if (asRackNumbering(v) || v === csvLower(t('Top down'))) return { value: 'top' };
        return { error: true };
    },
    x: csvNumber, y: csvNumber,
    'if:ip': csvIpParse,
    'if:mac': (text) => { const r = csvTextParse(csvIfaceField('mac'))(text); return r.error ? r : { value: fmtColonSafe(r.value) }; },
    'if:wireless': (text) => tvBoolParse(text),
    // "802.3ad n1 n2": a mode Topo knows, then at least one member.
    'if:bond': (text) => fromTextResult(csvIfaceField('bond').fromText, text),
    'if:vlan': (text) => { const n = asVlan(String(text).trim()); return n === undefined ? { error: true } : { value: n }; },
    'if:tagged': (text) => { const v = asVlanList(String(text)); return v === undefined ? { error: true } : { value: v }; },
    'lk:medium': (text) => tvMediumParse(text),
    // The two the link's property panel offers; blank is the default.
    'lk:attachment': (text) => { const v = csvLower(text); return v === 'bridged' || v === 'passthrough' ? { value: v } : { error: true }; },
    // Held canonical, as the document holds it: "10.0.1.7/24" is 10.0.1.0/24.
    'net:cidr': (text) => { const v = canonicalCidr(String(text)); return v ? { value: v } : { error: true }; },
    'net:id': (text) => ({ value: String(text).trim() }),
    'net:vlan': (text) => { const n = asVlan(String(text).trim()); return n === undefined ? { error: true } : { value: n }; },
    'net:dhcp': (text) => tvBoolParse(text),
    // The DHCP pool's ends (document v16): an address, kept as written
    // (trimmed), as the gateway is. Whether it lies in the subnet is the
    // 'dhcp-pool' finding's to say, after the import, as for a gateway.
    'net:dhcpFirst': (text) => { const v = String(text).trim(); return fieldOk.ip(v) ? { value: v } : { error: true }; },
    'net:dhcpLast': (text) => { const v = String(text).trim(); return fieldOk.ip(v) ? { value: v } : { error: true }; },
    'net:drawZone': (text) => tvBoolParse(text),
    // An association: its SSID by name or id (a network the map has), its
    // band (2.4, "5 GHz", 6g) and its signal in dBm.
    'lk:wifi.ssid': (text) => { const id = csvWifiFind(text); return id ? { value: id } : { error: true }; },
    'lk:wifi.band': (text) => { const b = wifiBandKey(text); return b ? { value: b } : { error: true }; },
    'lk:wifi.signal': (text) => { const n = asWifiSignal(String(text).trim()); return n === undefined ? { error: true } : { value: n }; },
    // A Wi-Fi network's own (wifi.csv).
    'wf:id': (text) => ({ value: String(text).trim() }),
    'wf:ssid': (text) => { const v = wifiSsidText(text); return v ? { value: v } : { error: true }; },
    'wf:security': (text) => { const k = wifiSecurityKey(text); return k ? { value: k } : { error: true }; },
    'wf:bands': (text) => { const l = wifiBandList(text); return l && l.length ? { value: l.join(' ') } : { error: true }; },
    // A declared subnet by its CIDR (any address in it written as the
    // subnet's, as subnets.csv holds them) or its id.
    'wf:network': (text) => {
        const v = String(text).trim();
        const cidr = canonicalCidr(v);
        const net = state.networks.find((n) => n.id === v || (cidr && n.cidr === cidr));
        return net ? { value: net.id } : { error: true };
    },
    'wf:hidden': (text) => tvBoolParse(text),
    // A provider's availability target (v19, step 7j): a percentage above 0
    // and below 100 ("99,5" and "99.5 %" read); anything else is a conflict
    // on its row, never dropped unsaid. A blank cell leaves it as it is.
    'pv:target': (text) => { const v = asTarget(String(text)); return v === undefined ? { error: true } : { value: v }; },
    // A provider's target counted only in their support hours (v19, step 7j):
    // yes sets it, no clears it.
    'pv:targetHours': (text) => tvBoolParse(text)
};
// A radio's parts (RADIO_CSV_PARTS, js/model.js), each read as the record
// holds it: the standard's key, the bands as "2.4 5", a band's numbers, and
// its SSIDs as ids ("none" for a band that broadcasts none).
RADIO_CSV_PARTS.forEach((p) => {
    const num = (read) => (text) => { const n = read(String(text).trim()); return n === undefined ? { error: true } : { value: n }; };
    CSV_PARSERS[`if:radio.${p.part}`] = p.part === 'standard' ? (text) => { const k = wifiStandardKey(text); return k ? { value: k } : { error: true }; }
        : p.part === 'bands' ? CSV_PARSERS['wf:bands']
        : p.attr === 'channel' ? num(asWifiChannel) : p.attr === 'width' ? num(asWifiWidth) : p.attr === 'power' ? num(asWifiPower)
        : (text) => {
            if (CSV_SSID_NONE.test(String(text))) return { value: [] };
            // A whole cell that names one network is that one, before the
            // ';' split: another tool's single SSID may hold a ';'.
            const whole = csvWifiFind(text);
            if (whole) return { value: [whole] };
            const ids = String(text).split(/\s*;\s*/).map((s) => s.trim()).filter(Boolean).map(csvWifiFind);
            return ids.length && ids.every(Boolean) ? { value: [...new Set(ids)] } : { error: true };
        };
});
// A Wi-Fi network on the map by what a cell calls it: its id, else its SSID
// as written, else its SSID in any case when only one network has it. ->
// its id, or '' (none, or two that cannot be told apart).
function csvWifiFind(text) {
    const v = String(text == null ? '' : text).trim();
    if (!v) return '';
    const list = state.wifi || [];
    const byId = list.find((w) => w.id === v);
    if (byId) return byId.id;
    const exact = list.filter((w) => w.ssid === v);
    if (exact.length) return exact.length === 1 ? exact[0].id : '';
    const loose = list.filter((w) => csvLower(w.ssid) === csvLower(v));
    return loose.length === 1 ? loose[0].id : '';
}

// Labels that are not a heading for their field: port count's label is
// "Ports", and a sheet's "Ports" column is the services list far more often.
// An interface's VLAN is labelled "VLAN", and a bare VLAN heading is an
// inventory's network column (CSV_ALIASES['if:vlan']).
const CSV_NOT_NAMES = { portCount: ['ports'], 'if:vlan': ['vlan'] };

// Built once the schema exists (it is a classic script loaded before this one).
function csvBuildTargets() {
    const out = [];
    const add = (key, group, field, label, plain) => out.push({
        key, group, field, label: label || field.label, plain: !!plain,
        csv: field ? field.csv : null,
        parse: CSV_PARSERS[key] || csvTextParse(field),
        names: new Set([field && field.csv, field && field.label, label, ...(CSV_ALIASES[key] || [])].filter(Boolean).map(csvNorm)
            .filter((n) => !(CSV_NOT_NAMES[key] || []).includes(n)))
    });
    const PLAIN = new Set(['name', 'type', 'notes', 'vendor', 'model', 'serial', 'assetTag', 'location', 'status', 'inService', 'serviced', 'serviceEvery', 'lifeYears', 'group', 'rackU', 'rackHeight', 'rackFace', 'rackDepth', 'portsFace', 'host', 'providers']);
    csvNodeFields().forEach((f) => add(f.key, 'device', f, null, PLAIN.has(f.key)));
    ['id', 'name', 'ip', 'mac', 'wireless', 'bond', 'vlan', 'tagged'].forEach((k) => add(`if:${k}`, 'iface', csvIfaceField(k)));
    // A radio's parts (iface.radio, js/model.js "Wi-Fi").
    RADIO_CSV_PARTS.forEach((p) => add(`if:radio.${p.part}`, 'iface', p));
    add('cab:switch', 'cabling', null, 'Switch');
    add('cab:port', 'cabling', null, 'Switch port', true);
    add('cab:local', 'cabling', null, 'Port on the device', true);
    ['id', 'source', 'target', 'sourceIface', 'targetIface', 'medium', 'attachment', 'uplink'].forEach((k) => add(`lk:${k}`, 'cable', LINK_FIELDS.find((f) => f.key === k), null, k === 'source' || k === 'target'));
    // The cable's provider under a name of its own (cable_provider): a bare
    // "provider" heading is a device's, and would make a cable sheet mixed.
    add('lk:providers', 'cable', Object.assign({}, LINK_FIELDS.find((f) => f.key === 'providers'), { csv: 'cable_provider', label: 'Cable provider' }), null, true);
    // A cable's own facts, kept in link.cable (CABLE_FIELDS, js/model.js).
    CABLE_FIELDS.forEach((f) => add(`lk:cable.${f.key}`, 'cable', f, null, true));
    // An association's facts, kept in link.wifi (js/model.js "Wi-Fi").
    CSV_LINK_WIFI.forEach((w) => add(`lk:wifi.${w.key}`, 'cable', w));
    // A Wi-Fi network's own fields (WIFI_FIELDS): wifi.csv. The trade's
    // words, English, but for the hidden flag.
    WIFI_FIELDS.forEach((f) => add(`wf:${f.key}`, 'wifidef', f, f.key === 'id' ? 'Wi-Fi ID' : null, f.key === 'hidden'));
    // A port's own facts, kept in node.portAttrs (js/model.js).
    add('pt:label', 'port', null, 'Port label', true);
    add('pt:vlan', 'port', null, 'Access VLAN');
    add('pt:tagged', 'port', null, 'Port tagged VLANs');
    add('pt:poe', 'port', null, 'Port PoE');
    // A subnet's own fields (NETWORK_FIELDS, js/model.js): subnets.csv.
    NETWORK_FIELDS.forEach((f) => add(`net:${f.key}`, 'network', f, null, f.key === 'name' || f.key === 'purpose'));
    // A group's own fields (GROUP_FIELDS, js/model.js): groups.csv. Plain
    // words, translated, but for the id and the width.
    GROUP_FIELDS.forEach((f) => add(`grp:${f.key}`, 'grpdef', f, f.key === 'id' ? 'Group ID' : (f.key === 'parent' ? 'Inside' : null), f.key !== 'id' && f.key !== 'width'));
    // A provider's own fields (PROVIDER_FIELDS, js/model.js): providers.csv.
    // Plain words, translated, but for the id.
    PROVIDER_FIELDS.forEach((f) => add(`pv:${f.key}`, 'pvdef', f, f.key === 'id' ? 'Provider ID' : null, f.key !== 'id'));
    // A saved search's own fields (SEARCH_FIELDS, js/model.js): searches.csv.
    // Plain words, translated, but for the id.
    SEARCH_FIELDS.forEach((f) => add(`sq:${f.key}`, 'sqdef', f, f.key === 'id' ? 'Search ID' : null, f.key !== 'id'));
    // A watched address's own fields (WATCH_FIELDS, v20): watched.csv.
    CSV_WATCH_COLS.forEach((f) => add(`wa:${f.key}`, 'wadef', f, f.key === 'id' ? 'Watch ID' : null, f.key !== 'id'));
    // An address list's own fields (LIST_FIELDS, v21): lists.csv.
    CSV_LIST_COLS.forEach((f) => add(`al:${f.key}`, 'aldef', f, f.key === 'id' ? 'List ID' : null, f.key !== 'id'));
    return out;
}
let _csvTargets = null;
// The network's own columns are targets too (js/model.js "Custom columns"):
// a device's field like any other, keyed 'x:<column id>', found by its name
// as a heading. Remade when the document's columns change. The columns an
// import is about to make (_csvPending, while a plan is made) are among them,
// so the plan reads their values as it reads any column's.
let _csvPending = [];
let _csvCustom = { cols: null, pending: null, list: [] };
function csvCustomTargets() {
    const cols = state.columns || [];
    if (_csvCustom.cols !== cols || _csvCustom.pending !== _csvPending) {
        const make = (def, pending) => ({ key: `x:${def.id}`, group: 'device', field: null, label: def.name, plain: false, csv: null,
            custom: def.id, def, pending, parse: (text) => parseCustomValue(def, text), names: new Set([csvNorm(def.name)]) });
        _csvCustom = { cols, pending: _csvPending, list: cols.map((d) => make(d, false)).concat(_csvPending.map((d) => make(d, true))) };
    }
    return _csvCustom.list;
}
// A heading the user asked to make a column of: 'xnew:' and the heading.
// Not a target until the plan makes it one; until then it is a device's
// column (so a sheet that has it is a sheet of devices) with no field.
const CSV_NEW_COLUMN = 'xnew:';
const CSV_NEW_TARGET = { key: CSV_NEW_COLUMN, group: 'device', field: null, label: 'New column', plain: true, names: new Set(), parse: (text) => ({ value: String(text) }) };
const csvTargets = () => (_csvTargets || (_csvTargets = csvBuildTargets())).concat(csvCustomTargets());
const csvTarget = (key) => (typeof key === 'string' && key.startsWith(CSV_NEW_COLUMN) ? CSV_NEW_TARGET : csvTargets().find((tg) => tg.key === key) || null);
// A device's value for a column key: its own field, or a custom column's.
const csvNodeValue = (node, key) => (/^x:/.test(key) ? customValueOf(node, key.slice(2)) : node[key]);
function csvSetNodeValue(node, key, value) {
    if (/^x:/.test(key)) setCustomValue(node, key.slice(2), value);
    else node[key] = value;
}

// What a new column holds, from the values under its heading: a date, a
// number or a yes/no when every value is one, else text. Digits alone are a
// number, never a yes/no (1 and 0 are counts more often than answers).
function csvGuessKind(values) {
    const vals = values.map((v) => String(v == null ? '' : v).trim()).filter(Boolean);
    if (!vals.length) return 'text';
    const all = (kind) => vals.every((v) => !parseCustomValue({ kind }, v).error);
    if (all('date')) return 'date';
    if (all('number')) return 'number';
    if (vals.every((v) => !/^\d+$/.test(v)) && all('yesno')) return 'yesno';
    return 'text';
}
// The mapping with every 'xnew:' turned into the column it makes, and those
// columns. A heading that names one of the network's columns already is that
// column; one that names one of Topo's fields is an error, since the import
// would not know which was meant. Ids follow the document's (nextCustomId),
// so planning the same sheet twice makes the same columns.
function csvNewColumns(sheet, mapping) {
    const defs = [], errors = [];
    const list = (state.columns || []).slice();
    const out = mapping.map((key, col) => {
        if (!key || !key.startsWith(CSV_NEW_COLUMN)) return key;
        const name = customName(key.slice(CSV_NEW_COLUMN.length));
        const had = list.find((c) => c.name.toLowerCase() === name.toLowerCase());
        if (had) return `x:${had.id}`;
        const why = !name ? t('A column needs a name.') : typeof customNameProblem === 'function' ? customNameProblem(name) : '';
        if (why) { errors.push(why); return ''; }
        if (list.length >= CUSTOM_MAX) { errors.push(t('A network can have at most {n} columns of its own.', { n: CUSTOM_MAX })); return ''; }
        // Its dates as the column's order reads them, so a column of 25/12
        // and 03/04 is one of dates in any language, not text.
        const def = { id: nextCustomId(list), name, kind: csvGuessKind(csvDateColumn(sheet.rows.map((r) => r[col])).cells) };
        list.push(def); defs.push(def);
        return `x:${def.id}`;
    });
    return { mapping: out, defs, errors };
}
const csvTargetLabel = (tg) => (tg.plain ? t(tg.label) : tg.label);

// What a column with this heading most likely is, or ''. A subnet's fields
// are guessed only in a sheet of subnets, and there only they are: "name",
// "gateway" and "dns" are a device's in every other sheet, and an inventory's
// VLAN or Network column must not turn it into a sheet of subnets.
// A sheet of groups likewise, and there only a group's fields are guessed:
// its "name", "kind" and "parent" are the group's, not a device's.
// family: 'network' (true, as it was), 'grpdef', or none for a device sheet.
const CSV_OWN_FAMILIES = ['network', 'grpdef', 'wifidef', 'pvdef', 'sqdef'];
function csvGuessByHeading(heading, family) {
    const h = csvNorm(heading);
    if (!h) return '';
    const fam = family === true ? 'network' : (family || null);
    // The network's own column by its exact name first: one made before Topo
    // had a field of that name ("Purchase date", before In service since)
    // is still the one the sheet means.
    const own = fam ? null : csvCustomTargets().find((tg) => tg.names.has(h));
    if (own) return own.key;
    const hit = csvTargets().find((tg) => (fam ? tg.group === fam : !CSV_OWN_FAMILIES.includes(tg.group)) && tg.names.has(h));
    return hit ? hit.key : '';
}
// A sheet of subnets says so in its headings: a network_id or a cidr column
// (subnets.csv has both). No device sheet calls a column either. A sheet of
// groups by its group_id column (groups.csv).
const CSV_SUBNET_HEADINGS = new Set(['network id', 'cidr']);
const CSV_GROUP_HEADINGS = new Set(['group id']);
const csvIsSubnetSheet = (sheet) => !!sheet.hasHeadings && sheet.headers.some((h) => CSV_SUBNET_HEADINGS.has(csvNorm(h)));
const csvIsGroupSheet = (sheet) => !!sheet.hasHeadings && !csvIsSubnetSheet(sheet) && sheet.headers.some((h) => CSV_GROUP_HEADINGS.has(csvNorm(h)));
// A sheet of Wi-Fi networks by its wifi_id column (wifi.csv), or by an SSID
// column beside a security one, which is how a controller exports its list.
const CSV_WIFI_HEADINGS = new Set(['wifi id', 'wi fi id']);
const csvIsWifiSheet = (sheet) => !!sheet.hasHeadings && !csvIsSubnetSheet(sheet) && !csvIsGroupSheet(sheet)
    && (sheet.headers.some((h) => CSV_WIFI_HEADINGS.has(csvNorm(h)))
        || (sheet.headers.some((h) => csvNorm(h) === 'ssid') && sheet.headers.some((h) => ['security', 'encryption', 'authentication'].includes(csvNorm(h)))));
// A sheet of providers by its provider_id column (providers.csv).
const CSV_PROVIDER_HEADINGS = new Set(['provider id']);
const csvIsProviderSheet = (sheet) => !!sheet.hasHeadings && !csvIsSubnetSheet(sheet) && !csvIsGroupSheet(sheet)
    && sheet.headers.some((h) => CSV_PROVIDER_HEADINGS.has(csvNorm(h)));
// A sheet of saved searches by its search_id column (searches.csv).
const CSV_SEARCH_HEADINGS = new Set(['search id']);
// Or, with no search_id column (a hand-written sheet of new searches): a
// query column beside a name and nothing but searches.csv's own headings, so
// a device sheet's Query column never makes it one.
const CSV_SEARCH_OWN = new Set(['search id', 'name', 'query', 'columns', 'sort', 'descending', 'in report']);
const csvIsSearchSheet = (sheet) => !!sheet.hasHeadings && !csvIsSubnetSheet(sheet) && !csvIsGroupSheet(sheet)
    && (sheet.headers.some((h) => CSV_SEARCH_HEADINGS.has(csvNorm(h)))
        || (sheet.headers.some((h) => csvNorm(h) === 'query') && sheet.headers.some((h) => csvNorm(h) === 'name')
            && sheet.headers.every((h) => CSV_SEARCH_OWN.has(csvNorm(h)))));
// A sheet of watched addresses by its watch_id column (watched.csv, v20).
const CSV_WATCH_HEADINGS = new Set(['watch id']);
const csvIsWatchSheet = (sheet) => !!sheet.hasHeadings && sheet.headers.some((h) => CSV_WATCH_HEADINGS.has(csvNorm(h)));
// A sheet of address lists by its list_id column (lists.csv, v21).
const CSV_LIST_HEADINGS = new Set(['list id']);
const csvIsListSheet = (sheet) => !!sheet.hasHeadings && sheet.headers.some((h) => CSV_LIST_HEADINGS.has(csvNorm(h)));
const csvSheetFamily = (sheet) => (csvIsListSheet(sheet) ? 'aldef' : csvIsWatchSheet(sheet) ? 'wadef' : csvIsSubnetSheet(sheet) ? 'network' : csvIsGroupSheet(sheet) ? 'grpdef' : csvIsSearchSheet(sheet) ? 'sqdef' : csvIsProviderSheet(sheet) ? 'pvdef' : csvIsWifiSheet(sheet) ? 'wifidef' : null);
// With no heading row: what a column's values look like (most of them).
function csvGuessByValues(values) {
    const vals = values.map((v) => String(v).trim()).filter(Boolean);
    if (!vals.length) return '';
    const most = (test) => vals.filter(test).length >= Math.ceil(vals.length * 0.8);
    if (most(macShaped)) return 'if:mac';
    if (most((v) => !!parseValidCIDR(v) || !!parseIpText(v))) return 'if:ip';
    return '';
}

// A heading row is there when one of its cells names a field and none of
// them is an address (a sheet with no headings whose first row happens to
// say "Printer" is still data).
function csvHasHeadingRow(rows) {
    const first = rows[0] || [];
    if (!first.some((c) => csvGuessByHeading(c) || CSV_SUBNET_HEADINGS.has(csvNorm(c)) || CSV_GROUP_HEADINGS.has(csvNorm(c)) || CSV_WIFI_HEADINGS.has(csvNorm(c)) || CSV_PROVIDER_HEADINGS.has(csvNorm(c)) || CSV_SEARCH_HEADINGS.has(csvNorm(c)))) return false;
    return !first.some((c) => parseValidCIDR(String(c).trim()) || parseIpText(String(c).trim()) || normMac(c).length === 12 && /[:\-.]/.test(c));
}

// -> [targetKey | ''] per column. A field is mapped once: the first column
// that names it wins.
function csvAutoMap(sheet) {
    const used = new Set();
    const family = csvSheetFamily(sheet);
    const guesses = sheet.headers.map((h, i) => (sheet.hasHeadings ? csvGuessByHeading(h, family) : csvGuessByValues(sheet.rows.map((r) => r[i] || ''))));
    // A network's own column named as one of Topo's fields' csv headings
    // ("Vendor", made in v15 before Topo had a vendor field) sits beside that
    // field in Topo's own devices.csv, field first. When two headings of the
    // sheet name the same column of the network's, the first that is a
    // field's csv heading is that field, so the sheet reads back whole.
    if (sheet.hasHeadings && !family) {
        const fieldByCsv = (h) => csvTargets().find((tg) => tg.group === 'device' && tg.csv && csvNorm(tg.csv) === csvNorm(h));
        guesses.forEach((key, i) => {
            if (!/^x:/.test(key || '') || guesses.filter((k) => k === key).length < 2) return;
            const f = fieldByCsv(sheet.headers[i]);
            if (f && !guesses.includes(f.key)) guesses[i] = f.key;
        });
    }
    const keys = csvPortShapedVlans(guesses.map((key) => {
        if (!key || used.has(key)) return '';
        used.add(key);
        return key;
    }));
    // An association's SSID, band and signal are a cable sheet's only beside
    // a cable's own columns: an inventory with an SSID or a Band column (which
    // network a laptop is on) is still a sheet of devices, not a mixed one.
    const cableOwn = keys.some((k) => k && !/^lk:wifi\./.test(k) && csvTarget(k).group === 'cable');
    return cableOwn ? keys : keys.map((k) => (/^lk:wifi\./.test(k) ? '' : k));
}

// "Tagged VLANs", "Trunk VLANs", "Allowed VLANs" and "Native VLAN" name an
// interface's VLANs on a sheet of devices, but a port's on a sheet that names
// a port (and no switch) and nothing else of an interface's or a cable's: a
// switch's port list ("device, port, Native VLAN, Tagged VLANs"), or a
// ports.csv with a plain "Tagged VLANs" column beside port_vlan. interfaces.csv
// always has interface_id, so it keeps its own.
const CSV_IF_TO_PORT = { 'if:vlan': 'pt:vlan', 'if:tagged': 'pt:tagged' };
function csvPortShapedVlans(keys) {
    if (!keys.includes('cab:port') || !keys.some((k) => CSV_IF_TO_PORT[k])) return keys;
    const fits = keys.every((k) => !k || CSV_IF_TO_PORT[k] || CSV_PORT_SHEET_KEYS.has(k) || csvTarget(k).group === 'port');
    if (!fits) return keys;
    return keys.map((k) => (CSV_IF_TO_PORT[k] && !keys.includes(CSV_IF_TO_PORT[k]) ? CSV_IF_TO_PORT[k] : k));
}

// { headers, rows, hasHeadings } from parsed rows.
function csvSheet(parsed, hasHeadings) {
    const width = Math.max(0, ...parsed.rows.map((r) => r.length));
    const pad = (r) => Array.from({ length: width }, (_, i) => (r[i] == null ? '' : r[i]));
    const headers = hasHeadings ? pad(parsed.rows[0] || []).map((h, i) => h.trim() || t('Column {n}', { n: i + 1 }))
        : Array.from({ length: width }, (_, i) => t('Column {n}', { n: i + 1 }));
    return { headers, rows: parsed.rows.slice(hasHeadings ? 1 : 0).map(pad), hasHeadings };
}

// 'cables' when a column is mapped to a cable's own field, else 'devices';
// 'mixed' when both: a sheet is one or the other. 'ports' when a column is a
// port's label or VLAN; beside those a port sheet maps only what names the
// device (its id or name) and the port, and anything else is 'mixed-ports'.
const CSV_PORT_SHEET_KEYS = new Set(['id', 'name', 'cab:port']);
function csvSheetKind(mapping) {
    const keys = mapping.filter(Boolean);
    // 'subnets' when a column is a subnet's field, and then every one must be.
    if (keys.some((k) => csvTarget(k).group === 'network')) {
        return keys.every((k) => csvTarget(k).group === 'network') ? 'subnets' : 'mixed-subnets';
    }
    // 'groups' likewise, when a column is a group's own field.
    if (keys.some((k) => csvTarget(k).group === 'grpdef')) {
        return keys.every((k) => csvTarget(k).group === 'grpdef') ? 'groups' : 'mixed-groups';
    }
    // 'wifi' likewise, when a column is a Wi-Fi network's own field.
    if (keys.some((k) => csvTarget(k).group === 'wifidef')) {
        return keys.every((k) => csvTarget(k).group === 'wifidef') ? 'wifi' : 'mixed-wifi';
    }
    // 'providers' likewise, when a column is a provider's own field.
    if (keys.some((k) => csvTarget(k).group === 'pvdef')) {
        return keys.every((k) => csvTarget(k).group === 'pvdef') ? 'providers' : 'mixed-providers';
    }
    // 'lists' likewise, when a column is an address list's own field (v21).
    if (keys.some((k) => csvTarget(k).group === 'aldef')) {
        return keys.every((k) => csvTarget(k).group === 'aldef') ? 'lists' : 'mixed-lists';
    }
    // 'watch' likewise, when a column is a watched address's own field (v20).
    if (keys.some((k) => csvTarget(k).group === 'wadef')) {
        return keys.every((k) => csvTarget(k).group === 'wadef') ? 'watch' : 'mixed-watch';
    }
    // 'searches' likewise, when a column is a saved search's own field.
    if (keys.some((k) => csvTarget(k).group === 'sqdef')) {
        return keys.every((k) => csvTarget(k).group === 'sqdef') ? 'searches' : 'mixed-searches';
    }
    if (keys.some((k) => csvTarget(k).group === 'port')) {
        return keys.every((k) => csvTarget(k).group === 'port' || CSV_PORT_SHEET_KEYS.has(k)) ? 'ports' : 'mixed-ports';
    }
    const groups = new Set(keys.map((k) => csvTarget(k).group));
    const cable = groups.has('cable');
    if (cable && [...groups].some((g) => g !== 'cable')) return 'mixed';
    return cable ? 'cables' : 'devices';
}

// ============================================================================
// Import: the plan (pure: reads the map, writes nothing)
// ============================================================================
// A plan is { kind, rows, ops, counts, errors, newIds, touchedIds }:
//   rows   one per sheet row (in sheet order): { index, name, status, changes:
//          [{ field, before, after }], notes: [text], why }. status is 'add',
//          'change', 'same' or 'conflict'.
//   ops    what Apply writes, as data, so the same plan is written on a
//          scratch copy for the findings delta and on the live document:
//            { create: nodeRecord }
//            { nodeId, set: { key: value }, drop: [keys] }
//            { iface: { nodeId, id, name?, create: bool, set: { key: value } } }
//            { link: { id, source, target, sourceIface, targetIface, attachment, medium? } }
//            { linkId, set: { key: value } }
const csvLower = (s) => String(s || '').trim().toLowerCase();

// Lookups over the devices on the map, built once per plan: a sheet of 600
// rows must not walk 600 devices per row per key. `nodes`: the map's by
// default; the merge (js/merge.js) indexes the network it merges into, and
// is the one reader of bySerial (the importer does not match by serial).
function csvIndex(nodes = state.nodes) {
    const byId = new Map(), byName = new Map(), byMac = new Map(), byIp = new Map(), byTag = new Map(), bySerial = new Map();
    const push = (m, k, id) => { if (!k) return; const a = m.get(k) || []; if (!a.includes(id)) a.push(id); m.set(k, a); };
    const tagField = NODE_FIELDS.find((f) => f.key === 'assetTag');
    nodes.forEach((n) => {
        byId.set(n.id, [n.id]);
        push(byName, csvLower(n.name), n.id);
        if (tagField) push(byTag, csvLower(n.assetTag), n.id);
        push(bySerial, csvLower(n.serial), n.id);
        (n.interfaces || []).forEach((i) => {
            const mac = normMac(i.mac);
            if (mac.length === 12) push(byMac, mac, n.id);
            const p = parseValidCIDR(i.ip);
            if (p) push(byIp, p.ip.toString(), n.id);
        });
    });
    return { byId, byName, byMac, byIp, byTag, bySerial, tagField };
}

// The matchers, strongest first. Each reads one cell of the row and answers
// the ids of the devices it names (none, one, or an ambiguous several).
function csvMatchers(ix) {
    const list = [
        { key: 'id', label: 'ID', find: (v) => ix.byId.get(String(v).trim()) || [] }
    ];
    if (ix.tagField) list.push({ key: 'assetTag', label: ix.tagField.label, find: (v) => ix.byTag.get(csvLower(v)) || [] });
    list.push(
        { key: 'if:mac', label: 'MAC', find: (v) => { const m = normMac(v); return m.length === 12 ? ix.byMac.get(m) || [] : []; } },
        { key: 'if:ip', label: 'IP', find: (v) => { const s = String(v).trim(); const p = parseValidCIDR(s); const ip = p ? p.ip : parseIpText(s); return ip ? ix.byIp.get(ip.toString()) || [] : []; } },
        { key: 'name', label: 'Name', plain: true, find: (v) => ix.byName.get(csvLower(v)) || [] }
    );
    return list;
}
function csvMatch(vals, matchers) {
    for (const m of matchers) {
        const v = vals[m.key];
        if (v == null || !String(v).trim()) continue;
        const hits = m.find(v);
        if (hits.length === 1) return { nodeId: hits[0], by: m };
        if (hits.length > 1) return { ambiguous: hits.length, by: m };
    }
    return null;
}

// Shown in the review as it would be on the map.
function csvShow(key, v) {
    if (key === 'portScheme' || key === 'if:bond' || key === 'access') return csvTarget(key).field.toText(v);
    if (key === 'lk:uplink') return v === 'primary' ? t('Primary') : v === 'backup' ? t('Back-up') : '';
    // Nothing stored is full depth, not a blank.
    if (key === 'rackDepth') return t(v === 'half' ? 'half depth' : 'full depth');
    if (v === undefined || v === null) return '';
    if (key === 'type') return typeName(v);
    if (key === 'nat' || key === 'if:wireless') return v ? t('Yes') : t('No');
    if (/^x:/.test(key)) { const tg = csvTarget(key); return tg && tg.def.kind === 'yesno' ? (v ? t('Yes') : t('No')) : String(v); }
    if (key === 'lk:medium') return MEDIUM_NAMES[v] || String(v);
    // A network by its SSID, a band's list by theirs, a radio by its names.
    if (key === 'lk:wifi.ssid') return wifiLabel(wifiById(v)) || String(v);
    if (key === 'providers' || key === 'lk:providers' || key === 'grp:providers') return (Array.isArray(v) ? v : [v]).map((id) => providerLabel(providerById(id)) || String(id)).join(', ');
    if (/^if:radio\.ssids_/.test(key)) return v.length ? v.map((id) => wifiLabel(wifiById(id)) || id).join(', ') : 'none';
    if (key === 'if:radio.standard') return wifiStandardName(v);
    if (key === 'lk:wifi.band') return wifiBandName(v);
    if (key === 'lk:wifi.signal') return `${v} dBm`;
    return String(v);
}
// Equal as the field means it: two spellings of one MAC or one address are
// the same value.
function csvSame(key, a, b) {
    if (key === 'portScheme' || key === 'if:bond' || key === 'access') { const f = csvTarget(key).field; return f.toText(a) === f.toText(b); }
    if (key === 'if:mac') return normMac(a) === normMac(b);
    if (key === 'if:ip') {
        const x = parseValidCIDR(String(a || '').trim()), y = parseValidCIDR(String(b || '').trim());
        if (x && y) return x.ip.toString() === y.ip.toString() && x.prefix === y.prefix;
    }
    if (key === 'nat' || key === 'if:wireless') return !!a === !!b;
    if (/^x:/.test(key)) { const tg = csvTarget(key); return tg ? customText(tg.def, a) === customText(tg.def, b) : a === b; }
    if (key === 'notes') return String(a || '') === String(b || '');
    // A providers list (v18): the same ids, in any order; none is [].
    if (key === 'providers' || key === 'lk:providers' || key === 'grp:providers') {
        const ids = (v) => (Array.isArray(v) ? v : v ? [v] : []).slice().sort().join('\n');
        return ids(a) === ids(b);
    }
    // A band's SSID list: none ([]) is not the default (no list).
    if (/^if:radio\.ssids_/.test(key)) return JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);
    return String(a == null ? '' : a).trim() === String(b == null ? '' : b).trim();
}

// A port on `node` as a sheet names it: an interface's name or id (a
// faceplate port's name follows the switch's scheme, "Gi1/0/12"), or, on a
// switch or AP, the number at the end of whatever the sheet calls it ("12",
// "port 12"), counted from the scheme's first number (portIdByText).
// -> { id } | { error } | { id: null } for blank.
function csvPortOn(node, text) {
    const v = String(text == null ? '' : text).trim();
    if (!v) return { id: null };
    const low = v.toLowerCase();
    const hit = getInterfaces(node).find((i) => i.id === v || String(i.name || '').toLowerCase() === low);
    if (hit) return { id: hit.id };
    const id = portIdByText(node, v);
    if (id) return { id };
    return { error: t('{name} has no port {port}.', { name: node.name || node.id, port: v }) };
}

// A faceplate port holds one cable. A NIC is not refused a second one: the
// map draws a router serving several hosts on one interface (a switch nobody
// drew) and an AP's radio serving every client, and a sheet that says so is
// read as it says.
const csvIsSocket = (node, id) => hasPortGrid(node) && /^p\d+$/.test(id || '');

// The interface in `list` holding the row's MAC, or else its address (the
// address alone, as the matcher compares it). -> { iface } | { split: true }
// when the MAC is on one interface and the address on another | {}.
function csvIfaceByAddress(list, v) {
    const mac = v['if:mac'] ? normMac(v['if:mac']) : '';
    const byMac = mac.length === 12 ? list.find((i) => normMac(i.mac) === mac) : null;
    const want = v['if:ip'] ? parseValidCIDR(String(v['if:ip']).trim()) : null;
    const byIp = want ? list.find((i) => { const p = parseValidCIDR(String(i.ip || '').trim()); return p && p.ip.toString() === want.ip.toString(); }) : null;
    if (byMac && byIp && byMac !== byIp) return { split: true };
    return { iface: byMac || byIp || null };
}

// opts.createGroups: make the groups a device row names that the map lacks
// (the review's tick). Off, those rows apply without their group, and the
// plan lists the paths (missingGroups) for the review to offer.
function csvPlan(sheet, mapping, opts = {}) {
    // The columns the user asked to make, made for the length of the plan:
    // their values are read and reviewed as any column's, and Apply makes
    // them first (op.column).
    const fresh = csvNewColumns(sheet, mapping);
    const held = _csvPending;
    _csvPending = fresh.defs;
    try {
        const plan = csvPlanMapped(sheet, fresh.mapping, opts);
        plan.newColumns = fresh.defs;
        if (fresh.errors.length) plan.errors = fresh.errors.concat(plan.errors);
        else if (fresh.defs.length) plan.ops = fresh.defs.map((def) => ({ column: def })).concat(plan.ops);
        return plan;
    } finally {
        _csvPending = held;
    }
}
function csvPlanMapped(sheet, mapping, opts = {}) {
    const kind = csvSheetKind(mapping);
    // observed: rows read out of an ARP table or a lease list (seenSheet),
    // whose names never rename a device on the map.
    const empty = { kind, rows: [], ops: [], counts: { add: 0, change: 0, same: 0, conflict: 0 }, errors: [], newIds: [], touchedIds: [], observed: !!sheet.observed,
        createGroups: !!opts.createGroups, newGroups: [], missingGroups: [] };
    if (kind === 'mixed') return Object.assign(empty, { errors: [t('Map either device columns or cable columns: a sheet is one or the other.')] });
    if (kind === 'mixed-ports') return Object.assign(empty, { errors: [t(CSV_MIXED_PORTS)] });
    if (kind === 'mixed-subnets') return Object.assign(empty, { errors: [t(CSV_MIXED_SUBNETS)] });
    if (kind === 'mixed-groups') return Object.assign(empty, { errors: [t(CSV_MIXED_GROUPS)] });
    if (kind === 'mixed-wifi') return Object.assign(empty, { errors: [t(CSV_MIXED_WIFI)] });
    if (kind === 'mixed-providers') return Object.assign(empty, { errors: [t(CSV_MIXED_PROVIDERS)] });
    if (kind === 'mixed-searches') return Object.assign(empty, { errors: [t(CSV_MIXED_SEARCHES)] });
    if (kind === 'mixed-watch') return Object.assign(empty, { errors: [t(CSV_MIXED_WATCH)] });
    if (kind === 'mixed-lists') return Object.assign(empty, { errors: [t(CSV_MIXED_LISTS)] });
    if (!mapping.some(Boolean)) return Object.assign(empty, { errors: [t('Pick what at least one column is.')] });
    // A depth column whose heading asks "half depth?" answers the opposite
    // question to rackDepth's parser, which reads a yes as full depth: its
    // yes and no are turned round here, where the heading is still known.
    const halfCols = new Set(mapping.map((key, col) => (key === 'rackDepth' && sheet.hasHeadings && csvIsHalfHeading(sheet.headers[col]) ? col : -1)).filter((c) => c >= 0));
    // A date column's cells as its order reads them (csvDateColumn), and
    // what the review says of a column that did not settle it.
    empty.notes = [];
    const dateCols = new Map();
    mapping.forEach((key, col) => {
        if (!csvIsDateKey(key)) return;
        const read = csvDateColumn(sheet.rows.map((r) => r[col]));
        const column = sheet.hasHeadings ? sheet.headers[col] : csvTargetLabel(csvTarget(key));
        if (read.order) dateCols.set(col, read.cells);
        else if (read.mixed) empty.notes.push(t('Dates in {column} are written both day first and month first: check them before applying.', { column }));
        else if (read.ambiguous) empty.notes.push(t(csvMonthFirst() ? 'Dates in {column} read as month/day: nothing in the column says which comes first.' : 'Dates in {column} read as day/month: nothing in the column says which comes first.', { column }));
    });
    // Each row as { key: text } over its mapped, non-blank cells, and the
    // mapped columns it leaves blank (blanks), which only a new device reads.
    const rows = sheet.rows.map((cells, index) => {
        const vals = {}, blanks = [];
        mapping.forEach((key, col) => {
            if (!key) return;
            const cell = dateCols.has(col) ? dateCols.get(col)[index] : cells[col];
            let raw = cell == null ? '' : String(cell);
            if (key === 'rackDepth' && halfCols.has(col)) raw = csvHalfAnswer(raw);
            if (raw.trim()) vals[key] = raw; else blanks.push(key);
        });
        return { index, vals, blanks };
    });
    if (kind === 'ports') return csvPlanPorts(rows, empty);
    if (kind === 'subnets') return csvPlanSubnets(rows, empty);
    if (kind === 'groups') return csvPlanGroups(rows, empty);
    if (kind === 'wifi') return csvPlanWifi(rows, empty);
    if (kind === 'providers') return csvPlanProviders(rows, empty);
    if (kind === 'watch') return csvPlanWatch(rows, empty);
    if (kind === 'lists') return csvPlanLists(rows, empty);
    if (kind === 'searches') return csvPlanSearches(rows, empty);
    return kind === 'cables' ? csvPlanCables(rows, empty) : csvPlanDevices(rows, empty);
}
// A heading that asks "half depth?" (or "shallow?"), in English or the
// page's language. Its answers are a yes or no to that question.
const csvIsHalfHeading = (heading) => {
    const h = csvNorm(heading);
    return ['half depth', 'half', 'shallow', 'shallow depth', csvNorm(t('half depth'))].includes(h);
};
// A yes to "half depth?" is half, a no is full; anything else (the words
// "full" or "half" themselves) reads as it says.
const csvHalfAnswer = (raw) => {
    const v = csvLower(raw);
    return YES_RE.test(v) ? 'half' : NO_RE.test(v) ? 'full' : raw;
};
const CSV_MIXED_PORTS = 'A sheet of ports maps the device, the port and its label, VLANs or PoE. Leave the other columns unmapped.';
const CSV_MIXED_SUBNETS = 'A sheet of subnets maps only what a subnet has: its CIDR, name, VLAN, gateway and so on. Leave the other columns unmapped.';
const CSV_MIXED_GROUPS = 'A sheet of groups maps only what a group has: its id, name, kind, parent and height. Leave the other columns unmapped.';
const CSV_MIXED_WATCH = 'A sheet of watched addresses maps only what a watched address has: its name, address, group, the device it is reached through, providers, raise_issue, target and notes. Leave the other columns unmapped.';
const CSV_MIXED_LISTS = 'A sheet of address lists maps only what a list has: its name, addresses, the lists it may not reach, the lists it may reach and notes. Leave the other columns unmapped.';
const CSV_MIXED_PROVIDERS = 'A sheet of providers maps only what a provider has: its name, service, contact, phone, email, account, support hours and notes. Leave the other columns unmapped.';
const CSV_MIXED_SEARCHES = 'A sheet of saved searches maps only what a saved search has: its name, search, columns, sort, whether it is descending and whether the site report prints it. Leave the other columns unmapped.';
const CSV_MIXED_WIFI ='A sheet of Wi-Fi networks maps only what a Wi-Fi network has: its SSID, security, bands, subnet and whether it is hidden. Leave the other columns unmapped.';

// Counted per thing, not per row: the three interfaces.csv rows of one new
// device are one device added.
function csvFinish(plan, results) {
    plan.rows = results.sort((a, b) => a.index - b.index);
    const seen = { add: new Set(), change: new Set(), same: new Set(), conflict: new Set() };
    plan.rows.forEach((r) => { seen[r.status].add(r.status === 'conflict' ? `row:${r.index}` : (r.newGroup || r.nodeId || r.linkId || (r.netId && `net:${r.netId}`) || (r.grpId && `grp:${r.grpId}`) || (r.wifiId && `wf:${r.wifiId}`) || (r.pvId && `pv:${r.pvId}`) || (r.sqId && `sq:${r.sqId}`) || (r.waId && `wa:${r.waId}`) || (r.alId && `al:${r.alId}`) || `row:${r.index}`)); });
    Object.keys(seen).forEach((k) => { plan.counts[k] = seen[k].size; });
    return plan;
}

// ---- Devices ----
const CSV_IFACE_KEYS = ['if:id', 'if:name', 'if:ip', 'if:mac', 'if:wireless', 'if:bond', 'if:vlan', 'if:tagged'].concat(RADIO_CSV_PARTS.map((p) => 'if:radio.' + p.part));
// An interface's value of a column: its own field, or a part of its radio
// (field 'radio.ch_5g').
const csvIfaceValue = (iface, field) => (!iface ? undefined
    : field.startsWith('radio.') ? radioPartValue(radioOf(iface), field.slice(6)) : iface[field]);
// What a row sets on an interface, written onto it: its own fields as they
// are, its radio's parts laid over the radio it has (applyRadioParts). In
// place; the record is read back through the normalizer afterwards.
function csvSetIface(iface, set) {
    const parts = {};
    Object.keys(set).forEach((k) => { if (k.startsWith('radio.')) parts[k.slice(6)] = set[k]; else iface[k] = set[k]; });
    if (Object.keys(parts).length) {
        const radio = applyRadioParts(iface.radio, parts);
        if (radio) iface.radio = radio; else delete iface.radio;
    }
    return iface;
}

function csvPlanDevices(rows, plan) {
    const ix = csvIndex();
    // Addresses seen (plan.observed) are found by MAC or address only. A name
    // seen on the wire is not the register's: DHCP clients repeat theirs
    // (iPhone, android, raspberrypi), and one lease found by its name would
    // write its address and MAC over an unrelated device.
    const matchers = csvMatchers(ix).filter((m) => !(plan.observed && m.key === 'name'));
    // What earlier rows have already settled, so a later row that says
    // otherwise is a conflict rather than a silent overwrite.
    const nodeSets = new Map();     // nodeId -> { key: value } (existing devices)
    const ifaceOps = new Map();     // `${nodeId}\u0000${ifaceKey}` -> op.iface
    const fresh = new Map();        // group key -> { record, said: { key: value }, rows }
    const freshByName = new Map();  // lower name -> [group keys]
    const links = [];               // new cables
    const portsTaken = new Set();   // `${nodeId}\u0000${portId}` handed out by this plan
    const results = [];

    // ---- Pass 1: parse and match every row ----
    const parsed = rows.map(({ index, vals, blanks }) => {
        const r = { index, vals, blanks: blanks || [], values: {}, errors: [], notes: [] };
        Object.keys(vals).forEach((key) => {
            const tg = csvTarget(key);
            const res = tg.parse(vals[key]);
            if (res.error) {
                r.errors.push(res.needsPrefix
                    ? t('{value} needs its prefix (for example {value}/24): it is in no network on the map.', { value: String(vals[key]).trim() })
                    : t('{value} is not a valid {field}.', { value: String(vals[key]).trim() || '—', field: csvTargetLabel(tg) }));
            } else r.values[key] = res.value;
        });
        if (!Object.keys(vals).length) { r.blank = true; return r; }
        r.match = csvMatch(vals, matchers);
        if (plan.observed && !r.match && r.values.name && (ix.byName.get(csvLower(r.values.name)) || []).length) {
            r.notes.push(t('A device on the map is also called {name}: a name seen on the network is not used to find one.', { name: String(r.values.name).trim() }));
        }
        return r;
    });

    // A row with no id is one device per name: an IPAM export lists "srv1"
    // once per NIC, and each row made a device of its own, so the sheet made
    // two srv1 and a cable to srv1 then "named more than one device". The
    // rows meet as a device on the map found by its name does, each NIC its
    // own interface. Unless they say they are two boxes: another serial,
    // asset tag, type, vendor, model, firmware, location or group (what two NICs of one box
    // never disagree on) keeps a row its own device, and the review says so.
    // Names seen on the wire (plan.observed) never join rows: DHCP clients
    // repeat theirs. Nor does a row whose MAC is locally administered, for
    // the same reason in a client list saved with headings: a phone's
    // randomised Wi-Fi address is no sign of a second NIC on one box.
    const byNameRows = new Map();   // lower name -> the rows joined under it
    const differs = (rows, v, key) => !isBlank(v[key]) && rows.some((o) => !isBlank(o.values[key]) && csvLower(o.values[key]) !== csvLower(v[key]));
    const apartKeys = ['assetTag', 'serial', 'type', 'vendor', 'model', 'os', 'location', 'group'];
    const randomMac = (v) => macIsLocal(v['if:mac']);
    const nameCount = new Map();
    parsed.forEach((r) => {
        if (r.blank || r.match || r.values.id || !r.values.name) return;
        const k = csvLower(r.values.name);
        nameCount.set(k, (nameCount.get(k) || 0) + 1);
    });
    // The new devices the sheet names, before any is planned, so a device can
    // be cabled to a switch further down the same sheet.
    parsed.forEach((r) => {
        if (r.blank || r.match) return;
        let group = r.values.id ? `id:${r.values.id}` : `row:${r.index}`;
        let nameKey = !r.values.id && !plan.observed && r.values.name ? csvLower(r.values.name) : '';
        if (nameKey && randomMac(r.values)) {
            if (nameCount.get(nameKey) > 1) r.notes.push(t('Another row is also called {name}, but this MAC is randomised (locally administered): added as a device of its own.', { name: String(r.values.name).trim() }));
            nameKey = '';
        }
        if (nameKey) {
            const held = byNameRows.get(nameKey);
            if (!held) byNameRows.set(nameKey, [r]);
            const other = held ? apartKeys.filter((key) => differs(held, r.values, key)) : [];
            if (other.length) {
                r.notes.push(t('Another row is also called {name}, with another {fields}: added as a device of its own.', { name: String(r.values.name).trim(), fields: other.map((key) => csvTargetLabel(csvTarget(key))).join(', ') }));
            } else {
                if (held) { held.push(r); r.notes.push(t('Another row names {name} too: read as one device.', { name: String(r.values.name).trim() })); }
                group = `name:${nameKey}`;
                r.byName = true;
            }
        }
        r.group = group;
        if (r.values.name) {
            const k = csvLower(r.values.name);
            const list = freshByName.get(k) || [];
            if (!list.includes(group)) list.push(group);
            freshByName.set(k, list);
        }
    });
    const groupIds = new Set(parsed.filter((r) => r.group).map((r) => r.group));
    // Said for the whole plan as well as on each row, since joining rows
    // changes how many devices the sheet adds.
    const joined = [...byNameRows.values()].filter((list) => list.length > 1);
    if (joined.length) {
        (plan.notes = plan.notes || []).push(t('Rows that share a name are read as one device each: {names}.',
            { names: joined.map((list) => `${String(list[0].values.name).trim()} (${list.length})`).join(', ') }));
    }

    // An anchor (the switch column) is a device on the map or a new one in
    // the sheet: by id, then by name; two of either is ambiguous.
    const anchorOf = (text) => {
        const v = String(text).trim();
        if (ix.byId.has(v)) return { nodeId: v };
        if (groupIds.has(`id:${v}`)) return { group: `id:${v}` };
        const onMap = ix.byName.get(csvLower(v)) || [];
        const inSheet = freshByName.get(csvLower(v)) || [];
        if (onMap.length + inSheet.length > 1) return { error: t('{name} names more than one device.', { name: v }) };
        if (onMap.length) return { nodeId: onMap[0] };
        if (inSheet.length) return { group: inSheet[0] };
        return { error: t('No device called {name}.', { name: v }) };
    };

    // ---- Pass 2: plan each row, anchors before what hangs off them ----
    // A row is planned whole into a draft; only a row with no conflict is
    // committed. Rows whose switch is a new device still to be made wait for
    // it (in rounds), so the order of the sheet does not matter.
    const pending = parsed.filter((r) => !r.blank);
    // ifaceAlias: `${nodeId}\u0000${sheet's interface id}` -> the id the
    // device has for that port (found by its name), so a bond naming its
    // members by the sheet's ids names the device's own.
    // groupMaker: paths resolved against the map's groups and the ones this
    // plan makes (only with plan.createGroups); missing: the paths it lacks.
    const ctx = { ix, nodeSets, ifaceOps, fresh, links, portsTaken, late: [], observed: plan.observed, ifaceAlias: new Map(),
        groupMaker: groupPathMaker(state.groups), createGroups: plan.createGroups, missingGroups: new Set(), hosts: [] };
    while (pending.length) {
        let progress = true;
        while (pending.length && progress) {
            progress = false;
            for (let i = 0; i < pending.length; i++) {
                const r = pending[i];
                const sw = r.values['cab:switch'];
                const a = sw ? anchorOf(sw) : null;
                // Waits while its anchor is a new device not made yet but still
                // to come; a new device's own row never waits on itself.
                if (a && a.group && a.group !== r.group && !fresh.has(a.group) && pending.some((p) => p !== r && p.group === a.group)) continue;
                pending.splice(i, 1); i--;
                progress = true;
                results.push(csvPlanDeviceRow(r, a, ctx));
            }
        }
        if (!pending.length) break;
        // Only a cycle is left: new devices each waiting on another, as two
        // new switches cabled to each other are. The first is made now with
        // its cable put off, and the rest of the cycle follows from it.
        results.push(csvPlanDeviceRow(pending.shift(), { late: true }, ctx));
    }
    // The put-off cables, now that every device is made. Their rows are
    // committed already, so what stops one is said on the row.
    ctx.late.forEach(({ r, out, existing, record, type, own, selfName }) => {
        const sw = r.values['cab:switch'];
        const cab = csvCable(ctx, { anchor: sw ? anchorOf(sw) : null, v: r.values, existing, record, type, group: r.group, own, selfName });
        if (cab.why) { out.notes.push(cab.why); return; }
        out.notes.push(...cab.notes);
        if (cab.change) out.changes.push(cab.change);
        csvCommitCable(ctx, cab);
        if (existing && (cab.link || (cab.fills || []).length)) out.status = 'change';
    });
    // What the committed rows' VMs and containers run on, now that every
    // device the sheet makes is made.
    csvPlanHosts(ctx, anchorOf);

    // ---- The ops, from what was committed ----
    // The groups to make: those a committed row ended up in, and the groups
    // above them; one only a conflicting row named is not made.
    const used = new Set();
    const made = ctx.groupMaker.made;
    const madeById = new Map(made.map((g) => [g.id, g]));
    const want = (id) => { for (let g = madeById.get(id); g && !used.has(g.id); g = madeById.get(g.parent)) used.add(g.id); };
    fresh.forEach((f) => want(f.record.group));
    nodeSets.forEach((set) => want(set.group));
    plan.newGroups = made.filter((g) => used.has(g.id));
    plan.newGroups.forEach((g) => plan.ops.push({ grp: { create: g } }));
    plan.missingGroups = [...ctx.missingGroups];
    const records = [...fresh.values()].map((f) => f.record);
    csvLayout(records, links, new Set([...fresh.values()].filter((f) => f.placed).map((f) => f.record.id)));
    records.forEach((rec) => plan.ops.push({ create: rec }));
    nodeSets.forEach((set, nodeId) => {
        const node = getNode(nodeId);
        const keys = Object.keys(set).filter((k) => !csvSame(k, csvNodeValue(node, k), set[k]));
        if (!keys.length) return;
        const op = { nodeId, set: {}, drop: [] };
        keys.forEach((k) => { op.set[k] = set[k]; });
        if (op.set.type && op.set.type !== 'cloud' && node.siteRef) op.drop.push('siteRef');
        plan.ops.push(op);
    });
    ifaceOps.forEach((op) => {
        // A bond's members as this device calls them: cables.csv before
        // interfaces.csv makes the NAS's eno2 under an id of its own, and the
        // bond row still says n2.
        if (op.set.bond) op.set.bond = { mode: op.set.bond.mode, members: op.set.bond.members.map((m) => ctx.ifaceAlias.get(`${op.nodeId}\u0000${m}`) || m) };
        if (op.create || Object.keys(op.set).length) plan.ops.push({ iface: op });
    });
    links.forEach((l) => plan.ops.push({ link: l }));
    // The order of a device's interfaces, when the sheet names every one it
    // will have by id: interfaces.csv lists them in the device's order, and
    // that order means something (the first address is the one a switch
    // behind the device borrows, the first network the one it inherits
    // from). Imported after devices.csv, which brings only the uplink's NIC,
    // a router came back with its WAN first. Set last, once the NICs this
    // sheet adds exist.
    const named = new Map();
    results.forEach((res) => {
        if (res.status === 'conflict' || !res.nodeId || !res.ifaceId) return;
        const list = named.get(res.nodeId) || [];
        if (!list.includes(res.ifaceId)) list.push(res.ifaceId);
        named.set(res.nodeId, list);
    });
    named.forEach((ids, nodeId) => {
        const now = (getNode(nodeId).interfaces || []).map((i) => i.id);
        ifaceOps.forEach((op) => { if (op.nodeId === nodeId && op.create && !now.includes(op.id)) now.push(op.id); });
        if (ids.length < 2 || ids.length !== now.length || !ids.every((id) => now.includes(id)) || ids.join() === now.join()) return;
        plan.ops.push({ order: { nodeId, ids } });
    });
    plan.newIds = records.map((r) => r.id);
    plan.touchedIds = [...new Set(results.filter((r) => r.status === 'change').map((r) => r.nodeId).filter(Boolean))];
    return csvFinish(plan, results);
}

// A row found by a weak key (its address, or its name) that says, in the
// same breath, that it is some other box: an asset tag or a serial number
// that is not this device's, or, found by its address, two of another MAC,
// another name and another type. Followed, the row turned PC-13 into a new
// NAS-02 because the NAS had been given PC-13's old address, and its cable
// on PC-13's port came with it. A conflict instead, with what disagrees:
// the person reading the review knows which of the two is right. One of
// them alone is an edit, not another device: a NIC swapped for one with a
// new MAC, or a device renamed, keeps its address.
// -> the reason, or null when nothing contradicts the match.
function csvAnotherDevice(node, by, v) {
    if (by !== 'if:ip' && by !== 'name') return null;
    const differ = [];
    const textDiffers = (key) => !isBlank(v[key]) && !isBlank(node[key]) && csvLower(v[key]) !== csvLower(node[key]);
    if (textDiffers('assetTag')) differ.push(csvTargetLabel(csvTarget('assetTag')));
    if (textDiffers('serial')) differ.push(csvTargetLabel(csvTarget('serial')));
    if (by === 'if:ip') {
        const mac = v['if:mac'] ? normMac(v['if:mac']) : '';
        const macs = getInterfaces(node).map((i) => normMac(i.mac)).filter((m) => m.length === 12);
        const identity = [];
        if (mac.length === 12 && macs.length && !macs.includes(mac)) identity.push('MAC');
        if (v.name && csvLower(v.name) !== csvLower(node.name)) identity.push(t('Name'));
        if (v.type && v.type !== node.type) identity.push(t('Type'));
        if (identity.length >= 2) differ.push(...identity);
    }
    if (!differ.length) return null;
    return t('Found {name} by {key} only, but the row\'s {fields} belong to another device. Correct the sheet or the map so the two agree.',
        { name: node.name || node.id, key: by === 'name' ? t('Name') : 'IP', fields: differ.join(', ') });
}

// One row, planned into a draft and committed only when nothing in it is a
// conflict. -> the review row.
function csvPlanDeviceRow(r, anchor, ctx) {
    const { nodeSets, fresh } = ctx;
    const out = { index: r.index, name: r.vals.name ? String(r.vals.name).trim() : '', status: 'same', changes: [], notes: r.notes, why: '' };
    const conflict = (why) => Object.assign(out, { status: 'conflict', why });
    if (r.errors.length) return conflict(r.errors.join(' '));
    if (r.match && r.match.ambiguous) {
        const by = r.match.by.plain ? t(r.match.by.label) : r.match.by.label;
        return conflict(t('Matches {n} devices by {key}: add an id or a MAC to say which.', { n: r.match.ambiguous, key: by }));
    }

    const v = r.values;
    const existing = r.match ? getNode(r.match.nodeId) : null;
    let group = null, record;
    if (existing) {
        out.nodeId = existing.id;
        out.name = existing.name || existing.id;
        const other = ctx.observed ? null : csvAnotherDevice(existing, r.match.by.key, v);
        if (other) return conflict(other);
        record = existing;
    } else {
        group = fresh.get(r.group);
        if (!group) {
            const type = v.type || 'custom';
            const rec = newNodeRecord(type, 0, 0);
            // Only what the sheet says: the type's seed addresses were nobody's
            // answer (Add devices' rule), and its interfaces stay only when the
            // sheet does not list the device's own. A new AP's default radio
            // likewise (js/model.js "Wi-Fi"): a sheet that leaves the radio
            // columns blank, or has none, said nothing about it.
            rec.interfaces.forEach((f) => { f.ip = ''; delete f.radio; });
            // And a column the sheet has but leaves blank is its answer too:
            // blank, not the type's seed. A camera exported with no allowed
            // ports came back allowing only 554 (p2-report's round trip).
            r.blanks.forEach((key) => {
                const tg = csvTarget(key);
                // (A blank name keeps the default one: a device needs a label.)
                if (tg && tg.group === 'device' && key !== 'name' && typeof rec[key] === 'string') rec[key] = '';
            });
            if (v.id) rec.id = String(v.id).trim();
            group = { record: rec, said: {}, rows: [], placed: Number.isFinite(v.x) && Number.isFinite(v.y), ownIfaces: false };
        }
        record = group.record;
        if (!r.vals.name && !group.said.name && !v['if:ip'] && !v['if:mac'] && !v.id) {
            return conflict(t('Nothing to find or name this device by: map a name, an address or an id.'));
        }
        out.name = v.name || record.name;
    }

    // ---- Device fields ----
    const draftSets = {};
    const said = existing ? (nodeSets.get(existing.id) || {}) : group.said;
    for (const key of Object.keys(v)) {
        const tg = csvTarget(key);
        // The id is what a row is matched on (or what a new device is
        // called inside), never something written over a device's own.
        if (tg.group !== 'device' || key === 'id') continue;
        // Where it sits: below, once the rest of the row is read.
        if (key === 'group' || RACK_KEYS.includes(key)) continue;
        // What it runs on: once every row is read (csvPlanHosts).
        if (key === 'host') continue;
        // Matched by its name: the name is the key, and a sheet that spells
        // it in another case is not asking for a rename.
        if (key === 'name' && existing && r.match.by.key === 'name') continue;
        // Likewise a new device whose rows were joined by their name.
        if (key === 'name' && !existing && r.byName && Object.prototype.hasOwnProperty.call(said, 'name')) continue;
        // A name seen on the wire is what the device calls itself, not what
        // the register calls it: said, never written over (see "Paste
        // anything" below).
        if (key === 'name' && existing && ctx.observed) {
            if (csvLower(v.name) !== csvLower(existing.name)) out.notes.push(t('Seen as {name}.', { name: String(v.name).trim() }));
            continue;
        }
        const value = v[key];
        if (Object.prototype.hasOwnProperty.call(said, key) && !csvSame(key, said[key], value)) {
            return conflict(t('Another row sets {field} to {value}.', { field: csvTargetLabel(tg), value: csvShow(key, said[key]) }));
        }
        const type = draftSets.type || said.type || record.type;
        if (key === 'nat' && !isRoutingDevice(type)) { out.notes.push(t('Only a routing device does NAT.')); continue; }
        if (key === 'portScheme' && !hasPortGrid({ type })) { if (value) out.notes.push(t('Only a switch or an access point has numbered ports.')); continue; }
        // PoE as the schema writes it (document v16): said, not stored.
        if (key === 'poeBudget' && !hasPortGrid({ type })) { out.notes.push(t('Only a switch or an access point has a PoE budget.')); continue; }
        if (key === 'poeDraw' && !canDrawPoe(type)) { out.notes.push(t('A cloud, a VM or a container draws no PoE.')); continue; }
        // Declared power likewise (v23): its host's figure covers it.
        if ((key === 'powerW' || key === 'powerHours') && !canHoldPower({ type })) { if (value !== null) out.notes.push(t('A cloud, a VM or a container has no power figure of its own.')); continue; }
        // The face the device's type already has is not stored (asPortsFace):
        // a sheet this page wrote says every rack device's face, and reading
        // it back must not list each one as a change.
        if (key === 'portsFace') {
            if (isVirtualType(type)) continue;
            const own = asPortsFace(value, { type });
            draftSets[key] = own;
            if (existing && !csvSame(key, existing[key], own)) out.changes.push({ field: csvTargetLabel(tg), before: csvShow(key, portsFaceOf(existing)), after: csvShow(key, value) });
            continue;
        }
        draftSets[key] = value;
        if (existing && !csvSame(key, csvNodeValue(existing, key), value)) out.changes.push({ field: csvTargetLabel(tg), before: csvShow(key, csvNodeValue(existing, key)), after: csvShow(key, value) });
    }

    // ---- Where it sits ----
    const placeWhy = csvPlanPlace(v, existing, record, said, draftSets, out, ctx);
    if (placeWhy) return conflict(placeWhy);

    // ---- The interface the row is about ----
    const ifaceVals = CSV_IFACE_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(v, k));
    let ifaceDraft = null;
    if (ifaceVals.length) {
        const list = existing ? (existing.interfaces || []) : record.interfaces;
        const named = v['if:name'] ? String(v['if:name']).trim() : '';
        // A new device whose rows name its interfaces has those, not its
        // type's: interfaces.csv rows for it rebuild it as it was.
        const ownList = !existing && (v['if:id'] || named);
        let iface = null, key, madeName = '';
        const pool = ownList && !group.ownIfaces ? [] : list;
        const byName = named ? pool.filter((i) => csvLower(i.name) === csvLower(named)) : [];
        if (v['if:id']) {
            iface = pool.find((i) => i.id === String(v['if:id']).trim()) || null;
            // An interface id this device lacks, but a name it has once: the
            // same port under the id another map gave it. devices.csv carries
            // the first interface's name and not its id, so a map rebuilt from
            // devices.csv then given interfaces.csv would otherwise grow a
            // second eth0 with the first one's address on every device.
            if (!iface && existing && byName.length === 1) {
                iface = byName[0];
                ctx.ifaceAlias.set(`${existing.id}\u0000${String(v['if:id']).trim()}`, iface.id);
            }
            key = `id:${String(v['if:id']).trim()}`;
        } else if (named) {
            iface = byName[0] || null;
            key = `name:${csvLower(named)}`;
        } else {
            // No interface named: the one the row's MAC or address is on (the
            // row may have been found by it), else the first. Writing the
            // second NIC's address onto the first would leave two NICs on one
            // address and lose the first one's.
            const on = csvIfaceByAddress(list, v);
            if (on.split) return conflict(t('{mac} and {ip} are on different interfaces of {name}: add the interface to say which.', { mac: fmtColonSafe(v['if:mac']), ip: String(v['if:ip']), name: record.name || record.id }));
            iface = on.iface || list[0] || null;
            key = iface ? `id:${iface.id}` : 'first';
            // Another row of a new device joined by its name (srv1's second
            // NIC): the first interface it says nothing against, else one of
            // its own, rather than the first one's MAC written over.
            if (!existing && r.byName && group.rows.length && !on.iface) {
                iface = list.find((i) => ifaceVals.every((k) => {
                    const before = csvIfaceValue(i, k.slice(3));
                    return before === undefined || isBlank(String(before)) || csvSame(k, before, v[k]);
                })) || null;
                key = iface ? `id:${iface.id}` : `row:${r.index}`;
                if (!iface) {
                    let n = list.length;
                    while (list.some((i) => csvLower(i.name) === `eth${n}`)) n++;
                    madeName = `eth${n}`;
                }
            }
        }
        // One key per interface of a device on the map, however the rows
        // name it, so two rows about one port meet in one op.
        if (existing && iface) key = `id:${iface.id}`;
        const nodeKey = existing ? existing.id : `new:${r.group}`;
        const held = ctx.ifaceOps.get(`${nodeKey}\u0000${key}`) || (iface && ctx.ifaceOps.get(`${nodeKey}\u0000id:${iface.id}`));
        ifaceDraft = { nodeId: existing ? existing.id : record.id, id: iface ? iface.id : (held ? held.id : (v['if:id'] ? String(v['if:id']).trim() : nextId('i'))),
            name: iface ? iface.name : (named || (held && held.name) || madeName || 'eth0'), create: !iface && !held, set: {}, key: `${nodeKey}\u0000${key}`, ownList };
        if (held) { ifaceDraft.create = held.create; ifaceDraft.id = held.id; }
        const ifLabel = ifaceDraft.name;
        for (const k of ifaceVals) {
            const field = k.slice(3);
            if (field === 'id') continue;
            const value = v[k];
            if (held && Object.prototype.hasOwnProperty.call(held.set, field) && !csvSame(k, held.set[field], value)) {
                return conflict(t('Another row sets {field} to {value}.', { field: `${ifLabel} ${csvTargetLabel(csvTarget(k))}`, value: csvShow(k, held.set[field]) }));
            }
            if (field === 'name' && iface && iface.name === value) continue;
            if (field === 'name' && !iface) continue;   // it names the interface being made
            // A VLAN is a wired interface's (IFACE_FIELDS): on a wireless
            // one, as this row leaves it, the cell is passed over, and the
            // row says so (as a PoE budget on a PC does).
            if (field === 'vlan' || field === 'tagged') {
                const wl = Object.prototype.hasOwnProperty.call(ifaceDraft.set, 'wireless') ? ifaceDraft.set.wireless
                    : iface ? iface.wireless : (held && held.set && Object.prototype.hasOwnProperty.call(held.set, 'wireless') ? held.set.wireless : undefined);
                if (ifaceIsWireless({ wireless: wl, name: iface ? iface.name : ifaceDraft.name })) {
                    const note = t('Only a wired interface has a VLAN of its own.');
                    if (!out.notes.includes(note)) out.notes.push(note);
                    continue;
                }
            }
            const before = csvIfaceValue(iface, field);
            // A new device's interface was filled in by an earlier row of
            // the same device: saying otherwise now is the same conflict.
            if (!existing && iface && before !== undefined && !isBlank(String(before)) && !csvSame(k, before, value)) {
                return conflict(t('Another row sets {field} to {value}.', { field: `${ifLabel} ${csvTargetLabel(csvTarget(k))}`, value: csvShow(k, before) }));
            }
            if (iface && csvSame(k, before, value)) continue;
            ifaceDraft.set[field] = value;
            if (existing) out.changes.push({ field: `${ifLabel} · ${csvTargetLabel(csvTarget(k))}`, before: csvShow(k, before), after: csvShow(k, value) });
        }
        if (existing && ifaceDraft.create) out.changes.unshift({ field: csvTargetLabel(csvTarget('if:name')), before: '', after: ifLabel });
        // Named by its id (interfaces.csv): where it comes in the device's
        // list is the sheet's order (see csvPlanDevices' end).
        if (existing && v['if:id']) out.ifaceId = ifaceDraft.id;
    }

    // ---- Cabling ----
    // This device's end of the cable: the port the sheet names for it, else
    // the NIC the row is about. Left to the binder, a router's LAN cable
    // lands on whichever NIC is free, which is its WAN when the WAN cable is
    // still to come (cables.csv), and nothing would ever say so. A device
    // with a faceplate is the exception: its row's interface is a management
    // VLAN, not where a cable goes, so with no port named the binder picks.
    let own = null;
    if (v['cab:switch'] || v['cab:port']) {
        const grid = hasPortGrid({ type: draftSets.type || record.type });
        const text = v['cab:local'] ? String(v['cab:local']).trim() : '';
        if (text) {
            const low = text.toLowerCase();
            const pool = existing ? (existing.interfaces || []) : (ifaceDraft && ifaceDraft.ownList && !group.ownIfaces ? [] : record.interfaces);
            const hit = ifaceDraft && (ifaceDraft.id === text || csvLower(ifaceDraft.name) === low) ? { id: ifaceDraft.id }
                : pool.find((i) => i.id === text || csvLower(i.name) === low);
            // A faceplate port by its number, counted from this device's
            // own scheme (the one this row sets, else the one it has).
            const scheme = Object.prototype.hasOwnProperty.call(draftSets, 'portScheme') ? draftSets.portScheme : record.portScheme;
            const byNumber = !hit && grid ? portIdByText({ type: draftSets.type || record.type, portScheme: scheme }, text) : null;
            if (hit) own = hit.id;
            else if (byNumber) own = byNumber;
            else return conflict(t('{name} has no port {port}.', { name: draftSets.name || record.name || record.id, port: text }));
        } else if (ifaceDraft && !grid) own = ifaceDraft.id;
    }
    // A row whose switch is a new device still waiting on this one (two new
    // switches each naming the other, which is how devices.csv writes any two
    // cabled switches) is planned now and cabled once the other one is made.
    let cab = { notes: [] };
    if ((v['cab:switch'] || v['cab:port']) && anchor && anchor.late) {
        ctx.late.push({ r, out, existing, record, type: draftSets.type || record.type, own, selfName: draftSets.name || record.name });
    } else if (v['cab:switch'] || v['cab:port']) {
        cab = csvCable(ctx, { anchor, v, existing, record, type: draftSets.type || record.type, group: r.group, own, selfName: draftSets.name || record.name });
        if (cab.why) return conflict(cab.why);
    }
    out.notes.push(...cab.notes);
    if (cab.change) out.changes.push(cab.change);

    // ---- Status, and the commit ----
    if (!existing) {
        out.status = 'add';
        out.newGroup = r.group;
    } else {
        const anyDevice = Object.keys(draftSets).some((k) => !csvSame(k, csvNodeValue(existing, k), draftSets[k]));
        const anyIface = ifaceDraft && (ifaceDraft.create || Object.keys(ifaceDraft.set).length);
        out.status = anyDevice || anyIface || cab.link || (cab.fills || []).length ? 'change' : 'same';
    }
    if (existing) {
        nodeSets.set(existing.id, Object.assign(nodeSets.get(existing.id) || {}, draftSets));
    } else {
        Object.keys(draftSets).forEach((k) => {
            group.said[k] = draftSets[k];
            if (k === 'x' || k === 'y') record[k] = Math.round(draftSets[k]);
            else csvSetNodeValue(record, k, draftSets[k]);
        });
        group.placed = Number.isFinite(group.said.x) && Number.isFinite(group.said.y);
        group.rows.push(r.index);
        fresh.set(r.group, group);
        out.name = record.name;
    }
    if (ifaceDraft) {
        if (existing) {
            const prev = ctx.ifaceOps.get(ifaceDraft.key);
            ctx.ifaceOps.set(ifaceDraft.key, prev ? Object.assign(prev, { set: Object.assign(prev.set, ifaceDraft.set) })
                : { nodeId: ifaceDraft.nodeId, id: ifaceDraft.id, name: ifaceDraft.name, create: ifaceDraft.create, set: ifaceDraft.set });
        } else {
            // A new device's interfaces are written straight into its record.
            if (ifaceDraft.ownList && !group.ownIfaces) { record.interfaces = []; group.ownIfaces = true; }
            let iface = record.interfaces.find((i) => i.id === ifaceDraft.id);
            if (!iface) { iface = { id: ifaceDraft.id, name: ifaceDraft.name, ip: '' }; record.interfaces.push(iface); }
            csvSetIface(iface, ifaceDraft.set);
            ctx.ifaceOps.set(ifaceDraft.key, { nodeId: record.id, id: iface.id, name: iface.name, create: false, set: {}, fresh: true });
        }
    }
    csvCommitCable(ctx, cab);
    if (Object.prototype.hasOwnProperty.call(v, 'host')) {
        ctx.hosts.push({ out, existing, record, group, text: v.host, type: draftSets.type || (existing ? (nodeSets.get(existing.id) || {}).type : group.said.type) || record.type });
    }
    if (!existing) {
        // What the new device will be, in one line for the review.
        const bits = [typeName(record.type)];
        record.interfaces.forEach((i) => { if (i.ip) bits.push(i.ip); if (!isBlank(i.mac)) bits.push(fmtColonSafe(i.mac)); });
        const inGroup = groupById(record.group, ctx.groupMaker.all());
        if (inGroup) bits.push(groupPath(inGroup, ctx.groupMaker.all()));
        out.changes = [{ field: '', before: '', after: bits.join(' · ') }].concat(out.changes.filter((c) => c.field === t('Cable')));
    }
    return out;
}

// A row's group and its place in a rack, into the row's draft. The group is
// a path: found on the map or among the groups this plan makes, or, missing
// and not to be made (the review's tick is off), left out with a note while
// the rest of the row applies. The rack fields apply in a rack only. A device
// moved out of a rack by the row leaves its units there behind (rackKeysLost),
// as it does in the device editor. -> the reason the row is a conflict, or ''.
function csvPlanPlace(v, existing, record, said, draftSets, out, ctx) {
    const label = (key) => csvTargetLabel(csvTarget(key));
    const all = ctx.groupMaker.all;
    let target;                     // the group it ends up in, when the row says
    let missing = false;            // the row names a group that is not made
    if (Object.prototype.hasOwnProperty.call(v, 'group')) {
        const text = String(v.group).trim();
        const r = ctx.groupMaker.resolve(text, ctx.createGroups);
        if (r.ambiguous) return t('{path} names more than one group: write its whole path.', { path: text });
        if (r.missing) {
            missing = true;
            ctx.missingGroups.add(r.missing);
            out.notes.push(t('There is no group {path} on the map. Tick the box above the rows to make it.', { path: r.missing }));
        } else if (r.group) {
            target = r.group;
            if (Object.prototype.hasOwnProperty.call(said, 'group') && said.group !== target.id) {
                const was = groupById(said.group, all());
                return t('Another row sets {field} to {value}.', { field: label('group'), value: was ? groupPath(was, all()) : '' });
            }
            draftSets.group = target.id;
            const now = existing ? groupOfNode(existing) : null;
            if (existing && (!now || now.id !== target.id)) out.changes.push({ field: label('group'), before: now ? groupPath(now) : '', after: groupPath(target, all()) });
        }
    }
    const keys = RACK_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(v, k));
    // A group this import makes from a path, that a row gives units in, is
    // a rack: the path's last name ("A02 Compute") rarely says so, and
    // leaving it custom would drop every unit the sheet holds. Only a group
    // the plan made and nothing named a kind for; one on the map keeps its.
    if (target && keys.length && !isRackGroup(target) && target.kind === 'custom' && ctx.groupMaker.made.includes(target)) {
        target.kind = 'rack';
        target.uHeight = RACK_U_DEFAULT;
        target.width = RACK_WIDTH_DEFAULT;
    }
    const placeIn = target || (existing ? groupOfNode(existing) : groupById(record.group, all()));
    // Units in a rack the sheet names but nobody made are that rack's, not
    // the one the device is in now: they wait with the group.
    if (missing) return '';
    if (keys.length && !isRackGroup(placeIn)) out.notes.push(t('Only a device in a rack has a place in one: {fields} left out.', { fields: keys.map(label).join(', ') }));
    else {
        for (const k of keys) {
            if (Object.prototype.hasOwnProperty.call(said, k) && !csvSame(k, said[k], v[k])) {
                return t('Another row sets {field} to {value}.', { field: label(k), value: csvShow(k, said[k]) });
            }
            draftSets[k] = v[k];
            if (existing && !csvSame(k, existing[k], v[k])) out.changes.push({ field: label(k), before: csvShow(k, existing[k]), after: csvShow(k, v[k]) });
        }
    }
    // Out of a rack: its units stay behind, unless the row itself said them.
    if (existing && target) {
        rackKeysLost(existing, target).forEach((k) => {
            if (Object.prototype.hasOwnProperty.call(draftSets, k)) return;
            draftSets[k] = undefined;
            out.changes.push({ field: label(k), before: csvShow(k, existing[k]), after: '' });
        });
    }
    return '';
}

// What each committed row's device runs on (js/model.js "Hosts"), after
// pass 2: the cell is a device's id or name, on the map or new in the sheet
// (anchorOf, as the switch column is read). What stops one (no such device,
// two of that name, a device this one may not run on, another row saying
// otherwise) is a note on the row, and the rest of the row still applies,
// as a missing group's does. A blank cell is not saying, as everywhere.
function csvPlanHosts(ctx, anchorOf) {
    const label = csvTargetLabel(csvTarget('host'));
    const nameOf = (id) => { const n = getNode(id); if (n) return n.name || n.id; for (const f of ctx.fresh.values()) if (f.record.id === id) return f.record.name || id; return id || ''; };
    ctx.hosts.forEach(({ out, existing, record, group, text, type }) => {
        if (!isVirtualType(type)) { out.notes.push(t('Only a VM or a container runs on another device: {fields} left out.', { fields: label })); return; }
        const a = anchorOf(text);
        if (a.error) { out.notes.push(a.error); return; }
        let host = null;
        if (a.nodeId) {
            const on = getNode(a.nodeId);
            const set = ctx.nodeSets.get(a.nodeId) || {};
            host = on ? { id: on.id, name: set.name || on.name, type: set.type || on.type } : null;
        } else {
            const f = ctx.fresh.get(a.group);
            host = f ? { id: f.record.id, name: f.record.name, type: f.record.type } : null;
        }
        if (!host) { out.notes.push(t('No device called {name}.', { name: String(text).trim() })); return; }
        const selfId = existing ? existing.id : record.id;
        if (host.id === selfId) { out.notes.push(t('A device cannot run on itself.')); return; }
        if (!canHost(type, host)) {
            out.notes.push(t(type === 'vm' ? '{name} is a VM, which runs on a server, a workstation or a custom device: {host} is not one.'
                : '{name} is a container, which runs on a server, a workstation, a custom device or a VM: {host} is none of those.', { name: out.name || record.name || selfId, host: host.name || host.id }));
            return;
        }
        const said = existing ? (ctx.nodeSets.get(existing.id) || {}) : group.said;
        if (Object.prototype.hasOwnProperty.call(said, 'host') && said.host !== host.id) {
            out.notes.push(t('Another row sets {field} to {value}.', { field: label, value: nameOf(said.host) }));
            return;
        }
        said.host = host.id;
        if (existing) {
            ctx.nodeSets.set(existing.id, said);
            if (existing.host !== host.id) {
                out.changes.push({ field: label, before: existing.host ? nameOf(existing.host) : '', after: host.name || host.id });
                if (out.status === 'same') out.status = 'change';
            }
        } else {
            record.host = host.id;
            out.changes.push({ field: label, before: '', after: host.name || host.id });
        }
    });
}

// Where a row's device is cabled, planned and not yet committed. own is the
// device's end (an interface or port id), or null for the binder to pick.
// -> { why } when it makes the row a conflict, else { notes, change?, link?,
// fills? }: link a new cable; fills the ends of a cable an earlier row of
// this plan made that it left open (devices.csv writes a cable between two
// switches from each end, and each row knows one more port of it).
function csvCable(ctx, { anchor, v, existing, record, type, group, own, selfName }) {
    const { fresh, links, portsTaken } = ctx;
    const res = { notes: [] };
    const swText = v['cab:switch'];
    if (!swText) { res.notes.push(t('A port without a switch is left out.')); return res; }
    if (anchor && anchor.error) {
        if (existing) { res.notes.push(anchor.error); return res; }
        return { why: anchor.error };
    }
    const anchorNode = anchor.nodeId ? getNode(anchor.nodeId) : (fresh.get(anchor.group) || {}).record;
    const selfId = existing ? existing.id : record.id;
    if (!anchorNode) return { why: t('No device called {name}.', { name: String(swText).trim() }) };
    if (anchorNode.id === selfId || (anchor.group && anchor.group === group)) return { why: t('A device cannot be cabled to itself.') };
    const label = anchorNode.name || anchorNode.id;
    // A new device's name is written to its record only once its row commits.
    const selfLabel = selfName || record.name || record.id;
    const taken = (id) => csvIsSocket(anchorNode, id) && (portsTaken.has(`${anchorNode.id}\u0000${id}`) || (anchor.nodeId && ifaceIsOccupied(anchorNode.id, id)));
    const ownTaken = (id) => csvIsSocket(record, id) && (portsTaken.has(`${selfId}\u0000${id}`) || (existing && ifaceIsOccupied(selfId, id)));
    const already = existing && anchor.nodeId ? linksAtNode(existing.id).filter((l) => l.source === anchorNode.id || l.target === anchorNode.id) : [];
    const planned = links.find((l) => (l.source === anchorNode.id && l.target === selfId) || (l.target === anchorNode.id && l.source === selfId));
    const port = csvPortOn(anchorNode, v['cab:port']);
    if (port.error) return { why: port.error };
    const moved = (node, on) => t('Already cabled to {name} on port {port}: moving a cable is done on the map.', { name: node.name || node.id, port: on ? ifaceLabel(node, on) : '—' });
    // Patched into another switch already: the sheet says it moved,
    // and a second uplink would be a loop nobody drew. Said, not done.
    const elsewhere = existing && !already.length ? csvUplink(existing) : null;
    if (elsewhere) {
        res.notes.push(t('Already cabled to {name} on port {port}: moving a cable is done on the map.', { name: elsewhere.peer.name || elsewhere.peer.id, port: elsewhere.port }));
        return res;
    }
    if (already.length) {
        const on = ifaceIdOn(already[0], anchorNode.id), mine = ifaceIdOn(already[0], selfId);
        if (port.id && on !== port.id) res.notes.push(moved(anchorNode, on));
        else if (own && mine !== own) res.notes.push(moved(record, mine));
        return res;
    }
    if (planned) {
        // Each end of that cable, whichever way round it was made: a cable
        // this plan made from the other row has the other row's device as
        // its source. An end it left open is this row's to fill; an end it
        // set to another port is said, as a cable already plugged in is.
        res.fills = [];
        const ends = [[anchorNode, port.id, taken, label], [record, own, ownTaken, selfLabel]];
        for (const [node, want, isTaken, nodeLabel] of ends) {
            const side = planned.source === node.id ? 'sourceIface' : 'targetIface';
            const on = planned[side];
            if (!want) continue;
            if (!on) {
                if (isTaken(want)) return { why: t('Port {port} on {name} is taken.', { port: ifaceLabel(node, want), name: nodeLabel }) };
                res.fills.push({ link: planned, side, nodeId: node.id, id: want });
                if (node === anchorNode) {
                    res.change = { field: t('Cable'), before: '', after: t('{name} port {port}', { name: label, port: ifaceLabel(anchorNode, want) }) };
                    csvFaceplateNote(res, anchorNode, want);
                }
            } else if (on !== want) res.notes.push(moved(node, on));
        }
        return res;
    }
    if (own && ownTaken(own)) return { why: t('Port {port} on {name} is taken.', { port: ifaceLabel(record, own), name: selfLabel }) };
    // A device that joins an AP by radio takes no port: the AP's
    // faceplate is its uplink.
    const wireless = anchorNode.type === 'ap' && apMediumGuess(anchorNode, { type }) === 'wireless';
    let portId = port.id;
    if (portId && taken(portId) && !wireless) {
        return { why: t('Port {port} on {name} is taken.', { port: ifaceLabel(anchorNode, portId), name: label }) };
    }
    if (!portId && hasPortGrid(anchorNode) && !wireless) {
        if (anchor.nodeId) {
            const free = freePorts(anchorNode, portsTaken.size + 1).ids.find((id) => !taken(id));
            portId = free || null;
        } else {
            let p = 1; while (taken(`p${p}`)) p++;
            portId = `p${p}`;
        }
    }
    const bridged = isVirtualType(anchorNode.type) || isVirtualType(type);
    res.link = { id: nextId('l'), source: anchorNode.id, target: selfId, attachment: bridged ? 'bridged' : null,
        sourceIface: wireless ? null : portId, targetIface: own || null };
    const where = res.link.sourceIface ? t('{name} port {port}', { name: label, port: ifaceLabel(anchorNode, res.link.sourceIface) }) : label;
    res.change = { field: t('Cable'), before: '', after: where };
    if (!wireless) csvFaceplateNote(res, anchorNode, portId);
    return res;
}

// A port past a faceplate the user set is drawn as a port overflow (the
// diagnostics flag it): said on the row, as Add devices says it.
function csvFaceplateNote(res, node, portId) {
    const m = /^p(\d+)$/.exec(portId || '');
    if (!m || !hasExplicitPortCount(node) || Number(m[1]) <= node.portCount) return;
    res.notes.push(t(node.portCount === 1 ? '{name} has {ports} port: port {port} is past its faceplate and shows as a port overflow.'
        : '{name} has {ports} ports: port {port} is past its faceplate and shows as a port overflow.', { name: node.name || node.id, ports: node.portCount, port: ifaceLabel(node, portId) }));
}

function csvCommitCable(ctx, cab) {
    if (cab.link) {
        ctx.links.push(cab.link);
        if (cab.link.sourceIface) ctx.portsTaken.add(`${cab.link.source}\u0000${cab.link.sourceIface}`);
        if (cab.link.targetIface) ctx.portsTaken.add(`${cab.link.target}\u0000${cab.link.targetIface}`);
    }
    (cab.fills || []).forEach((f) => {
        f.link[f.side] = f.id;
        ctx.portsTaken.add(`${f.nodeId}\u0000${f.id}`);
    });
}

// The new devices, laid out among themselves: under the device they are
// cabled to, in rows of ADD_ROW as Add devices places them, below anything
// already hanging there; the ones on nothing beside the map, as a block goes.
// Nothing already drawn moves, and a device the sheet gave x and y keeps them.
function csvLayout(records, links, given) {
    const recById = new Map(records.map((r) => [r.id, r]));
    const anchorOf = new Map();
    links.forEach((l) => { if (recById.has(l.target) && !anchorOf.has(l.target)) anchorOf.set(l.target, l.source); });
    const placed = new Set(state.nodes.map((n) => n.id));
    const pos = (id) => recById.get(id) || getNode(id);
    records.forEach((r) => { if (given.has(r.id)) placed.add(r.id); });
    const kids = new Map();
    const loose = [];
    records.forEach((r) => {
        if (given.has(r.id)) return;
        const a = anchorOf.get(r.id);
        if (a) { const list = kids.get(a) || []; list.push(r); kids.set(a, list); } else loose.push(r);
    });
    const snap = (v) => Math.round(v / GRID_SNAP) * GRID_SNAP;
    const put = (list, at) => addSlots(list.length, at.x, at.y).forEach((s, i) => { list[i].x = snap(s.x); list[i].y = snap(s.y); placed.add(list[i].id); });
    if (loose.length) {
        const at = besideTheMap(addSlots(loose.length, 0, 0));
        if (!state.nodes.length) at.y -= Math.floor((loose.length - 1) / ADD_ROW) * ADD_ROWH / 2;
        put(loose, at);
    }
    // Breadth first from what is placed: a new switch's devices go under it
    // once it has a place.
    const everything = () => state.nodes.concat(records.filter((r) => placed.has(r.id)));
    let progress = true;
    while (progress && kids.size) {
        progress = false;
        [...kids.keys()].forEach((anchorId) => {
            if (!placed.has(anchorId)) return;
            const a = pos(anchorId);
            const list = kids.get(anchorId);
            kids.delete(anchorId);
            progress = true;
            const width = Math.min(ADD_ROW, list.length) * ADD_COLW;
            const inBand = everything().filter((n) => n !== a && n.y > a.y + 40 && Math.abs(n.x - a.x) <= width / 2 + ADD_COLW);
            put(list, { x: a.x, y: Math.max(a.y + 130, ...inBand.map((n) => n.y + 120)) });
        });
    }
    // Only a cycle of new devices is left: beside the map.
    kids.forEach((list) => put(list, besideTheMap(addSlots(list.length, 0, 0))));
}

// ---- Cables ----
// Planned in one lookup pass: every row asks which cables a device has and
// which ports are taken, and a 600-row sheet would walk every cable per row.
// It only reads the map: what it decides (said, cableSaid, wifiSaid,
// madeIfaces, portsTaken) is its own, and the ops go into the plan.
function csvPlanCables(rows, plan) {
    return withLookupPass(() => {
        const ix = csvIndex();
        const results = [];
        const portsTaken = new Set();
        const said = new Map();   // linkId -> { key: value }
        const cableSaid = new Map();   // linkId -> { label, length, color, via }: what the rows set of link.cable
        const wifiSaid = new Map();    // linkId -> { ssid, band, signal }: what the rows set of link.wifi
        const madeIfaces = new Map();   // node id + NIC name -> the op that makes it
        const deviceOf = (text) => {
            const v = String(text).trim();
            if (ix.byId.has(v)) return { node: getNode(v) };
            const hits = ix.byName.get(csvLower(v)) || [];
            if (hits.length > 1) return { error: t('{name} names more than one device.', { name: v }) };
            return hits.length ? { node: getNode(hits[0]) } : { error: t('No device called {name}.', { name: v }) };
        };
        rows.forEach(({ index, vals, blanks }) => {
            if (!Object.keys(vals).length) return;
            const out = { index, name: '', status: 'same', changes: [], notes: [], why: '' };
            const conflict = (why) => { results.push(Object.assign(out, { status: 'conflict', why })); };
            const values = {}, errors = [];
            // The length cell as written, and whether the parser refused it,
            // held until the cable is known.
            let lengthText, lengthBad = false;
            Object.keys(vals).forEach((key) => {
                const tg = csvTarget(key);
                if (tg.group !== 'cable') return;
                if (key === 'lk:source' || key === 'lk:target' || key === 'lk:sourceIface' || key === 'lk:targetIface' || key === 'lk:id') { values[key] = String(vals[key]).trim(); return; }
                const res = tg.parse(vals[key]);
                if (key === 'lk:cable.length') { lengthText = String(vals[key]).trim(); lengthBad = !!res.error; }
                if (res.error && key === 'lk:cable.length') return;   // judged below, once the cable is known
                if (res.error) errors.push(t('{value} is not a valid {field}.', { value: String(vals[key]).trim(), field: csvTargetLabel(tg) }));
                else values[key] = res.value;
            });
            if (errors.length) return conflict(errors.join(' '));
            const ends = {};
            for (const k of ['lk:source', 'lk:target']) {
                if (!values[k]) continue;
                const d = deviceOf(values[k]);
                if (d.error) return conflict(d.error);
                ends[k] = d.node;
            }
            const nameOf = (n) => (n ? n.name || n.id : '—');
            out.name = `${nameOf(ends['lk:source'])} ↔ ${nameOf(ends['lk:target'])}`;
            let link = values['lk:id'] ? getLink(values['lk:id']) : null;
            if (link) {
                const a = ends['lk:source'], b = ends['lk:target'];
                const joins = (n) => !n || link.source === n.id || link.target === n.id;
                if (!joins(a) || !joins(b)) return conflict(t('Cable {id} joins other devices.', { id: link.id }));
            } else if (ends['lk:source'] && ends['lk:target']) {
                const a = ends['lk:source'].id, b = ends['lk:target'].id;
                const between = linksAtNode(a).filter((l) => (l.source === a && l.target === b) || (l.source === b && l.target === a));
                // The cable whose ports are the ones the row gives (either end).
                const want = (l) => {
                    const at = (k, node) => (values[k] ? csvPortOn(node, values[k]).id : null);
                    const sp = at('lk:sourceIface', ends['lk:source']), tp = at('lk:targetIface', ends['lk:target']);
                    const onA = l.source === a ? l.sourceIface : l.targetIface, onB = l.source === a ? l.targetIface : l.sourceIface;
                    return (!sp || onA === sp) && (!tp || onB === tp);
                };
                if (between.length > 1) {
                    const narrowed = between.filter(want);
                    if (narrowed.length !== 1) return conflict(t('{n} cables join these two devices: add the cable id to say which.', { n: between.length }));
                    link = narrowed[0];
                } else if (between.length && !want(between[0]) && values['lk:id']) {
                    // A cable id the map does not have, on other ports than the
                    // one cable there: a second cable between the two (a NAS on
                    // two switch ports), not that one moved.
                    link = null;
                } else link = between[0] || null;
            }
            // A cable typed before lengths were metres or feet keeps its words
            // ("about 3", "15 feet", "2,5 m"), and cables.csv writes them out as
            // they are. Read back, the same words on the same cable are no
            // change, whether or not they parse: refused, they made the whole
            // row a conflict, so a sheet exported, relabelled in Excel and
            // imported again lost every edit on those cables; parsed, "15 feet"
            // came back a change to "15 ft" nobody asked for. So an export then
            // an import never rewrites an old length, as the table and bulk Set
            // never do. Words the parser refuses that are not what the cable
            // holds are still refused. The row keeps the cable's own words
            // rather than dropping the cell, so another row that sets this
            // cable's length to something else is still a conflict.
            if (lengthText !== undefined) {
                if (link && cableOf(link, 'length').trim() === lengthText) values['lk:cable.length'] = cableOf(link, 'length');
                else if (lengthBad) return conflict(t('{value} is not a valid {field}.', { value: lengthText, field: csvTargetLabel(csvTarget('lk:cable.length')) }));
            }
            if (link) {
                const src = getNode(link.source), tgt = getNode(link.target);
                out.name = `${nameOf(src)} ↔ ${nameOf(tgt)}`;
                out.linkId = link.id;
                const prev = said.get(link.id) || {};
                const draft = {};   // committed only when the whole row is good
                if (values['lk:medium'] !== undefined) {
                    if (prev.medium !== undefined && prev.medium !== values['lk:medium']) return conflict(t('Another row sets {field} to {value}.', { field: 'Medium', value: csvShow('lk:medium', prev.medium) }));
                    const now = effectiveMedium(link);
                    if (now !== values['lk:medium']) {
                        out.changes.push({ field: 'Medium', before: csvShow('lk:medium', now), after: csvShow('lk:medium', values['lk:medium']) });
                        draft.medium = values['lk:medium'];
                    }
                }
                if (values['lk:uplink'] !== undefined) {
                    const want = values['lk:uplink'] || undefined;
                    if (Object.prototype.hasOwnProperty.call(prev, 'uplink') && prev.uplink !== want) return conflict(t('Another row sets {field} to {value}.', { field: 'Way out', value: csvShow('lk:uplink', prev.uplink) || '—' }));
                    if ((link.uplink || undefined) !== want) {
                        out.changes.push({ field: 'Way out', before: csvShow('lk:uplink', link.uplink), after: csvShow('lk:uplink', want) });
                        draft.uplink = want || null;
                    }
                }
                if (values['lk:attachment'] !== undefined) {
                    if (prev.attachment !== undefined && prev.attachment !== values['lk:attachment']) return conflict(t('Another row sets {field} to {value}.', { field: 'Attachment', value: prev.attachment }));
                    if ((link.attachment || '') !== values['lk:attachment']) {
                        out.changes.push({ field: 'Attachment', before: link.attachment || '', after: values['lk:attachment'] });
                        draft.attachment = values['lk:attachment'];
                    }
                }
                if (values['lk:providers'] !== undefined) {
                    const field = t('Providers');
                    if (prev.providers !== undefined && !csvSame('lk:providers', prev.providers, values['lk:providers'])) return conflict(t('Another row sets {field} to {value}.', { field, value: csvShow('lk:providers', prev.providers) }));
                    if (!csvSame('lk:providers', link.providers, values['lk:providers'])) {
                        out.changes.push({ field, before: csvShow('lk:providers', link.providers || []), after: csvShow('lk:providers', values['lk:providers']) });
                        draft.providers = values['lk:providers'];
                    }
                }
                // The cable's own facts, field by field: a blank cell leaves one
                // as it is, and two rows that disagree about one are a conflict.
                const heldCable = cableSaid.get(link.id) || {};
                const cableDraft = {};
                for (const f of CABLE_FIELDS) {
                    const k = `lk:cable.${f.key}`;
                    if (values[k] === undefined) continue;
                    const label = csvTargetLabel(csvTarget(k));
                    if (heldCable[f.key] !== undefined && !csvSame(k, heldCable[f.key], values[k])) return conflict(t('Another row sets {field} to {value}.', { field: label, value: heldCable[f.key] }));
                    if (!csvSame(k, cableOf(link, f.key), values[k])) {
                        out.changes.push({ field: label, before: cableOf(link, f.key), after: values[k] });
                        cableDraft[f.key] = values[k];
                    }
                }
                if (Object.keys(cableDraft).length) cableSaid.set(link.id, Object.assign(heldCable, cableDraft));
                // An association's SSID, band and signal, the same way.
                const heldWifi = wifiSaid.get(link.id) || {};
                const wifiDraft = {};
                for (const w of CSV_LINK_WIFI) {
                    const k = `lk:wifi.${w.key}`;
                    if (values[k] === undefined) continue;
                    const label = csvTargetLabel(csvTarget(k));
                    if (heldWifi[w.key] !== undefined && !csvSame(k, heldWifi[w.key], values[k])) return conflict(t('Another row sets {field} to {value}.', { field: label, value: csvShow(k, heldWifi[w.key]) }));
                    const now = linkWifiOf(link, w.key);
                    if (!csvSame(k, now, values[k])) {
                        out.changes.push({ field: label, before: csvShow(k, now), after: csvShow(k, values[k]) });
                        wifiDraft[w.key] = values[k];
                    }
                }
                if (Object.keys(wifiDraft).length) wifiSaid.set(link.id, Object.assign(heldWifi, wifiDraft));
                // Its ports are where it is plugged in; a sheet that says otherwise
                // is noted, not obeyed (moving a cable is done on the map).
                ['lk:sourceIface', 'lk:targetIface'].forEach((k) => {
                    if (!values[k]) return;
                    const endNode = k === 'lk:sourceIface' ? (ends['lk:source'] || src) : (ends['lk:target'] || tgt);
                    const on = ifaceIdOn(link, endNode.id);
                    const p = csvPortOn(endNode, values[k]);
                    if (p.error || p.id !== on) out.notes.push(t('Already cabled to {name} on port {port}: moving a cable is done on the map.', { name: nameOf(endNode), port: on ? ifaceLabel(endNode, on) : '—' }));
                });
                if (Object.keys(draft).length) said.set(link.id, Object.assign(prev, draft));
                out.status = out.changes.length ? 'change' : 'same';
                results.push(out);
                return;
            }
            // A new cable needs both ends, and both on the map.
            if (!ends['lk:source'] || !ends['lk:target']) return conflict(t('A new cable needs both of its devices.'));
            const a = ends['lk:source'], b = ends['lk:target'];
            if (a.id === b.id) return conflict(t('A device cannot be cabled to itself.'));
            // A port the sheet names on a device without a faceplate that the
            // device does not have is a NIC it gains, under that name: devices.csv
            // carries one NIC per device, so a map rebuilt from it and then given
            // cables.csv has the router's LAN side and not yet its WAN one. Shown
            // in the review as a new interface, never done quietly.
            const pick = (node, text) => {
                let p = csvPortOn(node, text);
                if (p.error && !hasPortGrid(node)) {
                    const name = String(text).trim();
                    const key = `${node.id}\u0000${name.toLowerCase()}`;
                    p = { id: madeIfaces.has(key) ? madeIfaces.get(key).id : nextId('i'), make: { nodeId: node.id, name, key } };
                }
                if (p.error) return p;
                const busy = p.id && (ifaceIsOccupied(node.id, p.id) || portsTaken.has(`${node.id}\u0000${p.id}`));
                if (busy && csvIsSocket(node, p.id)) return { error: t('Port {port} on {name} is taken.', { port: ifaceLabel(node, p.id), name: nameOf(node) }) };
                // A NIC with a cable on it already is how the map draws a router
                // serving hosts through a switch nobody drew, and a radio serves
                // every client in range: kept as the sheet has it, and said
                // when it is a host's NIC (the findings will say more).
                const nic = busy && (node.interfaces || []).find((i) => i.id === p.id);
                if (busy && !isRoutingDevice(node.type) && !(nic && ifaceIsWireless(nic))) {
                    out.notes.push(t('{port} on {name} carries another cable too.', { port: p.make ? p.make.name : ifaceLabel(node, p.id), name: nameOf(node) }));
                }
                return p;
            };
            const sp = pick(a, values['lk:sourceIface']), tp = pick(b, values['lk:targetIface']);
            if (sp.error) return conflict(sp.error);
            if (tp.error) return conflict(tp.error);
            const id = values['lk:id'] && !getLink(values['lk:id']) && !plan.ops.some((o) => o.link && o.link.id === values['lk:id']) ? values['lk:id'] : nextId('l');
            const l = { id, source: a.id, target: b.id, attachment: values['lk:attachment'] || (isVirtualType(a.type) || isVirtualType(b.type) ? 'bridged' : null),
                sourceIface: sp.id, targetIface: tp.id };
            if (values['lk:medium'] !== undefined) l.medium = values['lk:medium'];
            if (values['lk:uplink']) l.uplink = values['lk:uplink'];
            if (values['lk:providers'] !== undefined) l.providers = values['lk:providers'];
            const facts = {};
            CABLE_FIELDS.forEach((f) => { if (values[`lk:cable.${f.key}`] !== undefined) facts[f.key] = values[`lk:cable.${f.key}`]; });
            if (readCable(facts)) l.cable = readCable(facts);
            const assoc = {};
            CSV_LINK_WIFI.forEach((w) => { if (values[`lk:wifi.${w.key}`] !== undefined) assoc[w.key] = values[`lk:wifi.${w.key}`]; });
            if (readLinkWifi(assoc)) l.wifi = readLinkWifi(assoc);
            const portText = (node, p) => (p.make ? p.make.name : ifaceLabel(node, p.id));
            [[a, sp], [b, tp]].forEach(([node, p]) => {
                if (!p.make || madeIfaces.has(p.make.key)) return;
                const op = { nodeId: node.id, id: p.id, name: p.make.name, create: true, set: {} };
                madeIfaces.set(p.make.key, op);
                plan.ops.push({ iface: op });
                out.changes.push({ field: csvTargetLabel(csvTarget('if:name')), before: '', after: `${nameOf(node)} ${p.make.name}` });
            });
            if (sp.id) portsTaken.add(`${a.id}\u0000${sp.id}`);
            if (tp.id) portsTaken.add(`${b.id}\u0000${tp.id}`);
            // A faceplate's port column the sheet has, left blank on this row:
            // the cable is plugged into none of its ports the sheet knows, and is
            // made so, with no port at that end (the rack view's "no port" spot,
            // to Pick a port), rather than into one of 24 the binder picks and
            // nobody patched. That is how the cables sheet writes such a cable,
            // so it reads back as one ("Round 5", R5b: the patch schedule
            // round-trips). A device's own NIC is still bound (a PC's one NIC is
            // where its cable is), and so is a sheet with no port column at all.
            const noPort = [['lk:sourceIface', 'sourceIface', a], ['lk:targetIface', 'targetIface', b]]
                .filter(([k, side, node]) => !l[side] && hasPortGrid(node) && (blanks || []).includes(k)).map(([, side]) => side);
            plan.ops.push(noPort.length ? { link: l, noPort } : { link: l });
            out.status = 'add';
            out.changes.unshift({ field: t('Cable'), before: '', after: [sp.id ? `${nameOf(a)} ${portText(a, sp)}` : nameOf(a), tp.id ? `${nameOf(b)} ${portText(b, tp)}` : nameOf(b)].join(' ↔ ') + (l.medium ? ` · ${csvShow('lk:medium', l.medium)}` : '') });
            results.push(out);
        });
        // link.cable is one value: what the rows said, laid over what it holds.
        cableSaid.forEach((facts, linkId) => {
            const link = getLink(linkId);
            const set = said.get(linkId) || {};
            set.cable = readCable(Object.assign({}, (link && link.cable) || {}, facts)) || null;
            said.set(linkId, set);
        });
        // link.wifi likewise.
        wifiSaid.forEach((facts, linkId) => {
            const link = getLink(linkId);
            const set = said.get(linkId) || {};
            set.wifi = readLinkWifi(Object.assign({}, (link && link.wifi) || {}, facts)) || null;
            said.set(linkId, set);
        });
        said.forEach((set, linkId) => plan.ops.push({ linkId, set }));
        return csvFinish(plan, results);
    });
}

// ---- Ports ----
// One row per port: found by its device (id, then name; two devices of one
// name is a conflict, as everywhere here) and the port the row names, then its
// label and access VLAN set. A blank cell leaves that fact as it is. Nothing
// is created: a port sheet documents ports that are there, and a device it
// names that is not on the map is a conflict rather than a guess.
function csvPlanPorts(rows, plan) {
    const ix = csvIndex();
    const said = new Map();     // `${nodeId}\u0000${portId}` -> { label?, vlan? } from earlier rows
    const results = [];
    const touched = new Set();
    rows.forEach(({ index, vals }) => {
        if (!Object.keys(vals).length) return;
        const out = { index, name: '', status: 'same', changes: [], notes: [], why: '' };
        const conflict = (why) => { results.push(Object.assign(out, { status: 'conflict', why })); };
        const values = {}, errors = [];
        Object.keys(vals).forEach((key) => {
            const tg = csvTarget(key);
            if (tg.group !== 'port') { values[key] = String(vals[key]).trim(); return; }
            const res = tg.parse(vals[key]);
            if (res.error) errors.push(t('{value} is not a valid {field}.', { value: String(vals[key]).trim() || '—', field: csvTargetLabel(tg) }));
            else values[key] = res.value;
        });
        out.name = values.name || values.id || '';
        if (errors.length) { conflict(errors.join(' ')); return; }
        const byId = values.id ? ix.byId.get(values.id) || [] : [];
        const byName = !byId.length && values.name ? ix.byName.get(csvLower(values.name)) || [] : [];
        const hits = byId.length ? byId : byName;
        if (!values.id && !values.name) { conflict(t('Nothing to find or name this device by: map a name, an address or an id.')); return; }
        if (hits.length > 1) { conflict(t('{name} names more than one device.', { name: values.name })); return; }
        const node = hits.length ? getNode(hits[0]) : null;
        if (!node) { conflict(t('No device called {name}.', { name: values.name || values.id })); return; }
        out.name = node.name || node.id;
        out.nodeId = node.id;
        if (!hasPortGrid(node)) { conflict(t('Only a switch or an access point has numbered ports.')); return; }
        if (!values['cab:port']) { conflict(t('Say which port: map the port column.')); return; }
        const port = csvPortOn(node, values['cab:port']);
        if (port.error) { conflict(port.error); return; }
        // Only a port the box has: its faceplate, or one past it that a cable
        // or a label already holds (faceplatePortIds). A number past the
        // faceplate is a typo or the wrong box, and labelling it would make up
        // a port the list, the table and the report then all show.
        if (!PORT_ID_RE.test(port.id || '') || !faceplatePortIds(node).includes(port.id)) { conflict(t('{name} has no port {port}.', { name: out.name, port: values['cab:port'] })); return; }
        const portName = ifaceLabel(node, port.id);
        out.name = `${out.name} · ${portName}`;
        const now = portAttrOf(node, port.id);
        const key = `${node.id}\u0000${port.id}`;
        const before = said.get(key) || {};
        const set = {};
        for (const [k, field] of [['pt:label', 'label'], ['pt:vlan', 'vlan'], ['pt:tagged', 'tagged'], ['pt:poe', 'poe']]) {
            if (!Object.prototype.hasOwnProperty.call(values, k)) continue;
            const v = values[k];
            if (Object.prototype.hasOwnProperty.call(before, field) && String(before[field]) !== String(v)) {
                conflict(t('Another row sets {field} to {value}.', { field: csvTargetLabel(csvTarget(k)), value: String(before[field]) }));
                return;
            }
            set[field] = v;
            if (String(now[field] === null ? '' : now[field]) !== String(v)) {
                out.changes.push({ field: csvTargetLabel(csvTarget(k)), before: now[field] === null ? '' : String(now[field]), after: String(v) });
            }
        }
        said.set(key, Object.assign({}, before, set));
        if (out.changes.length) {
            out.status = 'change';
            touched.add(node.id);
            plan.ops.push({ port: { nodeId: node.id, id: port.id, set } });
        }
        results.push(out);
    });
    plan.touchedIds = [...touched];
    // Counted per port, not per device: csvFinish keys a change on nodeId,
    // which would fold a switch's twelve relabelled ports into one.
    csvFinish(plan, results);
    const portKey = (r) => `${r.nodeId}\u0000${r.name}`;
    plan.counts.change = new Set(results.filter((r) => r.status === 'change').map(portKey)).size;
    plan.counts.same = new Set(results.filter((r) => r.status === 'same').map(portKey)).size;
    return plan;
}

// ---- Subnets ----
// One row per network: found by its id, then by its CIDR (the same subnet
// under another id is the same network: containment could not tell two
// apart). Blank cells leave a field as it is, as everywhere here. A row
// matching nothing declares a new network, which needs its CIDR. The CIDR of
// a network found by its id is never rewritten: that is Renumber, which moves
// every member's address with it, and a sheet giving another range for it is
// a conflict, not a quiet move of the zone away from its devices.
function csvPlanSubnets(rows, plan) {
    const byId = new Map(state.networks.map((n) => [n.id, n]));
    const byCidr = new Map(state.networks.map((n) => [n.cidr, n]));
    const said = new Map();       // network id (or a new one's cidr) -> { key: value } from earlier rows
    const fresh = new Map();      // cidr -> the new network's record
    const results = [];
    const label = (key) => csvTargetLabel(csvTarget(`net:${key}`));
    rows.forEach(({ index, vals }) => {
        if (!Object.keys(vals).length) return;
        const out = { index, name: '', status: 'same', changes: [], notes: [], why: '' };
        const conflict = (why) => { results.push(Object.assign(out, { status: 'conflict', why })); };
        const values = {}, errors = [];
        Object.keys(vals).forEach((key) => {
            const tg = csvTarget(key);
            const res = tg.parse(vals[key]);
            if (res.error) errors.push(t('{value} is not a valid {field}.', { value: String(vals[key]).trim() || '—', field: csvTargetLabel(tg) }));
            else values[key.slice(4)] = res.value;
        });
        out.name = values.cidr || values.id || '';
        if (errors.length) { conflict(errors.join(' ')); return; }
        const named = values.id ? byId.get(values.id) || null : null;
        if (named && values.cidr && values.cidr !== named.cidr) {
            const other = byCidr.get(values.cidr);
            conflict(other ? t('{id} and {cidr} are two different subnets.', { id: values.id, cidr: values.cidr })
                : t('{cidr} is not the range of this subnet ({now}). Renumber it in the Subnets tab, which moves its devices with it.', { cidr: values.cidr, now: named.cidr }));
            return;
        }
        const net = named || (values.cidr ? byCidr.get(values.cidr) || null : null);
        const key = net ? net.id : values.cidr;
        if (!key) { conflict(t('A new subnet needs its CIDR, like 10.0.9.0/24.')); return; }
        const fields = Object.keys(values).filter((k) => k !== 'id' && k !== 'cidr');
        const before = said.get(key) || {};
        for (const k of fields) {
            if (Object.prototype.hasOwnProperty.call(before, k) && !csvSameNet(k, before[k], values[k])) {
                conflict(t('Another row sets {field} to {value}.', { field: label(k), value: csvShowNet(k, before[k]) }));
                return;
            }
        }
        said.set(key, Object.assign({}, before, ...fields.map((k) => ({ [k]: values[k] }))));
        if (!net) {
            let rec = fresh.get(values.cidr);
            if (!rec) {
                // The sheet's id when no network here has it, so a second
                // import of the same sheet finds it by id.
                rec = makeNetwork(values.cidr, values.id && !byId.has(values.id) ? values.id : null);
                fresh.set(values.cidr, rec);
                plan.ops.push({ net: { create: rec } });
                out.changes.push({ field: 'CIDR', before: '', after: values.cidr });
            }
            fields.forEach((k) => {
                rec[k] = values[k];
                out.changes.push({ field: label(k), before: '', after: csvShowNet(k, values[k]) });
            });
            Object.assign(out, { status: 'add', netId: rec.id, name: values.cidr });
            results.push(out);
            return;
        }
        out.netId = net.id;
        out.name = isBlank(net.name) ? net.cidr : `${net.cidr} · ${net.name.trim()}`;
        const set = {};
        fields.forEach((k) => {
            if (csvSameNet(k, net[k], values[k])) return;
            set[k] = values[k];
            out.changes.push({ field: label(k), before: csvShowNet(k, net[k]), after: csvShowNet(k, values[k]) });
        });
        if (Object.keys(set).length) {
            out.status = 'change';
            const op = plan.ops.find((o) => o.net && o.net.id === net.id);
            if (op) Object.assign(op.net.set, set); else plan.ops.push({ net: { id: net.id, set } });
        }
        results.push(out);
    });
    return csvFinish(plan, results);
}
// ---- Groups ----
// One row per group (groups.csv). Found by its id, then by its name inside
// the parent the row gives (none: at the top). The name is tried for a row
// whose id is new here too: devices.csv imported first makes the groups it
// names under ids of its own, and groups.csv after it must find those, not
// add each group again beside them. Such a row's id then stands for the
// group it found, for the rows under it that name it as their parent. A row
// matching nothing makes a
// group, under the sheet's id when no group here has it, so a second import
// of the same sheet finds it again. Its parent is a group id (on the map or
// further down the sheet) or a path on the map. A parent that would make a
// group its own ancestor is a conflict, never a quiet cut. Blank cells leave
// a field as it is. A rack the sheet turns into anything else leaves its
// devices' units behind, as the Groups tab does after asking (the review is
// the asking here, and says how many).
function csvPlanGroups(rows, plan) {
    const live = state.groups;
    const liveIds = new Set(live.map((g) => g.id));
    // The groups as this plan leaves them, for the parent and loop checks.
    const work = new Map(live.map((g) => [g.id, { id: g.id, name: g.name, kind: g.kind, parent: g.parent || null }]));
    const label = (key) => csvTargetLabel(csvTarget(`grp:${key}`));
    const parsed = rows.filter((r) => Object.keys(r.vals).length).map(({ index, vals }) => {
        const values = {}, errors = [];
        Object.keys(vals).forEach((key) => {
            const tg = csvTarget(key);
            const res = tg.parse(vals[key]);
            if (res.error) errors.push(t('{value} is not a valid {field}.', { value: String(vals[key]).trim() || '—', field: csvTargetLabel(tg) }));
            else values[key.slice(4)] = res.value;
        });
        return { index, values, errors };
    });
    // The ids the sheet gives new groups, so a parent further down is found.
    const sheetIds = new Set(parsed.map((p) => p.values.id).filter((id) => id && !liveIds.has(id)));
    const claimed = new Set();     // group ids an earlier row was about
    const alias = new Map();       // a sheet id -> the group here its row found by name
    const results = [];
    const show = (key, v) => (key === 'kind' ? groupKindName(v) : key === 'parent' ? (v ? (work.get(v) ? workPath(v) : v) : '')
        : key === 'numbering' ? t(v === 'top' ? 'Top down' : 'Bottom up') : key === 'width' ? rackWidthLabel(v)
        : key === 'providers' ? csvShow('providers', v || [])
        : (v === undefined || v === null ? '' : String(v)));
    const workPath = (id) => {
        const names = [], seen = new Set();
        for (let g = work.get(id); g && !seen.has(g.id); g = work.get(g.parent)) { seen.add(g.id); names.unshift(g.name || groupKindName(g.kind)); }
        return names.join(' / ');
    };
    const loops = (id, parent) => {
        const seen = new Set();
        for (let p = parent; p; p = (work.get(p) || {}).parent) { if (p === id) return true; if (seen.has(p)) return false; seen.add(p); }
        return false;
    };
    parsed.forEach(({ index, values: v, errors }) => {
        const out = { index, name: v.name || v.id || '', status: 'same', changes: [], notes: [], why: '' };
        const conflict = (why) => { results.push(Object.assign(out, { status: 'conflict', why })); };
        if (errors.length) { conflict(errors.join(' ')); return; }
        // The parent, as an id this plan knows.
        let parent;
        if (Object.prototype.hasOwnProperty.call(v, 'parent')) {
            if (alias.has(v.parent)) parent = alias.get(v.parent);
            else if (work.has(v.parent) || sheetIds.has(v.parent)) parent = v.parent;
            else {
                const r = findGroupByPath(v.parent);
                if (!r.group) { conflict(r.ambiguous ? t('{path} names more than one group: write its whole path.', { path: v.parent }) : t('No group {name}.', { name: v.parent })); return; }
                parent = r.group.id;
            }
        }
        let g = v.id ? work.get(v.id) || null : null;
        if (!g && v.name) {
            const inside = parent === undefined ? null : parent;
            const hits = [...work.values()].filter((x) => (x.parent || null) === inside && placeKey(x.name || groupKindName(x.kind)) === placeKey(v.name));
            if (hits.length > 1) { conflict(t('{path} names more than one group: write its whole path.', { path: v.name })); return; }
            g = hits[0] || null;
            if (g && v.id) alias.set(v.id, g.id);
        }
        if (g && claimed.has(g.id)) { conflict(t('Another row is this group.')); return; }
        if (!g) {
            if (!v.name && !v.id) { conflict(t('A new group needs its name.')); return; }
            const id = v.id && !work.has(v.id) ? v.id : nextId('g');
            if (parent && (parent === id || loops(id, parent))) { conflict(t('{name} cannot be inside itself.', { name: v.name || id })); return; }
            const kind = v.kind || guessGroupKind(v.name);
            if (kind !== 'rack' && ['uHeight', 'width', 'depthMm', 'numbering'].some((k) => v[k] !== undefined)) out.notes.push(t('Only a rack has a height.'));
            const rec = makeGroup({ id, name: v.name, kind, parent: parent || null, uHeight: v.uHeight, width: v.width, depthMm: v.depthMm, numbering: v.numbering, providers: v.providers,
                powerW: v.powerW === null ? undefined : v.powerW, powerHours: v.powerHours === null ? undefined : v.powerHours });
            work.set(id, { id, name: rec.name, kind: rec.kind, parent: rec.parent });
            claimed.add(id);
            plan.ops.push({ grp: { create: rec } });
            out.changes.push({ field: label('name'), before: '', after: groupLabel(rec) });
            out.changes.push({ field: label('kind'), before: '', after: groupKindName(rec.kind) });
            if (rec.parent) out.changes.push({ field: label('parent'), before: '', after: workPath(rec.parent) });
            if (isRackGroup(rec)) out.changes.push({ field: label('uHeight'), before: '', after: String(rec.uHeight) });
            if (rec.providers) out.changes.push({ field: label('providers'), before: '', after: show('providers', rec.providers) });
            ['powerW', 'powerHours'].forEach((k) => { if (rec[k] !== undefined) out.changes.push({ field: label(k), before: '', after: show(k, rec[k]) }); });
            Object.assign(out, { status: 'add', grpId: id, name: workPath(id) });
            results.push(out);
            return;
        }
        claimed.add(g.id);
        out.grpId = g.id;
        out.name = workPath(g.id);
        const liveG = groupById(g.id);
        const set = {};
        if (v.name !== undefined && v.name !== (liveG.name || '')) set.name = v.name;
        if (v.kind !== undefined && v.kind !== liveG.kind) set.kind = v.kind;
        if (parent !== undefined && parent !== (liveG.parent || null)) {
            if (parent === g.id || loops(g.id, parent)) { conflict(t('{name} cannot be inside itself.', { name: out.name })); return; }
            set.parent = parent;
        }
        const kind = set.kind || liveG.kind;
        if (v.uHeight !== undefined) {
            if (kind !== 'rack') out.notes.push(t('Only a rack has a height.'));
            else if (v.uHeight !== liveG.uHeight) set.uHeight = v.uHeight;
        }
        if (v.width !== undefined && kind === 'rack' && v.width !== asRackWidth(liveG.width)) set.width = v.width;
        // A blank depth cell changes nothing, as every blank cell does; a
        // number replaces it. The numbering cell says bottom or top.
        if (v.depthMm !== undefined && kind === 'rack' && v.depthMm !== liveG.depthMm) set.depthMm = v.depthMm;
        if (v.numbering !== undefined && kind === 'rack' && v.numbering !== (rackTopDown(liveG) ? 'top' : 'bottom')) set.numbering = v.numbering;
        // Who is responsible for what is in it: a blank cell changes nothing.
        if (v.providers !== undefined && !csvSame('grp:providers', liveG.providers, v.providers)) set.providers = v.providers;
        // Its declared power (v23): a blank cell changes nothing, "none" clears.
        ['powerW', 'powerHours'].forEach((k) => { if (v[k] !== undefined && (v[k] === null ? liveG[k] !== undefined : v[k] !== liveG[k])) set[k] = v[k]; });
        // A rack made shorter: the devices in the units it loses lose their
        // places (applyRackHeight, when it is written), and the review says
        // how many, as the rail and the table ask first.
        if (set.uHeight !== undefined && isRackGroup(liveG) && kind === 'rack') {
            const numbering = set.numbering || (rackTopDown(liveG) ? 'top' : 'bottom');
            const lost = rackResizePlan(Object.assign({}, liveG, { numbering: numbering === 'top' ? 'top' : undefined }), set.uHeight).lost.length;
            if (lost) out.notes.push(t(lost === 1 ? 'One placed device is in the units it loses and loses its place.' : '{n} placed devices are in the units it loses and lose their places.', { n: lost }));
        }
        Object.keys(set).forEach((k) => out.changes.push({ field: label(k), before: show(k, liveG[k]), after: show(k, set[k]) }));
        if (set.parent !== undefined) work.get(g.id).parent = set.parent;
        if (set.name !== undefined) work.get(g.id).name = set.name;
        if (set.kind !== undefined) work.get(g.id).kind = set.kind;
        if (Object.keys(set).length) {
            out.status = 'change';
            plan.ops.push({ grp: { id: g.id, set } });
            // A rack that stops being one: its devices' units go with it.
            if (isRackGroup(liveG) && kind !== 'rack') {
                const placed = groupMembers(g.id, false).filter(hasRackFields);
                placed.forEach((n) => plan.ops.push({ nodeId: n.id, set: {}, drop: RACK_KEYS.slice() }));
                if (placed.length) out.notes.push(t(placed.length === 1 ? 'Its one placed device loses its unit, height and face.' : 'Its {n} placed devices lose their units, heights and faces.', { n: placed.length }));
            }
        }
        results.push(out);
    });
    return csvFinish(plan, results);
}

// ---- Wi-Fi networks ----
// One row per network (wifi.csv). Found by its id, then by its SSID as
// written; an SSID two networks share is a conflict until the row gives the
// id. A row matching nothing is a new network, under the sheet's id when no
// network here has it, and needs its SSID. Blank cells leave a field as it
// is, as everywhere here. The subnet is a declared one, by its CIDR: a sheet
// naming one the map lacks is a conflict, so subnets.csv comes first.
function csvPlanWifi(rows, plan) {
    const results = [];
    const claimed = new Set();     // network ids (or a new one's SSID) a row was about
    const label = (key) => csvTargetLabel(csvTarget(`wf:${key}`));
    const bandsText = (w) => wifiBandsOf(w).join(' ');
    const show = (key, v) => (key === 'security' ? wifiSecurityName(v)
        : key === 'bands' ? String(v || '').split(' ').filter(Boolean).map(wifiBandName).join(', ')
        : key === 'network' ? (networkById(v) ? networkById(v).cidr : '')
        : key === 'hidden' ? t(v ? 'Yes' : 'No')
        : (v === undefined || v === null ? '' : String(v)));
    const now = (w, key) => (key === 'bands' ? bandsText(w) : key === 'hidden' ? !!w.hidden : w[key]);
    const same = (key, a, b) => (key === 'hidden' ? !!a === !!b : String(a == null ? '' : a) === String(b == null ? '' : b));
    rows.forEach(({ index, vals }) => {
        if (!Object.keys(vals).length) return;
        const out = { index, name: '', status: 'same', changes: [], notes: [], why: '' };
        const conflict = (why) => { results.push(Object.assign(out, { status: 'conflict', why })); };
        const values = {}, errors = [];
        Object.keys(vals).forEach((key) => {
            const tg = csvTarget(key);
            const res = tg.parse(vals[key]);
            if (res.error) errors.push(t('{value} is not a valid {field}.', { value: String(vals[key]).trim() || '—', field: csvTargetLabel(tg) }));
            else values[key.slice(3)] = res.value;
        });
        out.name = values.ssid || values.id || '';
        if (errors.length) { conflict(errors.join(' ')); return; }
        let w = values.id ? wifiById(values.id) : null;
        if (!w && values.ssid) {
            const hits = state.wifi.filter((x) => x.ssid === values.ssid);
            if (hits.length > 1) { conflict(t('{name} is the SSID of more than one Wi-Fi network: add its wifi_id to say which.', { name: values.ssid })); return; }
            w = hits[0] || null;
        }
        const fields = WIFI_FIELDS.map((f) => f.key).filter((k) => k !== 'id' && values[k] !== undefined);
        if (!w) {
            if (!values.ssid) { conflict(t('A new Wi-Fi network needs its SSID.')); return; }
            if (claimed.has(`new:${values.ssid}`)) { conflict(t('Another row is this Wi-Fi network.')); return; }
            claimed.add(`new:${values.ssid}`);
            const rec = makeWifi({ id: values.id && !wifiById(values.id) ? values.id : undefined, ssid: values.ssid, security: values.security,
                bands: values.bands, network: values.network, hidden: values.hidden });
            plan.ops.push({ wifi: { create: rec } });
            fields.forEach((k) => out.changes.push({ field: label(k), before: '', after: show(k, values[k]) }));
            Object.assign(out, { status: 'add', wifiId: rec.id, name: rec.ssid });
            results.push(out);
            return;
        }
        if (claimed.has(w.id)) { conflict(t('Another row is this Wi-Fi network.')); return; }
        claimed.add(w.id);
        out.wifiId = w.id;
        out.name = wifiLabel(w);
        const set = {};
        fields.forEach((k) => {
            if (same(k, now(w, k), values[k])) return;
            set[k] = values[k];
            out.changes.push({ field: label(k), before: show(k, now(w, k)), after: show(k, values[k]) });
        });
        if (Object.keys(set).length) {
            out.status = 'change';
            plan.ops.push({ wifi: { id: w.id, set } });
        }
        results.push(out);
    });
    return csvFinish(plan, results);
}

// One row per watched address (watched.csv, v20). Found by its watch_id,
// then by its address (any case); a row matching nothing is a new one, under
// the sheet's id when no watched address here has it, and needs its
// address. Blank cells leave a field as it is, as everywhere here; the
// checks are never in the sheet, so a row never touches them.
function csvPlanWatch(rows, plan) {
    const results = [];
    const claimed = new Set();
    const label = (key) => csvTargetLabel(csvTarget(`wa:${key}`));
    const show = (key, v) => (v === undefined || v === null ? '' : key === 'outage' ? (v === 'raise' ? t('Raise an issue') : t('Record only'))
        : key === 'group' ? (groupById(v) ? groupPath(groupById(v)) : String(v)) : key === 'via' ? (getNode(v) ? locPlainName(getNode(v)) : String(v))
            : key === 'providers' ? providerRefsText(v) : String(v));
    const same = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);
    let room = WATCH_MAX - (state.watch || []).length;
    rows.forEach(({ index, vals }) => {
        if (!Object.keys(vals).length) return;
        const out = { index, name: '', status: 'same', changes: [], notes: [], why: '' };
        const conflict = (why) => { results.push(Object.assign(out, { status: 'conflict', why })); };
        const values = {}, errors = [];
        Object.keys(vals).forEach((key) => {
            const tg = csvTarget(key);
            const res = tg.parse(vals[key]);
            if (res.error) errors.push(t('{value} is not a valid {field}.', { value: String(vals[key]).trim() || '—', field: csvTargetLabel(tg) }));
            else values[key.slice(3)] = res.value;
        });
        out.name = values.name || values.address || values.id || '';
        if (errors.length) { conflict(errors.join(' ')); return; }
        let w = values.id ? watchById(values.id) : null;
        if (!w && values.address) w = (state.watch || []).find((x) => csvLower(x.address) === csvLower(values.address)) || null;
        const fields = WATCH_FIELDS.map((x) => x.key).filter((k) => k !== 'id' && k !== 'checks' && values[k] !== undefined);
        if (!w) {
            if (!values.address) { conflict(t('A new watched address needs its address.')); return; }
            const key = `new:${csvLower(values.address)}`;
            if (claimed.has(key) || (values.id && claimed.has(`id:${values.id}`))) { conflict(t('Another row is this watched address.')); return; }
            if (room <= 0) { conflict(t('A network holds at most {n} watched addresses.', { n: WATCH_MAX })); return; }
            room--;
            claimed.add(key);
            const fieldsIn = {};
            fields.forEach((k) => { if (values[k] !== null) fieldsIn[k] = values[k]; });
            const rec = makeWatch(Object.assign({ id: values.id && !watchById(values.id) ? values.id : undefined }, fieldsIn));
            claimed.add(`id:${rec.id}`);
            plan.ops.push({ wa: { create: rec } });
            fields.forEach((k) => out.changes.push({ field: label(k), before: '', after: show(k, values[k]) }));
            Object.assign(out, { status: 'add', waId: rec.id, name: watchLabel(rec) });
            results.push(out);
            return;
        }
        if (claimed.has(w.id)) { conflict(t('Another row is this watched address.')); return; }
        claimed.add(w.id);
        out.waId = w.id;
        out.name = watchLabel(w);
        const set = {};
        fields.forEach((k) => {
            const next = values[k] === null ? undefined : values[k];
            if (same(w[k], next)) return;
            set[k] = next === undefined ? null : next;
            out.changes.push({ field: label(k), before: show(k, w[k]), after: show(k, next) });
        });
        if (Object.keys(set).length) { plan.ops.push({ wa: { id: w.id, set } }); out.status = 'change'; }
        results.push(out);
    });
    return csvFinish(plan, results);
}

// One row per address list (lists.csv, v21). Found by its list_id, then by
// its name (any case); a name two lists share is a conflict until the row
// gives the id. A row matching nothing is a new list, under the sheet's id
// when no list here has it, and needs its name. Blank cells leave a field as
// it is. A rule names lists by name or id, of the network or of this sheet:
// they are resolved once every row is read, so a sheet may name a list a
// later row makes; a list it cannot find refuses the row.
function csvPlanLists(rows, plan) {
    const results = [];
    const claimed = new Set();
    const label = (key) => csvTargetLabel(csvTarget(`al:${key}`));
    const have = state.lists || [];
    const same = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);
    let room = LIST_MAX - have.length;
    const staged = [];   // { out, list (existing) or rec (new), values }
    rows.forEach(({ index, vals }) => {
        if (!Object.keys(vals).length) return;
        const out = { index, name: '', status: 'same', changes: [], notes: [], why: '' };
        const conflict = (why) => { results.push(Object.assign(out, { status: 'conflict', why })); };
        const values = {}, errors = [];
        Object.keys(vals).forEach((key) => {
            const tg = csvTarget(key);
            const res = tg.parse(vals[key]);
            if (res.error) errors.push(t('{value} is not a valid {field}.', { value: String(vals[key]).trim() || '—', field: csvTargetLabel(tg) }));
            else values[key.slice(3)] = res.value;
        });
        out.name = values.name || values.id || '';
        if (errors.length) { conflict(errors.join(' ')); return; }
        let l = values.id ? listById(values.id) : null;
        if (!l && values.name) {
            const named = have.filter((x) => csvLower(x.name) === csvLower(values.name));
            if (named.length > 1) { conflict(t('Two address lists are named {name}. Give the row its list_id.', { name: values.name })); return; }
            l = named[0] || null;
        }
        if (!l) {
            if (!values.name) { conflict(t('A new address list needs its name.')); return; }
            const key = `new:${csvLower(values.name)}`;
            if (claimed.has(key) || (values.id && claimed.has(`id:${values.id}`))) { conflict(t('Another row is this address list.')); return; }
            if (room <= 0) { conflict(t('A network holds at most {n} address lists.', { n: LIST_MAX })); return; }
            room--;
            claimed.add(key);
            const id = values.id && asGroupRef(values.id) && !listById(values.id) ? values.id : nextId('al');
            claimed.add(`id:${id}`);
            staged.push({ out, rec: { id, name: values.name }, values });
            return;
        }
        if (claimed.has(l.id)) { conflict(t('Another row is this address list.')); return; }
        claimed.add(l.id);
        staged.push({ out, list: l, values });
    });
    // Every list a rule may name: the network's and this sheet's new ones.
    const all = have.map((l) => ({ id: l.id, name: l.name })).concat(staged.filter((s) => s.rec).map((s) => ({ id: s.rec.id, name: s.rec.name })));
    const nameOf = (id) => { const x = all.find((y) => y.id === id); return x ? x.name : String(id); };
    const resolve = (ref, own) => {
        const byId = all.find((x) => x.id === ref);
        if (byId) return byId.id === own ? null : byId.id;
        const named = all.filter((x) => csvLower(x.name) === csvLower(ref) && x.id !== own);
        return named.length === 1 ? named[0].id : null;
    };
    staged.forEach(({ out, list, rec, values }) => {
        const own = list ? list.id : rec.id;
        const next = {};
        let bad = '';
        ['name', 'members', 'blocked', 'allowed', 'notes'].forEach((k) => {
            if (values[k] === undefined || bad) return;
            if (k !== 'blocked' && k !== 'allowed') { next[k] = values[k] === null || values[k] === '' ? undefined : values[k]; return; }
            if (values[k] === null) { next[k] = undefined; return; }
            const ids = [];
            for (const ref of values[k].names) {
                const id = resolve(ref, own);
                if (!id) { bad = t('{value} is not an address list of this network or of this sheet.', { value: ref }); return; }
                if (!ids.includes(id)) ids.push(id);
            }
            next[k] = ids;
        });
        if (bad) { results.push(Object.assign(out, { status: 'conflict', why: bad })); return; }
        const show = (k, v) => (v == null ? '' : k === 'members' ? v.join('; ') : k === 'blocked' || k === 'allowed' ? v.map(nameOf).join('; ') : String(v));
        if (rec) {
            Object.keys(next).forEach((k) => { if (next[k] !== undefined) rec[k] = next[k]; });
            plan.ops.push({ al: { create: rec } });
            Object.keys(next).forEach((k) => { if (next[k] !== undefined) out.changes.push({ field: label(k), before: '', after: show(k, next[k]) }); });
            results.push(Object.assign(out, { status: 'add', alId: rec.id, name: rec.name }));
            return;
        }
        out.alId = list.id;
        out.name = listLabel(list);
        const set = {};
        Object.keys(next).forEach((k) => {
            if (k === 'name' && next[k] === undefined) return;   // a list keeps a name
            if (same(list[k], next[k])) return;
            set[k] = next[k] === undefined ? null : next[k];
            out.changes.push({ field: label(k), before: show(k, list[k]), after: show(k, next[k]) });
        });
        if (Object.keys(set).length) { plan.ops.push({ al: { id: list.id, set } }); out.status = 'change'; }
        results.push(out);
    });
    return csvFinish(plan, results);
}

// One row per provider (providers.csv). Found by its id, then by its name
// (any case); a name two providers share is a conflict until the row gives
// the id. A row matching nothing is a new provider, under the sheet's id when
// no provider here has it, and needs its name. Blank cells leave a field as it
// is, as everywhere here.
function csvPlanProviders(rows, plan) {
    const results = [];
    const claimed = new Set();
    const label = (key) => csvTargetLabel(csvTarget(`pv:${key}`));
    const isFlag = (key) => { const x = PROVIDER_FIELDS.find((y) => y.key === key); return !!x && x.kind === 'flag'; };
    const show = (key, v) => (key === 'service' ? providerServiceLabel(v) : isFlag(key) ? (v ? t('Yes') : (v === false ? t('No') : '')) : (v === undefined || v === null ? '' : String(v)));
    const same = (a, b, key) => (key && isFlag(key) ? !!a === !!b : String(a == null ? '' : a).trim() === String(b == null ? '' : b).trim());
    let room = PROVIDER_MAX - (state.providers || []).length;
    rows.forEach(({ index, vals }) => {
        if (!Object.keys(vals).length) return;
        const out = { index, name: '', status: 'same', changes: [], notes: [], why: '' };
        const conflict = (why) => { results.push(Object.assign(out, { status: 'conflict', why })); };
        const values = {}, errors = [];
        Object.keys(vals).forEach((key) => {
            const tg = csvTarget(key);
            const res = tg.parse(vals[key]);
            if (res.error) errors.push(t('{value} is not a valid {field}.', { value: String(vals[key]).trim() || '—', field: csvTargetLabel(tg) }));
            else values[key.slice(3)] = res.value;
        });
        const f = (k) => PROVIDER_FIELDS.find((x) => x.key === k);
        // A flag the sheet says no to is a change that clears it (the record
        // drops a false flag), not a blank cell.
        Object.keys(values).forEach((k) => {
            if (k === 'id' || !f(k)) return;
            if (f(k).kind === 'flag' && values[k] === false) return;
            const v = fieldRead(f(k))(values[k], values);
            if (v === undefined) delete values[k]; else values[k] = v;
        });
        out.name = values.name || values.id || '';
        if (errors.length) { conflict(errors.join(' ')); return; }
        let p = values.id ? providerById(values.id) : null;
        if (!p && values.name) {
            const low = values.name.toLowerCase();
            const hits = (state.providers || []).filter((x) => providerLabel(x).toLowerCase() === low);
            if (hits.length > 1) { conflict(t('{name} is the name of more than one provider: add its provider_id to say which.', { name: values.name })); return; }
            p = hits[0] || null;
        }
        const fields = PROVIDER_FIELDS.map((x) => x.key).filter((k) => k !== 'id' && values[k] !== undefined);
        if (!p) {
            if (!values.name) { conflict(t('A new provider needs a name.')); return; }
            if (claimed.has(`new:${values.name.toLowerCase()}`)) { conflict(t('Another row is this provider.')); return; }
            // An id an earlier row's new provider already took is that one:
            // nothing is written until the plan is, so providerById cannot see it.
            if (values.id && claimed.has(`id:${values.id}`)) { conflict(t('Another row is this provider.')); return; }
            if (room <= 0) { conflict(t('A network holds at most {n} providers.', { n: PROVIDER_MAX })); return; }
            room--;
            claimed.add(`new:${values.name.toLowerCase()}`);
            const fieldsIn = {};
            fields.forEach((k) => { if (values[k] !== false || !isFlag(k)) fieldsIn[k] = values[k]; });
            const rec = makeProvider(Object.assign({ id: values.id && !providerById(values.id) ? values.id : undefined }, fieldsIn));
            claimed.add(`id:${rec.id}`);
            plan.ops.push({ pv: { create: rec } });
            fields.forEach((k) => out.changes.push({ field: label(k), before: '', after: show(k, values[k]) }));
            Object.assign(out, { status: 'add', pvId: rec.id, name: providerLabel(rec) });
            results.push(out);
            return;
        }
        if (claimed.has(p.id)) { conflict(t('Another row is this provider.')); return; }
        claimed.add(p.id);
        out.pvId = p.id;
        out.name = providerLabel(p);
        const set = {};
        fields.forEach((k) => {
            if (same(p[k], values[k], k)) return;
            set[k] = values[k];
            out.changes.push({ field: label(k), before: show(k, p[k]), after: show(k, values[k]) });
        });
        if (Object.keys(set).length) {
            out.status = 'change';
            plan.ops.push({ pv: { id: p.id, set } });
        }
        results.push(out);
    });
    return csvFinish(plan, results);
}

// One row per saved search (searches.csv). Found by its id, then by its name
// (any case; names are unique, so at most one). A row matching nothing is a
// new search, under the sheet's id when no search here has it, and needs a
// name and a search. A search Topo does not understand, or one that reads
// what this browser alone remembers (was:, has:history), is refused on its
// row, as Save refuses it; a row that leaves an existing search's text as it
// is keeps it, whatever it says, so a sheet exported and imported back
// changes nothing. The columns and the sort are tokens (csvSearchColumnKey);
// one naming no column is a conflict that names it. Blank cells leave a field
// as it is, as everywhere here. At most SEARCH_MAX. A name is found as the
// rows above leave the names (one a row renames away is free), and is checked
// against what the whole sheet leaves them, so two searches can swap names:
// a row whose name another search still has at the end is a conflict.
function csvPlanSearches(rows, plan) {
    const results = [];
    const claimed = new Set();
    const opOf = new Map();         // result -> the op it pushed
    const label = (key) => csvTargetLabel(csvTarget(`sq:${key}`));
    const show = (key, v) => {
        if (v === undefined || v === null) return '';
        if (key === 'columns') return v.map(csvSearchColumnLabel).join(', ');
        if (key === 'sort') return csvSearchColumnLabel(v);
        if (key === 'desc' || key === 'print') return v ? t('Yes') : t('No');
        return String(v);
    };
    const keys = SEARCH_FIELDS.map((f) => f.key).filter((k) => k !== 'id');
    const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
    // Who holds each name, as the rows above leave them.
    const names = new Map((state.searches || []).map((s) => [s.name.toLowerCase(), s.id]));
    let room = SEARCH_MAX - (state.searches || []).length;
    rows.forEach(({ index, vals }) => {
        if (!Object.keys(vals).length) return;
        const out = { index, name: '', status: 'same', changes: [], notes: [], why: '' };
        const conflict = (why) => { results.push(Object.assign(out, { status: 'conflict', why })); };
        const values = {}, errors = [];
        Object.keys(vals).forEach((key) => {
            const tg = csvTarget(key);
            const res = tg.parse(vals[key]);
            if (res.error) errors.push(t('{value} is not a valid {field}.', { value: String(vals[key]).trim() || '—', field: csvTargetLabel(tg) }));
            else values[key.slice(3)] = res.value;
        });
        if (values.id !== undefined) values.id = asGroupRef(values.id);
        out.name = values.name || values.id || '';
        if (errors.length) { conflict(errors.join(' ')); return; }
        let s = values.id ? searchById(values.id) : null;
        if (!s && values.name) {
            // As the rows above leave the names: one renamed away is free, and
            // one a new row above took is that row's (not in state yet).
            s = searchById(names.get(values.name.toLowerCase())) || null;
        }
        if (s) {
            if (claimed.has(s.id)) { conflict(t('Another row is this saved search.')); return; }
        } else {
            if (!values.name || !values.query) { conflict(t('A new saved search needs a name and a search.')); return; }
            if (claimed.has(`new:${values.name.toLowerCase()}`)) { conflict(t('Another row is this saved search.')); return; }
            // An id an earlier row's new search already took is that one:
            // nothing is written until the plan is, so searchById cannot see it.
            if (values.id && claimed.has(`id:${values.id}`)) { conflict(t('Another row is this saved search.')); return; }
        }
        // The search's text: checked only when it is new or changes.
        if (values.query !== undefined && !(s && s.query === values.query)) {
            const q = values.query;
            if (q.length > SEARCH_QUERY_MAX) { conflict(t('A saved search can be at most {n} characters long.', { n: SEARCH_QUERY_MAX })); return; }
            const local = queryLocalTerms(q);
            if (local.length) { conflict(t('{terms} reads what this browser remembers, so a saved search cannot use it: it would match differently on another computer.', { terms: local.join(' ') })); return; }
            const parsed = parseQuery(q);
            if (parsed.errors.length) { conflict(t('{query} is not understood: {terms}', { query: q, terms: parsed.errors.join(' ') })); return; }
            if (!parsed.terms.length) { conflict(t('A saved search needs a search.')); return; }
        }
        // The columns and the sort, as keys. A key the search keeps already
        // reads as itself, drawn by this build or not.
        const allow = new Set(s ? (s.columns || []).concat(s.sort ? [s.sort] : []) : []);
        const unknown = [];
        if (values.columns !== undefined) {
            const tokens = values.columns.split(';').map((x) => x.trim()).filter(Boolean);
            const cols = [];
            tokens.forEach((tok) => { const k = csvSearchColumnKey(tok, allow); if (!k) unknown.push(tok); else if (k !== TV_FIXED_COL && !cols.includes(k)) cols.push(k); });
            if (cols.length > SEARCH_COLUMNS_MAX) { conflict(t('A saved search can print at most {n} columns.', { n: SEARCH_COLUMNS_MAX })); return; }
            if (cols.length) values.columns = cols; else if (!unknown.length) delete values.columns;
        }
        if (values.sort !== undefined) {
            const k = csvSearchColumnKey(values.sort, allow);
            if (!k) unknown.push(values.sort); else values.sort = k;
        }
        if (unknown.length) { conflict(unknown.map((name) => t('No column is called {name}.', { name })).join(' ')); return; }
        // The name is checked once every row is read (below), against what
        // the whole sheet leaves.
        const given = keys.filter((k) => values[k] !== undefined);
        if (!s) {
            if (room <= 0) { conflict(t('A network can keep at most {n} saved searches.', { n: SEARCH_MAX })); return; }
            room--;
            claimed.add(`new:${values.name.toLowerCase()}`);
            const fieldsIn = {};
            given.forEach((k) => { fieldsIn[k] = values[k]; });
            if (values.id && !searchById(values.id)) fieldsIn.id = values.id;
            const rec = makeSearch(fieldsIn);
            claimed.add(`id:${rec.id}`);
            if (!names.has(rec.name.toLowerCase())) names.set(rec.name.toLowerCase(), rec.id);
            const op = { sq: { create: rec } };
            plan.ops.push(op);
            opOf.set(out, op);
            keys.forEach((k) => { if (rec[k] !== undefined) out.changes.push({ field: label(k), before: '', after: show(k, rec[k]) }); });
            Object.assign(out, { status: 'add', sqId: rec.id, name: rec.name });
            results.push(out);
            return;
        }
        claimed.add(s.id);
        out.sqId = s.id;
        out.name = s.name;
        // What the search would be, read through its fields (a descending
        // with no sort is none), against what it is.
        const next = readFields(SEARCH_FIELDS, Object.assign({}, s, ...given.map((k) => ({ [k]: values[k] }))));
        const set = {};
        keys.forEach((k) => {
            if (same(s[k], next[k])) return;
            set[k] = next[k] === undefined ? null : next[k];
            out.changes.push({ field: label(k), before: show(k, s[k]), after: show(k, next[k]) });
        });
        if (Object.keys(set).length) {
            out.status = 'change';
            if (set.name) {
                if (names.get(s.name.toLowerCase()) === s.id) names.delete(s.name.toLowerCase());
                if (!names.has(set.name.toLowerCase())) names.set(set.name.toLowerCase(), s.id);
            }
            const op = { sq: { id: s.id, set } };
            plan.ops.push(op);
            opOf.set(out, op);
        }
        results.push(out);
    });
    // The names, as the whole sheet leaves them: a row that gives a search a
    // name another one still has is a conflict, and its op goes. Taking a row
    // back can leave its search's old name where another row put it, so
    // again until none clashes. A search the sheet leaves its name keeps it;
    // of two rows giving one name, the earlier keeps it.
    for (;;) {
        const giver = new Map();    // search id -> the row that names it
        opOf.forEach((op, r) => {
            const name = op.sq.create ? op.sq.create.name : op.sq.set.name;
            if (name) giver.set(op.sq.create ? op.sq.create.id : op.sq.id, { r, name });
        });
        const holders = new Map();  // lower name -> [{ id, r }]
        const hold = (id, name, r) => { const k = name.toLowerCase(); if (!holders.has(k)) holders.set(k, []); holders.get(k).push({ id, r }); };
        (state.searches || []).forEach((x) => { if (!giver.has(x.id)) hold(x.id, x.name, null); });
        giver.forEach(({ r, name }, id) => hold(id, name, r));
        const losers = [];
        holders.forEach((list) => {
            if (list.length < 2) return;
            const rows = list.filter((h) => h.r).sort((a, b) => a.r.index - b.r.index);
            losers.push(...(list.some((h) => !h.r) ? rows : rows.slice(1)).map((h) => h.r));
        });
        if (!losers.length) break;
        losers.forEach((r) => {
            const at = plan.ops.indexOf(opOf.get(r));
            if (at > -1) plan.ops.splice(at, 1);
            opOf.delete(r);
            Object.assign(r, { status: 'conflict', why: t('A saved search with this name already exists.'), changes: [] });
        });
    }
    return csvFinish(plan, results);
}

// A subnet's value as the review shows it, and equal as the field means it.
function csvShowNet(key, v) {
    if (key === 'dhcp' || key === 'drawZone') return typeof v === 'boolean' ? t(v ? 'Yes' : 'No') : '';
    return v === undefined || v === null ? '' : String(v);
}
function csvSameNet(key, a, b) {
    if (key === 'dhcp') return !!a === !!b;
    if (key === 'drawZone') return (typeof a === 'boolean' ? a : null) === (typeof b === 'boolean' ? b : null);
    if (key === 'gateway') return (isBlank(a) && isBlank(b)) || sameIp(String(a || ''), String(b || ''));
    if (key === 'dns') return dnsKey(a) === dnsKey(b);
    return String(a == null ? '' : a).trim() === String(b == null ? '' : b).trim();
}

// ============================================================================
// Writing a plan
// ============================================================================
// Onto any document of the editor's shape: the live one (state) or a scratch
// copy. The document is lent to the model's helpers for the length of the
// write (as diagnoseDoc does), so bindLink() picks the interfaces of a cable
// the sheet gave no port for on the document being written, not the live one.
// Every record touched or made is then read back through the normalizer.
function csvWrite(plan, doc) {
    // Out of any pass the caller has open: the swap below lends doc's arrays
    // to the model's helpers, and an open pass would answer from the live
    // document's indexes. The binds open their own over doc. Not a pass
    // itself: it writes.
    return withoutLookupPass(() => {
        const held = { nodes: state.nodes, links: state.links, networks: state.networks, groups: state.groups, wifi: state.wifi, providers: state.providers, searches: state.searches };
        if (!Array.isArray(doc.networks)) doc.networks = [];
        if (!Array.isArray(doc.groups)) doc.groups = [];
        if (!Array.isArray(doc.wifi)) doc.wifi = [];
        state.nodes = doc.nodes; state.links = doc.links; state.networks = doc.networks; state.groups = doc.groups; state.wifi = doc.wifi;
        if (!Array.isArray(doc.providers)) doc.providers = held.providers || [];
        state.providers = doc.providers;
        // The saved searches likewise (searches.csv writes them), and a
        // scratch copy that brought none borrows a copy of the live list,
        // never the list itself.
        if (!Array.isArray(doc.searches)) doc.searches = cloneData(held.searches || []);
        state.searches = doc.searches;
        const touched = new Set(), newLinks = new Set();
        try {
            // Groups before anything names them, each read back through
            // GROUP_FIELDS as a loaded document's are; the parents are made sound
            // once they all exist (a sheet may name a parent further down).
            const readGroup = (rec) => readFields(GROUP_FIELDS, writeFields(GROUP_FIELDS, rec));
            plan.ops.forEach((op) => {
                if (!op.grp) return;
                if (op.grp.create) { doc.groups.push(readGroup(cloneData(op.grp.create))); return; }
                const at = doc.groups.findIndex((g) => g.id === op.grp.id);
                if (at > -1) {
                    const set = Object.assign({}, op.grp.set);
                    // 'bottom' is the default, which is stored as nothing.
                    if (set.numbering === 'bottom') set.numbering = undefined;
                    const next = Object.assign({}, doc.groups[at], set);
                    if (op.grp.set.kind === 'rack' && !Number.isInteger(next.uHeight)) next.uHeight = RACK_U_DEFAULT;
                    // A rack's new height moves its devices as the rail's does
                    // (applyRackHeight: each keeps the units printed beside it,
                    // and those in units it loses lose their places), worked out
                    // with the numbering the row leaves it with.
                    if (set.uHeight !== undefined && isRackGroup(doc.groups[at]) && next.kind === 'rack') {
                        applyRackHeight(Object.assign(next, { uHeight: doc.groups[at].uHeight }), set.uHeight, doc.nodes);
                    }
                    doc.groups[at] = readGroup(next);
                }
            });
            if (plan.ops.some((op) => op.grp)) repairGroupParents(doc.groups);
            // Subnets first, each read back through NETWORK_FIELDS as a loaded
            // document's are, so what a device row in the same apply finds is
            // already the network a reload would read.
            plan.ops.forEach((op) => {
                if (!op.net) return;
                const read = (rec) => readFields(NETWORK_FIELDS, writeFields(NETWORK_FIELDS, rec));
                if (op.net.create) { doc.networks.push(read(cloneData(op.net.create))); return; }
                const at = doc.networks.findIndex((n) => n.id === op.net.id);
                if (at > -1) doc.networks[at] = read(Object.assign({}, doc.networks[at], op.net.set));
            });
            // The Wi-Fi networks likewise, through WIFI_FIELDS. A row names a
            // subnet the map already has (csvPlanWifi), so they can come after.
            plan.ops.forEach((op) => {
                if (!op.wifi) return;
                const read = (rec) => readFields(WIFI_FIELDS, writeFields(WIFI_FIELDS, rec));
                if (op.wifi.create) { doc.wifi.push(read(cloneData(op.wifi.create))); return; }
                const at = doc.wifi.findIndex((w) => w.id === op.wifi.id);
                if (at > -1) doc.wifi[at] = read(Object.assign({}, doc.wifi[at], op.wifi.set));
            });
            // The providers likewise, through PROVIDER_FIELDS.
            plan.ops.forEach((op) => {
                if (!op.pv) return;
                const read = (rec) => readFields(PROVIDER_FIELDS, writeFields(PROVIDER_FIELDS, rec));
                if (op.pv.create) { doc.providers.push(read(cloneData(op.pv.create))); return; }
                const at = doc.providers.findIndex((p) => p.id === op.pv.id);
                if (at > -1) doc.providers[at] = read(Object.assign({}, doc.providers[at], op.pv.set));
            });
            // The watched addresses likewise, through WATCH_FIELDS (v20); a
            // field the row clears is null in the set, read as none.
            plan.ops.forEach((op) => {
                if (!op.wa) return;
                if (!Array.isArray(doc.watch)) doc.watch = cloneData(state.watch || []);
                const read = (rec) => readFields(WATCH_FIELDS, writeFields(WATCH_FIELDS, rec));
                if (op.wa.create) { doc.watch.push(read(cloneData(op.wa.create))); return; }
                const at = doc.watch.findIndex((x) => x.id === op.wa.id);
                if (at > -1) doc.watch[at] = read(Object.assign({}, doc.watch[at], op.wa.set));
            });
            // The address lists likewise, through LIST_FIELDS (v21).
            plan.ops.forEach((op) => {
                if (!op.al) return;
                if (!Array.isArray(doc.lists)) doc.lists = cloneData(state.lists || []);
                const read = (rec) => readFields(LIST_FIELDS, writeFields(LIST_FIELDS, rec));
                if (op.al.create) { doc.lists.push(read(cloneData(op.al.create))); return; }
                const at = doc.lists.findIndex((x) => x.id === op.al.id);
                if (at > -1) doc.lists[at] = read(Object.assign({}, doc.lists[at], op.al.set));
            });
            // The saved searches likewise, through SEARCH_FIELDS. A field the
            // row clears is null in the set, which the fields read as none.
            plan.ops.forEach((op) => {
                if (!op.sq) return;
                const read = (rec) => readFields(SEARCH_FIELDS, writeFields(SEARCH_FIELDS, rec));
                if (op.sq.create) { doc.searches.push(read(cloneData(op.sq.create))); return; }
                const at = doc.searches.findIndex((x) => x.id === op.sq.id);
                if (at > -1) doc.searches[at] = read(Object.assign({}, doc.searches[at], op.sq.set));
            });
            // The columns the sheet makes, before any device holds a value for one.
            plan.ops.forEach((op) => {
                if (op.column && !(doc.columns || []).some((c) => c.id === op.column.id)) doc.columns = normalizeCustomColumns((doc.columns || []).concat(op.column));
            });
            plan.ops.forEach((op) => {
                if (op.create) { const rec = cloneData(op.create); doc.nodes.push(rec); touched.add(rec.id); }
            });
            // By id, first wins as find() does. The loop below only sets fields
            // on the records it finds and never adds to or drops from the
            // lists, so the maps stay true for its length.
            const nodeById = new Map(), linkById = new Map();
            doc.nodes.forEach((n) => { if (!nodeById.has(n.id)) nodeById.set(n.id, n); });
            doc.links.forEach((l) => { if (!linkById.has(l.id)) linkById.set(l.id, l); });
            plan.ops.forEach((op) => {
                if (op.create || op.link || op.net || op.grp || op.wifi || op.pv || op.sq || op.column) return;
                if (op.linkId) {
                    const link = linkById.get(op.linkId);
                    if (link) Object.assign(link, op.set);
                    if (link && link.cable === null) delete link.cable;   // every fact cleared
                    if (link && link.wifi === null) delete link.wifi;
                    return;
                }
                if (op.order) {
                    const node = nodeById.get(op.order.nodeId);
                    if (!node) return;
                    const at = (i) => op.order.ids.indexOf(i.id);
                    node.interfaces = (node.interfaces || []).slice().sort((a, b) => at(a) - at(b));
                    touched.add(node.id);
                    return;
                }
                if (op.port) {
                    const node = nodeById.get(op.port.nodeId);
                    if (!node) return;
                    Object.keys(op.port.set).forEach((k) => setPortAttr(node, op.port.id, k, op.port.set[k]));
                    touched.add(node.id);
                    return;
                }
                if (op.iface) {
                    const node = nodeById.get(op.iface.nodeId);
                    if (!node) return;
                    node.interfaces = node.interfaces || [];
                    let iface = node.interfaces.find((i) => i.id === op.iface.id);
                    if (!iface && op.iface.create) { iface = { id: op.iface.id, name: op.iface.name, ip: '' }; node.interfaces.push(iface); }
                    if (iface) csvSetIface(iface, op.iface.set);
                    touched.add(node.id);
                    return;
                }
                const node = nodeById.get(op.nodeId);
                if (!node) return;
                Object.keys(op.set).forEach((k) => csvSetNodeValue(node, k, op.set[k]));
                (op.drop || []).forEach((k) => { delete node[k]; });
                touched.add(node.id);
            });
            // Bound in a lookup pass kept true as each cable lands: a thousand
            // devices hanging off one box without a faceplate is a thousand
            // binds, each asking which of the box's NICs are free, and unindexed
            // that froze the Review click for minutes.
            withLookupPass(() => plan.ops.forEach((op) => {
                if (!op.link) return;
                if (!getNode(op.link.source) || !getNode(op.link.target)) return;
                const link = bindLink(cloneData(op.link));
                // An end the sheet left blank in its port column stays with no port.
                (op.noPort || []).forEach((side) => { link[side] = null; });
                doc.links.push(link);
                lookupPassAddLink(link);
                newLinks.add(link.id);
                touched.add(link.source); touched.add(link.target);
            }));
            // Through the normalizer: what a reload would read these records as.
            doc.nodes.forEach((n, i) => { if (touched.has(n.id)) doc.nodes[i] = normalizeLoadedNode(serializeNode(n)); });
            // And the host rule over the whole list, as save() and a reload keep
            // it: a VM the sheet put on a host goes where the host is.
            repairHosts(doc.nodes);
            const setLinks = new Set(plan.ops.filter((op) => op.linkId).map((op) => op.linkId));
            doc.links.forEach((l, i) => { if (newLinks.has(l.id) || setLinks.has(l.id)) doc.links[i] = normalizeLoadedLink(serializeLink(l)); });
        } finally {
            state.nodes = held.nodes; state.links = held.links; state.networks = held.networks; state.groups = held.groups; state.wifi = held.wifi; state.providers = held.providers; state.searches = held.searches;
        }
    });
}

// The findings the plan would leave, against the ones there now.
function csvFindingsDelta(plan) {
    if (!plan.ops.length || plan.errors.length) return [];
    const scratch = cloneData({ nodes: state.nodes, links: state.links, networks: state.networks, groups: state.groups, wifi: state.wifi, providers: state.providers, searches: state.searches });
    csvWrite(plan, scratch);
    return findingsDelta(topologyFindings(), diagnoseDoc(scratch).findings);
}

// One transaction however many rows: one undo step, one save, one redraw.
// The devices it added or changed are selected afterwards, so the next thing
// done (a bulk edit, a move) applies to them. -> { added, changed }.
function applyCsvPlan(plan) {
    const n = { added: plan.counts.add, changed: plan.counts.change };
    if (!plan.ops.length || plan.errors.length || readOnlyRefuses()) return { added: 0, changed: 0 };
    batch(() => {
        csvWrite(plan, state);
        pruneSelection();
        save();
        renderCanvasOnly();
    });
    renderGroupsPanel();   // a sheet may have made groups, or filled them
    // A sheet of saved searches: the ☆ and the ▾ Saved menu say so now.
    if (plan.ops.some((op) => op.sq) && typeof updateQueryBar === 'function') {
        updateQueryBar();
        if (typeof renderSavedMenu === 'function') renderSavedMenu();
    }
    const ids = plan.newIds.concat(plan.touchedIds).filter((id) => getNode(id));
    if (ids.length) {
        selectEntries(ids.map((id) => ({ type: 'node', id })));
        const v = mapViewport();   // what is seen of the map (on a phone, under the bars)
        const { x, y, zoom } = state.camera;
        const added = plan.newIds.map(getNode).filter(Boolean);
        // Inset by a device's own size: one whose centre is on the edge, or
        // under the floating map controls, is not one anybody sees.
        const m = 70;
        if (added.some((nd) => nd.x * zoom + x < v.left + m || nd.x * zoom + x > v.left + v.width - m || nd.y * zoom + y < v.top + m || nd.y * zoom + y > v.top + v.height - m)) fitToView();
    } else renderSelection();
    showToast(t('Imported: {added} added, {changed} changed.', n), 'ok');
    return n;
}

// ============================================================================
// Paste anything: the addresses a network has seen (plan 3.5, phase 3)
// ============================================================================
// What a site has on hand is rarely a spreadsheet: it is the router's ARP
// table or the DHCP server's lease list, copied out of a terminal or a web
// page. Each vendor prints it its own way, and the draft's answer was a parser
// per family. This is one tolerant pass instead, because every one of them
// says the same thing: an address, the MAC that answered for it, and
// sometimes a name, on one line:
//
//   Linux     ip neigh         10.0.0.5 dev eth0 lladdr aa:bb:cc:dd:ee:ff REACHABLE
//             arp -a           pc1.lan (10.0.0.5) at aa:bb:cc:dd:ee:ff [ether] on eth0
//             /proc/net/arp    10.0.0.5  0x1  0x2  aa:bb:cc:dd:ee:ff  *  br-lan
//   macOS     arp -a           ? (10.0.0.5) at a:bb:c:dd:e:f on en0 ifscope [ethernet]
//   Windows   arp -a           10.0.0.5   aa-bb-cc-dd-ee-ff   dynamic
//             DHCP server      10.0.0.5  255.255.255.0  aa-bb-cc-dd-ee-ff  pc1.corp.local  Active
//   Cisco     show ip arp      Internet  10.0.0.5  3  aabb.ccdd.eeff  ARPA  Vlan10
//             show ip dhcp binding   10.0.0.5  01aa.bbcc.ddee.ff  Mar 01 2026 10:00 AM  Automatic
//   HP/Aruba  show arp         10.0.0.5  aabbcc-ddeeff  dynamic  12
//   Juniper   show arp         aa:bb:cc:dd:ee:ff 10.0.0.5 pc1.example.com ge-0/0/1.0 none
//   MikroTik  /ip arp print    0 DC 10.0.0.5 AA:BB:CC:DD:EE:FF ether2
//             lease print detail  address=10.0.0.5 mac-address=… host-name="pc1"
//   dnsmasq   leases file      1729900000 aa:bb:cc:dd:ee:ff 10.0.0.5 pc1 01:aa:bb:…
//   ISC       dhcpd.leases     lease 10.0.0.5 { hardware ethernet aa:…; client-hostname "pc1"; }
//
// So a line is cut into words and each word is asked what it is: a MAC in any
// of the spellings above (colons, dashes, Cisco's dots, HP's two halves, bare
// hex with a letter in it; a DHCP client id is the MAC behind a 01, the
// Ethernet hardware type), an address, a netmask (which then gives the
// address its prefix), or else maybe a name. A name is the value of a
// host-name key when the line has one, the word before "(address)" as
// Linux's arp writes it, or else the first word that is none of the vendors'
// own vocabulary (states, flags, interface names, dates, durations); only its
// first label is kept (pc1.corp.local is pc1). Two records that are one
// entry over several lines are joined first: an ISC lease block, and
// MikroTik's indented key=value continuation lines.
//
// Left out, and counted as such: an address with no MAC beside it (an
// incomplete ARP entry, a Windows "Interface:" heading), broadcast and
// multicast MACs and addresses, loopback, unspecified and link-local ones (a
// 169.254 address is a device that failed to get one, not a fact about the
// network). The same address and MAC seen twice is one observation.
//
// A network scan says it too, but not on one line, so it is read before the
// lines are (seenScan):
//
//   nmap      normal output    Nmap scan report for pc1.lan (10.0.0.5)
//                              Host is up (0.0010s latency).
//                              MAC Address: AA:BB:CC:DD:EE:FF (Raspberry Pi Trading)
//             XML (-oX)        <host><status state="up"/><address addr="10.0.0.5"
//                              addrtype="ipv4"/><address addr="AA:…" addrtype="mac"/>
//                              <hostnames><hostname name="pc1.lan"/></hostnames></host>
//
// A host nmap found up with no MAC is kept: it answered from another network
// (a router's MAC is all a routed scan sees, and nmap prints none), or it is
// the machine that ran the scan. It is a device at that address all the same,
// and the review finds it by its address. A host that is down is not counted.
// arp-scan and netdiscover print one host per line like an ARP table, but the
// words after the MAC are its maker, never its name ("Raspberry Pi Trading
// Ltd" would give "Pi"): their banner, or a tab-separated line whose third
// field has spaces in it, says so.
//
// The observations become a sheet of three columns, IP, MAC and Hostname,
// mapped to the device's address, MAC and name, and go into the same mapping
// and review steps as a spreadsheet: matched by MAC, then IP, a
// new device for an address nobody has, conflicts said, the findings delta,
// Apply as one undo step. Two differences, marked on the sheet (observed): a
// row is found by its MAC or address, never by its name, and a name seen on
// the wire never renames a device that is already on the map.
// What a DHCP client calls itself (DESKTOP-8F3K2Q) is not what the register
// calls it (Reception PC); the review says "Seen as …" instead, and a new
// device still takes the name. An address with no prefix takes the one of
// the network it falls in, as any imported address does, and one in no
// network on the map is a conflict that says so, not a /24 nobody said.
//
// Nothing here goes anywhere: the text is read in the page and only what
// Apply writes is kept.
const SEEN_STOP = new Set(('at on dev lladdr via ether ethernet ifscope permanent static dynamic reachable stale delay probe failed '
    + 'incomplete noarp router proxy arpa internet hardware hwtype hwaddress hwaddr flags mask iface interface address addr type age complete '
    + 'published invalid yes no true false none null dhcp dhcpv4 dhcpv6 automatic manual auto online offline active inactive expired '
    + 'abandoned backup reserved reservation released bound free waiting offered authorized lease leases binding state uid client server '
    + 'ip ipv4 ipv6 mac host hostname name unknown infinite never expires ends starts cltt tstp tsfp atsfp next rewind vendor class set '
    + 'utc gmt am pm min mins sec secs days hours minutes local default other wired wireless connected disconnected self mgmt bridge '
    + 'arp rarp eui id vlan port ports entry entries total count drop reject allow other unicast multicast broadcast '
    + 'internal external lan wan dmz guest trusted untrusted outside inside '
    + 'unreachable activestore persistentstore '
    // The maker's name that lease pages (OPNsense, pfSense) print beside the
    // MAC, looked up from its first half: the OUI's owner is not the host.
    + 'intel apple samsung espressif realtek dell hewlett hewlett-packard cisco ubiquiti tp-link tplink microsoft amazon '
    + 'google sonos huawei xiaomi lenovo asustek asus giga-byte gigabyte super micro supermicro vmware proxmox raspberry '
    + 'murata liteon azurewave foxconn netgear synology qnap hikvision dahua brother canon epson mikrotik routerboard '
    + 'zyxel aruba juniper fortinet nintendo sony roku wistron compal quanta pegatron shenzhen hangzhou tuya '
    + 'corporate corporation corp inc ltd limited co gmbh technologies technology electronics communications networks international '
    + 'dynamique statique dynamisch statisch dinamico estatico dinamica estatica '
    + 'jan feb mar apr may jun jul aug sep sept oct nov dec mon tue wed thu fri sat sun').split(' '));
// Interface names, as Linux, the BSDs, Cisco, Juniper, MikroTik and the
// firewalls print them: a known stem and a number (eth0, Gi1/0/2, ge-0/0/1.0,
// ether2, wan1), or OpenWrt's br-lan.
const SEEN_IFACE_RE = /^(?:eth|ens|enp|eno|enx|en|wlp|wlo|wlan|wl|br|bond|vlan|vl|ether|sfp|sfpplus|ge|xe|et|fa|gi|te|tw|hu|po|lo|bridge|tun|tap|wg|ppp|pppoe|ixl|igb|em|re|vmx|vtnet|mgmt|lan|wan|dmz|port|internal|dhcp|wifi|ath|ra)[-_]?\d[\w./:-]*$|^(?:gigabitethernet|fastethernet|tengigabitethernet|ethernet|port-channel)\d|^br-[\w-]+$/i;
// The keys a lease's name is written under (MikroTik, ISC, OPNsense…).
const SEEN_HOST_KEY_RE = /(?:^|[\s{;])(?:host-name|hostname|client-hostname|host_name|client-name)\s*[=:]?\s*(?:"([^"]*)"|([^\s;,"]*))/i;

// A word as a MAC: 12 hex digits, upper case, or ''. clientId: the 7-byte
// form a DHCP server keys a lease on (01 then the MAC).
function seenMac(word) {
    const w = String(word || '');
    const pad = (parts) => parts.map((p) => p.padStart(2, '0')).join('').toUpperCase();
    const parts = w.split(/[:-]/);
    if (/^[0-9a-f]{1,2}([:-][0-9a-f]{1,2}){5}$/i.test(w) && !/:.*-|-.*:/.test(w)) return { mac: pad(parts) };
    if (/^0?1([:-][0-9a-f]{1,2}){6}$/i.test(w) && !/:.*-|-.*:/.test(w)) return { mac: pad(parts.slice(1)), clientId: true };
    if (/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(w)) return { mac: w.replace(/\./g, '').toUpperCase() };
    if (/^01[0-9a-f]{2}\.[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{2}$/i.test(w)) return { mac: w.replace(/\./g, '').slice(2).toUpperCase(), clientId: true };
    if (/^[0-9a-f]{6}-[0-9a-f]{6}$/i.test(w)) return { mac: w.replace('-', '').toUpperCase() };
    if (/^[0-9a-f]{12}$/i.test(w) && /[a-f]/i.test(w)) return { mac: w.toUpperCase() };
    return null;
}
const seenMacUsable = (hex) => hex.length === 12 && hex !== 'FFFFFFFFFFFF' && hex !== '000000000000' && !macIsGroup(hex);
// A word as an address: { ip, prefix? } | { mask: prefix } | null.
function seenIp(word) {
    const m = /^([0-9a-f:.]+?)(?:\/(\d{1,3}))?$/i.exec(String(word || ''));
    if (!m || !isIpText(m[1])) return null;
    const ip = parseIpText(m[1]);
    if (!ip) return null;
    if (ip.kind() === 'ipv4' && m[2] === undefined && ip.octets[0] === 255) {
        const prefix = ip.prefixLengthFromSubnetMask();
        if (prefix !== null && prefix >= 8) return { mask: prefix };
    }
    return { ip, prefix: m[2] !== undefined ? Number(m[2]) : null };
}
// (Not 'reserved': that is where the documentation ranges are, 192.0.2.0/24
// and 2001:db8::/32, which labs and examples use as real networks.)
const SEEN_SKIP_RANGES = new Set(['unspecified', 'broadcast', 'multicast', 'loopback', 'linkLocal']);
// A word as a host name, or ''. named: the line says this word is the name
// (a host-name key, Linux's "name (address)"), so only its shape is checked;
// a word guessed by position must also be none of the vendors' vocabulary.
function seenHost(word, named) {
    const w = String(word || '').replace(/\.$/, '');
    if (w.length < 2 || w.length > 253 || !/^[a-z0-9][a-z0-9_.-]*$/i.test(w) || !/[a-z]/i.test(w)) return '';
    const label = w.split('.')[0];
    if (!label || !/[a-z]/i.test(label)) return '';
    if (named) return label;
    if (SEEN_STOP.has(w.toLowerCase()) || SEEN_STOP.has(label.toLowerCase()) || SEEN_IFACE_RE.test(w)) return '';
    // HP/Aruba's Port column: a module letter and a number (A1, B24), or a
    // trunk (Trk1).
    if (/^[a-z]\d{1,2}$/i.test(w) || /^trk\d+$/i.test(w)) return '';
    if (/^0x[0-9a-f]+$/i.test(w) || /^[A-Z]{1,3}$/.test(w) || /^\d+([smhdw]\d*)+$/i.test(w) || /^\d+(ms|us|ns)$/i.test(w)) return '';
    return label;
}

// The text as records: [{ text, line }] with the joins described above.
function seenRecords(text) {
    const lines = String(text == null ? '' : text).split(/\r\n|\n|\r/);
    const out = [];
    let block = null;
    lines.forEach((raw, i) => {
        const line = i + 1;
        if (block) {
            block.text += ' ' + raw;
            if (/^\s*\}/.test(raw)) { out.push(block); block = null; }
            return;
        }
        if (/\{\s*$/.test(raw)) { block = { text: raw, line, block: true }; return; }
        const prev = out[out.length - 1];
        if (prev && /^\s+\S/.test(raw) && /\S=/.test(raw) && /\S=/.test(prev.text) && !/^\s*\d+\s/.test(raw)) { prev.text += ' ' + raw; return; }
        out.push({ text: raw, line });
    });
    if (block) out.push(block);
    return out;
}

// One host of a scan as a row, or why not: 'skip' (an address or MAC that is
// no fact about the network) or null (nothing to say). rows/byKey/out as in
// seenExtract; mac may be ''.
function seenScanRow(out, byKey, ipText, macText, name, line) {
    const a = seenIp(ipText);
    if (!a || !a.ip) return;
    const m = macText ? seenMac(macText) : null;
    const mac = m ? m.mac : '';
    if (SEEN_SKIP_RANGES.has(a.ip.range()) || (mac && !seenMacUsable(mac))) { out.skipped++; return; }
    const host = name ? seenHost(name, true) : '';
    const key = `${a.ip.toString()}|${mac}`;
    const had = byKey.get(key);
    if (had) { if (!had.host && host) had.host = host; return; }
    const row = { ip: a.ip.toString(), mac: mac ? fmtColonSafe(mac).toLowerCase() : '', host, line };
    byKey.set(key, row);
    out.rows.push(row);
    if (!mac) out.noMac++;
}
const seenAttr = (tag, name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
    return m ? (m[2] !== undefined ? m[2] : m[3]) : '';
};
// A network scan (see the header), as seenExtract's result, or null when the
// text is not one.
function seenScan(text) {
    const src = String(text == null ? '' : text);
    const out = { rows: [], skipped: 0, noMac: 0 };
    const byKey = new Map();
    if (/<nmaprun[\s>]/i.test(src) || /<host[\s>][\s\S]*?<address\s/i.test(src)) {
        // <host> only: <hosthint> carries the same children for a host nmap
        // had not finished with, and is reported again as a <host>.
        const re = /<host[\s>][\s\S]*?<\/host>/gi;
        let m;
        while ((m = re.exec(src))) {
            const block = m[0];
            const line = src.slice(0, m.index).split(/\r\n|\n|\r/).length;
            const status = /<status\s[^>]*>/i.exec(block);
            if (status && seenAttr(status[0], 'state').toLowerCase() !== 'up') continue;
            let ip = '', mac = '';
            (block.match(/<address\s[^>]*>/gi) || []).forEach((tag) => {
                const kind = seenAttr(tag, 'addrtype').toLowerCase();
                if (kind === 'mac') { if (!mac) mac = seenAttr(tag, 'addr'); } else if (!ip) ip = seenAttr(tag, 'addr');
            });
            // What the user typed on the command line names the host better
            // than its reverse lookup does.
            const names = (block.match(/<hostname\s[^>]*>/gi) || []).map((tag) => ({ name: seenAttr(tag, 'name'), user: seenAttr(tag, 'type').toLowerCase() === 'user' }));
            const named = names.find((n) => n.user && n.name) || names.find((n) => n.name);
            if (ip) seenScanRow(out, byKey, ip, mac, named ? named.name : '', line);
        }
        return out;
    }
    if (/^Nmap scan report for /im.test(src)) {
        let cur = null;
        const flush = () => { if (cur && !cur.down) seenScanRow(out, byKey, cur.ip, cur.mac, cur.name, cur.line); cur = null; };
        src.split(/\r\n|\n|\r/).forEach((raw, i) => {
            const report = /^Nmap scan report for (.+?)\s*$/i.exec(raw);
            if (report) {
                flush();
                let what = report[1];
                const down = /\s*\[host down[^\]]*\]$/i.test(what);
                what = what.replace(/\s*\[[^\]]*\]$/, '');
                const paren = /^(\S+)\s+\(([0-9a-f:.]+)\)$/i.exec(what);
                cur = paren ? { name: paren[1], ip: paren[2], mac: '', line: i + 1, down } : { name: '', ip: what, mac: '', line: i + 1, down };
                return;
            }
            if (!cur) return;
            if (/^Host seems down/i.test(raw)) cur.down = true;
            const mac = /^MAC Address:\s*(\S+)/i.exec(raw);
            if (mac) cur.mac = mac[1];
        });
        flush();
        return out;
    }
    return null;
}

// -> { rows: [{ ip, mac, host, line }], skipped, noMac }. ip carries its
// prefix when the line gave one (a /n, or a netmask beside it). noMac: the
// rows of a scan that found a host without its MAC (only seenScan has them).
function seenExtract(text) {
    const scan = seenScan(text);
    if (scan) return scan;
    const rows = [], byKey = new Map();
    let skipped = 0;
    // arp-scan and netdiscover print the maker where a name would be.
    const makerTail = /\barp-scan\b|\bnetdiscover\b|MAC Vendor \/ Hostname/i.test(String(text || ''));
    seenRecords(text).forEach(({ text: rec, line, block }) => {
        // A bracket right after a MAC is its maker, as pfSense prints it
        // ("aa:bb:… (Raspberry Pi Trading Ltd)"), never the host's name.
        const words = rec.replace(/(\S+)\s*\(([^()]*)\)/g, (all, mac) => (seenMac(mac) ? mac : all))
            .split(/[\s,;()[\]{}"'=<>|]+/).filter(Boolean);
        let ip = null, prefix = null, mask = null, mac = null, idMac = null, sawIp = false;
        const used = new Set();
        words.forEach((w, i) => {
            const m = seenMac(w);
            if (m) {
                used.add(i);
                if (m.clientId) { if (!idMac) idMac = m.mac; } else if (!mac) mac = m.mac;
                return;
            }
            const a = seenIp(w);
            if (!a) return;
            used.add(i);
            if (a.mask !== undefined) { if (mask === null) mask = a.mask; return; }
            sawIp = true;
            if (!ip) { ip = a.ip; prefix = a.prefix; }
        });
        if (!sawIp) return;
        mac = mac || idMac;
        if (!ip || SEEN_SKIP_RANGES.has(ip.range()) || !mac || !seenMacUsable(mac)) { skipped++; return; }
        // The name: a key that says it, Linux's "name (address)", or the first
        // word that is nothing else. A key or a "?" that says there is none
        // is an answer, and no word is guessed in its place.
        let host = null;
        const fields = rec.split('\t').map((f) => f.trim());
        if (makerTail || (fields.length >= 3 && seenIp(fields[0]) && seenMac(fields[1]) && /\S\s+\S/.test(fields[2]))) host = '';
        const keyed = host === null && SEEN_HOST_KEY_RE.exec(rec);
        if (keyed) host = seenHost(keyed[1] !== undefined ? keyed[1] : keyed[2], true);
        if (host === null) {
            const paren = /(\S+)\s+\(\s*([0-9a-f:.]+)\s*\)/i.exec(rec);
            if (paren && parseIpText(paren[2]) && parseIpText(paren[2]).toString() === ip.toString()) host = paren[1] === '?' ? '' : seenHost(paren[1], true);
        }
        // A record of keys and values (an ISC lease block, MikroTik's print
        // detail, Fortinet's index=5 ifname=…) names its host under a key or
        // not at all: guessed by position, its other keys and values would
        // be taken for names ("vendor-class-identifier", "mac-address").
        if (host === null && (block || /[\w-]=\S/.test(rec))) host = '';
        if (host === null) {
            host = '';
            for (let i = 0; i < words.length && !host; i++) if (!used.has(i)) host = seenHost(words[i]);
        }
        const p = prefix !== null ? prefix : (ip.kind() === 'ipv4' ? mask : null);
        const ipText = p !== null && p !== undefined ? `${ip.toString()}/${p}` : ip.toString();
        const key = `${ip.toString()}|${mac}`;
        const had = byKey.get(key);
        if (had) { if (!had.host && host) had.host = host; return; }
        const row = { ip: ipText, mac: fmtColonSafe(mac).toLowerCase(), host, line };
        byKey.set(key, row);
        rows.push(row);
    });
    return { rows, skipped, noMac: 0 };
}

// The observations as a sheet the import reads like any other: IP, MAC and,
// when any line had one, Hostname. lines: the text's line number per row,
// for the review. observed: see the header (no renames).
function seenSheet(found) {
    const named = found.rows.some((r) => r.host);
    return {
        headers: named ? ['IP', 'MAC', 'Hostname'] : ['IP', 'MAC'],
        rows: found.rows.map((r) => (named ? [r.ip, r.mac, r.host] : [r.ip, r.mac])),
        hasHeadings: false,
        observed: true,
        lines: found.rows.map((r) => r.line)
    };
}
const SEEN_MAPPING = ['if:ip', 'if:mac', 'name'];

// ============================================================================
// The dialog
// ============================================================================
const _csv = {
    tab: 'export',
    step: 'map',         // 'map' | 'review'
    parsed: null,        // csvParse() of the text
    headings: null,      // the user's "first row is headings", or null for the guess
    mapping: [],         // per column: target key or ''
    chosen: new Map(),   // heading (normalized) -> what the user picked for it
    plan: null,
    timer: 0,
    seen: null,          // seenExtract() of the text: the addresses it shows
    mode: null,          // what the user picked to read it as, or null for the guess
    autoMode: 'sheet',   // the guess: 'sheet' (spreadsheet rows) or 'seen'
    createGroups: false, // the review's "make the groups the sheet names" tick
    fileName: '',        // the file the text came from, or '' for pasted text
    applying: false,     // waiting on the restore point before Apply
    ansi: false          // the code page a file that was not UTF-8 was read in ('Windows-1252'; csvDecode), or false
};
// What the text is read as: the user's pick, else the guess (csvReparse).
const csvMode = () => (_csv.mode || _csv.autoMode);
const csvEl = (id) => document.getElementById(id);

function openCsvDialog(tab = 'export') {
    _csv.tab = tab;
    renderCsvDialog();
    const scrim = csvEl('csvDialog');
    if (window.CarinoUI) CarinoUI.modal.open(scrim, { onClose: () => { clearTimeout(_csv.timer); } });
    else scrim.hidden = false;
}
function closeCsvDialog() {
    const scrim = csvEl('csvDialog');
    if (window.CarinoUI && CarinoUI.modal.isOpen(scrim)) CarinoUI.modal.close(scrim, 'answered');
    else scrim.hidden = true;
}

function renderCsvDialog() {
    document.querySelectorAll('#csvTabs [data-csvtab]').forEach((b) => {
        const on = b.dataset.csvtab === _csv.tab;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    csvEl('csvPane-export').classList.toggle('hidden', _csv.tab !== 'export');
    csvEl('csvPane-import').classList.toggle('hidden', _csv.tab !== 'import');
    if (_csv.tab === 'export') renderCsvExport(); else renderCsvImport();
    renderCsvFoot();
}

function renderCsvExport() {
    csvEl('csvExportRows').innerHTML = CSV_SHEETS.filter((s) => !s.shown || s.shown()).map((s) => {
        const count = s.build().rows.length;
        return `<div class="csv-sheet" data-sheet="${s.key}">
            <div class="csv-sheet-name"><b>${escapeHtml(csvSheetLabel(s))}</b> <span class="mono csv-sheet-file">${escapeHtml(s.key)}.csv</span>
                <span class="csv-sheet-count">${escapeHtml(t('Rows: {n}', { n: count }))}</span></div>
            <div class="csv-sheet-acts">
                <button type="button" class="btn" data-csv-download="${s.key}"${count ? '' : ' disabled'}>⤓ CSV</button>
                <button type="button" class="btn" data-csv-copy="${s.key}"${count ? '' : ' disabled'}>${escapeHtml(t('Copy as TSV'))}</button>
            </div>
        </div>`;
    }).join('');
}

// ---- Import ----
function csvCurrentSheet() {
    if (csvMode() === 'seen') return _csv.seen && _csv.seen.rows.length ? seenSheet(_csv.seen) : null;
    if (!_csv.parsed || !_csv.parsed.rows.length) return null;
    const headings = _csv.headings === null ? csvHasHeadingRow(_csv.parsed.rows) : _csv.headings;
    return csvSheet(_csv.parsed, headings);
}

// Re-read the text: the mapping is guessed again, except for the columns the
// user has already chosen for (kept by heading).
//
// And what it is read as: an ARP table or a lease list pasted as it was
// printed is one column of text to the spreadsheet reader, which then finds
// no address and no MAC in any column. So when the spreadsheet reading maps
// neither and the extractor found addresses with their MACs, the text is
// read as addresses seen; a sheet with an IP or a MAC column stays a sheet.
// The user can say otherwise either way (Read as).
function csvReparse() {
    const text = csvEl('csvText').value;
    _csv.parsed = text.trim() ? csvParse(text) : null;
    _csv.seen = text.trim() ? seenExtract(text) : null;
    let guess = 'sheet';
    if (_csv.seen && _csv.seen.rows.length) {
        const rows = _csv.parsed ? _csv.parsed.rows : [];
        const asSheet = rows.length ? csvSheet(_csv.parsed, csvHasHeadingRow(rows)) : null;
        const keys = asSheet ? csvAutoMap(asSheet) : [];
        if (!keys.includes('if:ip') && !keys.includes('if:mac')) guess = 'seen';
    }
    _csv.autoMode = guess;
    const sheet = csvCurrentSheet();
    if (!sheet) { _csv.mapping = []; return; }
    if (sheet.observed) {
        // Its columns are known; only what the user picked for them changes.
        _csv.mapping = sheet.headers.map((h, i) => (_csv.chosen.has(csvNorm(h)) ? _csv.chosen.get(csvNorm(h)) : SEEN_MAPPING[i]));
        return;
    }
    const auto = csvAutoMap(sheet);
    const used = new Set();
    _csv.mapping = sheet.headers.map((h, i) => {
        const k = csvNorm(h);
        const picked = _csv.chosen.has(k) ? _csv.chosen.get(k) : auto[i];
        if (!picked || used.has(picked)) return '';
        used.add(picked);
        return picked;
    });
}

function renderCsvImport() {
    const sheet = csvCurrentSheet();
    const review = _csv.step === 'review' && sheet;
    csvEl('csvSource').classList.toggle('hidden', !!review);
    csvEl('csvReview').classList.toggle('hidden', !review);
    csvEl('csvMapWrap').classList.toggle('hidden', !sheet || !!review);
    if (review) { renderCsvReview(); return; }
    // Read as: offered once the text shows an address with its MAC.
    const found = _csv.seen ? _csv.seen.rows.length : 0;
    csvEl('csvReadAs').classList.toggle('hidden', !found);
    csvEl('csvReadAs').querySelectorAll('[data-readas]').forEach((b) => {
        const on = b.dataset.readas === csvMode();
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (!sheet) return;
    csvEl('csvHasHeadings').checked = sheet.hasHeadings;
    csvEl('csvHasHeadings').closest('label').classList.toggle('hidden', !!sheet.observed);
    const kind = csvSheetKind(_csv.mapping);
    const seenLine = () => {
        const named = _csv.seen.rows.filter((r) => r.host).length;
        let line = t('Addresses seen with their MAC: {n}, with a name: {named}.', { n: found, named });
        if (_csv.seen.noMac) line += ' ' + t('Of them, found by a scan without their MAC (on another network, or the machine that ran it): {n}.', { n: _csv.seen.noMac });
        if (_csv.seen.skipped) line += ' ' + t('Lines left out: {n} (no MAC beside the address, or a broadcast, multicast or link-local one).', { n: _csv.seen.skipped });
        return line;
    };
    csvEl('csvKind').textContent = kind === 'mixed' ? t('Map either device columns or cable columns: a sheet is one or the other.')
        : kind === 'mixed-ports' ? t(CSV_MIXED_PORTS)
        : kind === 'mixed-subnets' ? t(CSV_MIXED_SUBNETS)
        : kind === 'mixed-groups' ? t(CSV_MIXED_GROUPS)
        : kind === 'mixed-wifi' ? t(CSV_MIXED_WIFI)
        : kind === 'mixed-providers' ? t(CSV_MIXED_PROVIDERS)
        : kind === 'mixed-watch' ? t(CSV_MIXED_WATCH)
        : kind === 'mixed-lists' ? t(CSV_MIXED_LISTS)
        : kind === 'mixed-searches' ? t(CSV_MIXED_SEARCHES)
            : sheet.observed && kind === 'devices' ? seenLine()
                : t(kind === 'cables' ? 'Rows of cables: {n}' : kind === 'ports' ? 'Rows of ports: {n}' : kind === 'subnets' ? 'Rows of subnets: {n}' : kind === 'groups' ? 'Rows of groups: {n}' : kind === 'wifi' ? 'Rows of Wi-Fi networks: {n}' : kind === 'providers' ? 'Rows of providers: {n}' : kind === 'lists' ? 'Rows of address lists: {n}' : kind === 'watch' ? 'Rows of watched addresses: {n}' : kind === 'searches' ? 'Rows of saved searches: {n}' : 'Rows of devices: {n}', { n: sheet.rows.length });
    csvEl('csvKind').classList.toggle('csv-kind-bad', /^mixed/.test(kind));
    // 'Ports' stays English here, like 'Interface': the full editor's
    // technical vocabulary (see the header).
    const groups = [['device', t('Device')], ['iface', 'Interface'], ['cabling', t('Cabling')], ['cable', t('Cables')], ['port', 'Ports'], ['network', 'Subnets'], ['wifidef', 'Wi-Fi'], ['grpdef', t('Groups')], ['pvdef', t('Providers')], ['sqdef', t('Saved searches')]];
    const opt = (tg, sel) => `<option value="${escapeHtml(tg.key)}"${tg.key === sel ? ' selected' : ''}>${escapeHtml(csvTargetLabel(tg))}${tg.csv && csvNorm(tg.csv) !== csvNorm(csvTargetLabel(tg)) ? ` · ${escapeHtml(tg.csv)}` : ''}</option>`;
    // The network's own columns, and a new one named by the heading: a
    // column of the client's sheet that Topo has no field for comes in as a
    // column of theirs, instead of being left behind (js/model.js "Custom
    // columns"). Offered on a sheet of devices, the only tab they live on.
    const own = csvTargets().filter((tg) => tg.custom && !tg.pending);
    const yours = (sel, heading) => {
        const fresh = sheet.observed || !sheet.hasHeadings ? '' : `<option value="${escapeHtml(CSV_NEW_COLUMN + heading)}"${sel === CSV_NEW_COLUMN + heading ? ' selected' : ''}>${escapeHtml(t('New column: {name}', { name: customName(heading) }))}</option>`;
        return own.length || fresh ? `<optgroup label="${escapeHtml(t('Your columns'))}">${own.map((tg) => opt(tg, sel)).join('')}${fresh}</optgroup>` : '';
    };
    const options = (sel, heading) => `<option value="">${escapeHtml(t('Ignore'))}</option>` + groups.map(([g, label]) =>
        `<optgroup label="${escapeHtml(label)}">${csvTargets().filter((tg) => tg.group === g && !tg.custom).map((tg) => opt(tg, sel)).join('')}</optgroup>`
        + (g === 'device' ? yours(sel, heading) : '')).join('');
    csvEl('csvMap').innerHTML = sheet.headers.map((h, i) => {
        const samples = sheet.rows.slice(0, 3).map((r) => String(r[i] || '').trim()).filter(Boolean);
        return `<div class="csv-col${_csv.mapping[i] ? ' mapped' : ''}">
            <label for="csvCol-${i}"><b>${escapeHtml(h)}</b><span class="csv-sample mono">${escapeHtml(samples.join(' · ') || '—')}</span></label>
            <select id="csvCol-${i}" class="select" data-col="${i}">${options(_csv.mapping[i], h)}</select>
        </div>`;
    }).join('');
}

function renderCsvReview() {
    const plan = _csv.plan;
    const c = plan.counts;
    const bits = [[t('To add'), c.add], [t('To change'), c.change], [t('Unchanged'), c.same], [t('Conflicts'), c.conflict]];
    csvEl('csvCounts').innerHTML = bits.map(([label, n]) => `<span class="paste-count${n ? '' : ' zero'}"><b class="mono">${n}</b> ${escapeHtml(label)}</span>`).join('');
    const msgs = plan.errors.map((m) => `<div class="alert err">${escapeHtml(m)}</div>`);
    if (!plan.errors.length && (plan.newColumns || []).length) {
        msgs.push(`<div class="alert info">${escapeHtml(t('Makes the columns: {names}', { names: plan.newColumns.map((c) => `${c.name} (${t(CUSTOM_KIND_NAMES[c.kind])})`).join(' · ') }))}</div>`);
    }
    // How the file and the sheet's dates were read, where a guess was made.
    if (_csv.ansi) msgs.push(`<div class="alert info">${escapeHtml(t(CSV_ANSI_NOTE, { encoding: _csv.ansi }))}</div>`);
    (plan.notes || []).forEach((m) => msgs.push(`<div class="alert info">${escapeHtml(m)}</div>`));
    csvEl('csvMsgs').innerHTML = msgs.join('');
    csvEl('csvMsgs').classList.toggle('hidden', !msgs.length);
    // Groups the sheet names that the map does not have: made only when
    // ticked, and the tick says which (the ones it will make, once ticked).
    const named = plan.createGroups ? plan.newGroups.map((g) => groupPath(g, state.groups.concat(plan.newGroups))) : plan.missingGroups;
    const box = csvEl('csvGroupsBox');
    box.classList.toggle('hidden', !named.length && !plan.createGroups);
    csvEl('csvCreateGroups').checked = plan.createGroups;
    const shownPaths = named.slice(0, 6).join(' · ') + (named.length > 6 ? ` ${t('…and {n} more.', { n: named.length - 6 })}` : '');
    csvEl('csvGroupsText').textContent = named.length
        ? t(named.length === 1 ? 'Make the group the sheet names that the map does not have: {paths}' : 'Make the {n} groups the sheet names that the map does not have: {paths}', { n: named.length, paths: shownPaths })
        : t('Make the groups the sheet names that the map does not have.');
    const mark = { add: '+', change: '→', same: '=', conflict: '✕' };
    const cls = { add: 'change', change: 'change', same: 'same', conflict: 'bad' };
    const sheet = csvCurrentSheet();
    const first = sheet.hasHeadings ? 2 : 1;   // the sheet's own row numbers
    // Addresses seen are numbered by the line of the text they came from.
    const where = (r) => (sheet.lines ? t('Line {n}', { n: sheet.lines[r.index] }) : t('Row {n}', { n: r.index + first }));
    // A long sheet lists its first rows and says how many more it holds, so
    // the review never reads as the whole of what Apply is about to write.
    // It does not promise those rows are written: an unlisted one may be a
    // conflict, which Apply skips, and the counts above are what tells.
    const hidden = plan.rows.length - CSV_REVIEW_MAX;
    csvEl('csvPreview').innerHTML = plan.rows.slice(0, CSV_REVIEW_MAX).map((r) => {
        const detail = r.status === 'conflict' ? escapeHtml(r.why)
            : r.changes.map((ch) => `${ch.field ? `<span class="bulk-what">${escapeHtml(ch.field)}</span>` : ''}${ch.before ? `${escapeHtml(ch.before)} → ` : ''}${escapeHtml(ch.after)}`).join('<br>')
              + r.notes.map((nt) => `<span class="csv-note">${escapeHtml(nt)}</span>`).join('');
        return `<tr class="paste-${cls[r.status]}">
            <td>${escapeHtml(r.name || '—')}<span class="bulk-what">${escapeHtml(where(r))}</span></td>
            <td class="paste-mark" title="${escapeHtml(r.why || '')}">${mark[r.status]}</td>
            <td class="mono">${detail || escapeHtml(t('Nothing to change.'))}</td>
        </tr>`;
    }).join('')
        + (hidden > 0 ? `<tr class="csv-more"><td colspan="3">${escapeHtml(t(hidden === 1 ? '…and one more row, not listed here. The counts above include it.' : '…and {n} more rows, not listed here. The counts above include them.', { n: hidden }))}</td></tr>` : '');
    csvEl('csvPreviewWrap').classList.toggle('hidden', !plan.rows.length);
    csvEl('csvDelta').innerHTML = findingsDeltaHtml(csvFindingsDelta(plan), (c.add + c.change) > 0 && !plan.errors.length);
}

function renderCsvFoot() {
    const importing = _csv.tab === 'import';
    const review = importing && _csv.step === 'review' && !!csvCurrentSheet();
    const sheet = csvCurrentSheet();
    csvEl('csvBackBtn').classList.toggle('hidden', !review);
    csvEl('csvReviewBtn').classList.toggle('hidden', !importing || review);
    csvEl('csvApplyBtn').classList.toggle('hidden', !review);
    csvEl('csvReviewBtn').disabled = !sheet || !_csv.mapping.some(Boolean) || /^mixed/.test(csvSheetKind(_csv.mapping));
    if (review) {
        const c = _csv.plan.counts;
        csvEl('csvApplyBtn').disabled = !(c.add + c.change) || _csv.plan.errors.length > 0;
    }
    csvEl('csvCloseBtn').textContent = importing ? t('Cancel') : t('Close');
}

function csvToReview() {
    const sheet = csvCurrentSheet();
    if (!sheet || readOnlyRefuses()) return;
    _csv.createGroups = false;   // asked afresh for every review
    _csv.plan = csvPlan(sheet, _csv.mapping, { createGroups: _csv.createGroups });
    _csv.step = 'review';
    renderCsvDialog();
}
function csvApplyDialog() {
    const sheet = csvCurrentSheet();
    if (!sheet) return;
    // Re-planned from the same sheet and mapping: a stale plan is never
    // what is written.
    const plan = csvPlan(sheet, _csv.mapping, { createGroups: _csv.createGroups });
    if (!(plan.counts.add + plan.counts.change) || plan.errors.length) return;
    const apply = () => { closeCsvDialog(); applyCsvPlan(plan); _csv.step = 'map'; };
    // A kept network gets a restore point first (js/restore.js); Cancel,
    // when it cannot be stored, leaves the dialog open. Not kept: nothing
    // stored is changed, and it applies at once as it always did.
    if (!isKept() || !state.libraryId || typeof keepRestorePoints !== 'function') { apply(); return; }
    if (_csv.applying) return;
    _csv.applying = true;
    const id = state.libraryId;
    return keepRestorePoints([id], _csv.fileName ? 'Before importing {file}' : 'Before importing pasted rows', { fileName: _csv.fileName })
        .then((go) => { if (go && state.libraryId === id) apply(); })
        .finally(() => { _csv.applying = false; });
}

// A file's bytes -> { text, encoding }. UTF-8 when the bytes are UTF-8 (a
// BOM or not), UTF-16 when a BOM says so (Excel's "Unicode Text"), else the
// ANSI code page of the page's language (csvAnsiCodePage): Excel on Windows
// saves "CSV (Comma delimited)" in the machine's ANSI code page, and read as
// UTF-8 "Ubicación" came in as "Ubicaci�n", the Spanish headings found
// nothing and the text was stored garbled with nothing said. A fatal decoder
// is what tells them apart: any byte that is not UTF-8 throws, where the
// forgiving one writes U+FFFD.
function csvDecode(buffer) {
    const bytes = new Uint8Array(buffer);
    const strip = (s) => (s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s);
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return { text: strip(new TextDecoder('utf-16le').decode(bytes)), encoding: 'utf-16le' };
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return { text: strip(new TextDecoder('utf-16be').decode(bytes)), encoding: 'utf-16be' };
    try {
        return { text: strip(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), encoding: 'utf-8' };
    } catch (e) {
        const encoding = csvAnsiCodePage();
        return { text: strip(new TextDecoder(encoding).decode(bytes)), encoding };
    }
}
// The code page a Windows machine in the page's language saves "CSV (Comma
// delimited)" in: a Russian Excel writes Windows-1251 and a Japanese one
// Shift_JIS (CP932), and either read as Windows-1252 is Latin junk.
const CSV_ANSI_PAGES = { ru: 'windows-1251', ja: 'shift_jis' };
const csvAnsiCodePage = () => CSV_ANSI_PAGES[window.CarinoI18N ? window.CarinoI18N.current() : 'en'] || 'windows-1252';
// The code page as the note names it (TextDecoder's label is lower case).
const CSV_ANSI_NAMES = { 'windows-1252': 'Windows-1252', 'windows-1251': 'Windows-1251', shift_jis: 'Shift_JIS' };
// Said in the review when the last guess was used.
const CSV_ANSI_NOTE = 'The file is not UTF-8, so it was read as {encoding}, as Excel saves "CSV (Comma delimited)". If a letter looks wrong, save it from Excel as "CSV UTF-8" and open it again.';

// The one way a file comes in (the Open button; the box takes pasted text,
// which the browser has already decoded).
function csvLoadFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        const read = csvDecode(reader.result);
        csvEl('csvText').value = read.text;
        _csv.fileName = file.name || '';   // the restore point's reason (csvApplyDialog)
        // Said in the review, since a guess about the bytes is still a guess.
        _csv.ansi = CSV_ANSI_NAMES[read.encoding] || false;
        _csv.headings = null; _csv.mode = null; _csv.step = 'map'; _csv.chosen.clear();
        csvReparse(); renderCsvDialog();
    };
    reader.onerror = () => showToast(t('Could not read that file.'), 'err');
    reader.readAsArrayBuffer(file);
}

// ---- Wiring ----
(function wireCsvDialog() {
    const scrim = csvEl('csvDialog');
    if (!scrim) return;
    csvEl('csvMenuBtn').addEventListener('click', () => openCsvDialog('export'));
    csvEl('csvTabs').addEventListener('click', (e) => {
        const b = e.target.closest('[data-csvtab]');
        if (!b) return;
        _csv.tab = b.dataset.csvtab;
        renderCsvDialog();
    });
    csvEl('csvExportRows').addEventListener('click', (e) => {
        const dl = e.target.closest('[data-csv-download]');
        if (dl) { downloadCsv(dl.dataset.csvDownload); return; }
        const cp = e.target.closest('[data-csv-copy]');
        if (cp) copyTsv(cp.dataset.csvCopy);
    });
    // Pasted over the whole box, or into an empty one, the text is the
    // clipboard's, which the browser has decoded: the file's code page is no
    // longer what the review should talk about. A paste into the file's text
    // (a row added) still leaves the file's.
    csvEl('csvText').addEventListener('paste', () => {
        const box = csvEl('csvText');
        if (!box.value.trim() || (box.selectionStart === 0 && box.selectionEnd === box.value.length)) { _csv.ansi = false; _csv.fileName = ''; }
    });
    csvEl('csvText').addEventListener('input', () => {
        // An emptied box holds no file: what it holds next is pasted.
        if (!csvEl('csvText').value.trim()) { _csv.ansi = false; _csv.fileName = ''; }
        clearTimeout(_csv.timer);
        _csv.timer = setTimeout(() => { _csv.headings = null; _csv.mode = null; csvReparse(); renderCsvImport(); renderCsvFoot(); }, 200);
    });
    // Read as: spreadsheet rows or addresses seen. The columns differ, so
    // what was picked for the other reading's columns is let go.
    csvEl('csvReadAs').addEventListener('click', (e) => {
        const b = e.target.closest('[data-readas]');
        if (!b || b.dataset.readas === csvMode()) return;
        _csv.mode = b.dataset.readas; _csv.chosen.clear();
        csvReparse(); renderCsvImport(); renderCsvFoot();
    });
    csvEl('csvFileBtn').addEventListener('click', () => csvEl('csvFileInput').click());
    csvEl('csvFileInput').addEventListener('change', (e) => { csvLoadFile(e.target.files && e.target.files[0]); e.target.value = ''; });
    csvEl('csvHasHeadings').addEventListener('change', (e) => {
        _csv.headings = e.target.checked; _csv.chosen.clear();
        csvReparse(); renderCsvImport(); renderCsvFoot();
    });
    // A field is mapped once: picking it for a column takes it off another.
    csvEl('csvMap').addEventListener('change', (e) => {
        const col = e.target.dataset && e.target.dataset.col;
        if (col === undefined) return;
        const i = Number(col), key = e.target.value;
        const sheet = csvCurrentSheet();
        _csv.mapping = _csv.mapping.map((k, j) => (j === i ? key : (key && k === key ? '' : k)));
        // Held by heading, so editing the pasted text keeps what was picked.
        sheet.headers.forEach((h, j) => _csv.chosen.set(csvNorm(h), _csv.mapping[j]));
        renderCsvImport(); renderCsvFoot();
    });
    csvEl('csvReviewBtn').addEventListener('click', csvToReview);
    csvEl('csvBackBtn').addEventListener('click', () => { _csv.step = 'map'; renderCsvDialog(); });
    csvEl('csvApplyBtn').addEventListener('click', csvApplyDialog);
    // The tick re-plans the review with or without the missing groups.
    csvEl('csvCreateGroups').addEventListener('change', (e) => {
        const sheet = csvCurrentSheet();
        if (!sheet || _csv.step !== 'review') return;
        _csv.createGroups = e.target.checked;
        _csv.plan = csvPlan(sheet, _csv.mapping, { createGroups: _csv.createGroups });
        renderCsvDialog();
    });
})();

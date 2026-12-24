// Wiring: node creation, persistence, shortcuts, event handlers, boot.
// Load order: state -> model -> data -> diagnostics -> ui -> app

// Create a node. opts.at = {x,y} drop point; opts.connectTo = node id to
// link to (and inherit its subnet for auto-IP); opts.beside = node id it is
// put next to, in the same row and the same group (paletteAnchor, below).
// A batch of its own, so a
// caller spawning many (a block, a bulk create) can wrap them all in
// one batch and get one undo step and one redraw.
function spawnNode(type, opts = {}) { return batch(() => spawnNodeNow(type, opts)); }
function spawnNodeNow(type, opts) {
    if (readOnlyRefuses()) return null;
    const connectTo = opts.connectTo ? getNode(opts.connectTo) : null;
    const beside = opts.beside ? getNode(opts.beside) : null;
    let x, y;
    if (opts.at) {
        x = opts.at.x; y = opts.at.y;
    } else if (beside) {
        // The next free place in its row, to the right.
        x = beside.x; y = beside.y;
        do { x += 110; } while (state.nodes.some((n) => Math.abs(n.x - x) < 60 && Math.abs(n.y - y) < 60));
    } else if (connectTo) {
        const degree = state.links.filter(l => l.source === connectTo.id || l.target === connectTo.id).length;
        x = connectTo.x + ((degree % 2 === 0 ? -1 : 1) * (70 + Math.floor(degree / 2) * 80));
        y = connectTo.y + 130;
    } else {
        const rect = document.getElementById('networkCanvas').getBoundingClientRect();
        x = (rect.width / 2 - state.camera.x) / state.camera.zoom + (state.nodes.length % 6) * 20;
        y = (rect.height / 2 - state.camera.y) / state.camera.zoom + (state.nodes.length % 6) * 20;
    }
    const node = newNodeRecord(type, x, y);
    const seeded = isReduced();

    // Spawned onto an AP by radio: the seed data's eth0 is the wrong hardware,
    // so rename before it inherits an address.
    if (connectTo && node.interfaces.length && apMediumGuess(connectTo, node) === 'wireless'
        && !node.interfaces.some(ifaceIsWireless) && WIRED_DEFAULT_RE.test(node.interfaces[0].name || '')) {
        node.interfaces[0].name = 'wlan0';
    }

    // Subnet-aware auto-IP: when connecting into an existing subnet, hand the
    // new node the next free host address. Its gateway and DNS are not copied
    // onto it (R7): a declared network hands them down, so the device's own
    // fields stay empty. On a subnet nobody has declared yet the full editor
    // declares it (declareSubnet, js/model.js) with what the drawing already
    // says — the gateway and DNS its devices agree on, or a router on it — so
    // this device and the next one inherit instead of each getting a copy. The
    // seeded profiles still take the best guess onto the device, as they
    // always have: they hide these fields, and their networks are drawn from
    // the seeds.
    let pooledNote = null;
    if (connectTo && node.interfaces.length) {
        const ctx = subnetContext(connectTo);
        if (ctx) {
            const dealt = {};
            const free = nextFreeHost(ctx.networkStr, ctx.prefix, type, dealt);
            if (free && dealt.pooled) pooledNote = t('No address is left outside the DHCP pool {pool}, so {names} takes one from inside it.',
                { pool: dealt.pooled, names: `${node.name || node.id} (${free.split('/')[0]})` });
            if (free) {
                node.interfaces[0].ip = free;
                if (!ctx.network) {
                    if (seeded) { if (ctx.gatewayIp) node.gw = ctx.gatewayIp; }
                    else declareSubnet(ctx.networkStr);
                }
            }
        }
    }

    // Straight into a group (D436): the one its tile was dropped on, or, added
    // by a click beside the selected device, the group that device is in. No
    // rack units: Open rack places it.
    const near = beside || connectTo;
    const intoGroup = groupById(opts.group) || (!opts.at && near && near.group ? groupById(near.group) : null);
    if (intoGroup && !isReduced()) node.group = intoGroup.id;

    state.nodes.push(node);
    if (connectTo && connectTo.id !== node.id) {
        const isVirtual = isVirtualType(connectTo.type) || isVirtualType(type);
        state.links.push(bindLink({ id: nextId('l'), source: connectTo.id, target: node.id, attachment: isVirtual ? 'bridged' : null }));
    }
    // One of several (spawnForSelection): it selects, saves, draws and says once for all.
    if (opts.many) { if (pooledNote) opts.many.push(pooledNote); return node; }
    select(node.id, 'node'); save();
    renderNodeDiagnostics(node, drawnDiag(renderCanvasOnly()));
    // A printer or server that found no address outside the pool: said, as
    // the Add devices preview says it (there is no preview here).
    if (pooledNote) showToast(pooledNote, 'warn');
    // Dropped on a group: said, as a device dragged in is. (Beside a selected
    // device it simply joins that device's group, and the frame shows it.)
    else if (node.group && opts.group && typeof addedToGroupSaid === 'function') showToast(addedToGroupSaid(node, groupById(node.group)), 'ok');
    if (node.group && typeof refreshGroupViews === 'function') refreshGroupViews(true);
    return node;   // as spawnAnnotation does, so a caller can go on to configure it
}
// The palette's click with one device selected: where the new device goes.
// Onto the selected device when that is something others plug into (a
// switch, an access point, anything that routes), when either is virtual (a
// VM lives on its host), or when the selected device has no single uplink to
// share. Otherwise the selected device is an end device hanging off one
// switch or router, as the device added a click ago is: the new one is
// cabled to that same switch or router and put beside the selected device,
// in its group. So Router, Switch, PC, Printer by four clicks is a router, a
// switch and two devices on the switch, not a printer cabled to a PC.
// -> the options for spawnNode: { connectTo, beside? }.
function paletteAnchor(id, type) {
    const n = id ? getNode(id) : null;
    if (!n) return { connectTo: null };
    const carries = (d) => isL2Forwarder(d) || isRoutingDevice(d.type);
    if (carries(n) || isVirtualType(type) || isVirtualType(n.type)) return { connectTo: n.id };
    const ends = state.links.filter((l) => l.source === n.id || l.target === n.id);
    if (ends.length !== 1) return { connectTo: n.id };
    const up = getNode(ends[0].source === n.id ? ends[0].target : ends[0].source);
    return up && carries(up) ? { connectTo: up.id, beside: n.id } : { connectTo: n.id };
}
// The palette's click with several devices selected, or a group picked: a
// new device for each. A group picked as a group (pickedGroups, js/
// groupmap.js: its tab, Shift for more, Select members) gets one inside it,
// uncabled, beside its rightmost device; every other selected device gets
// one cabled to it, as a click with it alone selected does. One undo step.
// The selection stays what it was (the groups whole, their new device with
// them), so the next click adds one more to each.
// -> the new devices, or null when it is not that case (one device, or nothing).
function spawnForSelection(type) {
    const ids = selectedOf('node');
    const groups = isReduced() || typeof pickedGroups !== 'function' ? [] : pickedGroups();
    if (ids.length < 2 && !groups.length) return null;
    if (readOnlyRefuses()) return [];
    return batch(() => {
        const made = [], kept = [], notes = [], grouped = new Set();
        groups.forEach((g) => {
            const members = groupMembers(g.id, true);
            members.forEach((n) => grouped.add(n.id));
            const last = members.reduce((a, b) => (b.x > a.x ? b : a));
            const node = spawnNodeNow(type, { at: { x: last.x + 110, y: last.y }, group: g.id, many: notes });
            if (node) { made.push(node); kept.push({ type: 'node', id: node.id }); }
        });
        ids.filter((id) => !grouped.has(id)).forEach((id) => {
            const node = spawnNodeNow(type, { connectTo: id, many: notes });
            if (node) made.push(node);
        });
        if (!made.length) return made;
        selectEntries([...state.selection, ...kept]);
        save(); renderCanvasOnly();
        if (typeof refreshGroupViews === 'function') refreshGroupViews(true);
        showToast(notes[0] || t('{n} devices added.', { n: made.length }), notes.length ? 'warn' : 'ok');
        return made;
    });
}

// A new device of `type` at (x, y), snapped to the grid, not yet on the map:
// spawnNode() above and Add devices (js/add.js) both start from this, so a
// device made either way carries the same defaults.
function newNodeRecord(type, x, y) {
    const defs = initialDataDefaults[type] || { os: '', ports: '', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.50/24'}] };
    const palette = paletteDefs.find((p) => p.type === type);
    x = Math.round(x / GRID_SNAP) * GRID_SNAP;
    y = Math.round(y / GRID_SNAP) * GRID_SNAP;

    // The default name is the first label a reporter sees on the canvas, so in
    // the reduced profiles it is the palette's localized (and renamed) word, as
    // Add devices names its devices; Advanced keeps "New <type>" in English,
    // like the rest of its vocabulary.
    const prof = PROFILES[state.settings.profile];
    const shown = (prof && prof.renames && prof.renames[type]) || palette?.name || 'Node';
    const defaultName = isReduced() ? t(shown) : `New ${palette?.name || 'Node'}`;
    // In a register an empty field means "unknown", and a plausible wrong value
    // is worse than none: a PC dropped on an empty canvas used to arrive with
    // gateway 192.168.1.1, DNS 8.8.8.8, "Windows 11", ports 80 and 443 allowed
    // and the address 192.168.1.50, none of which anybody had said, and all of
    // which went straight into the site report (three PCs dropped in a row
    // were also an IP conflict on the spot). So the full editor writes none of
    // the type defaults' values: no gateway, DNS, OS, allowed ports, NAT or
    // address. The interfaces keep their names (the hardware a device of the
    // type has) with no address on them. The gateway, DNS and OS hints are the
    // fields' grey text instead (fieldHints), and an address comes only from
    // the network the device is cabled into (spawnNode, Add devices). The
    // reduced profiles keep the seeds: they hide those fields, and their demo
    // networks are drawn from them.
    const seeded = isReduced();
    const interfaces = cloneData(defs.interfaces);
    if (!seeded) interfaces.forEach((f) => { f.ip = ''; });
    // A new access point's radio is Wi-Fi 6 on 2.4 and 5 GHz, channels and
    // widths on auto (js/model.js "Wi-Fi"): what nearly every AP sold now
    // is, so the common case needs no typing. Unlike the seeds above it is
    // the hardware's, not a guess about the site, so the full editor keeps
    // it too. Any other device's radio starts blank, unknown.
    if (type === 'ap') interfaces.forEach((f) => { if (ifaceIsWireless(f) && !f.radio) f.radio = defaultApRadio(); });
    const node = { id: nextId('n'), type, name: defaultName, x, y, gw: seeded ? defs.gw || '' : '', dns: seeded ? defs.dns || '' : '', os: seeded ? defs.os || '' : '',
        ports: seeded ? defs.ports || '' : '', notes: '', nat: seeded ? !!defs.nat : false, interfaces };
    return node;
}

// ---- Subnet / auto-IP helpers (IPv4) ----
function ipToNum(ip) { const o = ip.split('.').map(Number); return (((o[0] << 24) >>> 0) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0; }
function numToIp(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); }

// gatewayIp is the best guess, which ends in "the subnet's .1" when nothing on
// the drawing says otherwise; knownGatewayIp is only what the drawing says.
// The seeded profiles use the guess, the full editor shows it as a hint.
// network is the declared network the address belongs to, when there is one:
// by containment, so a /24 inside a declared /16 is that network's, and
// spawning onto it does not quietly declare a second, nested one.
function subnetContext(node) {
    const ctxFor = (p) => ({ networkStr: p.networkStr, prefix: p.prefix, gatewayIp: gatewayForSubnet(p.networkStr),
        knownGatewayIp: gatewayForSubnet(p.networkStr, { known: true }), dns: dnsForSubnet(p.networkStr),
        network: networkOfIp(p.ip) });
    const own = getValidIps(node).filter(i => i.kind === 'ipv4');
    if (own.length) return ctxFor(own[0]);
    // dumb device (switch/ap): borrow a subnet from an IP-bearing neighbor —
    // first from the interface each cable lands on, since a router's first
    // address is usually its uplink, not the LAN this switch hangs off.
    //
    // A cable that lands on a NIC with no address says this switch is on a
    // segment nobody has numbered yet, and that neighbour lends nothing:
    // borrowing its other address (the router's eth0 LAN, for a switch on
    // its blank eth1) handed every device added there an address on a
    // network it is not on, with the gateway on another router port.
    const unnumbered = new Set();
    for (const l of linksAtNode(node.id)) {
        const nid = l.source === node.id ? l.target : l.source;
        const nb = getNode(nid);
        const face = nb && l3IfaceFor(nb, ifaceIdOn(l, nid));
        const p = face && parseValidCIDR(face.ip);
        if (p && p.kind === 'ipv4') return ctxFor(p);
        if (face && !hasPortGrid(nb) && isBlank(face.ip)) unnumbered.add(nid);
    }
    const neighborIds = state.links.filter(l => l.source === node.id || l.target === node.id).map(l => l.source === node.id ? l.target : l.source)
        .filter((nid) => !unnumbered.has(nid));
    for (const nid of neighborIds) {
        const nb = getNode(nid); if (!nb) continue;
        const ips = getValidIps(nb).filter(i => i.kind === 'ipv4');
        if (ips.length) return ctxFor(ips[0]);
    }
    return null;
}

// A declared network's own gateway answers first: it is what the drawing
// says, in so many words. Then a router on the subnet, then the gateway a
// device there uses (effectiveGw: its own, or inherited).
function gatewayForSubnet(networkStr, opts = {}) {
    const net = state.networks.find((n) => n.cidr === networkStr);
    if (net && !isBlank(net.gateway)) return net.gateway.trim();
    for (const n of state.nodes) {
        const ips = getValidIps(n).filter(i => i.kind === 'ipv4' && i.networkStr === networkStr);
        if (ips.length && isRoutingDevice(n.type)) return ips[0].ip.toString();
    }
    for (const n of state.nodes) {
        const ips = getValidIps(n).filter(i => i.kind === 'ipv4' && i.networkStr === networkStr);
        if (ips.length && effectiveGw(n)) return effectiveGw(n);
    }
    if (opts.known) return null;
    const [base] = networkStr.split('/');
    return numToIp(ipToNum(base) + 1);
}

// The declared network's resolvers, else the ones the hosts already on the
// subnet use, by majority; ties go to the first one drawn. Routing devices are
// left out: their DNS field is their own upstream resolver, which is not what
// a client behind them is handed.
function dnsForSubnet(networkStr) {
    const net = state.networks.find((n) => n.cidr === networkStr);
    if (net && !isBlank(net.dns)) return net.dns.trim();
    const votes = new Map();
    state.nodes.forEach((n) => {
        const dns = effectiveDns(n);
        if (isRoutingDevice(n.type) || !dns) return;
        if (!getValidIps(n).some((i) => i.kind === 'ipv4' && i.networkStr === networkStr)) return;
        const key = dns;
        votes.set(key, (votes.get(key) || 0) + 1);
    });
    let best = '', most = 0;
    votes.forEach((count, dns) => { if (count > most) { best = dns; most = count; } });
    return best;
}

// The grey hint text in the gateway, DNS and OS fields. The gateway and DNS
// fields are overrides now (R7): left blank, the device uses its network's,
// and the hint is that value, so a blank field never reads as "none". The
// field is half a 340px rail wide, so the hint is the bare address; which
// network it comes from is the line under the fields and the field's tooltip
// ("10.0.1.1 · from Office LAN", gwFrom/dnsFrom). With no network to inherit
// from, the hint is what the type defaults used to write into the document,
// now only suggested (see spawnNode), preferring the subnet's own answer,
// guess included, because "e.g. 10.20.0.1" on a 10.20.0.0/24 host says more
// than a generic example.
function fieldHints(node) {
    const defs = (node && initialDataDefaults[node.type]) || {};
    const ctx = node ? subnetContext(node) : null;
    const eg = (v) => (v ? t('e.g. {value}', { value: v }) : '');
    const from = (net, key) => (net ? t('{value} · from {network}', { value: net[key].trim(), network: networkLabel(net) }) : '');
    const gwNet = node ? inheritingNetwork(node, 'gateway') : null;
    const dnsNet = node ? inheritingNetwork(node, 'dns') : null;
    // A router's stored default gateway was the 0.0.0.0 placeholder, which is
    // not an example of anything.
    const typeGw = defs.gw && defs.gw !== '0.0.0.0' ? defs.gw : '';
    return {
        gw: gwNet ? gwNet.gateway.trim() : eg((ctx && ctx.gatewayIp) || typeGw || '10.0.0.1'),
        dns: dnsNet ? dnsNet.dns.trim() : eg((ctx && ctx.dns) || defs.dns || '8.8.8.8'),
        gwFrom: from(gwNet, 'gateway'),
        dnsFrom: from(dnsNet, 'dns'),
        os: eg(defs.os || '')
    };
}

// The next free host address on a subnet, as "ip/prefix". The declared
// network's gateway and resolvers count as taken even when nobody drew them
// (nextFreeAddress, js/model.js), so a new device is never handed the
// router's address. On a subnet whose network records a DHCP pool that
// counts, a device that keeps a fixed address (a printer, a server, a
// switch: keepsFixedAddress) steps round the pool as Add devices' do
// (poolDealer, js/model.js); with no pool, the bottom of the subnet as ever.
// said (optional) gains pooled: the pool's range, when a fixed-address
// device found no room outside it and took a pool address.
function nextFreeHost(networkStr, prefix, type, said) {
    if (!networkStr || prefix >= 31) return null;
    const dealer = poolDealer(networkStr);
    const got = dealer && dealer.next(keepsFixedAddress(type));
    if (got && got.pooled && said) said.pooled = poolRangeText(dealer.pool);
    const ip = dealer ? (got && got.ip) : nextFreeAddress(networkStr);
    return ip ? `${ip}/${prefix}` : null;
}

// ---- Auto-layout: tiers, then each switch's devices in a block ----
// Tidy used to toggle: a second press put back the layout it had saved before
// the first (_tidyBackup, shown as "Untidy"). Tidy is one batch and one undo
// step, so Undo already does that, and does it after any other edit too,
// where the saved layout went stale and had to be thrown away on every move,
// stamp and replace. A second press now simply tidies again.
//
// It used to put every device of one depth in one row, so at site scale the
// row of phones and cameras under the access switches was some forty devices
// wide and the map a ribbon. Now:
//   * the backbone (everything that more than one cable passes through: the
//     cloud, the router, the switches, an AP with clients) is laid out in
//     tiers from the internet down, each tier wrapped TIDY_WRAP wide;
//   * the devices on the end of a single cable (a PC, a phone, a camera) are
//     gathered by the switch or AP they hang off, in port order, each
//     switch's in a block TIDY_WRAP wide, the blocks side by side under the
//     backbone and wrapped the same way;
//   * devices with no cable at all go last, in one block.
// That is a site. What fits TIDY_WRAP wide as a tree is drawn as one
// instead (asTree, in tidyPositions): each device over the middle of the
// row that hangs off it.
// With two or more devices selected, only those are arranged, by the same
// rules among themselves, where they already were (the top-left of the
// arrangement stays where the selection's was); nothing else moves, but for
// the groups inside a group whose devices are all selected
// (tidyWithInnerGroups). A selection over several groups, none of them
// whole, is arranged group by group, each in place (tidySelectionParts).
// One batch: every node moves, and that is one step and one redraw.
const TIDY_WRAP = 12;
// Played (js/motion.js): every device glides to its tidied place.
// The ⤢ Tidy button is that; its ▾ menu has Tidy all, the whole map
// whatever is selected, and, while a device in a group or a group's
// devices are selected, Tidy group (tidyGroupOfSelection): that group with
// the groups inside it, where it stands, nothing else moving.
// scope: undefined (the selection, or the map), 'all', or a group id.
function tidyLayout(scope) { mapMotion(() => batch(() => tidyLayoutNow(scope))); }
function tidyLayoutNow(scope) {
    if (!state.nodes.length || readOnlyRefuses()) return;
    const group = scope && scope !== 'all' ? (state.groups || []).find((g) => g.id === scope) : null;
    if (scope && scope !== 'all' && !group) return;
    const picked = group ? groupMembers(group.id, true)
        : scope === 'all' ? [] : selectedOf('node').map(getNode).filter(Boolean);
    const only = group ? picked.length > 0 : picked.length >= 2;
    if (group && !only) return;
    const nodes = group ? withGuests(picked) : only ? tidyWithInnerGroups(picked) : state.nodes;
    const snap = (v) => Math.round(v / GRID_SNAP) * GRID_SNAP;
    const was = new Map(nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    // A selection is arranged in parts (tidySelectionParts), each where it
    // stood; a group, or the map, is one part.
    const parts = only && !group ? tidySelectionParts(nodes) : [{ nodes, grouped: true }];
    const moves = [];
    parts.forEach((part) => {
        const pos = part.grouped ? tidyPositionsGrouped(part.nodes, state.links) : tidyPositions(part.nodes, state.links);
        let dx = 0, dy = 0;
        if (only) {
            // Anchored: the arrangement starts where the part started.
            const minOf = (list, k) => Math.min(...list.map((p) => p[k]));
            const placed = [...pos.values()];
            dx = minOf(part.nodes, 'x') - minOf(placed, 'x');
            dy = minOf(part.nodes, 'y') - minOf(placed, 'y');
        }
        part.nodes.forEach((n) => { const p = pos.get(n.id); if (p) moves.push([n, snap(p.x + dx), snap(p.y + dy)]); });
    });
    moves.forEach(([n, x, y]) => { n.x = x; n.y = y; });
    tidyNotesAlong(was);
    save(); renderCanvasOnly();
    // A new layout is looked at like a new map: on a phone, at a zoom its
    // names can be read at, never the whole-map 0.1 an explicit fit allows.
    if (!only) fitToView(null, { initial: true });
}

// The parts a selection is tidied in. The devices in no group and the
// groups selected whole (their own devices all selected) are one part,
// set out together as blocks. A group only partly selected is a part of
// its own: its selected devices are arranged among themselves, by their
// cables, where they stood. Set out as a block beside the others, they
// left their group for the far side of the map while the rest of it
// stayed, and its frame was drawn from one to the other.
// -> [{ nodes, grouped }], the parts with nothing to arrange (one device) left out.
function tidySelectionParts(nodes) {
    const groups = state.groups || [];
    if (!groups.length || isReduced()) return [{ nodes, grouped: true }];
    const ids = new Set(nodes.map((n) => n.id));
    const whole = new Set(groups.filter((g) => groupMembers(g.id, false).every((n) => ids.has(n.id))).map((g) => g.id));
    const main = [], partial = new Map();
    nodes.forEach((n) => {
        if (!n.group || !groupById(n.group) || whole.has(n.group)) { main.push(n); return; }
        if (!partial.has(n.group)) partial.set(n.group, []);
        partial.get(n.group).push(n);
    });
    // Only one group partly selected and nothing else: the plain case.
    if (!main.length && partial.size === 1) return [{ nodes, grouped: true }];
    const parts = main.length > 1 ? [{ nodes: main, grouped: true }] : [];
    partial.forEach((list) => { if (list.length > 1) parts.push({ nodes: list, grouped: false }); });
    return parts;
}

// A group's devices and what runs on them: a VM or container on a host in
// the group sits where its host is and carries no group of its own, so it
// would otherwise be left behind when the group moves.
function withGuests(nodes) {
    const ids = new Set(nodes.map((n) => n.id));
    const out = nodes.slice();
    for (let grew = true; grew;) {
        grew = false;
        state.nodes.forEach((n) => { if (!ids.has(n.id) && n.host && ids.has(n.host)) { ids.add(n.id); out.push(n); grew = true; } });
    }
    return out;
}

// The group Tidy group arranges: the innermost one holding every selected
// device (one device: its own group; a frame's tab selects the group's
// devices, so that group). Null when a selected device is in no group, the
// devices share none, or the view draws no groups. -> group or null
function tidyGroupOfSelection() {
    const groups = state.groups || [];
    if (!groups.length || isReduced()) return null;
    const byId = new Map(groups.map((g) => [g.id, g]));
    const chain = (n) => {
        const out = [], seen = new Set();
        for (let g = n && byId.get(n.group); g && !seen.has(g.id); g = byId.get(g.parent)) { seen.add(g.id); out.push(g); }
        return out;   // innermost first
    };
    const picked = selectedOf('node').map(getNode).filter(Boolean);
    if (!picked.length) return null;
    const rest = picked.slice(1).map((n) => new Set(chain(n).map((g) => g.id)));
    return chain(picked[0]).find((g) => rest.every((s) => s.has(g.id))) || null;
}

// The notes go with the devices they are about. A note's red lines point at
// devices; it takes the mean of the steps they took (`was`: id -> where each
// tidied device stood before), a device left where it was counting as no
// step, so a note between a moved device and one that stayed goes half way.
// Left behind, the notes stayed where the devices used to be and their lines
// ran across the map. A note pointing at nothing, or only at other notes,
// stays: it is about the page, not a device.
function tidyNotesAlong(was) {
    state.annotations.forEach((a) => {
        const on = (a.targets || []).map(getNode).filter(Boolean);
        if (!on.length) return;
        let sx = 0, sy = 0;
        on.forEach((n) => { const w = was.get(n.id); if (w) { sx += n.x - w.x; sy += n.y - w.y; } });
        if (!sx && !sy) return;
        // Exactly the step, not snapped: a note keeps its offset from its device.
        a.x = Math.round(a.x + sx / on.length); a.y = Math.round(a.y + sy / on.length);
    });
}

// nodes, links -> Map(id -> { x, y }). Pure: reads positions only to keep the
// order things already had where nothing else decides it, and writes nothing.
function tidyPositions(nodes, links) {
    const COLW = 150, ROWH = 130, LEAF_ROWH = 110, startX = 140, startY = 120;
    const ids = new Set(nodes.map((n) => n.id));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const adj = new Map(nodes.map((n) => [n.id, new Set()]));
    const cabled = links.filter((l) => l.source !== l.target && ids.has(l.source) && ids.has(l.target));
    // A VM or a container is laid out under the host it runs on, as the
    // devices on a switch are under the switch: by its cables alone a VM
    // cabled to a switch went with the switch's desks, hundreds of pixels
    // from its host. So for the layout its host is its one cable, and its
    // own cables are left out, but for one that is all that holds a device
    // to the drawing (a router VM with a switch behind it alone), which
    // would otherwise come loose and go to the bottom.
    const guestHost = new Map(nodes.filter((n) => n.host && n.host !== n.id && ids.has(n.host)).map((n) => [n.id, n.host]));
    const degree = new Map();
    cabled.forEach((l) => { degree.set(l.source, (degree.get(l.source) || 0) + 1); degree.set(l.target, (degree.get(l.target) || 0) + 1); });
    const wired = cabled.filter((l) => {
        const g = guestHost.has(l.source) ? l.source : guestHost.has(l.target) ? l.target : null;
        if (!g) return true;
        const far = g === l.source ? l.target : l.source;
        return degree.get(far) === 1 && !guestHost.has(far);
    });
    wired.forEach((l) => { adj.get(l.source).add(l.target); adj.get(l.target).add(l.source); });
    guestHost.forEach((host, g) => { adj.get(g).add(host); adj.get(host).add(g); });
    const nameOrder = (a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { numeric: true });
    // The order some devices were drawn in, where nothing else decides it:
    // as they are read, row by row (a row: devices whose heights run on
    // with no step of more than DRAWN_ROW between them), left to right.
    // Left to right alone, a second Tidy shuffled what the first had set on
    // two shelves: the second shelf's first block is left of the first
    // shelf's second. -> Map(id -> place)
    const DRAWN_ROW = 150;
    // The order the devices are set down in, the top of the drawing first:
    // what the groups' blocks are put in order by (tidyPositionsGrouped).
    // Where a device ends up does not say it: a switch is moved over the
    // middle of its devices afterwards, wherever their block was shelved.
    // Handed back on the map itself, as `seq`.
    const seq = new Map();
    const withSeq = (map) => { nodes.forEach((n) => { if (!seq.has(n.id)) seq.set(n.id, seq.size); }); map.seq = seq; return map; };
    const drawnOrder = (list) => {
        const byY = list.slice().sort((a, b) => a.y - b.y);
        const row = new Map();
        byY.forEach((n, i) => row.set(n.id, i && n.y - byY[i - 1].y <= DRAWN_ROW ? row.get(byY[i - 1].id) : i));
        const read = list.slice().sort((a, b) => (row.get(a.id) - row.get(b.id)) || (a.x - b.x));
        return new Map(read.map((n, i) => [n.id, i]));
    };

    // Depth from the top: the clouds, else a routing device, else the most
    // connected device, then again for every part of the drawing the first
    // walk did not reach, each part starting below the last.
    const depth = new Map();
    const walk = (roots, base) => {
        const q = [];
        roots.forEach((id) => { if (!depth.has(id)) { depth.set(id, base); q.push(id); } });
        while (q.length) {
            const cur = q.shift();
            adj.get(cur).forEach((nb) => { if (!depth.has(nb)) { depth.set(nb, depth.get(cur) + 1); q.push(nb); } });
        }
    };
    const connected = nodes.filter((n) => adj.get(n.id).size);
    const topOf = (list) => list.find((n) => isRoutingDevice(n.type))
        || list.slice().sort((a, b) => adj.get(b.id).size - adj.get(a.id).size)[0];
    const clouds = connected.filter((n) => n.type === 'cloud');
    if (clouds.length) walk(clouds.map((n) => n.id), 0);
    for (let rest = connected.filter((n) => !depth.has(n.id)); rest.length; rest = connected.filter((n) => !depth.has(n.id))) {
        // One unreached part at a time: everything reachable from its first
        // device, so its own top device can be picked.
        const part = new Set([rest[0].id]);
        const q = [rest[0].id];
        while (q.length) adj.get(q.shift()).forEach((nb) => { if (!part.has(nb)) { part.add(nb); q.push(nb); } });
        const base = depth.size ? Math.max(...depth.values()) + 1 : 0;
        walk([topOf(rest.filter((n) => part.has(n.id))).id], base);
    }

    // The port a cable between two devices uses on the first one, by number
    // (Infinity for a named interface or no cable).
    const portOn = (headId, otherId) => {
        const l = wired.find((x) => (x.source === headId && x.target === otherId) || (x.target === headId && x.source === otherId));
        const m = l && /^p(\d+)$/.exec(ifaceIdOn(l, headId) || '');
        return m ? Number(m[1]) : Infinity;
    };
    // The devices with no cable: one last block, by type then name.
    const loose = nodes.filter((n) => !adj.get(n.id).size)
        .sort((a, b) => String(a.type).localeCompare(String(b.type)) || nameOrder(a, b));

    // ---- A small drawing: a tree ----
    // What fits TIDY_WRAP wide as a tree is drawn as one: every device over
    // the middle of what hangs off it, and what hangs off it on the row right
    // under it, in the order of its ports. The devices on the end of a cable
    // are a block (wrapped TIDY_WRAP wide); one with devices of its own (a
    // server with its workstation, a switch behind a switch) takes its place
    // in that row with them under it, a column clear of the next when it is
    // wider than itself. The tiers below put such a device on a row of its
    // own between its switch and the switch's other devices, and to one side.
    // Parts that share no cable stand side by side; the devices with no cable
    // go under them all. Wider than TIDY_WRAP, it is a site: the tiers below.
    const asTree = (() => {
        const kidsOf = new Map(), roots = [];
        connected.forEach((n) => {
            const d = depth.get(n.id);
            const up = [...adj.get(n.id)].find((id) => depth.get(id) === d - 1);
            if (up === undefined) { roots.push(n); return; }
            if (!kidsOf.has(up)) kidsOf.set(up, []);
            kidsOf.get(up).push(n);
        });
        const leaf = (n) => !kidsOf.has(n.id);
        // What hangs off a device, left to right, in runs: its end devices
        // together, each device with its own under it alone.
        const runsOf = new Map();
        const runs = (n) => {
            if (runsOf.has(n.id)) return runsOf.get(n.id);
            const drawn = drawnOrder(kidsOf.get(n.id) || []);
            const kids = (kidsOf.get(n.id) || []).map((k) => ({ n: k, p: portOn(n.id, k.id), leaf: leaf(k) }))
                .sort((a, b) => (a.p - b.p) || (Number(!a.leaf) - Number(!b.leaf)) || (a.leaf ? 0 : drawn.get(a.n.id) - drawn.get(b.n.id)) || nameOrder(a.n, b.n));
            const out = [];
            kids.forEach((k) => {
                const last = out[out.length - 1];
                if (k.leaf && last && last.leaves) last.leaves.push(k.n);
                else out.push(k.leaf ? { leaves: [k.n] } : { tree: k.n });
            });
            runsOf.set(n.id, out);
            return out;
        };
        const widths = new Map();
        const runWidth = (r) => (r.leaves ? Math.min(TIDY_WRAP, r.leaves.length) : width(r.tree));
        const gapAfter = (a, b) => ((a.tree && width(a.tree) > 1) || (b.tree && width(b.tree) > 1) ? 1 : 0);
        function width(n) {
            if (widths.has(n.id)) return widths.get(n.id);
            widths.set(n.id, 1);   // a loop in the walk cannot hang it
            const rs = runs(n);
            const w = Math.max(1, rs.reduce((sum, r, i) => sum + runWidth(r) + (i ? gapAfter(rs[i - 1], r) : 0), 0));
            widths.set(n.id, w);
            return w;
        }
        const drawnRoots = drawnOrder(roots);
        roots.sort((a, b) => (depth.get(a.id) - depth.get(b.id)) || (drawnRoots.get(a.id) - drawnRoots.get(b.id)) || nameOrder(a, b));
        const total = roots.reduce((sum, r, i) => sum + width(r) + (i ? 1 : 0), 0);
        if (total > TIDY_WRAP) return null;
        const pos = new Map();
        let bottom = startY - ROWH;
        const put = (n, col, y) => { pos.set(n.id, { x: startX + col * COLW, y }); bottom = Math.max(bottom, y); };
        const lay = (n, left, y) => {
            seq.set(n.id, seq.size);
            const first = [];
            let col = left;
            runs(n).forEach((r, i, rs) => {
                if (i) col += gapAfter(rs[i - 1], r);
                if (r.leaves) {
                    r.leaves.forEach((k, q) => {
                        seq.set(k.id, seq.size);
                        put(k, col + (q % TIDY_WRAP), y + ROWH + Math.floor(q / TIDY_WRAP) * LEAF_ROWH);
                        if (q < TIDY_WRAP) first.push(col + (q % TIDY_WRAP));
                    });
                } else {
                    lay(r.tree, col, y + ROWH);
                    first.push((pos.get(r.tree.id).x - startX) / COLW);
                }
                col += runWidth(r);
            });
            // Over the middle of the row under it.
            put(n, first.length ? (Math.min(...first) + Math.max(...first)) / 2 : left, y);
        };
        let col = 0;
        roots.forEach((r) => { lay(r, col, startY); col += width(r) + 1; });
        const y = bottom + ROWH;
        loose.forEach((n, i) => pos.set(n.id, { x: startX + (i % TIDY_WRAP) * COLW, y: y + Math.floor(i / TIDY_WRAP) * LEAF_ROWH }));
        return pos;
    })();
    if (asTree) return withSeq(asTree);

    // A leaf hangs off one device on the tier above, by its only cable.
    const parentOf = new Map();
    connected.forEach((n) => {
        const nbs = [...adj.get(n.id)];
        if (n.type === 'cloud' || nbs.length !== 1 || depth.get(n.id) === 0) return;
        if (depth.get(nbs[0]) === depth.get(n.id) - 1) parentOf.set(n.id, nbs[0]);
    });

    const pos = new Map();
    // The backbone, tier by tier, each ordered under the devices it hangs
    // from (the mean x of its parents), and wrapped.
    const tiers = new Map();
    connected.filter((n) => !parentOf.has(n.id)).forEach((n) => {
        const d = depth.get(n.id);
        if (!tiers.has(d)) tiers.set(d, []);
        tiers.get(d).push(n);
    });
    let y = startY;
    [...tiers.keys()].sort((a, b) => a - b).forEach((d) => {
        const bary = (n) => {
            const ps = [...adj.get(n.id)].filter((id) => depth.get(id) === d - 1 && pos.has(id)).map((id) => pos.get(id).x);
            return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : Infinity;
        };
        // Under one parent, in the order of the parent's ports (the core
        // switch's port 1 first), then as they were drawn, then by name.
        const upPort = (n) => Math.min(Infinity, ...wired.filter((l) => (l.source === n.id || l.target === n.id))
            .map((l) => { const up = l.source === n.id ? l.target : l.source; return depth.get(up) === d - 1 ? portOn(up, n.id) : Infinity; }));
        const drawn = drawnOrder(tiers.get(d));
        const row = tiers.get(d).map((n) => ({ n, b: bary(n), p: upPort(n) }))
            .sort((a, b) => (a.b - b.b) || (a.p - b.p) || (drawn.get(a.n.id) - drawn.get(b.n.id)) || nameOrder(a.n, b.n)).map((e) => e.n);
        row.forEach((n, i) => {
            seq.set(n.id, seq.size);
            if (i && i % TIDY_WRAP === 0) y += ROWH;
            pos.set(n.id, { x: startX + (i % TIDY_WRAP) * COLW, y });
        });
        y += ROWH;
    });

    // Each switch's (or AP's, or router's) leaves as a block, in port order:
    // the order a technician reads the faceplate in. Blocks follow their
    // switch's place in the backbone, and wrap like a tier does.
    const blocks = new Map();
    parentOf.forEach((head, id) => { if (!blocks.has(head)) blocks.set(head, []); blocks.get(head).push(byId.get(id)); });
    const heads = [...blocks.keys()].sort((a, b) => (pos.get(a).y - pos.get(b).y) || (pos.get(a).x - pos.get(b).x));
    const groups = heads.map((head) => blocks.get(head).map((n) => ({ n, p: portOn(head, n.id) }))
        .sort((a, b) => (a.p - b.p) || nameOrder(a.n, b.n)).map((e) => e.n));
    // The devices with no cable: one last block.
    if (loose.length) groups.push(loose);

    let col = 0, shelfRows = 0;
    groups.forEach((list, gi) => {
        const cols = Math.min(TIDY_WRAP, list.length), rows = Math.ceil(list.length / TIDY_WRAP);
        // A block that does not fit beside the last one starts a new shelf;
        // a column's gap keeps two switches' devices apart. The devices with
        // no cable belong to no switch, so they always start one.
        const isLoose = loose.length && gi === groups.length - 1;
        if (col && (isLoose || col + 1 + cols > TIDY_WRAP)) { y += shelfRows * LEAF_ROWH + (ROWH - LEAF_ROWH); col = 0; shelfRows = 0; }
        const left = col ? col + 1 : 0;
        list.forEach((n, i) => { seq.set(n.id, seq.size); pos.set(n.id, { x: startX + (left + (i % TIDY_WRAP)) * COLW, y: y + Math.floor(i / TIDY_WRAP) * LEAF_ROWH }); });
        col = left + cols;
        shelfRows = Math.max(shelfRows, rows);
    });

    // The backbone over what hangs off it. Laid out from the left edge, the
    // router and the switches sat in the top-left corner while their blocks
    // ran twelve wide to the right, so every cable crossed the map. Now,
    // from the lowest backbone row up, each device moves over the middle of
    // what it serves: its own block's first row, and the backbone devices on
    // the tier below it. A row is then laid left to right in that order, one
    // column at least between two devices, so nothing lands on anything (two
    // switches whose blocks sit on different shelves want the same middle;
    // the second goes beside the first, still over its own block).
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const rowsAt = new Map();
    connected.filter((n) => !parentOf.has(n.id)).forEach((n) => {
        const ry = pos.get(n.id).y;
        if (!rowsAt.has(ry)) rowsAt.set(ry, []);
        rowsAt.get(ry).push(n);
    });
    [...rowsAt.keys()].sort((a, b) => b - a).forEach((ry) => {
        const row = rowsAt.get(ry).map((n) => {
            const under = [];
            if (blocks.has(n.id)) under.push(mean(blocks.get(n.id).slice(0, TIDY_WRAP).map((c) => pos.get(c.id).x)));
            adj.get(n.id).forEach((id) => {
                if (depth.get(id) === depth.get(n.id) + 1 && !parentOf.has(id) && pos.get(id).y > ry) under.push(pos.get(id).x);
            });
            return { n, at: pos.get(n.id).x, want: under.length ? mean(under) : pos.get(n.id).x };
        }).sort((a, b) => (a.want - b.want) || (a.at - b.at));
        let last = -Infinity;
        row.forEach((e) => {
            const x = Math.max(e.want, last + COLW);
            pos.set(e.n.id, { x, y: ry });
            last = x;
        });
    });
    return withSeq(pos);
}

// ---- Tidy with groups (Review-Packs/Topo-groups.md, step B) ----
// Tidy lays the map out by its cables. With groups, a building's devices
// laid out by cables alone were scattered over the whole drawing, and their
// frames (js/groupmap.js) were drawn round half the map and over each other.
// So when the devices tidied sit in groups, each group is laid out as a
// block of its own: its own devices by the rules above, among themselves
// (what a Tidy of them selected does), and each group inside it as a block
// in turn; the blocks are then set side by side in shelves, the way a
// switch's devices are, far enough apart that no frame, tab included, lands
// on another, and an inner frame stays inside the one round it. The devices
// in no group are one more block among them.
//
// What goes first is what the cables say: the blocks are ordered as their
// devices would be set down in a Tidy without groups (tidyPositions' seq),
// so the block with the internet and the core comes first and the access
// closets after it. A group's own devices, when they come first (and at
// the top, the devices in no group: the internet every building hangs
// off), take a shelf of their own over the groups, centred. A note beside
// its devices has room kept for it in their block (roomForNotes).
//
// The reduced views draw no frames, so they tidy by cables alone, as before
// groups existed; so does a set of devices in no group.
//
// A selection tidied with groups: a group whose own devices are all selected
// is tidied whole, the groups inside it included. Its frame is drawn round
// them too, so leaving them where they were (two rooms selected, not their
// racks) kept a rack switch in place while its room's block was set
// elsewhere, and the room's frame stretched back to it, over the room beside
// it. A group only partly selected stays a selection's tidy: only what was
// picked moves.
function tidyWithInnerGroups(picked) {
    const groups = state.groups || [];
    if (!groups.length || isReduced()) return picked;
    const ids = new Set(picked.map((n) => n.id));
    const whole = groups.filter((g) => {
        const mine = groupMembers(g.id, false);
        return mine.length && mine.every((n) => ids.has(n.id));
    });
    const out = picked.slice();
    whole.forEach((g) => groupMembers(g.id, true).forEach((n) => { if (!ids.has(n.id)) { ids.add(n.id); out.push(n); } }));
    return out;
}

// A rack's own devices as the rack holds them: one column, the top unit at
// the top, so the map reads as the rack view does. Laid out by its cables, a
// rack came out in any order (the U40 switch under the U36 server) or all on
// one row. Front and back share the column by their units; what has no units
// yet goes under the rest, by name. A VM or container runs on a device in
// the rack sits on its host's row, to the right, as many as it has. Past
// TIDY_WRAP rows the column goes on beside itself, clear of those guests.
// -> Map(id -> { x, y }), from 0, 0. Pure.
function tidyRackColumn(nodes) {
    const COLW = 150, ROWH = 110;
    const ids = new Set(nodes.map((n) => n.id));
    const nameOrder = (a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { numeric: true });
    const guests = new Map();
    const isGuest = (n) => !!(n.host && n.host !== n.id && ids.has(n.host));
    nodes.filter(isGuest).forEach((n) => { if (!guests.has(n.host)) guests.set(n.host, []); guests.get(n.host).push(n); });
    // Guests of guests ride on the top host's row too, each right after the
    // guest it runs on: the host, a VM, that VM's containers, the next VM.
    const rowOf = new Map();
    const under = (id, seen, into) => (guests.get(id) || []).slice().sort(nameOrder).forEach((g) => {
        if (seen.has(g.id)) return;
        seen.add(g.id); into.push(g); under(g.id, seen, into);
    });
    nodes.filter((n) => !isGuest(n)).forEach((n) => { const row = []; under(n.id, new Set([n.id]), row); rowOf.set(n.id, row); });
    const hasU = (n) => Number.isFinite(n.rackU);
    const column = nodes.filter((n) => !isGuest(n)).sort((a, b) =>
        (hasU(b) - hasU(a)) || (hasU(a) && hasU(b) ? b.rackU - a.rackU : 0)
        || ((rackFaceOf(a) === 'back') - (rackFaceOf(b) === 'back')) || nameOrder(a, b));
    const wide = 1 + Math.max(0, ...[...rowOf.values()].map((list) => list.length));
    const pos = new Map();
    column.forEach((n, i) => {
        const x = Math.floor(i / TIDY_WRAP) * wide * COLW, y = (i % TIDY_WRAP) * ROWH;
        pos.set(n.id, { x, y });
        rowOf.get(n.id).forEach((g, k) => pos.set(g.id, { x: x + (k + 1) * COLW, y }));
    });
    return pos;
}

// nodes, links -> Map(id -> { x, y }), as tidyPositions. Pure.
function tidyPositionsGrouped(nodes, links) {
    const groups = state.groups || [];
    const byId = new Map(groups.map((g) => [g.id, g]));
    const keyOf = (n) => (n.group && byId.has(n.group) ? n.group : null);
    if (!groups.length || isReduced() || !nodes.some(keyOf)) return tidyPositions(nodes, links);
    const F = GROUP_FRAME, GAP = 60;
    const order = tidyPositions(nodes, links);   // the order cables alone would set them down in (its seq)

    // The tree of the groups holding these devices: each one's own devices,
    // and the groups directly inside it. null is the top, and its own
    // devices are the ones in no group.
    const own = new Map([[null, []]]), kids = new Map([[null, new Set()]]);
    const parentKey = (gid) => { const p = byId.get(gid).parent; return p && byId.has(p) ? p : null; };
    nodes.forEach((n) => {
        const k = keyOf(n);
        if (!own.has(k)) own.set(k, []);
        own.get(k).push(n);
        // Up the chain to the top, guarded: the normalizer refuses a cycle,
        // but a loop here would hang the page.
        const seen = new Set();
        for (let c = k; c !== null && !seen.has(c); c = parentKey(c)) {
            seen.add(c);
            const p = parentKey(c);
            if (!kids.has(p)) kids.set(p, new Set());
            kids.get(p).add(c);
        }
    });

    // One block: its devices' places and the box it takes, frame and margin
    // included, both relative to the block's own top-left. Each item in it
    // (its own devices as one, each inner group as one) carries a rank for
    // the order, and they are shelved left to right, wrapping at MAXW.
    const rankOf = (list) => Math.min(Infinity, ...list.map((n) => (order.seq.has(n.id) ? order.seq.get(n.id) : Infinity)));
    // Room for the notes that go with a block (tidyNotesAlong): a note whose
    // devices are all in it keeps its place beside them, so the block's box
    // grows to hold it, or the note landed on the block set beside this one.
    // Only a note that is near its devices now: one a long way off is about
    // the page, and would push the blocks apart for nothing.
    const noted = (state.annotations || []).map((a) => ({ a, on: (a.targets || []).map(getNode).filter(Boolean) })).filter((e) => e.on.length);
    const NOTE_PAD = 20, NOTE_NEAR = 400;
    const roomForNotes = (item) => {
        if (!noted.length) return item;
        const rects = [];
        noted.forEach(({ a, on }) => {
            if (!on.every((n) => item.pos.has(n.id))) return;
            const w = a._w || 160, h = a._h || 60;
            const xs = on.map((n) => n.x), ys = on.map((n) => n.y);
            const far = Math.max(Math.min(...xs) - (a.x + w), a.x - Math.max(...xs), Math.min(...ys) - (a.y + h), a.y - Math.max(...ys));
            if (far > NOTE_NEAR) return;
            const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;
            const x = a.x + mean(on.map((n) => item.pos.get(n.id).x)) - mean(xs), y = a.y + mean(on.map((n) => item.pos.get(n.id).y)) - mean(ys);
            rects.push({ x0: x - NOTE_PAD, y0: y - NOTE_PAD, x1: x + w + NOTE_PAD, y1: y + h + NOTE_PAD });
        });
        if (!rects.length) return item;
        const left = Math.min(0, ...rects.map((r) => r.x0)), top = Math.min(0, ...rects.map((r) => r.y0));
        if (left || top) item.pos = new Map([...item.pos].map(([id, v]) => [id, { x: v.x - left, y: v.y - top }]));
        item.w = Math.max(item.w, ...rects.map((r) => r.x1)) - left;
        item.h = Math.max(item.h, ...rects.map((r) => r.y1)) - top;
        return item;
    };
    const layout = (key, depth) => {
        if (depth > groups.length + 1) return { pos: new Map(), box: { w: 0, h: 0 }, all: [] };
        const items = [];
        const mine = own.get(key) || [];
        if (mine.length) {
            const g = key !== null ? byId.get(key) : null;
            const p = g && g.kind === 'rack' ? tidyRackColumn(mine) : tidyPositions(mine, links);
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            p.forEach((v) => { x0 = Math.min(x0, v.x); y0 = Math.min(y0, v.y); x1 = Math.max(x1, v.x); y1 = Math.max(y1, v.y); });
            // A device's share of a frame: as far round it as groupMapView pads it.
            const pos = new Map([...p].map(([id, v]) => [id, { x: v.x - x0 + F.SIDE, y: v.y - y0 + F.TOP }]));
            items.push(roomForNotes({ pos, w: x1 - x0 + 2 * F.SIDE, h: y1 - y0 + F.TOP + F.BOTTOM, all: mine, rank: rankOf(mine), own: true }));
        }
        (kids.get(key) || new Set()).forEach((gid) => {
            const sub = layout(gid, depth + 1);
            if (!sub.all.length) return;
            // An inner frame inside an outer one: the outer reaches this much
            // further round it (groupMapView's NEST_*).
            const pos = new Map([...sub.pos].map(([id, v]) => [id, { x: v.x + F.NEST_SIDE, y: v.y + F.NEST_TOP }]));
            items.push(roomForNotes({ pos, w: sub.box.w + 2 * F.NEST_SIDE, h: sub.box.h + F.NEST_TOP + F.NEST_SIDE, all: sub.all, rank: rankOf(sub.all) }));
        });
        items.sort((a, b) => a.rank - b.rank);
        // Its own devices, when the cables put them first (the internet and
        // the core the groups hang off): a shelf of their own over the
        // groups, centred like every shelf. Shelved with them, a hub sat
        // in the top-left corner and its cables ran across every group.
        const head = items.length > 1 && items[0].own ? items.shift() : null;
        // Shelved, in order, wrapping at `wrap`: each shelf's place.
        const shelve = (wrap) => {
            const shelves = [];
            let cur = null;
            items.forEach((it) => {
                if (!cur || (cur.w && cur.w + GAP + it.w > wrap)) { cur = { items: [], w: 0, h: 0 }; shelves.push(cur); }
                cur.w += (cur.items.length ? GAP : 0) + it.w;
                cur.h = Math.max(cur.h, it.h);
                cur.items.push(it);
            });
            if (head) shelves.unshift({ items: [head], w: head.w, h: head.h });
            const w = Math.max(0, ...shelves.map((s) => s.w));
            const h = shelves.reduce((sum, s) => sum + s.h, 0) + GAP * Math.max(0, shelves.length - 1);
            return { shelves, w, h };
        };
        // The wrap that makes the block most like a screen, landscape: one
        // fixed width put a site's floors one under another, a column too
        // tall to read when the map is framed. Tried at every width a run of
        // items in a row can take (a handful of items, so a handful of tries).
        const ASPECT = 1.6;
        let best = null;
        const widths = new Set([Math.max(0, ...items.map((it) => it.w))]);
        items.forEach((_, i) => { let s = 0; items.slice(i).forEach((it, k) => { s += (k ? GAP : 0) + it.w; widths.add(s); }); });
        [...widths].sort((a, b) => a - b).forEach((wrap) => {
            const p = shelve(wrap);
            const score = Math.max(p.w / ASPECT, p.h);
            if (!best || score < best.score - 0.5) best = Object.assign(p, { score });
        });
        // Each shelf centred under the widest: a rack's switch sits over the
        // middle of the desks it serves, not at their left end.
        const pos = new Map();
        let y = 0;
        best.shelves.forEach((s) => {
            let x = Math.round((best.w - s.w) / 2);
            s.items.forEach((it) => {
                it.pos.forEach((v, id) => pos.set(id, { x: v.x + x, y: v.y + y }));
                x += it.w + GAP;
            });
            y += s.h + GAP;
        });
        return { pos, box: { w: best.w, h: best.h }, all: (head ? [head] : []).concat(items).flatMap((it) => it.all) };
    };
    const top = layout(null, 0);
    // Where a Tidy without groups starts, so the map is framed as before.
    let x0 = Infinity, y0 = Infinity;
    top.pos.forEach((v) => { x0 = Math.min(x0, v.x); y0 = Math.min(y0, v.y); });
    const out = new Map();
    top.pos.forEach((v, id) => out.set(id, { x: v.x - x0 + 140, y: v.y - y0 + 120 }));
    return out;
}

// Blocks (stamped pieces of a network) are saved selections now, inserted
// re-addressed into the next free network: insertBlock in js/add.js.

// ---- Settings (localStorage) ----
// UI preferences live in localStorage, not the URL hash — a shared diagram should
// not carry the sharer's panel state. The trace (traceMode, tracePort,
// tracePortOn, traceVlan) is deliberately not persisted: reopening into an active trace
// with nothing selected is confusing, and a port is one session's question.
const SETTINGS_KEY = 'nettopo_settings';
// The map's backgrounds besides light (setMapInk, below).
const MAP_INKS = ['dark', 'blue', 'pcb'];

function loadSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
        // alertsHidden (the floating alert panel's ✕) went with the panel: the
        // findings are a tab of the rail now, and an old saved value is ignored.
        if (PROFILES[saved.profile]) {
            state.settings.profile = saved.profile;
            state.settings.advanced = 'advanced' in saved ? !!saved.advanced : false;
        } else if (saved.simpleMode) { state.settings.profile = 'simple'; state.settings.advanced = false; } // pre-profile settings migrate
        // saved.profile === 'advanced' (interim schema): the defaults already say advanced view, simple home
        if (resolveLocale(saved.lang)) state.settings.lang = resolveLocale(saved.lang);
        if (['nodes', 'templates', 'blocks'].includes(saved.libraryTab)) state.settings.libraryTab = saved.libraryTab;
        if (typeof saved.subnetZones === 'boolean') state.settings.subnetZones = saved.subnetZones;
        // Map, Table or Rack, once chosen (js/table.js); until then the width
        // decides. Rack stands only while the document has a rack.
        if (saved.view === 'map' || saved.view === 'table' || saved.view === 'rack') state.settings.view = saved.view;
        // '' (light), 'dark', 'blue' or 'pcb'; true, from before the blueprint was a
        // choice of its own, was the dark map.
        state.settings.mapInk = saved.mapInk === true ? 'dark' : (MAP_INKS.includes(saved.mapInk) ? saved.mapInk : '');
        // Settings (js/settings.js): the provider on hover is an opt-in, the
        // report's defaults are on unless turned off.
        if (saved.providerHover === true) state.settings.providerHover = true;
        if (typeof saved.reportEngineer === 'string') state.settings.reportEngineer = saved.reportEngineer.slice(0, 120);
        if (saved.reportSummaryOn === false) state.settings.reportSummaryOn = false;
        if (saved.reportTechnicalOn === false) state.settings.reportTechnicalOn = false;
        // Address history (js/trail.js) records unless turned off; what is
        // stored decides, either way.
        if (saved.trailRecording === false) state.settings.trailRecording = false; else delete state.settings.trailRecording;
        // Its plain lines in the Simple views are off unless turned on.
        if (saved.trailSimple === true) state.settings.trailSimple = true; else delete state.settings.trailSimple;
        // Who reports a problem from this browser (js/incidents.js): typed
        // once, filled in next time. Never in a URL.
        const rep = normalizeReporterSetting(saved.reporter);
        if (rep) state.settings.reporter = rep; else delete state.settings.reporter;
        // Which provider you are, per network (js/providermode.js).
        const self = normalizeProviderSelfSetting(saved.providerSelf);
        if (self) state.settings.providerSelf = self; else delete state.settings.providerSelf;
    } catch (e) { /* first run or blocked storage */ }
}

// { name, phone, email } trimmed to one line each (120, 200, 200), or null
// when all three are blank.
function normalizeReporterSetting(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const line = (x, max) => (typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
    const out = {};
    const name = line(v.name, 120), phone = line(v.phone, 200), email = line(v.email, 200);
    if (name) out.name = name;
    if (phone) out.phone = phone;
    if (email) out.email = email;
    return Object.keys(out).length ? out : null;
}

// { networkId: providerId } of at most 50 short ids, or null when empty.
function normalizeProviderSelfSetting(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out = {};
    Object.keys(v).slice(-50).forEach((k) => { if (k.length <= 64 && typeof v[k] === 'string' && v[k] && v[k].length <= 64) out[k] = v[k]; });
    return Object.keys(out).length ? out : null;
}

function saveSettings() {
    // Provider mode borrows the full editor for its session (js/providermode.js):
    // the view saved is the one the visitor had.
    const borrowed = typeof providerBorrowedAdvanced === 'function' && state.settings.advanced ? providerBorrowedAdvanced() : null;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ profile: state.settings.profile, advanced: borrowed !== null ? borrowed : !!state.settings.advanced, lang: state.settings.lang, libraryTab: state.settings.libraryTab, subnetZones: state.settings.subnetZones !== false, view: state.settings.view, mapInk: state.settings.mapInk || '',
        providerHover: state.settings.providerHover === true || undefined, reportEngineer: state.settings.reportEngineer || undefined,
        reportSummaryOn: state.settings.reportSummaryOn === false ? false : undefined, reportTechnicalOn: state.settings.reportTechnicalOn === false ? false : undefined,
        trailRecording: state.settings.trailRecording === false ? false : undefined, trailSimple: state.settings.trailSimple === true || undefined,
        reporter: normalizeReporterSetting(state.settings.reporter) || undefined,
        providerSelf: normalizeProviderSelfSetting(state.settings.providerSelf) || undefined })); } catch (e) { /* private mode */ }
}

// Saved templates used to have a store of their own here (USER_TPL_KEY,
// saveUserTemplate, renderUserTemplates). They are library cards flagged as
// templates now, migrated once at boot: see "Saved templates" in
// js/library.js.

// A text annotation is document furniture, not a device: no interfaces, no
// links — just words pinned to the canvas, saved with the diagram and
// included in exports. See spawnNode for the placement conventions.
function spawnAnnotation(opts = {}) {
    if (readOnlyRefuses()) return null;
    let x, y;
    if (opts.at) { x = opts.at.x; y = opts.at.y; }
    else {
        const rect = document.getElementById('networkCanvas').getBoundingClientRect();
        x = (rect.width / 2 - state.camera.x) / state.camera.zoom;
        y = (rect.height / 2 - state.camera.y) / state.camera.zoom;
    }
    const a = { id: nextId('t'), x: Math.round(x / GRID_SNAP) * GRID_SNAP, y: Math.round(y / GRID_SNAP) * GRID_SNAP, text: opts.text !== undefined ? opts.text : (opts.edit ? '' : 'Double-click to edit'), style: opts.style === 'note' ? 'note' : 'plain', size: 12, targets: [] };
    state.annotations.push(a);
    save(); select(a.id, 'annotation'); renderCanvasOnly();
    if (opts.edit) openAnnotationEditor(a);
    return a;
}

function getWorkspacePoint(clientX, clientY) {
    const rect = document.getElementById('networkCanvas').getBoundingClientRect();
    return { x: (clientX - rect.left - state.camera.x) / state.camera.zoom, y: (clientY - rect.top - state.camera.y) / state.camera.zoom };
}

// The grid's spacing on screen at a zoom: GRID_SNAP map units, or 2, 5,
// 10, 20… of them once that would be closer than GRID_MIN_PX, so zoomed out
// the dots (or the blueprint's lines) thin out instead of crowding into
// noise. The major lines of the blueprint are every fifth.
const GRID_MIN_PX = 12;
const GRID_STEPS = [1, 2, 5, 10, 20, 50, 100];
function gridSpacing(zoom) {
    const unit = GRID_SNAP * zoom;
    const step = GRID_STEPS.find((k) => unit * k >= GRID_MIN_PX) || GRID_STEPS[GRID_STEPS.length - 1];
    return { minor: unit * step, major: unit * step * 5, step };
}
// Every frame of a pan or a zoom comes here, so only what changed is written:
// a write of the same grid spacing still sent the container through a style
// pass in WebKitGTK.
function applyCamera() {
    const cam = `translate(${state.camera.x}, ${state.camera.y}) scale(${state.camera.zoom})`;
    document.getElementById('workspace').setAttribute('transform', cam);
    document.getElementById('traceWorkspace').setAttribute('transform', cam);   // the trace's layer (drawTraceFlow, js/ui.js)
    const grid = gridSpacing(state.camera.zoom), canvasContainer = document.getElementById('canvasContainer');
    const st = canvasContainer.style, minor = `${grid.minor}px`, major = `${grid.major}px`;
    if (st.getPropertyValue('--grid') !== minor) st.setProperty('--grid', minor);
    if (st.getPropertyValue('--grid-major') !== major) st.setProperty('--grid-major', major);
    st.backgroundPosition = `${state.camera.x}px ${state.camera.y}px`;
    applyMapDetail(canvasContainer);
}

// ---- The map's size, in pixels ----
// The drawing is sized 100% of its pane by the stylesheet. WebKitGTK (the
// Linux desktop app) lays an SVG root sized in percent out again, every text
// in it, whenever anything beside it in the workspace is laid out: each
// keystroke in a rail field cost 27 ms of layout at 400 devices, and nothing
// on the map had changed. Pinned to its pane's size in pixels it is left
// alone. A ResizeObserver keeps the pin true (it runs after layout and before
// paint, so no frame shows a stale size); a hidden pane (the table view)
// drops the pin, so the drawing is 100% again the moment it shows. The
// exports drop it from their copy (canvasSvgMarkup).
(function pinCanvasSize() {
    const pane = document.getElementById('canvasContainer'), svg = document.getElementById('networkCanvas'), trace = document.getElementById('traceLayer');
    if (!pane || !svg || typeof ResizeObserver !== 'function') return;
    const pin = () => {
        const w = pane.clientWidth, h = pane.clientHeight, on = w > 0 && h > 0;
        const ws = on ? `${w}px` : '', hs = on ? `${h}px` : '';
        [svg, trace].forEach((el) => {   // the trace's layer is pinned the same (drawTraceFlow, js/ui.js)
            if (!el) return;
            if (el.style.width !== ws) el.style.width = ws;
            if (el.style.height !== hs) el.style.height = hs;
        });
    };
    new ResizeObserver(pin).observe(pane);
})();

// ---- Address lines at a phone's zoom (Mobile review M38) ----
// Under each device its first two addresses are 8 map units: at a phone's
// Fit (about 0.5) they are 4px of grey nobody reads, crowding the names. On
// a touch phone (PHONE_LAYOUT_MQ and a coarse pointer) they go below the
// readable zoom, the selected device's excepted (css/app.css, .lod-far and
// .node-sel). The class sits on #canvasContainer, outside the <svg> the
// exports copy, so a PNG or SVG holds every address whatever the zoom. The
// queries are kept, since this runs on every frame of a pan.
const IP_MIN_ZOOM = 0.7;   // PHONE_READABLE_ZOOM (below): an address is 5.6px there
let _lodMq = null;
function applyMapDetail(canvasContainer) {
    if (!_lodMq) {
        try {
            _lodMq = { phone: matchMedia(PHONE_LAYOUT_MQ), coarse: matchMedia('(pointer: coarse)') };
            const again = () => applyMapDetail(document.getElementById('canvasContainer'));
            [_lodMq.phone, _lodMq.coarse].forEach((m) => { if (m.addEventListener) m.addEventListener('change', again); });
        } catch (e) { _lodMq = { phone: { matches: false }, coarse: { matches: false } }; }
    }
    if (!canvasContainer) return;
    const far = _lodMq.phone.matches && _lodMq.coarse.matches && state.camera.zoom < IP_MIN_ZOOM - 1e-6;
    if (canvasContainer.classList.contains('lod-far') !== far) canvasContainer.classList.toggle('lod-far', far);
}

// ---- Framing the map (Mobile batch 1) ----
// On a phone (phoneView, js/table.js) the map is mostly covered: the Map |
// Table switch and the search box over its top, the document bar and the
// handy bar over its bottom. mapViewport() is the part of #networkCanvas that
// none of them covers, in the canvas's own coordinates; framing and centring
// aim there. Anywhere wider it is the whole canvas, as it always was. The
// zoom buttons' narrow column at the side is not counted.
const PHONE_READABLE_ZOOM = 0.7;   // names are 10 map units: about 7px and up
const PHONE_MIN_ZOOM = 0.1;        // a phone may zoom out this far, so any map fits
// The reduced views (#simple, #imagenology) open on the whole map when it
// fits at this zoom or more (M37, docs/MOBILE.md: owner decision 2026-11-10); a bigger map keeps the
// readable floor. The full editor keeps it.
const SIMPLE_OVERVIEW_ZOOM = 0.33;
const PHONE_FIT_PAD = 16;
const MAP_TOP_OVERLAYS = '#canvasContainer > .topo-topbar';
const MAP_BOTTOM_OVERLAYS = '#docBar, #handyBar, #readOnlyBanner, #storageBanner, #selBar, #linkBanner, #problemPickBanner, #traceTargetBar';
function mapViewport() {
    const r = document.getElementById('networkCanvas').getBoundingClientRect();
    const full = { left: 0, top: 0, width: r.width, height: r.height };
    if (!phoneChrome() || !r.width || !r.height) return railInset(full, r);   // a peek or a tablet's drawer covers the left (js/rail.js)
    // While boot is still deciding (body.chrome-pending, css/app.css) the
    // bars are hidden, and boot's first fit would frame under them. They are
    // measured as they will be: the class comes off for the measuring and
    // goes back in the same task, so nothing is painted in between. The same
    // holds for html.topo-kb: the bars are hidden only while a field has the
    // on-screen keyboard (js/mobile.js), and a framing made then must frame
    // under them as they will be once the field is left.
    const root = document.documentElement;
    const pending = document.body.classList.contains('chrome-pending');
    const typing = root.classList.contains('topo-kb');
    if (pending) document.body.classList.remove('chrome-pending');
    if (typing) root.classList.remove('topo-kb');
    try { return measureMapViewport(); }
    finally {
        if (pending) document.body.classList.add('chrome-pending');
        if (typing) root.classList.add('topo-kb');
    }
}
function measureMapViewport() {
    const r = document.getElementById('networkCanvas').getBoundingClientRect();
    const full = { left: 0, top: 0, width: r.width, height: r.height };
    const shown = (el) => {
        if (el.classList.contains('hidden')) return null;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return null;
        const b = el.getBoundingClientRect();
        return b.width && b.height ? b : null;
    };
    // An overlay counts on its own half of the map only: one that has grown
    // past the middle (a search box's list) is left to cover what it covers.
    let top = 0, bottom = r.height;
    document.querySelectorAll(MAP_TOP_OVERLAYS).forEach((el) => {
        const b = shown(el);
        if (b && b.bottom - r.top > 0 && b.bottom - r.top < r.height / 2) top = Math.max(top, b.bottom - r.top);
    });
    document.querySelectorAll(MAP_BOTTOM_OVERLAYS).forEach((el) => {
        const b = shown(el);
        if (b && b.top - r.top > r.height / 2 && b.top < r.bottom) bottom = Math.min(bottom, b.top - r.top);
    });
    if (bottom - top < 80) return full;
    return { left: 0, top, width: r.width, height: bottom - top };
}
const mapZoomLimits = () => ({ min: phoneChrome() ? PHONE_MIN_ZOOM : 0.2, max: 5 });

// The camera that frames bounds ({ minX, minY, maxX, maxY }, map units) in
// view ({ left, top, width, height }, canvas pixels). Pure, so it is tested
// at any size (tests/suites/phonefit.js).
// Not a phone: centred in the view, an 80px margin, zoom 0.2 to 1.4, the
//   framing this always had.
// A phone: a 16px margin, down to PHONE_MIN_ZOOM so a big map still fits.
//   initial (the first view of a document) never goes below the readable
//   zoom: a map too big for it is centred across, with its top (the uplink
//   or the router) at the top of the view, and the rest is a pan away.
//   overview (a reduced view's first view): the whole map instead, when it
//   fits at SIMPLE_OVERVIEW_ZOOM or more.
function frameCamera(b, view, opts) {
    const o = opts || {};
    const w = (b.maxX - b.minX) || 1, h = (b.maxY - b.minY) || 1;
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    if (!o.phone) {
        const PAD = 80;
        const zoom = Math.min(1.4, Math.max(0.2, Math.min((view.width - PAD * 2) / w, (view.height - PAD * 2) / h)));
        return { zoom, x: view.left + view.width / 2 - cx * zoom, y: view.top + view.height / 2 - cy * zoom };
    }
    const PAD = PHONE_FIT_PAD;
    const vw = Math.max(1, view.width - PAD * 2), vh = Math.max(1, view.height - PAD * 2);
    const fit = Math.min(vw / w, vh / h);
    const floor = o.initial && !(o.overview && fit >= SIMPLE_OVERVIEW_ZOOM) ? PHONE_READABLE_ZOOM : PHONE_MIN_ZOOM;
    const zoom = Math.min(1.4, Math.max(floor, fit));
    const x = view.left + view.width / 2 - cx * zoom;
    const y = h * zoom <= vh ? view.top + view.height / 2 - cy * zoom : view.top + PAD - b.minY * zoom;
    return { zoom, x, y };
}

// Frame the whole topology in the viewport (centered + zoomed to fit).
// nodes: frame these instead of the whole map (the search box's "Zoom to
// matches", js/query.js). Left out, it is every device.
// opts.initial: this is a document's first view (boot, opening one,
// Back/Forward, a build), which a phone keeps readable (frameCamera).
function fitToView(nodes, opts) {
    const list = Array.isArray(nodes) ? nodes : state.nodes;
    if (!list.length) { state.camera = { x: 0, y: 0, zoom: 1 }; applyCamera(); return; }
    const rect = document.getElementById('networkCanvas').getBoundingClientRect();
    if (!rect.width || !rect.height) { requestAnimationFrame(() => fitToView(nodes, opts)); return; }
    const NODE = 30, LABEL = 46; // node half-box + label allowance below
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    list.forEach((n) => {
        minX = Math.min(minX, n.x - NODE); minY = Math.min(minY, n.y - NODE);
        maxX = Math.max(maxX, n.x + NODE); maxY = Math.max(maxY, n.y + NODE + LABEL);
    });
    // The whole map takes in the group frames, whose tabs sit above the
    // devices (js/groupmap.js); a set of matches is framed by its devices.
    const frames = Array.isArray(nodes) ? null : groupFrameBounds();
    if (frames) {
        minX = Math.min(minX, frames.minX); minY = Math.min(minY, frames.minY);
        maxX = Math.max(maxX, frames.maxX); maxY = Math.max(maxY, frames.maxY);
    }
    // A phone held sideways (phoneChrome) frames as a phone does, a 16px
    // margin in the strip the bars leave, but without the first view's floor:
    // 0.7 on a 360px-tall screen would show a corner of most maps.
    const c = frameCamera({ minX, minY, maxX, maxY }, mapViewport(), { phone: phoneChrome(), initial: !!(opts && opts.initial) && phoneView(), overview: isReduced() });
    state.camera.zoom = c.zoom;
    state.camera.x = c.x;
    state.camera.y = c.y;
    applyCamera();
}

// The Asset group's suggestions, from what is already typed on this map:
// firmware / OS, vendors, and the models (updateModelDatalist). The name is
// the old one, from when the firmware was the only list.
function fillDatalist(id, values) {
    const dl = document.getElementById(id);
    if (!dl) return;
    dl.innerHTML = '';
    new Set(values.filter((v) => typeof v === 'string' && !isBlank(v))).forEach((v) => { dl.appendChild(new Option(v, v)); });
}
function updateOsDatalist() {
    fillDatalist('osDatalist', state.nodes.map((n) => n.os));
    fillDatalist('vendorDatalist', state.nodes.map((n) => n.vendor));
    const sel = state.selectedType === 'node' && state.selectedId ? getNode(state.selectedId) : null;
    updateModelDatalist(sel && sel.vendor);
}
// The models typed on this map, only the given vendor's when one is typed
// (any case and spacing), else every one.
function updateModelDatalist(vendor) {
    const key = (v) => asText(v).trim().replace(/\s+/g, ' ').toLowerCase();
    const want = isBlank(vendor) ? '' : key(vendor);
    fillDatalist('modelDatalist', state.nodes.filter((n) => !want || key(n.vendor) === want).map((n) => n.model));
}

// ---- The one document serializer ----
// Everything that persists the canvas — the URL hash, "save as template", and
// undo/redo — goes through here, so there is a single allowlist to keep honest.
// The allowlist is the field schema in js/model.js: any node/link/interface
// field its tables do not name is dropped on the next save.
function serializeNode(n) {
    // The fields, their order and the `|| undefined` rule for each one live in
    // NODE_FIELDS / IFACE_FIELDS (js/model.js), the one list the normalizer
    // and the report read too. Fields that predate the rule (gw, dns, os,
    // ports, notes, nat) are still written when empty, so every document saved
    // before the schema existed serializes to the same bytes.
    //
    // siteRef, portCount and mac ride the `|| undefined` trick, as
    // sourceIface does on a link: JSON.stringify drops them, so documents that
    // never touch them stay byte-identical to what they were before those
    // fields existed. siteRef and bond are rebuilt field by field rather than
    // passed through: an allowlist keeps a hand-edited key out of the URL.
    //
    // mac was the reason for the schema. It was edited in the sidebar and read
    // by the vendor decode, the duplicate-MAC check and the report, but missing
    // from the hand-kept list that used to sit here, so every save, Undo,
    // library card, share link and export silently dropped it.
    return writeFields(NODE_FIELDS, n);
}
function serializeLink(l) {
    return writeFields(LINK_FIELDS, l);
}
function serializeAnnotation(a) {
    return { id: a.id, x: a.x, y: a.y, text: a.text, style: a.style === 'note' ? 'note' : undefined, size: a.size && a.size !== 12 ? a.size : undefined, targets: a.targets && a.targets.length ? a.targets : undefined };
}
function serializeDoc() {
    // annotations and report ride the same `|| undefined` trick as portCount:
    // documents that never place a text note, and diagrams whose report header
    // was never filled in, stay byte-identical to their pre-feature form.
    //
    // The report header travels with the document rather than living in
    // settings, so a shared link is the whole engagement — the survey and who it
    // was for — and not just the picture.
    //
    // `v` is the schema version (DOC_VERSION, js/model.js), first so a reader
    // meets it before anything it might misread. Every document is stamped on
    // its first save; one without it is read as version 1 and migrated once.
    //
    // networks (R7) rides the same trick: a document that declares none
    // carries no key for them. So does `accepted` (the findings accepted with
    // a reason, js/diagnostics.js): allowlisted to its four fields, and the
    // ids of devices and cables that are gone left out. And `groups` (v7):
    // allowlisted through GROUP_FIELDS, no key when there are none. And
    // `wifi` (v12): the Wi-Fi networks, through WIFI_FIELDS, likewise. And
    // `columns` and `tableView` (v13): the custom columns and the Devices
    // table's arrangement (js/model.js "Custom columns"). And `searches`
    // (v16): the saved searches, through SEARCH_FIELDS, no key when none.
    // And `bill` (v23): the last electricity bill, no key when none
    // (js/model.js "Energy use"). And `log` (v17): the network log, through
    // LOG_FIELDS, last, no key when it is empty (js/model.js "Network log").
    return { v: DOC_VERSION, nodes: state.nodes.map(serializeNode), links: state.links.map(serializeLink), networks: serializeNetworks(state.networks), groups: serializeGroups(state.groups), wifi: serializeWifi(state.wifi), providers: serializeProviders(state.providers), watch: serializeWatch(state.watch), lists: serializeLists(state.lists), zones: serializeZones(state.zones, state.nodes), accepted: serializeAccepted(state.accepted), pinned: serializePinned(state.pinned), expectedLife: serializeExpectedLife(state.expectedLife), annotations: state.annotations.length ? state.annotations.map(serializeAnnotation) : undefined, report: serializeReportMeta(state.report), columns: serializeCustomColumns(state.columns), tableView: serializeTableView(state.tableView), searches: serializeSearches(state.searches), incidents: serializeIncidents(state.incidents), bill: asBill(state.bill), log: serializeLog(state.log) };
}
function encodeDoc(doc) { return btoa(encodeURIComponent(JSON.stringify(doc))); }

// ---- URL fragment codec ----
// A shared diagram rides in the URL fragment: never sent to a server (so no
// proxy length cap, and it stays out of server logs and Referer). Not private,
// though: see sealed links below, and the live document, which is kept out of
// the URL altogether.
// Its one weakness is size, so the *shareable* form (Copy URL) is compressed.
// Two fragment formats, told apart by a leading marker so old links keep opening:
//   ~<base64url>   deflate-raw compressed  — 7–10x smaller, the form Copy URL emits
//   <base64>       legacy btoa(encodeURIComponent(json)) — what save() once wrote live
// "~" is unreserved in URLs and absent from both base64 alphabets, so it is an
// unambiguous discriminator. Compression is async (native CompressionStream), so
// only the compressed path awaits; the legacy path stays synchronous, which is
// why load() can still be called synchronously with a legacy hash.
const FRAG_SCHEME = '~';
// A third format, one level up: 'b~' carries a whole binder — many networks in
// one link. Detection is a prefix test and decoding slices one character, after
// which the payload is exactly a '~' fragment, so there is one codec and not
// two. Always compressed: encodeShareFragment falls back to the legacy form
// when deflate does not help, and a legacy fallback here would emit an
// ambiguous 'b<base64>' that the discriminator below could not tell from a
// document whose base64 happens to start with b.
const BINDER_FRAG_SCHEME = 'b~';
// Roughly fifteen sites. Measured: eight realistic sites bundle to ~4.7k chars
// and nineteen to ~10.8k, so this is a ceiling on the pathological case rather
// than a limit anyone meets. Past it the file is the honest answer.
const BINDER_URL_MAX = 12000;
// A network link that carries a problem report to its providers
// (js/incidents.js): past this, the report goes as a file to attach. Sealed
// sample networks measure 980 to 4378 characters (2026-11-09), so this is a
// ceiling for real large sites, not a limit a small office meets. The share
// dialog's own links have no cap, as before.
const DOC_URL_MAX = 16000;
const isBinderFragment = (frag) => typeof frag === 'string' && frag.startsWith(BINDER_FRAG_SCHEME);
const _canCompress = typeof CompressionStream !== 'undefined';
const _canDecompress = typeof DecompressionStream !== 'undefined';

function _b64urlFromBytes(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function _bytesFromB64url(s) {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}
async function _pipeStream(stream, bytes) {
    const w = stream.writable.getWriter(); w.write(bytes); w.close();
    return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

// json string -> the compact shareable fragment (no leading '#'). Falls back to
// the legacy encoding on a browser without CompressionStream, or whenever the
// compressed form would somehow be larger (tiny docs can inflate under deflate).
async function encodeShareFragment(json) {
    const legacy = btoa(encodeURIComponent(json));
    if (!_canCompress) return legacy;
    const packed = await _pipeStream(new CompressionStream('deflate-raw'), new TextEncoder().encode(json));
    const compressed = FRAG_SCHEME + _b64urlFromBytes(packed);
    return compressed.length < legacy.length + 1 ? compressed : legacy;
}
const canMakeBinderLink = () => _canCompress;

async function encodeBinderFragment(json) {
    if (!_canCompress) throw new Error('This browser cannot compress a binder link.');
    const packed = await _pipeStream(new CompressionStream('deflate-raw'), new TextEncoder().encode(json));
    return BINDER_FRAG_SCHEME + _b64urlFromBytes(packed);
}
const decodeBinderFragment = (frag) => decodeFragment(frag.slice(1));   // 'b~xxx' -> '~xxx'

// ---- Sealed links: 'e~' ----
// A fragment never reaches a server, but it is not a secret either: it sits in
// browser history (and whatever syncs it), in the chat or mail thread it was
// pasted into, and in front of every extension that can read the tab's URL.
// base64 and deflate are encodings, so anyone holding a '~' link holds the
// network. A sealed link is AES-GCM ciphertext under a key stretched from a
// passphrase; sent separately from the link, the passphrase is what makes a
// leaked link noise.
//
//   e~<base64url( version | salt[16] | iv[12] | ciphertext+tag )>
//   plaintext = kind (0 document, 1 binder) | deflated (1/0) | body
//
// One envelope for both payloads, so a binder is sealed the same way a single
// network is, and the kind travels inside the ciphertext — the link does not
// even say which of the two it carries. The version byte is the additional
// authenticated data, and it fixes the KDF parameters: raising the iteration
// count later means a new version, never reinterpreting an old link.
//
// Version 2 (docs/SCOPE.md D368) is version 1 with a reply tag:
//
//   e~<base64url( 2 | tag[8] | salt[16] | iv[12] | ciphertext+tag )>
//
// Eight random bytes in the clear, and with the version byte the additional
// authenticated data, so the tag cannot be swapped. A report sent to its
// providers carries a new one; the copy sent back carries the same one, and
// the client's Topo finds by it the passphrase it kept for that link
// (js/share.js "Reply tags"): one key stretch, never one per kept passphrase.
// It says nothing of the network. A link with no tag is still version 1.
const SEAL_SCHEME = 'e~';
const SEAL_VERSION = 1;
const SEAL_VERSION_TAGGED = 2;
const SEAL_TAG_BYTES = 8;
const SEAL_ITERATIONS = 600000;      // PBKDF2-HMAC-SHA256, OWASP's 2023 figure
const SEAL_KIND = { doc: 0, binder: 1 };
const SEAL_MIN_PASSPHRASE = 8;
const isSealedFragment = (frag) => typeof frag === 'string' && frag.startsWith(SEAL_SCHEME);
// Web Crypto is secure-context only: https, or localhost while developing.
const canSeal = () => !!(window.crypto && crypto.subtle);

async function _sealKey(passphrase, salt, usage) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: SEAL_ITERATIONS },
        base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

// A reply tag as it is kept and compared: 16 lower-case hex characters.
const REPLY_TAG_RE = /^[0-9a-f]{16}$/;
const validReplyTag = (tag) => (typeof tag === 'string' && REPLY_TAG_RE.test(tag) ? tag : null);
function newReplyTag() {
    return Array.from(crypto.getRandomValues(new Uint8Array(SEAL_TAG_BYTES)), (b) => b.toString(16).padStart(2, '0')).join('');
}
const _tagBytes = (tag) => new Uint8Array(tag.match(/../g).map((h) => parseInt(h, 16)));
const _tagHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
// What a sealed fragment is, read without a passphrase:
//   { shape: 'ok', version, tag }   tag: the reply tag (version 2) or null
//   { shape: 'newer' }              a version this build does not know
//   { shape: 'damaged' }            not base64url, or too short to be one
function sealedShape(frag) {
    let bytes;
    try { bytes = _bytesFromB64url(String(frag || '').slice(SEAL_SCHEME.length)); } catch (e) { return { shape: 'damaged' }; }
    if (!bytes.length) return { shape: 'damaged' };
    const v = bytes[0];
    if (v !== SEAL_VERSION && v !== SEAL_VERSION_TAGGED) return { shape: v > SEAL_VERSION_TAGGED ? 'newer' : 'damaged' };
    const head = v === SEAL_VERSION_TAGGED ? 1 + SEAL_TAG_BYTES : 1;
    if (bytes.length < head + 16 + 12 + 16 + 2) return { shape: 'damaged' };
    return { shape: 'ok', version: v, tag: v === SEAL_VERSION_TAGGED ? _tagHex(bytes.slice(1, head)) : null };
}

// json string -> 'e~...' (no leading '#'). tag: a reply tag (validReplyTag)
// makes it a version 2 link; without one it is version 1, as it always was.
async function sealFragment(json, kind, passphrase, tag) {
    if (!canSeal()) throw new Error('This browser cannot encrypt a link.');
    const raw = new TextEncoder().encode(json);
    const body = _canCompress ? await _pipeStream(new CompressionStream('deflate-raw'), raw) : raw;
    const plain = new Uint8Array(2 + body.length);
    plain[0] = kind; plain[1] = _canCompress ? 1 : 0; plain.set(body, 2);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const tagged = validReplyTag(tag);
    const header = tagged ? new Uint8Array([SEAL_VERSION_TAGGED, ..._tagBytes(tagged)]) : new Uint8Array([SEAL_VERSION]);
    const h = header.length;
    const key = await _sealKey(passphrase, salt, 'encrypt');
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, plain));
    const out = new Uint8Array(h + 16 + 12 + ct.length);
    out.set(header, 0); out.set(salt, h); out.set(iv, h + 16); out.set(ct, h + 28);
    return SEAL_SCHEME + _b64urlFromBytes(out);
}

// 'e~...' -> { kind, json, tag }. Throws an Error whose .code is 'damaged'
// (not a link this build can read), 'newer' (a version made by a newer Topo),
// 'passphrase' (wrong passphrase — GCM cannot tell that apart from
// tampering, and neither should the message) or 'unsupported'.
async function unsealFragment(frag, passphrase) {
    const fail = (code) => Object.assign(new Error(code), { code });
    if (!canSeal()) throw fail('unsupported');
    const shape = sealedShape(frag);
    if (shape.shape !== 'ok') throw fail(shape.shape);
    const bytes = _bytesFromB64url(frag.slice(SEAL_SCHEME.length));
    const h = shape.version === SEAL_VERSION_TAGGED ? 1 + SEAL_TAG_BYTES : 1;
    const key = await _sealKey(passphrase, bytes.slice(h, h + 16), 'decrypt');
    let plain;
    try {
        plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(h + 16, h + 28), additionalData: bytes.slice(0, h) }, key, bytes.slice(h + 28)));
    } catch (e) { throw fail('passphrase'); }
    const kind = plain[0], body = plain.slice(2);
    if (kind !== SEAL_KIND.doc && kind !== SEAL_KIND.binder) throw fail('damaged');
    if (plain[1] && !_canDecompress) throw fail('unsupported');
    const raw = plain[1] ? await _pipeStream(new DecompressionStream('deflate-raw'), body) : body;
    return { kind, json: new TextDecoder().decode(raw), tag: shape.tag };
}

// A passphrase worth sending: 16 characters from an alphabet with no i/l/o/0/1
// to misread over the phone — 31 symbols, so ~79 bits, in groups of four.
// Rejection-sampled (bytes of 248 and up are redrawn) so no symbol is favoured.
function generatePassphrase() {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const limit = 256 - (256 % alphabet.length);
    let s = '';
    while (s.replace(/-/g, '').length < 16) {
        for (const b of crypto.getRandomValues(new Uint8Array(32))) {
            if (b >= limit) continue;
            const n = s.replace(/-/g, '').length;
            if (n === 16) break;
            if (n && n % 4 === 0) s += '-';
            s += alphabet[b % alphabet.length];
        }
    }
    return s;
}

// ---- The live document: history.state, not the URL ----
// The open document used to be rewritten into the fragment on every edit, so
// every network anyone drew landed in browser history, and in any history sync,
// whether or not it was ever shared. It now rides the history entry's state
// object instead: kept per tab, restored by a reload and by Back/Forward exactly
// as the fragment was, but stored with the session rather than as a URL — never
// in the history list, never synced. The address bar stays bare. A fragment is
// now only ever an envelope arriving: load() opens it, then puts the document
// here and clears the URL.
//
// The card it came from rides along, so a reload no longer forgets which saved
// network is open, and so does the document's identity (did, upd), so a
// network opened from a link and reloaded is still the same network when it
// is kept. All three are taken when the write is asked for (liveMeta): by the
// time a held write goes in, another card may be open.
const LIVE_STATE_KEY = 'topoDoc';
const cleanUrl = () => window.location.pathname + window.location.search;
// `org` is where it came from, so the bar on the canvas still says "an
// example" or "opened from a link" after a reload.
// The rest of the identity rides too (rev, its content's hash, base, prior;
// js/revisions.js), so a copy opened from a link and reloaded still says
// which revision it is, and an edit made before the reload is not taken
// for that revision.
const liveMeta = () => ({ lib: state.libraryId || null, did: state.docId || null, upd: state.docUpdated || 0, org: _docOrigin,
    rev: state.docRev || null, rh: state.docRevHash || null, base: state.docBase || null, prior: state.docPrior && state.docPrior.length ? state.docPrior.slice() : null });
function liveState(json, meta = liveMeta()) {
    const out = { [LIVE_STATE_KEY]: json, lib: meta.lib || null, did: meta.did || null, upd: meta.upd || 0, org: meta.org || null };
    if (meta.rev) out.rev = meta.rev;
    if (meta.rh) out.rh = meta.rh;
    if (meta.base) out.base = meta.base;
    if (meta.prior) out.prior = meta.prior;
    return out;
}
// Reading the entry means wanting the current document, so a throttled write
// still waiting goes in first (see queueLiveDoc). popstate is the one reader
// that must not have it, and drops it before it reads.
function liveEntry() {
    flushLiveDoc();
    const s = window.history.state;
    return s && typeof s[LIVE_STATE_KEY] === 'string' ? s : null;
}
// The same, and a field still being typed into as well.
const liveDocJson = () => { commitTyping(); const e = liveEntry(); return e ? e[LIVE_STATE_KEY] : null; };

// The entry follows the document, but under a budget. save() used to call
// replaceState on every keystroke, and WebKit throws SecurityError after about
// 100 calls in 30 seconds: from then on the entry stopped following the
// document while the undo history kept recording, so a reload quietly brought
// back an older network. Now writes draw on a bucket of LIVE_BURST that refills
// one every LIVE_REFILL_MS — at most 40 + 40 = 80 in any 30 seconds, under the
// limit with room for the pushes that open documents. Ordinary editing never
// empties it, so an edit is in the entry at once, as it was before the budget.
// Only a long run (fast typing in the notes, a held Ctrl+Z) runs dry, and then
// the newest document waits for the next token (only the newest: an older
// pending one is simply replaced). beforeunload, pagehide and visibilitychange
// flush it (see the listeners below), so a reload or a closed tab still finds
// the last edit.
//
// Back/Forward inside the tab is the case a held write cannot reach: by the
// time popstate runs, the entry it was meant for is no longer the current one,
// and replaceState can only write the current one. So every entry this page
// writes carries an id (eid), a waiting write remembers the entry it is for,
// and popstate parks it under that id instead of writing one network into
// another network's entry (parkPendingSaves). Coming back to the entry puts
// it in first. The parking is memory only — it is the network, and it goes
// nowhere the history entry would not — so a reload while on another entry
// forgets it; that is the one remaining loss, and it needs a dry bucket too.
const LIVE_BURST = 40;
const LIVE_REFILL_MS = 750;
let _liveTokens = LIVE_BURST, _liveTokensAt = Date.now();
// What waits for its turn, or null: the JSON, the card and identity it belongs
// to (meta) and the entry it is for, all taken when it was saved — by the time
// it is written another card may be open.
let _livePending = null;
let _liveTimer = 0;
let _liveFailing = false;  // warn once per run of failures, not once a second
const _liveParked = new Map();   // eid -> { json, meta }: writes for entries Back/Forward left
const liveEid = () => { const s = window.history.state; return s && typeof s.eid === 'string' ? s.eid : null; };
const newEid = randomToken;
function liveTokens() {
    const now = Date.now();
    _liveTokens = Math.min(LIVE_BURST, _liveTokens + (now - _liveTokensAt) / LIVE_REFILL_MS);
    _liveTokensAt = now;
    return _liveTokens;
}
function writeLiveNow(json, push, meta = liveMeta()) {
    const eid = (!push && liveEid()) || newEid();
    const s = window.history.state;
    // The entry already says exactly this (the typing it filed, a save that
    // changed nothing the entry holds): no call, no token. `upd` is left out
    // of the comparison: it only moves when the document does.
    if (!push && s && s[LIVE_STATE_KEY] === json && (s.lib || null) === (meta.lib || null)
        && (s.did || null) === (meta.did || null) && s.eid === eid
        && (s.rev || null) === (meta.rev || null) && (s.rh || null) === (meta.rh || null) && (s.base || null) === (meta.base || null)) return true;
    try {
        window.history[push ? 'pushState' : 'replaceState']({ ...liveState(json, meta), eid }, '', cleanUrl());
        liveTokens(); _liveTokens = Math.max(0, _liveTokens - 1);
        _liveFailing = false;
        return true;
    } catch (err) {
        // Throttled by the browser, or the document is over its size limit for
        // a history entry. Keep it and try again later: the undo history still
        // has it, and the next save would replace it anyway.
        if (!_liveFailing) console.warn('Could not write the live document:', err);
        _liveFailing = true;
        return false;
    }
}
function scheduleLiveWrite() {
    clearTimeout(_liveTimer);
    const wait = Math.max(0, Math.ceil((1 - liveTokens()) * LIVE_REFILL_MS));
    _liveTimer = setTimeout(flushLiveDoc, _liveFailing ? Math.max(wait, LIVE_REFILL_MS * 2) : wait);
}
// The budgeted write, for edits. Not held while the address bar still holds a
// fragment (an envelope just opened, an entry trigger typed over an open
// network): taking that off the URL is the privacy promise, and it is kept
// now, not a moment later. Nor for an entry without an id yet (one this page
// did not write, the boot demo's): the first write gives it one, so a write
// held after it can be parked by Back.
function queueLiveDoc(json) {
    _livePending = { json, meta: liveMeta(), eid: liveEid() };
    if (window.location.hash || !_livePending.eid) { flushLiveDoc(); return; }
    if (!_liveTimer && !_liveFailing && liveTokens() >= 1) { flushLiveDoc(); return; }
    if (!_liveTimer) scheduleLiveWrite();
}
function flushLiveDoc() {
    clearTimeout(_liveTimer); _liveTimer = 0;
    if (_livePending === null) return;
    if (writeLiveNow(_livePending.json, false, _livePending.meta)) _livePending = null;
    else scheduleLiveWrite();
}
function dropLiveDoc() { clearTimeout(_liveTimer); _liveTimer = 0; _livePending = null; }
// popstate, before it reads: the waiting write was for the entry just left.
// Parked under that entry's id, and put into it when Back/Forward returns.
function parkLiveDoc() {
    const p = _livePending;
    dropLiveDoc();
    if (p && p.eid) _liveParked.set(p.eid, { json: p.json, meta: p.meta });
}
function unparkLiveDoc() {
    const eid = liveEid(), p = eid && _liveParked.get(eid);
    if (!p) return;
    _liveParked.delete(eid);
    // Not a token's worth of choice here: the entry must hold it before
    // load() reads it. A refusal is retried like any other write.
    if (!writeLiveNow(p.json, false, p.meta)) { _livePending = { ...p, eid }; scheduleLiveWrite(); }
}
// The immediate write, for a document being opened. Pushing a new entry first
// lets the old entry have its last edit; replacing this one makes anything
// still waiting for it obsolete.
function writeLiveDoc(json, push) {
    if (push) flushLiveDoc(); else dropLiveDoc();
    if (!writeLiveNow(json, push) && !push) { _livePending = { json, meta: liveMeta(), eid: liveEid() }; scheduleLiveWrite(); }
}
// The document as the history entry holds it: as it arrived when it is
// read-only (replaceDocument), otherwise the serializer's.
const liveJsonNow = () => JSON.stringify(state.readOnly ? state.readOnly.doc : serializeDoc());
// The document did not change but what the entry says about it did (kept,
// released): queued like an edit, so the entry follows.
function refreshLiveEntry() { if (!_borrowedCanvas) queueLiveDoc(liveJsonNow()); }

// fragment (no '#') -> json string. Async only for the compressed form.
async function decodeFragment(frag) {
    if (frag[0] === FRAG_SCHEME) {
        if (!_canDecompress) throw new Error('This link is compressed, but this browser cannot decompress it.');
        return new TextDecoder().decode(await _pipeStream(new DecompressionStream('deflate-raw'), _bytesFromB64url(frag.slice(1))));
    }
    return decodeURIComponent(atob(frag)); // legacy
}

// ---- Topology → netplan bridge ----
// Projects a node onto netplan.carino.systems' interface-intent model, computed
// fresh every time so the link always reflects the node as it is *now* — the
// toggle stores one boolean, never a config snapshot. Wire format is the same
// fragment codec above wrapped in a {v:1, ifaces, fam} envelope; the receiver
// keeps a byte-identical decoder. Full rationale: docs/netplan-bridge-design.md.
function bridgeIntent(node) {
    // Faceplate ports and bonded members are topology bookkeeping, not hosts'
    // configurable interfaces — netplan would render nonsense for them.
    const bondMembers = new Set();
    (node.interfaces || []).forEach((i) => { if (i.bond && Array.isArray(i.bond.members)) i.bond.members.forEach((m) => bondMembers.add(m)); });
    const real = (node.interfaces || []).filter((i) => !i.implicit && !bondMembers.has(i.id));

    // The node-level gateway/DNS belong to exactly one interface on the netplan
    // side: the one whose subnet contains the gateway, else the first addressed
    // one. A heuristic — the hydrated form is meant to be reviewed, not applied.
    // Effective values (R7): a device that inherits its network's gateway is
    // configured with it all the same.
    const gw = effectiveGw(node), dns = effectiveDns(node);
    let gwOwner = null;
    if (gw) {
        const gwStr = gw;
        gwOwner = real.find((i) => {
            const parsed = parseValidCIDR(i.ip);
            try { return parsed && parseIpOrThrow(gwStr).match(parsed.cidrObj); } catch (e) { return false; }
        }) || real.find((i) => i.ip) || real[0] || null;
    }

    const ifaces = real.map((i) => {
        const wifi = ifaceIsWireless(i);
        const entry = {
            name: i.name || 'eth0',
            type: wifi ? 'wifi' : 'ethernet',
            dhcp4: !i.ip,                                              // blank IP → assume a DHCP client
            dhcp6: false,
            addr: i.ip ? (i.ip.includes('/') ? i.ip : `${i.ip}${i.ip.includes(':') ? '/64' : '/24'}`) : '', // prefix-less topology IPs get a guessed /24 (v4) or /64 (v6)
            gw: i === gwOwner ? gw : '',
            dns: i === gwOwner ? dns : '',
            search: '',
            routes: [],
        };
        // The SSID the radio's association is on (link.wifi, or the AP's only
        // one), else a placeholder from the node name. The passphrase never
        // rides a URL — fragments land in browser history — and Topo keeps
        // none to ride anywhere (js/model.js "Wi-Fi").
        if (wifi) {
            const assoc = linkOnIface(node.id, i.id);
            const net = assoc ? wifiById(linkWifiSsid(assoc)) : null;
            entry.ssid = (net && net.ssid) || node.name || 'MyWiFi';
        }
        return entry;
    });
    const anyV6 = ifaces.some((i) => i.addr.includes(':'));
    return { v: 1, ifaces, fam: [true, anyV6] };
}

// While a stored document is temporarily on the canvas — the binder report
// rasterises every site in turn — the canvas is not the user's document. The
// sweep's finally can put state back, but it cannot un-write the URL or un-push
// an undo step, so the one chokepoint that writes both refuses instead. See
// withDocRendered() in js/report.js.
let _borrowedCanvas = 0;
const canvasIsBorrowed = () => _borrowedCanvas > 0;
function borrowCanvas(on) { _borrowedCanvas = Math.max(0, _borrowedCanvas + (on ? 1 : -1)); }
// Bumped by every write funnel (save, saveTyping, loadDocState), so a
// render's diagnosis is handed on only while nothing has saved since
// (renderCanvasOnly, js/ui.js). A validity stamp for the one synchronous
// render, not a memo key: edits mutate the model before they save.
let _docSeq = 0;

function save() {
    ++_docSeq;
    if (_borrowedCanvas) return;
    if (_batchDepth) { _batchSave = true; return; }   // once, when the batch ends
    assertNoLookupPass('save');
    // A document from a newer Topo is never re-written by this one (see
    // replaceDocument). The entry points that create things refuse up front;
    // this is the catch-all for every other edit, which all end here: the
    // change is undone by reloading the document as it arrived.
    // Many paths call save() without having changed anything — a click on a
    // device ends in the same mouseup as a drag — so only a real difference
    // from the document as it was loaded counts as an edit. Without this
    // check a plain click reverted, cleared the selection it had just made
    // and claimed an edit that never happened.
    if (state.readOnly) {
        if (JSON.stringify(serializeDoc()) !== state.readOnly.loaded) revertReadOnlyEdit();
        return;
    }
    try {
        // The host rule (js/model.js "Hosts"), here because every edit ends
        // here: a host moved into a room takes its VMs, a deleted host leaves
        // its guests on nothing, a VM retyped to a server stops being a guest,
        // without the dozen paths that move, delete and retype each knowing
        // it. In place, before the snapshot, so the step undo files is the
        // document as it now is.
        repairHosts(state.nodes);
        pruneHostFolds();   // a host whose last guest just went folds nothing (js/groupmap.js)
        pruneFindingNotes();   // and an accept or a pin leaves the devices and cables that went (js/diagnostics.js)
        const doc = serializeDoc();
        const json = JSON.stringify(doc);
        // The serialize above always runs: save() is the change detector.
        // Only the datalist's rebuild waits for a difference.
        const changed = json !== _present || _typingJson !== null;
        // A field still being typed into is part of this document already (the
        // model changes on every keystroke), but it was its own edit: it goes
        // into the timeline first, as the step before this one.
        if (_typingJson !== null) recordHistory(_typingJson);
        cancelTyping();
        recordHistory(json);                           // ride the one chokepoint every mutation already calls
        queueLiveDoc(json);
        noteDocChanged(json);                          // a kept network saves itself (js/library.js)
        if (changed) updateOsDatalist();
    } catch (err) { console.warn('Could not save diagram state:', err); }
}

// ---- Transactions: one operation, one undo step, one render ----
// An operation that changes many things — a block inserted, a dozen devices
// added at once, the tidy layout, any bulk edit — used to save and
// redraw once per thing, and every save was an undo step: the wizard's network
// cost one Ctrl+Z per device to take back, and each redraw re-read the whole
// drawing. batch(fn) holds save() and renderCanvasOnly() back while fn runs and
// runs each once, if it was asked for, when the outermost batch ends. Nested
// batches fold into the outer one. A throwing fn still saves what it changed:
// the model already holds it, and an unsaved model is the stale-entry bug again.
let _batchDepth = 0, _batchSave = false, _batchRender = false;
function batch(fn) {
    _batchDepth++;
    try { return fn(); }
    finally {
        if (--_batchDepth === 0) {
            const wantSave = _batchSave, wantRender = _batchRender;
            _batchSave = false; _batchRender = false;
            if (wantSave) save();
            if (wantRender) renderCanvasOnly();
        }
    }
}
// renderCanvasOnly() (js/ui.js) asks this first: true means "noted, later".
function holdRender() {
    if (!_batchDepth) return false;
    _batchRender = true;
    return true;
}

// ---- Typing: one field edit, one undo step ----
// Text fields change the model on every keystroke, so the canvas label follows
// as you type, but an undo step per keystroke spent 16 of the 100 steps on one
// address and one gateway. saveTyping() records nothing yet: the step is taken
// when the field is left (change or focusout, wherever it is), after
// TYPING_IDLE_MS without a keystroke, or by the next save() — whichever comes
// first. _typingJson is the document as of the last keystroke, kept so a save
// for some other edit can file the typing as the step before its own.
const TYPING_IDLE_MS = 500;
let _typingTimer = 0, _typingJson = null;
// held: the field's keystrokes pass through values nobody meant (the port
// prefix: "Port " on the way to "Port 0/"), so a pause does not take the step;
// leaving the field (or the next save) does. Without it a slow typist's
// half-typed scheme was an undo step, and Undo put it back.
function saveTyping(held) {
    ++_docSeq;
    if (_borrowedCanvas) return;
    // A read-only document is put back at once, not half a second later.
    if (state.readOnly || _batchDepth) { save(); return; }
    assertNoLookupPass('saveTyping');
    try { _typingJson = JSON.stringify(serializeDoc()); } catch (err) { _typingJson = null; }
    // The entry follows the keystrokes (under the budget, see queueLiveDoc):
    // only the undo step waits. Holding the entry back too lost the last half
    // second of typing to a Back pressed straight from the field.
    if (_typingJson !== null) { queueLiveDoc(_typingJson); noteDocChanged(_typingJson); }
    clearTimeout(_typingTimer);
    // Held, the pending step is _typingJson alone (commitTyping takes it);
    // a document that would not serialise has no step to hold, so it keeps
    // the timer and save() takes one from the model.
    _typingTimer = held === true && _typingJson !== null ? 0 : setTimeout(commitTyping, TYPING_IDLE_MS);
    updateUndoButtons();
}
function cancelTyping() {
    const had = _typingJson !== null;
    clearTimeout(_typingTimer); _typingTimer = 0; _typingJson = null;
    if (had) updateUndoButtons();
}
function commitTyping() {
    if (!_typingTimer && _typingJson === null) return;
    // The binder report has the canvas on loan: try again once it is back.
    if (_borrowedCanvas) { clearTimeout(_typingTimer); _typingTimer = setTimeout(commitTyping, TYPING_IDLE_MS); return; }
    cancelTyping();
    save();
}
// Everything held back, written now: the page is going away or out of sight,
// or something is about to read the live document. The autosave too: a kept
// network's card is the copy that outlives the tab.
// A library write still in flight may not outlive the page, so its cards are
// journalled where the next visit will find them (js/library.js).
// A click no longer saves (mapPointerUp), so an edit that changed the model
// and never called save() would be in memory only: the one serialize here,
// per unload rather than per click, files it. The typed redraw, if one is
// waiting, goes last: pixels never hold up the writes on a page being killed.
function flushPendingSaves() {
    commitTyping();
    if (_present !== null && !state.readOnly && !_borrowedCanvas && !_batchDepth) {
        const json = JSON.stringify(serializeDoc());
        // A drag still under the finger, or a move waiting on the pair
        // question (offerGroupFromPair, js/groupmap.js), files its own one
        // step later: the entry and the card take it now, the undo stack not.
        if (json !== _present) {
            if (isDraggingNode || _gmPairAsked) { queueLiveDoc(json); noteDocChanged(json); }
            else save();
        }
    }
    flushLiveDoc(); flushAutosave(); journalUnsettledCards();
    flushTypedRender();
}
// The history entry has changed under us (popstate): what was pending belongs
// to the entry that was left, and is parked for it (see parkLiveDoc). The
// typing's undo step goes with the document it was typed into; the keystrokes
// themselves are in the parked write. Its pending redraw too (the load redraws).
function parkPendingSaves() { cancelTyping(); cancelTypedRender(); parkLiveDoc(); }
// Leaving any field is the end of its edit. Capture, so the step is taken
// before the field's own change handler (a checkbox, a select) saves its own.
// And the map is drawn as the field left it: the typing's redraw may be waiting.
document.addEventListener('focusout', () => { commitTyping(); flushTypedRender(); }, true);
document.addEventListener('change', commitTyping, true);
// beforeunload is the one a reload keeps: measured in Chromium, a replaceState
// made in beforeunload is in the entry the reload finds, and one made in
// pagehide or visibilitychange is not — the entry is already taken by then.
// pagehide stays for the engines and the bfcache paths that skip
// beforeunload, and visibilitychange covers a mobile browser killing a
// backgrounded tab: the write happens while the page is still alive, so it
// is there when the tab is brought back. No returnValue: this never asks
// "leave site?".
window.addEventListener('beforeunload', flushPendingSaves);
window.addEventListener('pagehide', flushPendingSaves);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPendingSaves(); });

// ---- Undo / redo ----
// The document is exactly {nodes, links}, and save() already reserializes it
// after every mutation — while camera pans and selection clicks never reach
// save(). So history rides that chokepoint: we hold the last committed snapshot
// (_present, a JSON string) plus a stack of prior ones and a stack of undone
// ones. A save() whose JSON equals _present is a no-op (e.g. a redundant save)
// and does not push a duplicate step; a save() that differs forks the timeline,
// discarding any redo future.
const UNDO_LIMIT = 100;
let _present = null;
let _undoStack = [];
let _redoStack = [];

// Call once the initial document is on screen: makes the loaded state the floor
// of the timeline without itself being an undoable step. json: the document
// as its caller has just serialized it (replaceDocument), so it is not done twice.
function initHistory(json) {
    cancelTyping();   // a half-typed edit is not a step below the floor
    _present = typeof json === 'string' ? json : JSON.stringify(serializeDoc());
    _undoStack = []; _redoStack = [];
    updateUndoButtons();
}

function recordHistory(json) {
    if (_present === null) { _present = json; updateUndoButtons(); return; }
    if (json === _present) return;                     // nothing about the document changed
    _undoStack.push(_present);
    if (_undoStack.length > UNDO_LIMIT) _undoStack.shift();
    _present = json;
    _redoStack = [];                                   // a fresh edit invalidates the redo future
    updateUndoButtons();
}

// Rebuild the canvas from a snapshot without touching the history stacks — undo
// and redo move _present themselves. An armed link is disarmed, as load() does.
// The selection is kept where it can be (plan 3.1): what is still in the
// snapshot stays selected, what the step took away is dropped
// (pruneSelection, js/ui.js), and the rail is redrawn on the snapshot's
// objects — the old ones are gone, and an editor bound to them would edit
// nothing.
//
// An undo snapshot is serializeDoc() output, so it is always at DOC_VERSION:
// loadDocState() only normalizes it. Undo used to re-run auto-bind and the
// wlan0 rename on every step. And serializeDoc(loadDocState(snapshot)) is
// the snapshot again, so the entry and the card are given the snapshot
// itself; the suites (window.TOPO_CHECKS) re-serialize to hold that true,
// as a drift would file a spurious step on the next save.
function applyDoc(json) {
    state.linkSourceId = null;
    loadDocState(JSON.parse(json));
    pruneHostFolds();   // the step took a host's last guest away: no fold left on it
    pruneSelection();
    if (window.TOPO_CHECKS && JSON.stringify(serializeDoc()) !== json) throw new Error('an undo snapshot does not reload as itself');
    // Queued like any edit: a held Ctrl+Z repeats thirty times a second.
    const now = json;
    queueLiveDoc(now);
    noteDocChanged(now);   // an undo is a change to the card as much as an edit is
    updateOsDatalist();
    cancelTypedRender();   // the step's drawing below is the newer one
    batch(() => { renderSelection(); renderCanvasOnly(); });   // drawn once
    updateUndoButtons();
    // The Expected life by type dialog, if open, shows the step's values.
    if (typeof refreshLifeDialog === 'function') refreshLifeDialog();
    // The bill's dialog likewise (energy use, v23): undo can take the bill away.
    if (typeof refreshBillDialog === 'function') refreshBillDialog();
    // So do the address lists and the security zones: their controls hold
    // the records the step has just replaced.
    if (window.TopoLists && !document.getElementById('listsDialog').hidden) TopoLists.render();
    if (window.TopoZones) TopoZones.render();
}

// A field still being typed into is the newest step, so it is filed first
// and is what the undo takes back.
function undo() {
    commitTyping();
    if (!_undoStack.length) { flushTypedRender(); return; }
    _redoStack.push(_present);
    _present = _undoStack.pop();
    mapMotion(() => applyDoc(_present));   // what the step changed on the map is played back
}
function redo() {
    commitTyping();   // which, being an edit, forks the timeline: nothing to redo after it
    if (!_redoStack.length) { flushTypedRender(); return; }
    _undoStack.push(_present);
    _present = _redoStack.pop();
    mapMotion(() => applyDoc(_present));
}

function updateUndoButtons() {
    const u = document.getElementById('undoBtn'), r = document.getElementById('redoBtn');
    // Typing not yet filed is a step all the same: the button must not read
    // "Nothing to undo" over a field that has just been changed.
    const steps = _undoStack.length + (_typingJson !== null ? 1 : 0);
    if (u) { u.disabled = !steps; u.title = steps ? t('Undo ({n}) — Ctrl+Z', { n: steps }) : t('Nothing to undo'); }
    // and it is a fresh edit, which ends the redo future the moment it is filed.
    const redos = _typingJson !== null ? 0 : _redoStack.length;
    if (r) { r.disabled = !redos; r.title = redos ? t('Redo ({n}) — Ctrl+Shift+Z', { n: redos }) : t('Nothing to redo'); }
}

// Every field is read through NODE_FIELDS (js/model.js): coerced to its
// kind, defaulted, and anything the table does not name is dropped. The legacy
// shapes (`ips`, an AP with no radio) are converted in normalizeNodeInterfaces,
// and normalizeSiteRef — the "only a cloud stands for another site" rule —
// lives beside the table it serves.
function normalizeLoadedNode(node) {
    return readFields(NODE_FIELDS, node && typeof node === 'object' ? node : {});
}

// Links from older diagrams carry no interface refs; keep them optional here and
// let autoBindLinks() fill them in once every node is loaded.
function normalizeLoadedLink(link) {
    return readFields(LINK_FIELDS, link && typeof link === 'object' ? link : {});
}

function normalizeLoadedAnnotation(a) {
    // dangling targets (deleted nodes) are skipped at render time, not here —
    // load order aside, that also self-heals docs edited by older builds.
    return { id: a.id || nextId('t'), x: Number.isFinite(a.x) ? a.x : 200, y: Number.isFinite(a.y) ? a.y : 200, text: typeof a.text === 'string' ? a.text : '', style: a.style === 'note' ? 'note' : 'plain', size: Number.isFinite(a.size) ? Math.min(36, Math.max(10, a.size)) : 12, targets: Array.isArray(a.targets) ? a.targets.filter((t) => typeof t === 'string') : [] };
}
// ---- Reading a document into state ----
// The one place a stored document becomes state.nodes / links / annotations /
// report: replaceDocument() below, undo (applyDoc), and the borrowed reads in
// withDoc() and withDocRendered(). Migrates first (a no-op at DOC_VERSION,
// js/model.js), then normalizes. Every list is checked for being a list, so a
// bare { nodes } file can no longer leave the previous document's cables in
// place. Returns { newer } for a document this build may not re-save.
function loadDocState(doc) {
    ++_docSeq;
    const { doc: d, newer } = migrateDoc(doc);
    const list = (v) => (Array.isArray(v) ? v : []);
    // Two devices or two cables under one id (a merged or hand-edited file):
    // every lookup finds the first, so the second could never be cabled or
    // selected. The later one gets an id of its own, as a subnet does
    // (normalizeNetworks); the cables naming the id stay with the first.
    state.nodes = keepIdsUnique(list(d.nodes).map(normalizeLoadedNode), 'n');
    state.links = keepIdsUnique(list(d.links).map(normalizeLoadedLink), 'l').filter((l) => getNode(l.source) && getNode(l.target));
    state.networks = normalizeNetworks(d.networks);
    // Groups after the devices: a device's group must be one of them.
    state.groups = normalizeGroups(d.groups);
    normalizeGroupRefs(state.nodes, state.groups);
    // The Wi-Fi networks after the subnets they name, and every reference
    // to them (a link's SSID, a radio band's list) checked against them.
    state.wifi = normalizeWifi(d.wifi);
    normalizeWifiRefs(state.nodes, state.links, state.networks, state.wifi);
    // And after both: a VM's host must be a device here it may run on, and
    // its group is its host's (js/model.js "Hosts").
    repairHosts(state.nodes);
    // The providers, and every device, cable and group naming one.
    state.providers = normalizeProviders(d.providers);
    normalizeProviderRefs(state.nodes, state.links, state.groups, state.providers);
    // The watched addresses (v20) after the devices, groups and providers they name.
    state.watch = normalizeWatch(d.watch, { nodes: state.nodes, groups: state.groups, providers: state.providers });
    // The address lists (v21): they name addresses, not records, so nothing to resolve.
    state.lists = normalizeLists(d.lists);
    // The security zones (v22) after the devices whose interfaces they hold.
    state.zones = normalizeZones(d.zones, state.nodes);
    state.accepted = normalizeAccepted(d.accepted);
    state.pinned = normalizePinned(d.pinned);
    // After the devices and cables they name: an id the file does not hold
    // goes, and an IP or MAC conflict accepted before conflicts had a scope
    // is given its address (js/diagnostics.js scopeLegacyConflicts).
    pruneFindingNotes();
    state.accepted = scopeLegacyConflicts(state.accepted);
    state.pinned = scopeLegacyConflicts(state.pinned);
    state.expectedLife = normalizeExpectedLife(d.expectedLife);
    // The custom columns, and every device's values checked against them.
    state.columns = normalizeCustomColumns(d.columns);
    normalizeCustomRefs(state.nodes, state.columns);
    state.tableView = normalizeTableView(d.tableView);
    // The saved searches after the columns: a custom column's key in one
    // names a column the document still has.
    state.searches = normalizeSearches(d.searches);
    normalizeSearchRefs(state.searches, state.columns);
    // A note too: deleting the second of two notes under one id deleted both,
    // and the second could never be edited.
    state.annotations = keepIdsUnique(list(d.annotations).filter((a) => a && typeof a === 'object').map(normalizeLoadedAnnotation), 't');
    // Left exactly as stored. normalizeReportMeta() defaults the date to today,
    // so normalising here would give every untouched diagram a report header to
    // serialize. Assigned unconditionally, including to null: leaving it alone
    // once put the previous document's client name on a shared link.
    state.report = d.report && typeof d.report === 'object' ? cloneData(d.report) : null;
    // The network log, as every other list: assigned always, so a document
    // without one never keeps the previous document's.
    state.log = normalizeLog(d.log);
    // The problem reports (v18), after the devices, groups and providers
    // they name: a reference to one the document lacks is dropped.
    state.incidents = normalizeIncidents(d.incidents, { nodes: state.nodes, groups: state.groups, providers: state.providers, watch: state.watch });
    // The last electricity bill (v23), or none: assigned always, as the log.
    state.bill = asBill(d.bill) || null;
    return { newer };
}

// ---- Borrowing the document state ----
// canonicalDoc() and withDoc() (js/library.js) and withDocRendered()
// (js/report.js) read another document through loadDocState() and put the
// open one back after. Every key loadDocState() writes is held here, in one
// list: a key one of them forgot (the log was the risk) would leave the
// borrowed document's in the open one, and the next save would write it
// into the open card.
const DOC_STATE_KEYS = ['nodes', 'links', 'networks', 'groups', 'wifi', 'providers', 'watch', 'lists', 'zones', 'accepted', 'pinned', 'expectedLife', 'columns', 'tableView', 'searches', 'annotations', 'report', 'log', 'incidents', 'bill'];
function holdDocState() {
    const held = {};
    DOC_STATE_KEYS.forEach((k) => { held[k] = state[k]; });
    return held;
}
function restoreDocState(held) {
    DOC_STATE_KEYS.forEach((k) => { state[k] = held[k]; });
}

const EMPTY_DOC = Object.freeze({ nodes: [], links: [] });

// ---- The one way to replace the document ----
// Opening a link, a file, a card, a template or the example, starting a new
// network, building one with the wizard, restoring a reload: each used to swap
// the document by hand and each reset a different part of the rest. Clear kept
// the saved-network card (so Save overwrote that card with an empty canvas),
// the text notes, the report header and the whole undo history; a { nodes }
// file without `links` half-swapped. Now every path comes here, and the order
// is fixed: migrate and normalize, drop the selection, write the live
// document, start a fresh undo timeline, render.
//
//   libraryId  the saved network this document is (null: none — Save asks
//              for a name rather than overwrite a card with another network).
//   origin     where it came from. 'default' is the boot demo, which is not
//              written to the history entry: until it is edited it is not a
//              document, and a reload of a bare visit must still find the
//              landing. 'live' is a reload or Back/Forward, which keeps the
//              undo timeline when the document it finds is the one on screen.
//   push       a new history entry rather than replacing this one, so Back
//              returns to where the visitor was (a binder shelf).
//   fit        false to leave the camera alone.
//   claim      keep it: it becomes a card with its first change (New network,
//              the wizard, a file). Under libraryId when given, else the id
//              the document carries, else a new one.
//   docId, docUpdated
//              the identity of a document that is not kept (a reload, a guest
//              site); otherwise read from the card, or from the document as
//              it travelled (docIdentity in js/library.js).
//   docRev, docRevHash, docBase, docPrior
//              the same for its revision (js/revisions.js): a guest site's
//              (kept beside its doc, not in it) or a reload's. docRevHash
//              given means the content may have changed since that rev.
function replaceDocument(doc, opts = {}) {
    const origin = opts.origin || 'file';
    // The network going away keeps its last edits: a kept one's pending
    // autosave goes into its card before anything is swapped. The model
    // already holds any half-typed field, so this has it too.
    flushAutosave();
    // A field still being typed into belongs to the document going away. Into
    // a new entry, the old entry keeps it (writeLiveDoc flushes before it
    // pushes); replacing this entry, it has nowhere to go.
    if (opts.push) commitTyping(); else cancelTyping();
    cancelTypedRender();   // the old document's pending pixels: drawn below, from the new one
    const raw = doc && typeof doc === 'object' ? doc : EMPTY_DOC;
    state.selection = new Set(); state.linkSourceId = null;
    const { newer } = loadDocState(raw);
    // A template is a starting point, never the network it was saved from, so
    // it brings no identity with it, no log and no problem reports: a network
    // started from it has not had its merges, nor its problems.
    if (origin === 'template') { state.log = []; state.incidents = []; }
    const ident = origin === 'template' ? { id: null, updated: 0, rev: null, base: null, prior: [] } : docIdentity(raw);
    let lib = opts.libraryId || null;
    if (!lib && opts.claim && !newer) lib = ident.id || mintLibraryId();
    state.libraryId = lib;
    state.docId = lib || opts.docId || ident.id || null;
    groupViewDocChanged();   // its own collapsed groups: a view, kept per document (js/groupmap.js)
    const card = lib ? libraryEntry(lib) : null;
    state.docUpdated = card ? card.updated || 0 : (Number.isFinite(opts.docUpdated) ? opts.docUpdated : ident.updated);
    // Kept exactly as it arrived, so an export or a share of it loses nothing
    // this build did not understand.
    // `loaded` is this build's reading of it, taken before anything can touch
    // the model, so save() can tell an edit from a call that changed nothing.
    state.readOnly = newer ? { doc: cloneData(raw), loaded: JSON.stringify(serializeDoc()) } : null;
    select(null, null); updateOsDatalist();
    // Serialized once, for the card, the timeline and the entry; a read-only
    // document's entry is as it arrived (liveJsonNow's branch).
    const now = JSON.stringify(serializeDoc());
    // Its revision (js/revisions.js): a card's own, or what it carried. A
    // copy arriving with a revision is held in this tab under it (never
    // stored unless it is kept), so keeping it later keeps that revision too.
    setDocRevision(card, ident, opts, now, newer, origin);
    const json = state.readOnly ? JSON.stringify(state.readOnly.doc) : now;
    noteDocLoaded(now, origin === 'live' ? (opts.shownAs || 'live') : origin);
    if (origin !== 'default') writeLiveDoc(json, !!opts.push);
    if (!(origin === 'live' && now === _present)) initHistory(now);
    renderReadOnly();
    renderDocBar();
    mapPopReset();   // a network arriving is played whole, below
    renderCanvasOnly();
    if (opts.fit !== false) fitToView(null, { initial: true });
    mapMotionArrive();   // the network pops in (js/motion.js); only the picture
    if (window.TOPO_CHECKS && JSON.stringify(serializeDoc()) !== now) throw new Error('replaceDocument: the document changed while it was opened');
    // A copy with a problem report arriving, or the page's own network back
    // while this tab was in provider mode for it (js/providermode.js).
    if (typeof providerDocLoaded === 'function') providerDocLoaded(origin);
    // A card on a Topo server: a viewer's opens read-only, a provider's knows
    // which provider they are (js/serversync.js). Nothing without a server.
    if (typeof serverDocLoaded === 'function') serverDocLoaded(origin);
}

// The blank canvas a dismissed landing leaves is a network started here, so it
// is kept like New network's: its first device makes it a card.
function claimEmptyDocument() {
    if (state.libraryId || state.readOnly || docHasContent()) return;
    state.libraryId = state.docId = mintLibraryId();
    state.docUpdated = 0;
    noteDocLoaded(JSON.stringify(serializeDoc()), 'new');
}

// ---- The document as it leaves the tab ----
// A build file or a link carries the document's identity: its id (the card's,
// when kept) and when it last changed. Bringing it back is then recognised as
// the same network (applyImportedDoc, keepThisNetwork), where it used to
// become a second card. Written here and not by serializeDoc(), because an
// identity is not an edit: in serializeDoc() it would be an undo step and a
// history write of its own. `v` stays first.
// Called only where the copy leaves (a back-up, a link): it stamps the
// revision (js/revisions.js stampOpenDoc), a new one when the content
// changed since the last copy that left, and keeps the content under it,
// so the copy coming back finds what it was. `why`: 'export' or 'link'.
function identifiedDoc(doc, why = 'export') {
    const { id, updated } = docIdentityHead();
    const { v, ...rest } = doc;
    return Object.assign({ v, id, updated }, revisionFields(stampOpenDoc(doc, why)), rest);
}
// The open network's id and updated as a copy of it carries them (a part of
// it too, js/providerpart.js, which takes no revision of the whole).
function docIdentityHead() {
    if (!state.docId) state.docId = mintLibraryId();   // so the next export or link is the same network
    const kept = isKept() && flushAutosave() ? libraryEntry(state.libraryId) : null;
    return { id: state.docId, updated: (kept && kept.updated) || state.docUpdated || Date.now() };
}

// What a download of this network is called (topoFileStem, js/report.js):
// topo_<organization>_<site>_<local date>[_<kind>]. The organization is the
// report header's client; the site is the card's name if it is kept, the
// report's site if one was typed. Fixed names ("network-build.json") filled
// a downloads folder with copies nobody could tell apart.
function docDisplayName() {
    const card = state.libraryId ? libraryEntry(state.libraryId) : null;
    const site = state.report && typeof state.report.site === 'string' ? state.report.site.trim() : '';
    return (card && card.name) || site || '';
}
const docOrganization = () => (state.report && typeof state.report.client === 'string' ? state.report.client.trim() : '');
const docFileStem = (kind = '') => topoFileStem({ org: docOrganization(), site: docDisplayName(), date: todayISO(), kind });

// ---- Read-only: a document from a newer Topo ----
// What the build file writes for the open document: the document as it
// arrived when it is read-only, otherwise the serializer's. Only the build
// file takes this. The share link, a saved card and a saved template refuse a
// read-only document instead (share.js, keepThisNetwork and saveAsTemplate in library.js): the
// serializer's allowlist is what keeps hand-edited keys out of a URL and out of
// storage that a binder or a binder link later copies, and anyone can make a
// document "newer" by typing v: 99 into it. Passing it through would turn that
// one number into a way past the allowlist. A file download is the visitor's
// own copy of what they opened, which is the "exported as is" the banner
// promises. The history entry keeps it raw as well (replaceDocument), but that
// is per-tab session state, never a URL.
function outgoingDoc() { return state.readOnly ? cloneData(state.readOnly.doc) : serializeDoc(); }

// True (and says why) when the open document may not be edited.
// One bar menu open at a time (D467): carino-ui.js stops a menu button's
// click from reaching the page, so the menu already open would stay open
// beside the new one. Caught on the way down, before that.
document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('.cs-menu > [aria-haspopup]');
    if (!btn) return;
    document.querySelectorAll('.cs-menu').forEach((m) => {
        if (m.contains(btn)) return;
        const panel = m.querySelector('.cs-menu-panel'), other = m.querySelector('[aria-haspopup]');
        if (panel && !panel.hidden) { panel.hidden = true; if (other) other.setAttribute('aria-expanded', 'false'); }
    });
}, true);

function readOnlyRefuses() {
    if (!state.readOnly) return false;
    showToast(state.readOnly.viewer ? t('You can look at this network but not change it: you are a viewer on the server.')
        : t('This network is read-only: it was made by a newer version of Topo.'));
    return true;
}

let _reverting = false;
function revertReadOnlyEdit() {
    if (_reverting) return;
    _reverting = true;
    try {
        // Keep what the visitor was looking at when it is still there after
        // the reload: being read-only is about not writing, not about losing
        // your place.
        loadDocState(state.readOnly.doc);
        state.linkSourceId = null;
        pruneSelection(); renderSelection(); renderCanvasOnly();
        readOnlyRefuses();
    } finally { _reverting = false; }
}

// The banner, and the panels that only edit: `inert` takes them out of reach
// of the pointer and the keyboard while leaving them on screen to read.
function renderReadOnly() {
    const on = !!state.readOnly;
    document.body.classList.toggle('doc-readonly', on);
    const banner = document.getElementById('readOnlyBanner');
    if (banner) banner.classList.toggle('hidden', !on);
    // A viewer on a Topo server (js/serversync.js) is told why, not "a newer version".
    const viewer = !!(on && state.readOnly.viewer);
    const why = document.getElementById('readOnlyWhy'), whyViewer = document.getElementById('readOnlyViewer');
    if (why) why.hidden = viewer;
    if (whyViewer) whyViewer.hidden = !viewer;
    // The Subnets tab's networks are document too; its "Subnet zones" switch
    // is a view setting and stays usable. The Groups tab's groups too.
    ['tabPanel-nodes', 'tabPanel-blocks', 'cfgPanel-config', 'networkList', 'undeclaredBox', 'addNetworkBtn', 'groupList', 'addGroupBtn'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.inert = on;
    });
    ['tidyBtn', 'tidyMenuBtn'].forEach((id) => { const el = document.getElementById(id); if (el) el.disabled = on; });
}

// A one-line notice that goes away on its own (carino-ui.css's .toast).
let _toastTimer = null;
function showToast(text, kind = 'warn') {
    const el = document.getElementById('topoToast');
    if (!el) return;
    el.textContent = text;
    el.className = `toast ${kind} show`;
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

// Async so it can decompress a shared "~" link, but the legacy path evaluates no
// await — an async function runs synchronously until its first awaited expression
// — so load() with a legacy hash still completes in one tick, and callers that do
// `save(); load();` keep working without change.
async function load() {
    // Every node about to be replaced, so any id still held is about to dangle.
    // popstate reaches here without a reload — paste a shared URL while link mode
    // is armed and the next canvas click looked up a node that no longer exists.
    state.selection = new Set(); state.linkSourceId = null;
    const hash = window.location.hash.substring(1);
    // The default document follows the profile only on an explicit profile
    // entry ('#imagenology' opens onto an imaging network); a plain visit
    // always gets the Smart Home demo.
    const loadDefaultDoc = (profileTemplate) => {
        const prof = PROFILES[state.settings.profile];
        const key = (profileTemplate && prof && prof.template) || 'house';
        replaceDocument(templatesData[key] || templatesData.house, { origin: 'default' });
    };
    // Entry triggers in the hash — the hash otherwise carries the shared
    // diagram, so these are consumed (the profile itself persists in
    // settings): '#simple' / '#imagenology' open that profile's reduced view,
    // '#advanced' the full view, '#setup' the Add devices intake directly
    // ('#setup-<profile>' also sets that home profile first). On a fresh boot
    // fall through to the profile's default template; mid-session (typed over
    // an open diagram) keep the canvas and let save() put it back in the entry.
    // '#provider' names a mode, not a way in: provider mode comes back on
    // its own with the page's network (js/providermode.js). Typed, it is
    // consumed and the visit goes on as if it were not there.
    if (hash === 'provider') { window.history.replaceState(window.history.state, '', cleanUrl()); return load(); }
    // A Topo server's sign-in link or invitation ('#signin=', '#invite=',
    // js/server.js): taken off the URL here and handled once the server
    // client is open. Only on a page a Topo server served; anywhere else this
    // is false and the fragment goes on as it always did.
    if (typeof serverHashToken === 'function' && serverHashToken(hash)) { window.history.replaceState(null, '', cleanUrl()); return load(); }
    let wizard = false, trigger = hash;
    if (hash === 'setup') { wizard = true; trigger = state.settings.profile; }
    else if (hash.startsWith('setup-') && PROFILES[hash.slice(6)]) { wizard = true; trigger = hash.slice(6); }
    if (PROFILES[trigger] || trigger === 'advanced') {
        if (PROFILES[trigger]) { state.settings.profile = trigger; state.settings.advanced = false; }
        else state.settings.advanced = true;
        saveSettings(); applyProfile();
        if (state.nodes.length) { save(); }
        else {
            window.history.replaceState(null, '', cleanUrl());
            loadDefaultDoc(true);
        }
        // Only this entry lands the built network in the simple view: it is
        // the intake link handed to someone who is not technical.
        if (wizard) openAddDevices({ mode: 'new', simpleAfter: true });
        return;
    }
    // A printed asset label's QR code ('#asset/<tag>', js/assets.js): find the
    // device in this browser's networks, open that one and select it. Not a
    // document, so it never reaches the document branch below (which would
    // read the tag as a damaged link).
    const assetTag = assetTagOfHash(hash);
    if (assetTag !== null) { await openAssetLink(assetTag); return; }
    // A binder link: many networks, and not a document at all. It opens the
    // landing with them on a guest shelf and touches neither the canvas nor
    // this browser's library — see openBinderLink(). Placed ahead of the
    // document branch because that branch would atob() this, throw, and call
    // a good link damaged. The payload
    // leaves the URL once it is on the shelf; the shelf is what a reload finds.
    if (isBinderFragment(hash)) {
        await openBinderLink(hash);
        window.history.replaceState(null, '', cleanUrl());
        return;
    }
    // A sealed link: ask for the passphrase in the page (never prompt(): boot
    // awaits this, and a native modal would freeze a blank page), then route
    // what comes out exactly as the plain link would have been routed.
    if (isSealedFragment(hash)) { await openSealedLink(hash); return; }

    // No fragment, but this history entry holds the open document: a reload,
    // or Back/Forward onto a network. The card it belonged to comes back with it.
    const live = !hash && liveEntry();
    if (live) {
        if (landingIsOpen()) landingHandledDocument();
        replaceDocument(parseDocJson(live[LIVE_STATE_KEY]) || templatesData.house,
            { libraryId: live.lib || null, origin: 'live', docId: live.did || null, docUpdated: Number.isFinite(live.upd) ? live.upd : 0,
              docRev: live.rev || null, docRevHash: live.rh || null, docBase: live.base || null, docPrior: Array.isArray(live.prior) ? live.prior : [],
              shownAs: typeof live.org === 'string' ? live.org : null });
        return;
    }

    // A bare URL is the front door, not a document: the landing offers the
    // networks this browser already holds before anything is drawn. Everything
    // else — a shared hash, a profile trigger, an intake link — arrives with the
    // job already chosen and goes straight to the editor. The demo network is
    // still one click away, as "Open the example". Back onto the landing with a
    // network still on the canvas keeps it: dismissing then means "carry on",
    // not "start empty".
    if (!hash) {
        if (shouldShowLanding()) { openLanding(state.nodes.length === 0); return; }
        loadDefaultDoc(false); return;
    }
    // A hash is a document in its own right — a shared link, a pasted URL, an
    // old link from before the document moved out of the URL. One that does not
    // read as a document says so, rather than pass the demo off as what was sent.
    let json = null;
    try { json = hash[0] === FRAG_SCHEME ? await decodeFragment(hash) : decodeURIComponent(atob(hash)); }
    catch (e) { /* unreadable: openArrivedDocument(null) refuses it, and arrivedUnreadable says so */ }
    if (!openArrivedDocument(json)) arrivedUnreadable(hash);
}

// A document that arrived by link — plain or unsealed. Whatever saved network
// was open, this is not necessarily it, so the association is dropped and Save
// asks for a name rather than quietly overwriting an entry with a different
// network. The profile-trigger branch keeps the canvas it had, so it keeps its
// card too. Then the envelope comes off the URL: the document moves into the
// history entry, and the address bar no longer carries the network.
// -> false, touching nothing, when json is not a document.
function openArrivedDocument(json) {
    // Parsed first: an unreadable link must not drop the card that is open,
    // or pass the demo off as the network that was sent.
    const doc = parseDocJson(json);
    if (!doc) return false;
    // A document arriving by Back/Forward off a binder link would otherwise load
    // underneath a landing page still painted on top of it, with the editor's
    // own controls still suppressed.
    if (landingIsOpen()) landingHandledDocument();
    replaceDocument(doc, { origin: 'link' });
    return true;
}

// A link that did not read as a document (cut short in a chat, mangled by a
// mail client, a sealed link whose contents are not a network). It says so,
// then goes the way a declined sealed link goes: over an open network nothing
// changes, on a fresh boot it is as if the visit had been bare.
function arrivedUnreadable(hash) {
    // A word-like hash (a misspelt #simpel) is no link anyone sent: no message for it.
    if (!(hash && /^[a-z][a-z-]{0,23}$/i.test(hash))) tell(t('This link is damaged. Ask for it to be sent again.'));   // not awaited, like openAssetLink's tell
    if (state.nodes.length) { keepNetworkInEntry(); return; }   // mid-session: the open network stays and takes this entry
    window.history.replaceState(null, '', cleanUrl());
    if (shouldShowLanding()) openLanding(true); else replaceDocument(templatesData.house, { origin: 'default' });
}

// A link pasted over an open network that did not open (damaged, or a
// sealed one declined): the network stays, takes the new history entry, and
// the fragment comes off the address bar. save() does that through the live
// write, but returns before it for a read-only document (one from a newer
// Topo), which would leave the damaged hash in the URL and the entry empty,
// so a reload lost the network. That one is written as it arrived.
function keepNetworkInEntry() {
    if (state.readOnly) writeLiveDoc(liveJsonNow(), false);
    else save();
}

// json -> a document object, or null when it is not one.
function parseDocJson(json) {
    try {
        const parsed = JSON.parse(json);
        return isDocShape(parsed) ? parsed : null;
    } catch (e) { return null; }
}

// Deletes the whole selection, in one transaction and one undo step: every
// selected device with every cable on it (selected or not — a cable cannot
// outlive its end), every selected cable, and any note leader that pointed at
// a deleted device. A note or a leader is only ever selected alone.
//
// A set holding devices a collapsed group folds out of sight (js/groupmap.js)
// is asked about first: what is about to go is not on the map to be seen.
// The answer comes back here with `confirmed`, and the set is the one there
// is then. So is one holding a VM or a container folded into its host: the
// question then says folded, which covers both.
function deleteSelected(opts = {}) {
    if (!state.selection.size || readOnlyRefuses()) return;
    const hiddenCount = opts.confirmed ? 0 : selectedHiddenCount();
    if (hiddenCount) {
        const n = selectedOf('node').length;
        const inHost = selectedFoldedGuestCount() > 0;
        const text = n === 1 ? t(inHost ? 'Delete the selected device? It is folded into its host on the map.' : 'Delete the selected device? It is inside a collapsed group on the map.')
            : inHost ? t(hiddenCount === 1 ? 'Delete the {n} selected devices? One of them is folded out of sight on the map.'
                : 'Delete the {n} selected devices? {m} of them are folded out of sight on the map.', { n, m: hiddenCount })
            : t(hiddenCount === 1 ? 'Delete the {n} selected devices? One of them is inside a collapsed group on the map.'
                : 'Delete the {n} selected devices? {m} of them are inside a collapsed group on the map.', { n, m: hiddenCount });
        askConfirm(text, { ok: t('Delete'), danger: true }).then((ok) => { if (ok) deleteSelected({ confirmed: true }); });
        return;
    }
    const one = soleSelected(state.selection);
    const dropTargets = (gone) => state.annotations.forEach((a) => { if (a.targets && a.targets.length) a.targets = a.targets.filter((t) => !gone.has(t)); });
    batch(() => {
        if (one && one.type === 'annotation') { state.annotations = state.annotations.filter((a) => a.id !== one.id); dropTargets(new Set([one.id])); }
        else if (one && one.type === 'notelink') { removeNoteLink(one.id); }
        else {
            const nodes = new Set(selectedOf('node')), links = new Set(selectedOf('link'));
            state.nodes = state.nodes.filter((n) => !nodes.has(n.id));
            state.links = state.links.filter((l) => !links.has(l.id) && !nodes.has(l.source) && !nodes.has(l.target));
            dropTargets(nodes);
            // The accepts and pins leave them in the save() below, in this
            // same step (pruneFindingNotes, js/diagnostics.js).
        }
        select(null, null); save();
        renderCanvasOnly();
    });
}

// ---- The selection box ----
// Shift-drag on the empty canvas draws a box; every device whose centre is in
// it joins the selection when the button comes up. Devices only: a box drawn
// round a rack is a set of devices, and a set with its cables in it would be
// a mixed one, which offers nothing but Delete (renderSelection, js/ui.js).
// The box adds to what is selected, as Shift does everywhere; a press that
// barely moved selects nothing and keeps the set. Plain drag still pans.
let _marquee = null;   // { x0, y0, x1, y1, el } in workspace coordinates
const MARQUEE_MIN = 4;
function startMarquee(event) {
    const pt = getWorkspacePoint(event.clientX, event.clientY);
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    el.setAttribute('id', 'selectionBox'); el.setAttribute('class', 'selection-box');
    document.getElementById('workspace').appendChild(el);
    _marquee = { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y, el };
    drawMarquee();
}
function marqueeBox() {
    const m = _marquee;
    return { x: Math.min(m.x0, m.x1), y: Math.min(m.y0, m.y1), w: Math.abs(m.x1 - m.x0), h: Math.abs(m.y1 - m.y0) };
}
function drawMarquee() {
    const b = marqueeBox();
    _marquee.el.setAttribute('x', b.x); _marquee.el.setAttribute('y', b.y);
    _marquee.el.setAttribute('width', b.w); _marquee.el.setAttribute('height', b.h);
    // the stroke stays one screen pixel wide at any zoom
    _marquee.el.setAttribute('stroke-width', String(1 / state.camera.zoom));
}
function endMarquee() {
    const m = _marquee; _marquee = null;
    m.el.remove();
    const b = { x: Math.min(m.x0, m.x1), y: Math.min(m.y0, m.y1), w: Math.abs(m.x1 - m.x0), h: Math.abs(m.y1 - m.y0) };
    if (Math.max(b.w, b.h) * state.camera.zoom < MARQUEE_MIN) return;
    const inside = state.nodes.filter((n) => n.x >= b.x && n.x <= b.x + b.w && n.y >= b.y && n.y <= b.y + b.h);
    if (!inside.length) return;
    selectEntries([...state.selection, ...inside.map((n) => ({ type: 'node', id: n.id }))]);
}

window.addEventListener('mousedown', (event) => {
    if (event.target.id === 'networkCanvas' && (event.button === 1 || event.button === 0)) {
        if (event.button === 0 && event.shiftKey && !state.linkSourceId) { event.preventDefault(); startMarquee(event); return; }
        isDraggingCanvas = true; lastMouse = { x: event.clientX, y: event.clientY };
        // Ctrl/Cmd, like Shift, means "add to the selection", so a modified
        // press on empty canvas keeps the set rather than clearing it. With
        // nothing selected or armed there is nothing to clear, and a pan
        // draws nothing but the camera.
        // While a trace runs from the selected device, the press waits for its
        // release (mapPointerUp): a pan keeps the device and its trace, only
        // a click that did not move lets them go.
        _panPress = null;
        // Select more (a phone's, js/ui.js): a tap on empty map keeps the set
        // and only drops link mode, if it was armed.
        // A click on empty map clears "Does A reach B?" too (D382).
        if (event.button === 0 && window.TopoTraceTarget) TopoTraceTarget.clear();
        if (event.button === 0 && selectMoreOn()) {
            if (state.linkSourceId) { state.linkSourceId = null; renderCanvasOnly(); }
        } else if (event.button === 0 && !isDraggingNode && !event.ctrlKey && !event.metaKey && (state.selection.size || state.linkSourceId)) {
            if (tracingSelected() && !state.linkSourceId) _panPress = { x: event.clientX, y: event.clientY, slop: gmSlopOf(event) };
            else select(null, null);
        }
    }
});
// A press on empty map held back while a trace runs (above).
let _panPress = null;
const tracingSelected = () => !!(state.settings.traceMode && state.selectedId && state.selectedType === 'node');

// The drag's move and its release, named so a finger's drag on a device
// (touchPressNode, below) goes through exactly what a mouse's does.
window.addEventListener('mousemove', (event) => mapPointerMove(event));
function mapPointerMove(event) {
    if (isDraggingCanvas && !isDraggingNode) {
        state.camera.x += event.clientX - lastMouse.x; state.camera.y += event.clientY - lastMouse.y;
        lastMouse = { x: event.clientX, y: event.clientY }; applyCamera();
    } else if (_marquee) {
        const pt = getWorkspacePoint(event.clientX, event.clientY);
        _marquee.x1 = pt.x; _marquee.y1 = pt.y; drawMarquee();
    } else if (isDraggingNode && dragGroup.length) {
        // A press on a collapsed group's node is a tap (it expands) until the
        // pointer has travelled a few pixels (js/groupmap.js): nothing moves yet.
        if (foldPressHolds(event)) return;
        // Nor does a plain press until it has travelled past the same margin:
        // a jitter, or a move of no distance at all, snapped an off-grid
        // device to the grid and filed an undo step for a click.
        if (_dragPress && !_dragPress.started) {
            if (Math.hypot(event.clientX - _dragPress.x, event.clientY - _dragPress.y) <= _dragPress.slop) return;
            _dragPress.started = true;
        }
        const pt = getWorkspacePoint(event.clientX, event.clientY);
        // The pressed item snaps to the grid and every other item takes the
        // same step from where it started, so a set moves as one and keeps its
        // shape even when its members sit off the grid (the shipped example
        // does). Snapping each on its own would squeeze or stretch the gaps.
        const lead = dragGroup.find((g) => g.item === draggedNode) || dragGroup[0];
        const stepX = Math.round((pt.x - lead.dx) / GRID_SNAP) * GRID_SNAP - lead.x0;
        const stepY = Math.round((pt.y - lead.dy) / GRID_SNAP) * GRID_SNAP - lead.y0;
        const moved = new Set();
        dragGroup.forEach(({ item, x0, y0 }) => {
            item.x = x0 + stepX;
            item.y = y0 + stepY;
            moved.add(item.id);
            // Direct DOM update (Zero RAM overhead) — annotations drag the same way
            const nodeEl = document.getElementById(`ui-node-${item.id}`) || document.getElementById(`ui-ann-${item.id}`);
            if (nodeEl) nodeEl.setAttribute('transform', `translate(${item.x}, ${item.y})`);
        });

        // In a lookup pass, opened after the moves: a whole site dragged at
        // once (Ctrl+A) reshapes every cable, and each one's fan of parallel
        // cables and its two devices are then index lookups, not scans of the
        // document per cable per mouse move. The pass indexes ids and cables,
        // never positions, so the coordinates just set are what is read.
        withLookupPass(() => {
            state.links.forEach(l => {
                if (moved.has(l.source) || moved.has(l.target)) {
                    const lineEl = document.getElementById(`ui-link-${l.id}`);
                    const geo = lineEl && linkGeometry(l);
                    if (geo) applyLinkGeometry(lineEl, geo);
                }
            });

            // So do the group frames, a collapsed group's node and the cables
            // folded into it (js/groupmap.js): its members have no element of
            // their own to move. A device's drag also lights the group it would
            // be let go into (trackGroupDrop). Both only read, so in the pass too.
            trackGroupDrop(event);
            if (mapOverlayLive()) redrawGroupOverlay();
        });

        // Note leaders follow drags just as fluidly — the dragged thing may be
        // the note itself or a node one of its red lines points at.
        state.annotations.forEach((a) => {
            (a.targets || []).forEach((tid) => {
                if (!moved.has(a.id) && !moved.has(tid)) return;
                const t = noteLinkTarget(tid);
                if (!t) return;
                const geo = noteLinkGeometry(a, t);
                const el = document.getElementById(`ui-annlink-${a.id}-${tid}`);
                const hitEl = document.getElementById(`ui-annlinkhit-${a.id}-${tid}`);
                if (el) applyNoteLinkGeometry(el, geo);
                if (hitEl) applyNoteLinkGeometry(hitEl, geo);
            });
        });
    }
}

window.addEventListener('mouseup', (event) => mapPointerUp(event));
function mapPointerUp(event) {
    isDraggingCanvas = false;
    const pan = _panPress; _panPress = null;
    if (pan && Math.hypot(event.clientX - pan.x, event.clientY - pan.y) <= pan.slop) select(null, null);
    if (_marquee) { endMarquee(); return; }
    // A press on a collapsed group's node that never became a drag was a tap
    // on it: it expands the group, a view (js/groupmap.js). Nothing moved, so
    // there is nothing to save and no undo step.
    const tapped = takeFoldTap(event);
    // Where a device's drag was let go: into a group, or out of one
    // (js/groupmap.js). Taken before anything else so a drag never leaves it armed.
    const drop = takeGroupDrop(event);
    if (tapped) {
        isDraggingNode = false; draggedNode = null; dragGroup = []; dragCollapse = null; _dragPress = null; takeMoreToggle();
        expandFoldTapped(tapped);
        return;
    }
    // A press on one device of a set that moved nothing was a click on it.
    const still = dragGroup.every((g) => g.item.x === g.x0 && g.item.y === g.y0);
    const collapse = dragCollapse && still ? dragCollapse : null;
    dragCollapse = null;
    // Select more: a press that moved nothing was a tap, which adds what it
    // was on to the set or takes it out (armMoreToggle, js/ui.js).
    const moreToggle = takeMoreToggle();
    const toggle = moreToggle && still ? moreToggle : null;
    // Whether the press ever travelled past the tap margin (startDrag, js/ui.js).
    const started = !!(_dragPress && _dragPress.started);
    _dragPress = null;
    if (isDraggingNode) {
        // One save however many moved: a set dragged is one undo step, and
        // so is a drag that also put it in a group or took it out of one.
        const moved = dragGroup.some((g) => g.item.x !== g.x0 || g.item.y !== g.y0);
        isDraggingNode = false; draggedNode = null; dragGroup = [];
        let said = '';
        // Let go on another device: a new group of them is offered, and the
        // move waits for the answer, so the move and the group are filed as
        // one undo step, or the move alone on Cancel (js/groupmap.js).
        // A drop is played (js/motion.js): a VM set beside its host slides
        // there from where it was let go, and the frame it went into eases
        // to its new size and pulses.
        let motion = null;
        if (moved && drop && drop.target && drop.target.pair) offerGroupFromPair(drop);
        else if (moved && drop) { motion = mapMotionStart(); batch(() => { said = applyGroupDrop(drop); save(); }); }
        else if (moved) save();
        else {
            // A click: nothing to save. The press drew it (select), and only
            // a field still being typed into is filed, and drawn as typed.
            commitTyping(); flushTypedRender();
            // Every edit saves itself; one that relied on this release's save
            // (it used to save on every click) is caught here by the suites.
            if (window.TOPO_CHECKS && !(_present === null || state.readOnly || _borrowedCanvas || JSON.stringify(serializeDoc()) === _present)) throw new Error('an edit reached a click unsaved');
        }
        if (said) { refreshGroupViews(true); showToast(said, 'ok'); }
        if (collapse) { select(collapse, 'node'); return; }   // select() redraws
        if (toggle) { toggleEntries(toggle); return; }
        // Render zones/traces only ONCE when mouse is released; a drag that
        // came back to its start still clears its drop cues.
        if (moved || started) renderCanvasOnly();
        if (motion) mapMotionPlay(motion, { pulse: drop.target && drop.target.gid });
    } else if (collapse) select(collapse, 'node');
    else if (toggle) toggleEntries(toggle);
    dragGroup = [];
}

// ---- A finger on the map ----
// A touch screen sends no mouse events for a finger that moves: only a tap
// becomes a mousedown, mouseup and click, after the finger lifts. So a press
// that travels past the tap margin is turned into the mouse's drag here,
// through the same press, move and release as a mouse's. One wrapper serves
// every card a mouse drags: a device (pressNode, js/ui.js, with the same
// drops: into a group, onto a host, onto another device for a new group,
// js/groupmap.js), a collapsed group (pressFold), a frame's tab (pressGroup)
// and a note (pressAnnotation, js/ui.js). The caller says how to press and
// whether what it presses is still in the document when the finger has
// travelled. A finger that lifts without travelling is left alone, and the
// browser's own mouse events tap it as they always have. Those cards take no
// pan or pinch of their own (touch-action, css/app.css), so the browser
// hands every move to the page and the drag can cancel them.
//
// The moves are heard on the element the finger came down on, not on the
// window: the press selects what it is on, which redraws the map and takes
// that element out of the page, and a touch keeps sending its events to where it
// started, which then no longer reaches the window.
let _touchPress = null;
function touchPress(event, press, alive) {
    if (_touchPress || !event.touches || event.touches.length !== 1 || state.linkSourceId || state.readOnly) return;
    const first = event.touches[0];
    const el = event.target;
    const p = { id: first.identifier, x: first.clientX, y: first.clientY, last: null, started: false };
    _touchPress = p;
    // What the mouse's handlers read off an event, from a touch point.
    const as = (x, y) => ({ clientX: x, clientY: y, button: 0, buttons: 1, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false,
        sourceCapabilities: { firesTouchEvents: true }, target: el, stopPropagation() {}, preventDefault() {} });
    const mine = (e) => [...(e.changedTouches || [])].find((x) => x.identifier === p.id);
    const move = (e) => {
        const pt = mine(e);
        if (!pt) return;
        p.last = pt;
        if (!p.started) {
            if (Math.hypot(pt.clientX - p.x, pt.clientY - p.y) <= GM_TAP_SLOP.touch) return;
            if (!alive()) { done(); return; }
            p.started = true;
            press(as(p.x, p.y));
        }
        if (e.cancelable) e.preventDefault();
        mapPointerMove(as(pt.clientX, pt.clientY));
    };
    const end = (e) => {
        const pt = mine(e) || p.last;
        if (!pt && e.type !== 'touchcancel') return;
        done();
        if (!p.started) return;   // a tap: the browser's mouse events select
        if (e.cancelable) e.preventDefault();   // and no click after the drag
        const at = pt || { clientX: p.x, clientY: p.y };
        mapPointerUp(as(at.clientX, at.clientY));
    };
    const done = () => {
        if (_touchPress === p) _touchPress = null;
        el.removeEventListener('touchmove', move);
        el.removeEventListener('touchend', end);
        el.removeEventListener('touchcancel', end);
    };
    p.done = done;
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
}
const touchPressNode = (event, node) => touchPress(event, (ev) => pressNode(ev, node), () => !!getNode(node.id));

// A second finger while a card is being pressed: the gesture is a pinch, not
// a drag. Whatever had moved goes back to where it started, and nothing is
// saved, so no undo step is filed; the drop cues go with it.
function abandonTouchPress() {
    const p = _touchPress;
    if (!p) return;
    if (p.done) p.done();
    _touchPress = null;
    if (!p.started) return;
    dragGroup.forEach(({ item, x0, y0 }) => { item.x = x0; item.y = y0; });
    isDraggingNode = false; draggedNode = null; dragGroup = []; dragCollapse = null; _dragPress = null; takeMoreToggle();
    takeFoldTap(null); takeGroupDrop(null);
    renderCanvasOnly();
}

// ---- The map under one or two fingers ----
// The map itself takes no pan or pinch of the browser's (touch-action none,
// css/app.css), so a gesture on it moves the camera and never zooms the page.
// One finger that has travelled past the tap margin pans, 1:1; two pinch
// about their midpoint and pan with it. A finger on a card that drags
// (touchPress, above) is that card's until a second finger lands, which
// abandons the drag and pinches. A touch that never travels is left alone:
// the browser's own mouse events tap it as they always have (deselect on
// empty map, pick a cable). Once a pan or pinch has happened, its lift is the
// page's, so no tap, click or deselect follows it.
// The maths, pure, on points of #networkCanvas (client minus its corner).
function panCamera(cam, dx, dy) { return { x: cam.x + dx, y: cam.y + dy, zoom: cam.zoom }; }
// a0, b0 the two fingers before, a1, b1 after: the world point under the
// first midpoint ends under the second, and the zoom follows the spread
// within the limits (a camera already outside them is never jumped back in).
function pinchCamera(cam, a0, b0, a1, b1, limits) {
    const lim = limits || mapZoomLimits();
    const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y), d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
    const lo = Math.min(lim.min, cam.zoom), hi = Math.max(lim.max, cam.zoom);
    const z = d0 > 0 && d1 > 0 ? Math.min(hi, Math.max(lo, cam.zoom * d1 / d0)) : cam.zoom;
    const m0x = (a0.x + b0.x) / 2, m0y = (a0.y + b0.y) / 2, m1x = (a1.x + b1.x) / 2, m1y = (a1.y + b1.y) / 2;
    const wx = (m0x - cam.x) / cam.zoom, wy = (m0y - cam.y) / cam.zoom;
    return { x: m1x - wx * z, y: m1y - wy * z, zoom: z };
}

let _mapTouch = null;          // { pts: Map(id -> {x, y, x0, y0}), mode, prev, els, travelled, rect, seen }
let _mapTouchEndAt = -Infinity; // when the last finger left the map (a double-tap's dblclick reads it)
function mapTouchPoints(g) { return [...g.pts.values()]; }
// The canvas's corner is read once per gesture (g.rect, mapTouchStart): read
// on every move, right after applyCamera restyled the map, it forced a style
// pass of the whole map per finger per event.
function mapTouchLocal(pt, r) {
    return { x: pt.x - r.left, y: pt.y - r.top };
}
// Read where every finger of this gesture is now. A touch event lists all the
// fingers on the screen in touches, so one event is enough for both.
function mapTouchUpdate(g, e) {
    const seen = [...(e.touches || [])].concat([...(e.changedTouches || [])]);
    seen.forEach((t) => {
        const p = g.pts.get(t.identifier);
        if (p) { p.x = t.clientX; p.y = t.clientY; }
    });
}
function mapTouchSetCamera(c) {
    state.camera.x = c.x; state.camera.y = c.y; state.camera.zoom = c.zoom;
    applyCamera();
}
// The fingers' positions now, kept as the next move's "before".
const mapTouchSnap = (g) => mapTouchPoints(g).slice(0, 2).map((p) => ({ x: p.x, y: p.y }));
function mapTouchStart(e) {
    const t = e.target;
    if (t && t.closest && t.closest('input, textarea, select, [contenteditable], foreignObject')) return;
    let g = _mapTouch;
    if (!g) g = _mapTouch = { pts: new Map(), mode: 'wait', prev: null, els: new Set(), travelled: false, rect: null, seen: null };
    if (!g.rect) g.rect = document.getElementById('networkCanvas').getBoundingClientRect();
    [...(e.changedTouches || [])].forEach((tp) => {
        if (!g.pts.has(tp.identifier)) g.pts.set(tp.identifier, { x: tp.clientX, y: tp.clientY, x0: tp.clientX, y0: tp.clientY });
    });
    mapTouchUpdate(g, e);
    // The moves and the lift go to the element the finger came down on, which
    // may leave the page when the map is redrawn (see touchPress): heard there.
    if (t && !g.els.has(t)) {
        g.els.add(t);
        t.addEventListener('touchmove', mapTouchMove, { passive: false });
        t.addEventListener('touchend', mapTouchEnd);
        t.addEventListener('touchcancel', mapTouchEnd);
    }
    if (g.pts.size >= 2) {
        abandonTouchPress();
        g.mode = 'pinch'; g.travelled = true; g.prev = mapTouchSnap(g);
    } else if (g.mode === 'wait' && _touchPress && g.pts.has(_touchPress.id)) {
        g.mode = 'card';
    }
}
function mapTouchMove(e) {
    const g = _mapTouch;
    // One event can reach this twice: on a finger's own element (a cable, a
    // label) and again on #networkCanvas as it bubbles. Once is enough.
    if (!g || g.seen === e) return;
    g.seen = e;
    mapTouchUpdate(g, e);
    if (g.mode === 'card') {
        if (_touchPress && g.pts.has(_touchPress.id)) return;   // touchPress drags it
        // touchPress let the press go without a drag (the card went away
        // under the finger): the finger is the map's again.
        g.mode = 'wait';
    }
    const pts = mapTouchPoints(g);
    if (!pts.length) return;
    if (g.mode === 'wait') {
        const p = pts[0];
        if (Math.hypot(p.x - p.x0, p.y - p.y0) <= GM_TAP_SLOP.touch) return;
        g.mode = 'pan'; g.travelled = true; g.prev = [{ x: p.x0, y: p.y0 }];
    }
    if (e.cancelable) e.preventDefault();
    if (g.mode === 'pan') {
        const p = pts[0], q = g.prev[0];
        mapTouchSetCamera(panCamera(state.camera, p.x - q.x, p.y - q.y));
        g.prev = [{ x: p.x, y: p.y }];
    } else if (g.mode === 'pinch' && pts.length >= 2) {
        const now = mapTouchSnap(g);
        const loc = (p) => mapTouchLocal(p, g.rect);
        const [a0, b0] = g.prev.map(loc), [a1, b1] = now.map(loc);
        mapTouchSetCamera(pinchCamera(state.camera, a0, b0, a1, b1, mapZoomLimits()));
        g.prev = now;
    }
}
function mapTouchEnd(e) {
    const g = _mapTouch;
    if (!g) return;
    [...(e.changedTouches || [])].forEach((tp) => g.pts.delete(tp.identifier));
    // A finger the browser no longer lists has gone, whatever was missed.
    if (e.touches) {
        const live = new Set([...e.touches].map((tp) => tp.identifier));
        [...g.pts.keys()].forEach((id) => { if (!live.has(id)) g.pts.delete(id); });
    }
    if (g.travelled && e.cancelable) e.preventDefault();   // no tap or click after a pan
    if (!g.pts.size) {
        g.els.forEach((el) => {
            el.removeEventListener('touchmove', mapTouchMove);
            el.removeEventListener('touchend', mapTouchEnd);
            el.removeEventListener('touchcancel', mapTouchEnd);
        });
        _mapTouch = null;
        _mapTouchEndAt = performance.now();
        return;
    }
    // Two fingers down to one: a pan from where the one left is, no jump.
    if (g.mode === 'pinch' && g.pts.size === 1) { g.mode = 'pan'; g.prev = mapTouchSnap(g); }
    else if (g.mode === 'pinch') g.prev = mapTouchSnap(g);
}
// What sits on the map (the zoom buttons, the document bar, the banners) is
// map too: two fingers there pinch the map, never the page (touch-action none
// on them, css/app.css). A tap on their buttons is still a tap.
// js/mobile.js hands its selection bar and connect banner to mapOverlay
// itself, since it builds them after this runs.
const MAP_OVERLAYS = '.zoom-ctl, #checkKey, #docBar, #readOnlyBanner, #storageBanner, #problemPickBanner, #incidentBanner, #providerStrip';
// Safari's own pinch (GestureEvent): on a Mac's trackpad it is how a pinch
// arrives (no Ctrl-wheel), so it zooms the map about the pointer as the wheel
// does; on an iPhone the fingers' touch events are already pinching
// (_mapTouch), so there it only keeps the page from zooming.
let _gestureZoom = null;
function mapGesture(e) {
    if (e.cancelable) e.preventDefault();
    if (e.type === 'gestureend') { _gestureZoom = null; return; }
    if (_mapTouch) { _gestureZoom = null; return; }
    if (e.type === 'gesturestart' || _gestureZoom === null) { _gestureZoom = state.camera.zoom; if (e.type === 'gesturestart') return; }
    const scale = Number(e.scale);
    if (!(scale > 0)) return;
    const rect = document.getElementById('networkCanvas').getBoundingClientRect();
    zoomCameraAt(_gestureZoom * scale, e.clientX - rect.left, e.clientY - rect.top);
}
(function () {
    const canvas = document.getElementById('networkCanvas');
    [canvas, ...document.querySelectorAll(MAP_OVERLAYS)].forEach(mapOverlay);
})();
function mapOverlay(el) {
    if (!el) return;
    el.addEventListener('touchstart', mapTouchStart, { passive: false });
    ['gesturestart', 'gesturechange', 'gestureend'].forEach((type) => el.addEventListener(type, mapGesture, { passive: false }));
}
// Did this dblclick come from a finger (a double-tap)? Chromium says so on the
// event; elsewhere a finger that has just left the map does.
// js/mobile.js keeps a touch in the top band from the map (it shows the
// navbar) and notes its lift here, so its dblclick still reads as a finger's.
function mapTouchNoted() { _mapTouchEndAt = performance.now(); }
function fromTouch(event) {
    if ('sourceCapabilities' in event) return !!(event.sourceCapabilities && event.sourceCapabilities.firesTouchEvents);
    return performance.now() - _mapTouchEndAt < 700;
}

// The screen point (sx, sy) in #networkCanvas stays put: the pointer for the wheel, the middle of the view for the buttons.
// A camera already past a limit (a phone's 0.1 fit, then the window widened
// past the phone's width) is never pushed the wrong way: zooming out from 0.12
// stays at 0.12 rather than jumping in to 0.2, as pinchCamera does.
function zoomCameraAt(nextZoom, sx, sy) { const lim = mapZoomLimits(), cur = state.camera.zoom, z = Math.min(Math.max(lim.max, cur), Math.max(Math.min(lim.min, cur), nextZoom)), k = z / state.camera.zoom; state.camera.x = sx - (sx - state.camera.x) * k; state.camera.y = sy - (sy - state.camera.y) * k; state.camera.zoom = z; applyCamera(); }
document.getElementById('networkCanvas').addEventListener('wheel', (event) => {
    event.preventDefault(); const rect = document.getElementById('networkCanvas').getBoundingClientRect();
    zoomCameraAt(state.camera.zoom * Math.exp(-event.deltaY * 0.001), event.clientX - rect.left, event.clientY - rect.top);
}, { passive: false });

// ---- Keyboard shortcuts ----
// The handler and the on-screen cheatsheet are generated from this one table, so
// the documented keys cannot drift away from the ones that actually fire.
// Trace lives in the node's Diagnostics tab; its state is in state.settings
// (js/state.js) and every way in (the tab's checkbox, T, the phone's handy
// bar) comes through here. Turning it on opens the Diagnostics tab, so the
// controls that turn it off and the "→ n devices" line are on screen, and
// picks a start device when none is selected (a router or firewall first) so
// the trace lights up at once. The reduced views have no trace at all.
function setTraceMode(on) {
    on = !!on && !isReduced();
    state.settings.traceMode = on;
    syncTraceControls();
    document.dispatchEvent(new CustomEvent('topo:tracechange', { detail: { on } })); // js/mobile.js
    if (on) {
        showConfigTab('diagnostics');
        if (!state.selectedId || state.selectedType !== 'node') {
            const start = state.nodes.find((n) => isRoutingDevice(n.type)) || state.nodes.find((n) => n.type !== 'cloud') || state.nodes[0];
            if (start) { select(start.id, 'node'); return; } // select() re-renders
        }
    }
    renderCanvasOnly();
}

// True while something covers the map: the landing page, or one of the plain
// .hidden-toggled dialogs (report, share, unlock, mode picker, shortcut
// list). CarinoUI.modal is checked separately, before any shortcut; Add
// devices is one of those, but '#setup' opens it during boot, before
// carino-ui.js has loaded, as a plain [hidden] scrim (js/add.js).
function topoOverlayOpen() {
    return landingIsOpen() || !!document.querySelector('.topo-dlg:not(.hidden)') || addDevicesOpen() || aboutOpen();
}

// The navbar's About window (carino-navbar.js). How to use is one of its tabs,
// so the shortcut list is open when the window is and that tab is showing.
function aboutOpen() {
    const pop = document.getElementById('cnAbout');
    return !!pop && !pop.hidden;
}
function helpShown() {
    const tab = document.getElementById('cnTab-howto');
    return aboutOpen() && !!tab && tab.getAttribute('aria-selected') === 'true';
}
function closeAbout() {
    const x = document.querySelector('#cnAbout .cn-x');
    if (aboutOpen() && x) x.click();
}

// May a key act on the map? Not while a question (CarinoUI.modal) or a Topo overlay covers it.
function mapKeysBlocked() { return !!(window.CarinoUI && CarinoUI.modal.top()) || topoOverlayOpen(); }

// Esc closes the topmost overlay only: a dialog opened over the landing goes,
// and the landing stays under it. The unlock dialog is answered rather than
// hidden, so the sealed link's own decline path (js/share.js) closes it.
function closeTopoOverlay() {
    if (unlockDialogOpen()) { _answerUnlock(null); return; }
    if (shareDialogOpen()) { closeShareDialog(); return; }
    if (document.querySelector('.topo-dlg:not(.hidden)') || addDevicesOpen()) {
        closeModePicker(); closeReportDialog(); closeSheetPreview(); closeAddDevices();
        return;
    }
    if (aboutOpen()) { closeAbout(); return; }
    if (landingIsOpen()) closeLanding();
}

// ? opens the About window on How to use, and closes it from there.
function toggleShortcutHelp(force) {
    const show = force !== undefined ? force : !helpShown();
    if (show) { if (window.CarinoNav && CarinoNav.about) CarinoNav.about('howto'); }
    else if (helpShown()) closeAbout();
}

const libKey = (e, d) => (e.shiftKey && e.code === 'Digit' + d) || (isReduced() && !e.shiftKey && e.key === d);
const SHORTCUTS = [
    // simpleHidden entries drive UI that Simple mode hides — the key handler
    // skips them and the cheatsheet omits them while the mode is on.
    // mod entries are the Ctrl/Cmd combinations this page takes for itself;
    // every other combination is left to the browser.
    { keys: ['T'], label: 'Toggle trace mode', simpleHidden: true, test: (e) => e.key.toLowerCase() === 't',
      run: () => setTraceMode(!state.settings.traceMode) },
    { keys: ['F'], label: 'Fit the diagram to the view', test: (e) => e.key.toLowerCase() === 'f',
      run: () => fitToView() },
    { keys: ['A'], label: 'Findings tab (and back)', simpleHidden: true, test: (e) => e.key.toLowerCase() === 'a',
      run: () => toggleFindingsTab() },
    // Trace to… (D382): the next click or tap on a device asks whether the
    // selected one reaches it.
    { keys: ['G'], label: 'Trace to… (does it reach a device?)', simpleHidden: true, test: (e) => e.key.toLowerCase() === 'g',
      run: () => { if (state.selectedType === 'node' && state.selectedId && window.TopoTraceTarget) TopoTraceTarget.armFrom(state.selectedId); } },
    { keys: ['L'], label: 'Link from the selected node', test: (e) => e.key.toLowerCase() === 'l',
      run: () => { if (state.selectedType === 'node' && state.selectedId) { state.linkSourceId = state.selectedId; renderCanvasOnly(); } } },
    // The side panel's tabs by their numbers (js/paneltabs.js, D472): the
    // number on a tab is its key, in the full editor, while no field has the
    // focus. A tab not shown keeps its number, and its key does nothing (no
    // preventDefault). e.key, so the numpad's digits work too.
    { keys: ['1–9'], label: 'Side panel tab by its number', simpleHidden: true,
      test: (e) => !isReduced() && !e.shiftKey && /^[1-9]$/.test(e.key) && TopoTabs.available(TopoTabs.byKey(e.key)),
      run: (e) => TopoTabs.go(TopoTabs.byKey(e.key)) },
    // The library on Shift and the physical key (e.key is the shifted symbol,
    // which depends on the layout); the reduced views keep plain 1 and 2.
    { keys: ['Shift', '1'], simpleKeys: ['1'], label: 'Nodes tab', simpleLabel: 'Devices tab', test: (e) => libKey(e, '1'), run: () => { showLibraryTab('nodes'); if (!TopoRail.openPeek('library')) showLibraryOnce(); } },
    { keys: ['Shift', '2'], simpleKeys: ['2'], label: 'Templates tab', simpleLabel: 'Examples tab', test: (e) => libKey(e, '2'), run: () => { showLibraryTab('templates'); if (!TopoRail.openPeek('library')) showLibraryOnce(); } },
    { keys: ['Shift', '3'], label: 'Blocks tab', simpleHidden: true, test: (e) => libKey(e, '3'), run: () => { showLibraryTab('blocks'); if (!TopoRail.openPeek('library')) showLibraryOnce(); } },
    { keys: ['/'], label: 'Search the map and table', simpleHidden: true, test: (e) => e.key === '/',
      run: () => { const f = document.getElementById('queryInput'); f.focus(); f.select(); } },
    // Locate (js/locate.js): the selected device's Locate section (in the
    // reduced views its plain sentence, docs/BACKLOG.md feature 1, stage 4),
    // or with nothing selected the search box as / does.
    { keys: ['W'], label: 'Where is it plugged in?', simpleHidden: false, test: (e) => e.key.toLowerCase() === 'w',
      run: () => locateKey() },
    // Collapse (TopoRail, js/rail.js): the docked rail to a strip and back.
    // In the drawer's layout it is not a key's to do: the ☰ opens the drawer.
    { keys: ['P'], label: 'Collapse or show the side panel', test: (e) => e.key.toLowerCase() === 'p' && !TopoRail.isDrawer(),
      run: () => TopoRail.toggleCollapsed() },
    // The peek (js/rail.js) is the first thing Esc closes; the next Esc
    // deselects, below. Its own line, so it comes first.
    { keys: ['Esc'], label: 'Close the panel shown over the map', test: (e) => e.key === 'Escape' && TopoRail.peeking(),
      run: () => TopoRail.closePeek({ focus: true }) },
    // Enter on the map (not on a button, a link or a field) edits the
    // selection: its first field, in a peek if the rail is collapsed.
    { keys: ['Enter'], label: 'Edit the selection', test: (e) => e.key === 'Enter' && enterEditsSelection(),
      run: () => editSelection() },
    { keys: ['0'], label: 'Reset zoom to 1:1', test: (e) => e.key === '0',
      run: () => document.getElementById('zoomResetBtn').click() },
    { keys: ['+', '−'], label: 'Zoom in / out', test: (e) => ['+', '=', '-', '_'].includes(e.key),
      run: (e) => document.getElementById(['+', '='].includes(e.key) ? 'zoomInBtn' : 'zoomOutBtn').click() },
    // Del and Ctrl+A act on the map, so neither fires while a Topo overlay
    // covers it: the handler below returns first (mapKeysBlocked /
    // topoOverlayOpen) and leaves the keys to the browser, where Ctrl+A selects
    // the dialog's text, and Ctrl+A then Del cannot wipe a map nobody can see.
    // The table covers the map the same way: there Delete belongs to a cell
    // (it opens the cell empty), and with the focus elsewhere it would remove
    // devices that may be ticked out of sight, so it does nothing at all.
    // The rack view (js/rackview.js) shows one rack: the selection can hold
    // devices that are not in it, so it does nothing there either.
    // Backspace is "back" as much as "delete": with the focus on a tab or a
    // button in the selection's panel (the person is in the panel, not on
    // the map) it deletes nothing. Delete, which says what it does, still does.
    { keys: ['Del'], label: 'Delete the selection', test: (e) => (e.key === 'Delete' || (e.key === 'Backspace' && !document.activeElement?.closest?.('.rail-props'))) && !tableShown() && !rackShown(),
      run: () => deleteSelected() },
    { keys: ['Ctrl', 'A'], label: 'Select every device and cable', mod: true, test: (e) => e.key.toLowerCase() === 'a',
      run: () => selectAll() },
    // Copy, paste and duplicate (js/copy.js). Ctrl+C is the browser's while
    // text on the page is selected, and Ctrl+V while nothing was copied here.
    // Like Delete, none acts under the table or the rack view.
    { keys: ['Ctrl', 'C'], label: 'Copy the selected devices', mod: true,
      test: (e) => e.key.toLowerCase() === 'c' && selectedOf('node').length > 0 && !String(window.getSelection && window.getSelection()) && !tableShown() && !rackShown(),
      run: () => copySelection() },
    { keys: ['Ctrl', 'V'], label: 'Paste what was copied', mod: true, test: (e) => e.key.toLowerCase() === 'v' && hasCopied() && !tableShown() && !rackShown(),
      run: () => pasteCopied() },
    { keys: ['Ctrl', 'D'], label: 'Duplicate the selected devices', mod: true, test: (e) => e.key.toLowerCase() === 'd' && selectedOf('node').length > 0 && !tableShown() && !rackShown(),
      run: () => duplicateSelection() },
    // An Esc that closes an open menu (carino-ui.js) is that menu's alone.
    { keys: ['Esc'], label: 'Cancel link mode / deselect', test: (e) => e.key === 'Escape' && !document.querySelector('.cs-menu-panel:not([hidden])'),
      // Over the landing or a dialog, Esc closes that instead (closeTopoOverlay).
      // It ends Select more too (js/ui.js): only an Esc that reached the map,
      // not one a dialog, an overlay or a field took.
      run: () => { setSelectMore(false); state.linkSourceId = null; if (window.TopoTraceTarget) TopoTraceTarget.clear(); select(null, null); renderCanvasOnly(); } },
    { keys: ['X'], label: 'What if the selected device or cable fails', test: (e) => e.key.toLowerCase() === 'x' && !tableShown() && !rackShown(),
      run: () => { if (window.TopoWhatIf) TopoWhatIf.toggle(); } },
    { keys: ['?'], label: 'Show this list', test: (e) => e.key === '?', run: () => toggleShortcutHelp() }
];

// Which focused elements have a text undo of their own. Chromium's native Undo
// on a checkbox or a select reached back into the last text field typed into,
// put that text back and filed it as a new edit, while the tick stayed. So a
// tick, a select or a button hands Ctrl+Z to the diagram; a text field keeps it.
const NO_TEXT_UNDO = new Set(['checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'image']);
function hasTextUndo(el) {
    if (!el) return false;
    if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
    return el.tagName === 'INPUT' && !NO_TEXT_UNDO.has(el.type);
}

// Behind an overlay Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y must neither touch the
// diagram nor reach native Undo, which, from a tick or a button, puts back the
// text of the last field typed into (a sidebar field behind the dialog) and
// files it as an edit to the hidden map. A text field in the overlay keeps
// its own undo.
function stopNativeUndo(event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const k = event.key.toLowerCase();
    if ((k === 'z' || k === 'y') && !hasTextUndo(document.activeElement)) event.preventDefault();
}

window.addEventListener('keydown', (event) => {
    // The screen lock (js/idlelock.js, D224): no key acts on the network
    // under the cover. Its own capture guard stops these first; this is the
    // second line, for a key that comes from the cover itself.
    if (window.TopoLock && TopoLock.isLocked()) { stopNativeUndo(event); return; }
    // A question on screen (js/dialog.js) owns the keyboard: Delete must not
    // delete the selection behind it, nor F refit the map. CarinoUI.modal
    // handles Esc and Tab itself.
    if (window.CarinoUI && CarinoUI.modal.top()) { stopNativeUndo(event); return; }
    // the navbar's Esc already closed its About window: that Esc is spent
    if (event.key === 'Escape' && event.defaultPrevented) return;
    const activeTag = document.activeElement?.tagName || '';
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag) || !!document.activeElement?.isContentEditable;

    // A Topo overlay (the landing, a dialog, the shortcut list, Add devices)
    // covers the map, so no map key acts behind it: Esc closes the topmost one,
    // '?' closes the list when it is all that is open, and everything else,
    // Ctrl+A and typing in the dialog among it, stays the browser's. Ctrl+Z
    // stays the browser's only in a text field of the overlay; anywhere else
    // native Undo would reach the sidebar field behind it (hasTextUndo).
    if (topoOverlayOpen()) {
        stopNativeUndo(event);
        const onlyHelpOpen = helpShown()
            && !landingIsOpen() && !addDevicesOpen() && !document.querySelector('.topo-dlg:not(.hidden)');
        if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); closeTopoOverlay(); }
        else if (event.key === '?' && !inField && onlyHelpOpen) { event.preventDefault(); toggleShortcutHelp(false); }
        return;
    }

    // Undo/redo are the exception to "leave Ctrl/Cmd combos alone" below. Inside a
    // text field we defer to the browser's own text undo; on the canvas, a tick or
    // a select they act on the diagram. Ctrl+Z, and either Ctrl+Shift+Z or Ctrl+Y
    // to redo.
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const k = event.key.toLowerCase();
        if (!hasTextUndo(document.activeElement)) {
            if (k === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); return; }
            if (k === 'y') { event.preventDefault(); redo(); return; }
        }
        if (!inField) {
            const modHit = !event.shiftKey && SHORTCUTS.find((sc) => sc.mod && sc.test(event));
            if (modHit) { event.preventDefault(); modHit.run(event); return; }
        }
    }

    if (event.ctrlKey || event.metaKey || event.altKey) return; // leave browser/OS combos alone

    const tag = document.activeElement?.tagName || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || document.activeElement?.isContentEditable) {
        // Escape is the way out of a field; every other key belongs to the field.
        if (event.key === 'Escape') document.activeElement.blur();
        return;
    }

    const hit = SHORTCUTS.find((sc) => !sc.mod && sc.test(event));
    if (!hit) return;
    if (isReduced() && hit.simpleHidden) return;
    event.preventDefault();
    hit.run(event);
});

// Mouse interactions used to live at the bottom of the Nodes palette, where they
// were easy to miss and took space from the palette. They belong here, in the
// one help surface: How to use in the About window, also opened by the ? key.
const MOUSE_HINTS = [
    { icon: '🖱️', verb: 'Click', text: 'Select a node or link to edit it.' },
    { icon: '✋', verb: 'Drag', text: 'Move a node, or pan the empty canvas.' },
    { icon: '➕', verb: 'Shift-click', text: 'Add a device or cable to the selection, or take it out.' },
    { icon: '⬚', verb: 'Shift-drag', text: 'Select every device inside the box.' },
    { icon: '⚡', verb: 'Right-click', text: 'Link mode — then click another node to connect.' }
];

function renderShortcutHelp() {
    const subhead = (txt) => `<div class="sc-sub">${escapeHtml(t(txt))}</div>`;
    const mouse = MOUSE_HINTS.map((h) => `
        <div class="sc-hint">
            <span>${h.icon}</span>
            <span><b>${escapeHtml(t(h.verb))}:</b> ${escapeHtml(t(h.text))}</span>
        </div>`).join('');
    const keys = SHORTCUTS.filter((sc) => !(isReduced() && sc.simpleHidden)).map((sc) => `
        <div class="shortcut-row sc-row">
            <span>${escapeHtml(t((isReduced() && sc.simpleLabel) || sc.label))}</span>
            <span class="sc-keys">${((isReduced() && sc.simpleKeys) || sc.keys).map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join('')}</span>
        </div>`).join('');
    // The full editor hides the "Something missing? Try another mode" button
    // (css/app.css), so the way down to a simpler view or the setup wizard
    // lives here instead of nowhere.
    const modes = isReduced() ? '' : `<div class="sc-keyboard">
            <button type="button" id="helpModeBtn" class="btn">${escapeHtml(t('Switch to a simpler view or the setup wizard'))}</button>
        </div>`;
    // A touch screen gets how to move the map with a finger (mapTouchStart).
    let coarse = false;
    try { coarse = matchMedia('(pointer: coarse)').matches; } catch (e) { /* no media queries */ }
    // A touch screen 900px wide or less: the fleet navbar waits above the top
    // edge (js/mobile.js navReveal).
    let navAway = false;
    navAway = mqMatches(NAV_AWAY_MQ);
    const touch = coarse ? subhead('Touch') + `
        <div class="sc-hint" id="touchHint">
            <span>👆</span>
            <span>${escapeHtml(t('Drag the map with one finger. Pinch to zoom. Double-tap to zoom in.'))}${navAway
                ? ' ' + escapeHtml(t('Swipe down from the top edge to show the menu bar.')) : ''}</span>
        </div>` : '';
    document.getElementById('shortcutBody').innerHTML =
        touch + subhead('Mouse') + mouse +
        `<div class="sc-keyboard">${subhead('Keyboard')}${keys}</div>` + modes;
    const modeBtn = document.getElementById('helpModeBtn');
    if (modeBtn) modeBtn.onclick = () => { toggleShortcutHelp(false); openModePicker(); };
}

// ---- Library tabs ----
function showLibraryTab(name) {
    if (isReduced() && name === 'blocks') name = 'nodes'; // Blocks is hidden in reduced profiles
    state.settings.libraryTab = name;
    saveSettings();
    document.querySelectorAll('.lib-tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
    document.querySelectorAll('.lib-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tabPanel-${name}`));
    if (window.TopoTabs) TopoTabs.sync();   // the caps and the roving tabindex (js/paneltabs.js)
}
document.querySelectorAll('.lib-tab').forEach((t) => { t.onclick = () => showLibraryTab(t.dataset.tab); });

// The rail's tabs: Configuration and Diagnostics about the selection, the
// rest about the whole network. It flips which panel shows and draws the one
// coming up, which may have been left out of date while hidden. Every panel
// follows the selection (D471): Diagnostics lists several selected devices,
// and the whole-network ones narrow to what concerns it, with Show all
// (js/tabscope.js); a pick, on the map, in the table, the rack view or a
// list, never changes the tab (D472). Each tab has its number on the
// keyboard, 1 to 9 (TopoTabs, js/paneltabs.js); the drawer's strip is one
// row that scrolls sideways, so the tab shown is brought into it.
function showConfigTab(name) {
    document.querySelectorAll('.cfg-tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.cfgtab === name)));
    document.querySelectorAll('.cfg-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `cfgPanel-${name}`));
    if (window.TopoScope) TopoScope.shown(name);   // a panel left lets go of the list a pick inside it kept
    if (name === 'diagnostics' && state.selection.size > 1) refreshSelectedNodeDiagnostics();   // several devices, a row each (js/diagnostics.js)
    // The Subnets tab is only kept up to date while it shows (js/networks.js).
    if (name === 'networks') renderNetworksPanel(true);
    if (name === 'groups') renderGroupsPanel(true);   // and the Groups tab (js/groups.js)
    if (name === 'wifi') renderWifiPanel(true);       // and the Wi-Fi tab (js/wifi.js)
    if (name === 'providers') renderProvidersPanel(true);   // and the Providers tab (js/providers.js)
    if (name === 'watch' && window.TopoWatch) TopoWatch.render(true);   // and the Watched tab (js/watch.js)
    if (name === 'visit' && typeof renderProviderPanel === 'function') renderProviderPanel();   // provider mode's report (js/providermode.js)
    if (name === 'incidents' && typeof renderIncidentsPanel === 'function') renderIncidentsPanel();   // the problem reports (js/incidents.js)
    // A panel about the whole network has the whole rail (updateRailWrap,
    // js/ui.js), and each panel starts at its top, not where the last one
    // was scrolled to.
    updateRailWrap();
    const props = document.querySelector('.topo-rail .rail-props');
    if (props && !mqMatches(DRAWER_MQ)) props.scrollTop = 0;
    const selectedBtn = document.querySelector(`.cfg-tab[data-cfgtab="${name}"]`);
    if (selectedBtn && selectedBtn.scrollIntoView && mqMatches('(max-width: 900px)')) selectedBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (window.TopoTabs) TopoTabs.sync();
}
document.querySelectorAll('.cfg-tab').forEach((t) => { t.onclick = () => showConfigTab(t.dataset.cfgtab); });

// ---- Profiles ----
// Simple profiles are a starting point for people who are not technical at
// all. The HOME PROFILE (simple, imagenology, …) is set by how the person
// arrived — '#<profile>' / '#setup-<profile>' / '?profile=' — and is sticky;
// modes are switched only through the mode picker (the "Something missing?"
// button below the palette), so returning from Advanced always offers their
// specific simple mode. Reduced hides trace, diagnostics, IP configuration, blocks and
// validation chrome (body.simple-mode rules in css/app.css) and swaps jargon
// for plain words; a purpose profile additionally curates the palette,
// renames devices for its audience and picks the default document
// (body.<cssClass> rules handle the palette exceptions). Display-only — the
// document keeps every field, so Advanced completes the technical picture
// with nothing lost. The intake is the Add devices dialog in its 'new' mode
// (openAddDevices, js/add.js): count what you have, the network draws itself.
const PROFILES = {
    simple: {
        icon: '🙂', label: 'General', blurb: 'A home or small office — just devices and connections', template: 'house',
    },
    imagenology: {
        icon: '🩻', label: 'Imagenology', blurb: 'Medical imaging — modalities, PACS and viewing stations', template: 'imaging', cssClass: 'profile-imagenology',
        renames: { server: 'PACS / Archive', pc: 'Viewing Station', dicom: 'Modality (CT/MR/US)' },
    },
};
const isReduced = () => !state.settings.advanced;

function applyProfile() {
    if (!PROFILES[state.settings.profile]) state.settings.profile = 'simple';
    const prof = PROFILES[state.settings.profile];
    const on = isReduced();
    document.body.classList.toggle('simple-mode', on);
    Object.keys(PROFILES).forEach((k) => {
        if (PROFILES[k].cssClass) document.body.classList.toggle(PROFILES[k].cssClass, on && k === state.settings.profile);
    });
    // Plain words while reduced (localized); the English originals come back
    // with Advanced — technical vocabulary stays untranslated on purpose.
    const tabText = (tab, txt) => { const el = document.querySelector(`.lib-tab[data-tab="${tab}"]`); if (el) el.firstChild.textContent = `${txt} `; };
    tabText('nodes', on ? t('Devices') : 'Nodes');
    tabText('templates', on ? t('Examples') : 'Templates');
    // …so the collapsed group inside that tab cannot be called Examples too.
    document.getElementById('exampleTemplatesSummary').textContent = on ? t('More examples') : t('Examples');
    document.getElementById('linkMediumLabel').textContent = on ? t('Connection') : 'Link Material';
    document.querySelectorAll('#propMedium option').forEach((o) => {
        if (!o.dataset.advanced) o.dataset.advanced = o.textContent;
        o.textContent = on ? t(o.dataset.simple) : o.dataset.advanced;
    });
    // Purpose renames on the palette (e.g. Server → PACS / Archive).
    document.querySelectorAll('#nodePalette .palette-item[data-type]').forEach((b) => {
        const span = b.querySelector('span:last-child');
        if (!span.dataset.base) span.dataset.base = span.textContent;
        span.textContent = on ? t((prof.renames && prof.renames[b.dataset.type]) || span.dataset.base) : span.dataset.base;
    });
    if (on) {
        if (state.settings.traceMode) setTraceMode(false);
        if (state.settings.libraryTab === 'blocks') showLibraryTab('nodes');
        showConfigTab('config'); // the Diagnostics tab is gone; never strand the panel on it
    }
    renderShortcutHelp(); // the cheatsheet drops keys whose UI is hidden
    applyView();          // js/table.js: a reduced view has no table, only the map
    // js/locate.js (loaded later): a reduced view empties the Locate section,
    // so coming back to Full with a device selected draws it again.
    if (typeof renderLocate === 'function') renderLocate(locateNode());
    if (typeof refreshHistoryPanel === 'function') refreshHistoryPanel();   // js/trail.js, the same way
    if (window.TopoTabs) TopoTabs.sync();   // the caps: digits for the panel in Full, 1 and 2 for the library in reduced
}

// ---- Locale (js/i18n.js holds the dictionaries) ----
// Re-renders every reporter-path surface in the current locale: static
// data-i18n markup, the mixed-content chrome (buttons whose text sits next to
// glyphs or nested spans), then applyProfile() for the vocabulary swaps.
// Called with a lang only by the fleet switcher bridge in js/i18n.js, which is
// the one case where the new choice has to be remembered.
function applyLocale(lang) {
    if (lang) { state.settings.lang = lang; saveSettings(); }
    applyStaticI18n();
    if (typeof updateRailWrap === 'function') updateRailWrap();   // its hint and title are worded here
    // #tracePort's data-i18n-title is the "on" title; applyStaticI18n() just
    // wrote it whatever the filter says, so the suspended one is put back.
    updateTracePortUi();
    document.getElementById('undoBtn').textContent = `↶ ${t('Undo')}`;
    document.getElementById('redoBtn').textContent = `↷ ${t('Redo')}`;
    document.getElementById('tidyBtn').textContent = `⤢ ${t('Tidy')}`;
    // File and Export (D467; Export was File before, plan R3), with Settings beside them.
    document.getElementById('fileMenuBtn').innerHTML = `${t('File')} <span class="cs-caret">▾</span>`;
    // Report since the owner's call on D467: reports, a link, pictures and data.
    document.getElementById('exportMenuBtn').innerHTML = `📋 ${t('Report')} <span class="cs-caret">▾</span>`;
    document.getElementById('settingsBtn').textContent = `⚙ ${t('Settings')}`;
    if (typeof renderSettings === 'function') renderSettings();
    document.getElementById('copyUrlBtn').innerHTML = `🔗 ${t('Copy link')} <span class="cs-menu-note">${t('short URL')}</span>`;
    document.getElementById('exportPngBtn').textContent = `🖼️ ${t('PNG image')}`;
    document.getElementById('exportSvgBtn').innerHTML = `🖼️ ${t('SVG image')} <span class="cs-menu-note">${t('vector')}</span>`;
    document.getElementById('exportJsonBtn').innerHTML = `📄 ${t('Back up this network')} <span class="cs-menu-note">.json</span>`;
    document.getElementById('restorePointsBtn').textContent = `↺ ${t('Restore points…')}`;
    document.getElementById('historyBtn').textContent = `🕘 ${t('History…')}`;
    // In the This network overview (D467), plain links.
    document.getElementById('listsBtn').textContent = t('Address lists…');
    document.getElementById('zonesBtn').textContent = t('Security zones…');
    document.getElementById('billBtn').textContent = t('Electricity bill…');
    if (typeof renderNetworkOverview === 'function') renderNetworkOverview();
    document.getElementById('networkLogBtn').textContent = `≡ ${t('Network log…')}`;
    document.getElementById('csvMenuBtn').innerHTML = `📊 ${t('Spreadsheet')} <span class="cs-menu-note">CSV · TSV</span>`;
    document.getElementById('reportBtn').innerHTML = `📋 ${t('Site report')} <span class="cs-menu-note">${t('printable')}</span>`;
    document.getElementById('myNetworksBtn').innerHTML = `🗂️ ${t('My networks')} <span class="cs-menu-note">${t('saved here')}</span>`;
    document.getElementById('saveNetworkBtn').textContent = `💾 ${t('Keep this network')}`;
    document.getElementById('saveTemplateBtn').innerHTML = `📐 ${t('Save as template')} <span class="cs-menu-note">${t('reusable')}</span>`;
    // The cards are built at open time and carry counts, ages and pluralised
    // labels that applyStaticI18n() cannot reach.
    if (landingIsOpen()) renderLanding();
    // Only matters while the dialog is open — its fields are built at open time.
    if (!document.getElementById('reportDialog').classList.contains('hidden')) renderReportDialog();
    if (shareDialogOpen()) renderShareDialog();
    if (typeof problemDialogLocale === 'function') problemDialogLocale();   // js/incidents.js
    if (typeof providerModeLocale === 'function') providerModeLocale();   // js/providermode.js
    if (typeof serverLocale === 'function') serverLocale();   // js/serverui.js
    document.getElementById('binderReportBtn').innerHTML = `📋 ${t('Binder report')}`;
    document.getElementById('binderLinkBtn').innerHTML = `🔗 ${t('Copy binder link')}`;
    setMapInk(state.settings.mapInk);   // its title
    renderLibrary();
    renderDocBar();
    updateUndoButtons();
    applyProfile();
    // The findings speak the locale now, and nothing above regenerates them:
    // renderCanvasOnly() ends in validateTopology(), which redraws the alert
    // list, and the selection panel needs its own nudge. Skipped on an empty
    // canvas, which is the state applyLocale() sees during boot.
    // The trace status is written by the draw, so the empty map needs it said.
    if (state.nodes.length) { renderCanvasOnly(); refreshSelectedNodeDiagnostics(); } else updateTraceStatus(null);
    // The selected device's grey hints ("10.0.1.1 · from Office LAN") are
    // sentences too, written when it was selected.
    const sel = state.selectedType === 'node' && getNode(state.selectedId);
    // So are its interface rows' titles and MAC notes, and the cloud's site picker.
    if (sel) {
        refreshInheritance(sel); document.getElementById('propOs').placeholder = fieldHints(sel).os; renderAssetFields(sel);
        renderSidebarData(sel); renderSiteRef(sel);
    }
    // A selected cable's port pickers are built too ("No interfaces — add one.").
    const selLink = state.selectedType === 'link' && getLink(state.selectedId);
    if (selLink) renderLinkPorts(selLink);
    renderNetworksPanel(true);   // its counts and buttons are built, not marked up
    renderGroupsPanel(true);     // so are the Groups tab's
    renderWifiPanel(true);       // and the Wi-Fi tab's
    renderProvidersPanel(true);  // and the Providers tab's
    renderTableView(true);       // so are the table's headers and counts
    renderBulkPanel(true);       // and the bulk panel's field rows
    if (window.TopoTabs) TopoTabs.sync();   // the tabs' titles and the head line (js/paneltabs.js)
}
// ---- Mode picker ----
// The one place modes are switched — there is deliberately no header toggle.
// Opened by the "Something missing? Try another mode" button below the
// palette in the reduced views, and from the How to use dialog in the full
// editor, where that button is hidden. Two steps: 'main' offers Simple / Full editor / Setup wizard, and
// picking Simple re-renders the same modal as 'purpose' — the simple
// purposes (General, Imagenology, …), one per PROFILES entry.
function openModePicker(step = 'main') {
    document.getElementById('modePickerTitle').textContent =
        step === 'purpose' ? t('What are you documenting?') : t('Choose a mode');
    const list = document.getElementById('modePickerList');
    list.innerHTML = '';
    const addOption = (icon, label, blurb, pick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mode-option';
        b.innerHTML = `<span class="mo-icon">${icon}</span>
            <span><b>${escapeHtml(label)}</b>
            <span class="mo-blurb">${escapeHtml(blurb)}</span></span>`;
        b.onclick = pick;
        list.appendChild(b);
    };
    if (step === 'purpose') {
        Object.keys(PROFILES).forEach((k) => {
            const p = PROFILES[k];
            addOption(p.icon, t(p.label), t(p.blurb), () => {
                closeModePicker();
                state.settings.profile = k; state.settings.advanced = false; saveSettings(); applyProfile();
            });
        });
    } else {
        addOption('🙂', t('Simple'), t('A simpler view for non-technical people — pick your purpose next'), () => {
            openModePicker('purpose');
        });
        addOption('🛠️', t('Full editor'), t('Every device and technical detail — IPs, zones, diagnostics'), () => {
            closeModePicker();
            state.settings.advanced = true; saveSettings(); applyProfile();
        });
        addOption('✨', t('Setup wizard'), t('Start over: count what you have and the network draws itself'), () => {
            closeModePicker();
            openAddDevices({ mode: 'new' });
        });
    }
    document.getElementById('modePicker').classList.remove('hidden');
}
function closeModePicker() { document.getElementById('modePicker').classList.add('hidden'); }
document.getElementById('modeSwitchBtn').onclick = () => openModePicker();
document.getElementById('modePicker').onclick = (e) => {
    if (e.target.id === 'modePicker') closeModePicker(); // click the backdrop to dismiss
};

// The setup wizard is the Add devices dialog now (openAddDevices in
// js/add.js): the same tiles, typeable counts with no cap, a name pattern,
// and the switch or AP to connect them to.

function libraryItem({ icon, name, blurb }, onPick, onDelete) {
    const row = document.createElement('div');
    row.className = 'lib-item';
    const btn = document.createElement('button');
    btn.className = 'lib-item-open';
    btn.innerHTML = `<span class="lib-item-icon">${icon}</span><span style="min-width:0"><span class="lib-item-name">${escapeHtml(name)}</span><span class="lib-item-blurb">${escapeHtml(blurb)}</span></span>`;
    btn.onclick = onPick;
    row.appendChild(btn);
    if (onDelete) row.appendChild(rowDeleteButton(t('Delete "{name}"', { name }), (e) => { e.stopPropagation(); onDelete(); }, 'lib-item-del shrink-0'));
    return row;
}

// Not kept: a template is a starting point, and what is drawn from it is kept
// with Keep this network, under a name of its own. A kept network on the
// canvas is already saved, so only an unkept one is asked about.
async function applyTemplate(template) {
    if (!template) return false;
    if (!(await okToReplace(t('Replace current workspace with this network?')))) return false;
    // A template is a different document, so the card the canvas came from is
    // not this one — replaceDocument() drops it, or autosave would overwrite
    // that card with the template, silently and with no prompt.
    replaceDocument(template, { origin: 'template' });
    return true;
}

// A sample's card opens either version: Simple (SIMPLE_SUFFIX, js/data.js),
// easy to read, or Full, every feature, each button saying how many devices
// it has. A sample with no simple version (the Full Showcase) is one button,
// as any library card.
function sampleItem(meta) {
    const full = templatesData[meta.key], simple = templatesData[meta.key + SIMPLE_SUFFIX];
    const name = t(meta.name), blurb = t(meta.blurb);
    if (!simple) return libraryItem({ ...meta, name, blurb: `${blurb} · ${t(full.nodes.length === 1 ? '{n} device' : '{n} devices', { n: full.nodes.length })}` }, () => applyTemplate(full));
    const row = document.createElement('div');
    row.className = 'lib-item tpl-item';
    row.dataset.sample = meta.key;
    row.innerHTML = `<div class="tpl-head"><span class="lib-item-icon">${meta.icon}</span><span style="min-width:0"><span class="lib-item-name">${escapeHtml(name)}</span><span class="lib-item-blurb">${escapeHtml(blurb)}</span></span></div>
        <div class="tpl-pick"></div>`;
    const pick = row.querySelector('.tpl-pick');
    [['simple', simple, 'Simple', 'Open the simple version: {n} devices, easy to read'], ['full', full, 'Full', 'Open the full version: {n} devices and every feature']].forEach(([v, doc, label, tip]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `tpl-btn tpl-${v}`;
        btn.dataset.version = v;
        btn.title = t(tip, { n: doc.nodes.length });
        btn.setAttribute('aria-label', `${name}: ${btn.title}`);
        btn.innerHTML = `<b>${escapeHtml(t(label))}</b><span>${doc.nodes.length}</span>`;
        btn.onclick = () => applyTemplate(doc);
        pick.appendChild(btn);
    });
    return row;
}
function renderLibrary() {
    const tplList = document.getElementById('templateList');
    const exampleList = document.getElementById('exampleTemplateList');
    const lastList = document.getElementById('lastTemplateList');
    tplList.innerHTML = ''; exampleList.innerHTML = ''; if (lastList) lastList.innerHTML = '';
    TEMPLATE_META.forEach((meta) => {
        if (!templatesData[meta.key]) return; // meta without data would render a dead row
        // The catalogue is chrome (the Examples tab of the simple view); Blocks
        // below are Advanced vocabulary and keep their English names.
        (meta.last && lastList ? lastList : meta.example ? exampleList : tplList).appendChild(sampleItem(meta));
    });

    // js/library.js: the saved templates are library cards, and so are your
    // own blocks; renderUserTemplates() redraws the Blocks tab (js/add.js) too.
    renderUserTemplates();
}

document.getElementById('libWrapRow').onclick = () => libraryRowClicked();
document.getElementById('libPinBtn').onclick = () => setLibraryPinned(!libraryPinned());
updateRailWrap();
document.getElementById('tidyBtn').onclick = () => tidyLayout();
document.getElementById('tidyAllBtn').onclick = () => tidyLayout('all');
document.getElementById('tidyGroupBtn').onclick = () => { const g = tidyGroupOfSelection(); if (g) tidyLayout(g.id); };
// Tidy group is offered only for a selection in a group, so it is worked out
// as the menu opens (carino-ui.js shows the panel on the same click).
document.getElementById('tidyMenuBtn').addEventListener('click', () => {
    const g = tidyGroupOfSelection();
    document.getElementById('tidyGroupBtn').hidden = !g;
    document.getElementById('tidyGroupName').textContent = g ? (g.name || '') : '';
});
document.getElementById('saveTemplateBtn').onclick = saveAsTemplate;
document.getElementById('undoBtn').onclick = undo;
document.getElementById('redoBtn').onclick = redo;

// Drag a palette item and drop it onto the canvas at the cursor
(function () {
    const cc = document.getElementById('canvasContainer');
    cc.addEventListener('dragover', (e) => {
        const t = [...e.dataTransfer.types];
        if (!(t.includes('text/carino-node') || t.includes('text/carino-annotation'))) return;
        e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
        // A device's tile over a group: its frame is lit and named (js/groupmap.js).
        if (t.includes('text/carino-node') && !state.readOnly) showPaletteDropCue(getWorkspacePoint(e.clientX, e.clientY));
    });
    cc.addEventListener('dragleave', (e) => { if (!cc.contains(e.relatedTarget)) clearPaletteDropCue(); });
    document.addEventListener('dragend', () => clearPaletteDropCue());
    cc.addEventListener('drop', (e) => {
        const annStyle = e.dataTransfer.getData('text/carino-annotation');
        if (annStyle) { e.preventDefault(); spawnAnnotation({ at: getWorkspacePoint(e.clientX, e.clientY), style: annStyle, edit: true }); return; }
        const type = e.dataTransfer.getData('text/carino-node'); if (!type) return;
        e.preventDefault();
        clearPaletteDropCue();
        // Let go on a group's frame, or on a collapsed group: it goes straight in.
        const at = getWorkspacePoint(e.clientX, e.clientY), into = paletteGroupAt(at);
        spawnNode(type, { at, group: into ? into.gid : null });
    });
})();

// Double-click on empty canvas: drop a text note right there, editor open
// (a mouse's; a finger's double-tap zooms, below).
document.getElementById('networkCanvas').addEventListener('dblclick', (event) => {
    if (event.target.id !== 'networkCanvas') return;
    // The first click opened a collapsed group and its node went: the second
    // landed where it was, and is not a double-click on empty canvas.
    if (groupTapJustExpanded()) return;
    // A finger's double-tap zooms in about where it tapped and makes nothing:
    // a note and its editor (and a phone's keyboard) were too easy to drop by
    // accident. Notes stay on the palette's note buttons.
    if (fromTouch(event)) {
        // The second tap of a double-tap on a card (a note opens its editor,
        // pressAnnotation, js/ui.js): the first tap's redraw took the card
        // away, so this landed on the bare canvas, but it was no double-tap on
        // empty map and zooms nothing (Mobile batch 2).
        if (cardPressedWithin(event)) return;
        const r = document.getElementById('networkCanvas').getBoundingClientRect();
        zoomCameraAt(state.camera.zoom * 2, event.clientX - r.left, event.clientY - r.top);
        return;
    }
    spawnAnnotation({ at: getWorkspacePoint(event.clientX, event.clientY), text: '', edit: true });
});

const propertyBindings = [
    { key: 'name', id: 'propName' },
    { key: 'gw', id: 'propGw' },
    { key: 'dns', id: 'propDns' },
    { key: 'os', id: 'propOs' },
    { key: 'ports', id: 'propPorts' },
    { key: 'notes', id: 'propNotes' }
];

propertyBindings.forEach((binding) => {
    document.getElementById(binding.id).addEventListener('input', (event) => {
        if (!state.selectedId || state.selectedType !== 'node') return;

        const node = getNode(state.selectedId);
        if (!node) return;

        node[binding.key] = event.target.value;
        if (binding.key === 'name' && window.TopoTabs) TopoTabs.syncHead();   // the panel's head line names it

        saveTyping();         // the label follows each keystroke; the undo step waits for the field to be left
        renderTyped();
    });
});

// Opens the hardware-address line under every interface on this node. A
// node-level toggle rather than a per-row button because the interface row has
// no width left to give — see renderMacLine.
document.getElementById('addMacBtn').onclick = () => {
    if (!state.selectedId || state.selectedType !== 'node') return;
    const node = getNode(state.selectedId); if (!node) return;
    node.macOpen = !node.macOpen;
    renderSidebarData(node); save();
};
document.getElementById('addIfaceBtn').onclick = () => { if (!state.selectedId || state.selectedType !== 'node') return; const node = getNode(state.selectedId); if (!node) return; createIfaceFor(node); renderSidebarData(node); save();
renderNodeDiagnostics(node, drawnDiag(renderCanvasOnly())); };
document.getElementById('bondIfaceBtn').onclick = () => {
    if (!state.selectedId || state.selectedType !== 'node') return;
    const node = getNode(state.selectedId); if (!node) return;
    if (!createBond(node)) return;
    renderSidebarData(node); save(); renderNodeDiagnostics(node, drawnDiag(renderCanvasOnly()));
};
document.getElementById('deleteElementBtn').onclick = deleteSelected;
// For a set of devices the bulk panel applies to, Delete Selected shows what
// goes (and what the findings become) first; the Delete key does not ask.
document.getElementById('deleteSelectionBtn').onclick = deleteSelectionAsked;
document.getElementById('selOnlyNodesBtn').onclick = () => selectOnly('node');
document.getElementById('selOnlyLinksBtn').onclick = () => selectOnly('link');
// The buttons zoom about the middle of what is seen of the map (mapViewport:
// on a phone, between the bars over it; elsewhere the whole canvas).
const zoomCentred = (f) => { const v = mapViewport(); zoomCameraAt(state.camera.zoom * f, v.left + v.width / 2, v.top + v.height / 2); };
document.getElementById('zoomInBtn').onclick = () => zoomCentred(1.2);
document.getElementById('zoomOutBtn').onclick = () => zoomCentred(1 / 1.2);
document.getElementById('zoomFitBtn').onclick = () => fitToView();
// 1:1 on a phone is zoom 1 about the middle of the view, keeping what is
// there; anywhere wider it is still the reset to the world's corner, which
// the 0 key (it clicks this) has always done.
document.getElementById('zoomResetBtn').onclick = () => {
    if (phoneChrome()) { const v = mapViewport(); zoomCameraAt(1, v.left + v.width / 2, v.top + v.height / 2); return; }
    state.camera.x = 0; state.camera.y = 0; state.camera.zoom = 1; applyCamera();
};
// The map's background (css/app.css .map-ink): '' light, 'dark' (white
// outlines on black), 'blue' (a blueprint) or 'pcb' (the blueprint's ruled
// paper in circuit green). The button steps through them
// and is titled for the next one. A preference of this browser, like the
// view; the drawing and its exports are unchanged.
function setMapInk(mode) {
    const m = mode === true ? 'dark' : (MAP_INKS.includes(mode) ? mode : '');
    state.settings.mapInk = m;
    const box = document.getElementById('canvasContainer');
    box.classList.toggle('map-ink', !!m);
    box.classList.toggle('map-blue', m === 'blue');
    box.classList.toggle('map-pcb', m === 'pcb');
    const btn = document.getElementById('mapInkBtn');
    btn.setAttribute('aria-pressed', String(!!m));
    btn.dataset.ink = m || 'light';
    btn.title = t(MAP_INK_NEXT_TITLE[m]);
    btn.setAttribute('aria-label', btn.title);
}
const MAP_INK_NEXT = { '': 'dark', dark: 'blue', blue: 'pcb', pcb: '' };
const MAP_INK_NEXT_TITLE = { '': 'Dark background', dark: 'Blueprint background', blue: 'Circuit background', pcb: 'Light background' };
document.getElementById('mapInkBtn').onclick = () => { setMapInk(MAP_INK_NEXT[state.settings.mapInk || '']); saveSettings(); if (typeof renderSettings === 'function') renderSettings(); };
// New network, in the File menu, replaced the toolbar's Clear. Clear emptied
// the nodes and cables and nothing else — the card stayed attached (so the
// next Save overwrote the saved network with nothing), and the notes, the
// report header and the undo history of the old network stayed with the new
// one. A new network is a new document, kept from the start, and not an undo
// step. The one on screen is asked about only when closing it would lose it:
// a kept one has just been saved.
async function newNetwork() {
    if (!(await okToReplace(t('Start a new, empty network? The one on screen is not kept in this browser, so it will be closed.')))) return false;
    replaceDocument(EMPTY_DOC, { origin: 'new', claim: true });
    return true;
}
document.getElementById('newNetworkBtn').onclick = newNetwork;
// Copy link is the share path. It no longer writes the link into the address
// bar: the bar stays bare so the network is not in this browser's history, and
// the link exists only on the clipboard. The dialog offers a passphrase first
// (js/share.js) — sealed is the default, plain is a deliberate choice.
document.getElementById('copyUrlBtn').onclick = () => { save(); openShareDialog('doc'); };

// The trace controls in the Diagnostics tab write state.settings and are
// redrawn from it; nothing reads them back (see setTraceMode).
function syncTraceControls() {
    const box = document.getElementById('toggleTrace');
    const portBox = document.getElementById('tracePortToggle');
    const port = document.getElementById('tracePort');
    if (box) box.checked = !!state.settings.traceMode;
    if (portBox) portBox.checked = !!state.settings.tracePortOn;
    const vlanBox = document.getElementById('traceVlan');
    if (vlanBox) vlanBox.checked = state.settings.traceVlan !== false;
    // Only when it differs: rewriting a field the user is typing into moves the caret.
    if (port && port.value !== (state.settings.tracePort || '')) port.value = state.settings.tracePort || '';
    updateTracePortUi();
}
document.getElementById('toggleTrace').addEventListener('change', (event) => setTraceMode(event.target.checked));
// Dim the port field when a port is typed but the filter is switched off, so the
// "typed but ignored" state is visible rather than a silent no-op.
function updateTracePortUi() {
    const port = document.getElementById('tracePort');
    if (!port) return;
    const suspended = !state.settings.tracePortOn && String(state.settings.tracePort || '').trim() !== '';
    port.classList.toggle('suspended', suspended);
    port.title = suspended
        ? t('Port filter is off — this port is ignored. Toggle Port filter on to apply it.')
        : t('Port to test when the Port filter is on');
}
function onTraceControlsChanged() {
    updateTracePortUi();
    if (state.settings.traceMode) renderCanvasOnly();
    refreshSelectedNodeDiagnostics();
}
document.getElementById('tracePort').addEventListener('input', (event) => {
    // Typing a port arms the filter; emptying it disarms. The toggle then only
    // suspends/resumes, so you never lose what you typed.
    state.settings.tracePort = event.target.value;
    state.settings.tracePortOn = event.target.value.trim() !== '';
    document.getElementById('tracePortToggle').checked = state.settings.tracePortOn;
    onTraceControlsChanged();
});
document.getElementById('tracePortToggle').addEventListener('change', (event) => {
    state.settings.tracePortOn = event.target.checked;
    onTraceControlsChanged();
});
// The VLAN tick: unticked, the Trace walks every VLAN (as before VLANs were
// modelled). The checks never read it (calculateReachability, js/diagnostics.js).
document.getElementById('traceVlan').addEventListener('change', (event) => {
    state.settings.traceVlan = event.target.checked;
    onTraceControlsChanged();
});

// Encode a canvas to the requested image type, but name the file for what the
// canvas ACTUALLY produced. Safari gained canvas WebP only in v17 (2023); older
// WebKit silently hands back a PNG data URL for an unsupported type, so a naive
// "webp" export would save a PNG under a .webp name that some tools then refuse.
// Trust the returned MIME, not the request.
function encodeCanvas(canvas, requested) {
    const url = canvas.toDataURL(`image/${requested}`);
    const got = /^data:image\/([a-z0-9.+-]+)/i.exec(url);
    const actual = got ? got[1].toLowerCase() : 'png';
    return { url, ext: actual === 'jpeg' ? 'jpg' : actual };
}

// ---- Portable build files (.json; older ones were named .nettopo) ----
// The escape hatch for builds too big or too archival for a URL: a file has no
// length ceiling, travels as an email/chat attachment, and diffs in git. Same
// serializer as everything else, wrapped in a tiny self-identifying envelope:
// "$schema" first (topoSchemaUrl, js/model.js: the format and the document
// version), then `kind`, so the file can be recognised. Saved as
// TOPO_MEDIA_TYPE under a .json name.
function downloadJson(payload, filename) {
    saveBlob(new Blob([JSON.stringify(withTopoSchema(payload), null, 2)], { type: TOPO_MEDIA_TYPE }), filename);
}

// `version` is the envelope's own format and stays 1; the document's schema
// version is `doc.v` (DOC_VERSION), which is what an importer migrates from.
//
// This is the network's back-up: the file carries its identity (identifiedDoc)
// and its card's name, so importing it again updates that card instead of
// adding a second one, and exporting it counts as backing that card up on the
// landing, as the binder does for all of them. A read-only document goes out
// exactly as it arrived (outgoingDoc), identity and all.
function exportJsonFile() {
    if (!state.nodes.length) { showToast(t('Nothing to export. Add at least one node first.')); return; }
    const doc = state.readOnly ? outgoingDoc() : identifiedDoc(serializeDoc());
    const name = docDisplayName();
    const payload = Object.assign({ kind: 'nettopology', version: 1 }, name ? { name } : {}, { doc });
    // A back-up folder picked in Settings takes it (js/backupdir.js); else the download.
    if (typeof saveBackupJson === 'function') saveBackupJson(payload, `${docFileStem()}.json`);
    else downloadJson(payload, `${docFileStem()}.json`);
    // Backed up: the landing stops counting it as changed, and what went into
    // the file is the card's new baseline for "changes since" (js/changes.js).
    if (isKept()) { recordBuildExport(state.libraryId, doc.updated); takeSnapshot(state.libraryId, 'backup', doc); }
    if (landingIsOpen()) renderLanding();
}

// Accept both the enveloped file we write and a bare { nodes, links } — the same
// shape a decoded share URL holds — so a build is importable however it was saved.
function docFromImported(parsed) {
    if (parsed && parsed.doc && Array.isArray(parsed.doc.nodes)) return parsed.doc;
    if (parsed && Array.isArray(parsed.nodes)) return parsed;
    return null;
}

// Load a parsed build object onto the canvas. Split from the file reading so the
// swap logic is testable without a FileReader in the way. Resolves to whether
// it took. opts.fileName names the card when the file itself does not.
//
// A file is kept: opening one is choosing to work on it here. A file whose
// network is already a card here (your own back-up, or a colleague's edit of
// a network you sent) is offered as a merge into that card (js/mergedoors.js),
// a replacement, or a copy — never silently as a second card, which is what
// re-importing used to do. A file whose network is not here can be opened as
// its own network or merged into one of yours.
async function applyImportedDoc(parsed, opts = {}) {
    // A binder is a library, not a document — it merges into the saved networks
    // and leaves the canvas alone. Checked first because a binder also has a
    // `sites` array full of things that look like documents, and because this
    // is the one door: the drop zone, "Open a file" and the File menu's
    // "Open a file…" all arrive here, and the file itself says which it is.
    const binder = binderFromImported(parsed);
    // Its networks go through the binder merge (js/mergedoors.js): restore
    // points first, the clean three-way merges on their own, the rest asked
    // about in one summary.
    if (binder) return applyImportedBinder(parsed, { fileName: opts.fileName });
    // A Topo server's backup (js/backupfile.js): it is unlocked first, then
    // comes back here as a network, with opts.backup set.
    if (typeof isBackupFile === 'function' && isBackupFile(parsed)) return openBackupFile(parsed, { fileName: opts.fileName });
    const doc = docFromImported(parsed);
    if (!doc) { showToast(t('That file does not look like a Topo build or binder.'), 'err'); return false; }
    const ident = docIdentity(doc);
    const newer = migrateDoc(doc).newer;
    // Asked first, about the network on screen: everything below replaces it.
    if (!(await okToReplace(t('Replace the current canvas with this build?')))) return false;
    // Read after okToReplace, which writes the open card's last edit: the
    // card compared and kept as a restore point is the card as it is now.
    const known = ident.id ? libraryEntry(ident.id) : null;
    const knownDocBefore = known ? known.doc : null;
    if (newer) {
        // From a newer Topo: opened read-only and not stored, as everywhere
        // else (outgoingDoc). The file is still the copy to keep.
        replaceDocument(doc, { origin: 'file' });
    } else if (known) {
        // Merge is the main answer (js/mergedoors.js): three-way when the
        // copy it was taken from is held here, else two-way. Never for a
        // template's or a block's card, or one from a newer Topo.
        const mergeable = !known.template && !known.block && !migrateDoc(known.doc).newer;
        const ctx = mergeable ? await mergeContext(known.id, doc, ident) : null;
        // A backup (opts.backup) is not read into the address history: the
        // question is restoring it.
        const choice = await askAboutKnownCopy({ doc, updated: ident.updated }, known, { title: opts.backup ? t('Restore a backup') : t('Open a file'), history: !opts.backup, ctx });
        if (!choice) return false;
        if (choice === 'merge') {
            const res = await mergeCopyInto(known.id, doc, { ident, ctx, source: opts.source || opts.fileName || '', fileName: opts.fileName, reason: opts.reason, note: opts.note, replaceAsked: true });
            if (res && res.ok && landingIsOpen()) landingHandledDocument();
            return !!(res && res.ok);
        }
        // An older back-up read into the card's address history (js/trail.js):
        // the card and the canvas stay as they are.
        if (choice === 'history') {
            const result = readIntoTrail(known.id, doc, ident.updated);
            showToast(readIntoTrailText(result, known.name), result === 'added' ? 'ok' : 'warn');
            if (landingIsOpen()) renderLanding();
            return result === 'added' || result === 'known';
        }
        if (choice === 'update') {
            // What it held is kept first (js/restore.js); Cancel, when that
            // cannot be stored, leaves everything as it was.
            if (!(await keepRestorePoints([known.id], opts.reason || (opts.fileName ? 'Before opening {file}' : 'Before opening a file'), { fileName: opts.fileName }))) return false;
            // The card stays what it was: a template's file brought back
            // updates the template, it does not turn it into a network.
            const result = importBinderSites([Object.assign({ id: known.id, name: known.name, created: known.created, updated: ident.updated }, revisionFields(ident), { doc: stripIdentity(doc) },
                known.template ? { template: true } : {}, known.block ? { block: true } : {})], { replace: [known.id] });
            if (!result) { showToast(t('Could not save — browser storage is unavailable (private mode or full).'), 'err'); return false; }
        }
        if (choice === 'copy') openImportedAsNewCard(doc, t('{name} (copy)', { name: known.name }), null);
        else replaceDocument(libraryEntry(known.id).doc, { libraryId: known.id, origin: 'library' });
        // Updated from a file holding a report this network had not open: the
        // provider's banner (js/providermode.js).
        if (choice === 'update' && typeof providerMergeArrival === 'function') providerMergeArrival(knownDocBefore);
    } else {
        // A network not here: its own network (the main answer), or merged
        // into one of yours (js/mergedoors.js), the technician's file of
        // part of a site brought into the site's network.
        if (mergeTargets().length) {
            const how = await askChoice(t('This file holds a network that is not in this browser yet.'), {
                title: t('Open a file'),
                choices: [{ id: 'merge', label: t('Merge into a network…') }, { id: 'open', label: t('Open as its own network'), primary: true }]
            });
            if (!how) return false;
            if (how === 'merge') {
                const target = await pickMergeTarget(null);
                if (!target) return false;
                const res = await mergeCopyInto(target, doc, { ident, source: opts.source || opts.fileName || '', fileName: opts.fileName, reason: opts.reason, note: opts.note, replaceAsked: true });
                if (res && res.ok && landingIsOpen()) landingHandledDocument();
                return !!(res && res.ok);
            }
        }
        const named = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : '';
        // A file Topo named (topo_acme_casa-roma_2026-11-09.json) names the
        // card after its site part, not after the whole file name.
        const stem = String(opts.fileName || '').replace(/(\.nettopo)?(\.json)?$/i, '').trim();
        const fromName = nameFromTopoFileName(stem);
        const fromFile = fromName === null ? stem : fromName;
        if (!openImportedAsNewCard(doc, named || fromFile, ident.id, ident.updated, !named)) return false;
    }
    // "Open a file" is one of the landing's four doors, and the file reader
    // resolves long after the click — so the landing steps aside here, where
    // the document is known to have loaded, rather than optimistically there.
    if (landingIsOpen()) landingHandledDocument();
    return true;
}

// A file's network as a new card (under the id it carries, when it has one),
// opened and kept. Stored as the file holds it, like a binder site, and
// rewritten by the serializer with the first edit.
// Its revision comes along (js/revisions.js): the card is that revision. As
// a copy (no id given) it is a new network started from it: base only.
function openImportedAsNewCard(doc, name, id, updated, nameAuto = false) {
    const site = (doc.report && typeof doc.report.site === 'string' && doc.report.site.trim()) || '';
    const ident = docIdentity(doc);
    const revs = id ? revisionFields(ident) : revisionFields({ base: ident.rev || ident.base });
    const result = importBinderSites([Object.assign({ id: id || mintLibraryId(), name: name || site, updated: updated || Date.now() }, revs, { doc: stripIdentity(doc) })]);
    if (!result || !result.storedIds.length) {
        // Not stored: still opened, as it always was, but not kept.
        showToast(t('Could not save — browser storage is unavailable (private mode or full).'), 'err');
        replaceDocument(doc, { origin: 'file' });
        return true;
    }
    const key = result.storedIds[0];
    if (nameAuto && !name) {
        const lib = loadLibrary();
        if (lib[key]) { lib[key].nameAuto = true; persistLibrary(lib); }
    }
    replaceDocument(libraryEntry(key).doc, { libraryId: key, origin: 'file' });
    return true;
}

// A file that is not Topo's own (a NetBox export, a CSV, a zip) goes to
// Import… instead of failing to parse (js/importui.js, docs/SCOPE.md D114).
const isTopoParsed = (p) => !!(docFromImported(p) || binderFromImported(p) || (typeof isBackupFile === 'function' && isBackupFile(p)));
function importJsonFile(file) {
    if (window.TopoImportUI && /\.(csv|tsv|txt|xml|zip|rsc|unf|cfg)$/i.test(file.name || '')) { TopoImportUI.openImport([file]); return; }
    const reader = new FileReader();
    reader.onload = () => {
        let parsed;
        try { parsed = JSON.parse(reader.result); } catch (e) {
            if (window.TopoImportUI) { TopoImportUI.openImport([file]); return; }
            showToast(t('That file is not valid JSON.'), 'err'); return;
        }
        if (window.TopoImportUI && !isTopoParsed(parsed)) { TopoImportUI.openImport([file]); return; }
        applyImportedDoc(parsed, { fileName: file.name });
    };
    reader.onerror = () => showToast(t('Could not read that file.'), 'err');
    reader.readAsText(file);
}

// Rasterise the canvas to a data URL, cropped to the drawing plus padding.
// Split from handleExport so the site report can embed the same picture the
// export menu saves — one code path, so the diagram in the report cannot drift
// from the diagram in the PNG. Resolves to null when there is nothing to draw.
// `scale` exists for the binder report, which rasterises every site in the
// binder in one go: at the export's 4x a twelve-site estate is a lot of canvas
// for pictures that are printed two to a page. Omitted everywhere else, so the
// PNG export and the single-site report are byte-for-byte what they were.
// scale: pixels per drawing unit (4 when not given), or a function of the
// drawing's width and height in units that returns one, so a caller can cap
// a very large drawing's pixels before the canvas is made (the report does).
function captureCanvasImage(format, scale) {
    const drawn = canvasSvgMarkup(typeof scale === 'function' ? scale : (Number.isFinite(scale) && scale > 0 ? scale : 4));
    if (!drawn) return Promise.resolve(null);
    const { minX, minY, width: exportWidth, height: exportHeight, scale: SCALE } = drawn;
    const url = URL.createObjectURL(new Blob([drawn.markup], { type: 'image/svg+xml;charset=utf-8' })), img = new Image();

    return new Promise((resolve, reject) => {
        img.onload = () => {
            const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
            canvas.width = exportWidth * SCALE; canvas.height = exportHeight * SCALE;
            ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = '#f8fafc'; ctx.scale(SCALE, SCALE);
            for (let x = ((-minX) % GRID_SNAP + GRID_SNAP) % GRID_SNAP; x < exportWidth; x += GRID_SNAP) {
                for (let y = ((-minY) % GRID_SNAP + GRID_SNAP) % GRID_SNAP; y < exportHeight; y += GRID_SNAP) {
                    ctx.beginPath(); ctx.arc(x, y, 1.5, 0, Math.PI * 2); ctx.fill();
                }
            }
            ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(img, 0, 0, exportWidth * SCALE, exportHeight * SCALE);
            const out = encodeCanvas(canvas, format);
            URL.revokeObjectURL(url);
            resolve({ url: out.url, ext: out.ext, width: canvas.width, height: canvas.height, minX, minY, scale: SCALE });
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not rasterise the canvas.')); };
        img.src = url;
    });
}

// The drawing as a standalone SVG document, cropped to the drawing plus
// padding: what the PNG/WEBP export rasterises and what the SVG export saves,
// so the two cannot disagree. -> { markup, minX, minY, width, height } in
// drawing units, the markup sized `scale` times that, or null when there is
// nothing to draw.
//
// Built from a detached copy of the canvas. It used to re-point the live
// canvas (its transform, size and viewBox), serialize it and put the camera
// back, so a throw in between left the map cropped and zoomed to the export,
// and every export cost a redraw. The copy is never in the page: the map is
// not touched, and nothing needs putting back.
//
// The drawing only. The ✕ on a selected device or cable is a control of the
// editor, not part of the network, so it is left out of the picture; so is the
// selection itself (the copy is drawn as if nothing were picked), and so is
// what a reduced view hides, since the file carries no stylesheet to hide it.
function canvasSvgMarkup(scale = 1) {
    flushTypedRender();   // an export never reads a drawing a frame behind the typing
    if (!state.nodes.length) return null;
    const PADDING = 90, NODE_HALF_SIZE = 24, LABEL_EXTRA_BOTTOM = 42;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    // Where each device is drawn: a device folded into a collapsed group is
    // not drawn at its own x and y but at its group's node (mapPointsOf,
    // js/groupmap.js), so a group spread wide does not leave empty margin.
    mapPointsOf(state.nodes).forEach((node) => {
        minX = Math.min(minX, node.x - NODE_HALF_SIZE); minY = Math.min(minY, node.y - NODE_HALF_SIZE);
        maxX = Math.max(maxX, node.x + NODE_HALF_SIZE); maxY = Math.max(maxY, node.y + NODE_HALF_SIZE + LABEL_EXTRA_BOTTOM);
    });
    // Text notes count toward the bounds too — measure the rendered group so a
    // note sitting outside the node cluster is not cropped out of the export.
    state.annotations.forEach((a) => {
        const el = document.getElementById(`ui-ann-${a.id}`);
        const bb = el ? el.getBBox() : { width: 120, height: 30 };
        minX = Math.min(minX, a.x); minY = Math.min(minY, a.y);
        maxX = Math.max(maxX, a.x + bb.width); maxY = Math.max(maxY, a.y + bb.height);
    });
    // So do the group frames (js/groupmap.js): nested ones reach well above
    // the devices, and the padding alone cut off the outermost tab.
    const frames = groupFrameBounds();
    if (frames) {
        minX = Math.min(minX, frames.minX); minY = Math.min(minY, frames.minY);
        maxX = Math.max(maxX, frames.maxX); maxY = Math.max(maxY, frames.maxY);
    }

    minX -= PADDING; minY -= PADDING; maxX += PADDING; maxY += PADDING;
    const exportWidth = Math.max(1, Math.ceil(maxX - minX)), exportHeight = Math.max(1, Math.ceil(maxY - minY));
    const asked = typeof scale === 'function' ? scale(exportWidth, exportHeight) : scale;
    scale = Number.isFinite(asked) && asked > 0 ? asked : 1;

    const svg = document.getElementById('networkCanvas').cloneNode(true);
    // The page's pixel pin (pinCanvasSize) is not the file's size.
    svg.style.removeProperty('width'); svg.style.removeProperty('height');
    if (!svg.getAttribute('style')) svg.removeAttribute('style');
    svg.querySelector('#workspace').setAttribute('transform', `translate(${-minX}, ${-minY}) scale(1)`);
    svg.setAttribute('width', exportWidth * scale); svg.setAttribute('height', exportHeight * scale); svg.setAttribute('viewBox', `0 0 ${exportWidth} ${exportHeight}`);
    // A group's ▾ and a collapsed rack's Open rack (js/groupmap.js) are
    // controls too; its frame and tab are drawing. So is a host badge's
    // chevron and tap target; its count of guests is drawing.
    svg.querySelectorAll('.node-delete, .grp-toggle, .grp-rack-open, .host-fold-chev, .host-badge > .grp-toggle-hit, .pv-tip, .node-problem, .node-status').forEach((el) => el.remove());
    // Provider mode's ring round the report's devices is the view's, not the drawing's.
    svg.querySelectorAll('.inc-hit').forEach((el) => el.classList.remove('inc-hit'));
    svg.querySelectorAll('.node-sel').forEach((el) => el.classList.remove('node-sel'));
    // A selection is the editor's, not the network's: the copy is drawn as if
    // nothing were picked (restLook, js/ui.js), and what only a selection shows goes.
    svg.querySelectorAll('[data-sel-only]').forEach((el) => el.remove());
    svg.querySelectorAll('[data-rest]').forEach((el) => {
        let rest; try { rest = JSON.parse(el.getAttribute('data-rest')); } catch (e) { rest = null; }
        if (rest) Object.keys(rest).forEach((k) => (rest[k] == null ? el.removeAttribute(k) : el.setAttribute(k, String(rest[k]))));
        el.removeAttribute('data-rest');
    });
    // The same for text: a tooltip naming the selection reads as at rest.
    svg.querySelectorAll('[data-rest-text]').forEach((el) => {
        el.textContent = el.getAttribute('data-rest-text');
        el.removeAttribute('data-rest-text');
    });
    // What a reduced view hides is hidden by the page's stylesheet
    // (body.simple-mode [data-adv], css/app.css), which the file does not
    // carry: the picture holds what the person exporting it sees. The class,
    // not isReduced(), because the class is what the rule keys on.
    if (document.body.classList.contains('simple-mode')) svg.querySelectorAll('[data-adv]').forEach((el) => el.remove());
    // With the ▾ gone, its seat at the tab's left end would be an empty gap.
    svg.querySelectorAll('.grp-frame .grp-tab').forEach((tab) => {
        const pill = tab.querySelector('.grp-tab-pill'), icon = tab.querySelector('.grp-tab-icon'), text = tab.querySelector('.grp-tab-text');
        if (!pill || !icon || !text) return;
        pill.setAttribute('width', String(Math.max(20, Number(pill.getAttribute('width')) - GM_TAB_TOGGLE_W)));
        icon.setAttribute('transform', 'translate(8, -6)');
        text.setAttribute('x', '24');
    });

    let markup = new XMLSerializer().serializeToString(svg);
    if (!markup.match(/^<svg[^>]+xmlns="http\:\/\/www\.w3\.org\/2000\/svg"/)) markup = markup.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
    return { markup, minX, minY, width: exportWidth, height: exportHeight, scale };
}

// Vector export (plan, "Vector SVG export"): the same drawing the PNG holds,
// as an SVG file that stays sharp at any size and opens in a drawing tool or
// a browser. It is the drawing with its own background (the PNG paints one
// under it; an SVG would otherwise be transparent), its own size in pixels
// at 1:1, and the site's name as its title. Nothing in it points outside the
// file: the glyphs are inline and the fonts are generic families.
function canvasSvgFile() {
    const drawn = canvasSvgMarkup(1);
    if (!drawn) return null;
    const doc = new DOMParser().parseFromString(drawn.markup, 'image/svg+xml');
    const root = doc.documentElement;
    const NS = 'http://www.w3.org/2000/svg';
    const bg = doc.createElementNS(NS, 'rect');
    bg.setAttribute('width', String(drawn.width)); bg.setAttribute('height', String(drawn.height));
    bg.setAttribute('fill', '#f8fafc');
    root.insertBefore(bg, root.firstChild);
    const name = docDisplayName();
    if (name) {
        const title = doc.createElementNS(NS, 'title');
        title.textContent = name;
        root.insertBefore(title, root.firstChild);
    }
    // The class only styles the live map (css/app.css); the file has no stylesheet.
    root.removeAttribute('class');
    return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(root)}\n`;
}

function exportSvgFile() {
    if (!state.nodes.length) { showToast(t('Nothing to export. Add at least one node first.')); return; }
    let markup;
    try { markup = canvasSvgFile(); } catch (e) { console.warn('Could not build the SVG:', e); }
    if (!markup) { showToast(t('Could not export image.'), 'err'); return; }
    saveBlob(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }), `${docFileStem()}.svg`);
}

function handleExport(format) {
    if (!state.nodes.length) { showToast(t('Nothing to export. Add at least one node first.')); return; }
    captureCanvasImage(format).then((out) => {
        saveBlob(dataUrlToBlob(out.url), `${docFileStem()}.${out.ext}`);
    }).catch(() => showToast(t('Could not export image.'), 'err'));
}

document.getElementById('exportPngBtn').onclick = () => handleExport('png');
document.getElementById('exportWebpBtn').onclick = () => handleExport('webp');
document.getElementById('exportSvgBtn').onclick = exportSvgFile;
document.getElementById('exportJsonBtn').onclick = exportJsonFile;
document.getElementById('restorePointsBtn').onclick = () => openRestoreDialog(state.libraryId);
document.getElementById('networkLogBtn').onclick = () => openLogDialog(isKept() ? state.libraryId : null);
document.getElementById('importFileBtn').onclick = () => document.getElementById('importFileInput').click();

// ---- Landing ----
// js/library.js owns the store, the cards and the overlay; this is the wiring,
// kept beside the export menu because the same two doors (a file, a saved
// network) are reachable from both.
document.getElementById('myNetworksBtn').onclick = () => openLanding(false);
document.getElementById('binderExportBtn').onclick = exportBinder;
// js/report.js owns the dialog and the document; this is only the wiring.
document.getElementById('binderReportBtn').onclick = openBinderReportDialog;
document.getElementById('binderLinkBtn').onclick = copyBinderLink;
document.getElementById('guestKeepAllBtn').onclick = () => keepGuestSites(guestSites());
document.getElementById('guestDismissBtn').onclick = dismissGuestBinder;
document.getElementById('binderRebindBtn').onclick = rebindBinderFile;
document.getElementById('saveNetworkBtn').onclick = keepThisNetwork;
// The bar on the canvas (renderDocBar in js/library.js) and the storage banner.
document.getElementById('docBarKeep').onclick = keepThisNetwork;
document.getElementById('docBarName').onclick = renameOpenNetwork;
document.getElementById('storageBackupBtn').onclick = exportJsonFile;
document.getElementById('storageBackupAllBtn').onclick = exportBinder;
document.getElementById('landingNewBtn').onclick = (e) => { e.stopPropagation(); startNewNetwork(); };
document.getElementById('landingOpenFileBtn').onclick = (e) => { e.stopPropagation(); document.getElementById('importFileInput').click(); };
// A link pasted in (js/share.js, D366): the menu's and the landing's.
document.getElementById('openLinkBtn').onclick = () => openLinkDialog();
document.getElementById('landingOpenLinkBtn').onclick = (e) => { e.stopPropagation(); openLinkDialog(); };
document.getElementById('landingAddBtn').onclick = () => {
    // The dialog sits a layer below the landing, so the landing has to leave
    // first — and it leaves as a dismissal, since nothing has been built yet
    // and "Start empty" is one of the dialog's answers.
    closeLanding();
    openAddDevices({ mode: 'new' });
};
document.getElementById('landingExampleBtn').onclick = () => {
    const prof = PROFILES[state.settings.profile];
    replaceDocument(templatesData[(prof && prof.template) || 'house'] || templatesData.house, { origin: 'template' });
    landingHandledDocument();
};

// The drop zone. A build file arriving from a colleague is the same act as
// opening one, so it lands in the same box, and clicking the box's background
// opens the picker — a convenience for the mouse, never the only way in (the
// buttons inside stop propagation so they do not also trigger it).
//
// dragover must preventDefault or the browser navigates away to the dropped
// file, which loses the page. The counter is because dragenter/dragleave fire
// for every child element the pointer crosses: without it the border flickers
// off the moment the cursor passes over the heading.
(function () {
    const zone = document.getElementById('landingDrop');
    let depth = 0;
    const paint = (on) => zone.classList.toggle('drag', on);
    zone.onclick = () => document.getElementById('importFileInput').click();
    zone.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; paint(true); });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    zone.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) paint(false); });
    zone.addEventListener('drop', (e) => {
        e.preventDefault(); depth = 0; paint(false);
        const files = e.dataTransfer.files ? [...e.dataTransfer.files] : [];
        // Several files at once are an export set: Import… reads them together.
        if (files.length > 1 && window.TopoImportUI) TopoImportUI.openImport(files);
        else if (files[0]) importJsonFile(files[0]);   // owns the parse, the alerts and the swap
    });
})();

// ---- Site report ----
// The one export that is a document rather than a copy of the drawing, so it
// asks who it is for first. js/report.js owns the fields, the model and the
// layout; this is only the wiring.
document.getElementById('reportBtn').onclick = () => {
    if (!state.nodes.length) { showToast(t('Nothing to report on yet. Add at least one device first.')); return; }
    openReportDialog();
};
document.getElementById('reportCancelBtn').onclick = () => closeReportDialog();
document.getElementById('reportDialog').onclick = (e) => {
    // Click the backdrop to dismiss, unless a header was typed: that is kept
    // only on Download or Print, and Cancel and Esc still close.
    if (e.target.id === 'reportDialog' && !reportHeaderEdited()) closeReportDialog();
};
// The dialog shows the report as it goes (refreshReportPreview, js/report.js):
// Download saves it and closes the dialog, Print prints the preview.
const reportAction = (fn) => async () => {
    const btns = ['reportBuildBtn', 'reportPrintBtn'].map((id) => document.getElementById(id));
    btns.forEach((b) => { if (b) b.disabled = true; });
    try { await fn(); }
    catch (err) { console.warn('Could not build the report:', err); showToast(t('Could not build the report.'), 'err'); }
    finally { btns.forEach((b) => { if (b) b.disabled = false; }); }
};
document.getElementById('reportBuildBtn').onclick = reportAction(downloadReportFromDialog);
document.getElementById('reportPrintBtn').onclick = reportAction(printReportFromDialog);

// The File menu's opening and closing is carino-ui.js's (shared .cs-menu);
// its items keep the handlers wired above.
document.getElementById('importFileInput').onchange = (event) => {
    const file = event.target.files[0];
    if (file) importJsonFile(file);
    event.target.value = ''; // let the same file be re-picked
};

// Browser back/forward swaps the document wholesale (a shared URL, say), so the
// edit timeline for the old document no longer applies — start a fresh one.
// initHistory() only when the document actually changed. The binder branch
// deliberately leaves the canvas alone, and resetting the timeline for a
// document still being edited threw away every undo step with nothing to show
// for it.
//
// A handler can outlive its entry: load() waits on the unlock dialog for an
// 'e~' link, and Back/Forward meanwhile starts another handler. Only the
// latest one goes on to draw and fit.
let _popRun = 0;
window.addEventListener('popstate', async () => {
    abandonUnlock();   // a sealed link still asking was for the entry just left
    parkPendingSaves();   // they were for the entry that was just left
    unparkLiveDoc();      // and this one may have had its own parked on the way out
    const nav = ++_popRun;
    const before = JSON.stringify(serializeDoc());
    await load();
    if (nav !== _popRun) return;   // a newer Back/Forward has taken over
    renderCanvasOnly();
    if (JSON.stringify(serializeDoc()) !== before) { fitToView(null, { initial: true }); initHistory(); }
    applyArrivalFocus();   // an '#asset/<tag>' typed over the page: centre on it after the fit
});

// The pill on the map counts the open findings and opens their tab
// (js/diagnostics.js, "The Findings tab").
document.getElementById('conflictPill').onclick = () => openFindingsTab();


// The Networks tab's own lists. Its saved templates are library cards, which
// are not readable until boot has opened the store below; they are drawn
// again then.
renderLibrary();
renderShortcutHelp();
loadSettings();
setMapInk(state.settings.mapInk);
// '?profile=<name>' (or the legacy '?simple') also selects a home profile —
// unlike the '#<profile>' hash it composes with a shared diagram hash, so one
// link can carry both the network and the profile.
{
    const params = new URLSearchParams(window.location.search);
    const p = PROFILES[params.get('profile')] ? params.get('profile') : (params.has('simple') ? 'simple' : null);
    if (p) { state.settings.profile = p; state.settings.advanced = false; saveSettings(); }
    // A plain visit — no hash, no profile param — always opens the full
    // editor, whatever view was persisted. Reduced views are entered
    // explicitly: '#simple' / '#imagenology' / '?profile=' / the mode picker.
    // A shared link, or a mid-edit reload (the document is in history.state
    // now, not the hash), keeps the persisted view so a refresh never flips a
    // simple-mode user to full.
    else if (!window.location.hash && !liveEntry()) state.settings.advanced = true;
    // Locale: '?lang=' (persisted — intake links hand a Spanish clinic a
    // Spanish wizard) > saved choice > browser language > English.
    const urlLang = resolveLocale(params.get('lang'));
    if (urlLang) { state.settings.lang = urlLang; saveSettings(); }
    setLocale(state.settings.lang || resolveLocale(navigator.language) || 'en');
}
applyLocale();
showLibraryTab(state.settings.libraryTab || 'nodes');
// Boot may need to decompress a shared "~" link, so await it before drawing.
(async () => {
    try {
        // A locked browser (js/idlelock.js, D214, D215): nothing is read, not
        // the library, not the tab's network, not the server, until someone
        // unlocks. Not locked: it starts watching for idle time and goes on.
        if (window.TopoLock) await TopoLock.gate();
        // Before anything reads the library: the landing's cards, a reload's
        // card (load()), the saved templates. IndexedDB opens asynchronously,
        // and the old store's cards are merged into it on the way (js/library.js).
        await openLibraryStore();
        // The baselines for "changes since the last back-up" (js/changes.js).
        // Not awaited: a card shows its line once they arrive.
        openSnapshotStore();
        // The address history kept beside each card (js/trail.js), the same way.
        openTrailStore();
        // The restore points kept before outside changes (js/restore.js), the same way.
        openRestoreStore();
        // The revisions of copies that left, kept to find a returning copy's
        // base (js/revisions.js), the same way.
        openRevisionStore();
        // A Topo server, when this page was served by one (js/server.js):
        // nothing at all otherwise. Not awaited; it draws its own section.
        if (typeof openServerClient === 'function') openServerClient();
        // Saved templates from before they were cards have to be in it.
        migrateUserTemplates();
        renderUserTemplates();
        // Before load(), because a refresh of a binder link has to find its
        // shelf already in hand — openBinderLink() only runs for the hash that
        // carried it, and a plain reload of a doc hash must still show it.
        restoreGuestBinder();
        await load(); renderCanvasOnly(); fitToView(null, { initial: true });
        applyArrivalFocus(); // '#asset/<tag>': the device it found, centred once the map is fitted
        initHistory(); // the loaded document is the floor of the undo timeline, not a step
        syncTraceControls();
        // The first-run welcome (js/welcome.js, D141): on a plain first
        // start only; it decides for itself. Not awaited: it may ask the
        // desktop app a question first.
        if (window.TopoWelcome) TopoWelcome.atBoot().catch((e) => console.warn('welcome', e));
    } finally {
        // Boot has decided: either the landing is up and keeps the chrome hidden
        // on its own, or this is the editor and its controls belong on screen.
        // In a finally because a half-booted editor is still usable, while an
        // invisible one is not.
        document.body.classList.remove('chrome-pending');
        // For anything that has to wait for boot to have decided — the test
        // runners start their suites on it (tests/run.sh).
        window.dispatchEvent(new Event('topo:ready'));
    }
})();

// "Saved · 3m ago" ages while the page sits open. Twice a minute is as fine
// as the wording gets, and nothing is read unless a kept network is open.
setInterval(() => { if (isKept() && !landingIsOpen()) renderDocBar(); }, 30000);

// ---- Fleet language switcher (carino-lang.js) ----
// The bridge lives in js/i18n.js, which owns the dictionary and the locale: it
// listens for 'carino:langchange', switches the dictionary, then calls
// applyLocale(lang) below to re-render and persist the choice.

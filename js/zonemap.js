// ---- Security zones on the map (document v22; docs/security-zones-plan.md, stage 4) ----
// Drawn by drawCanvas (js/ui.js) right after the subnet zones, full editor
// only (the layers are data-adv; the Simple views show nothing of it, open
// question 3). Three things, each a picture of doc.zones and never stored:
//   1. a region per zone: a solid tinted box round the devices that lie in it
//      (zoneRegions, js/model.js: behind its interfaces, the firewall left
//      out), in the bottom layer (#layer-szones, under the subnet zones and
//      the group frames), with a name tab "INSIDE · R1" on its top edge;
//   2. a chip on each of the firewall's cables, by the firewall: its port and
//      the zone it is in ("Fa0/0 · INSIDE"), or "no zone" on a zone firewall,
//      so the boundary can be seen where it is; a port with no address of its
//      own reads "trunk" (its sub-interfaces' zones decide);
//   3. with a zone firewall selected, an arrow from zone tab to zone tab for
//      each rule that lets traffic through: solid for inspect, dashed for
//      pass, the ports on it when the rule names some. A drop draws nothing.
// The colour is the zone's own slot (zone.color) or, unset, one the zone's
// device and name hash to, none repeated while eight are free (as the subnet
// zones' are, zoneInkSlots).
const SZ_PAD = 64;   // round a region's devices: wider than a subnet zone's, so one fits inside
// The short names classroom diagrams use: Fa0/0, Gi0/1, Se4/0.
const SZ_SHORT = [[/^tengigabitethernet/i, 'Te'], [/^gigabitethernet/i, 'Gi'], [/^fastethernet/i, 'Fa'], [/^ethernet/i, 'Et'], [/^serial/i, 'Se'], [/^port-channel/i, 'Po'], [/^vlan/i, 'Vl']];
function szShortName(name) {
    const s = String(name || '').trim();
    for (const [re, short] of SZ_SHORT) if (re.test(s) && /\d/.test(s)) return s.replace(re, short);
    return s;
}
const SZ_NS = 'http://www.w3.org/2000/svg';
const szEl = (tag, attrs) => { const e = document.createElementNS(SZ_NS, tag); Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v)); return e; };

// Each zone's colour slot: its own, else hashed from its device and name.
function szSlots(zones) {
    const hash = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
    const out = new Map(), used = new Set(zones.filter((z) => Number.isInteger(z.color)).map((z) => z.color));
    zones.forEach((z) => { if (Number.isInteger(z.color)) out.set(z.id, z.color); });
    zones.filter((z) => !out.has(z.id)).sort((a, b) => (a.device + a.name).localeCompare(b.device + b.name)).forEach((z) => {
        let i = hash(`${z.device}:${z.name.toLowerCase()}`) % ZONE_INKS.length;
        if (used.size < ZONE_INKS.length) while (used.has(i)) i = (i + 1) % ZONE_INKS.length;
        used.add(i); out.set(z.id, i);
    });
    return out;
}

// The regions to draw: each zone with the devices on the map that lie in it
// (a device folded into a collapsed group drawn as that group's node).
function securityZonesToDraw(gv) {
    if (!Array.isArray(state.zones) || !state.zones.length) return [];
    return withLookupPass(() => {
        const regions = zoneRegions();
        const stand = new Map();
        const shown = (n) => {
            const gid = gv && gv.hidden.get(n.id);
            const hid = !gid && gv && gv.guestHidden.get(n.id);
            if (hid) return getNode(hid) || n;
            if (!gid) return n;
            if (!stand.has(gid)) { const b = gv.folds.find((x) => x.group.id === gid); stand.set(gid, { id: `group:${gid}`, x: b ? b.x : n.x, y: b ? b.y : n.y }); }
            return stand.get(gid);
        };
        const out = [];
        state.zones.forEach((z) => {
            const fw = getNode(z.device);
            if (!fw) return;
            const nodes = [...new Set(state.nodes.filter((n) => (regions.get(n.id) || []).includes(z)).map(shown))];
            if (!nodes.length) return;
            const box = { minX: Math.min(...nodes.map((n) => n.x)), minY: Math.min(...nodes.map((n) => n.y)), maxX: Math.max(...nodes.map((n) => n.x)), maxY: Math.max(...nodes.map((n) => n.y)) };
            out.push({ zone: z, fw, nodes, box });
        });
        return out;
    });
}

// The whole drawing. layers: { regions, labels }; avoid: the boxes a tab keeps
// off (the subnet zones' list, which this adds its tabs to); tabs: the tab
// boxes placed so far (subnet zones'), which a Wi-Fi chip keeps off.
// -> { tabs: Map zoneId -> tab centre } for the arrows (and the suite).
function drawSecurityZones(gv, layers, avoid, tabs) {
    const drawn = securityZonesToDraw(gv);
    const centres = new Map();
    if (!Array.isArray(state.zones) || !state.zones.length) return { tabs: centres };
    const slots = szSlots(state.zones);
    drawn.forEach(({ zone, fw, box }) => {
        const slot = slots.get(zone.id), hue = ZONE_HUES[slot];
        const x1 = box.minX - SZ_PAD, y1 = box.minY - SZ_PAD, x2 = box.maxX + SZ_PAD, y2 = box.maxY + SZ_PAD + 30;
        const g = szEl('g', { class: 'sz-region', 'data-zone': zone.id });
        g.style.setProperty('--zc', ZONE_INKS[slot]);
        g.appendChild(szEl('rect', { x: x1, y: y1, width: x2 - x1, height: y2 - y1, rx: 24,
            fill: `hsla(${hue}, 70%, 50%, 0.04)`, stroke: `hsla(${hue}, 60%, 42%, 0.55)`, 'stroke-width': 3 }));
        layers.regions.appendChild(g);
        // The name tab, on the top edge where nothing else is (zoneTagPlace).
        const words = `${zoneLabel(zone)} · ${locPlainName(fw)}`;
        const at = zoneTagPlace({ x1, y1, x2 }, words, avoid());
        const tag = szEl('g', { class: 'sz-tag', 'data-zone': zone.id, 'data-adv': '' });
        tag.style.setProperty('--zc', ZONE_INKS[slot]);
        tag.style.pointerEvents = 'none';
        const text = szEl('text', { x: at.x, y: at.y, 'font-size': 11, 'font-family': 'monospace', 'font-weight': 'bold', fill: `hsla(${hue}, 70%, 30%, 1)` });
        text.textContent = words;
        tag.appendChild(text);
        layers.labels.appendChild(tag);
        try {
            const bb = measuredTextBox(text);
            tag.insertBefore(szEl('rect', { x: bb.x - 6, y: bb.y - 3, width: bb.width + 12, height: bb.height + 6, rx: 4,
                fill: '#f8fafc', 'fill-opacity': 0.95, stroke: `hsla(${hue}, 60%, 42%, 0.7)`, 'stroke-width': 1.5 }), text);
            const tb = { x1: bb.x - 6, y1: bb.y - 3, x2: bb.x + bb.width + 6, y2: bb.y + bb.height + 3 };
            tabs.push(tb); avoid().push(tb);
            centres.set(zone.id, { x: (tb.x1 + tb.x2) / 2, y: (tb.y1 + tb.y2) / 2, h: tb.y2 - tb.y1 });
        } catch (e) { centres.set(zone.id, { x: at.x, y: at.y, h: 14 }); }
    });
    drawZoneChips(gv, layers.labels, slots);
    const sel = state.selectedType === 'node' ? getNode(state.selectedId) : null;
    if (sel && isZoneFirewall(sel)) drawZoneArrows(sel, layers.labels, centres);
    return { tabs: centres };
}

// 2. A chip on each cable of a zone firewall, near the firewall.
function drawZoneChips(gv, layer, slots) {
    const fwIds = new Set(state.zones.map((z) => z.device));
    state.links.forEach((l) => {
        if (gv && gv.covered && gv.covered.has(l.id)) return;
        [l.source, l.target].forEach((id) => {
            if (!fwIds.has(id)) return;
            const fw = getNode(id), far = getNode(l.source === id ? l.target : l.source);
            if (!fw || !far || (gv && (gv.hidden.has(id) || gv.guestHidden.has(id)))) return;
            const ifaceId = ifaceIdOn(l, id);
            const iface = (fw.interfaces || []).find((i) => i.id === ifaceId);
            const zone = zoneOfIface(fw, ifaceId);
            // A port with no address of its own (a trunk to sub-interfaces or
            // VLAN interfaces) is no unzoned port: its subnets' interfaces decide.
            const l3 = ifaceId ? l3IfaceFor(fw, ifaceId) : null;
            const trunk = !zone && !(l3 && parseValidCIDR(l3.ip));
            const dx = far.x - fw.x, dy = far.y - fw.y, len = Math.hypot(dx, dy);
            if (len < 120) return;   // no room on a short cable
            const words = `${iface ? szShortName(iface.name) : '—'} · ${zone ? zoneLabel(zone) : trunk ? t('trunk') : t('no zone')}`;
            // Just past the firewall's card and the name and addresses under
            // it (46 each side, 28 above, 66 below: the tabs' avoid box),
            // grown by the chip's own half size, along the cable.
            const ux = dx / len, uy = dy / len, halfW = words.length * 2.8 + 4, halfH = 8;
            const tx = Math.abs(ux) > 1e-6 ? (46 + halfW) / Math.abs(ux) : Infinity;
            const ty = Math.abs(uy) > 1e-6 ? ((uy > 0 ? 66 : 28) + halfH) / Math.abs(uy) : Infinity;
            const d = Math.min(Math.min(tx, ty) + 4, len / 2), x = fw.x + ux * d, y = fw.y + uy * d;
            const g = szEl('g', { class: `sz-chip${zone ? '' : trunk ? ' sz-chip-trunk' : ' sz-chip-none'}`, 'data-link': l.id, 'data-device': id, 'data-adv': '' });
            g.style.pointerEvents = 'none';
            const slot = zone ? slots.get(zone.id) : null;
            if (zone) g.style.setProperty('--zc', ZONE_INKS[slot]);
            const text = szEl('text', { x, y: y + 3, 'text-anchor': 'middle', 'font-size': 9, 'font-family': 'monospace', 'font-weight': 'bold',
                fill: zone ? `hsla(${ZONE_HUES[slot]}, 70%, 28%, 1)` : trunk ? '#475569' : '#b91c1c' });
            text.textContent = words;
            g.appendChild(text);
            layer.appendChild(g);
            try {
                const bb = measuredTextBox(text);
                g.insertBefore(szEl('rect', { x: bb.x - 4, y: bb.y - 2, width: bb.width + 8, height: bb.height + 4, rx: 7,
                    fill: '#ffffff', stroke: zone ? `hsla(${ZONE_HUES[slot]}, 60%, 42%, 0.8)` : trunk ? '#94a3b8' : '#dc2626', 'stroke-width': 1 }), text);
            } catch (e) { /* getBBox unavailable */ }
        });
    });
}

// 3. The rules of the selected zone firewall, tab to tab.
function drawZoneArrows(fw, layer, centres) {
    // A selection's (data-sel-only): an export draws the map as at rest.
    const g = szEl('g', { class: 'sz-arrows', 'data-device': fw.id, 'data-adv': '', 'data-sel-only': '' });
    g.style.pointerEvents = 'none';
    const defs = szEl('defs');
    const marker = szEl('marker', { id: 'szArrowHead', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
    marker.appendChild(szEl('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#334155' }));
    defs.appendChild(marker); g.appendChild(defs);
    zonesOn(fw).forEach((from) => (from.rules || []).forEach((r) => {
        if (r.action === 'drop' || r.to === ZONE_SELF) return;
        const a = centres.get(from.id), b = centres.get(r.to);
        if (!a || !b) return;
        // Bowed to the right of its direction, so a rule each way draws two arrows.
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
        const bow = Math.min(80, len / 4), cx = mx - (dy / len) * bow, cy = my + (dx / len) * bow;
        const sy = a.y + (b.y > a.y ? a.h / 2 : -a.h / 2), ey = b.y + (b.y > a.y ? -b.h / 2 : b.h / 2);
        const path = szEl('path', { class: `sz-arrow sz-${r.action}`, 'data-from': from.id, 'data-to': r.to, d: `M${a.x},${sy} Q${cx},${cy} ${b.x},${ey}`,
            fill: 'none', stroke: '#334155', 'stroke-width': 2, 'marker-end': 'url(#szArrowHead)' });
        if (r.action === 'pass') path.setAttribute('stroke-dasharray', '7 5');
        g.appendChild(path);
        if (r.ports) {
            const label = szEl('text', { class: 'sz-arrow-ports', x: (a.x + 2 * cx + b.x) / 4, y: (sy + 2 * cy + ey) / 4 - 4, 'text-anchor': 'middle', 'font-size': 10, 'font-family': 'monospace', fill: '#334155' });
            label.textContent = r.ports;
            g.appendChild(label);
        }
    }));
    layer.appendChild(g);
}

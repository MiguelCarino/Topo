// ---- Security zones: the editor (document v22; docs/security-zones-plan.md, stage 3) ----
// The dialog behind Export -> Security zones: one card per zone firewall (a
// device with zones, doc.zones in js/model.js), each zone with its name and
// interfaces, and the rule grid, rows the zone traffic comes from and columns
// the zone it goes to (and the firewall itself). "Does A reach B?" and the
// Trace obey them (js/diagnostics.js, js/tracetarget.js). Like the address
// lists, it documents a firewall: Topo reads and writes none.
// Also the Zone line under each interface of a routing device in its panel
// (ifaceLine, called by js/ui.js), opened by the + Zone button there and shown
// by itself once the device has zones. Full editor only. Every change is one
// undo step.
(function () {
    'use strict';
    const $ = (id) => document.getElementById(id);
    // Devices whose Zone lines were opened with + Zone (not kept in the file).
    const opened = new Set();

    // A device that can be a zone firewall: one that routes (a router, a
    // firewall, an L3 switch, an edge gateway, a VPN gateway), not a cloud.
    const canBeFirewall = (n) => !!n && isRoutingDevice(n.type) && n.type !== 'cloud';
    const firewalls = () => state.nodes.filter((n) => isZoneFirewall(n)).sort((a, b) => locPlainName(a).localeCompare(locPlainName(b)));
    const ifaceName = (node, iface) => iface.name || iface.id;

    // An edit: one undo step, the map redrawn (a trace or an answer on screen
    // follows), the dialog and the selected device's panel too.
    function change(fn) {
        if (typeof readOnlyRefuses === 'function' && readOnlyRefuses()) return false;
        fn();
        state.zones = normalizeZones(serializeZones(state.zones, state.nodes) || [], state.nodes);
        save(); renderCanvasOnly();
        if (window.TopoTraceTarget && TopoTraceTarget.refresh) TopoTraceTarget.refresh();
        render();
        const sel = state.selectedType === 'node' ? getNode(state.selectedId) : null;
        if (sel && typeof renderSidebarData === 'function') renderSidebarData(sel);
        return true;
    }
    // A name the device does not use yet, whatever the case.
    function freeName(device, want) {
        const taken = new Set(zonesOn(device).map((z) => z.name.toLowerCase()));
        if (want && !taken.has(want.toLowerCase())) return want;
        let n = zonesOn(device).length + 1, name;
        do { name = t('Zone {n}', { n: n++ }); } while (taken.has(name.toLowerCase()));
        return name;
    }
    // A new zone on a device -> its id, or null (the limit, or read-only).
    function addZone(deviceId, name, members) {
        const device = getNode(deviceId);
        if (!canBeFirewall(device) || state.zones.length >= ZONE_MAX) return null;
        const id = nextId('sz');
        const ok = change(() => {
            const keep = (members || []).filter((m) => (device.interfaces || []).some((i) => i.id === m));
            // An interface is in one zone: it leaves the one it was in.
            zonesOn(device).forEach((z) => { if (z.members) z.members = z.members.filter((m) => !keep.includes(m)); });
            state.zones.push(Object.assign({ id, name: freeName(device, name), device: device.id }, keep.length ? { members: keep } : {}));
        });
        return ok ? id : null;
    }
    // An interface into a zone (or none: zoneId null).
    function setIfaceZone(device, ifaceId, zoneId) {
        return change(() => {
            zonesOn(device).forEach((z) => {
                const m = (z.members || []).filter((x) => x !== ifaceId);
                if (z.id === zoneId) m.push(ifaceId);
                if (m.length) z.members = m; else delete z.members;
            });
        });
    }
    // The rule from one zone to another (or 'self'): action '' removes it.
    function setRule(from, to, action, ports) {
        return change(() => {
            const rules = (from.rules || []).filter((r) => r.to !== to);
            if (action) rules.push(Object.assign({ to, action }, ports && action !== 'drop' ? { ports } : {}));
            if (rules.length) from.rules = rules; else delete from.rules;
        });
    }

    // ---- The Zone line under an interface (the device's panel) ----
    // -> an element, or null when it is not shown: a routing device in the
    // full editor, opened with + Zone or holding zones already.
    function ifaceLine(node, iface) {
        if (!canBeFirewall(node) || isReduced() || !(opened.has(node.id) || isZoneFirewall(node))) return null;
        const row = document.createElement('div');
        row.className = 'if-row if-sub if-zone';
        const tick = document.createElement('span'); tick.className = 'if-tick'; tick.textContent = '↳';
        const label = document.createElement('span'); label.className = 'if-tick'; label.textContent = 'zone';
        const pick = document.createElement('select');
        pick.className = 'select if-in if-zone-in';
        pick.setAttribute('aria-label', `${t('Security zone')} · ${ifaceName(node, iface)}`);
        pick.disabled = !!state.readOnly;
        const opt = (value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; return o; };
        pick.appendChild(opt('', t('No zone')));
        zonesOn(node).forEach((z) => pick.appendChild(opt(z.id, zoneLabel(z))));
        if (state.zones.length < ZONE_MAX) pick.appendChild(opt('+', t('New zone…')));
        const now = zoneOfIface(node, iface.id);
        pick.value = now ? now.id : '';
        pick.onchange = async () => {
            if (pick.value !== '+') { setIfaceZone(node, iface.id, pick.value || null); return; }
            pick.value = now ? now.id : '';
            const name = await askPrompt(t('The new zone\'s name (INSIDE, OUTSIDE, DMZ…)'), { title: t('New security zone'), value: freeName(node) });
            if (name && name.trim()) addZone(node.id, name.trim().slice(0, ZONE_NAME_MAX), [iface.id]);
        };
        row.append(tick, label, pick);
        return row;
    }
    // + Zone in the Interfaces header: the lines opened or closed on this device.
    function toggleLines(node) {
        if (!node) return;
        if (opened.has(node.id)) opened.delete(node.id); else opened.add(node.id);
        if (typeof renderSidebarData === 'function') renderSidebarData(node);
    }
    // The header button, shown on a routing device in the full editor.
    function syncHeader(node) {
        const b = $('addZoneBtn');
        if (!b) return;
        const show = canBeFirewall(node) && !isReduced();
        b.classList.toggle('hidden', !show);
        b.setAttribute('aria-pressed', String(show && (opened.has(node.id) || isZoneFirewall(node))));
    }

    // ---- The dialog ----
    function cellSelect(from, to, self, ro) {
        const rule = (from.rules || []).find((r) => r.to === to) || null;
        const wrap = document.createElement('div'); wrap.className = 'sz-cell';
        const pick = document.createElement('select'); pick.className = 'select sz-act';
        const opt = (value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; pick.appendChild(o); };
        // Between two zones no rule is a drop; to the firewall itself it passes.
        opt('', self ? t('Allow (no rule)') : t('Drop'));
        opt('inspect', t('Inspect'));
        opt('pass', t('Pass one way'));
        if (self) opt('drop', t('Drop'));
        pick.value = rule ? (rule.action === 'drop' && !self ? '' : rule.action) : '';
        pick.disabled = ro;
        const ports = document.createElement('input');
        ports.type = 'text'; ports.className = 'input sz-ports'; ports.spellcheck = false; ports.disabled = ro;
        ports.placeholder = t('All ports'); ports.value = rule && rule.ports ? rule.ports : '';
        ports.classList.toggle('hidden', !(rule && rule.action !== 'drop'));
        if (ports.value && !fieldOk.ports(ports.value)) ports.classList.add('bad');
        const fromName = zoneLabel(from), toName = to === ZONE_SELF ? t('this device') : zoneLabel(zoneById(to));
        pick.setAttribute('aria-label', t('{from} → {to}', { from: fromName, to: toName }));
        ports.setAttribute('aria-label', t('Ports, {from} → {to}', { from: fromName, to: toName }));
        pick.onchange = () => setRule(from, to, pick.value, pick.value === 'inspect' || pick.value === 'pass' ? ports.value.trim() : '');
        ports.onchange = () => { if (rule && rule.action !== 'drop') setRule(from, to, rule.action, ports.value.trim()); };
        wrap.append(pick, ports);
        return wrap;
    }
    function ruleGrid(device, zones, ro) {
        const table = document.createElement('table'); table.className = 'sz-grid';
        const cap = document.createElement('caption'); cap.className = 'prop-lbl'; cap.textContent = t('Rules: from the zone on the left to the zone above');
        const head = document.createElement('tr');
        head.appendChild(document.createElement('th'));
        zones.forEach((z) => { const th = document.createElement('th'); th.scope = 'col'; th.textContent = zoneLabel(z); head.appendChild(th); });
        const selfTh = document.createElement('th'); selfTh.scope = 'col'; selfTh.textContent = t('This device'); head.appendChild(selfTh);
        table.append(cap, head);
        zones.forEach((from) => {
            const tr = document.createElement('tr');
            const th = document.createElement('th'); th.scope = 'row'; th.textContent = zoneLabel(from); tr.appendChild(th);
            zones.forEach((to) => {
                const td = document.createElement('td');
                if (to === from) { td.className = 'sz-same'; td.textContent = t('Passes'); td.title = t('Within one zone, traffic passes.'); }
                else td.appendChild(cellSelect(from, to.id, false, ro));
                tr.appendChild(td);
            });
            const td = document.createElement('td'); td.appendChild(cellSelect(from, ZONE_SELF, true, ro)); tr.appendChild(td);
            table.appendChild(tr);
        });
        return table;
    }
    function zoneBlock(device, zone, ro) {
        const el = document.createElement('div');
        el.className = 'sz-zone'; el.dataset.zone = zone.id;
        const head = document.createElement('div'); head.className = 'al-head';
        const name = document.createElement('input');
        name.type = 'text'; name.className = 'input al-name sz-name'; name.value = zone.name || ''; name.maxLength = ZONE_NAME_MAX; name.disabled = ro;
        name.setAttribute('aria-label', t('Zone name'));
        name.onchange = () => {
            const v = name.value.trim();
            const clash = zonesOn(device).some((z) => z !== zone && z.name.toLowerCase() === v.toLowerCase());
            if (!v || clash) { name.value = zone.name; if (clash) showToast(t('{name} already has a zone called {zone}.', { name: locPlainName(device), zone: v }), 'warn'); return; }
            change(() => { zone.name = v; });
        };
        const count = document.createElement('span'); count.className = 'al-count';
        const held = withLookupPass(() => { let n = 0; zoneRegions().forEach((list) => { if (list.includes(zone)) n++; }); return n; });
        count.textContent = tn(held, '1 device behind it', '{n} devices behind it');
        head.append(name, count);
        const box = document.createElement('fieldset');
        box.className = 'al-refs sz-members';
        const legend = document.createElement('legend'); legend.className = 'prop-lbl'; legend.textContent = t('Interfaces');
        box.appendChild(legend);
        const ifaces = (device.interfaces || []);
        if (!ifaces.length) { const none = document.createElement('span'); none.className = 'dlg-dim'; none.textContent = t('This device has no interfaces.'); box.appendChild(none); }
        ifaces.forEach((i) => {
            const lab = document.createElement('label'); lab.className = 'prop-check al-ref';
            const tick = document.createElement('input'); tick.type = 'checkbox'; tick.value = i.id; tick.disabled = ro;
            tick.checked = (zone.members || []).includes(i.id);
            tick.onchange = () => setIfaceZone(device, i.id, tick.checked ? zone.id : null);
            const word = document.createElement('span');
            const other = zoneOfIface(device, i.id);
            word.textContent = ifaceName(device, i) + (i.ip ? ` · ${i.ip}` : '') + (other && other !== zone ? ` (${zoneLabel(other)})` : '');
            lab.append(tick, word);
            box.appendChild(lab);
        });
        el.append(head, box);
        if (!ro) {
            const del = document.createElement('button');
            del.type = 'button'; del.className = 'link-btn quiet al-del'; del.textContent = t('Delete zone');
            del.onclick = () => change(() => {
                state.zones = state.zones.filter((z) => z.id !== zone.id);
                state.zones.forEach((z) => { if (z.rules) { z.rules = z.rules.filter((r) => r.to !== zone.id); if (!z.rules.length) delete z.rules; } });
            });
            el.append(del);
        }
        return el;
    }
    function card(device, ro) {
        const el = document.createElement('div');
        el.className = 'net-card sz-card'; el.dataset.device = device.id;
        const title = document.createElement('h3'); title.className = 'sz-title';
        const go = document.createElement('button'); go.type = 'button'; go.className = 'link-btn sz-device'; go.textContent = locPlainName(device);
        go.title = t('Select it on the map');
        go.onclick = () => { close(); select(device.id, 'node'); if (typeof focusOnMap === 'function') focusOnMap({ type: 'node', id: device.id }); };
        title.appendChild(go);
        el.appendChild(title);
        const zones = zonesOn(device);
        zones.forEach((z) => el.appendChild(zoneBlock(device, z, ro)));
        if (zones.length > 1 || (zones.length === 1 && (zones[0].rules || []).length)) el.appendChild(ruleGrid(device, zones, ro));
        else if (zones.length === 1) { const p = document.createElement('p'); p.className = 'dlg-dim'; p.textContent = t('Add a second zone to say what may go from one to the other.'); el.appendChild(p); }
        if (!ro && state.zones.length < ZONE_MAX) {
            const add = document.createElement('button'); add.type = 'button'; add.className = 'btn sz-add'; add.textContent = t('+ Add a zone');
            add.onclick = () => addZone(device.id);
            el.appendChild(add);
        }
        return el;
    }
    // The devices that could take zones and have none yet.
    function syncAddRow(ro) {
        const pick = $('zonesDevicePick'), row = $('zonesAddRow');
        if (!pick || !row) return;
        const free = state.nodes.filter((n) => canBeFirewall(n) && !isZoneFirewall(n)).sort((a, b) => locPlainName(a).localeCompare(locPlainName(b)));
        const held = pick.value;
        pick.textContent = '';
        free.forEach((n) => { const o = document.createElement('option'); o.value = n.id; o.textContent = locPlainName(n); pick.appendChild(o); });
        if (free.some((n) => n.id === held)) pick.value = held;
        row.classList.toggle('hidden', ro || !free.length || state.zones.length >= ZONE_MAX);
    }
    function render() {
        const body = $('zonesBody');
        if (!body || $('zonesDialog').hidden) return;
        const ro = !!state.readOnly;
        const focus = document.activeElement && document.activeElement.closest ? document.activeElement.closest('.sz-zone') : null;
        const at = focus ? focus.dataset.zone : null;
        body.textContent = '';
        const fws = firewalls();
        fws.forEach((d) => body.appendChild(card(d, ro)));
        $('zonesEmpty').classList.toggle('hidden', fws.length > 0);
        syncAddRow(ro);
        if (at) { const again = body.querySelector(`.sz-zone[data-zone="${CSS.escape(at)}"] .sz-name`); if (again) again.focus(); }
    }
    function open() {
        const scrim = $('zonesDialog');
        if (window.CarinoUI) CarinoUI.modal.open(scrim, {}); else scrim.hidden = false;
        render();
    }
    function close() {
        const scrim = $('zonesDialog');
        if (!scrim) return;
        if (window.CarinoUI && CarinoUI.modal.isOpen(scrim)) CarinoUI.modal.close(scrim, 'answered'); else scrim.hidden = true;
    }
    const scrim = $('zonesDialog');
    if (scrim) {
        scrim.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
        // A device's first zones: INSIDE on nothing yet; the user ticks them.
        $('zonesAddBtn').onclick = () => { const id = $('zonesDevicePick').value; if (id) addZone(id); };
        const item = $('zonesBtn');
        if (item) item.onclick = () => open();
    }
    const headBtn = $('addZoneBtn');
    if (headBtn) headBtn.onclick = () => { const n = state.selectedType === 'node' ? getNode(state.selectedId) : null; toggleLines(n); };
    window.TopoZones = { open, close, render, add: addZone, setIfaceZone, setRule, ifaceLine, syncHeader, toggleLines, canBeFirewall };
})();

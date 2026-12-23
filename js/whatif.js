// ---- What if this fails? (docs/SCOPE.md step 9a, D438; D468) ----
// Pick a device or a cable and ask what would go dark without it. The answer
// is read off the drawing alone, in the page, with nothing monitored: the
// cables are walked from the way out (the Internet cloud, or the router that
// faces it) with the failed thing taken away, and every device the walk no
// longer reaches is dimmed on the map and named in a bar. Two cables to the
// same place, a ring and a second uplink are ways round, because the walk
// finds them. A VM or a container goes with its host. A VPN tunnel carries
// nothing here, as for the monitors' upstream chains (js/checks.js): it
// depends on the way out it is asking about.
//
// A provider can be asked about too (docs/continuity-plan.md, D468): an
// internet, power or cloud provider, from its card. What fails depends on the
// service. A power company's devices stop, the ones inside the groups it
// powers included. An internet or cloud provider's own devices and cables
// fail (the line, the modem, the cloud on the map), and what is behind them
// loses its way out; a room it serves keeps its devices. The watched
// addresses reached through a device that goes dark, or credited to the
// provider asked about, are named as unreachable.
//
// Nothing is written to the document and nothing leaves the page. It ends
// when the selection moves off the thing asked about (Esc, a click on the
// map), when the button is pressed again or the bar is closed; a provider's
// answer ends with the bar, the button, or the provider going away.
(function () {
    'use strict';
    const $ = (id) => document.getElementById(id);
    let _asked = null;    // { type: 'node' | 'link' | 'provider', id }
    let _plan = null;     // the answer for the drawing as it is now
    const LIST_MAX = 24;
    // The services whose stopping stops the network (docs/continuity-plan.md
    // rule 3). IT support or a hardware vendor out of reach stops nothing.
    const PROVIDER_FAILS = ['internet', 'power', 'cloud'];

    const working = (n) => !!n && n.status !== 'retired' && n.status !== 'planned';

    // What a provider's failure takes away, on a document's records: a power
    // company the devices it covers (through their groups too), an internet
    // or cloud provider the devices and cables that name it themselves.
    // -> { type: 'provider', id, nodeIds, linkIds }
    function providerFailure(id, ctx = {}) {
        const providers = ctx.providers || state.providers;
        const p = providerById(id, providers);
        const service = p ? providerServiceOf(p) : 'other';
        const c = providerCovers(id, ctx);
        const devices = service === 'power' ? c.nodes : c.own;
        return { type: 'provider', id, nodeIds: devices.map((n) => n.id), linkIds: service === 'power' ? [] : c.links.map((l) => l.id) };
    }

    // The answer for a document: pure, so the suite and the report can ask it.
    // failed: { type: 'node' | 'link', id }, or a provider's failure
    // (providerFailure) with the devices and cables it takes away.
    // -> { kind: 'internet' | 'router' | 'rest', where (a device, for 'router'),
    //      failed, dark: Set of device ids that lose their way,
    //      down: Set of device ids that fail themselves, total: devices asked about }
    function whatIfPlan(nodes, links, failed) {
        const byId = new Map(nodes.filter(working).map((n) => [n.id, n]));
        const cables = (links || []).filter((l) => l && l.medium !== 'vpn' && l.source !== l.target && byId.has(l.source) && byId.has(l.target));
        const gone = new Set(failed.type === 'node' ? [failed.id] : failed.type === 'provider' ? (failed.nodeIds || []) : []);
        const cut = new Set(failed.type === 'link' ? [failed.id] : failed.type === 'provider' ? (failed.linkIds || []) : []);
        const adjOf = (skip) => {
            const adj = new Map();
            const add = (a, b) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(b); };
            cables.forEach((l) => {
                if (skip && (cut.has(l.id) || gone.has(l.source) || gone.has(l.target))) return;
                add(l.source, l.target); add(l.target, l.source);
            });
            return adj;
        };
        const walk = (adj, from) => {
            const seen = new Set(from);
            const queue = [...from];
            while (queue.length) (adj.get(queue.shift()) || []).forEach((nx) => { if (!seen.has(nx)) { seen.add(nx); queue.push(nx); } });
            return seen;
        };
        const before = adjOf(false), after = adjOf(true);
        const clouds = [...byId.values()].filter((n) => n.type === 'cloud').map((n) => n.id);
        const routers = [...byId.values()].filter((n) => n.type !== 'cloud' && isRoutingDevice(n.type)).map((n) => n.id);
        let kind, where = null, dark;
        const lost = (roots) => {
            const had = walk(before, roots), has = walk(after, roots.filter((id) => !gone.has(id)));
            return new Set([...had].filter((id) => !has.has(id) && !gone.has(id)));
        };
        if (clouds.length) { kind = 'internet'; dark = lost(clouds); }
        else if (routers.some((id) => !gone.has(id))) {
            // No cloud drawn: the first router that is not the failed thing stands for the way out.
            const root = routers.find((id) => !gone.has(id));
            kind = 'router'; where = byId.get(root); dark = lost([root]);
        } else {
            // Nothing to be cut off from but each other: the largest piece left is "the rest".
            kind = 'rest';
            const firstCut = cables.find((l) => cut.has(l.id));
            const start = [...gone].find((id) => byId.has(id)) || (firstCut && firstCut.source);
            const comp = start && byId.has(start) ? walk(before, [start]) : new Set();
            const pieces = [], left = new Set([...comp].filter((id) => !gone.has(id)));
            while (left.size) {
                const piece = walk(after, [left.values().next().value]);
                piece.forEach((id) => left.delete(id));
                pieces.push(piece);
            }
            pieces.sort((a, b) => b.size - a.size || ([...a].sort()[0] < [...b].sort()[0] ? -1 : 1));
            dark = new Set(pieces.slice(1).flatMap((p) => [...p]));
        }
        // A VM or a container goes with its host, however it is cabled.
        let grew = true;
        while (grew) {
            grew = false;
            byId.forEach((n) => {
                if (n.host && !gone.has(n.id) && !dark.has(n.id) && (gone.has(n.host) || dark.has(n.host))) { dark.add(n.id); grew = true; }
            });
        }
        const down = new Set([...gone].filter((id) => byId.has(id)));
        return { kind, where, failed, dark, down, total: byId.size - down.size };
    }

    // The watched addresses an answer takes away (pure): the ones reached
    // through a device that goes dark or fails, and, for a provider, the
    // ones credited to it. A watched address that names no way in and no
    // provider is never said to be lost.
    function whatIfWatch(plan, watch) {
        const providerId = plan.failed.type === 'provider' ? plan.failed.id : null;
        return (watch || []).filter((w) => w && ((w.via && (plan.dark.has(w.via) || plan.down.has(w.via)))
            || (providerId && Array.isArray(w.providers) && w.providers.includes(providerId))));
    }

    // Whom to call: the provider asked about, or the providers of the device
    // or the cable that failed (only theirs: nothing is inherited for a cable).
    function whatIfCall(failed, ctx = {}) {
        const providers = ctx.providers || state.providers;
        if (failed.type === 'provider') { const p = providerById(failed.id, providers); return p ? [p] : []; }
        if (failed.type === 'link') { const l = (ctx.links || state.links).find((x) => x.id === failed.id); return l ? linkProviders(l, providers) : []; }
        const n = (ctx.nodes || state.nodes).find((x) => x.id === failed.id);
        return n ? nodeProviders(n, ctx).map((r) => r.provider) : [];
    }
    const callText = (p) => [providerLabel(p), p.phone || p.email || ''].filter(Boolean).join(', ');

    const nameOf = (n) => (n && (n.name || n.id)) || '';
    function failedName(failed) {
        if (failed.type === 'provider') { const p = providerById(failed.id); return p ? providerLabel(p) : ''; }
        if (failed.type === 'node') return nameOf(getNode(failed.id));
        const l = getLink(failed.id);
        return l ? t('the cable between {a} and {b}', { a: nameOf(getNode(l.source)), b: nameOf(getNode(l.target)) }) : '';
    }
    // The answer in words: the sentence, then the devices by group, then
    // the outside services lost and whom to call.
    function whatIfWords(plan) {
        const provider = plan.failed.type === 'provider';
        const n = plan.dark.size;
        // A failed device is the one asked about; a provider's are listed,
        // but not a cloud it stands for (that is the way out, said below).
        const stoppedIds = provider ? new Set([...plan.down].filter((id) => { const d = getNode(id); return d && d.type !== 'cloud'; })) : new Set();
        const stopped = stoppedIds.size;
        const head = provider ? t('If {name} stops:', { name: failedName(plan.failed) }) : t('If {name} fails:', { name: failedName(plan.failed) });
        const lines = [];
        if (stopped) lines.push(tn(stopped, '1 device it looks after stops.', '{n} devices it looks after stop.'));
        if (n) {
            lines.push(plan.kind === 'rest' ? tn(n, '1 device is cut off from the rest.', '{n} devices are cut off from the rest.')
                : tn(n, '1 device loses its way to {where}.', '{n} devices lose their way to {where}.',
                    { where: plan.kind === 'internet' ? t('the internet') : nameOf(plan.where) }));
        }
        const lostWatch = whatIfWatch(plan, state.watch);
        if (!lines.length && !lostWatch.length) lines.push(t('nothing else is affected.'));
        const byGroup = new Map();
        state.nodes.forEach((d) => {
            if (!d || !(plan.dark.has(d.id) || stoppedIds.has(d.id))) return;
            const g = d.group && typeof groupById === 'function' ? groupById(d.group) : null;
            const key = g ? g.name || g.id : '';
            if (!byGroup.has(key)) byGroup.set(key, []);
            byGroup.get(key).push(nameOf(d));
        });
        let room = LIST_MAX;
        const rows = [];
        [...byGroup.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b))).forEach((key) => {
            if (room <= 0) return;
            const names = byGroup.get(key).slice(0, room);
            room -= names.length;
            rows.push((key ? `${key}: ` : '') + names.join(', '));
        });
        const listed = n + stopped;
        if (listed > LIST_MAX) rows.push(t('…and {n} more.', { n: listed - LIST_MAX }));
        if (lostWatch.length) {
            const names = lostWatch.slice(0, LIST_MAX).map((w) => (typeof watchLabel === 'function' ? watchLabel(w) : w.name || w.address));
            rows.push(t('Also unreachable: {list}.', { list: names.join(', ') })
                + (lostWatch.length > LIST_MAX ? ' ' + t('…and {n} more.', { n: lostWatch.length - LIST_MAX }) : ''));
        }
        // Whom to call, once something is affected.
        const call = n || stopped || lostWatch.length ? whatIfCall(plan.failed).map(callText) : [];
        if (call.length) rows.push(t('Call {who}.', { who: call.join('; ') }));
        return { head, line: joinSentences(lines), rows, lost: lostWatch };
    }

    function bar() {
        let b = $('whatIfBar');
        if (b) return b;
        b = document.createElement('div');
        b.id = 'whatIfBar';
        b.className = 'tt-bar wi-bar';
        b.setAttribute('role', 'status');
        b.setAttribute('aria-live', 'polite');
        b.hidden = true;
        b.addEventListener('click', (e) => { if (e.target.closest('[data-wi="close"]')) stop(); });
        document.body.appendChild(b);
        return b;
    }
    function renderBar() {
        const b = bar();
        if (!_plan) { if (!b.hidden) { b.hidden = true; b.innerHTML = ''; delete b.dataset.html; } return; }
        const w = whatIfWords(_plan);
        const bad = _plan.dark.size || (_plan.failed.type === 'provider' && _plan.down.size) || w.lost.length;
        const x = `<button type="button" class="tt-x" data-wi="close" aria-label="${escapeHtml(t('Close'))}" title="${escapeHtml(t('Close'))}">✕</button>`;
        const html = `<div class="tt-head"><div class="tt-lines"><p class="tt-line ${bad ? 'tt-no' : 'tt-ok'}">${escapeHtml(joinSentences([w.head, w.line]))}</p>`
            + w.rows.map((r) => `<p class="tt-why">${escapeHtml(r)}</p>`).join('') + `</div>${x}</div>`
            + `<p class="tt-note">${escapeHtml(t('From the map, not a live test.'))}</p>`;
        if (b.dataset.html !== html) { b.innerHTML = html; b.dataset.html = html; }
        b.hidden = false;
    }
    function renderButton() {
        const btn = $('whatIfBtn');
        if (!btn) return;
        const on = state.selection.size === 1 && (state.selectedType === 'node' || state.selectedType === 'link') && !!state.selectedId;
        btn.classList.toggle('hidden', !on);
        btn.textContent = t(_asked ? 'Stop asking' : 'What if this fails?');
        btn.setAttribute('aria-pressed', _asked ? 'true' : 'false');
    }

    // May this provider be asked about? Internet, power and cloud providers
    // that look after something on the map or have a watched address
    // credited to them (docs/continuity-plan.md rule 3).
    function providerAskable(p) {
        if (!p || !PROVIDER_FAILS.includes(providerServiceOf(p))) return false;
        const f = providerFailure(p.id);
        return f.nodeIds.length + f.linkIds.length > 0
            || (state.watch || []).some((w) => Array.isArray(w.providers) && w.providers.includes(p.id));
    }

    // Every drawing asks first (drawCanvas, js/ui.js): the answer follows the
    // document as it is edited, and ends with the selection.
    function refresh() {
        if (_asked) {
            if (_asked.type === 'provider') {
                const p = providerById(_asked.id);
                if (!p || !providerAskable(p)) _asked = null;
            } else {
                const there = _asked.type === 'node' ? getNode(_asked.id) : getLink(_asked.id);
                const held = state.selection.size === 1 && state.selectedType === _asked.type && state.selectedId === _asked.id;
                if (!there || !held) _asked = null;
            }
        }
        _plan = _asked ? whatIfPlan(state.nodes, state.links, _asked.type === 'provider' ? providerFailure(_asked.id) : _asked) : null;
        renderBar();
        renderButton();
        return _plan;
    }
    function start(type, id) {
        if (type !== 'node' && type !== 'link' && type !== 'provider') return null;
        if (type === 'provider' && !providerAskable(providerById(id))) return null;
        if (window.TopoTraceTarget) TopoTraceTarget.clear();
        // A provider's answer is about the whole map: nothing stays selected
        // (the selection would end it, or be mistaken for what is asked about).
        if (type === 'provider' && state.selection.size && typeof select === 'function') select(null, null);
        _asked = { type, id };
        if (typeof renderCanvasOnly === 'function') renderCanvasOnly(); else refresh();
        return _plan;
    }
    function stop() {
        if (!_asked) return;
        _asked = null;
        if (typeof renderCanvasOnly === 'function') renderCanvasOnly(); else refresh();
    }
    function toggle() {
        if (_asked) { stop(); return; }
        if (state.selection.size === 1 && state.selectedId) start(state.selectedType, state.selectedId);
    }

    // ---- If something fails: the site report's section (D468) ----
    // Each point whose failure stops something, read off the map as above:
    // the internet, power and cloud providers that can be asked about, each
    // cable into an internet cloud, each routing device, and each switch that
    // takes at least CONTINUITY_SWITCH_MIN devices with it. A point that
    // stops nothing is left out; the rest come biggest first. Plain data,
    // never markup (js/report.js draws it).
    const CONTINUITY_SWITCH_MIN = 3, CONTINUITY_NAMES_MAX = 6;
    function continuityPlan() {
        const nodes = state.nodes, links = state.links, watch = state.watch || [];
        const byId = new Map(nodes.filter(working).map((n) => [n.id, n]));
        const rows = [];
        const add = (failed, what, label, min = 1) => {
            const plan = whatIfPlan(nodes, links, failed);
            const stopped = failed.type === 'provider' ? [...plan.down].filter((id) => byId.get(id).type !== 'cloud') : [];
            const ids = [...stopped, ...plan.dark];
            const lost = whatIfWatch(plan, watch);
            if (ids.length < min && !lost.length) return;
            // A backup line is said only where the way out is what failed.
            const cut = new Set(failed.type === 'link' ? [failed.id] : failed.linkIds || []);
            const outward = plan.kind === 'internet' && (what === 'cable' || (what === 'provider' && failed.service === 'internet') || what === 'router');
            const backup = outward ? links.some((l) => l && l.uplink === 'backup' && !cut.has(l.id) && !plan.down.has(l.source) && !plan.down.has(l.target)) : null;
            rows.push({ what, label, service: failed.service || null, failed: { type: failed.type, id: failed.id }, devices: ids.length,
                names: ids.slice(0, CONTINUITY_NAMES_MAX).map((id) => nameOf(byId.get(id))), lost: lost.map(watchLabel), backup,
                call: whatIfCall(failed).map((p) => ({ name: providerLabel(p), reach: [p.phone, p.email].filter(Boolean).join(' · ') })) });
        };
        (state.providers || []).filter(providerAskable).forEach((p) => {
            add(Object.assign(providerFailure(p.id), { service: providerServiceOf(p) }), 'provider', providerLabel(p));
        });
        links.forEach((l) => {
            if (!l || l.medium === 'vpn' || !byId.has(l.source) || !byId.has(l.target)) return;
            if (byId.get(l.source).type !== 'cloud' && byId.get(l.target).type !== 'cloud') return;
            add({ type: 'link', id: l.id }, 'cable', t('the cable between {a} and {b}', { a: nameOf(byId.get(l.source)), b: nameOf(byId.get(l.target)) }));
        });
        byId.forEach((n) => {
            if (n.type !== 'cloud' && isRoutingDevice(n.type)) add({ type: 'node', id: n.id }, 'router', nameOf(n));
            else if (n.type === 'switch') add({ type: 'node', id: n.id }, 'switch', nameOf(n), CONTINUITY_SWITCH_MIN);
        });
        return rows.sort((a, b) => b.devices - a.devices || b.lost.length - a.lost.length);
    }

    window.TopoWhatIf = {
        plan: whatIfPlan, words: whatIfWords, watchLost: whatIfWatch, callFor: whatIfCall, continuity: continuityPlan,
        providerFailure, providerAskable, PROVIDER_FAILS,
        start, stop, toggle, refresh,
        asked: () => _asked,
        now: () => _plan,
        // How the map draws a device and a cable while an answer is up.
        nodeClass: (id, folded) => {
            if (!_plan) return '';
            if (_plan.down.has(id)) return ' wi-failed';
            if (_plan.dark.has(id) || (folded && folded.length && folded.every((x) => _plan.dark.has(x.id)))) return ' wi-dark';
            return '';
        },
        linkClass: (link) => {
            if (!_plan) return '';
            if ((_plan.failed.type === 'link' && _plan.failed.id === link.id)
                || (_plan.failed.type === 'provider' && (_plan.failed.linkIds || []).includes(link.id))) return 'wi-failed-link';
            const out = (id) => _plan.dark.has(id) || _plan.down.has(id);
            return out(link.source) || out(link.target) ? 'wi-dark-link' : '';
        }
    };
    const btn = $('whatIfBtn');
    if (btn) btn.onclick = () => toggle();
})();

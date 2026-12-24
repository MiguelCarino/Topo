// ---- Every tab follows the selection (docs/SCOPE.md D471) ----
// The owner's words: "whenever selecting a node, each tab should show the
// information related to such node or nodes." With one or several devices,
// a cable or a group's frame selected, each panel about the whole network
// (Subnets, Groups, Wi-Fi, Providers, Watched, Findings, Problems) narrows to
// what concerns the selection, under one line that says so ("Showing 2 of 9
// for Router-1") with Show all, which brings the full list back until the
// selection changes. Nothing for the selection: the line says that instead
// ("Nothing here for Router-1"), and the tab stays where it is.
//
// Where the selection came from decides. One made from a line inside one of
// those panels (Select members, a finding's line, a report's place) keeps
// the list that panel shows, so the list never moves under the pointer that
// clicked it, until the selection changes again or the panel is left; every
// other panel follows it as usual. One made anywhere else (the map, the
// table, the search box, the keyboard, a script) narrows them all. An empty
// selection is the full list.
//
// What a tab narrows to (the renderers ask TopoScope.current()):
//   devices  the selected devices, and a selected cable's two ends: the
//            Subnets, Groups, Watched and Problems tabs go by these;
//   nodes, links  the selection itself: Wi-Fi (an AP's SSIDs, a client's or
//            a wireless cable's SSID), Providers (a device's providers, own
//            or inherited; a cable's own) and Findings (what they name);
//   group    the group whose frame was picked (pickedGroups,
//            js/groupmap.js), which names the line ("for Server room").
//
// Only the tab on screen is drawn again when the selection changes, and
// Findings, whose count is in the tab strip; the others catch up when shown
// (showConfigTab, js/app.js), as they always did. Show all draws them all.
// Load order: ... ui -> tabscope -> ... (it reads the selection and the
// renderers by name, at run time only).
(function () {
'use strict';
// The panels that narrow, and how each is drawn again.
const RENDER = {
    networks: () => renderNetworksPanel(true),
    groups: () => renderGroupsPanel(true),
    wifi: () => renderWifiPanel(true),
    providers: () => renderProvidersPanel(true),
    watch: () => { if (window.TopoWatch) TopoWatch.render(true); },
    findings: () => validateTopology(),
    incidents: () => { if (typeof renderIncidentsPanel === 'function') renderIncidentsPanel(); }
};
const TABS = Object.keys(RENDER);

let _key = '';            // the selection last seen (selectionKey, js/ui.js)
let _scope = null;        // { nodes: [id], links: [id], group: id|null } or null: the full list
let _fromPanel = null;    // the panel an event under way started in
let _held = null;         // { tab, scope }: the panel a selection was made from, and the scope it keeps
const _drawn = {};        // tab -> the scope it was last drawn for (sigFor)

// A press, a click, a key or a change inside one of the panels: the
// selection it makes keeps the list. Over once the event's task is.
TABS.forEach((tab) => {
    const panel = document.getElementById(`cfgPanel-${tab}`);
    if (!panel) return;
    const mark = () => { _fromPanel = tab; setTimeout(() => { _fromPanel = null; }, 0); };
    ['pointerdown', 'mousedown', 'click', 'keydown', 'change'].forEach((type) => panel.addEventListener(type, mark, true));
});

// The group picked as a group whose devices are exactly the selection.
function pickedGroupOf(sc) {
    if (typeof pickedGroups !== 'function' || !sc.nodes.length || sc.links.length) return null;
    const ids = new Set(sc.nodes);
    const g = pickedGroups().find((x) => {
        const m = groupMembers(x.id, true);
        return m.length === ids.size && m.every((n) => ids.has(n.id));
    });
    return g ? g.id : null;
}
// Caught up with the selection: a new one is the scope. One made from a
// line inside a panel leaves that panel the scope it was drawn for.
function sync() {
    const key = selectionKey();
    if (key !== _key) {
        _key = key;
        if (!state.selection.size) { _scope = null; _held = null; }
        else {
            const was = _held && _held.tab === _fromPanel ? _held.scope : _scope;
            _held = _fromPanel ? { tab: _fromPanel, scope: was } : null;
            const nodes = selectedOf('node'), links = selectedOf('link');
            _scope = nodes.length || links.length ? { nodes, links, group: null } : null;
        }
    }
    // A frame's group is remembered after its devices are selected.
    if (_scope) _scope.group = pickedGroupOf(_scope);
}
// A tab coming up: the panel a selection was made from, once left, follows
// the selection like the others. Findings, which showConfigTab does not
// draw (it is kept up to date while hidden), catches up here.
function shown(tab) {
    if (!_held || _held.tab === tab) return;
    _held = null;
    if (_drawn.findings !== undefined && _drawn.findings !== sigFor('findings')) RENDER.findings();
}
// The scope a tab goes by: the selection's, or the one a panel kept while
// it stays on screen.
function scopeOf(tab) {
    if (_held && _held.tab === tab) {
        if (activeConfigTab() === tab) return _held.scope;
        _held = null;
    }
    return _scope;
}
const sigOf = (sc) => (sc ? `${sc.nodes.join(',')}|${sc.links.join(',')}|${sc.group || ''}` : '');
const sigFor = (tab) => (isReduced() ? '' : sigOf(scopeOf(tab)));

// -> null (the full list), or what the tab narrows to.
function current(tab) {
    if (isReduced()) return null;
    sync();
    const scope = scopeOf(tab);
    if (!scope) return null;
    const nodes = scope.nodes.map(getNode).filter(Boolean), links = scope.links.map(getLink).filter(Boolean);
    if (!nodes.length && !links.length) return null;
    const devices = nodes.slice(), deviceIds = new Set(nodes.map((n) => n.id));
    links.forEach((l) => [l.source, l.target].forEach((id) => {
        const n = deviceIds.has(id) ? null : getNode(id);
        if (n) { deviceIds.add(id); devices.push(n); }
    }));
    return { nodes, links, nodeIds: new Set(nodes.map((n) => n.id)), linkIds: new Set(links.map((l) => l.id)),
        devices, deviceIds, group: groupById(scope.group) };
}

// The header line's words.
function barText(sc, shown, total) {
    const none = shown === 0;
    const p = { n: shown, total };
    if (sc.group) return t(none ? 'Nothing here for {name}' : 'Showing {n} of {total} for {name}', Object.assign(p, { name: groupLabel(sc.group) }));
    if (sc.nodes.length === 1 && !sc.links.length) return t(none ? 'Nothing here for {name}' : 'Showing {n} of {total} for {name}', Object.assign(p, { name: locPlainName(sc.nodes[0]) }));
    if (!sc.nodes.length && sc.links.length === 1) return t(none ? 'Nothing here for this cable' : 'Showing {n} of {total} for this cable', p);
    if (!sc.links.length) return t(none ? 'Nothing here for {count} devices' : 'Showing {n} of {total} for {count} devices', Object.assign(p, { count: sc.nodes.length }));
    if (!sc.nodes.length) return t(none ? 'Nothing here for {count} cables' : 'Showing {n} of {total} for {count} cables', Object.assign(p, { count: sc.links.length }));
    return t(none ? 'Nothing here for the selection' : 'Showing {n} of {total} for the selection', p);
}

// The line over a tab's list, put before `before` the first time. sc null,
// or a list with nothing in it at all: no line (the tab's own empty words
// stay). Records what the tab was drawn for.
function bar(tab, before, sc, shown, total) {
    _drawn[tab] = sigFor(tab);
    let el = document.getElementById(`scopeBar-${tab}`);
    if (!sc || !total) { if (el) el.hidden = true; return; }
    if (!el) {
        if (!before || !before.parentNode) return;
        el = document.createElement('div');
        el.id = `scopeBar-${tab}`;
        el.className = 'scope-bar';
        el.dataset.scopeTab = tab;
        el.innerHTML = '<span class="scope-text"></span><span class="scope-whole" hidden></span><button type="button" class="link-btn scope-all"></button>';
        el.querySelector('.scope-all').addEventListener('click', showAll);
        before.parentNode.insertBefore(el, before);
    }
    el.hidden = false;
    el.querySelector('.scope-text').textContent = barText(sc, shown, total);
    // Nothing for the selection: how many the whole map has, on a line under
    // the text, so Show all stays at the end of the first (D472).
    const whole = el.querySelector('.scope-whole');
    whole.hidden = shown !== 0;
    whole.textContent = shown === 0 ? t('{total} on the whole map', { total }) : '';
    const all = el.querySelector('.scope-all');
    all.textContent = t('Show all');
    all.title = t('The whole list, until the selection changes');
}

// Show all: the full list in every tab, until the selection changes.
function showAll() {
    const tab = activeConfigTab();
    _scope = null; _held = null;
    TABS.forEach((x) => RENDER[x]());
    const btn = document.querySelector(`.cfg-tab[data-cfgtab="${tab}"]`);
    if (btn && btn.offsetParent) btn.focus();
}

// The tab on screen, drawn again when the scope it shows is not the one
// there is now; Findings always (its count is in the tab strip). Once the
// selection's own redraw is over, so a frame's group is known.
function refresh() {
    sync();
    if (_drawn.findings !== undefined && _drawn.findings !== sigFor('findings')) RENDER.findings();
    const tab = activeConfigTab();
    if (tab !== 'findings' && TABS.includes(tab) && _drawn[tab] !== sigFor(tab)) RENDER[tab]();
}
document.addEventListener('topo:selectionchange', () => { sync(); queueMicrotask(refresh); });

// The group whose frame was picked, while its devices are the selection
// (the panel's head line, js/paneltabs.js), or null.
function pickedGroup() { sync(); return _scope && _scope.group ? groupById(_scope.group) : null; }

window.TopoScope = { current, bar, showAll, refresh, shown, barText, pickedGroup, TABS };
})();

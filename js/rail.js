/* ============================================================
   rail.js — the rail (the left panel), opened and closed from code
   ------------------------------------------------------------
   In the drawer's layout (DRAWER_MQ) the rail is carino-ui.js's drawer,
   which opens and closes only on a click of its [data-ws-toggle] (the handy
   bar's ☰, js/mobile.js), so that aria-expanded stays in step. Wider, the
   rail is docked beside the map, and the user may collapse it to a narrow
   strip (« in its top corner, » on the strip, the P key, or Settings), kept
   for this browser. Nothing on the map collapses or docks it, and resizing
   the window leaves the choice alone: the drawer's layout ignores it, and it
   is back when the window is wide again (docs/ui-workflow-review.md).

   While collapsed, whatever asks for something in the rail (a strip icon,
   Enter on a selection, A, W, a tab's number, Shift+1 to 3, the Findings
   pill) gets a peek: the
   whole rail over the map's left edge, with no scrim, the map behind it live
   and not resized. A peek is never kept. Esc, a press on empty map, or the
   same strip icon again, or the peek's « closes it; » or P docks the rail.

   The Rack and Table views start with the rail collapsed (the rack view has
   its own selection bar and actions, and the Devices table is far wider than
   the screen); going back to the map gives the user's own choice back. That
   is the view's, for the visit, never kept: «, » and P act on it while the
   view is up, and Settings' line on the user's choice.

   Every "show this in the panel" and every "get the drawer off the map" goes
   through these two:
     TopoRail.reveal(tab)  the panel on that tab (when given): the drawer
                           opened if the rail is one, a peek if it is
                           collapsed, and nothing more if it is docked.
     TopoRail.conceal()    the drawer closed if it is open. A docked rail stays.
   TopoRail.setCollapsed(on) is the user's Collapse; the map does not move.

   Load order: state -> rail -> … (the classes are drawn at once, before the
   first fit frames the map in the space left).
   ============================================================ */
const RAIL_COLLAPSED_KEY = 'topo-rail-collapsed';
// The strip's icons, one per panel tab (and the library); the strip follows
// the tabs' order in the page (Wi-Fi after Findings since D472).
const RAIL_STRIP_ICONS = {
    library: '🧩', config: '🛠️', diagnostics: '🩺', networks: '🌐', groups: '🗂️', wifi: '📶',
    providers: '🏢', watch: '👁️', findings: '⚠️', incidents: '🚩', visit: '📝',
};
const TopoRail = {
    isDrawer: () => mqMatches(DRAWER_MQ),
    // A tablet's drawer (TABLET_DRAWER_MQ): no scrim, the map beside it live.
    isTabletDrawer: () => mqMatches(TABLET_DRAWER_MQ),
    // Something of the rail lies over the map right now: a peek, or a
    // tablet's open drawer, whose scrim is gone.
    coversMap: () => TopoRail.peeking() || (TopoRail.isOpen() && TopoRail.isTabletDrawer()),
    isOpen() {
        const ws = document.querySelector('.topo-ws');
        return !!(ws && ws.classList.contains('drawer-open'));
    },
    _toggle() {
        const toggle = document.querySelector('[data-ws-toggle]');
        if (toggle) toggle.click();
    },
    reveal(tab) {
        if (tab && typeof showConfigTab === 'function') showConfigTab(tab);
        if (TopoRail.isDrawer()) { if (!TopoRail.isOpen()) TopoRail._toggle(); }
        else if (TopoRail.collapsedNow()) TopoRail.openPeek();
    },
    conceal() {
        if (TopoRail.isOpen()) TopoRail._toggle();
    },

    // ---- Collapse (a desktop's docked rail) ----
    _collapsed: (() => { try { return localStorage.getItem(RAIL_COLLAPSED_KEY) === '1'; } catch (e) { return false; } })(),
    _peek: false,
    // The Rack or Table view's own state while it is shown (true: collapsed,
    // false: docked by », P or « there), null on the map. Never kept.
    _viewCollapse: null,
    _view: null,
    // The user's choice, whatever the layout and the view.
    isCollapsed: () => TopoRail._collapsed,
    // What is drawn: the view's state while it has one, else the user's.
    collapsedEff: () => (TopoRail._viewCollapse !== null ? TopoRail._viewCollapse : TopoRail._collapsed),
    // The rail out of sight right now: collapsed, and docked (not a drawer).
    collapsedNow: () => TopoRail.collapsedEff() && !TopoRail.isDrawer(),
    // The rail shown over the map for now, collapsed underneath.
    peeking: () => TopoRail._peek && TopoRail.collapsedNow(),
    // The classes that draw it: .rail-desk while the rail is docked (the
    // drawer's layout keeps carino-ui's rules alone), .rail-collapsed while
    // the user has it collapsed, .rail-peek while it is shown over the map.
    // The buttons' states follow.
    sync() {
        const ws = document.querySelector('.topo-ws');
        if (!ws) return;
        if (TopoRail._peek && !TopoRail.collapsedNow()) TopoRail._peek = false;
        ws.classList.toggle('rail-desk', !TopoRail.isDrawer());
        const on = TopoRail.collapsedEff();
        ws.classList.toggle('rail-collapsed', on);
        ws.classList.toggle('rail-peek', TopoRail._peek);
        const fold = document.getElementById('railCollapseBtn'), dock = document.getElementById('railDockBtn');
        if (fold) fold.setAttribute('aria-expanded', String(!on));
        if (dock) dock.setAttribute('aria-expanded', String(!on || TopoRail._peek));
        TopoRail.syncStrip();
    },
    // The map's drawing stays where it is on the screen: the canvas's left
    // edge moves by the rail's change in width, and the camera by as much the
    // other way, in the same frame. Focus that was in the rail goes to the
    // strip's », and from the » back to the «. A peek ends either way.
    // While the Rack or Table view is up, it is that view's state that
    // changes, unsaved; opts.user (Settings' line) is the user's choice,
    // kept, and then drawn in the view too.
    setCollapsed(on, opts = {}) {
        on = !!on;
        const viewOwns = TopoRail._viewCollapse !== null && !opts.user;
        const was = TopoRail.collapsedEff();
        if (on === was && !TopoRail._peek && (viewOwns || on === TopoRail._collapsed)) return;
        const canvas = document.getElementById('networkCanvas');
        const before = canvas ? canvas.getBoundingClientRect().left : 0;
        const rail = document.querySelector('.topo-rail');
        const hadFocus = !!(rail && rail.contains(document.activeElement));
        const fromStrip = !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#railStrip'));
        if (viewOwns) TopoRail._viewCollapse = on;
        else {
            if (opts.user) TopoRail._viewCollapse = null;
            TopoRail._collapsed = on;
            if (opts.save !== false) {
                try { if (on) localStorage.setItem(RAIL_COLLAPSED_KEY, '1'); else localStorage.removeItem(RAIL_COLLAPSED_KEY); } catch (e) { /* private mode */ }
            }
        }
        TopoRail._peek = false;
        TopoRail.sync();
        if (canvas && typeof state !== 'undefined' && state.camera) {
            const shift = before - canvas.getBoundingClientRect().left;
            if (shift) { state.camera.x += shift; if (typeof applyCamera === 'function') applyCamera(); }
        }
        const go = on && hadFocus ? 'railDockBtn' : !on && fromStrip ? 'railCollapseBtn' : null;
        if (go && document.getElementById(go)) document.getElementById(go).focus();
        const box = document.getElementById('setRailCollapsed');
        if (box) box.checked = TopoRail._collapsed;
        document.dispatchEvent(new CustomEvent('topo:railchange', { detail: { collapsed: on } }));
    },
    toggleCollapsed: () => TopoRail.setCollapsed(!TopoRail.collapsedEff()),

    // ---- The view shown (applyView, js/table.js) ----
    // Only a change of view counts: applyView runs again on every document
    // opened, and that must not undo a » pressed in the table. The map is
    // hidden under the Rack and Table views, so the camera is left alone: it
    // is where it was when the map shows again with the user's choice.
    viewShown(view) {
        if (view === TopoRail._view) return;
        TopoRail._view = view;
        TopoRail._viewCollapse = view === 'rack' || view === 'table' ? true : null;
        TopoRail._peek = false;
        TopoRail.sync();
    },

    // ---- Peek (while collapsed) ----
    // The rail over the map, on a tab when one is given ('library' for the
    // palette). opts.focus puts the focus on that tab, for the keyboard.
    openPeek(tab, opts = {}) {
        if (!TopoRail.collapsedNow()) return false;
        if (tab === 'library') {
            if (typeof showLibraryTab === 'function') showLibraryTab((state.settings && state.settings.libraryTab) || 'nodes');
            // The library folded under a selection (js/ui.js) is shown, once.
            if (typeof showLibraryOnce === 'function') showLibraryOnce();
        } else if (tab && typeof showConfigTab === 'function') showConfigTab(tab);
        TopoRail._peekOn = tab === 'library' ? 'library' : null;
        TopoRail._peek = true;
        TopoRail.sync();
        if (opts.focus) {
            const rail = document.querySelector('.topo-rail');
            const shown = (el) => el && el.offsetParent !== null;
            const target = tab === 'library'
                ? [rail.querySelector('.lib-tab[aria-selected="true"]'), rail.querySelector('#libWrapRow')].find(shown)
                : rail.querySelector(`.cfg-tab[data-cfgtab="${TopoRail.activeTab()}"]`);
            if (shown(target)) target.focus();
        }
        return true;
    },
    // opts.focus: the focus, if it was in the rail, goes to the strip's icon
    // for the tab that was shown (or »), so the keyboard is not left nowhere.
    closePeek(opts = {}) {
        if (!TopoRail._peek) return false;
        const rail = document.querySelector('.topo-rail');
        const hadFocus = !!(rail && rail.contains(document.activeElement));
        const was = TopoRail._peekTab();
        TopoRail._peek = false;
        TopoRail.sync();
        if (opts.focus || hadFocus) {
            const btn = document.querySelector(`#railStrip [data-strip="${was}"]`) || document.getElementById('railDockBtn');
            if (btn && TopoRail.collapsedNow()) btn.focus();
        }
        return true;
    },
    activeTab: () => {
        const t = document.querySelector('.topo-rail .cfg-tab[aria-selected="true"]');
        return t ? t.dataset.cfgtab : 'config';
    },
    // Which strip icon stands for what the peek shows: the library when it
    // was opened on it, the active panel tab otherwise.
    _peekOn: null,
    _peekTab: () => TopoRail._peekOn || TopoRail.activeTab(),

    // ---- The strip's icons ----
    // One per panel tab, made from the tabs themselves, so the words, the
    // hidden ones (Wi-Fi, Problems, the full editor's own) and the counts
    // (Findings, Problems) follow them.
    // Only while the strip is on screen: docked, or in the drawer's layout,
    // the tabs change often and the strip has nothing to show. A collapse
    // runs sync(), which brings it up to date.
    syncStrip() {
        if (!TopoRail.collapsedNow()) return;
        const box = document.getElementById('railStripTabs');
        const tabs = document.querySelectorAll('.topo-rail .cfg-tabs .cfg-tab');
        if (!box || !tabs.length) return;
        // Each tab's number (TopoTabs.PANEL_TAB_KEYS, js/paneltabs.js), in
        // the full editor, goes in its title: the key works while collapsed.
        const keys = window.TopoTabs && !(typeof isReduced === 'function' && isReduced()) ? TopoTabs.PANEL_TAB_KEYS : {};
        const want = [{ id: 'library', label: TopoRail._libLabel(), shown: true }].concat([...tabs].map((t) => ({
            id: t.dataset.cfgtab, label: (t.querySelector('.cfg-lbl') || t).textContent.trim(),
            key: keys[t.dataset.cfgtab] || null,
            shown: !t.classList.contains('hidden') && getComputedStyle(t).display !== 'none',
            count: t.querySelector('.cfg-count'),
        })));
        if (box.childElementCount !== want.length || [...box.children].some((b, i) => b.dataset.strip !== want[i].id)) {
            box.textContent = '';
            want.forEach((w) => {
                const b = document.createElement('button');
                b.type = 'button'; b.className = 'rail-strip-btn rail-strip-tab'; b.dataset.strip = w.id;
                b.setAttribute('aria-controls', 'railAside');
                b.innerHTML = `<span aria-hidden="true">${RAIL_STRIP_ICONS[w.id] || '•'}</span><span class="rail-strip-count hidden"></span>`;
                box.appendChild(b);
            });
        }
        const on = TopoRail._peek ? TopoRail._peekTab() : null;
        want.forEach((w, i) => {
            const b = box.children[i];
            const title = w.key ? `${w.label} · ${w.key}` : w.label;
            if (b.title !== title) { b.title = title; b.setAttribute('aria-label', title); }
            if (w.key) { if (b.getAttribute('aria-keyshortcuts') !== w.key) b.setAttribute('aria-keyshortcuts', w.key); }
            else if (b.hasAttribute('aria-keyshortcuts')) b.removeAttribute('aria-keyshortcuts');
            b.classList.toggle('hidden', !w.shown);
            b.setAttribute('aria-pressed', String(on === w.id));
            const c = b.querySelector('.rail-strip-count');
            // A count narrowed to the selection ("2 of 9", js/tabscope.js)
            // is too long for the strip: it keeps the whole one.
            const text = w.count && !w.count.classList.contains('hidden') ? (w.count.dataset.whole || w.count.textContent).trim() : '';
            if (c.textContent !== text) c.textContent = text;
            c.className = `rail-strip-count${text ? '' : ' hidden'}${w.count && w.count.classList.contains('bad') ? ' bad' : w.count && w.count.classList.contains('warn') ? ' warn' : ''}`;
        });
    },
    _libLabel: () => {
        const n = document.querySelector('#libWrapRow .lw-name');
        return n ? n.textContent.trim() : 'Nodes, templates and blocks';
    },
    // A strip icon: the peek on its tab, or, when it is the one shown, the
    // peek closed.
    stripClicked(id) {
        if (TopoRail.peeking() && TopoRail._peekTab() === id) { TopoRail.closePeek({ focus: true }); return; }
        TopoRail.openPeek(id, { focus: true });
    },
};
TopoRail.sync();
(() => {
    const fold = document.getElementById('railCollapseBtn'), dock = document.getElementById('railDockBtn');
    if (fold) fold.addEventListener('click', () => TopoRail.setCollapsed(true));
    if (dock) dock.addEventListener('click', () => TopoRail.setCollapsed(false));
    const strip = document.getElementById('railStripTabs');
    if (strip) strip.addEventListener('click', (e) => {
        const b = e.target.closest && e.target.closest('[data-strip]');
        if (b) TopoRail.stripClicked(b.dataset.strip);
    });
    // A tab changed by anything else (a click in the peek, a key) is what the
    // peek shows from then on.
    document.addEventListener('click', (e) => {
        if (e.target.closest && e.target.closest('.topo-rail .cfg-tab')) TopoRail._peekOn = null;
    }, true);
    // The tabs' words, counts and hidden ones, followed into the strip, and
    // into the tabs' own caps, titles and tabindex (TopoTabs.sync,
    // js/paneltabs.js). Only a change on a tab itself is the tabs': the
    // .accent sync puts on a cap would otherwise call it again.
    const tabs = document.querySelector('.topo-rail .cfg-tabs');
    if (tabs && typeof MutationObserver === 'function') {
        new MutationObserver((records) => {
            TopoRail.syncStrip();
            if (window.TopoTabs && records.some((r) => r.target.classList && r.target.classList.contains('cfg-tab'))) TopoTabs.sync();
        }).observe(tabs, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'aria-selected'] });
    }
    // A press on empty map closes a peek, or a tablet's open drawer, and does
    // nothing else: it neither deselects nor pans. The press goes no further
    // than here: a mouse's mousedown, or a finger's touchstart (with no click
    // or mouse events made from it), is stopped at the window.
    let swallow = null;
    window.addEventListener('pointerdown', (e) => {
        swallow = null;
        if (e.target.id !== 'networkCanvas' || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
        if (e.pointerType === 'touch' && !e.isPrimary) return;   // a second finger: a pinch
        if (TopoRail.peeking()) TopoRail.closePeek();
        else if (TopoRail.isOpen() && TopoRail.isTabletDrawer()) TopoRail.conceal();
        else return;
        swallow = e.pointerType === 'touch' ? 'touch' : 'mouse';
    }, true);
    window.addEventListener('mousedown', (e) => {
        if (swallow !== 'mouse') return;
        swallow = null;
        e.stopPropagation();
    }, true);
    window.addEventListener('touchstart', (e) => {
        if (swallow !== 'touch') return;
        swallow = null;
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
    }, { capture: true, passive: false });
    try {
        const mq = window.matchMedia(DRAWER_MQ);
        if (mq.addEventListener) mq.addEventListener('change', TopoRail.sync);
        else if (mq.addListener) mq.addListener(TopoRail.sync);
    } catch (e) { /* no matchMedia: always docked */ }
})();

// Enter on the map edits the selection: the panel on Configuration (a peek if
// the rail is collapsed, the drawer on a phone) and, with a keyboard's focus,
// its first field. Only from the map: a button, a link or a field keeps its
// own Enter, and so do the table and the rack view.
function enterEditsSelection() {
    if (typeof state === 'undefined' || !state.selection || !state.selection.size) return false;
    if ((typeof tableShown === 'function' && tableShown()) || (typeof rackShown === 'function' && rackShown())) return false;
    const a = document.activeElement;
    if (!a || a === document.body || a === document.documentElement) return true;
    if (a.isContentEditable) return false;
    return a.id === 'networkCanvas' || (!!a.closest && !!a.closest('#networkCanvas'));
}
function editSelection() {
    if (TopoRail.isDrawer()) {
        if (typeof window.showSelectionEditor === 'function') window.showSelectionEditor();
        else TopoRail.reveal('config');
        return;
    }
    TopoRail.reveal('config');
    const panel = document.querySelector('.topo-rail .rail-props');
    if (!panel) return;
    const field = [...panel.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select, textarea')]
        .find((f) => !f.disabled && f.offsetParent !== null);
    if (field) field.focus();
}

// When a peek, or a tablet's open drawer, lies over the map, the map's
// framing leaves out what it covers: Fit, the zoom buttons and a device
// centred or panned into view aim at the part still in sight (mapViewport,
// js/app.js). v and r are the view and the canvas's box.
function railInset(v, r) {
    if (!TopoRail.coversMap()) return v;
    const rail = document.querySelector('.topo-rail');
    if (!rail) return v;
    // Where it lies, without its slide-in's transform: a peek is placed in
    // the workspace, the drawer is fixed to the window (no offsetParent).
    const box = rail.offsetParent ? rail.offsetParent.getBoundingClientRect().left : 0;
    const cut = box + rail.offsetLeft + rail.offsetWidth - r.left - v.left;
    if (cut <= 0 || v.width - cut < 160) return v;
    return { left: v.left + cut, top: v.top, width: v.width - cut, height: v.height };
}

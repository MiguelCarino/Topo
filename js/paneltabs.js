// ---- The side panel's tabs: numbered, and a line that names the subject (docs/SCOPE.md D472) ----
// The owner's words: "an improvement on the side panel interface itself, and
// their section or buttons. When selecting a node, it loads the info on the
// same tab it already is, let us number the tabs too so user can easily switch
// if no input field selected."
//
// One table, fixed numbers. PANEL_TAB_KEYS is the only source the key handler
// (SHORTCUTS, js/app.js), the caps on the tabs, their titles and
// aria-keyshortcuts, the collapsed rail's strip (TopoRail.syncStrip) and the
// tests read. A tab that is not shown (Wi-Fi with no AP, Problems with no
// report, all but Configuration in the reduced views) keeps its number and its
// key does nothing: nothing renumbers, so a key never changes meaning between
// networks. The tabs that come and go are last in the strip, so the numbers on
// screen always run upward. Problem report (provider mode) has no number, and
// 0 stays Reset zoom.
//
// The library moved to Shift+1, Shift+2 and Shift+3 (matched on the physical
// key, e.code, because e.key is the shifted symbol and depends on the
// keyboard's layout). The reduced views show one panel tab, so their caps and
// plain 1 and 2 stay the library's, as they were.
//
// Also here: Left, Right, Home and End along a focused tab row, with a roving
// tabindex; and the head line under the strip (#cfgHead), which names what
// the panel is about and fades the panel when the subject changes, since a
// pick no longer changes the tab (D471, D472).
//
// Load order: ... ui -> tabscope -> paneltabs -> ... -> app (it reads the
// rail, the selection and showConfigTab by name, at run time only).
(function () {
'use strict';
const PANEL_TAB_KEYS = { config: '1', diagnostics: '2', networks: '3', groups: '4', providers: '5', watch: '6', findings: '7', wifi: '8', incidents: '9' };
const LIB_TAB_KEYS = { nodes: '1', templates: '2', blocks: '3' };

const tabsBox = () => document.getElementById('cfgTabs');
const libBox = () => document.getElementById('libraryTabs');
const panelTabs = () => [...document.querySelectorAll('#cfgTabs .cfg-tab')];
const libTabs = () => [...document.querySelectorAll('#libraryTabs .lib-tab')];
const reduced = () => typeof isReduced === 'function' && isReduced();

// The tab name for a digit, or null.
function byKey(d) {
    const name = Object.keys(PANEL_TAB_KEYS).find((k) => PANEL_TAB_KEYS[k] === String(d));
    return name || null;
}
const shownEl = (b) => !!b && !b.classList.contains('hidden') && getComputedStyle(b).display !== 'none';
// The tab is there, and shown.
function available(name) {
    if (!name) return false;
    const box = tabsBox();
    return shownEl(box && box.querySelector(`[data-cfgtab="${name}"]`));
}
const current = () => (typeof activeConfigTab === 'function' ? activeConfigTab() : 'config');
// The panel in sight: docked and open, a peek, or the drawer open.
function panelOnScreen() {
    if (typeof TopoRail === 'undefined') return true;
    if (TopoRail.isDrawer()) return TopoRail.isOpen();
    return !TopoRail.collapsedNow() || TopoRail.peeking();
}
// A digit: that tab, on screen. The tab already shown, in sight, is left
// as it is (the scroll kept); no toggle.
function go(name) {
    if (!name) return;
    if (current() === name && panelOnScreen()) return;
    const a = document.activeElement;
    const fromTab = !!(a && a.classList && a.classList.contains('cfg-tab'));
    TopoRail.reveal(name);
    if (fromTab) {
        const b = tabsBox() && tabsBox().querySelector(`[data-cfgtab="${name}"]`);
        if (b) b.focus();
    }
}

const setAttr = (el, k, v) => {
    if (v === null) { if (el.hasAttribute(k)) el.removeAttribute(k); return; }
    if (el.getAttribute(k) !== v) el.setAttribute(k, v);
};
const label = (b) => { const l = b.querySelector('.cfg-lbl'); return (l || b).textContent.trim(); };

// Everything the table and the selected tab decide, written only where it
// changed (the rail's MutationObserver calls this).
function sync() {
    const box = tabsBox();
    if (!box) return;
    const red = reduced();
    const tabs = panelTabs();
    const sel = current();
    tabs.forEach((b) => {
        const name = b.dataset.cfgtab;
        const d = red ? null : PANEL_TAB_KEYS[name] || null;
        const on = name === sel;
        setAttr(b, 'aria-controls', `cfgPanel-${name}`);
        setAttr(b, 'aria-keyshortcuts', d);
        const lbl = label(b);
        setAttr(b, 'title', d ? `${lbl} · ${d}` : lbl);
        setAttr(b, 'tabindex', on ? '0' : '-1');
        const cap = b.querySelector('.kbd');
        if (cap && cap.classList.contains('accent') !== on) cap.classList.toggle('accent', on);
    });
    const bar = box.closest('.cfg-bar');
    if (bar) {
        const single = tabs.filter(shownEl).length <= 1;
        if (bar.classList.contains('single') !== single) bar.classList.toggle('single', single);
    }
    // The library: ⇧n in the full editor, n in the reduced views (no Blocks there).
    const libSel = libTabs().find((b) => b.getAttribute('aria-selected') === 'true') || libTabs()[0];
    libTabs().forEach((b) => {
        const n = LIB_TAB_KEYS[b.dataset.tab];
        const cap = b.querySelector('.kbd');
        if (cap) {
            const text = red ? n : `⇧${n}`;
            if (cap.textContent !== text) cap.textContent = text;
            const hide = red && b.dataset.tab === 'blocks';
            if (cap.hidden !== hide) cap.hidden = hide;
            if (cap.classList.contains('accent') !== (b === libSel)) cap.classList.toggle('accent', b === libSel);
        }
        setAttr(b, 'aria-keyshortcuts', red ? `Shift+${n} ${n}` : `Shift+${n}`);
        setAttr(b, 'tabindex', b === libSel ? '0' : '-1');
    });
    syncEdges();
    syncHead();
}

// The drawer's one row of tabs scrolls sideways: it fades at an edge with
// more tabs past it (css .more-left, .more-right). The docked grid never
// scrolls, so it never fades.
function syncEdges() {
    const box = tabsBox();
    if (!box) return;
    const left = box.scrollLeft > 1;
    const right = box.scrollLeft + box.clientWidth < box.scrollWidth - 1;
    if (box.classList.contains('more-left') !== left) box.classList.toggle('more-left', left);
    if (box.classList.contains('more-right') !== right) box.classList.toggle('more-right', right);
}
if (tabsBox()) {
    tabsBox().addEventListener('scroll', syncEdges, { passive: true });
    // Shown, hidden, or laid out again (the drawer opening, a tab coming or going).
    if (typeof ResizeObserver === 'function') new ResizeObserver(syncEdges).observe(tabsBox());
}
window.addEventListener('resize', syncEdges);

// Left, Right, Home and End along a strip's shown tabs, wrapping at the ends.
function onStripKey(e, sel, show, keyOf) {
    const tab = e.target.closest && e.target.closest(sel);
    if (!tab || e.altKey || e.ctrlKey || e.metaKey) return;
    const live = [...e.currentTarget.querySelectorAll(sel)].filter(shownEl);
    const i = live.indexOf(tab);
    if (i < 0) return;
    let next = null;
    if (e.key === 'ArrowRight') next = live[(i + 1) % live.length];
    else if (e.key === 'ArrowLeft') next = live[(i - 1 + live.length) % live.length];
    else if (e.key === 'Home') next = live[0];
    else if (e.key === 'End') next = live[live.length - 1];
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    next.focus();
    show(keyOf(next));
}
if (tabsBox()) tabsBox().addEventListener('keydown', (e) => onStripKey(e, '.cfg-tab', (n) => showConfigTab(n), (b) => b.dataset.cfgtab));
if (libBox()) libBox().addEventListener('keydown', (e) => onStripKey(e, '.lib-tab', (n) => showLibraryTab(n), (b) => b.dataset.tab));

// ---- The head line: what the panel is about ----
let _subjectKey = '', _fadedAt = 0;
function headText() {
    const size = state.selection ? state.selection.size : 0;
    if (!size) {
        const whole = (typeof NETWORK_TABS !== 'undefined' && NETWORK_TABS.includes(current())) || current() === 'findings';
        return t(whole ? 'Whole network' : 'Nothing selected');
    }
    const g = window.TopoScope && TopoScope.pickedGroup ? TopoScope.pickedGroup() : null;
    const nodes = selectedOf('node'), links = selectedOf('link');
    // A count of one in the singular ("1 device"), as everywhere in the editor.
    const devs = (n) => tn(n, '{n} device', '{n} devices');
    const cabs = (n) => tn(n, '{n} cable', '{n} cables');
    if (g) return `${groupLabel(g)} · ${devs(nodes.length)}`;
    if (size === 1 && nodes.length === 1) { const n = getNode(nodes[0]); return n ? locPlainName(n) : ''; }
    if (size === 1 && links.length === 1) {
        const l = getLink(links[0]);
        if (!l) return '';
        const end = (id) => { const n = getNode(id); return n ? locPlainName(n) : id; };
        return t('Cable: {a} to {b}', { a: end(l.source), b: end(l.target) });
    }
    if (!nodes.length && !links.length) return t('Note');
    if (!links.length) return devs(nodes.length);
    if (!nodes.length) return cabs(links.length);
    return t('{devices} and {cables}', { devices: devs(nodes.length), cables: cabs(links.length) });
}
function syncHead() {
    const el = document.getElementById('cfgHeadSubj');
    if (!el || typeof state === 'undefined' || !state.selection) return;
    const text = headText();
    if (el.textContent !== text) el.textContent = text;
    if (el.title !== text) el.title = text;
    // A new subject, from one to another: the panel fades in, so a change
    // that keeps the tab (and the scroll) is seen.
    const g = window.TopoScope && TopoScope.pickedGroup && state.selection.size ? TopoScope.pickedGroup() : null;
    const key = state.selection.size ? [...state.selection].map((x) => `${x.type}:${x.id}`).sort().join('|') + (g ? `#${g.id}` : '') : '';
    const was = _subjectKey;
    _subjectKey = key;
    // Said aloud once per new subject: the line itself is not a live region,
    // or typing a name would read out every letter (#cfgHeadLive is).
    const live = document.getElementById('cfgHeadLive');
    if (live && was !== key && live.textContent !== text) live.textContent = text;
    const now = Date.now();
    if (was && key && was !== key && now - _fadedAt > 100 && typeof motionOn === 'function' && motionOn()) {
        _fadedAt = now;   // once per pick: a frame's group, known a moment later, is the same pick
        const panel = [...document.querySelectorAll('.rail-props .cfg-panel')].find((p) => !p.classList.contains('hidden'));
        if (panel) motionAnimate(panel, [{ opacity: 0.35 }, { opacity: 1 }], { duration: 180 });
    }
}
// A frame's group is known once the selection's own redraw is over (js/tabscope.js).
document.addEventListener('topo:selectionchange', () => { syncHead(); queueMicrotask(syncHead); });

window.TopoTabs = { PANEL_TAB_KEYS, LIB_TAB_KEYS, byKey, available, go, sync, syncHead, syncEdges };
})();

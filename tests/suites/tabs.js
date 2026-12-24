window.addEventListener('load', () => { setTimeout(() => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const key = (k, opts={}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
  const vis = (id) => !document.getElementById(id).classList.contains('hidden');

  // ---- Library tabs ----
  ok('three tabs exist', document.querySelectorAll('.lib-tab').length === 3);
  showLibraryTab('nodes');
  ok('nodes tab shows the palette', vis('tabPanel-nodes') && !vis('tabPanel-templates') && !vis('tabPanel-blocks'));
  // +2: the Text and Note annotation tools share the palette (js/ui.js), as
  // tests/suites/simple.js already counts them.
  ok('palette still populated', document.querySelectorAll('#nodePalette button').length === paletteDefs.length + 2,
     document.querySelectorAll('#nodePalette button').length + ' buttons');

  showLibraryTab('templates');
  ok('networks tab shows only itself', vis('tabPanel-templates') && !vis('tabPanel-nodes'));
  // Starting points in the list, everything else in the collapsed Examples group.
  // The Full Showcase (`last`) after them all, a list of its own.
  const tplRows = document.querySelectorAll('#templateList .lib-item, #exampleTemplateList .lib-item, #lastTemplateList .lib-item');
  ok('every template is listed', tplRows.length === TEMPLATE_META.length, `${tplRows.length} rows / ${TEMPLATE_META.length} meta`);
  ok('the starting points are a short list',
     document.querySelectorAll('#templateList .lib-item').length === TEMPLATE_META.filter(m => !m.example && !m.last).length
     && TEMPLATE_META.filter(m => !m.example && !m.last).length <= 7);
  ok('the rest are in the Examples group, collapsed',
     document.querySelectorAll('#exampleTemplateList .lib-item').length === TEMPLATE_META.filter(m => m.example).length
     && !document.getElementById('exampleTemplates').open);
  ok('no template metadata is orphaned', TEMPLATE_META.every(m => templatesData[m.key]),
     TEMPLATE_META.filter(m => !templatesData[m.key]).map(m => m.key).join(',') || 'all match');
  // A simple version (SIMPLE_SUFFIX) is listed through its full one.
  const listedKey = (k) => TEMPLATE_META.some(m => m.key === k || m.key + SIMPLE_SUFFIX === k);
  ok('no template is missing from the menu', Object.keys(templatesData).every(listedKey),
     Object.keys(templatesData).filter(k => !listedKey(k)).join(',') || 'all listed');

  showLibraryTab('blocks');
  ok('blocks tab lists every block', document.querySelectorAll('#blockList .lib-item').length === SNIPPET_META.length);
  ok('no block metadata is orphaned', SNIPPET_META.every(m => SNIPPETS[m.key]),
     SNIPPET_META.filter(m => !SNIPPETS[m.key]).map(m => m.key).join(',') || 'all match');
  ok('no block is missing from the menu', Object.keys(SNIPPETS).every(k => SNIPPET_META.some(m => m.key === k)),
     Object.keys(SNIPPETS).filter(k => !SNIPPET_META.some(m => m.key === k)).join(',') || 'all listed');

  // The old dropdowns must be gone, not merely hidden.
  ok('toolbar dropdowns removed', !document.getElementById('templateSelect') && !document.getElementById('snippetSelect'));

  // Clicking a block stamps it and returns you to the canvas view.
  state.nodes = []; state.links = [];
  document.querySelector('#blockList .lib-item button').click();
  ok('clicking a block stamps it', state.nodes.length > 0, state.nodes.length + ' nodes');
  ok('stamping returns to the nodes tab', vis('tabPanel-nodes'));

  // ---- Shortcuts ----
  setTraceMode(false);
  key('t');
  ok('T toggles trace on', state.settings.traceMode === true);
  ok('T opens the Diagnostics tab, where the trace controls are',
     !document.getElementById('cfgPanel-diagnostics').classList.contains('hidden'));
  key('T');
  ok('T (shifted) toggles trace off', state.settings.traceMode === false);
  showConfigTab('config');

  // The library is on Shift and the physical key since D472 (js/paneltabs.js):
  // e.key is the shifted symbol. A plain digit is a panel tab's number.
  key('@', { code: 'Digit2', shiftKey: true }); ok('Shift+2 opens the networks tab', vis('tabPanel-templates'));
  key('#', { code: 'Digit3', shiftKey: true }); ok('Shift+3 opens the blocks tab', vis('tabPanel-blocks'));
  key('!', { code: 'Digit1', shiftKey: true }); ok('Shift+1 opens the nodes tab', vis('tabPanel-nodes'));
  key('2'); ok('plain 2 shows the Diagnostics tab', activeConfigTab() === 'diagnostics' && vis('tabPanel-nodes'));
  showConfigTab('config');

  // A goes to the Findings tab and back (the floating alert panel it used
  // to hide is gone: the findings are a rail tab, p2-report).
  showConfigTab('config');
  key('a'); ok('A opens the Findings tab', vis('cfgPanel-findings') && findingsTabShown());
  key('a'); ok('A again goes back to Configuration', vis('cfgPanel-config') && !findingsTabShown());

  key('?'); ok('? opens How to use in the About window', helpShown());
  key('Escape'); ok('Esc closes it', !helpShown());

  // The help must be reachable by click, not only by a key you have to already
  // know: the navbar's About button, then its How to use tab.
  document.getElementById('cnLegal').click();
  document.getElementById('cnTab-howto').click();
  ok('About, then How to use, shows the help', helpShown() && document.getElementById('cnPanel-howto').contains(document.getElementById('shortcutBody')));
  closeAbout();

  document.activeElement.blur();
  key('/');
  ok('/ focuses the search box', document.activeElement.id === 'queryInput', document.activeElement.id);

  // Typing in a field must not fire shortcuts — the classic bug.
  const filter = document.getElementById('queryInput');
  filter.focus();
  const traceBefore = state.settings.traceMode;
  key('t');
  ok('typing "t" in a field does not toggle trace', state.settings.traceMode === traceBefore);
  key('Escape');
  ok('Esc escapes the field', document.activeElement.id !== 'queryInput');

  // Browser combos must pass through untouched.
  const before = state.settings.traceMode;
  key('t', { ctrlKey: true });
  ok('Ctrl+T is left to the browser', state.settings.traceMode === before);

  // The cheatsheet is generated from the same table that fires.
  const listed = document.querySelectorAll('#shortcutBody .shortcut-row').length;
  ok('cheatsheet documents every shortcut', listed === SHORTCUTS.length, `${listed} rows / ${SHORTCUTS.length} shortcuts`);

  // The mouse interactions moved out of the Nodes palette and into this one help
  // surface, so they must be here — and gone from the palette.
  const helpText = document.getElementById('shortcutBody').textContent;
  ok('help lists the click / drag / right-click interactions',
     /Click/.test(helpText) && /Drag/.test(helpText) && /Right-click/i.test(helpText));
  ok('the interactions no longer clutter the Nodes palette',
     !/Right Click/i.test(document.getElementById('tabPanel-nodes').textContent));

  // ---- Export/share/import dropdown ----
  // Six top-level buttons collapsed into one menu. The actions must actually live
  // inside it now (not just visually), and it must open and close predictably.
  const menuBtn = document.getElementById('exportMenuBtn');
  const menu = document.getElementById('exportMenu');
  const menuOpen = () => menu && !menu.hidden; // carino-ui.js toggles the hidden attribute
  ok('the export menu exists and starts closed', !!menuBtn && !!menu && !menuOpen());
  // The panel sets display:flex, which once beat a utility .hidden and left the
  // menu open on first paint. It must be *computed* hidden, not just flagged.
  ok('the export panel is genuinely hidden at load (not open behind display:flex)',
     getComputedStyle(menu).display === 'none', getComputedStyle(menu).display);
  ['copyUrlBtn', 'exportPngBtn', 'exportWebpBtn', 'exportSvgBtn'].forEach((id) => {
    const el = document.getElementById(id);
    ok(`${id} now lives inside the menu`, !!el && menu.contains(el));
  });
  // Since the split (docs/SCOPE.md D467): File holds the network itself, Export
  // only what leaves Topo, and This network the editors of its own data.
  const fileMenu = document.getElementById('fileMenu');
  ['newNetworkBtn', 'myNetworksBtn', 'importFileBtn', 'openLinkBtn', 'saveNetworkBtn', 'exportJsonBtn', 'saveTemplateBtn', 'importAnyBtn', 'historyBtn', 'restorePointsBtn', 'networkLogBtn'].forEach((id) => {
    const el = document.getElementById(id);
    ok(`${id} lives in the File menu`, !!el && !!fileMenu && fileMenu.contains(el));
  });
  ['reportBtn', 'monitorReportBtn', 'providerReportBtn', 'reportProblemMenuBtn', 'csvMenuBtn', 'exportNetboxBtn'].forEach((id) => {
    const el = document.getElementById(id);
    ok(`${id} lives in the Export menu`, !!el && menu.contains(el));
  });
  const overview = document.getElementById('networkOverviewPane');
  ['listsBtn', 'zonesBtn', 'billBtn', 'lifeTypesBtn2'].forEach((id) => {
    const el = document.getElementById(id);
    ok(`${id} lives in the This network overview, in no menu`, !!el && !!overview && overview.contains(el) && !el.closest('[role="menu"]'));
  });
  // Neither menu grows back into one long list: at most 11 items each in the full editor.
  const items = (m) => [...m.querySelectorAll('.cs-menu-item')].length;
  ok('each menu holds at most 11 items', items(menu) <= 11 && items(fileMenu) <= 11, `${items(fileMenu)} + ${items(menu)}`);
  // One bar menu open at a time: opening Export closes File.
  document.getElementById('fileMenuBtn').click();
  const fileOpen = !fileMenu.hidden;
  menuBtn.click();
  ok('opening Export closes File', fileOpen && fileMenu.hidden && menuOpen() && document.getElementById('fileMenuBtn').getAttribute('aria-expanded') === 'false');
  key('Escape');
  menuBtn.click();
  ok('clicking the trigger opens the menu', menuOpen() && menuBtn.getAttribute('aria-expanded') === 'true');
  key('Escape');
  ok('Escape closes the menu', !menuOpen() && menuBtn.getAttribute('aria-expanded') === 'false');
  menuBtn.click();
  ok('it reopens', menuOpen());
  document.body.click(); // a click outside the menu
  ok('clicking away closes it', !menuOpen());

  // ---- Configuration / Diagnostics sub-tabs ----
  // Diagnostics moved out of the properties pane into its own secondary tab, with
  // Configuration as the primary. Switching flips the panels; the diagnostics
  // markup must actually live under the Diagnostics tab now.
  const cfgP = document.getElementById('cfgPanel-config');
  const diagP = document.getElementById('cfgPanel-diagnostics');
  const hid = (el) => el.classList.contains('hidden');
  ok('both selection sub-tabs exist', !!document.getElementById('configTabBtn') && !!document.getElementById('diagTabBtn'));
  ok('Configuration is the default (primary) tab',
     document.getElementById('configTabBtn').getAttribute('aria-selected') === 'true' && !hid(cfgP) && hid(diagP));
  ok('node diagnostics now live under the Diagnostics tab',
     diagP.contains(document.getElementById('nodeDiagnosticsPanel')));
  document.getElementById('diagTabBtn').click();
  ok('clicking Diagnostics reveals it and hides Configuration',
     hid(cfgP) && !hid(diagP) && document.getElementById('diagTabBtn').getAttribute('aria-selected') === 'true');
  document.getElementById('configTabBtn').click();
  ok('clicking Configuration switches back', !hid(cfgP) && hid(diagP));

  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}, 500); });

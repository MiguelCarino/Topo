// TopoRail.reveal / conceal (js/state.js): the one way code opens the panel
// on a tab and gets the drawer off the map (docs/ui-workflow-review.md, item
// 5). run.sh's window is in the drawer's layout (DRAWER_MQ); the docked
// rail's side is in railboxes.js. What is held here:
//   1. reveal(tab) shows that tab and opens the drawer through its toggle, so
//      the ☰'s aria-expanded follows; a second reveal leaves it open;
//   2. conceal() closes it, and does nothing when it is closed;
//   3. the callers go through it: the Findings pill's tab and a finding shown
//      on the map, the Problems view, the drawer's ✕;
//   4. no script but js/state.js clicks the drawer's toggle itself.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const el = (id) => document.getElementById(id);
  const tick = () => new Promise((r) => setTimeout(r, 30));
  const open = () => document.querySelector('.topo-ws').classList.contains('drawer-open');
  const expanded = () => el('handyMenu') && el('handyMenu').getAttribute('aria-expanded');
  const tab = () => document.querySelector('.cfg-tab[aria-selected="true"]')?.dataset.cfgtab;
  try {
    ok('this run is in the drawer\'s layout', TopoRail.isDrawer(), String(innerWidth));
    TopoRail.conceal(); await tick();
    ok('the drawer starts closed', !open() && expanded() === 'false');

    // ---- 1. reveal ----
    TopoRail.reveal('diagnostics'); await tick();
    ok('reveal(tab) opens the drawer on that tab', open() && tab() === 'diagnostics', tab());
    ok('…through the ☰, whose aria-expanded follows', expanded() === 'true');
    TopoRail.reveal(); await tick();
    ok('a second reveal leaves it open, on its tab', open() && tab() === 'diagnostics');

    // ---- 2. conceal ----
    TopoRail.conceal(); await tick();
    ok('conceal() closes it', !open() && expanded() === 'false');
    TopoRail.conceal(); await tick();
    ok('and does nothing when it is closed', !open() && expanded() === 'false');

    // ---- 3. The callers ----
    openFindingsTab(); await tick();
    ok('the Findings tab opens in the drawer', open() && tab() === 'findings', tab());
    showFindingOnMap(null); await tick();
    ok('a finding shown on the map closes it', !open());
    openIncidentsView(); await tick();
    ok('the Problems view opens in the drawer', open() && tab() === (isReduced() ? 'config' : 'incidents'), tab());
    el('railClose').click(); await tick();
    ok('the drawer\'s ✕ closes it', !open() && expanded() === 'false');
    showConfigTab('config');

    // ---- 4. One door ----
    const srcs = [...document.scripts].map((s) => s.getAttribute('src')).filter((s) => s && /^js\/.+\.js$/.test(s));
    const hand = [];
    for (const src of srcs) {
      if (src === 'js/state.js') continue;
      const text = await (await fetch(src)).text();
      if (/querySelector\(\s*['"]\[data-ws-toggle\]['"]\s*\)|getElementById\(\s*['"]handyMenu['"]\s*\)[^;\n]*\.click\(|\bmenu\.click\(\)/.test(text)) hand.push(src);
    }
    ok('the scripts were read', srcs.length > 20, String(srcs.length));
    ok('no script but js/state.js clicks the drawer\'s toggle', hand.length === 0, hand.join(', '));
  } catch (e) {
    ok('the suite ran to its end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e));
  }
  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}, 600); });

window.addEventListener('load', () => { setTimeout(() => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const panel = document.getElementById('cfgPanel-findings');
  const pill  = document.getElementById('conflictPill');
  const vis = (el) => !el.classList.contains('hidden');
  const el = (id) => document.getElementById(id);

  // ---- Findings: a tab of the rail, counted by a pill on the map ----
  // The list used to float over the canvas with a ✕ that hid it (and a
  // stored alertsHidden). It is docked in the rail now (p2-report).
  localStorage.setItem('nettopo_settings', JSON.stringify({ alertsHidden: true }));
  loadSettings();
  saveSettings();
  ok('an old stored "alerts hidden" is ignored and no longer written', !('alertsHidden' in JSON.parse(localStorage.getItem('nettopo_settings'))));
  state.nodes = [normalizeLoadedNode({ id: 'a', type: 'server', name: 'Broken', x: 0, y: 0,
    interfaces: [{ id: 'i1', name: 'eth0', ip: 'not-an-ip' }] })];
  state.links = [];
  state.networks = [];   // nothing left over from the boot document to inherit a gateway from
  state.accepted = [];
  showConfigTab('config');
  validateTopology();
  ok('the pill shows when there are findings', vis(pill));
  ok('pill reports the count', el('conflictPillCount').textContent === '1', el('conflictPillCount').textContent);
  ok('and so does the tab', el('findTabCount').textContent === '1' && vis(el('findTabCount')));
  ok('a critical one colours them', pill.classList.contains('bad') && el('findTabCount').classList.contains('bad'));
  ok('the finding is listed in the tab', el('conflictMsgList').querySelectorAll('.ca-line').length === 1 && !vis(el('findingsEmpty')));
  ok('the panel is not shown until asked for', !vis(panel));
  pill.click();
  ok('the pill opens the Findings tab', vis(panel) && !vis(el('cfgPanel-config')) && el('findTabBtn').getAttribute('aria-selected') === 'true');
  validateTopology();
  ok('and it stays open across re-renders', vis(panel));

  // Clean topology: no pill, no count, and the tab says so.
  getNode('a').interfaces[0].ip = '192.168.1.5/24';
  validateTopology();
  ok('no findings hides the pill and the count', !vis(pill) && !vis(el('findTabCount')));
  ok('and the tab says there are none', vis(el('findingsEmpty')) && !el('conflictMsgList').children.length);
  showConfigTab('config');

  // ---- Per-medium flow animation ----
  const media = ['utp','fiber','wireless','powerline','vpn'];
  const nodes = [{ id: 'r', type: 'router', name: 'R', x: 0, y: 0, gw: '', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.1/24' }] }];
  const links = [];
  media.forEach((m, i) => {
    nodes.push({ id: 'n' + i, type: 'server', name: 'N' + i, x: 100 * (i + 1), y: 100, gw: '10.0.0.1',
      interfaces: [{ id: 'i1', name: m === 'wireless' ? 'wlan0' : 'eth0', ip: '10.0.0.' + (10 + i) + '/24' }] });
    links.push({ id: 'l' + i, source: 'r', target: 'n' + i, medium: m });
  });
  state.nodes = nodes.map(normalizeLoadedNode); state.links = links.map(normalizeLoadedLink); autoBindLinks();
  state.settings.traceMode = true;
  select('r', 'node');

  const classes = media.map(m => {
    const l = state.links.find(x => x.medium === m);
    const el = document.getElementById('ui-flow-' + l.id);   // the moving twin (drawTraceFlow, js/ui.js)
    return el ? [...el.classList].find(c => c.startsWith('flow-')) : 'MISSING';
  });
  ok('every medium animates', classes.every(Boolean) && !classes.includes('MISSING'), classes.join(', '));
  ok('each medium animates differently', new Set(classes).size === media.length, classes.join(', '));
  ok('medium maps to its own class', classes.join(',') === 'flow-utp,flow-fiber,flow-wireless,flow-powerline,flow-vpn', classes.join(','));

  // The CSS must actually resolve — a class with no rule would silently do nothing.
  // Wireless is excluded: it is driven by SMIL on a textPath, not a CSS animation
  // (covered by wave.js), so it legitimately reports animation-name: none.
  const styles = media.filter(m => m !== 'wireless').map(m => {
    const l = state.links.find(x => x.medium === m);
    const cs = getComputedStyle(document.getElementById('ui-flow-' + l.id));
    return `${m}: dash=[${cs.strokeDasharray}] ${cs.animationName} ${cs.animationDuration}`;
  });
  const durations = styles.map(s => s.match(/([\d.]+)s$/)[1]);
  ok('each cable medium has a distinct speed', new Set(durations).size === media.length - 1, durations.join(','));
  ok('animations are real CSS, not dead classes', styles.every(s => !/\bnone\b/.test(s)));
  styles.forEach(s => out.push('    ' + s));

  // ---- Interface rows stay readable in a 281px sidebar ----
  // This has broken twice: once when a cable indicator squeezed the name field to
  // nothing, once when a bond's mode dropdown squeezed the CIDR down to "10".
  // Both times a passing test suite said nothing and only a screenshot showed it.
  state.nodes = [normalizeLoadedNode({ id: 'b', type: 'server', name: 'Bonded', x: 0, y: 0,
    interfaces: [
      { id: 'i1', name: 'eno1', ip: '' },
      { id: 'i2', name: 'enp4s0', ip: '' },
      // 255.255.255.255/32 is the longest an IPv4 CIDR can get (18 chars). If the
      // worst case fits, every real address does.
      { id: 'i3', name: 'bond0', ip: '255.255.255.255/32', bond: { mode: '802.3ad', members: ['i1', 'i2'] } },
      { id: 'i4', name: 'wlp1s0', ip: '255.255.255.255/32' }
    ] })];
  state.links = [];
  select('b', 'node');
  // Measure a tick later, never in select()'s own tick, so the rows have been
  // laid out with their final widths (css/app.css .if-row).
  setTimeout(() => {
  const rows = [...document.querySelectorAll('#ifaceListContainer input[type=text]')];
  const named = rows.filter(r => r.value === 'bond0' || r.value === 'eno1');
  ok('interface name fields are rendered', named.length === 2, rows.map(r => r.value).join('|'));
  named.forEach(r => ok(`${r.value} name field is wide enough to read`, r.getBoundingClientRect().width >= 40,
                        `${Math.round(r.getBoundingClientRect().width)}px`));
  // Ask the real question — is the text clipped? — rather than guess a pixel
  // threshold. A field can clear "wide enough" and still hide half an address,
  // and "192.168.1.70/24" clipped to "192.168.1.7" reads as a valid, different
  // address, which is worse than an obviously truncated one.
  const fits = (el) => el.scrollWidth <= el.clientWidth;
  const ipBoxes = rows.filter(r => r.value === '255.255.255.255/32');
  ok('both worst-case address fields are rendered', ipBoxes.length === 2, rows.map(r => r.value).join('|'));
  // The plain row carries more controls than the bond row (kind toggle, zone,
  // cable indicator), so it is the one that runs out of width first.
  ipBoxes.forEach((el, i) => ok(`the longest IPv4 CIDR is fully visible (field ${i + 1})`, fits(el),
    `${Math.round(el.clientWidth)}px available, needs ${el.scrollWidth}px`));
  // The mode select must not be sharing the address's line — that pairing is
  // what squeezed the CIDR down to "10" when bonds first landed.
  const modeSel = document.querySelector('#ifaceListContainer select');
  const bondIp = ipBoxes[0];
  ok('the bond mode is on its own line, not beside the address', !!modeSel && !!bondIp &&
     Math.abs(modeSel.getBoundingClientRect().top - bondIp.getBoundingClientRect().top) > 4,
     modeSel && bondIp ? `mode@${Math.round(modeSel.getBoundingClientRect().top)} ip@${Math.round(bondIp.getBoundingClientRect().top)}` : 'missing');

  // ---- Typing a two-digit port count must be possible ----
  // The field re-rendered the whole sidebar on every keystroke, which destroyed
  // the input being typed into: after "2" the element is detached, focus falls to
  // <body>, and the "4" of "24" never arrives.
  state.nodes = [normalizeLoadedNode({ id: 'sw', type: 'switch', name: 'Core', x: 0, y: 0, portCount: 8, interfaces: [] })];
  state.links = [];
  select('sw', 'node');
  const portInput = [...document.querySelectorAll('#ifaceListContainer input')]
    .find(el => el.value === '8' && el.type !== 'checkbox');
  ok('the port-count field is rendered', !!portInput, portInput ? portInput.value : 'missing');
  if (portInput) {
    // Type "2". The row is rebuilt, so the live field is a new element — what
    // matters is that focus follows it, not that the old object survives.
    portInput.focus();
    portInput.value = '2';
    portInput.dispatchEvent(new Event('input', { bubbles: true }));
    const live = document.getElementById('portCountInput');
    ok('focus follows the port-count field across its re-render',
       !!live && document.activeElement === live,
       `focus is on ${document.activeElement.tagName}${document.activeElement.id ? '#' + document.activeElement.id : ''}`);
    // Now the "4", into whatever is focused — as a keyboard would.
    if (live) {
      live.value = '24';
      live.dispatchEvent(new Event('input', { bubbles: true }));
    }
    ok('so a two-digit port count can actually be typed', portCountOf(getNode('sw')) === 24,
       String(portCountOf(getNode('sw'))));
  }

  // ---- Lowering the count under a cabled port is refused ----
  // Applying it left the cable on a port the switch no longer had: a fault
  // Topo invented. The refusal must still let "2" → "24" be typed, so the field
  // keeps the keystroke and only the document refuses it.
  state.nodes = [normalizeLoadedNode({ id: 'sw', type: 'switch', name: 'Core', x: 0, y: 0, portCount: 12, interfaces: [] }),
    normalizeLoadedNode({ id: 'pc', type: 'pc', name: 'PC', x: 0, y: 100, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.2/24' }] })];
  state.links = [normalizeLoadedLink({ id: 'l1', source: 'sw', target: 'pc', sourceIface: 'p10', targetIface: 'i1' })];
  select('sw', 'node');
  let field = document.getElementById('portCountInput');
  field.focus();
  field.value = '2';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  const refusal = document.getElementById('portCountRefusal');
  ok('a count under a cabled port is refused', getNode('sw').portCount === 12, String(getNode('sw').portCount));
  ok('and says why, naming the port', !!refusal && !refusal.hidden && /Port 10/.test(refusal.textContent),
     refusal ? refusal.textContent : 'no refusal line');
  ok('the field keeps the keystroke and is marked', field.value === '2' && field.classList.contains('bad'));
  field.value = '24';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  ok('so the next digit still lands', getNode('sw').portCount === 24, String(getNode('sw').portCount));
  field = document.getElementById('portCountInput');
  field.focus();
  field.value = '9';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('blur'));
  ok('leaving a refused field puts the real count back', field.value === '24' && !field.classList.contains('bad')
     && document.getElementById('portCountRefusal').hidden, `${field.value} / ${getNode('sw').portCount}`);
  field.value = '10';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  ok('down to the cabled port itself is fine', getNode('sw').portCount === 10, String(getNode('sw').portCount));

  // ---- A cable past an explicit faceplate shows on it ----
  getNode('sw').portCount = 8;   // as an older build or a hand-edited file could leave it
  select('sw', 'node');
  const overChip = document.querySelector('#ifaceListContainer .faceplate .port-chip.over');
  ok('a cable past the faceplate is drawn after it, marked', !!overChip && overChip.textContent === '10',
     overChip ? overChip.textContent : 'no overflow chip');
  select(null, null);

  // ---- The library folds while something is selected ----
  const rail = document.querySelector('.topo-rail'), row = document.getElementById('libWrapRow');
  const heldPin = libraryPinned();
  setLibraryPinned(false);
  select(null, null);
  ok('nothing selected: the library and the panels share the rail, no row', !rail.classList.contains('lib-wrapped') && row.classList.contains('hidden')
     && document.querySelector('.rail-lib').offsetHeight > 0);
  select('sw', 'node');
  ok('a device selected: the library folds to its row, the panels take the rail', rail.classList.contains('lib-wrapped') && !row.classList.contains('hidden')
     && document.querySelector('.rail-lib').offsetHeight === 0
     // flex 1 on the docked rail; in the phone's drawer (this 780px window)
     // the panel is laid out at its full height in the one scroller (Mobile
     // batch 2, tests/suites/railboxes.js holds the docked rail at 1280px).
     && (matchMedia('(max-width: 900px)').matches ? getComputedStyle(document.querySelector('.rail-props')).overflowY === 'visible'
         : getComputedStyle(document.querySelector('.rail-props')).flexGrow === '1'),
     [document.querySelector('.rail-lib').offsetHeight, getComputedStyle(document.querySelector('.rail-props')).flexGrow].join(' '));
  setSelectionEntries([{ type: 'node', id: 'sw' }, { type: 'node', id: Object.keys(Object.fromEntries(state.nodes.map((n) => [n.id, 1]))).find((id) => id !== 'sw') || 'sw' }]);
  renderSelection();
  ok('so it does for several', rail.classList.contains('lib-wrapped'));
  ok('the row is a finger\'s height', row.getBoundingClientRect().height >= 44, String(row.getBoundingClientRect().height));
  row.click();
  ok('a click on the row opens it, and keeps nothing', !libraryPinned() && !rail.classList.contains('lib-wrapped') && !row.classList.contains('hidden')
     && document.querySelector('.rail-lib').offsetHeight > 0 && row.getAttribute('aria-expanded') === 'true');
  select('sw', 'node');
  ok('until the selection changes', rail.classList.contains('lib-wrapped'));
  const pin = document.getElementById('libPinBtn');
  ok('the 📌 sits beside the row', !pin.classList.contains('hidden') && pin.getAttribute('aria-pressed') === 'false');
  pin.click();
  ok('the 📌 opens it and keeps it open', libraryPinned() && !rail.classList.contains('lib-wrapped') && pin.getAttribute('aria-pressed') === 'true');
  select('sw', 'node'); select(null, null); select('sw', 'node');
  ok('whatever is selected after', !rail.classList.contains('lib-wrapped'));
  ok('and the choice is kept in this browser', (() => { try { return localStorage.getItem('topo-lib-open') === '1'; } catch (e) { return true; } })());
  row.click();
  ok('a click on the row (Fold) lets it fold again', !libraryPinned() && rail.classList.contains('lib-wrapped'));
  select(null, null);
  ok('a click on empty map (nothing selected) brings the library back', !rail.classList.contains('lib-wrapped') && row.classList.contains('hidden'));
  setLibraryPinned(heldPin);

  const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
  }, 50);
}, 400); });

// @realtime @touch 780x360
// The monitoring key on a phone held sideways (docs/SCOPE.md D470;
// js/checks.js placeCheckKey, css/app.css). There the zoom column reaches
// up to the top bar's row and the findings pill stands left of it, so the
// key goes left of the column too, above the handy bar, below the pill's
// place. At 780x360 and 640x320, with findings (the pill shown) and the key
// open: the key is on screen, clear of the zoom column, the findings pill,
// the handy bar and the top bar, and its button owns its centre and folds
// it; folded it stays clear too. No console error.
window.addEventListener('load', () => { setTimeout(async () => {
  const out = [];
  const ok = (n, c, e) => out.push(`${c ? 'PASS' : 'FAIL'} :: ${n}${e ? ' :: ' + e : ''}`);
  const errors = [];
  const cerr = console.error;
  console.error = function () { errors.push([...arguments].map(String).join(' ').slice(0, 160)); return cerr.apply(console, arguments); };
  window.addEventListener('error', (e) => errors.push('error: ' + e.message));
  const el = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const settle = async () => { await frame(); await frame(); await wait(60); };
  const rect = (e) => e.getBoundingClientRect();
  const json = (v) => JSON.stringify(v);
  const shown = (e) => !!e && !e.hidden && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const CK = window.TopoChecks;
  const heldKey = (() => { try { return localStorage.getItem(CK.KEY_OPEN_KEY); } catch (e) { return null; } })();
  try { localStorage.removeItem(CK.KEY_OPEN_KEY); } catch (e) { /* blocked */ }
  CK.state.keyOpen = undefined;

  const N = (id, x, y, extra) => Object.assign({ id, type: 'server', name: id.toUpperCase(), x, y, interfaces: [{ id: 'i1', name: 'eth0', ip: `10.0.0.${x / 10}/24` }] }, extra || {});
  const doc = () => ({ v: DOC_VERSION,
    nodes: [N('a', 100, 120, { checks: [{ id: 'p', proto: 'ping' }] }), N('b', 250, 120, { interfaces: [{ id: 'i1', name: 'eth0', ip: 'not-an-ip' }] }),
      N('c', 400, 120, { checks: [{ id: 'p', proto: 'ping' }] })],
    links: [{ id: 'l1', source: 'a', target: 'b' }, { id: 'l2', source: 'b', target: 'c' }] });

  const check = async (size) => {
    const W = innerWidth, H = innerHeight;
    ok(`${size}: the phone's sideways layout`, mqMatches('(max-height: 500px) and (max-width: 932px) and (pointer: coarse)'), `${W}x${H}`);
    const key = el('checkKey'), btn = el('checkKeyBtn'), zc = document.querySelector('#canvasContainer > .zoom-ctl');
    const pill = el('conflictPill'), hb = el('handyBar'), bar = document.querySelector('.topo-topbar') || document.querySelector('.topo-query');
    ok(`${size}: with findings, the pill shows`, shown(pill));
    ok(`${size}: the key shows, open, with the ring`, shown(key) && btn.getAttribute('aria-expanded') === 'true'
      && !!el('checkKeyList').querySelector('[data-look="configured"]'));
    const kr = rect(key);
    ok(`${size}: the key is wholly on screen`, kr.top >= 0 && kr.left >= 0 && kr.bottom <= H && kr.right <= W, json(kr));
    ok(`${size}: clear of the zoom column`, !overlap(kr, rect(zc)), json([kr, rect(zc)]));
    ok(`${size}: clear of the findings pill`, !overlap(kr, rect(pill)), json([kr, rect(pill)]));
    ok(`${size}: clear of the handy bar`, !shown(hb) || !overlap(kr, rect(hb)), json([kr, shown(hb) && rect(hb)]));
    ok(`${size}: clear of the top bar's row`, !bar || !shown(bar) || kr.top >= rect(bar).bottom, json([kr.top, bar && rect(bar).bottom]));
    ok(`${size}: every line of the open key fits, no scroll`, key.scrollHeight <= key.clientHeight + 1, json([key.scrollHeight, key.clientHeight]));
    const br = rect(btn), hit = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2);
    ok(`${size}: its button owns its centre`, btn.contains(hit), hit ? (hit.closest('[id]') || hit).id : 'none');
    btn.click(); await settle();
    const fr = rect(key);
    ok(`${size}: folded, still clear of the pill and the zoom column`, btn.getAttribute('aria-expanded') === 'false'
      && !overlap(fr, rect(pill)) && !overlap(fr, rect(zc)), json(fr));
    btn.click(); await settle();
  };

  try {
    await document.fonts.ready;
    if (document.body.classList.contains('landing-open')) closeLanding();
    replaceDocument(doc(), { origin: 'file' });
    setView('map'); select(null, null);
    validateTopology(); renderCanvasOnly(); await settle(); await wait(150);
    ok('this page is a 780x360 touch screen', navigator.maxTouchPoints > 0 && innerWidth === 780 && innerHeight === 360, `${innerWidth}x${innerHeight}`);
    await check('780x360');
    await __viewport(640, 320); await wait(400);
    renderCanvasOnly(); await settle(); await wait(150);
    await check('640x320');
    await __viewport(780, 360); await wait(400); await settle();
    ok('no console error', !errors.length, errors.slice(0, 3).join(' | '));
  } catch (err) {
    ok('the suite ran to the end', false, err && (err.stack || err.message));
  } finally {
    try { if (heldKey === null) localStorage.removeItem(CK.KEY_OPEN_KEY); else localStorage.setItem(CK.KEY_OPEN_KEY, heldKey); } catch (e) { /* blocked */ }
    CK.state.keyOpen = undefined;
    const pre = document.createElement('pre'); pre.id = 'TESTOUT'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
  }
}, 300); });

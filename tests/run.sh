#!/usr/bin/env bash
# Runs the suites in tests/suites against the real index.html in headless Chromium.
#
#   ./tests/run.sh            # everything
#   ./tests/run.sh wifi wave  # named suites only
#
# Each suite is injected into a copy of index.html and reports by appending a
# <pre id="TESTOUT"> of "PASS :: name" / "FAIL :: name" lines, which we read back
# out of the dumped DOM. The copy has to sit in the repo root: index.html pulls
# css/ and js/ by relative path, so running it from /tmp would silently load a
# page with no app on it and every assertion would fail for the wrong reason.
#
# ?lang=en pins the locale for every suite. The diagnostics are translated now,
# so a machine whose browser reports es would otherwise fail every assertion that
# matches on an English finding — and the URL parameter beats saved settings, so
# a suite that switches locale cannot leak into the next one either.
#
# #advanced enters the editor. A bare URL is the landing page now (js/library.js),
# and a suite driving the editor from behind a full-screen overlay would be
# testing a state no user is ever in — Escape would reach the landing rather than
# the panel under test. '#advanced' is a real entry, not a test backdoor: it is
# what the mode picker's "Full editor" writes, and on a fresh boot it loads the
# same default document the bare URL used to. The landing itself is asserted in
# tests/suites/library.js.
#
# Served over HTTP, not opened as file://, because file:// treats every external
# script and stylesheet as a foreign origin. That costs us the two things a test
# run most needs: real messages (errors collapse to "Script error." with no file
# or line) and CSSOM access (reading @keyframes out of css/app.css throws, so the
# animation suite silently measures zero). GitHub Pages serves this over HTTP —
# so should we.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

CHROME="${CHROME:-chromium-browser}"
PORT="${PORT:-8731}"
RUNFILE=".testrun.html"
# How much slower than a quiet machine this one may be (CI sets 3: its runner
# also runs the release builds). Every real-clock wait and time budget in the
# suites, the real-clock runner's wait and the virtual clock's budget are
# multiplied by it (window.TOPO_TIME_SCALE). 1 keeps the budgets strict.
TOPO_TIME_SCALE="${TOPO_TIME_SCALE:-1}"
case "$TOPO_TIME_SCALE" in
    ''|*[!0-9.]*|*.*.*|.*|*.) echo "TOPO_TIME_SCALE must be a number such as 1, 2 or 2.5" >&2; exit 2 ;;
esac
export TOPO_TIME_SCALE
VT_BUDGET=$(awk -v s="$TOPO_TIME_SCALE" 'BEGIN { b = int(8000 * s); print (b < 8000 ? 8000 : b) }')
PROBEFILE=".testprobe.js"

command -v "$CHROME" >/dev/null || { echo "no $CHROME on PATH; set CHROME=..." >&2; exit 127; }

python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
trap 'rm -f "$RUNFILE" "$PROBEFILE"; kill $SERVER 2>/dev/null' EXIT

for _ in $(seq 50); do
    if (exec 3<>/dev/tcp/127.0.0.1/"$PORT") 2>/dev/null; then exec 3<&-; break; fi
    sleep 0.1
done
kill -0 $SERVER 2>/dev/null || { echo "could not start a server on :$PORT (set PORT=...)" >&2; exit 1; }

if [ $# -gt 0 ]; then
    suites=("$@")
else
    suites=()
    for f in tests/suites/*.js; do suites+=("$(basename "$f" .js)"); done
fi

total=0; failed=0; missing=0

for suite in "${suites[@]}"; do
    src="tests/suites/${suite}.js"
    if [ ! -f "$src" ]; then
        echo "?? ${suite}: no such suite" >&2; missing=$((missing + 1)); continue
    fi

    # A suite marked '@realtime' awaits Web Crypto, and headless Chromium's
    # virtual clock never lets that finish: the page is dumped as idle with the
    # key derivation still pending, even with a fetch holding the clock. So it
    # runs on Playwright's real clock instead, on Chromium only here (run-cross
    # covers the other engines). Without Playwright it fails, loudly, rather
    # than passing by not running.
    if grep -q '@realtime' < <(head -5 "$src"); then
        if [ ! -d tests/node_modules/playwright ] || ! command -v node >/dev/null; then
            echo "FAIL ${suite}: needs the real-clock runner (cd tests && npm install && npx playwright install chromium)"
            failed=$((failed + 1)); continue
        fi
        rt=$(cd tests && TOPO_ENGINES=chromium node run-cross.mjs "$suite" 2>&1)
        line=$(printf '%s\n' "$rt" | grep -E "^(ok  |FAIL) ${suite}\b" | head -1)
        [ -n "$line" ] || line="FAIL ${suite}: real-clock run reported nothing"
        echo "${line} (real clock)"
        printf '%s\n' "$rt" | grep '^       FAIL ::' || true
        n=$(printf '%s\n' "$rt" | sed -n 's/.*chromium: \([0-9]*\) assertions.*/\1/p' | head -1)
        nbad=$(printf '%s\n' "$rt" | sed -n 's/.*chromium: [0-9]* assertions, \([0-9]*\) failing.*/\1/p' | head -1)
        total=$((total + ${n:-0}))
        case "$line" in
            ok*) ;;
            *) bad=${nbad:-0}; [ "$bad" -gt 0 ] || bad=1; failed=$((failed + bad)) ;;
        esac
        continue
    fi

    python3 - "$src" "$RUNFILE" "$PROBEFILE" "$TOPO_TIME_SCALE" <<'PY'
import sys
suite, runfile, probefile, scale = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4])
html = open('index.html').read()
# Record the first boot error, so a suite that never reports can say why it died
# instead of leaving us to guess. Goes in <head>, ahead of every app script.
# 'error' alone misses the case that matters most now that suites are async: a
# throw inside an async suite body is an unhandled REJECTION, not an error, so
# the run reported "nothing at all" with no reason. Both feed the same box.
# A file, not an inline <script>: index.html carries a CSP that forbids inline
# script, and the probe has to be subject to it like everything else. It also
# counts CSP violations into window.__cspViolations for tests/suites/privacy.js,
# so it goes first in <head>, ahead of the policy and every script it governs.
probe = ('const _be = (msg) => {'
         'if (document.getElementById("BOOTERR")) return;'
         'const p = document.createElement("pre"); p.id = "BOOTERR"; p.textContent = msg;'
         'document.documentElement.appendChild(p); };'
         'window.addEventListener("error", (e) => _be('
         'e.message + " @ " + (e.filename || "").split("/").pop() + ":" + e.lineno));'
         'window.addEventListener("unhandledrejection", (e) => _be('
         '"unhandled rejection: " + ((e.reason && (e.reason.stack || e.reason.message)) || e.reason)));'
         'window.__cspViolations = [];'
         'document.addEventListener("securitypolicyviolation", (e) =>'
         ' window.__cspViolations.push(e.violatedDirective + " " + (e.blockedURI || "inline")));'
         # Boot is asynchronous (it opens the library's IndexedDB store, or
         # finds there is none and settles on the fallback), so the window's
         # load event can arrive before boot has
         # decided. A suite's top-level load listener is held until the app's
         # topo:ready as well; nothing else on the page is touched.
         # No IndexedDB here. It works under the virtual clock, but every wait
         # on it is idle time the clock skips across to the next timer (a
         # toast's 3.2 s, the doc bar's 30 s), so a suite awaiting library
         # writes spends its budget and reports nothing. Every suite in this
         # runner therefore keeps the library on its localStorage fallback,
         # as a browser without usable IndexedDB does. The IndexedDB store runs
         # for real in tests/suites/idb.js (@realtime) and in run-cross.mjs,
         # and its write-behind logic in tests/suites/store.js.
         'Object.defineProperty(window, "indexedDB", { value: undefined, configurable: true });'
         # No motion (js/motion.js): this Chromium does not report
         # navigator.webdriver, and a suite reads the map right after an
         # action, where a device's copy flying into its group would be met.
         # tests/suites/motion.js turns it on for itself.
         'window.TOPO_MOTION = false;'
         # No redraw coalescing (redrawCoalescer, js/state.js), for the same
         # reason: a suite reads the map right after a keystroke.
         # tests/suites/passreuse.js turns it on for itself. And the pass
         # contract's asserts throw (assertNoLookupPass, js/model.js).
         'window.TOPO_COALESCE = false;'
         'window.TOPO_CHECKS = true;'
         # The time scale (TOPO_TIME_SCALE above), for the suites' waits and budgets.
         'window.TOPO_TIME_SCALE = ' + repr(scale) + ';'
         'window.__topoReady = new Promise((r) => window.addEventListener("topo:ready", r, { once: true }));'
         'const _wadd = window.addEventListener;'
         'window.addEventListener = function (type, fn, opts) {'
         ' const s = document.currentScript;'
         ' if (type === "load" && fn && s && /(^|\\/)tests\\/suites\\//.test(s.getAttribute("src") || "")) {'
         '  const f = typeof fn === "function" ? fn : (e) => fn.handleEvent(e);'
         '  return _wadd.call(this, type, (e) => window.__topoReady.then(() => f.call(window, e)), opts); }'
         ' return _wadd.call(this, type, fn, opts); };')
open(probefile, 'w').write(probe)
if '<head>' not in html or '</head>' not in html or '</body>' not in html:
    sys.exit('index.html is missing <head>, </head> or </body> to inject into')
html = html.replace('<head>', '<head><script src="' + probefile + '"></script>', 1)
open(runfile, 'w').write(html.replace('</body>', f'<script src="{suite}"></script>\n</body>', 1))
PY

    dom=$("$CHROME" --headless --disable-gpu --no-sandbox \
          --virtual-time-budget="$VT_BUDGET" --dump-dom "http://127.0.0.1:$PORT/$RUNFILE?lang=en#advanced" 2>/dev/null)

    results=$(printf '%s' "$dom" | python3 -c '
import sys, re, html
dom = sys.stdin.read()
m = re.search(r"<pre id=\"TESTOUT\">(.*?)</pre>", dom, re.S)
print(html.unescape(m.group(1)).strip() if m else "")
')

    if [ -z "$results" ]; then
        boot=$(printf '%s' "$dom" | python3 -c '
import sys, re, html
m = re.search(r"<pre id=\"BOOTERR\">(.*?)</pre>", sys.stdin.read(), re.S)
print(html.unescape(m.group(1)).strip() if m else "")
')
        echo "FAIL ${suite}: reported nothing${boot:+ -- ${boot}}"
        [ -z "$boot" ] && echo "       (no boot error either; suite may not have run)"
        failed=$((failed + 1)); continue
    fi

    n=$(printf '%s\n' "$results" | grep -c '^\(PASS\|FAIL\) ::')
    bad=$(printf '%s\n' "$results" | grep '^FAIL ::')
    total=$((total + n))

    if [ -n "$bad" ]; then
        nbad=$(printf '%s\n' "$bad" | wc -l)
        failed=$((failed + nbad))
        printf 'FAIL %-12s %d/%d\n' "$suite" "$((n - nbad))" "$n"
        printf '%s\n' "$bad" | sed 's/^/       /'
    else
        printf 'ok   %-12s %d\n' "$suite" "$n"
    fi
done

echo "---"
if [ "$failed" -eq 0 ] && [ "$missing" -eq 0 ]; then
    echo "$total assertions, all passing"
else
    echo "$total assertions, $failed failing${missing:+, $missing suite(s) missing}"
    exit 1
fi

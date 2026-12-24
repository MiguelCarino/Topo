# UI workflow review: the sidebar, and what is around it

Written 2026-12-06 against commit 996d65f. Nothing in the app was changed.

**How it was made.** Five agents read the code by area: the desktop rail, the narrow-screen
drawer, the map and selection, the views and modes, and the menus and dialogs. A sixth
drove the running app in Chromium 131 (Playwright) at 1920×1080, 1366×768, 1024×768 and
390×844 touch, through seven everyday tasks. Three agents then designed the sidebar from
different angles (canvas-first, manual-first, adaptive), and three judges scored the
designs from the point of view of a technician on a 1366px laptop, clinic staff on a
tablet, and the maintainer. Separately, a skeptic tried to refute each of the 30 most
severe friction points against the code. None was refuted, though most were re-rated
from high to medium. The four bugs below were checked by hand afterwards.

## The answer: the sidebar

### Should it hide and show by itself by default?

**No.** Keep it docked by default at every desktop width, and give the user an easy,
remembered way to collapse it. Two of the three judges chose the manual-first design
(31/40 each). The third, judging for clinic staff, preferred the adaptive one, but agreed
on the point that matters: the Simple view's rail is the staff's whole toolbox (palette,
device card, Report a problem), so it must never disappear by itself.

The reasons:

- The rail is driven by the selection. Nearly every click on the map changes what the
  rail shows. A rail that also comes and goes on its own would move under the pointer
  on almost every click. Even today, the library fold alone moves the tab strip about
  310px on each select and deselect. Users already find that disorienting, and it is
  the most-confirmed finding in this review.
- An overlay that pops up on a click covers the left 340px of the map, so the camera has
  to move. It also depends on telling a click from a drag, which the user cannot see.
  All three judges rejected the canvas-first design (17–19/40).
- Nothing is lost on the day it ships: the default stays as it is today.

There is **one automatic hide worth having**: the **Rack** view, and probably the
**Table** view, start with the rail collapsed, because Rack has its own selection bar
and actions, and the Devices table is far wider than the screen. Going back to Map
restores the user's own choice. This is not saved, so it never overrides that choice.

### How it would behave

| State | What it looks like | How you get there |
|---|---|---|
| **Docked** (default) | As today: 340px beside the map. | Default, or « / » / P. |
| **Collapsed** | A ~44px strip down the left edge: », the palette, the panel tabs as icons, and the Findings count. | « or **P**. Saved per browser in one localStorage key. |
| **Peek** (while collapsed) | The full rail slides over the map's left edge, with no scrim. The map behind it stays live and is not resized. | Asking for something that lives in the rail: a strip icon, **Enter** (edit the selection), A, T, W, a tab's number, Shift+1/2/3, the Findings count. It closes on Esc, a click on empty map, or the strip's ». It is never saved. |
| **Drawer** (≤900px) | Unchanged: today's phone and tablet drawer. | ☰. |

Rules that keep it predictable:

- **Nothing on the map changes Docked or Collapsed.** Selecting, deselecting, dragging and
  resizing the window leave it alone. The width only picks the state on the very first visit.
- **The map does not jump.** When the rail docks or collapses, `state.camera.x` shifts by
  the change in width in the same frame, so the drawing stays where it was on screen
  (`pinCanvasSize`, js/app.js:1109-1121). When a peek is open, Fit and pan-into-view
  allow for it on the left (`mapViewport` / `measureMapViewport`, js/app.js:1161-1206).
- **The control stays in one place.** It sits in the rail's top corner, where the phone
  drawer's ✕ is, not in the navbar, which folds its actions into More on narrow bars.
- **Esc goes in layers:** a peek closes first, and only the next Esc deselects.
- **Accessibility:** a collapsed or closed rail is `inert` and `aria-hidden`. If focus
  was inside it, focus moves to ».
- **Existing users:** a browser with `topo-lib-open = 1` (the library pinned open)
  starts Docked. That is today's behaviour anyway.

### Can the user set and unset it easily during a workflow?

Yes, three ways, all one action and all remembered: the « / » button in the same spot at
every width, the **P** key (free in `SHORTCUTS`, js/app.js:3109-3168), and a line in
Settings. Peek gives one-off access without changing the saved choice.

## Fix the fold before adding a collapse

Most of the "the sidebar gets in my way" feeling comes from how the library folds
inside the rail today, not from the rail being visible. These fixes need no new rail
state and should land first:

1. **Fold by tab, not only by selection.** The network-wide tabs (Subnets, Groups,
   Wi-Fi, Providers, Watched, Findings, Problems) never need the palette, so they always
   get the whole rail. The library then no longer folds under the pointer when a line in
   those panels selects something (js/ui.js:3194-3223; js/groups.js:556,
   js/networks.js:396, js/providers.js:287, js/diagnostics.js:3197).
2. **Separate "open it once" from "pin it".** Today the only way to see the palette while
   something is selected is the fold row, which saves a lasting pin (`topo-lib-open`)
   without saying so. A plain click should open the library until the selection changes;
   a separate 📌 pins it. Pressing 1/2/3 (Shift+1/2/3 since D472) while the library is folded should unfold it:
   today they switch a tab nobody can see (js/app.js:3123-3125).
3. **Where a selection came from.** A device clicked *on the map* while Findings, Subnets
   or Groups is showing switches the panel to Configuration. Today its editor stays
   hidden behind the old tab. A selection made *from inside the rail* keeps its tab
   (js/ui.js:3320-3330).
   *Replaced for the map by docs/SCOPE.md D471 (2026-12-24): a pick on the map keeps the
   tab, which narrows to it; a selection from inside the panel still keeps its list.*
4. **Sticky tabs on desktop**, as on phones, and the scroll position reset when the tab
   or the selected item changes (css/app.css:3228-3266, js/app.js:3315-3327).
5. **One `TopoRail.reveal(tab)` / `conceal(reason)` helper** to replace the nine
   hand-written `document.querySelector('[data-ws-toggle]').click()` calls
   (js/diagnostics.js:3110, 3200; js/locate.js:247, 279; js/incidents.js:1161, 1527;
   js/providermode.js:412; js/rackview.js:180, 1936) and js/mobile.js:302. Ship it first
   as a refactor that changes no behaviour; the touchdrawer suites check it. Collapse and
   peek then go through the same helper.

## Build order

Each step lands on its own, with its suites green.

1. The reveal/conceal refactor (no behaviour change).
2. The fold fixes above (items 1-4).
3. Collapse: «, P, the strip, camera compensation and the left inset. A new suite at
   1024 and 1366 checks that a node's screen position moves less than 1px across a
   toggle, and that the state survives a reload.
4. Peek, a guarded Enter, and layered Esc.
5. Rack (and Table) start collapsed.
6. Tablets: drop the drawer's scrim from 641 to 900px, so a tap on another device swaps
   the card instead of closing the drawer. After a palette tap, keep the drawer on the
   palette (js/mobile.js:392-404).

Every new label goes into es, pt-BR, ja and ru (js/i18n.js), so the set of new words
is kept small: Collapse, Show the panel, Pin.

## Bugs found on the way (confirmed)

| | Bug | Where | Evidence |
|---|---|---|---|
| 1 | **Rack view: picking a cable throws in Chromium**, so the Windows app (WebView2) and Chrome users are affected. `isPointInStroke(new DOMPoint(…))` throws "parameter 1 is not of type 'SVGPoint'" in Chromium 131; Firefox 132 and WebKit 18.2 accept it. Use `svg.createSVGPoint()` with x and y set, which every engine accepts. Not checked on Chrome newer than 131. | js/rackview.js:1467, 1489 | Reproduced in all three engines |
| 2 | **Backspace or Delete deletes the selected devices while a rail button has focus.** The key guard only skips INPUT, TEXTAREA and SELECT, so after a click on a tab or button, Backspace deletes. It can be undone, but the user thinks they are "in the panel". | js/app.js:3146, 3238-3243 | Read |
| 3 | **Esc that closes a menu also clears the selection**, and ends link mode and Trace to…. carino-ui.js closes the menu on Esc without `preventDefault`, and `topoOverlayOpen()` does not count an open menu. | carino-ui.js:142, js/app.js:3063, 3160 | Read |
| 4 | **A click on the report dialog's backdrop throws away the typed header.** The header is kept only on Download or Print, and the backdrop is a 16px strip around a full-screen preview, so it is easy to hit. Either keep the header on close or ignore backdrop clicks. | js/app.js:4262, js/report.js:3546 | Read |

## Other friction (confirmed by a skeptic, most severe first)

Medium:
- **The rail cannot be hidden on a desktop at all.** It takes 18% of a 1920px window,
  25% at 1366, 33% at 1024 and 38% at 901. At 900/901px the layout jumps straight from
  the drawer to the full rail. MOBILE.md M57 already lists this as unfinished.
- **A left-button pan deselects as soon as the button goes down** (js/app.js:2611-2623),
  and it also clears the "Does A reach B?" answer (js/app.js:2617). Only a click that did
  not move should deselect.
- **The Export menu holds everything:** New, Open, Import, templates, history and share,
  not only exports. Call it File (or split it into **Network ▾** and **Share & export
  ▾**) and give it section headings. Address lists and Save as template belong with the
  network's editors, not under Export (index.html:144-199).
- **Nine small tabs in one strip that wraps, doing two jobs.** Configuration and
  Diagnostics are about the selection; the other seven are about the whole network. A
  vertical icon bar for the network-wide panels would match the collapsed strip
  (index.html:280-315).
- **A new cable is neither selected nor offered for editing** (js/ui.js:1689-1714). A
  toast with "Edit cable" would do.
- **A plain visit always opens the Full editor, even for people who chose Simple**
  (js/app.js:4328). This is deliberate (D329) and still open with the owner.

Low:
- In the default state, half the rail is an empty "Select a node or link" box
  (index.html:318). It could show a short summary of the network.
- The device's name scrolls out of sight in a long properties pane, and Delete is at the
  very bottom (index.html:471-900). A small sticky header would fix both.
- Going from Full to Simple is buried in About ▸ How to use. A "View: Full ▾" chip would
  make it visible.
- The reach answer bar is centred on the window, not on the map
  (css/app.css:4112-4113).

## Not checked by a skeptic (low severity, from the readers)

Notable ones: the bulk panel is 1,100-1,800px tall with Preview at the bottom; the menus
claim menu semantics but have no arrow-key navigation; there are two modal systems with
different focus handling; the shortcut list leaves out undo/redo; "Simple" names both a
sample size and a view; the Simple view still says "node or link"; there are three
overlapping ways to bring data in; and on a phone, #advanced opens on the Table.

The full list (72 points), the three designs, the judges' scores and the walkthrough's
screenshots are in the session's scratch folder; ask for any of them to be copied here.

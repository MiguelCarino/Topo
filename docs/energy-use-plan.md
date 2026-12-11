# Plan: energy use (declared watts against the last bill)

Proposed 2026-12-10. The owner asked to start without answering
[the open questions](#open-questions), so their recommendations stand
(docs/SCOPE.md D466). Stage 1 (the format, v23, and the arithmetic,
js/energy.js), stage 2 (the editor) and stage 3 (the bill's dialog, the
report section and the two notes) landed 2026-12-10/11; stage 4 (docs) went
with each. The samples moved from stage 0's Watts column to powerW in stage 2. Line numbers are as
of commit d7a7a32.

The idea, in the owner's words: "a very basic powerline mapping, users can also
declare the wh usage of a node, or whole area. Updates the wh of their last bill and
topo automate the calculus and detects the nodes and areas that spends the most."

This plan was written from a review of the idea against the code: five reviewers
(scope, format, the arithmetic, the interface, reuse and cost), each checked by a
second reader who tried to refute every citation.

## Why

A site's owner gets an electricity bill and has no idea which part of it the
network room, the servers or a floor account for. Topo already knows every device,
the room and rack it is in, and what each PoE port feeds. Adding a declared figure
per device or per area, and the last bill, lets Topo say how much of the bill the
listed equipment explains and which devices and areas account for the most of it.

## What it is

- **Numbers, not drawings.** A device or an area (a group) can carry an average draw
  in watts and the hours a day it is on. The network carries its last bill: kWh, from
  one date to another. Nothing new is drawn on the map: no circuits, outlets, breakers
  or power cords (README.md:48 keeps its promise, reworded; see the format section).
- **Worked out, never stored.** For the bill's days, each figure becomes kWh:
  `kWh = watts × hours a day × days / 1000`. Totals per area, the share of the bill
  and the remainder are worked out on screen, the way age and next service are
  (FEATURES.md:50).
- **Declared, not measured.** Topo never measures power and never guesses it
  (FEATURES.md:55, "judged only from what is recorded"; README.md:45, not a scanner).
  The ranking sorts what people typed in, and every list says so.

### The name

Not "powerline", and not "Power" alone:

- `powerline` is already a link medium, networking over the mains (FORMAT.md:217,
  js/model.js:780 and :782, js/report.js:137, the sample link k34 in js/data.js:631).
  Its translations are "Línea eléctrica" (js/i18n.js:1975), "Rede elétrica" (:5838)
  and "По электросети" (:9696), and the simple view calls it "Through power outlets"
  (index.html:515), "Por enchufes (PLC)" in Spanish. Those are the words a clinic would
  use for an electrical map.
- "Power" is the Power / UPS provider service (js/model.js:5214, aliases at :5225) and
  the Power cut tile in Report a problem.
- The NetBox export already writes a `powerline` link as NetBox's cable type `power`
  (js/netboxexport.js:70), a mains cord there, and the importer reads any `power` cable
  back as `powerline` (js/importers/netbox.js:250). Nothing here may make that worse.

Proposed: **Energy use** (es "Consumo eléctrico", pt-BR "Consumo de energia",
ru "Энергопотребление", ja "電力使用量"). Field labels: "Average power (W)" and
"Hours a day". The existing medium keeps its name.

### Counting rules

These decide whether the ranking is right, so they are written down before any code.

1. **Units.** Watts and hours a day are typed; the bill is kWh over two dates. Never
   "Wh" with no period. Hours a day blank means 24 (network gear is always on).
2. **Days.** `days = to − from + 1`, whole days, both dates in the bill.
3. **What counts.** Only devices with status active or no status (FORMAT.md:140).
   Planned and retired devices are left out (isRetired, js/model.js:1512), and a line
   under the result says how many. Clouds, VMs and containers take no figure, the
   canDrawPoe rule (js/model.js:2293; isVirtualType at :12): their host's figure covers
   them.
4. **PoE.** A device with a PoE draw is powered by its switch, so its draw is already
   inside the switch's own figure. It is never added to any total. Its line shows
   "up to 6,49 W, through SW-1", greyed. poeLoad (js/model.js:2329) is not reused for
   sums: it charges a device cabled to two switches to both on purpose (comment at
   :2321-2324) and counts planned devices. Only its walk (cables into PoE ports) is
   reused, to name the feeding switch.
5. **Areas.** A group's figure is **the area's whole use** (for example a sub-meter
   reading, or an estimate for a room). Going up a device's groupChain
   (js/model.js:4043), the highest group with a figure wins: everything inside it is
   its breakdown, not added again. When a breakdown adds up to more than the area's
   figure, the area shows a warning ("the devices listed inside add up to more than
   the figure for Server room") and its own figure still counts. The other meaning
   (the figure is only what is not drawn as devices, added on top) is open question 2.
6. **The remainder.** `Not itemised = bill − the site's declared total`. It is its
   own line, always shown, with how many counted devices have no figure. If the
   declared total is more than the bill, there is no negative line: a warning says
   "Your figures add up to 1 480 kWh, more than the bill's 1 240 kWh: check the hours
   a day or the watts."
7. **Never scale.** Declared figures are never multiplied to match the bill. Scaling
   keeps the order and invents the size: with 5 % of the bill declared, a 12 W router
   would show as 240 W.
8. **Rank like with like.** Areas are ranked within their kind (rooms against rooms,
   floors against floors; GROUP_KIND_NAMES, js/model.js:4050). A deep total
   (groupMembers, js/model.js:4075) makes every building outrank its own rooms.
   An area whose figure is only the sum of its devices shows "from 4 of 9 devices"
   and ranks after a complete one with the same figure.
9. **Rounding.** Sum unrounded values; round only to show: watts and kWh to one
   decimal, shares to a whole percent, in the locale's decimal mark (wattsText).

### Worked example

Bill 2026-09-15 to 2026-11-13: 60 days, 412 kWh.

| Item | Declared | kWh in 60 days |
|---|---|---|
| Router | 12 W × 24 h | 17.3 |
| Switch | 45 W × 24 h | 64.8 |
| Camera (PoE 6,49 W, through Switch) | shown, not added | — |
| NAS | 30 W × 24 h | 43.2 |
| PC | 120 W × 8 h | 57.6 |
| Printer | no figure | — |

"Server room" (a group) holds Router, Switch, NAS and Camera and has its own figure,
150 W × 24 h = 216 kWh. Its breakdown is 125.3 kWh, so 90.7 kWh of the room is not
itemised. The site's declared total is the room's 216 + the PC's 57.6 = 273.6 kWh,
66 % of the bill. Not itemised: 138.4 kWh (34 %), with one counted device (the
printer) that has no figure.

## In the editor (full editor only)

- **Device panel**, in the Asset section: Average power (W) and Hours a day, with
  the poeDraw parser's habits (js/model.js:2260; "12", "12,5", "12 W"). A device with a
  PoE draw shows "Powered through SW-1" instead of the fields.
- **Groups tab**, under a group's Edit: the same two fields. The group card adds a
  line once a bill exists: "≈ 216 kWh per bill · 52 % · 125 kWh itemised".
- **Table**: Average power (W), Hours a day and kWh per bill columns, sortable,
  offered once any device has a figure (as tvPoeOffered does, js/table.js:402).
- **Change all**: sets both fields, with can and skipWhy like poeDraw
  (js/bulk.js:155): "A cloud, a VM or a container takes no power figure of its own."
- **Search**: `has:power`. No new operator.
- **The bill**: one small dialog, "Last electricity bill…" (from the Export menu, next
  to the report header): kWh, from, to. Only the last bill is kept. Typing a new one
  replaces it, and the log says so.
- **Simple view**: nothing in version 1. A manager can't edit areas there (the Groups
  tab is full-editor only, js/groups.js:35). The technician fills in figures; the
  manager types the bill and reads the report.

### Reading the bill's kWh

customNumber (js/model.js:6209) reads "1,250" as 1.25, and so does wattsFromText.
A CFE bill prints whole kWh, often with a comma for thousands. The bill's kWh is read
as a whole number: digits with optional thousands separators (`,` `.` or a space in
groups of three) are taken as thousands; anything with one to two digits after a
separator is refused with "Write the whole kWh from the bill, for example 1250".

## In the report

An **Energy use** entry in REPORT_SECTIONS (js/report.js:2841), off by default and
offered once a bill exists, modelled on capacityPoe (js/report.js:2211):

- The bill (kWh, dates, days), the declared total and its share, and the Not itemised
  line.
- Areas by kWh within their kind, with share and coverage.
- The 10 devices with the most kWh in the period.
- Heading note: "Declared, not measured."
- One line in the client summary when the section is ticked: "Listed equipment
  accounts for 274 of the 412 kWh on the last bill."

It is not a finding: being the biggest user is not a fault. Two warnings only, as
info notes that are listed and never counted (js/diagnostics.js:2088): the
declared total is more than the bill, and an area's breakdown is more than its figure.

Provider reports and incident reports leave the section out unless it is ticked.

## The format (next free document version)

All of it in one bump (BACKLOG.md: allocate the number at landing time). The
migration step only changes `v`, like `{ from: 21, to: 22, … }` (js/model.js:7148).

| Where | Key | Meaning |
|---|---|---|
| `nodes[]` | `powerW` | Average draw while on, 0.1 to 99 999 W (five digits, as every watts field reads), two decimals; absent when empty. Not written on cloud, vm or container. |
| `nodes[]` | `powerHours` | Hours a day it is on, 0.1 to 24; absent means 24. |
| `groups[]` | `powerW`, `powerHours` | The area's whole use, same ranges. |
| document | `bill` | `{ from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', kwh: >0 }`, the last bill only. |

- **Ranges.** The PoE helpers stop at 100 W (asPoeDraw, js/model.js:2282) and five
  integer digits (wattsFromText). A room's air conditioning needs more, so the new
  fields get their own range through asWatts with new limits.
- **Schema.** A new schema file; `additionalProperties` is false on node and group,
  and the format test fails on any key the schema does not list.
- **CSV.** `power_w` and `power_hours_per_day` at the end of devices.csv (after
  NODE_FIELDS' last row, js/model.js:1779) and groups.csv (GROUP_FIELDS, :3972).
  Aliases: "power draw", "power draw w", "watts", "consumption w"; never a bare
  "power" or "port power", which are PoE's (js/csv.js:650-655). "none" clears.
  The bill is in no sheet. Export then import changes nothing (a round-trip suite like
  csv21.js).
- **Merge.** `bill` joins MERGE_KINDS (js/merge.js:97) as one value: the later `to`
  wins without asking; the same `to` with different contents is one conflict.
  Device and group fields take the generic per-field rules. CHANGE_KINDS
  (js/changes.js:435) gains "Last electricity bill".
- **NetBox export.** `topo_power_w` and `topo_power_hours` in TOPO_FIELDS
  (js/netboxexport.js:40); groups ride in topo_more. README.txt lists "the last
  electricity bill is not exported".
- **No money.** No price, tariff or currency in version 1. CFE tariffs are tiered and
  the bill carries fixed charges and taxes, so splitting the money by share of kWh
  would give every device the average price, which is wrong.
- **README.md:48** becomes: "power use is recorded as numbers; power, weight and
  device models are not drawn." A decision entry in SCOPE.md records it.

## Where it touches the code

- js/model.js: the field rows, asWatts limits, a bill kWh reader, the migration step,
  and one pure `energyTotals(doc)` next to poeLoad that applies the counting rules
  and returns per-device, per-area and site figures.
- js/ui.js and js/groups.js: the fields; js/bulk.js; js/table.js; the search's
  `has:` list.
- A small bill dialog; js/report.js (section and summary line); js/diagnostics.js
  (the two info notes); js/changes.js; js/merge.js and js/mergeui.js.
- js/csv.js; js/netboxexport.js; schema/; docs/FORMAT.md, FEATURES.md, README.md,
  SCOPE.md.
- js/i18n.js: about 20 to 25 strings, all in MESSAGES and so complete in es, pt-BR,
  ru and ja in the same change (tests/suites/i18n.js fails otherwise).
- Tests: a new energy.js suite (the counting rules one by one, the worked example,
  the PoE exclusion, nested areas, the Spanish decimal comma, the bill's thousands,
  the report text in one locale), a CSV round trip, a merge case, and the version
  updates in about 8 existing suites.

Size: about 15 to 18 files and 1 000 lines, plus the schema copy. The last bump
(security zones, 36c0b2c) touched 20 files.

## Stages

0. **Owner decisions** (the open questions), then a trial with no code: a number
   custom column "Watts" (FORMAT.md:276-280) on one real site. Custom columns already
   sort in the Table (js/table.js:996) and print through a saved search. If nobody
   fills it in, stop here.
1. **Format and arithmetic**: the fields, the bill, the migration and schema,
   `energyTotals` and the energy.js suite. CSV, merge and NetBox in the same stage, so
   every saved file is complete from the first build that writes the new version.
2. **Editor**: the device and group fields, Change all, the Table columns,
   `has:power`, the group card line.
3. **Bill and report**: the bill dialog, the report section and summary line, the two
   info notes.
4. **Docs**: FEATURES, FORMAT, README, SCOPE decision, tests/README row.

Translations land with the strings in every stage.

## Left out

- Circuits, outlets, breakers, PDUs or power cords on the map or in the rack view.
- Device types for appliances (air conditioning, lights, fridges): an area's figure
  covers what is not drawn.
- Money, tariffs and currency.
- Hours on from the monitoring's statistics: they measure whether a device answered,
  not whether it drew power, and they live outside the document (SCOPE.md:1401-1409).
- Reading measured draw from importers (UniFi port power, NetBox power ports; D116
  lists power cables and leaves them out, SCOPE.md:1275-1276), smart plugs or meters.
- A history of bills. Only the last one.
- Any change to the `powerline` medium, Power / UPS providers or Power cut routing.

## Open questions

1. **"Powerline mapping."** This plan reads it as electrical use, not the existing
   networking-over-mains medium, and drops drawn circuits. Confirm, and confirm the
   name Energy use.
2. **What an area's figure means.** Proposed: the area's whole use; devices inside
   are its breakdown (rule 5). The alternative: only what is not drawn as devices
   (lights, air conditioning), added on top of the devices. The alternative never
   conflicts but does not fit a sub-meter reading. Pick one; both are never offered.
3. **One bill per network, or one per meter.** Proposed: one per network. A site with
   several buildings on separate meters would then need one network per meter, or a
   later version with the bill on a group (or on a Power provider, which already has
   an account field, js/model.js:5250).
4. **Money.** Proposed: none in version 1.
5. **Where the bill is typed.** Proposed: a dialog in the Export menu. Alternatively
   in the report header dialog, where the manager already types the site and client.
6. **Default hours a day.** Proposed: 24. A PC or a printer is usually less, so the
   panel could suggest 8 for PC, laptop and printer when the field is first filled.

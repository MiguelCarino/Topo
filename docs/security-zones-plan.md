# Plan: security zones (zone-based firewalls)

Proposed 2026-12-06, not started. Nothing here is decided until the owner answers
[the open questions](#open-questions). Line numbers are as of commit 996d65f.

## Why

Textbook firewall diagrams draw the network as two or three named areas, INSIDE,
OUTSIDE and often a DMZ, with a firewall between them and a rule for each pair:
inside to outside allowed, outside to inside dropped. Cisco IOS zone-based firewall,
UniFi's zone-based firewall, pfSense and OPNsense interfaces, FortiGate and Palo Alto
zones, and MikroTik interface lists all work this way.

[`examples/topo_ios-zone-based-firewall.json`](examples/topo_ios-zone-based-firewall.json)
is that diagram drawn in Topo today. It gets close:

- The two areas are **groups** (`INSIDE`, `OUTSIDE`, kind `custom`). They are drawn as
  dashed frames.
- The rule is two **address lists** (D444), with `OUTSIDE` blocked from `INSIDE`.
  "Does server reach PC1?" answers *The address lists say OUTSIDE may not reach
  INSIDE*. PC1 still reaches the servers.

It falls short in five ways, and those five are this plan:

1. **Lists go by address. A zone firewall goes by interface.** R2, the transit router,
   is in neither list, so "R2 reaches PC2" comes out true. On the real R1, that
   traffic arrives on Serial4/0, which is in OUTSIDE, and is dropped. A device that
   moves subnet, or a subnet nobody listed, is in the same position.
2. **No default.** On a zone firewall, traffic between two zones with no rule is
   dropped. With address lists, a pair that nothing mentions passes.
3. **No services.** A zone pair allows *some* traffic: inspect HTTP, HTTPS and DNS.
   A list rule is all or nothing. The device's Allowed Ports are about the device, not
   the firewall.
4. **The zone is not drawn as one.** The group frame and the list are two unrelated
   records that have to be kept in step by hand. The map shows nothing about which
   way traffic may go.
5. **Nothing checks the zone setup.** Topo can't flag an interface on a zone firewall
   that is in no zone (Cisco drops all its traffic), a `pass` rule with no rule for the
   return traffic, or a zone that holds no interface.

## What it is

A **security zone** is a name given to interfaces of a firewall (any device: router,
firewall, L3 switch, edge gateway). The zone holds everything reached through those
interfaces without crossing that firewall again. A **zone rule** says what may go from
one zone to another through that firewall: `inspect` (allowed, and the replies come
back), `pass` (allowed one way only), or `drop`, optionally limited to some ports.

As with address lists, this records what the firewall is set to do. Topo reads no
firewall and writes none.

### Behaviour

- **On a device with zones** (a "zone firewall"):
  - Traffic in and out through the same zone passes.
  - Between two zones it follows the rule for that pair. A pair with no rule is
    dropped.
  - An interface in no zone passes nothing to or from a zoned interface. That is
    Cisco's behaviour and the usual one; see open question 2.
  - Traffic to or from the firewall itself (Cisco's `self` zone) passes unless a rule
    says otherwise.
- **Membership is computed, never stored per device.** A device is in zone Z of
  firewall F when the walk from it reaches F through one of Z's interfaces. A device
  reached from two zones of the same firewall (a loop round the firewall) is a
  finding, not a guess.
- **Does A reach B?** and **Trace** obey the rules. A blocked answer names the
  firewall and the pair: *R1 drops OUTSIDE → INSIDE: no rule for that pair.* A rule
  limited to ports reads like the Allowed Ports reason: *R1 lets INSIDE → OUTSIDE
  through on 80, 443 and 53 only.*
- **Address lists stay.** They are the right record for MikroTik address lists and
  UniFi groups. A reach question checks both, and either one can block. Neither
  replaces the other.

### On the map

- Each zone is a tinted region round its devices, with a name tab, drawn the way subnet
  zones are (`js/ui.js:594-650`) but in a colour of its own. It sits under subnet zones
  and over group frames.
- The firewall's interfaces carry a small zone chip at the cable end, so the boundary is
  visible: `Fa0/0 · INSIDE`, `Se4/0 · OUTSIDE`.
- With a zone firewall selected, an arrow between two zone tabs shows each rule
  (solid for inspect, dashed for pass, nothing for drop).

### In the editor (full editor only)

- **Export → Security zones…**, beside Address lists: one card per firewall with zones.
  It lists each zone and its interfaces, and a **rule grid** with rows *from* and
  columns *to*. Each cell reads *Drop* (empty), *Inspect* or *Pass*, plus ports. One
  undo step per change, as `js/lists.js` does.
- The device panel's interface row gets a **Zone** select (none, the firewall's zones,
  *New zone…*).
- Search: `zone:INSIDE`, and `has:zone` / `-has:zone`.

### Checks (findings)

- An interface on a zone firewall that is in no zone, with a cable on it. Warn: *All
  traffic through Gi0/2 is dropped.*
- A `pass` rule with no rule back the other way. Info: *Replies to INSIDE → OUTSIDE
  are dropped. Use inspect, or add OUTSIDE → INSIDE.*
- A zone with no interface, or one whose interfaces have no cable.
- A device reached from two zones of the same firewall.
- A rule naming a zone the firewall does not have. Dropped on reading, as list
  references are.

### In the report

A **Security zones** section under Addressing, after Address lists. It has one table
per zone firewall: its zones with their interfaces and how many devices each holds,
then the rule grid. It gets its own tick, and its rows go into the summary's "what
needs attention".

### Importers

- **Cisco IOS `show running-config`** (`js/importers/cisco.js` reads CDP and MAC
  tables today). It reads `zone security X`, `zone-member security X` under each
  interface, `zone-pair security P source A destination B` with `service-policy type
  inspect`, and the policy-map and class-maps behind it: `inspect`, `pass` or `drop`,
  and the ports from `match protocol http|https|dns…`. A class it cannot reduce to
  ports is kept as allow-all and said.
- **UniFi** zone-based firewall (Network 9+): zones, the networks in each, and the
  policies between zones.
- **MikroTik** interface lists, plus `in-interface-list` / `out-interface-list` in
  the forward chain.
- **pfSense / OPNsense** `config.xml`: interfaces as zones, rules on each interface.
  This would be a new importer, so it is the last one. Built after the seven stages
  (docs/SCOPE.md D465, step 9o): every assigned interface is a zone, the interface tabs'
  rules read first match, the default deny kept.

## The format (document version 22)

New key `zones` (at most 64), after `lists`:

| Key | Meaning |
|---|---|
| `id` | Stable id, `sz` and a number. |
| `name` | Required. Unique on its firewall, case-insensitive. |
| `device` | The firewall's device id. |
| `members` | Interface ids on that device (at most 64). |
| `rules` | `[{ to, action, ports }]`: `to` a zone id on the same device, or `"self"`; `action` `inspect`, `pass` or `drop`; `ports` the same text as Allowed Ports (absent: all). At most 64. |
| `colour` | Optional, from the subnet-zone palette. |
| `notes` | Free text. |

A rule lives on the zone the traffic comes from, as a list rule does. Migration from
v21 adds nothing. A v21 Topo opens a v22 file read-only (FORMAT.md section 1), as it
should. The keys go through `readFields` like `LIST_FIELDS` (`js/model.js:5397`).
Merging matches by device and name. The spreadsheet carries no zones, as it carries no
lists.

## Where it touches the code

| Area | File | What |
|---|---|---|
| Model | `js/model.js` (near `LIST_FIELDS`, 5397; `listsHolding`, 5428; `listBlockBetween`, 5440) | `ZONE_FIELDS`, `normalizeZones`, `serializeZones`. Pure helpers: `zonesOn(device)`, `zoneOfIface(device, ifaceId)`, `zoneVerdict(fw, inIface, outIface, port)`. |
| Reach | `js/diagnostics.js` (`calculateReachability`, 1175; `reachabilityWalk`, 1188) | The walk carries the interface it entered each device on, and a zone firewall consults `zoneVerdict` before going on. This is the largest change. The walk keys on device and `viaNet` today, so it needs to key on the entering interface at zone firewalls only, to keep the 300-device budget. |
| Answer | `js/tracetarget.js` (`answer`, 199; `reasonWhy`, 161) | A `zone` reason, checked after the address lists and before the route reason. |
| Map | `js/ui.js` (subnet zones, 594-650) | Zone regions, interface chips, rule arrows. |
| Editor | new `js/zones.js`, modelled on `js/lists.js` | The dialog and rule grid. A Zone select in the interface row. |
| Checks | `js/diagnostics.js` / `js/checks.js` | The five findings above, translated. |
| Report | `js/report.js` (Address lists, 1243) | The Security zones section. |
| Search | `js/query.js` | `zone:` and `has:zone`. |
| Merge | `js/merge.js:97-98` | `zones` in `MERGE_KINDS` and `MERGE_LIST_KINDS`. |
| Format | `schema/topo-v22.json`, `docs/FORMAT.md`, `tests/suites/formatschema.js` | v22, the `zones` table, the migration note. |
| Words | `js/i18n.js` | Every new sentence in es, pt-BR, ja, ru. "Security zone" is a term, like VLAN, but the sentences are translated. |
| Docs | `docs/SCOPE.md` (new D464 and step 9n), `docs/FEATURES.md`, `README.md` | |

## Stages

Each stage lands on its own, with its suite green (`tests/run.sh`).

1. **Format and model.** `doc.zones`, v22, schema, FORMAT.md, merge, the pure helpers
   and their suite. Nothing visible yet.
2. **Reach.** The walk and the answer obey zone rules. The test fixture is
   `docs/examples/topo_ios-zone-based-firewall.json` moved onto zones. It asserts that
   R2 no longer reaches PC2, that PC1 reaches the servers on 80 but not on 22 when the
   rule says 80 only, and that the 300-device budget still holds.
3. **Editor.** The Security zones dialog, the Zone select and search.
4. **Map.** Regions, chips and arrows. Screenshot suites in light and dark.
5. **Checks and report.**
6. **Cisco running-config importer**, then UniFi, then MikroTik. pfSense/OPNsense is a
   separate decision.
7. **Samples.** A DMZ block and the Bank Branch sample gain zones. The example file is
   published as a sample ("Zone-based firewall").

## Open questions

1. **The word.** The map already calls a subnet's tinted area a "zone"
   (`drawZone`, the Zone select in Subnets). Options: call the new thing **Security
   zone** everywhere in the interface, which is the recommendation; or rename subnet
   zones to "subnet areas"; or both.
2. **Unzoned interfaces.** Cisco drops traffic between a zoned and an unzoned
   interface. pfSense has no such state: every interface is its own zone. Recommendation:
   drop it as Cisco does, and raise the finding, so the map errs toward "doesn't reach"
   and says why.
3. **Simple views.** Show nothing, or one plain sentence per device (*This PC is on the
   inside of the firewall*)? The recommendation is nothing in the first round.
4. **Zones across several firewalls.** UniFi and Palo Alto name zones site-wide, while
   Cisco names them per device. Per device is the recommendation, and is what the
   format above does. A site-wide name would be a later `label` that joins zones of the
   same name across firewalls for drawing only.

## Seen while drawing the example (not part of this plan)

- **A serial WAN link that carries IP.** The `serial` medium (v21) means a non-IP line
  (RS-232 and the like), drawn dashed, so a point-to-point serial or leased line with
  addresses has no medium of its own. The example uses `utp` with the interface named in
  the cable label. A `wan` or `leased` medium would fix it.
- **Interface names at cable ends.** The map shows a cable's label but not the
  interface names at its ends (`Fa0/0`, `Se4/0`), which classroom diagrams always draw.
  The zone chips in stage 4 would add the drawing for this, so a setting to show every
  end's name could come with them.

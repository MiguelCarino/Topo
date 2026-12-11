// ---- Energy use (document v23, docs/energy-use-plan.md) ----
// What the declared watts on devices and areas come to over the last
// electricity bill's days, and how much of the bill they account for. Pure:
// it reads the document it is given (the open one by default) and keeps
// nothing. Every figure is declared, never measured, and none is scaled to
// match the bill (rule 7): the part nothing listed accounts for is its own
// line, "not itemised".
//
// The counting rules (the plan's, numbered as there):
//  1. A device or a group declares average watts (powerW) and hours a day
//     (powerHours, absent: 24). Energy is W x hours x days / 1000 kWh.
//  2. The bill's days count both its first and last day (billDays).
//  3. Only devices in service count: status active or none. Planned and
//     retired ones are left out and counted. Clouds, VMs and containers
//     hold no figure (canHoldPower).
//  4. A device with a PoE draw cabled into a port that gives PoE is powered
//     by that switch or access point: its draw is already inside the box's
//     own figure, so it is listed with the box that feeds it and never
//     added to anything.
//  5. A group's figure is the area's whole use: what is listed inside is its
//     breakdown, not added to it. A group with no figure of its own is what
//     its child groups and its devices add up to. A breakdown larger than
//     the figure is said (over), and the figure still counts.
//  6. Not itemised = the bill's kWh minus the site's declared kWh. When the
//     declared kWh is more than the bill there is no negative line: overBill.
//  8. Areas are compared within their kind (the caller sorts); an area that
//     is only the sum of its devices says how many of them have a figure.
//  9. Nothing is rounded here: callers round what they show.

// The box whose PoE port feeds a device (rule 4), or null: an exclusive
// cable from one of its numbered ports that records PoE, the way poeLoad
// (js/model.js) charges a draw to a box. A device on two PoE boxes is fed by
// the first one its cables list. A box that is planned or retired feeds
// nothing: its own figure counts for nothing (rule 3), so a device behind it
// keeps its own.
function energyPoeFeeder(node, links, byId) {
    if (!node || asPoeDraw(node.poeDraw) === undefined || !canDrawPoe(node.type)) return null;
    for (const l of links) {
        if ((l.source !== node.id && l.target !== node.id) || l.source === l.target || !isExclusiveLink(l)) continue;
        const box = byId.get(l.source === node.id ? l.target : l.source);
        const port = l.source === node.id ? l.targetIface : l.sourceIface;
        if (!box || box.status === 'planned' || box.status === 'retired') continue;
        if (hasPortGrid(box) && PORT_ID_RE.test(port || '') && portAttrOf(box, port).poe !== null) return box;
    }
    return null;
}

// A declared figure as kWh a day, or null when there is none.
function energyDaily(rec) {
    const w = rec ? asPowerW(rec.powerW) : undefined;
    if (w === undefined) return null;
    const h = asPowerHours(rec.powerHours);
    return w * (h === undefined ? 24 : h) / 1000;
}

// -> {
//   bill: { from, to, kwh, days } | null,
//   devices: [{ id, name, group, watts, hours, daily, kwh }]  counted, with a
//            figure, most kWh first (then by name),
//   poe: [{ id, name, draw, via, viaName }]  powered through a box (rule 4),
//   unfigured: [ids]  counted devices with no figure and not PoE-powered,
//   leftOut: { planned, retired },
//   areas: [{ id, name, kind, parent, declared, watts, hours, daily, kwh,
//             breakdown, breakdownKwh, over, counted, covered }]
//          every group with something to say, most kWh first,
//   daily, kwh  the site's declared total (kwh null without a bill),
//   share  of the bill (0..1, null without one), notItemised (kWh, null
//   without a bill or when the declared total is more), overBill,
//   any  whether anything at all was declared
// }
function energyTotals(opts = {}) {
    const nodes = opts.nodes || state.nodes || [];
    const links = opts.links || state.links || [];
    const groups = opts.groups || state.groups || [];
    const bill0 = asBill(opts.bill !== undefined ? opts.bill : state.bill);
    const bill = bill0 ? Object.assign({ days: billDays(bill0) }, bill0) : null;
    const toKwh = (daily) => (bill && daily !== null ? daily * bill.days : null);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const groupIds = new Set(groups.map((g) => g.id));

    // The devices that count, and how each one counts (rules 3 and 4).
    const leftOut = { planned: 0, retired: 0 };
    const devices = [], poe = [], unfigured = [];
    const inGroup = new Map(groups.map((g) => [g.id, []]));   // group id -> its own devices that count
    const loose = [];                                         // devices that count in no group
    nodes.forEach((n) => {
        if (!canHoldPower(n)) return;
        if (n.status === 'planned' || n.status === 'retired') { leftOut[n.status]++; return; }
        const via = energyPoeFeeder(n, links, byId);
        if (via) {
            poe.push({ id: n.id, name: n.name || '', draw: asPoeDraw(n.poeDraw), via: via.id, viaName: via.name || '' });
            return;
        }
        const daily = energyDaily(n);
        const rec = { id: n.id, name: n.name || '', group: groupIds.has(n.group) ? n.group : null, daily };
        if (daily === null) unfigured.push(n.id);
        else devices.push(Object.assign(rec, { watts: asPowerW(n.powerW), hours: asPowerHours(n.powerHours) === undefined ? 24 : asPowerHours(n.powerHours), kwh: toKwh(daily) }));
        (rec.group ? inGroup.get(rec.group) : loose).push(rec);
    });

    // Each group's value (rule 5), from the leaves up; a loop (which
    // normalizeGroups never leaves) counts once.
    const kids = new Map(groups.map((g) => [g.id, []]));
    groups.forEach((g) => { if (g.parent && kids.has(g.parent) && g.parent !== g.id) kids.get(g.parent).push(g); });
    const memo = new Map();
    const valueOf = (g, seen = new Set()) => {
        if (memo.has(g.id)) return memo.get(g.id);
        if (seen.has(g.id)) return { daily: null, breakdown: null, counted: 0, covered: 0 };
        seen.add(g.id);
        const own = inGroup.get(g.id) || [];
        let breakdown = null, counted = own.length, covered = own.filter((d) => d.daily !== null).length;
        own.forEach((d) => { if (d.daily !== null) breakdown = (breakdown || 0) + d.daily; });
        kids.get(g.id).forEach((c) => {
            const v = valueOf(c, seen);
            if (v.daily !== null) breakdown = (breakdown || 0) + v.daily;
            counted += v.counted;
            covered += v.covered;
        });
        const declared = energyDaily(g);
        const out = declared !== null
            ? { daily: declared, breakdown, counted, covered: counted, declared: true }
            : { daily: breakdown, breakdown, counted, covered, declared: false };
        memo.set(g.id, out);
        return out;
    };
    const areas = [];
    groups.forEach((g) => {
        const v = valueOf(g);
        if (v.daily === null && !v.counted) return;
        areas.push({
            id: g.id, name: g.name || '', kind: g.kind, parent: g.parent || null, declared: v.declared,
            watts: v.declared ? asPowerW(g.powerW) : null, hours: v.declared ? (asPowerHours(g.powerHours) === undefined ? 24 : asPowerHours(g.powerHours)) : null,
            daily: v.daily, kwh: toKwh(v.daily), breakdown: v.breakdown, breakdownKwh: toKwh(v.breakdown),
            over: v.declared && v.breakdown !== null && v.breakdown > v.daily + 1e-9,
            counted: v.counted, covered: v.covered
        });
    });

    // The site: its top groups and the devices in none.
    let daily = null;
    groups.filter((g) => !g.parent || !groupIds.has(g.parent)).forEach((g) => { const v = valueOf(g); if (v.daily !== null) daily = (daily || 0) + v.daily; });
    loose.forEach((d) => { if (d.daily !== null) daily = (daily || 0) + d.daily; });
    const kwh = toKwh(daily);
    const overBill = !!bill && kwh !== null && kwh > bill.kwh;
    const byKwh = (a, b) => (b.daily || 0) - (a.daily || 0) || String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id));
    devices.sort(byKwh);
    areas.sort(byKwh);
    return {
        bill, devices, poe, unfigured, leftOut, areas, daily, kwh,
        share: bill && kwh !== null ? kwh / bill.kwh : null,
        notItemised: bill && !overBill ? bill.kwh - (kwh || 0) : null,
        overBill,
        any: daily !== null || areas.some((a) => a.declared)
    };
}

// Seed defaults, templates and building-block snippets. Pure data.
// Load order: state -> model -> data -> diagnostics -> ui -> app

const initialDataDefaults = {
    cloud: { os: 'ISP', interfaces: [{ id: 'i1', name: 'wan0', ip: '8.8.8.8/32' }] },
    router: { os: 'Edge Gateway', gw: '0.0.0.0', dns: '8.8.8.8', ports: '22', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.1/24' }] },
    firewall: { os: 'pfSense', dns: '1.1.1.1', ports: '443, 22', interfaces: [{ id: 'i1', name: 'igb0', ip: '10.0.0.1/24' }] },
    switch: { os: 'SwitchOS', interfaces: [] }, // Empty interfaces = Dumb switch (backplane)
    server: { os: 'Ubuntu OS', gw: '192.168.1.1', dns: '8.8.8.8', ports: '80, 443, 22', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.10/24' }] },
    vm: { os: 'Ubuntu VM', gw: '192.168.1.1', dns: '8.8.8.8', ports: '22', interfaces: [{ id: 'i1', name: 'vnet0', ip: '192.168.1.11/24' }] },
    pc: { os: 'Windows 11', gw: '192.168.1.1', dns: '8.8.8.8', ports: '80, 443', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.50/24' }] },
    ap: { os: 'UniFi', interfaces: [{ id: 'w1', name: 'wlan0', ip: '' }] }, // radio serves clients; faceplate port is the uplink
    iot: { os: 'FreeRTOS', gw: '192.168.1.1', dns: '8.8.8.8', ports: '1883', interfaces: [{ id: 'i1', name: 'wlan0', ip: '192.168.1.100/24' }] },
    printer: { os: 'Firmware', gw: '192.168.1.1', ports: '9100', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.80/24' }] },
    camera: { os: 'Firmware', gw: '192.168.1.1', ports: '554', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.90/24' }] },
    container: { os: 'Docker', gw: '192.168.1.1', dns: '8.8.8.8', ports: '8080', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.120/24' }] },
    loadbalancer: { os: 'HAProxy', gw: '203.0.113.1', dns: '8.8.8.8', ports: '80, 443', nat: true, interfaces: [{ id: 'i1', name: 'vip0', ip: '203.0.113.20/24' }, { id: 'i2', name: 'pool0', ip: '10.30.0.1/24' }] },
    l3switch: { os: 'Cisco IOS', dns: '8.8.8.8', ports: '22', interfaces: [{ id: 'i1', name: 'vlan10', ip: '10.10.10.1/24' }, { id: 'i2', name: 'vlan20', ip: '10.10.20.1/24' }] },
    edge: { os: 'Omada', dns: '8.8.8.8', ports: '443, 500, 4500', nat: true, interfaces: [{ id: 'i1', name: 'wan0', ip: '203.0.113.2/30' }, { id: 'i2', name: 'wan1', ip: '198.51.100.2/30' }, { id: 'i3', name: 'lan', ip: '192.168.0.1/24' }] },
    vpn: { os: 'FortiGate', dns: '1.1.1.1', ports: '443, 500, 4500', nat: true, interfaces: [{ id: 'i1', name: 'wan', ip: '203.0.113.10/30' }, { id: 'i2', name: 'lan', ip: '10.0.0.1/24' }] },
    // A modality (CT, MR, US…). Had no entry, so it fell back to a bare
    // 10.0.0.50 that sat outside every other default's 192.168.1.0/24. Both
    // DICOM ports: 104 is the registered one, 11112 the one most PACS use.
    dicom: { os: 'Modality firmware', gw: '192.168.1.1', ports: '104, 11112', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.70/24' }] },
    voip: { os: 'SIP', gw: '192.168.1.1', dns: '8.8.8.8', ports: '5060, 5061', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.60/24' }] }
};

// Templates. Written in the current document shape (see the stamp after
// templatesData), so none of them needs the v1 -> v2 migration to open.
// A deliberately broken network: every node here trips a different check, so the
// diagnostics have something to demonstrate on. Interfaces and bindings are
// explicit throughout — auto-bind is good enough to quietly repair most of these
// if left to choose, which would defeat the point.
// dx/dy are block offsets; the template wrapper below turns them into absolute
// coordinates so the same data serves both menus.
const COMMON_ERRORS = {
    nodes: [
        { tid: 'rtr', type: 'router', name: 'Gateway', dx: 0, dy: -180, dns: '8.8.8.8',
          interfaces: [{ id: 'r1', name: 'eth0', ip: '192.168.9.1/24' }] },

        // L2 loop: two switches, two cables, no STP.
        { tid: 'sw1', type: 'switch', name: 'Switch A', dx: -110, dy: -40, portCount: 8, interfaces: [] },
        { tid: 'sw2', type: 'switch', name: 'Switch B', dx: 150, dy: -40, portCount: 8, interfaces: [] },

        // ARP flux + MAC flapping: two NICs, one subnet, one broadcast domain.
        { tid: 'pacs', type: 'server', name: 'PACS (dual NIC)', dx: -260, dy: 90, gw: '192.168.9.1', ports: '104, 11112',
          interfaces: [{ id: 'e1', name: 'eno1', ip: '192.168.9.10/24' }, { id: 'e2', name: 'enp4s0', ip: '192.168.9.11/24' }] },

        // Duplicate IP: same address as the PACS server's eno1.
        { tid: 'dup', type: 'server', name: 'Duplicate IP', dx: 260, dy: 90, gw: '192.168.9.1',
          interfaces: [{ id: 'd1', name: 'eth0', ip: '192.168.9.10/24' }] },

        // Wi-Fi association cabled out of the Ethernet port while a radio sits idle.
        // The AP also broadcasts an open guest network (COMMON_ERRORS.wifi below).
        { tid: 'ap', type: 'ap', name: 'Access Point', dx: -10, dy: 90, portCount: 1,
          interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ax', bands: [{ band: '2.4', channel: 6 }, { band: '5', channel: 36 }] } }] },
        { tid: 'lap', type: 'pc', name: 'Laptop (Wi-Fi on eth0)', dx: -10, dy: 220, gw: '192.168.9.1',
          interfaces: [{ id: 'l1', name: 'eth0', ip: '192.168.9.50/24' }, { id: 'l2', name: 'wlan0', ip: '' }] },

        // Cabled to the gateway but addressed on another subnet, with a gateway it
        // therefore cannot reach.
        // Kept off the top-right: that corner is where the validation panel sits,
        // and this node is one of the things the panel is talking about.
        { tid: 'mis', type: 'pc', name: 'Wrong Subnet', dx: -280, dy: -180, gw: '192.168.9.1',
          interfaces: [{ id: 'm1', name: 'eth0', ip: '10.99.9.5/24' }] }
    ],
    links: [
        { s: 'rtr', t: 'sw1', si: 'r1', ti: 'p1' },
        { s: 'sw1', t: 'sw2', si: 'p2', ti: 'p1' },
        { s: 'sw1', t: 'sw2', si: 'p3', ti: 'p2' },              // closes the loop
        { s: 'pacs', t: 'sw1', si: 'e1', ti: 'p4' },
        { s: 'pacs', t: 'sw1', si: 'e2', ti: 'p5' },             // same subnet, same fabric
        { s: 'ap', t: 'sw1', si: 'p1', ti: 'p6' },               // uplink: cable, port to port
        { s: 'lap', t: 'ap', si: 'l1', ti: 'w1', medium: 'wireless' }, // radio out of eth0
        { s: 'dup', t: 'sw2', si: 'd1', ti: 'p3' },
        { s: 'mis', t: 'rtr', si: 'm1', ti: 'r1' }               // subnet mismatch on one cable
    ],
    // An open guest network: no encryption, so anyone in range reads what it
    // carries. The fix the finding names is OWE (Enhanced Open), which keeps
    // "no password" and encrypts.
    wifi: [{ id: 'ce_guest', ssid: 'Guest', security: 'open' }]
};

// Same block, placed absolutely, so it can also be opened as a whole workspace.
const commonErrorsTemplate = (originX, originY) => ({
    nodes: COMMON_ERRORS.nodes.map((n) => {
        const { tid, dx, dy, ...rest } = n;
        return { ...cloneData(rest), id: tid, x: originX + dx, y: originY + dy };
    }),
    links: COMMON_ERRORS.links.map((l, i) => ({
        id: `ce${i}`, source: l.s, target: l.t, sourceIface: l.si, targetIface: l.ti,
        medium: l.medium, attachment: l.attachment || null
    })),
    wifi: cloneData(COMMON_ERRORS.wifi)
});

// ── The offline plan, drawn ──────────────────────────────────────────────
// One template per tier of offline.carino.systems' hardware plan, so the bill
// of materials and the diagram cannot disagree about what is being bought. The
// node names are the line items; the tiers are Lean / Balanced / Extended.
//
// The shape they all share is the point of that plan: the WAN is a leaf, not
// the root. Cut the cloud at the top of any of these and every service a user
// actually opens is still on the near side of the router — which is why DNS on
// each of them points at the local resolver and never at 8.8.8.8. A template
// that pointed clients at a public resolver would be drawing the failure the
// whole site exists to avoid.
const OFFLINE_LEAN = {
    nodes: [
        { id: 'ol-wan', type: 'cloud', name: 'ISP (optional)', x: 420, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
        { id: 'ol-rtr', type: 'router', name: 'RB5009 — gateway', x: 420, y: 150, nat: true,
          gw: '203.0.113.1', dns: '10.10.0.10',
          interfaces: [{ id: 'i1', name: 'ether1', ip: '203.0.113.2/30' },
                       { id: 'i2', name: 'bridge', ip: '10.10.0.1/24' }] },
        { id: 'ol-sw', type: 'switch', name: 'CRS310 2.5G access', x: 420, y: 260, portCount: 8, interfaces: [] },
        { id: 'ol-node', type: 'server', name: 'Node A — Proxmox', x: 250, y: 380, gw: '10.10.0.1',
          dns: '10.10.0.10', ports: '53, 80, 443, 123',
          interfaces: [{ id: 'i1', name: 'eno1', ip: '10.10.0.10/24' }, { id: 'i2', name: 'eth0', ip: '' }] },
        { id: 'ol-mirror', type: 'vm', name: 'Mirror + Kiwix (VM)', x: 400, y: 490, gw: '10.10.0.1',
          dns: '10.10.0.10', ports: '80, 8080',
          interfaces: [{ id: 'i1', name: 'ens18', ip: '10.10.0.20/24' }] },
        { id: 'ol-ap', type: 'ap', name: 'cAP ax', x: 590, y: 380, interfaces: [{ id: 'w1', name: 'wlan0', ip: '' }] },
        { id: 'ol-pc', type: 'pc', name: 'Workstation', x: 250, y: 490, gw: '10.10.0.1', dns: '10.10.0.10',
          interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.50/24' }] },
        { id: 'ol-lap', type: 'pc', name: 'Laptop (Wi-Fi)', x: 640, y: 490, gw: '10.10.0.1', dns: '10.10.0.10',
          interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.10.0.51/24' }] }
    ],
    links: [
        { id: 'oll1', source: 'ol-wan', target: 'ol-rtr', sourceIface: 'i1', targetIface: 'i1' },
        { id: 'oll2', source: 'ol-rtr', target: 'ol-sw', sourceIface: 'i2', targetIface: 'p1' },
        { id: 'oll3', source: 'ol-sw', target: 'ol-node', sourceIface: 'p2', targetIface: 'i1' },
        { id: 'oll4', source: 'ol-sw', target: 'ol-ap', sourceIface: 'p3', targetIface: 'p1' },
        { id: 'oll5', source: 'ol-sw', target: 'ol-pc', sourceIface: 'p4', targetIface: 'i1' },
        { id: 'oll6', source: 'ol-node', target: 'ol-mirror', sourceIface: 'i2', targetIface: 'i1' },
        { id: 'oll7', source: 'ol-ap', target: 'ol-lap', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1' }
    ]
};

// Balanced is the recommended tier, and the thing it buys is the second site:
// a replica at the other end of a VPN, plus an LTE path so the tunnel survives
// the fixed line. The 10G core appears here too, which is why bulk restores
// stop being an overnight job.
//
// The WireGuard box holds a LAN address and the tunnel's own (wg0, site B's
// subnet), which is what makes the replica's gateway and its DNS server on
// Node A reachable over the tunnel. Unaddressed, the tunnel led nowhere, and
// once the Diagnostics panel reported unreachable gateways and DNS servers
// (not only the node tab) this tier would have shipped two critical findings.
const OFFLINE_BALANCED = {
    nodes: [
        { id: 'ob-wan', type: 'cloud', name: 'ISP (optional)', x: 300, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
        { id: 'ob-lte', type: 'cloud', name: 'LTE/5G failover', x: 560, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
        { id: 'ob-rtr', type: 'router', name: 'RB5009 — gateway', x: 420, y: 150, nat: true,
          gw: '203.0.113.1', dns: '10.10.0.10',
          interfaces: [{ id: 'i1', name: 'ether1', ip: '203.0.113.2/30' },
                       { id: 'i2', name: 'ether2', ip: '198.51.100.2/30' },
                       { id: 'i3', name: 'bridge', ip: '10.10.0.1/24' }] },
        { id: 'ob-core', type: 'switch', name: 'CRS310 10G core', x: 420, y: 260, portCount: 8, interfaces: [] },
        { id: 'ob-acc', type: 'switch', name: 'CRS310 2.5G access', x: 650, y: 350, portCount: 8, interfaces: [] },
        { id: 'ob-node', type: 'server', name: 'Node A — Proxmox', x: 200, y: 350, gw: '10.10.0.1',
          dns: '10.10.0.10', ports: '53, 80, 443, 123',
          interfaces: [{ id: 'i1', name: 'eno1', ip: '10.10.0.10/24' }, { id: 'i2', name: 'eth0', ip: '' }] },
        { id: 'ob-mirror', type: 'vm', name: 'Mirror + Kiwix (VM)', x: 200, y: 470, gw: '10.10.0.1',
          dns: '10.10.0.10', ports: '80, 8080',
          interfaces: [{ id: 'i1', name: 'ens18', ip: '10.10.0.20/24' }] },
        { id: 'ob-ap', type: 'ap', name: 'cAP ax', x: 780, y: 440, interfaces: [{ id: 'w1', name: 'wlan0', ip: '' }] },
        { id: 'ob-pc', type: 'pc', name: 'Workstation', x: 620, y: 470, gw: '10.10.0.1', dns: '10.10.0.10',
          interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.50/24' }] },
        { id: 'ob-vpn', type: 'vpn', name: 'WireGuard to site B', x: 420, y: 380, gw: '10.10.0.1', dns: '10.10.0.10',
          interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.2/24' }, { id: 'i2', name: 'wg0', ip: '10.10.20.1/24' }] },
        { id: 'ob-nodeb', type: 'server', name: 'Node B — replica (site B)', x: 420, y: 500,
          gw: '10.10.20.1', dns: '10.10.0.10', ports: '22, 8006',
          interfaces: [{ id: 'i1', name: 'eno1', ip: '10.10.20.10/24' }] }
    ],
    links: [
        { id: 'obl1', source: 'ob-wan', target: 'ob-rtr', sourceIface: 'i1', targetIface: 'i1' },
        { id: 'obl2', source: 'ob-lte', target: 'ob-rtr', sourceIface: 'i1', targetIface: 'i2' },
        { id: 'obl3', source: 'ob-rtr', target: 'ob-core', sourceIface: 'i3', targetIface: 'p1' },
        { id: 'obl4', source: 'ob-core', target: 'ob-node', sourceIface: 'p2', targetIface: 'i1' },
        { id: 'obl5', source: 'ob-core', target: 'ob-acc', sourceIface: 'p3', targetIface: 'p1' },
        { id: 'obl6', source: 'ob-acc', target: 'ob-pc', sourceIface: 'p2', targetIface: 'i1' },
        { id: 'obl7', source: 'ob-acc', target: 'ob-ap', sourceIface: 'p3', targetIface: 'p1' },
        { id: 'obl8', source: 'ob-node', target: 'ob-mirror', sourceIface: 'i2', targetIface: 'i1' },
        { id: 'obl9', source: 'ob-core', target: 'ob-vpn', sourceIface: 'p4', targetIface: 'i1' },
        { id: 'obl10', source: 'ob-vpn', target: 'ob-nodeb', medium: 'vpn', sourceIface: 'i2', targetIface: 'i1' }
    ]
};

// Extended adds the things that stop being optional once other people depend on
// the site: a third location for the tape and cold copies, a satellite path
// that does not share a right-of-way with the fixed line, and a GPU node so the
// models run on the near side of the router as well. The mesh box carries one
// tunnel address per remote site (wg0, wg1), as in Balanced.
const OFFLINE_EXTENDED = {
    nodes: [
        { id: 'oe-wan', type: 'cloud', name: 'ISP (optional)', x: 240, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
        { id: 'oe-lte', type: 'cloud', name: 'LTE/5G failover', x: 440, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
        { id: 'oe-sat', type: 'cloud', name: 'Starlink', x: 640, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
        { id: 'oe-rtr', type: 'router', name: 'RB5009 — gateway', x: 440, y: 150, nat: true,
          gw: '203.0.113.1', dns: '10.10.0.10',
          interfaces: [{ id: 'i1', name: 'ether1', ip: '203.0.113.2/30' },
                       { id: 'i2', name: 'ether2', ip: '198.51.100.2/30' },
                       { id: 'i3', name: 'ether3', ip: '192.0.2.2/30' },
                       { id: 'i4', name: 'bridge', ip: '10.10.0.1/24' }] },
        { id: 'oe-core', type: 'switch', name: 'CRS310 10G core', x: 440, y: 260, portCount: 8, interfaces: [] },
        { id: 'oe-acc', type: 'switch', name: 'CRS310 2.5G access', x: 720, y: 350, portCount: 8, interfaces: [] },
        { id: 'oe-node', type: 'server', name: 'Node A — Proxmox', x: 180, y: 350, gw: '10.10.0.1',
          dns: '10.10.0.10', ports: '53, 80, 443, 123',
          interfaces: [{ id: 'i1', name: 'eno1', ip: '10.10.0.10/24' }, { id: 'i2', name: 'eth0', ip: '' }] },
        { id: 'oe-gpu', type: 'server', name: 'GPU node — local LLM', x: 180, y: 470, gw: '10.10.0.1',
          dns: '10.10.0.10', ports: '11434',
          interfaces: [{ id: 'i1', name: 'eno1', ip: '10.10.0.30/24' }] },
        { id: 'oe-lto', type: 'custom', name: 'LTO-7 drive', x: 320, y: 470, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
        { id: 'oe-ap', type: 'ap', name: 'cAP ax', x: 850, y: 440, interfaces: [{ id: 'w1', name: 'wlan0', ip: '' }] },
        { id: 'oe-pc', type: 'pc', name: 'Workstation', x: 690, y: 470, gw: '10.10.0.1', dns: '10.10.0.10',
          interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.50/24' }] },
        { id: 'oe-vpn', type: 'vpn', name: 'WireGuard mesh', x: 440, y: 380, gw: '10.10.0.1', dns: '10.10.0.10',
          interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.2/24' }, { id: 'i2', name: 'wg0', ip: '10.10.20.1/24' }, { id: 'i3', name: 'wg1', ip: '10.10.30.1/24' }] },
        { id: 'oe-nodeb', type: 'server', name: 'Node B — replica (site B)', x: 380, y: 520,
          gw: '10.10.20.1', dns: '10.10.0.10', ports: '22, 8006',
          interfaces: [{ id: 'i1', name: 'eno1', ip: '10.10.20.10/24' }] },
        { id: 'oe-nodec', type: 'server', name: 'Site C — cold copies', x: 560, y: 520,
          gw: '10.10.30.1', dns: '10.10.0.10', ports: '22',
          interfaces: [{ id: 'i1', name: 'eno1', ip: '10.10.30.10/24' }] }
    ],
    links: [
        { id: 'oel1', source: 'oe-wan', target: 'oe-rtr', sourceIface: 'i1', targetIface: 'i1' },
        { id: 'oel2', source: 'oe-lte', target: 'oe-rtr', sourceIface: 'i1', targetIface: 'i2' },
        { id: 'oel3', source: 'oe-sat', target: 'oe-rtr', sourceIface: 'i1', targetIface: 'i3' },
        { id: 'oel4', source: 'oe-rtr', target: 'oe-core', sourceIface: 'i4', targetIface: 'p1' },
        { id: 'oel5', source: 'oe-core', target: 'oe-node', sourceIface: 'p2', targetIface: 'i1' },
        { id: 'oel6', source: 'oe-core', target: 'oe-gpu', sourceIface: 'p3', targetIface: 'i1' },
        { id: 'oel7', source: 'oe-core', target: 'oe-acc', sourceIface: 'p4', targetIface: 'p1' },
        { id: 'oel8', source: 'oe-acc', target: 'oe-pc', sourceIface: 'p2', targetIface: 'i1' },
        { id: 'oel9', source: 'oe-acc', target: 'oe-ap', sourceIface: 'p3', targetIface: 'p1' },
        { id: 'oel10', source: 'oe-node', target: 'oe-lto', sourceIface: 'i2', targetIface: 'i1' },
        { id: 'oel11', source: 'oe-core', target: 'oe-vpn', sourceIface: 'p5', targetIface: 'i1' },
        { id: 'oel12', source: 'oe-vpn', target: 'oe-nodeb', medium: 'vpn', sourceIface: 'i2', targetIface: 'i1' },
        { id: 'oel13', source: 'oe-vpn', target: 'oe-nodec', medium: 'vpn', sourceIface: 'i3', targetIface: 'i1' }
    ]
};

const templatesData = {
    // Two rooms and the hall cupboard the router lives in.
    // Wi-Fi as a home has it: one Wi-Fi 6 AP, the household network on both
    // bands and an IoT one on 2.4 GHz for the gadgets that only have that.
    // The TV's SSID and every band are left to inference (js/model.js
    // "Wi-Fi"): the TV's address is in Home's subnet, and each link goes on
    // the best band both ends have. The gadgets are set to IoT, which has
    // no subnet of its own (it shares the LAN, as a home router does it).
    house: {
        netNames: { '192.168.1.0/24': { name: 'Home' } },
        wifi: [
            { id: 'wf_home', ssid: 'Home', security: 'wpa2/3', network: '192.168.1.0/24' },
            { id: 'wf_iot', ssid: 'IoT', security: 'wpa2', bands: ['2.4'] }
        ],
        groups: [
            { id: 'g_cup', kind: 'room', name: 'Hall cupboard' },
            { id: 'g_study', kind: 'room', name: 'Study' },
            { id: 'g_living', kind: 'room', name: 'Living room' }
        ],
        nodes: [
            { id: 'h1', type: 'cloud', name: 'ISP', x: 400, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.1/30' }] },
            { id: 'h2', type: 'router', name: 'Home Router', x: 400, y: 230, group: 'g_cup', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.1/24' }, { id: 'i2', name: 'eth1', ip: '203.0.113.2/30' }, { id: 'i3', name: 'eth2', ip: '' }], gw: '203.0.113.1', dns: '8.8.8.8' },
            { id: 'h3', type: 'pc', name: 'Home PC', x: 140, y: 470, group: 'g_study', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.50/24' }], gw: '192.168.1.1', dns: '8.8.8.8' },
            { id: 'hp1', type: 'printer', name: 'Wireless Printer', x: 240, y: 470, group: 'g_study', gw: '192.168.1.1', dns: '8.8.8.8', interfaces: [{ id: 'i1', name: 'wlan0', ip: '192.168.1.80/24', radio: { standard: 'n', bands: [{ band: '2.4' }] } }] },
            { id: 'hap', type: 'ap', name: 'WiFi AP', x: 520, y: 230, group: 'g_cup', interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ax', bands: [{ band: '2.4', channel: 6, width: 20 }, { band: '5', channel: 36, width: 80 }] } }] },
            { id: 'h5', type: 'iot', name: 'Smart TV', x: 560, y: 470, group: 'g_living', gw: '192.168.1.1', dns: '8.8.8.8', interfaces: [{ id: 'i1', name: 'wlan0', ip: '192.168.1.101/24', radio: { standard: 'ac' } }] },
            { id: 'h6', type: 'camera', name: 'Porch Cam', x: 700, y: 470, gw: '192.168.1.1', dns: '8.8.8.8', interfaces: [{ id: 'i1', name: 'wlan0', ip: '192.168.1.102/24', radio: { standard: 'n', bands: [{ band: '2.4' }] } }] }
        ],
        links: [{ id: 'hl1', source: 'h1', target: 'h2', sourceIface: 'i1', targetIface: 'i2' }, { id: 'hl2', source: 'h2', target: 'h3', sourceIface: 'i1', targetIface: 'i1' }, { id: 'hl3', source: 'h2', target: 'hap', sourceIface: 'i3', targetIface: 'p1' }, { id: 'hl4', source: 'hap', target: 'h5', sourceIface: 'w1', targetIface: 'i1', wifi: { signal: -58 } }, { id: 'hl5', source: 'hap', target: 'h6', sourceIface: 'w1', targetIface: 'i1', wifi: { ssid: 'wf_iot', signal: -71 } }, { id: 'hl6', source: 'hap', target: 'hp1', sourceIface: 'w1', targetIface: 'i1', wifi: { ssid: 'wf_iot', signal: -54 } }]
    },
    bank: {
        netNames: { '10.50.10.0/24': { name: 'Staff', vlan: 10 }, '10.50.20.0/24': { name: 'Cardholder', vlan: 20 } },
        nodes: [
            { id: 'b1', type: 'cloud', name: 'WAN Connection', x: 400, y: 50, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'b2', type: 'firewall', name: 'Edge Firewall', x: 400, y: 150, nat: true, interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.2/30' }, { id: 'i2', name: 'eth1', ip: '10.50.0.1/30' }], gw: '203.0.113.1', dns: '1.1.1.1' },
            { id: 'b3', type: 'router', name: 'Core Router', x: 400, y: 250, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.50.0.2/30' }, { id: 'i2', name: 'eth1', ip: '10.50.10.1/24' }, { id: 'i3', name: 'eth2', ip: '10.50.20.1/24' }], gw: '10.50.0.1' },
            { id: 'b4', type: 'switch', name: 'Teller SW', x: 250, y: 350, portCount: 8, interfaces: [] },
            { id: 'b5', type: 'pc', name: 'Teller 1', x: 150, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.50.10.51/24' }], gw: '10.50.10.1', dns: '10.50.10.10' },
            { id: 'b6', type: 'pc', name: 'Teller 2', x: 250, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.50.10.52/24' }], gw: '10.50.10.1', dns: '10.50.10.10' },
            { id: 'b7', type: 'printer', name: 'Secure Print', x: 350, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.50.10.80/24' }], gw: '10.50.10.1' },
            { id: 'b8', type: 'switch', name: 'ATM SW', x: 550, y: 350, portCount: 8, interfaces: [] },
            { id: 'b9', type: 'custom', name: 'Lobby ATM', x: 500, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.50.20.100/24' }], gw: '10.50.20.1' },
            { id: 'b10', type: 'custom', name: 'Drive-Thru ATM', x: 600, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.50.20.101/24' }], gw: '10.50.20.1' },
            // The tellers resolve through a branch DNS server; it has to be on
            // the map or both of them carry a critical "DNS server not found".
            { id: 'b11', type: 'server', name: 'Branch DNS', x: 50, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.50.10.10/24' }], gw: '10.50.10.1', dns: '1.1.1.1' }
        ],
        links: [{ id: 'bl1', source: 'b1', target: 'b2', sourceIface: 'i1', targetIface: 'i1' }, { id: 'bl2', source: 'b2', target: 'b3', sourceIface: 'i2', targetIface: 'i1' }, { id: 'bl3', source: 'b3', target: 'b4', sourceIface: 'i2', targetIface: 'p1' }, { id: 'bl4', source: 'b3', target: 'b8', sourceIface: 'i3', targetIface: 'p1' }, { id: 'bl5', source: 'b4', target: 'b5', sourceIface: 'p2', targetIface: 'i1' }, { id: 'bl6', source: 'b4', target: 'b6', sourceIface: 'p3', targetIface: 'i1' }, { id: 'bl7', source: 'b4', target: 'b7', sourceIface: 'p4', targetIface: 'i1' }, { id: 'bl8', source: 'b8', target: 'b9', sourceIface: 'p2', targetIface: 'i1' }, { id: 'bl9', source: 'b8', target: 'b10', sourceIface: 'p3', targetIface: 'i1' }, { id: 'bl10', source: 'b4', target: 'b11', sourceIface: 'p5', targetIface: 'i1' }],
        // The Core Router keeps the card network apart (security zones, D464):
        // staff and cardholder each reach the uplink, the ATMs on 443 only,
        // and nothing goes between the two.
        zones: [{ id: 'sz1', name: 'UPLINK', device: 'b3', members: ['i1'] },
            { id: 'sz2', name: 'STAFF', device: 'b3', members: ['i2'], rules: [{ to: 'sz1', action: 'inspect' }] },
            { id: 'sz3', name: 'CARDHOLDER', device: 'b3', members: ['i3'], rules: [{ to: 'sz1', action: 'inspect', ports: '443' }] }]
    },
    // The textbook IOS zone-based firewall (docs/security-zones-plan.md,
    // stage 7): PC1-PC4 on R1's inside, three servers past R2 and R3 on its
    // outside, and R1's security zones between them. Its regions, port chips
    // and (R1 selected) rule arrows are on the map; Does A reach B? from a
    // server to a PC names R1 and the pair.
    zbf: {
        netNames: { '10.0.0.0/8': { name: 'INSIDE LAN' }, '192.168.1.0/24': { name: 'R1-R2 serial' }, '192.168.2.0/24': { name: 'R2-R3 serial' }, '30.0.0.0/8': { name: 'OUTSIDE LAN' } },
        nodes: [
            { id: 'r1', type: 'router', name: 'R1', x: 520, y: 260, gw: '192.168.1.2', os: 'IOS', notes: 'Zone-based firewall: Fa0/0 in INSIDE, Serial4/0 in OUTSIDE (Export → Security zones…). INSIDE → OUTSIDE is inspected on web and DNS; OUTSIDE → INSIDE has no rule, so it is dropped.', interfaces: [{ id: 'i1', name: 'FastEthernet0/0', ip: '10.1.1.1/8' }, { id: 'i2', name: 'Serial4/0', ip: '192.168.1.1/24' }] },
            { id: 'r2', type: 'router', name: 'R2', x: 900, y: 180, gw: '', os: 'IOS', notes: 'Transit router between the two zones.', interfaces: [{ id: 'i1', name: 'Serial4/0', ip: '192.168.1.2/24' }, { id: 'i2', name: 'Serial4/1', ip: '192.168.2.2/24' }] },
            { id: 'r3', type: 'router', name: 'R3', x: 1280, y: 260, gw: '192.168.2.2', os: 'IOS', interfaces: [{ id: 'i1', name: 'Serial4/1', ip: '192.168.2.1/24' }, { id: 'i2', name: 'FastEthernet0/0', ip: '30.1.1.1/8' }] },
            { id: 'sw1', type: 'switch', name: 'Switch1', x: 520, y: 480, gw: '', portCount: 8, interfaces: [] },
            { id: 'sw2', type: 'switch', name: 'Switch2', x: 1280, y: 480, gw: '', portCount: 8, interfaces: [] },
            { id: 'pc1', type: 'pc', name: 'PC1', x: 280, y: 720, gw: '10.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.1.1.10/8' }] },
            { id: 'pc2', type: 'pc', name: 'PC2', x: 440, y: 720, gw: '10.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.1.1.11/8' }] },
            { id: 'pc3', type: 'pc', name: 'PC3', x: 600, y: 720, gw: '10.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.1.1.12/8' }] },
            { id: 'pc4', type: 'pc', name: 'PC4', x: 760, y: 720, gw: '10.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.1.1.13/8' }] },
            { id: 's0', type: 'server', name: 'server', x: 1040, y: 720, gw: '30.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '30.1.1.10/8' }] },
            { id: 's1', type: 'server', name: 'server1', x: 1200, y: 720, gw: '30.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '30.1.1.11/8' }] },
            { id: 's2', type: 'server', name: 'server2', x: 1360, y: 720, gw: '30.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '30.1.1.12/8' }] },
            { id: 's3', type: 'server', name: 'server3', x: 1520, y: 720, gw: '30.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '30.1.1.13/8' }] }
        ],
        links: [
            { id: 'l_r1r2', source: 'r1', target: 'r2', sourceIface: 'i2', targetIface: 'i1', medium: 'utp', cable: { label: 'Serial4/0 - 192.168.1.0/24' } },
            { id: 'l_r2r3', source: 'r2', target: 'r3', sourceIface: 'i2', targetIface: 'i1', medium: 'utp', cable: { label: 'Serial4/1 - 192.168.2.0/24' } },
            { id: 'l_r1sw1', source: 'r1', target: 'sw1', sourceIface: 'i1', targetIface: 'p1' },
            { id: 'l_r3sw2', source: 'r3', target: 'sw2', sourceIface: 'i2', targetIface: 'p1' },
            { id: 'l_pc1', source: 'sw1', target: 'pc1', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'l_pc2', source: 'sw1', target: 'pc2', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'l_pc3', source: 'sw1', target: 'pc3', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'l_pc4', source: 'sw1', target: 'pc4', sourceIface: 'p5', targetIface: 'i1' },
            { id: 'l_s0', source: 'sw2', target: 's0', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'l_s1', source: 'sw2', target: 's1', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'l_s2', source: 'sw2', target: 's2', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'l_s3', source: 'sw2', target: 's3', sourceIface: 'p5', targetIface: 'i1' }
        ],
        zones: [
            { id: 'sz1', name: 'INSIDE', device: 'r1', members: ['i1'], rules: [{ to: 'sz2', action: 'inspect', ports: '80, 443, dns' }] },
            { id: 'sz2', name: 'OUTSIDE', device: 'r1', members: ['i2'] }
        ]
    },
    // Two racks in one data hall, an ops room beside it, and the web tier as
    // VMs and a container on the app servers: the sample that shows groups,
    // the rack view and hosts together (Review-Packs/Topo-groups.md).
    datacenter: {
        netNames: { '10.10.0.0/24': { name: 'Web', vlan: 110 }, '10.20.0.0/24': { name: 'App', vlan: 120 }, '10.30.0.0/24': { name: 'Data', vlan: 130 } },
        groups: [
            { id: 'g_dc',  kind: 'building', name: 'DC-1' },
            { id: 'g_hall', kind: 'room', name: 'Data hall', parent: 'g_dc' },
            { id: 'g_a01', kind: 'rack', name: 'A01 Network', parent: 'g_hall', uHeight: 42, width: '19in', depthMm: 1000 },
            { id: 'g_a02', kind: 'rack', name: 'A02 Compute', parent: 'g_hall', uHeight: 42, width: '19in', depthMm: 1200 },
            { id: 'g_ops', kind: 'room', name: 'Ops room', parent: 'g_dc' }
        ],
        nodes: [
            { id: 'd1',  type: 'cloud',        name: 'Internet Backbone', x: 470, y: 40,  interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'd2',  type: 'edge',         name: 'Edge Router',       x: 220, y: 290, group: 'g_a01', rackU: 41, rackHeight: 1, rackFace: 'front', nat: true, gw: '203.0.113.1', dns: '1.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.2/30' }, { id: 'i2', name: 'eth1', ip: '198.51.100.2/30' }, { id: 'i3', name: 'eth2', ip: '172.16.0.1/24' }] },
            { id: 'd3',  type: 'firewall',     name: 'Perimeter FW',      x: 220, y: 410, group: 'g_a01', rackU: 39, rackHeight: 1, rackFace: 'front', nat: true, gw: '172.16.0.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '172.16.0.2/24' }, { id: 'i2', name: 'eth1', ip: '172.16.1.1/24' }, { id: 'i3', name: 'eth2', ip: '172.16.2.1/24' }], ports: '443, 22' },
            { id: 'd4',  type: 'loadbalancer', name: 'App Load Balancer', x: 120, y: 530, group: 'g_a01', rackU: 36, rackHeight: 2, rackFace: 'front', gw: '172.16.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '172.16.1.5/24' }, { id: 'i2', name: 'eth1', ip: '10.10.0.1/24' }], ports: '80, 443' },
            { id: 'd5',  type: 'l3switch',     name: 'Core Fabric',       x: 320, y: 530, group: 'g_a01', rackU: 33, rackHeight: 2, rackFace: 'front', gw: '172.16.2.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '172.16.2.2/24' }, { id: 'i2', name: 'eth1', ip: '10.20.0.1/24' }, { id: 'i3', name: 'eth2', ip: '10.30.0.1/24' }] },
            // Mounted from the back, where the storage cables land; half depth,
            // so the front units in front of it stay free.
            { id: 'd12', type: 'switch',       name: 'Storage Switch',    x: 320, y: 650, group: 'g_a01', rackU: 30, rackHeight: 1, rackFace: 'rear', rackDepth: 'half', portCount: 8, interfaces: [] },
            { id: 'd9',  type: 'server',       name: 'App Server 1',      x: 640, y: 290, group: 'g_a02', rackU: 30, rackHeight: 2, rackFace: 'front', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.0.11/24' }], gw: '10.20.0.1', ports: '8080' },
            { id: 'd10', type: 'server',       name: 'App Server 2',      x: 780, y: 290, group: 'g_a02', rackU: 27, rackHeight: 2, rackFace: 'front', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.0.12/24' }], gw: '10.20.0.1', ports: '8080' },
            { id: 'd6',  type: 'vm',           name: 'Web Node 1',        x: 590, y: 410, host: 'd9',  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.11/24' }], gw: '10.10.0.1', ports: '80, 443' },
            { id: 'd7',  type: 'vm',           name: 'Web Node 2',        x: 690, y: 410, host: 'd9',  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.12/24' }], gw: '10.10.0.1', ports: '80, 443' },
            { id: 'd8',  type: 'container',    name: 'API Container',     x: 800, y: 410, host: 'd10', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.13/24' }], gw: '10.10.0.1', ports: '8080' },
            { id: 'd13', type: 'server',       name: 'DB Master',         x: 590, y: 530, group: 'g_a02', rackU: 20, rackHeight: 2, rackFace: 'front', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.10/24' }], gw: '10.30.0.1', ports: '5432' },
            { id: 'd14', type: 'server',       name: 'DB Replica',        x: 690, y: 530, group: 'g_a02', rackU: 17, rackHeight: 2, rackFace: 'front', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.11/24' }], gw: '10.30.0.1', ports: '5432' },
            { id: 'd15', type: 'server',       name: 'NAS Storage',       x: 800, y: 530, group: 'g_a02', rackU: 6,  rackHeight: 4, rackFace: 'front', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.20/24' }], gw: '10.30.0.1', ports: '2049, 445' },
            { id: 'd11', type: 'pc',           name: 'Jump Host',         x: 1010, y: 290, group: 'g_ops', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.0.50/24' }], gw: '10.20.0.1', ports: '22' }
        ],
        links: [
            { id: 'dl1', cable: { label: 'DC1-001' }, source: 'd1', target: 'd2', sourceIface: 'i1', targetIface: 'i1' }, { id: 'dl2', cable: { label: 'DC1-002' }, source: 'd2', target: 'd3', sourceIface: 'i3', targetIface: 'i1' },
            { id: 'dl3', cable: { label: 'DC1-003' }, source: 'd3', target: 'd4', sourceIface: 'i2', targetIface: 'i1' }, { id: 'dl4', cable: { label: 'DC1-004' }, source: 'd3', target: 'd5', sourceIface: 'i3', targetIface: 'i1' },
            { id: 'dl5', cable: { label: 'DC1-005' }, source: 'd4', target: 'd6', sourceIface: 'i2', targetIface: 'i1' }, { id: 'dl6', cable: { label: 'DC1-006' }, source: 'd4', target: 'd7', sourceIface: 'i2', targetIface: 'i1' }, { id: 'dl7', cable: { label: 'DC1-007' }, source: 'd4', target: 'd8', attachment: 'bridged', sourceIface: 'i2', targetIface: 'i1' },
            { id: 'dl8', cable: { label: 'DC1-008' }, source: 'd5', target: 'd9', sourceIface: 'i2', targetIface: 'i1' }, { id: 'dl9', cable: { label: 'DC1-009' }, source: 'd5', target: 'd10', sourceIface: 'i2', targetIface: 'i1' }, { id: 'dl10', cable: { label: 'DC1-010' }, source: 'd5', target: 'd11', sourceIface: 'i2', targetIface: 'i1' }, { id: 'dl11', cable: { label: 'DC1-011' }, source: 'd5', target: 'd12', sourceIface: 'i3', targetIface: 'p1' },
            { id: 'dl12', cable: { label: 'DC1-012' }, source: 'd12', target: 'd13', sourceIface: 'p2', targetIface: 'i1' }, { id: 'dl13', cable: { label: 'DC1-013' }, source: 'd12', target: 'd14', sourceIface: 'p3', targetIface: 'i1' }, { id: 'dl14', cable: { label: 'DC1-014' }, source: 'd12', target: 'd15', sourceIface: 'p4', targetIface: 'i1' }
        ]
    },
    hospital: {
        netNames: { '10.10.10.0/24': { name: 'Admin', vlan: 10 }, '192.168.100.0/24': { name: 'Clinical', vlan: 100 } },
        nodes: [
            { id: 'hp1', type: 'cloud', name: 'ISP', x: 400, y: 50, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'hp2', type: 'firewall', name: 'Main Firewall', x: 400, y: 150, nat: true, interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.2/30' }, { id: 'i2', name: 'eth1', ip: '10.10.0.1/30' }], gw: '198.51.100.1', dns: '1.1.1.1' },
            { id: 'hp3', type: 'router', name: 'Core Router', x: 400, y: 250, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.2/30' }, { id: 'i2', name: 'eth1', ip: '10.10.10.1/24' }, { id: 'i3', name: 'eth2', ip: '192.168.100.1/24' }], gw: '10.10.0.1' },
            { id: 'hp4', type: 'switch', name: 'Admin SW', x: 250, y: 350, portCount: 8, interfaces: [] },
            { id: 'hp5', type: 'server', name: 'EHR Server', x: 150, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.10.20/24' }], gw: '10.10.10.1' },
            { id: 'hp6', type: 'pc', name: 'Nurse Desk', x: 250, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.10.50/24' }], gw: '10.10.10.1' },
            { id: 'hp7', type: 'printer', name: 'Records Print', x: 350, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.10.80/24' }], gw: '10.10.10.1' },
            { id: 'hp8', type: 'switch', name: 'Medical SW', x: 550, y: 350, portCount: 8, interfaces: [] },
            { id: 'hp9', type: 'dicom', name: 'PACS Archive', x: 450, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.100.10/24' }], gw: '192.168.100.1', ports: '104, 11112' },
            { id: 'hp10', type: 'dicom', name: 'MRI Scanner', x: 550, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.100.11/24' }], gw: '192.168.100.1', ports: '104' },
            { id: 'hp11', type: 'iot', name: 'Vitals Mon', x: 650, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.100.52/24' }], gw: '192.168.100.1' }
        ],
        links: [{ id: 'hpl1', source: 'hp1', target: 'hp2', sourceIface: 'i1', targetIface: 'i1' }, { id: 'hpl2', source: 'hp2', target: 'hp3', sourceIface: 'i2', targetIface: 'i1' }, { id: 'hpl3', source: 'hp3', target: 'hp4', sourceIface: 'i2', targetIface: 'p1' }, { id: 'hpl4', source: 'hp3', target: 'hp8', sourceIface: 'i3', targetIface: 'p1' }, { id: 'hpl5', source: 'hp4', target: 'hp5', sourceIface: 'p2', targetIface: 'i1' }, { id: 'hpl6', source: 'hp4', target: 'hp6', sourceIface: 'p3', targetIface: 'i1' }, { id: 'hpl7', source: 'hp4', target: 'hp7', sourceIface: 'p4', targetIface: 'i1' }, { id: 'hpl8', source: 'hp8', target: 'hp9', sourceIface: 'p2', targetIface: 'i1' }, { id: 'hpl9', source: 'hp8', target: 'hp10', sourceIface: 'p3', targetIface: 'i1' }, { id: 'hpl10', source: 'hp8', target: 'hp11', sourceIface: 'p4', targetIface: 'i1' }]
    },
    // Three buildings on one core: the main building (the edge, the core and
    // IT), HR's, and the visitor centre with the guest Wi-Fi on a subnet of
    // its own. OWE: no password to hand out at the desk, still encrypted.
    campus: {
        netNames: { '10.0.1.0/24': { name: 'IT', vlan: 10 }, '10.0.2.0/24': { name: 'HR', vlan: 20 }, '172.20.0.0/24': { name: 'Guest', vlan: 99 } },
        wifi: [{ id: 'wf_cguest', ssid: 'Campus Guest', security: 'owe', network: '172.20.0.0/24' }],
        groups: [
            { id: 'g_main', kind: 'building', name: 'Main building' },
            { id: 'g_hr', kind: 'building', name: 'HR building' },
            { id: 'g_vis', kind: 'building', name: 'Visitor centre' }
        ],
        nodes: [
            { id: 'c1', type: 'cloud', name: 'WAN', x: 200, y: 20, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'c2', type: 'firewall', name: 'Campus Firewall', x: 200, y: 170, group: 'g_main', nat: true, interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.6/30' }, { id: 'i2', name: 'eth1', ip: '10.0.0.1/30' }], gw: '203.0.113.5', dns: '1.1.1.1' },
            { id: 'c3', type: 'router', name: 'Core Router', x: 200, y: 290, group: 'g_main', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.2/30' }, { id: 'i2', name: 'eth1', ip: '10.0.1.1/24' }, { id: 'i3', name: 'eth2', ip: '10.0.2.1/24' }, { id: 'i4', name: 'eth3', ip: '172.20.0.1/24' }], gw: '10.0.0.1' },
            { id: 'c4', type: 'switch', name: 'IT SW', x: 200, y: 410, group: 'g_main', portCount: 8, interfaces: [] },
            { id: 'c5', type: 'server', name: 'Domain Controller', x: 130, y: 560, group: 'g_main', ports: '53, 88, 389, 445', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.1.10/24' }], gw: '10.0.1.1' },
            { id: 'c6', type: 'pc', name: 'Admin PC', x: 270, y: 560, group: 'g_main', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.1.50/24' }], gw: '10.0.1.1' },
            { id: 'c7', type: 'switch', name: 'HR SW', x: 480, y: 410, group: 'g_hr', portCount: 8, interfaces: [] },
            { id: 'c8', type: 'pc', name: 'HR Desktop', x: 480, y: 560, group: 'g_hr', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.2.50/24' }], gw: '10.0.2.1' },
            { id: 'c9', type: 'ap', name: 'Guest AP', x: 700, y: 410, group: 'g_vis', interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ax', bands: [{ band: '2.4', channel: 11, width: 20 }, { band: '5', channel: 149, width: 80 }] } }] },
            { id: 'c10', type: 'iot', name: 'Visitor Phone', x: 700, y: 560, group: 'g_vis', interfaces: [{ id: 'i1', name: 'wlan0', ip: '172.20.0.50/24', radio: { standard: 'ax' } }], gw: '172.20.0.1' }
        ],
        links: [{ id: 'cl1', source: 'c1', target: 'c2', sourceIface: 'i1', targetIface: 'i1' }, { id: 'cl2', source: 'c2', target: 'c3', sourceIface: 'i2', targetIface: 'i1' }, { id: 'cl3', source: 'c3', target: 'c4', sourceIface: 'i2', targetIface: 'p1' }, { id: 'cl4', source: 'c3', target: 'c7', sourceIface: 'i3', targetIface: 'p1' }, { id: 'cl5', source: 'c3', target: 'c9', sourceIface: 'i4', targetIface: 'p1' }, { id: 'cl6', source: 'c4', target: 'c5', sourceIface: 'p2', targetIface: 'i1' }, { id: 'cl7', source: 'c4', target: 'c6', sourceIface: 'p3', targetIface: 'i1' }, { id: 'cl8', source: 'c7', target: 'c8', sourceIface: 'p2', targetIface: 'i1' }, { id: 'cl9', source: 'c9', target: 'c10', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1', wifi: { signal: -60 } }]
    },
    // The guest Wi-Fi of the blurb: its own port on the router and its own
    // subnet, so a shopper's phone never shares a segment with the tills.
    // OWE (Enhanced Open): no password to print on the counter, and still
    // encrypted.
    retail: {
        netNames: { '192.168.5.0/24': { name: 'POS', vlan: 10 }, '10.5.5.0/24': { name: 'CCTV', vlan: 20 }, '10.5.9.0/24': { name: 'Shop Guest', vlan: 99 } },
        wifi: [{ id: 'wf_shop', ssid: 'Shop Guest', security: 'owe', network: '10.5.9.0/24' }],
        nodes: [
            { id: 'r1', type: 'cloud', name: 'ISP', x: 400, y: 50, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'r2', type: 'router', name: 'Store Router', x: 400, y: 150, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.5.1/24' }, { id: 'i2', name: 'eth1', ip: '10.5.5.1/24' }, { id: 'i3', name: 'eth2', ip: '10.5.9.1/24' }], gw: '0.0.0.0' },
            { id: 'r3', type: 'switch', name: 'Core SW', x: 400, y: 250, portCount: 8, interfaces: [] },
            { id: 'r4', type: 'switch', name: 'POS SW', x: 250, y: 350, portCount: 8, interfaces: [] },
            { id: 'r5', type: 'pc', name: 'Register 1', x: 150, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.5.10/24' }], gw: '192.168.5.1' },
            { id: 'r6', type: 'pc', name: 'Register 2', x: 250, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.5.11/24' }], gw: '192.168.5.1' },
            { id: 'r7', type: 'printer', name: 'Receipt Printer', x: 350, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.5.80/24' }], gw: '192.168.5.1' },
            { id: 'r8', type: 'switch', name: 'CCTV SW', x: 550, y: 350, portCount: 8, interfaces: [] },
            { id: 'r9', type: 'server', name: 'NVR', x: 450, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.5.10/24' }], gw: '10.5.5.1' },
            { id: 'r10', type: 'camera', name: 'Entrance Cam', x: 550, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.5.90/24' }], gw: '10.5.5.1' },
            { id: 'r11', type: 'camera', name: 'Aisle Cam', x: 650, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.5.91/24' }], gw: '10.5.5.1' },
            { id: 'r12', type: 'ap', name: 'Guest AP', x: 700, y: 150, portCount: 1, interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ax', bands: [{ band: '2.4', channel: 1, width: 20 }, { band: '5', channel: 44, width: 40 }] } }] },
            { id: 'r13', type: 'iot', name: 'Shopper Phone', x: 700, y: 270, interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.5.9.120/24', radio: { standard: 'ax' } }], gw: '10.5.9.1' }
        ],
        links: [{ id: 'rl1', source: 'r1', target: 'r2', sourceIface: 'i1', targetIface: 'i1' }, { id: 'rl2', source: 'r2', target: 'r3', sourceIface: 'i2', targetIface: 'p1' }, { id: 'rl3', source: 'r3', target: 'r4', sourceIface: 'p2', targetIface: 'p1' }, { id: 'rl4', source: 'r3', target: 'r8', sourceIface: 'p3', targetIface: 'p1' }, { id: 'rl5', source: 'r4', target: 'r5', sourceIface: 'p2', targetIface: 'i1' }, { id: 'rl6', source: 'r4', target: 'r6', sourceIface: 'p3', targetIface: 'i1' }, { id: 'rl7', source: 'r4', target: 'r7', sourceIface: 'p4', targetIface: 'i1' }, { id: 'rl8', source: 'r8', target: 'r9', sourceIface: 'p2', targetIface: 'i1' }, { id: 'rl9', source: 'r8', target: 'r10', sourceIface: 'p3', targetIface: 'i1' }, { id: 'rl10', source: 'r8', target: 'r11', sourceIface: 'p4', targetIface: 'i1' }, { id: 'rl11', source: 'r2', target: 'r12', sourceIface: 'i3', targetIface: 'p1' }, { id: 'rl12', source: 'r12', target: 'r13', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1', wifi: { signal: -63 } }]
    },
    factory: {
        netNames: { '10.20.10.0/24': { name: 'IT', vlan: 10 }, '10.20.20.0/24': { name: 'OT', vlan: 20 } },
        nodes: [
            { id: 'f1', type: 'cloud', name: 'WAN', x: 400, y: 50, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'f2', type: 'firewall', name: 'Plant Firewall', x: 400, y: 150, nat: true, interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.10/30' }, { id: 'i2', name: 'eth1', ip: '10.20.0.1/30' }], gw: '203.0.113.9', dns: '1.1.1.1' },
            { id: 'f3', type: 'router', name: 'Core Router', x: 400, y: 250, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.0.2/30' }, { id: 'i2', name: 'eth1', ip: '10.20.10.1/24' }, { id: 'i3', name: 'eth2', ip: '10.20.20.1/24' }], gw: '10.20.0.1' },
            { id: 'f4', type: 'server', name: 'SCADA Master', x: 250, y: 350, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.10.10/24' }], gw: '10.20.10.1' },
            { id: 'f5', type: 'switch', name: 'Plant SW', x: 550, y: 350, portCount: 8, interfaces: [] },
            { id: 'f6', type: 'iot', name: 'PLC Controller 1', x: 450, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.20.50/24' }], gw: '10.20.20.1' },
            { id: 'f7', type: 'iot', name: 'Robotic Arm 2', x: 550, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.20.51/24' }], gw: '10.20.20.1' },
            { id: 'f8', type: 'camera', name: 'QA Cam', x: 650, y: 450, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.20.90/24' }], gw: '10.20.20.1' }
        ],
        links: [{ id: 'fl1', source: 'f1', target: 'f2', sourceIface: 'i1', targetIface: 'i1' }, { id: 'fl2', source: 'f2', target: 'f3', sourceIface: 'i2', targetIface: 'i1' }, { id: 'fl3', source: 'f3', target: 'f4', sourceIface: 'i2', targetIface: 'i1' }, { id: 'fl4', source: 'f3', target: 'f5', sourceIface: 'i3', targetIface: 'p1' }, { id: 'fl5', source: 'f5', target: 'f6', sourceIface: 'p2', targetIface: 'i1' }, { id: 'fl6', source: 'f5', target: 'f7', sourceIface: 'p3', targetIface: 'i1' }, { id: 'fl7', source: 'f5', target: 'f8', sourceIface: 'p4', targetIface: 'i1' }]
    },
    studio: {
        netNames: { '10.0.0.0/24': { name: 'Production' } },
        nodes: [
            { id: 's1', type: 'cloud', name: 'Internet', x: 400, y: 50, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 's2', type: 'router', name: 'Gateway', x: 400, y: 150, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.1/24' }, { id: 'i2', name: 'eth1', ip: '' }] },
            { id: 's3', type: 'switch', name: '10G Switch', x: 400, y: 250, portCount: 8, interfaces: [] },
            { id: 's4', type: 'server', name: 'NAS Storage', x: 200, y: 350, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.10/24' }, { id: 'i2', name: 'eth1', ip: '' }], gw: '10.0.0.1' },
            { id: 's5', type: 'vm', name: 'Render Node (Passthrough)', x: 100, y: 450, host: 's4', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.11/24' }], gw: '10.0.0.1' },
            { id: 's6', type: 'pc', name: 'Edit Bay 1', x: 350, y: 350, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.50/24' }], gw: '10.0.0.1' },
            { id: 's7', type: 'pc', name: 'Edit Bay 2', x: 450, y: 350, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.51/24' }], gw: '10.0.0.1' },
            { id: 's8', type: 'camera', name: 'Studio Cam A', x: 550, y: 350, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.90/24' }], gw: '10.0.0.1' },
            { id: 's9', type: 'camera', name: 'Studio Cam B', x: 650, y: 350, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.91/24' }], gw: '10.0.0.1' }
        ],
        links: [{ id: 'sl1', source: 's1', target: 's2', sourceIface: 'i1', targetIface: 'i1' }, { id: 'sl2', source: 's2', target: 's3', sourceIface: 'i2', targetIface: 'p1' }, { id: 'sl3', source: 's3', target: 's4', sourceIface: 'p2', targetIface: 'i1' }, { id: 'sl_pass', source: 's4', target: 's5', attachment: 'passthrough', sourceIface: 'i2', targetIface: 'i1' }, { id: 'sl4', source: 's3', target: 's6', sourceIface: 'p3', targetIface: 'i1' }, { id: 'sl5', source: 's3', target: 's7', sourceIface: 'p4', targetIface: 'i1' }, { id: 'sl6', source: 's3', target: 's8', sourceIface: 'p5', targetIface: 'i1' }, { id: 'sl7', source: 's3', target: 's9', sourceIface: 'p6', targetIface: 'i1' }]
    },
    // A wall-mount 12U comms rack and the agent floor around it: the call
    // centre filed by room, with the voice gear racked.
    callcenter: {
        netNames: { '10.5.10.0/24': { name: 'Voice', vlan: 10 }, '10.5.20.0/24': { name: 'Data', vlan: 20 } },
        groups: [
            { id: 'g_cc', kind: 'floor', name: '3rd floor' },
            { id: 'g_comms', kind: 'room', name: 'Comms room', parent: 'g_cc' },
            { id: 'g_wall', kind: 'rack', name: 'Wall rack', parent: 'g_comms', uHeight: 12, width: '19in', depthMm: 450 },
            { id: 'g_agents', kind: 'room', name: 'Agent floor', parent: 'g_cc' },
            { id: 'g_sup', kind: 'room', name: 'Supervisor desk', parent: 'g_cc' }
        ],
        nodes: [
            { id: 'c1',  type: 'cloud',    name: 'Internet',           x: 470, y: 40,  interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'c2',  type: 'router',   name: 'CC Gateway',         x: 400, y: 290, group: 'g_wall', rackU: 12, rackHeight: 1, rackFace: 'front', rackDepth: 'half', nat: true, gw: '203.0.113.1', dns: '1.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.2/30' }, { id: 'i2', name: 'eth1', ip: '10.5.0.1/24' }] },
            { id: 'c3',  type: 'firewall', name: 'Firewall / UTM',     x: 540, y: 290, group: 'g_wall', rackU: 11, rackHeight: 1, rackFace: 'front', rackDepth: 'half', nat: true, gw: '10.5.0.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.0.2/24' }, { id: 'i2', name: 'eth1', ip: '10.5.10.1/24' }, { id: 'i3', name: 'eth2', ip: '10.5.20.1/24' }], ports: '443, 22' },
            { id: 'c4',  type: 'switch',   name: 'Voice Switch',       x: 400, y: 410, group: 'g_wall', rackU: 9, rackHeight: 1, rackFace: 'front', rackDepth: 'half', portCount: 8, interfaces: [] },
            { id: 'c5',  type: 'switch',   name: 'Data Switch',        x: 540, y: 410, group: 'g_wall', rackU: 8, rackHeight: 1, rackFace: 'front', rackDepth: 'half', portCount: 8, interfaces: [] },
            { id: 'c6',  type: 'voip',     name: 'Agent Phone 1',      x: 60, y: 780, group: 'g_agents', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.10.61/24' }], gw: '10.5.10.1', ports: '5060' },
            { id: 'c7',  type: 'voip',     name: 'Agent Phone 2',      x: 160, y: 780, group: 'g_agents', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.10.62/24' }], gw: '10.5.10.1', ports: '5060' },
            { id: 'c8',  type: 'voip',     name: 'Agent Phone 3',      x: 260, y: 780, group: 'g_agents', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.10.63/24' }], gw: '10.5.10.1', ports: '5060' },
            { id: 'c9',  type: 'voip',     name: 'Supervisor Phone',   x: 700, y: 780, group: 'g_sup', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.10.64/24' }], gw: '10.5.10.1', ports: '5060' },
            { id: 'c10', type: 'custom',   name: 'PBX / Call Manager', x: 400, y: 530, group: 'g_wall', rackU: 5, rackHeight: 2, rackFace: 'front', rackDepth: 'half', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.10.10/24' }], gw: '10.5.10.1', ports: '5060, 5061' },
            { id: 'c11', type: 'pc',       name: 'Agent PC 1',         x: 60, y: 900, group: 'g_agents', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.20.51/24' }], gw: '10.5.20.1' },
            { id: 'c12', type: 'pc',       name: 'Agent PC 2',         x: 160, y: 900, group: 'g_agents', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.20.52/24' }], gw: '10.5.20.1' },
            { id: 'c13', type: 'pc',       name: 'Supervisor PC',      x: 800, y: 780, group: 'g_sup', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.20.53/24' }], gw: '10.5.20.1' },
            { id: 'c14', type: 'server',   name: 'CRM / Recording',    x: 540, y: 530, group: 'g_wall', rackU: 2, rackHeight: 2, rackFace: 'front', rackDepth: 'half', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.20.10/24' }], gw: '10.5.20.1', ports: '80, 443, 5432' },
            { id: 'c15', type: 'printer',  name: 'Office Printer',     x: 260, y: 900, group: 'g_agents', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.5.20.80/24' }], gw: '10.5.20.1', ports: '9100' }
        ],
        links: [
            { id: 'cl1', source: 'c1', target: 'c2', sourceIface: 'i1', targetIface: 'i1' }, { id: 'cl2', source: 'c2', target: 'c3', sourceIface: 'i2', targetIface: 'i1' },
            { id: 'cl3', source: 'c3', target: 'c4', sourceIface: 'i2', targetIface: 'p1' }, { id: 'cl4', source: 'c3', target: 'c5', sourceIface: 'i3', targetIface: 'p1' },
            { id: 'cl5', source: 'c4', target: 'c6', sourceIface: 'p2', targetIface: 'i1' }, { id: 'cl6', source: 'c4', target: 'c7', sourceIface: 'p3', targetIface: 'i1' }, { id: 'cl7', source: 'c4', target: 'c8', sourceIface: 'p4', targetIface: 'i1' }, { id: 'cl8', source: 'c4', target: 'c9', sourceIface: 'p5', targetIface: 'i1' }, { id: 'cl9', source: 'c4', target: 'c10', sourceIface: 'p6', targetIface: 'i1' },
            { id: 'cl10', source: 'c5', target: 'c11', sourceIface: 'p2', targetIface: 'i1' }, { id: 'cl11', source: 'c5', target: 'c12', sourceIface: 'p3', targetIface: 'i1' }, { id: 'cl12', source: 'c5', target: 'c13', sourceIface: 'p4', targetIface: 'i1' }, { id: 'cl13', source: 'c5', target: 'c14', sourceIface: 'p5', targetIface: 'i1' }, { id: 'cl14', source: 'c5', target: 'c15', sourceIface: 'p6', targetIface: 'i1' }
        ]
    },
    // The Monitoring Lab (docs/SCOPE.md D469): one device for each of the 15
    // answer checks, each on a documentation address (TEST-NET-1, -2 and -3,
    // RFC 5737), so a PC that monitors it sees every check fail and every
    // reason said. Every device is Record only, so it raises no issue and no
    // alarm. Four checks are wrong on purpose, to show the warnings a check
    // card gives one that can never run: a DNS check with no name, a TCP
    // check with no port, a ping on an address the device does not have, and
    // a sensor with no address at all. Its watched addresses (a ping, a DNS
    // question and HTTPS, reached through the router) are in SAMPLE_EXTRAS.
    // It opens with no finding: the checks are the monitor's business.
    checksLab: {
        netNames: { '192.0.2.0/24': { name: 'Servers' }, '198.51.100.0/24': { name: 'Clinical' }, '203.0.113.0/24': { name: 'Mail' } },
        nodes: [
            { id: 'cl_net', type: 'cloud', name: 'Internet', x: 600, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'cl_rtr', type: 'router', name: 'Lab Router', x: 600, y: 170, gw: '0.0.0.0', notes: 'Every check here asks a documentation address (TEST-NET), so none ever answers: each shows how a failure reads.',
              interfaces: [{ id: 'i1', name: 'wan0', ip: '' }, { id: 'i2', name: 'eth1', ip: '192.0.2.1/24' }, { id: 'i3', name: 'eth2', ip: '198.51.100.1/24' }, { id: 'i4', name: 'eth3', ip: '203.0.113.1/24' }] },
            { id: 'cl_sws', type: 'switch', name: 'Servers SW', x: 200, y: 300, portCount: 16, interfaces: [] },
            { id: 'cl_swc', type: 'switch', name: 'Clinical SW', x: 600, y: 300, portCount: 16, interfaces: [] },
            { id: 'cl_swm', type: 'switch', name: 'Mail SW', x: 1000, y: 300, portCount: 16, interfaces: [] },
            // --- Servers (192.0.2.0/24) ---
            { id: 'cl_ping', type: 'pc', name: 'Front Desk PC (Ping)', x: 80, y: 440, gw: '192.0.2.1', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.0.2.20/24' }],
              checks: [{ id: 'ck_ping', proto: 'ping' }] },
            { id: 'cl_tcp', type: 'server', name: 'SSH Host (TCP)', x: 200, y: 440, gw: '192.0.2.1', ports: '22', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.0.2.22/24' }],
              checks: [{ id: 'ck_tcp', proto: 'tcp', port: 22 }, { id: 'ck_tcp_noport', proto: 'tcp' }] },
            { id: 'cl_http', type: 'server', name: 'Intranet (HTTP)', x: 320, y: 440, gw: '192.0.2.1', ports: '80', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.0.2.80/24' }],
              checks: [{ id: 'ck_http', proto: 'http', path: '/status' }, { id: 'ck_http_otherip', proto: 'ping', ip: '192.0.2.180' }] },
            { id: 'cl_https', type: 'server', name: 'Web Portal (HTTPS)', x: 80, y: 580, gw: '192.0.2.1', ports: '443', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.0.2.43/24' }],
              checks: [{ id: 'ck_https', proto: 'https' }] },
            { id: 'cl_dns', type: 'server', name: 'DNS Server', x: 200, y: 580, gw: '192.0.2.1', ports: '53', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.0.2.53/24' }],
              checks: [{ id: 'ck_dns', proto: 'dns', name: 'intranet.example' }, { id: 'ck_dns_noname', proto: 'dns' }] },
            { id: 'cl_tls', type: 'server', name: 'Directory (LDAPS, TLS)', x: 320, y: 580, gw: '192.0.2.1', ports: '636', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.0.2.36/24' }],
              checks: [{ id: 'ck_tls', proto: 'tls', port: 636 }] },
            // --- Clinical (198.51.100.0/24) ---
            { id: 'cl_dicom', type: 'server', name: 'PACS (DICOM)', x: 480, y: 440, gw: '198.51.100.1', ports: '104', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.10/24' }],
              checks: [{ id: 'ck_dicom', proto: 'dicom', calledAe: 'PACS', callingAe: 'TOPO' }] },
            { id: 'cl_mllp', type: 'server', name: 'HL7 Engine (MLLP)', x: 600, y: 440, gw: '198.51.100.1', ports: '2575', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.25/24' }],
              checks: [{ id: 'ck_mllp', proto: 'mllp' }] },
            { id: 'cl_ntp', type: 'server', name: 'Time Server (NTP)', x: 720, y: 440, gw: '198.51.100.1', ports: '123', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.123/24' }],
              checks: [{ id: 'ck_ntp', proto: 'ntp' }] },
            { id: 'cl_rtsp', type: 'camera', name: 'Camera (RTSP)', x: 480, y: 580, gw: '198.51.100.1', ports: '554', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.54/24' }],
              checks: [{ id: 'ck_rtsp', proto: 'rtsp', path: '/stream1' }] },
            { id: 'cl_sip', type: 'voip', name: 'Phone System (SIP)', x: 600, y: 580, gw: '198.51.100.1', ports: '5060', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.60/24' }],
              checks: [{ id: 'ck_sip', proto: 'sip' }] },
            { id: 'cl_ipp', type: 'printer', name: 'Printer (IPP)', x: 720, y: 580, gw: '198.51.100.1', ports: '631', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.31/24' }],
              checks: [{ id: 'ck_ipp', proto: 'ipp' }] },
            // --- Mail (203.0.113.0/24) ---
            { id: 'cl_smtp', type: 'server', name: 'Mail Relay (SMTP)', x: 880, y: 440, gw: '203.0.113.1', ports: '25', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.25/24' }],
              checks: [{ id: 'ck_smtp', proto: 'smtp', starttls: true }] },
            { id: 'cl_imap', type: 'server', name: 'Mail Store (IMAP)', x: 1000, y: 440, gw: '203.0.113.1', ports: '993', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.143/24' }],
              checks: [{ id: 'ck_imap', proto: 'imap', tls: 'implicit' }] },
            { id: 'cl_pop', type: 'server', name: 'Mail Store (POP)', x: 1120, y: 440, gw: '203.0.113.1', ports: '110', outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.110/24' }],
              checks: [{ id: 'ck_pop', proto: 'pop', tls: 'starttls' }] },
            { id: 'cl_noaddr', type: 'iot', name: 'Sensor (no address)', x: 1000, y: 580, outage: 'record', interfaces: [{ id: 'i1', name: 'eth0', ip: '' }],
              checks: [{ id: 'ck_noaddr', proto: 'ping' }] }
        ],
        links: [
            { id: 'cll1', source: 'cl_net', target: 'cl_rtr', sourceIface: 'i1', targetIface: 'i1' },
            { id: 'cll2', source: 'cl_rtr', target: 'cl_sws', sourceIface: 'i2', targetIface: 'p1' },
            { id: 'cll3', source: 'cl_rtr', target: 'cl_swc', sourceIface: 'i3', targetIface: 'p1' },
            { id: 'cll4', source: 'cl_rtr', target: 'cl_swm', sourceIface: 'i4', targetIface: 'p1' },
            { id: 'cll5', source: 'cl_sws', target: 'cl_ping', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'cll6', source: 'cl_sws', target: 'cl_tcp', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'cll7', source: 'cl_sws', target: 'cl_http', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'cll8', source: 'cl_sws', target: 'cl_https', sourceIface: 'p5', targetIface: 'i1' },
            { id: 'cll9', source: 'cl_sws', target: 'cl_dns', sourceIface: 'p6', targetIface: 'i1' },
            { id: 'cll10', source: 'cl_sws', target: 'cl_tls', sourceIface: 'p7', targetIface: 'i1' },
            { id: 'cll11', source: 'cl_swc', target: 'cl_dicom', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'cll12', source: 'cl_swc', target: 'cl_mllp', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'cll13', source: 'cl_swc', target: 'cl_ntp', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'cll14', source: 'cl_swc', target: 'cl_rtsp', sourceIface: 'p5', targetIface: 'i1' },
            { id: 'cll15', source: 'cl_swc', target: 'cl_sip', sourceIface: 'p6', targetIface: 'i1' },
            { id: 'cll16', source: 'cl_swc', target: 'cl_ipp', sourceIface: 'p7', targetIface: 'i1' },
            { id: 'cll17', source: 'cl_swm', target: 'cl_smtp', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'cll18', source: 'cl_swm', target: 'cl_imap', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'cll19', source: 'cl_swm', target: 'cl_pop', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'cll20', source: 'cl_swm', target: 'cl_noaddr', sourceIface: 'p5', targetIface: 'i1' }
        ]
    },
    // A real mixed-use building — hospital, studio, office and call-center
    // tenants on-site, plus a branch office and a home both linked back over
    // VPN. Exercises every node type, NAT, and the VPN overlay — and the
    // groups (Review-Packs/Topo-groups.md): the tower filed by floor and room,
    // two racks in its server room with every device placed (a half-depth
    // switch on the back of one), a wall rack in the call centre, the web tier
    // as VMs on the app server with the API container inside the web VM, and
    // the branch and the home as groups of their own.
    // The office's Wi-Fi 6E AP shows every Wi-Fi feature: Office on all
    // three bands (WPA3, which 6 GHz requires), an IoT network on 2.4 GHz
    // only, a 6E laptop that lands on 6 GHz by itself (the best band both
    // ends have), and a phone whose signal clears the stricter voice limit.
    showcase: {
        netNames: {
            '10.10.10.0/24': { name: 'Hospital', vlan: 10 }, '10.10.20.0/24': { name: 'Studio', vlan: 20 }, '10.10.30.0/24': { name: 'Office', vlan: 30 },
            '10.10.40.0/24': { name: 'Call centre', vlan: 40 }, '10.30.0.0/24': { name: 'Compute' }, '10.31.0.0/24': { name: 'Storage' },
            '172.16.5.0/24': { name: 'Branch' }, '192.168.1.0/24': { name: 'Home' }
        },
        // A note with a red line to the device it is about (it moves with it).
        annotations: [{ id: 't_pacs', x: -250, y: 1080, text: 'PACS: no reboots during scanning hours', style: 'note', size: 12, targets: ['pacs'] }],
        wifi: [
            { id: 'wf_office', ssid: 'Office', security: 'wpa3', network: '10.10.30.0/24' },
            { id: 'wf_oiot', ssid: 'Office-IoT', security: 'wpa2', bands: ['2.4'] }
        ],
        groups: [
            { id: 'g_tower',  kind: 'building', name: 'Harbour Tower' },
            { id: 'g_base',   kind: 'floor',    name: 'Basement', parent: 'g_tower' },
            { id: 'g_srv',    kind: 'room',     name: 'Server room', parent: 'g_base' },
            { id: 'g_rka',    kind: 'rack',     name: 'Rack A · Network', parent: 'g_srv', uHeight: 42, width: '19in', depthMm: 1000 },
            { id: 'g_rkb',    kind: 'rack',     name: 'Rack B · Compute', parent: 'g_srv', uHeight: 42, width: '19in', depthMm: 1200 },
            { id: 'g_f1',     kind: 'floor',    name: 'Floor 1', parent: 'g_tower' },
            { id: 'g_hosp',   kind: 'room',     name: 'Hospital wing', parent: 'g_f1' },
            { id: 'g_f2',     kind: 'floor',    name: 'Floor 2', parent: 'g_tower' },
            { id: 'g_studio', kind: 'room',     name: 'Studio', parent: 'g_f2' },
            { id: 'g_office', kind: 'room',     name: 'Office', parent: 'g_f2' },
            { id: 'g_f3',     kind: 'floor',    name: 'Floor 3', parent: 'g_tower' },
            { id: 'g_cc',     kind: 'room',     name: 'Call centre', parent: 'g_f3' },
            { id: 'g_ccrk',   kind: 'rack',     name: 'Wall rack', parent: 'g_cc', uHeight: 12, width: '19in', depthMm: 450 },
            { id: 'g_branch', kind: 'building', name: 'Branch office' },
            { id: 'g_home',   kind: 'custom',   name: 'Home' }
        ],
        nodes: [
            // --- Building edge / core ---
            { id: 'net',  type: 'cloud',        name: 'Internet',            x: 1100, y: 40,  interfaces: [{ id: 'i1', name: 'eth0', ip: '' }, { id: 'i2', name: 'eth1', ip: '' }, { id: 'i3', name: 'eth2', ip: '' }, { id: 'i4', name: 'eth3', ip: '' }] },
            { id: 'edge', type: 'edge',         name: 'Building Edge GW',    x: 300, y: 300, group: 'g_rka', rackU: 40, rackHeight: 1, rackFace: 'front', nat: true, gw: '203.0.113.1', dns: '1.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.2/30' }, { id: 'i2', name: 'eth1', ip: '198.51.100.6/30' }, { id: 'i3', name: 'eth2', ip: '10.0.0.1/24' }] },
            { id: 'vpn',  type: 'vpn',          name: 'VPN Concentrator',    x: 500, y: 300, group: 'g_rka', rackU: 39, rackHeight: 1, rackFace: 'front', nat: true, gw: '203.0.113.9', dns: '1.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.10/30' }, { id: 'i2', name: 'eth1', ip: '10.0.0.3/24' }], ports: '443, 500, 4500' },
            { id: 'fw',   type: 'firewall',     name: 'Core Firewall',       x: 300, y: 420, group: 'g_rka', rackU: 36, rackHeight: 2, rackFace: 'front', nat: true, gw: '10.0.0.1', dns: '1.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.2/24' }, { id: 'i2', name: 'eth1', ip: '10.10.0.1/24' }, { id: 'i3', name: 'eth2', ip: '10.20.0.1/24' }], ports: '443, 22' },
            { id: 'l3',   type: 'l3switch',     name: 'Core Distribution',   x: 400, y: 540, group: 'g_rka', rackU: 31, rackHeight: 1, rackFace: 'front', gw: '10.10.0.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.0.2/24' }, { id: 'i2', name: 'eth1', ip: '10.10.10.1/24' }, { id: 'i3', name: 'eth2', ip: '10.10.20.1/24', tagged: '20' }, { id: 'i4', name: 'eth3', ip: '10.10.30.1/24' }, { id: 'i5', name: 'eth4', ip: '10.10.40.1/24' }] },
            { id: 'lb',   type: 'loadbalancer', name: 'Web Load Balancer',   x: 500, y: 420, group: 'g_rka', rackU: 33, rackHeight: 2, rackFace: 'front', nat: true, gw: '10.20.0.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.0.5/24' }, { id: 'i2', name: 'eth1', ip: '10.30.0.1/24' }], ports: '80, 443' },
            // --- Server farm (behind the LB) ---
            { id: 'as',   type: 'server',       name: 'App Server',          x: 760, y: 300, group: 'g_rkb', rackU: 30, rackHeight: 2, rackFace: 'front', gw: '10.30.0.1', ports: '80, 443',
              // Two subnets, not one: this is multi-homing done right — compare the
              // PACS server in the Common Errors template.
              interfaces: [{ id: 'a1', name: 'eth0', ip: '10.30.0.11/24' }, { id: 'a2', name: 'eth1', ip: '10.31.0.11/24' }, { id: 'a3', name: 'eth2', ip: '' }] },
            { id: 'pvm',  type: 'vm',           name: 'GPU VM (passthrough)', x: 760, y: 420, host: 'as', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.14/24' }], gw: '10.30.0.1' },
            { id: 'bsw',  type: 'switch',       name: 'Storage Switch',      x: 960, y: 300, group: 'g_rkb', rackU: 40, rackHeight: 1, rackFace: 'rear', rackDepth: 'half', portCount: 8, interfaces: [] },
            // Two NICs on one subnet into one switch — the same shape as the PACS
            // server in Common Errors, except bonded. The address sits on bond0 and
            // the members carry only cables, so there is one MAC to learn and
            // nothing flaps. LACP is legal here precisely because both cables land
            // on the same switch.
            { id: 'nas',  type: 'server',       name: 'NAS (LACP bond)',     x: 960, y: 420, group: 'g_rkb', rackU: 24, rackHeight: 4, rackFace: 'front', ports: '2049, 445',
              interfaces: [
                  { id: 'n1', name: 'eno1', ip: '' },
                  { id: 'n2', name: 'eno2', ip: '' },
                  { id: 'nb', name: 'bond0', ip: '10.31.0.10/24', bond: { mode: '802.3ad', members: ['n1', 'n2'] } }
              ] },
            { id: 'wvm',  type: 'vm',           name: 'Web VM',              x: 860, y: 420, host: 'as', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.12/24' }], gw: '10.30.0.1' },
            { id: 'ctr',  type: 'container',    name: 'API Container',       x: 860, y: 540, host: 'wvm', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.13/24' }], gw: '10.30.0.1', ports: '8080' },
            // --- Hospital tenant (VLAN 10) ---
            { id: 'hsw',  type: 'switch',       name: 'Hospital Switch',     x: 160, y: 860, group: 'g_hosp', portCount: 8,  poeBudget: 65, portAttrs: { p5: { poe: 'af' } }, interfaces: [] },
            { id: 'dcm',  type: 'dicom',        name: 'CT Modality',         x: 60, y: 980, group: 'g_hosp', serial: 'CT64-1187-A', assetTag: 'HT-0042', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.10.20/24' }], gw: '10.10.10.1', ports: '104' },
            { id: 'pacs', type: 'server',       name: 'PACS Server',         x: 160, y: 980, group: 'g_hosp', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.10.10/24' }], gw: '10.10.10.1', ports: '104, 11112' },
            { id: 'radpc',type: 'pc',           name: 'Radiology WS',        x: 260, y: 980, group: 'g_hosp', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.10.50/24' }], gw: '10.10.10.1' },
            { id: 'wcam', type: 'camera',       name: 'Ward Camera',         x: 160, y: 1100, group: 'g_hosp', poeDraw: 6.49, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.10.90/24' }], gw: '10.10.10.1', ports: '554' },
            // --- Studio tenant (VLAN 20) ---
            // A clean trunk (feature 4, stage 2a): the Studio's uplink carries
            // VLAN 20 tagged at both ends (an SVI on a trunk, so its address's
            // VLAN travels tagged), and the two access ports are VLAN 20, so
            // the VLAN checks have something to read and find nothing.
            { id: 'ssw',  type: 'switch',       name: 'Studio Switch',       x: 600, y: 860, group: 'g_studio', portCount: 8,
              portAttrs: { p1: { tagged: '20' }, p2: { vlan: 20 }, p3: { vlan: 20 } }, interfaces: [] },
            { id: 'scam', type: 'camera',       name: 'Studio Cam',          x: 550, y: 980, group: 'g_studio', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.20.90/24' }], gw: '10.10.20.1', ports: '554' },
            { id: 'epc',  type: 'pc',           name: 'Edit Bay',            x: 650, y: 980, group: 'g_studio', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.20.50/24' }], gw: '10.10.20.1' },
            // --- On-site office tenant (VLAN 30, wireless) ---
            { id: 'oap',  type: 'ap',           name: 'Office WiFi',         x: 940, y: 860, group: 'g_office', interfaces: [{ id: 'w1', name: 'wlan0', ip: '',
              radio: { standard: 'axe', bands: [{ band: '2.4', channel: 11, width: 20 }, { band: '5', channel: 149, width: 80 }, { band: '6', channel: 37, width: 160 }] } }] },
            { id: 'opc',  type: 'pc',           name: 'Office WS',           x: 890, y: 980, group: 'g_office', gw: '10.10.30.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.10.30.50/24', radio: { standard: 'axe' } }] },
            { id: 'opr',  type: 'printer',      name: 'Office Printer',      x: 990, y: 980, group: 'g_office', gw: '10.10.30.1', ports: '9100', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.10.30.80/24', radio: { standard: 'ac' } }] },
            { id: 'oph',  type: 'voip',         name: 'Desk Phone',          x: 1090, y: 980, group: 'g_office', gw: '10.10.30.1', ports: '5060', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.10.30.60/24', radio: { standard: 'ax' } }] },
            { id: 'osen', type: 'iot',          name: 'Smart Sensor',        x: 990, y: 1100, group: 'g_office', gw: '10.10.30.1', ports: '1883', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.10.30.100/24', radio: { standard: 'n', bands: [{ band: '2.4' }] } }] },
            // --- Call center tenant (VLAN 40) ---
            { id: 'csw',  type: 'switch',       name: 'Call Center Switch',  x: 1760, y: 860, group: 'g_ccrk', rackU: 10, rackHeight: 1, rackFace: 'front', portCount: 24,
              // PoE (feature 4): the two desk phones are powered by their cables,
              // well inside the budget, so the sample still opens with no finding.
              poeBudget: 120, portAttrs: { p2: { poe: 'at' }, p3: { poe: 'at' } }, interfaces: [] },
            { id: 'cp1',  type: 'voip',         name: 'Agent Phone 1',       x: 1400, y: 860, group: 'g_cc', poeDraw: 6.49, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.40.61/24' }], gw: '10.10.40.1', ports: '5060' },
            { id: 'cp2',  type: 'voip',         name: 'Agent Phone 2',       x: 1500, y: 860, group: 'g_cc', poeDraw: 6.49, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.40.62/24' }], gw: '10.10.40.1', ports: '5060' },
            { id: 'capc', type: 'pc',           name: 'Agent WS',            x: 1450, y: 980, group: 'g_cc', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.40.50/24' }], gw: '10.10.40.1' },
            { id: 'pbx',  type: 'custom',       name: 'PBX Controller',      x: 1760, y: 980, group: 'g_ccrk', rackU: 6, rackHeight: 2, rackFace: 'front', rackDepth: 'half', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.40.10/24' }], gw: '10.10.40.1', ports: '5060' },
            // --- Branch office (over VPN) ---
            { id: 'ro',   type: 'router',       name: 'Branch Office GW',    x: 2100, y: 300, group: 'g_branch', nat: true, gw: '198.51.100.9', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.10/30' }, { id: 'i2', name: 'eth1', ip: '172.16.5.1/24' }] },
            { id: 'rsw',  type: 'switch',       name: 'Branch Switch',       x: 2100, y: 420, group: 'g_branch', portCount: 8,  interfaces: [] },
            { id: 'rmtpc',type: 'pc',           name: 'Branch WS',           x: 2050, y: 540, group: 'g_branch', interfaces: [{ id: 'i1', name: 'eth0', ip: '172.16.5.50/24' }], gw: '172.16.5.1' },
            { id: 'rpr',  type: 'printer',      name: 'Branch Printer',      x: 2150, y: 540, group: 'g_branch', interfaces: [{ id: 'i1', name: 'eth0', ip: '172.16.5.80/24' }], gw: '172.16.5.1', ports: '9100' },
            // --- Home (over VPN) ---
            { id: 'hm',   type: 'router',       name: 'Home Router (VPN)',   x: 2450, y: 300, group: 'g_home', nat: true, gw: '198.51.100.13', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.14/30' }, { id: 'i2', name: 'eth1', ip: '192.168.1.1/24' }] },
            { id: 'hpc',  type: 'pc',           name: 'Home PC',             x: 2400, y: 420, group: 'g_home', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.50/24' }], gw: '192.168.1.1' },
            { id: 'hiot', type: 'iot',          name: 'Smart Home Hub',      x: 2500, y: 420, group: 'g_home', interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.1.100/24' }], gw: '192.168.1.1', ports: '1883' }
        ],
        links: [
            { id: 'k1',  source: 'net', target: 'edge', sourceIface: 'i1', targetIface: 'i1' }, { id: 'k2', source: 'net', target: 'vpn', sourceIface: 'i2', targetIface: 'i1' },
            { id: 'k3',  source: 'net', target: 'ro', sourceIface: 'i3', targetIface: 'i1' },   { id: 'k4', source: 'net', target: 'hm', sourceIface: 'i4', targetIface: 'i1' },
            { id: 'kv1', source: 'vpn', target: 'ro', medium: 'vpn', sourceIface: 'i2', targetIface: 'i2' }, { id: 'kv2', source: 'vpn', target: 'hm', medium: 'vpn', sourceIface: 'i2', targetIface: 'i2' },
            { id: 'k5',  source: 'edge', target: 'fw', medium: 'fiber', sourceIface: 'i3', targetIface: 'i1' },  { id: 'k6', source: 'edge', target: 'vpn', sourceIface: 'i3', targetIface: 'i2' },
            { id: 'k7',  source: 'fw', target: 'l3', sourceIface: 'i2', targetIface: 'i1' },    { id: 'k7b', source: 'fw', target: 'l3', sourceIface: 'i2', targetIface: 'i1' },  { id: 'k8', source: 'fw', target: 'lb', sourceIface: 'i3', targetIface: 'i1' },
            { id: 'k9',  source: 'lb', target: 'as', sourceIface: 'i2', targetIface: 'a1' },    { id: 'k10', source: 'lb', target: 'wvm', attachment: 'bridged', sourceIface: 'i2', targetIface: 'i1' }, { id: 'k11', source: 'lb', target: 'ctr', attachment: 'bridged', sourceIface: 'i2', targetIface: 'i1' },
            { id: 'k12', cable: { label: 'HT-C-101' }, source: 'l3', target: 'hsw', sourceIface: 'i2', targetIface: 'p1' },   { id: 'k13', source: 'l3', target: 'ssw', sourceIface: 'i3', targetIface: 'p1' }, { id: 'k14', source: 'l3', target: 'oap', sourceIface: 'i4', targetIface: 'p1' }, { id: 'k15', source: 'l3', target: 'csw', sourceIface: 'i5', targetIface: 'p1' },
            { id: 'k16', cable: { label: 'HT-C-102' }, source: 'hsw', target: 'dcm', sourceIface: 'p2', targetIface: 'i1' },  { id: 'k17', cable: { label: 'HT-C-103' }, source: 'hsw', target: 'pacs', sourceIface: 'p3', targetIface: 'i1' }, { id: 'k18', cable: { label: 'HT-C-104' }, source: 'hsw', target: 'radpc', sourceIface: 'p4', targetIface: 'i1' }, { id: 'k19', cable: { label: 'HT-C-105' }, source: 'hsw', target: 'wcam', sourceIface: 'p5', targetIface: 'i1' },
            { id: 'k20', source: 'ssw', target: 'scam', sourceIface: 'p2', targetIface: 'i1' }, { id: 'k21', source: 'ssw', target: 'epc', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'k22', source: 'oap', target: 'opc', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1', wifi: { signal: -52 } }, { id: 'k23', source: 'oap', target: 'opr', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1', wifi: { signal: -66 } }, { id: 'k24', source: 'oap', target: 'oph', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1', wifi: { signal: -60 } }, { id: 'k25', source: 'oap', target: 'osen', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1', wifi: { ssid: 'wf_oiot', signal: -70 } },
            { id: 'k26', source: 'csw', target: 'cp1', sourceIface: 'p2', targetIface: 'i1' },  { id: 'k27', source: 'csw', target: 'cp2', sourceIface: 'p3', targetIface: 'i1' }, { id: 'k28', source: 'csw', target: 'capc', sourceIface: 'p4', targetIface: 'i1' }, { id: 'k29', source: 'csw', target: 'pbx', sourceIface: 'p5', targetIface: 'i1' },
            { id: 'k30', source: 'ro', target: 'rsw', sourceIface: 'i2', targetIface: 'p1' },   { id: 'k31', source: 'rsw', target: 'rmtpc', sourceIface: 'p2', targetIface: 'i1' }, { id: 'k32', source: 'rsw', target: 'rpr', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'k33', source: 'hm', target: 'hpc', sourceIface: 'i2', targetIface: 'i1' },   { id: 'k34', source: 'hm', target: 'hiot', medium: 'powerline', sourceIface: 'i2', targetIface: 'i1' },
            { id: 'k35', source: 'as', target: 'bsw', sourceIface: 'a2', targetIface: 'p1' }, { id: 'k36', source: 'bsw', target: 'nas', targetIface: 'n1', sourceIface: 'p2' }, { id: 'k36b', source: 'bsw', target: 'nas', targetIface: 'n2', sourceIface: 'p3' },
            { id: 'k37', source: 'as', target: 'pvm', sourceIface: 'a3', attachment: 'passthrough', targetIface: 'i1' }
        ]
    },
    // --- Industry templates -------------------------------------------------
    // Interfaces are named and bound explicitly on the L3 downlinks: an L3 switch
    // has several same-priority interfaces, and letting auto-bind guess which VLAN
    // a cable lands on is a coin flip once more than one is free.
    // Rooms on one floor, and the server room's 24U rack: groups as a clinic
    // would file them, so the sample shows frames, collapse and the rack view.
    imaging: {
        netNames: { '10.60.10.0/24': { name: 'Modalities', vlan: 10 }, '10.60.20.0/24': { name: 'Reading', vlan: 20 }, '10.60.30.0/24': { name: 'Remote reading' } },
        groups: [
            { id: 'g_ic', kind: 'building', name: 'Imaging Centre' },
            { id: 'g_gf', kind: 'floor', name: 'Ground floor', parent: 'g_ic' },
            { id: 'g_ctmr', kind: 'room', name: 'CT & MRI', parent: 'g_gf' },
            { id: 'g_usxr', kind: 'room', name: 'Ultrasound & X-ray', parent: 'g_gf' },
            { id: 'g_srv', kind: 'room', name: 'Server room', parent: 'g_gf' },
            { id: 'g_rk1', kind: 'rack', name: 'Rack 1', parent: 'g_srv', uHeight: 24, width: '19in', depthMm: 800 },
            { id: 'g_read', kind: 'room', name: 'Reading room', parent: 'g_gf' }
        ],
        nodes: [
            { id: 'i_net', type: 'cloud',  name: 'Internet',            x: 500, y: 40,  interfaces: [{ id: 'i1', name: 'eth0', ip: '' }, { id: 'i2', name: 'eth1', ip: '' }] },
            { id: 'i_rtr', type: 'router', name: 'Clinic Gateway',      x: 420, y: 290, group: 'g_rk1', rackU: 23, rackHeight: 1, rackFace: 'front', nat: true, gw: '203.0.113.1', dns: '1.1.1.1', ports: '22',
              interfaces: [{ id: 'w', name: 'eth0', ip: '203.0.113.2/30' }, { id: 'l', name: 'eth1', ip: '10.60.0.1/24' }] },
            { id: 'i_vpn', type: 'vpn',    name: 'Teleradiology VPN',   x: 580, y: 290, group: 'g_rk1', rackU: 22, rackHeight: 1, rackFace: 'front', nat: true, gw: '203.0.113.5', dns: '1.1.1.1', ports: '443, 500, 4500',
              interfaces: [{ id: 'w', name: 'wan', ip: '203.0.113.6/30' }, { id: 'c', name: 'lan', ip: '10.60.0.3/24' }, { id: 't', name: 'tun0', ip: '10.60.30.1/24' }] },
            { id: 'i_l3',  type: 'l3switch', name: 'Core L3',           x: 500, y: 410, group: 'g_rk1', rackU: 20, rackHeight: 1, rackFace: 'front', gw: '10.60.0.1', dns: '1.1.1.1', ports: '22',
              interfaces: [{ id: 'c', name: 'vlan1', ip: '10.60.0.2/24' }, { id: 'm', name: 'vlan10', ip: '10.60.10.1/24' }, { id: 'o', name: 'vlan20', ip: '10.60.20.1/24' }] },
            { id: 'i_msw', type: 'switch', name: 'Modality Switch',     x: 420, y: 530, group: 'g_rk1', rackU: 18, rackHeight: 1, rackFace: 'front', portCount: 16, interfaces: [] },
            { id: 'i_osw', type: 'switch', name: 'Reading Room Switch', x: 580, y: 530, group: 'g_rk1', rackU: 17, rackHeight: 1, rackFace: 'front', portCount: 8, interfaces: [] },
            { id: 'i_ct',  type: 'dicom',  name: 'CT Scanner',          x: 80, y: 290, group: 'g_ctmr', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.10.20/24' }], gw: '10.60.10.1', ports: '104' },
            { id: 'i_mr',  type: 'dicom',  name: 'MRI',                 x: 180, y: 290, group: 'g_ctmr', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.10.21/24' }], gw: '10.60.10.1', ports: '104' },
            { id: 'i_us',  type: 'dicom',  name: 'Ultrasound',          x: 80, y: 560, group: 'g_usxr', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.10.22/24' }], gw: '10.60.10.1', ports: '104' },
            { id: 'i_cr',  type: 'dicom',  name: 'CR / DX',             x: 180, y: 560, group: 'g_usxr', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.10.23/24' }], gw: '10.60.10.1', ports: '104' },
            { id: 'i_pacs',type: 'server', name: 'PACS Server',         x: 420, y: 650, group: 'g_rk1', rackU: 10, rackHeight: 2, rackFace: 'front', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.10.10/24' }], gw: '10.60.10.1', ports: '104, 11112, 443' },
            { id: 'i_vna', type: 'server', name: 'VNA Archive',         x: 500, y: 650, group: 'g_rk1', rackU: 4, rackHeight: 4, rackFace: 'front', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.10.11/24' }], gw: '10.60.10.1', ports: '104, 11112' },
            { id: 'i_prn', type: 'printer',name: 'DICOM Film Printer',  x: 130, y: 680, group: 'g_usxr', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.10.80/24' }], gw: '10.60.10.1', ports: '104' },
            { id: 'i_ris', type: 'server', name: 'RIS / Worklist',      x: 580, y: 650, group: 'g_rk1', rackU: 13, rackHeight: 1, rackFace: 'front', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.20.10/24' }], gw: '10.60.20.1', ports: '80, 443' },
            { id: 'i_ws1', type: 'pc',     name: 'Reading WS 1',        x: 860, y: 410, group: 'g_read', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.20.50/24' }], gw: '10.60.20.1' },
            { id: 'i_ws2', type: 'pc',     name: 'Reading WS 2',        x: 960, y: 410, group: 'g_read', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.20.51/24' }], gw: '10.60.20.1' },
            { id: 'i_rad', type: 'pc',     name: 'Remote Radiologist',  x: 1000, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.30.50/24' }], gw: '10.60.30.1' }
        ],
        links: [
            { id: 'im1', source: 'i_net', target: 'i_rtr', targetIface: 'w', sourceIface: 'i1' },
            { id: 'im2', source: 'i_net', target: 'i_vpn', targetIface: 'w', sourceIface: 'i2' },
            { id: 'im3', source: 'i_rtr', target: 'i_l3', sourceIface: 'l', targetIface: 'c' },
            { id: 'im4', source: 'i_vpn', target: 'i_l3', sourceIface: 'c', targetIface: 'c' },
            { id: 'im5', source: 'i_l3', target: 'i_msw', sourceIface: 'm', targetIface: 'p1' },
            { id: 'im6', source: 'i_l3', target: 'i_osw', sourceIface: 'o', targetIface: 'p1' },
            { id: 'im7', source: 'i_msw', target: 'i_ct', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'im8', source: 'i_msw', target: 'i_mr', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'im9', source: 'i_msw', target: 'i_us', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'im10', source: 'i_msw', target: 'i_cr', sourceIface: 'p5', targetIface: 'i1' },
            { id: 'im11', source: 'i_msw', target: 'i_pacs', sourceIface: 'p6', targetIface: 'i1' },
            { id: 'im12', source: 'i_msw', target: 'i_prn', sourceIface: 'p7', targetIface: 'i1' },
            // Whole-study retrieval off the archive is the one link worth fibre.
            { id: 'im13', source: 'i_msw', target: 'i_vna', sourceIface: 'p8', medium: 'fiber', targetIface: 'i1' },
            { id: 'im14', source: 'i_osw', target: 'i_ris', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'im15', source: 'i_osw', target: 'i_ws1', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'im16', source: 'i_osw', target: 'i_ws2', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'im17', source: 'i_vpn', target: 'i_rad', sourceIface: 't', medium: 'vpn', targetIface: 'i1' }
        ]
    },
    // One guest network on both floors' APs, OWE so it is encrypted with no
    // password at the desk, on the guest VLAN's subnet. The two APs are on
    // 1/36 and 6/52: clear of each other on both bands.
    hotel: {
        netNames: { '10.70.10.0/24': { name: 'Staff', vlan: 10 }, '10.70.20.0/24': { name: 'Guest', vlan: 20 }, '10.70.30.0/24': { name: 'Rooms', vlan: 30 } },
        wifi: [{ id: 'wf_guest', ssid: 'Hotel Guest', security: 'owe', network: '10.70.20.0/24' }],
        nodes: [
            { id: 'h_net', type: 'cloud', name: 'Internet',        x: 480, y: 40,  interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'h_edge',type: 'edge',  name: 'Hotel Edge GW',   x: 480, y: 150, nat: true, gw: '198.51.100.1', dns: '1.1.1.1', ports: '443',
              interfaces: [{ id: 'w', name: 'wan0', ip: '198.51.100.2/30' }, { id: 'l', name: 'lan', ip: '10.70.0.1/24' }] },
            { id: 'h_l3',  type: 'l3switch', name: 'Core L3',      x: 480, y: 270, gw: '10.70.0.1', ports: '22',
              interfaces: [{ id: 'c', name: 'vlan1', ip: '10.70.0.2/24' }, { id: 's', name: 'vlan10', ip: '10.70.10.1/24' }, { id: 'g', name: 'vlan20', ip: '10.70.20.1/24' }, { id: 'b', name: 'vlan30', ip: '10.70.30.1/24' }] },
            { id: 'h_ssw', type: 'switch', name: 'Staff Switch',   x: 200, y: 390, portCount: 8, interfaces: [] },
            { id: 'h_pms', type: 'server', name: 'PMS Server',     x: 120, y: 510, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.70.10.10/24' }], gw: '10.70.10.1', ports: '443, 1433' },
            { id: 'h_rec', type: 'pc',     name: 'Reception WS',   x: 230, y: 510, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.70.10.50/24' }], gw: '10.70.10.1' },
            { id: 'h_ph',  type: 'voip',   name: 'Front Desk Phone', x: 340, y: 510, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.70.10.60/24' }], gw: '10.70.10.1', ports: '5060' },
            { id: 'h_ap1', type: 'ap',     name: 'Guest AP – Floor 1', x: 480, y: 390, interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ax', bands: [{ band: '2.4', channel: 1, width: 20 }, { band: '5', channel: 36, width: 80 }] } }] },
            { id: 'h_ap2', type: 'ap',     name: 'Guest AP – Floor 2', x: 620, y: 390, interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ax', bands: [{ band: '2.4', channel: 6, width: 20 }, { band: '5', channel: 52, width: 80 }] } }] },
            { id: 'h_gl',  type: 'pc',     name: 'Guest Laptop',   x: 450, y: 520, gw: '10.70.20.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.70.20.101/24', radio: { standard: 'ax' } }] },
            { id: 'h_gp',  type: 'iot',    name: 'Guest Phone',    x: 640, y: 520, gw: '10.70.20.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.70.20.102/24', radio: { standard: 'ac' } }] },
            { id: 'h_bsw', type: 'switch', name: 'Building Switch', x: 820, y: 390, portCount: 16, interfaces: [] },
            { id: 'h_tv',  type: 'iot',    name: 'Room IPTV',      x: 740, y: 510, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.70.30.20/24' }], gw: '10.70.30.1', ports: '554' },
            { id: 'h_lock',type: 'iot',    name: 'Door Lock Hub',  x: 850, y: 510, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.70.30.30/24' }], gw: '10.70.30.1', ports: '1883' },
            { id: 'h_cam', type: 'camera', name: 'Lobby Camera',   x: 960, y: 510, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.70.30.90/24' }], gw: '10.70.30.1', ports: '554' }
        ],
        links: [
            { id: 'ho1', source: 'h_net', target: 'h_edge', targetIface: 'w', sourceIface: 'i1' },
            { id: 'ho2', source: 'h_edge', target: 'h_l3', sourceIface: 'l', targetIface: 'c' },
            { id: 'ho3', source: 'h_l3', target: 'h_ssw', sourceIface: 's', targetIface: 'p1' },
            { id: 'ho4', source: 'h_ssw', target: 'h_pms', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'ho5', source: 'h_ssw', target: 'h_rec', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'ho6', source: 'h_ssw', target: 'h_ph', sourceIface: 'p4', targetIface: 'i1' },
            // Both APs hang off the one guest VLAN interface — the routing-device
            // exemption is what makes that legal rather than a double-booked port.
            { id: 'ho7', source: 'h_l3', target: 'h_ap1', sourceIface: 'g', targetIface: 'p1' },
            { id: 'ho8', source: 'h_l3', target: 'h_ap2', sourceIface: 'g', targetIface: 'p1' },
            { id: 'ho9', source: 'h_ap1', target: 'h_gl', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1', wifi: { signal: -61 } },
            { id: 'ho10', source: 'h_ap2', target: 'h_gp', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1', wifi: { signal: -66 } },
            { id: 'ho11', source: 'h_l3', target: 'h_bsw', sourceIface: 'b', targetIface: 'p1' },
            { id: 'ho12', source: 'h_bsw', target: 'h_tv', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'ho13', source: 'h_bsw', target: 'h_lock', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'ho14', source: 'h_bsw', target: 'h_cam', sourceIface: 'p4', targetIface: 'i1' }
        ]
    },
    // The bridge, the engine room and the crew mess as rooms; the uplink and
    // the firewall sit above them. The crew network is WPA2: the phones the
    // crew bring do not all have WPA3.
    vessel: {
        netNames: { '172.20.10.0/24': { name: 'Navigation', vlan: 10 }, '172.20.20.0/24': { name: 'Engine', vlan: 20 }, '172.20.30.0/24': { name: 'Crew', vlan: 30 } },
        wifi: [{ id: 'wf_crew', ssid: 'Crew', security: 'wpa2', network: '172.20.30.0/24' }],
        groups: [
            { id: 'g_bridge', kind: 'room', name: 'Bridge' },
            { id: 'g_engine', kind: 'room', name: 'Engine room' },
            { id: 'g_mess', kind: 'room', name: 'Crew mess' }
        ],
        nodes: [
            { id: 'v_sat', type: 'cloud',  name: 'VSAT / LEO Uplink', x: 480, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'v_mdm', type: 'router', name: 'Satellite Modem',   x: 480, y: 150, nat: true, gw: '100.64.0.1',
              interfaces: [{ id: 'w', name: 'wan0', ip: '100.64.0.2/30' }, { id: 'l', name: 'lan', ip: '172.20.0.1/24' }] },
            { id: 'v_fw',  type: 'firewall', name: 'Vessel Firewall', x: 480, y: 270, nat: true, gw: '172.20.0.1', dns: '1.1.1.1', ports: '443, 22',
              interfaces: [{ id: 'w', name: 'igb0', ip: '172.20.0.2/24' }, { id: 'n', name: 'igb1', ip: '172.20.10.1/24' }, { id: 'o', name: 'igb2', ip: '172.20.20.1/24' }, { id: 'c', name: 'igb3', ip: '172.20.30.1/24' }] },
            { id: 'v_nsw', group: 'g_bridge', type: 'switch', name: 'Bridge Switch',     x: 220, y: 450, portCount: 8, interfaces: [] },
            { id: 'v_ecd', group: 'g_bridge', type: 'custom', name: 'ECDIS (Charts)',    x: 120, y: 570, interfaces: [{ id: 'i1', name: 'eth0', ip: '172.20.10.20/24' }], gw: '172.20.10.1' },
            { id: 'v_rdr', group: 'g_bridge', type: 'custom', name: 'Radar',             x: 230, y: 570, interfaces: [{ id: 'i1', name: 'eth0', ip: '172.20.10.21/24' }], gw: '172.20.10.1' },
            { id: 'v_ais', group: 'g_bridge', type: 'iot',    name: 'AIS Transponder',   x: 340, y: 570, interfaces: [{ id: 'i1', name: 'eth0', ip: '172.20.10.22/24' }], gw: '172.20.10.1' },
            { id: 'v_osw', group: 'g_engine', type: 'switch', name: 'Engine Room Switch', x: 560, y: 450, portCount: 8, interfaces: [] },
            { id: 'v_scd', group: 'g_engine', type: 'custom', name: 'Engine SCADA',      x: 490, y: 570, interfaces: [{ id: 'i1', name: 'eth0', ip: '172.20.20.10/24' }], gw: '172.20.20.1', ports: '502' },
            { id: 'v_plc', group: 'g_engine', type: 'iot',    name: 'Engine PLC',        x: 600, y: 570, interfaces: [{ id: 'i1', name: 'eth0', ip: '172.20.20.20/24' }], gw: '172.20.20.1', ports: '502' },
            { id: 'v_ap',  group: 'g_mess', type: 'ap',     name: 'Crew Wi-Fi',        x: 820, y: 450, interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ac', bands: [{ band: '2.4', channel: 6, width: 20 }, { band: '5', channel: 40, width: 40 }] } }] },
            { id: 'v_cph', group: 'g_mess', type: 'iot',    name: 'Crew Phone',        x: 820, y: 580, gw: '172.20.30.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '172.20.30.101/24', radio: { standard: 'ac' } }] }
        ],
        links: [
            { id: 've1', source: 'v_sat', target: 'v_mdm', targetIface: 'w', sourceIface: 'i1' },
            { id: 've2', source: 'v_mdm', target: 'v_fw', sourceIface: 'l', targetIface: 'w' },
            { id: 've3', source: 'v_fw', target: 'v_nsw', sourceIface: 'n', targetIface: 'p1' },
            { id: 've4', source: 'v_nsw', target: 'v_ecd', sourceIface: 'p2', targetIface: 'i1' },
            { id: 've5', source: 'v_nsw', target: 'v_rdr', sourceIface: 'p3', targetIface: 'i1' },
            { id: 've6', source: 'v_nsw', target: 'v_ais', sourceIface: 'p4', targetIface: 'i1' },
            { id: 've7', source: 'v_fw', target: 'v_osw', sourceIface: 'o', targetIface: 'p1' },
            { id: 've8', source: 'v_osw', target: 'v_scd', sourceIface: 'p2', targetIface: 'i1' },
            { id: 've9', source: 'v_osw', target: 'v_plc', sourceIface: 'p3', targetIface: 'i1' },
            { id: 've10', source: 'v_fw', target: 'v_ap', sourceIface: 'c', targetIface: 'p1' },
            { id: 've11', source: 'v_ap', target: 'v_cph', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1' }
        ]
    },
    // The handhelds and the forklift on a scanners' SSID with 802.1X
    // (WPA2-Enterprise), the usual for shared devices on a shop floor.
    warehouse: {
        netNames: { '10.80.10.0/24': { name: 'Office', vlan: 10 }, '10.80.20.0/24': { name: 'Scanners', vlan: 20 } },
        wifi: [{ id: 'wf_scan', ssid: 'Scanners', security: 'wpa2-ent', network: '10.80.20.0/24' }],
        nodes: [
            { id: 'wh_net', type: 'cloud',  name: 'Internet',       x: 480, y: 40,  interfaces: [{ id: 'i1', name: 'eth0', ip: '' }] },
            { id: 'wh_rtr', type: 'router', name: 'Site Router',    x: 480, y: 150, nat: true, gw: '203.0.113.9', dns: '1.1.1.1',
              interfaces: [{ id: 'w', name: 'eth0', ip: '203.0.113.10/30' }, { id: 'l', name: 'eth1', ip: '10.80.0.1/24' }] },
            { id: 'wh_l3',  type: 'l3switch', name: 'Core L3',      x: 480, y: 270, gw: '10.80.0.1', ports: '22',
              interfaces: [{ id: 'c', name: 'vlan1', ip: '10.80.0.2/24' }, { id: 'd', name: 'vlan10', ip: '10.80.10.1/24' }, { id: 'r', name: 'vlan20', ip: '10.80.20.1/24' }] },
            { id: 'wh_osw', type: 'switch', name: 'Office Switch',  x: 240, y: 390, portCount: 8, interfaces: [] },
            { id: 'wh_wms', type: 'server', name: 'WMS Server',     x: 130, y: 510, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.80.10.10/24' }], gw: '10.80.10.1', ports: '443, 8080' },
            { id: 'wh_ofc', type: 'pc',     name: 'Office WS',      x: 240, y: 510, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.80.10.50/24' }], gw: '10.80.10.1' },
            { id: 'wh_lp',  type: 'printer',name: 'Label Printer',  x: 350, y: 510, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.80.10.80/24' }], gw: '10.80.10.1', ports: '9100' },
            { id: 'wh_ap1', type: 'ap',     name: 'Aisle AP 1',     x: 600, y: 390, interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ac', bands: [{ band: '2.4', channel: 1, width: 20 }, { band: '5', channel: 36, width: 40 }] } }] },
            { id: 'wh_ap2', type: 'ap',     name: 'Aisle AP 2',     x: 800, y: 390, interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ac', bands: [{ band: '2.4', channel: 11, width: 20 }, { band: '5', channel: 149, width: 40 }] } }] },
            { id: 'wh_h1',  type: 'iot',    name: 'Handheld Scanner 1', x: 540, y: 520, gw: '10.80.20.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.80.20.101/24', radio: { standard: 'ac' } }] },
            { id: 'wh_h2',  type: 'iot',    name: 'Handheld Scanner 2', x: 670, y: 520, gw: '10.80.20.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.80.20.102/24', radio: { standard: 'ac' } }] },
            { id: 'wh_fl',  type: 'iot',    name: 'Forklift Terminal',  x: 810, y: 520, gw: '10.80.20.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.80.20.103/24', radio: { standard: 'n', bands: [{ band: '2.4' }] } }] }
        ],
        links: [
            { id: 'wa1', source: 'wh_net', target: 'wh_rtr', targetIface: 'w', sourceIface: 'i1' },
            { id: 'wa2', source: 'wh_rtr', target: 'wh_l3', sourceIface: 'l', targetIface: 'c' },
            { id: 'wa3', source: 'wh_l3', target: 'wh_osw', sourceIface: 'd', targetIface: 'p1' },
            { id: 'wa4', source: 'wh_osw', target: 'wh_wms', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'wa5', source: 'wh_osw', target: 'wh_ofc', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'wa6', source: 'wh_osw', target: 'wh_lp', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'wa7', source: 'wh_l3', target: 'wh_ap1', sourceIface: 'r', targetIface: 'p1' },
            { id: 'wa8', source: 'wh_l3', target: 'wh_ap2', sourceIface: 'r', targetIface: 'p1' },
            { id: 'wa9', source: 'wh_ap1', target: 'wh_h1', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1' },
            { id: 'wa10', source: 'wh_ap1', target: 'wh_h2', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1' },
            { id: 'wa11', source: 'wh_ap2', target: 'wh_fl', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1' }
        ]
    },
    // Two enclaves that never touch. The unclassified side reaches its own WAN
    // and the classified side reaches its own through an inline Type 1 encryptor;
    // there is deliberately no link, no shared subnet and no shared switch between
    // them. Trace from either side and the other simply is not there — which is the
    // whole point of the drawing.
    military: {
        netNames: { '10.90.10.0/24': { name: 'Command', vlan: 10 }, '10.90.20.0/24': { name: 'Logistics', vlan: 20 }, '10.90.30.0/24': { name: 'Perimeter', vlan: 30 }, '10.91.0.0/24': { name: 'SIPR' } },
        wifi: [{ id: 'wf_motor', ssid: 'Motor Pool', security: 'wpa3-ent', network: '10.90.30.0/24' }],
        nodes: [
            // --- Unclassified enclave -----------------------------------------
            { id: 'm_net',  type: 'cloud', name: 'DISA NIPRNet',       x: 400,  y: 40,  interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.17/30' }] },
            { id: 'm_edge', type: 'edge',  name: 'Base Boundary',      x: 400,  y: 150, nat: true, gw: '203.0.113.17', dns: '1.1.1.1', ports: '443',
              interfaces: [{ id: 'w', name: 'wan0', ip: '203.0.113.18/30' }, { id: 'l', name: 'lan', ip: '10.90.0.1/24' }] },
            { id: 'm_fw',   type: 'firewall', name: 'NIPR Firewall',   x: 400,  y: 270, nat: true, gw: '10.90.0.1', dns: '1.1.1.1', ports: '443, 22',
              interfaces: [{ id: 'w', name: 'igb0', ip: '10.90.0.2/24' }, { id: 'a', name: 'igb1', ip: '10.90.10.1/24' }, { id: 'b', name: 'igb2', ip: '10.90.20.1/24' }, { id: 'c', name: 'igb3', ip: '10.90.30.1/24' }] },
            { id: 'm_hqsw', type: 'switch', name: 'HQ Switch',         x: 140,  y: 390, portCount: 24, interfaces: [] },
            { id: 'm_hq1',  type: 'pc',     name: 'Command WS',        x: 40,   y: 520, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.10.50/24' }], gw: '10.90.10.1' },
            { id: 'm_hq2',  type: 'pc',     name: 'Admin WS',          x: 140,  y: 520, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.10.51/24' }], gw: '10.90.10.1' },
            { id: 'm_c2',   type: 'server', name: 'Ops / C2 Server',   x: 240,  y: 520, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.10.10/24' }], gw: '10.90.10.1', ports: '443, 22' },
            { id: 'm_lgsw', type: 'switch', name: 'Logistics Switch',  x: 400,  y: 390, portCount: 8, interfaces: [] },
            { id: 'm_log',  type: 'server', name: 'Logistics Server',  x: 360,  y: 520, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.20.10/24' }], gw: '10.90.20.1', ports: '443' },
            { id: 'm_prn',  type: 'printer', name: 'Logistics Printer', x: 460, y: 520, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.20.80/24' }], gw: '10.90.20.1', ports: '9100' },
            { id: 'm_scsw', type: 'switch', name: 'Perimeter Switch',  x: 680,  y: 390, portCount: 16, interfaces: [] },
            { id: 'm_gate', type: 'custom', name: 'Gate Access Control', x: 580, y: 520, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.30.20/24' }], gw: '10.90.30.1', ports: '443' },
            { id: 'm_cm1',  type: 'camera', name: 'Perimeter Cam N',   x: 680,  y: 520, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.30.91/24' }], gw: '10.90.30.1', ports: '554' },
            { id: 'm_cm2',  type: 'camera', name: 'Perimeter Cam S',   x: 780,  y: 520, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.30.92/24' }], gw: '10.90.30.1', ports: '554' },
            { id: 'm_ap',   type: 'ap',     name: 'Motor Pool Wi-Fi',  x: 900,  y: 390, interfaces: [{ id: 'w1', name: 'wlan0', ip: '', radio: { standard: 'ax', bands: [{ band: '2.4', channel: 6, width: 20 }, { band: '5', channel: 44, width: 80 }] } }] },
            { id: 'm_hh',   type: 'iot',    name: 'Motor Pool Handheld', x: 900, y: 520, gw: '10.90.30.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.90.30.101/24', radio: { standard: 'ax' } }] },

            // --- Classified enclave: no path to anything above -----------------
            { id: 'm_snet', type: 'cloud', name: 'DISA SIPRNet',       x: 1260, y: 40,  interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.17/30' }] },
            // ct = ciphertext (black) side, pt = plaintext (red) side.
            { id: 'm_tac',  type: 'vpn',   name: 'TACLANE (Type 1 INE)', x: 1260, y: 150, gw: '198.51.100.17', ports: '500, 4500',
              interfaces: [{ id: 'ct', name: 'ct', ip: '198.51.100.18/30' }, { id: 'pt', name: 'pt', ip: '10.91.0.1/24' }] },
            { id: 'm_scif', type: 'switch', name: 'SCIF Switch',       x: 1260, y: 270, portCount: 8, interfaces: [] },
            { id: 'm_sw1',  type: 'pc',     name: 'SIPR WS 1',         x: 1160, y: 400, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.91.0.50/24' }], gw: '10.91.0.1' },
            { id: 'm_sw2',  type: 'pc',     name: 'SIPR WS 2',         x: 1260, y: 400, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.91.0.51/24' }], gw: '10.91.0.1' },
            { id: 'm_ssrv', type: 'server', name: 'Classified Server', x: 1360, y: 400, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.91.0.10/24' }], gw: '10.91.0.1', ports: '445' }
        ],
        links: [
            { id: 'ml1', source: 'm_net', target: 'm_edge', targetIface: 'w', sourceIface: 'i1' },
            { id: 'ml2', source: 'm_edge', target: 'm_fw', sourceIface: 'l', targetIface: 'w' },
            // Building-to-building backbone runs on fibre.
            { id: 'ml3', source: 'm_fw', target: 'm_hqsw', sourceIface: 'a', targetIface: 'p1', medium: 'fiber' },
            { id: 'ml4', source: 'm_hqsw', target: 'm_hq1', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'ml5', source: 'm_hqsw', target: 'm_hq2', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'ml6', source: 'm_hqsw', target: 'm_c2', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'ml7', source: 'm_fw', target: 'm_lgsw', sourceIface: 'b', targetIface: 'p1', medium: 'fiber' },
            { id: 'ml8', source: 'm_lgsw', target: 'm_log', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'ml9', source: 'm_lgsw', target: 'm_prn', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'ml10', source: 'm_fw', target: 'm_scsw', sourceIface: 'c', targetIface: 'p1', medium: 'fiber' },
            { id: 'ml11', source: 'm_scsw', target: 'm_gate', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'ml12', source: 'm_scsw', target: 'm_cm1', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'ml13', source: 'm_scsw', target: 'm_cm2', sourceIface: 'p4', targetIface: 'i1' },
            { id: 'ml14', source: 'm_scsw', target: 'm_ap', sourceIface: 'p5', targetIface: 'p1' },
            { id: 'ml15', source: 'm_ap', target: 'm_hh', medium: 'wireless', sourceIface: 'w1', targetIface: 'i1' },

            { id: 'ml16', source: 'm_snet', target: 'm_tac', targetIface: 'ct', sourceIface: 'i1' },
            { id: 'ml17', source: 'm_tac', target: 'm_scif', sourceIface: 'pt', targetIface: 'p1', medium: 'fiber' },
            { id: 'ml18', source: 'm_scif', target: 'm_sw1', sourceIface: 'p2', targetIface: 'i1' },
            { id: 'ml19', source: 'm_scif', target: 'm_sw2', sourceIface: 'p3', targetIface: 'i1' },
            { id: 'ml20', source: 'm_scif', target: 'm_ssrv', sourceIface: 'p4', targetIface: 'i1' }
        ]
    },
    errors: commonErrorsTemplate(620, 380),
    offlineLean: OFFLINE_LEAN,
    offlineBalanced: OFFLINE_BALANCED,
    offlineExtended: OFFLINE_EXTENDED
};

// Every template above is written in the current document shape — interfaces
// rather than the old `ips` lists, a radio on every AP, every cable bound to
// the port it lands on — so it opens without the v1 -> v2 migration
// (MIGRATIONS, js/model.js) and is stamped as such. tests/suites/schema.js
// fails if one is not: a template that needed migrating would be re-guessed
// on every open, which is the thing the version exists to stop.
//
// They are written as v2 documents, gateway and DNS on each device, and taken
// through the v2 -> v3 step once, here, as the page loads: that step is what
// declares their networks and leaves on each device only what differs from
// its network. It is deterministic (net1, net2… in the order the subnets are
// met), so every visitor gets the same template, and what is handed out is
// already at DOC_VERSION — opening one runs no migration. Rewriting the data
// below by hand into networks would be the same result with more chances to
// get a gateway wrong.
// The groups, racks and hosts below are written as today's document has
// them, so one step must not touch them: the v8 step (rackDepth turned
// round to 'half', Review-Packs/Topo-groups.md "Round 2") drops every
// rackDepth it meets, which here would turn a half-depth device full. It is
// put back by id after the migration.
// A sample may name its networks and give them a VLAN (netNames, by address:
// { '10.5.10.0/24': { name: 'Voice', vlan: 10 } }), put on the networks the
// migration declares, as the Wi-Fi networks' subnets are below. A zone then
// reads "Voice · 10.5.10.0/24 · VLAN 10", which is how a site talks about it.
function nameSampleNetworks(doc, names) {
    (doc.networks || []).forEach((net) => {
        const m = names && names[net.cidr];
        if (!m) return;
        if (m.name) net.name = m.name;
        if (Number.isInteger(m.vlan)) net.vlan = m.vlan;
    });
    delete doc.netNames;
    return doc;
}
// ---- The simple samples ----
// Every sample but the Full Showcase has two versions. The full one (above)
// shows what Topo can hold: groups, racks, Wi-Fi, VLANs, cable facts, dates.
// The simple one shows how easy it is to read one: the same kind of site,
// drawn the way its owner would explain it. The internet and the ISP, one
// box at the edge (a router, or a firewall where the site would have one),
// and a switch per part of the site (the tills, the office, the cameras),
// each part its own named subnet, with plain names. One or two providers
// say who to call. No groups, racks, Wi-Fi, VLANs or dates: those are the
// full version's. Smart Home is the one with a single subnet, as a home is.
// Each opens with no finding at all, not even an info note, but the simple
// Common Errors, which keeps two easy faults: two devices on one address and
// one with a gateway nobody has.
//
// Built here from a short description rather than written out, so every one
// is laid out and addressed the same way: the parts side by side under the
// edge, each part's devices in rows of three under its switch, addresses
// from .10 up, the edge at .1. Written as v2 documents like the samples
// above, gateway and DNS on each device, so the migration below declares the
// subnets; the providers are laid on after it (applySampleExtras). The
// Templates tab's cards open either version (renderLibrary, js/app.js); a
// simple one's key is the full one's with SIMPLE_SUFFIX.
const SIMPLE_SUFFIX = '_simple';
// parts: [name, first three octets, [[type, name, provider?], ...]];
// provider: 'isp' is the internet line's, 'pv' the second provider's.
const SIMPLE_SAMPLES = {
    house: { edge: ['router', 'Home Router'], isp: 'Fibra Norte', parts: [
        ['Home', '192.168.1', [['pc', 'Laptop'], ['iot', 'Phone'], ['printer', 'Printer'], ['iot', 'Smart TV']]]] },
    imaging: { edge: ['router', 'Clinic Gateway'], isp: 'Salud Conecta', pv: ['MedImagen Service', 'vendor'], parts: [
        ['Modalities', '10.60.10', [['dicom', 'CT Scanner', 'pv'], ['dicom', 'MRI', 'pv'], ['dicom', 'Ultrasound', 'pv']]],
        ['Reading', '10.60.20', [['server', 'PACS'], ['pc', 'Reading Station 1'], ['pc', 'Reading Station 2'], ['printer', 'Film Printer']]]] },
    retail: { edge: ['router', 'Store Router'], isp: 'Fibra Norte', pv: ['Vigilancia Total', 'security'], parts: [
        ['Tills', '10.5.10', [['pc', 'Register 1'], ['pc', 'Register 2'], ['printer', 'Receipt Printer']]],
        ['Office', '10.5.20', [['pc', 'Back Office PC'], ['printer', 'Office Printer']]],
        ['Cameras', '10.5.30', [['server', 'NVR', 'pv'], ['camera', 'Door Camera', 'pv'], ['camera', 'Aisle Camera', 'pv']]]] },
    callcenter: { edge: ['router', 'Office Gateway'], isp: 'Metro Fibra', pv: ['VozClara', 'phone'], parts: [
        ['Voice', '10.5.10', [['custom', 'Phone System', 'pv'], ['voip', 'Agent Phone 1'], ['voip', 'Agent Phone 2'], ['voip', 'Agent Phone 3']]],
        ['Desks', '10.5.20', [['pc', 'Agent PC 1'], ['pc', 'Agent PC 2'], ['pc', 'Agent PC 3'], ['pc', 'Supervisor PC'], ['printer', 'Printer']]]] },
    datacenter: { edge: ['firewall', 'Firewall'], isp: 'Backbone Uno', pv: ['Almacena Systems', 'vendor'], parts: [
        ['Web', '10.10.10', [['server', 'Web Server 1'], ['server', 'Web Server 2']]],
        ['Apps', '10.10.20', [['server', 'App Server'], ['server', 'Mail Server']]],
        ['Data', '10.10.30', [['server', 'Database'], ['server', 'Backup NAS', 'pv']]]] },
    errors: { edge: ['router', 'Office Router'], isp: 'Fibra Norte', faults: true, parts: [
        ['Office', '192.168.9', [['pc', 'Reception PC'], ['pc', 'Office PC'], ['printer', 'Printer'], ['pc', 'Laptop']]]] },
    hospital: { edge: ['firewall', 'Hospital Firewall'], isp: 'Salud Conecta', pv: ['MedImagen Service', 'vendor'], parts: [
        ['Admin', '10.10.10', [['server', 'Records Server'], ['pc', 'Admin PC'], ['printer', 'Printer']]],
        ['Wards', '10.10.20', [['pc', 'Nurse Station 1'], ['pc', 'Nurse Station 2'], ['iot', 'Vitals Monitor'], ['iot', 'Infusion Pump']]],
        ['Imaging', '10.10.30', [['server', 'PACS', 'pv'], ['dicom', 'X-ray', 'pv']]]] },
    bank: { edge: ['firewall', 'Branch Firewall'], isp: 'Red Bancaria Telecom', pv: ['Cajeros del Centro', 'vendor'], parts: [
        ['Staff', '10.50.10', [['pc', 'Teller 1'], ['pc', 'Teller 2'], ['pc', 'Manager PC'], ['printer', 'Printer']]],
        ['ATMs', '10.50.20', [['custom', 'Lobby ATM', 'pv'], ['custom', 'Drive-Thru ATM', 'pv']]]] },
    campus: { edge: ['router', 'Campus Router'], isp: 'Metro Fibra', pv: ['Andes IT Services', 'it'], parts: [
        ['IT', '10.0.1', [['server', 'Domain Controller', 'pv'], ['server', 'File Server', 'pv'], ['pc', 'Admin PC']]],
        ['HR', '10.0.2', [['pc', 'HR PC 1'], ['pc', 'HR PC 2'], ['printer', 'HR Printer']]],
        ['Visitors', '172.20.0', [['pc', 'Visitor Kiosk']]]] },
    hotel: { edge: ['router', 'Hotel Router'], isp: 'Costa Net', pv: ['HuéspedSoft', 'vendor'], parts: [
        ['Front desk', '10.70.10', [['pc', 'Reception PC'], ['server', 'Booking Server', 'pv'], ['voip', 'Desk Phone'], ['pc', 'Back Office PC']]],
        ['Rooms', '10.70.20', [['iot', 'Room TV 101'], ['iot', 'Room TV 102'], ['iot', 'Door Lock Hub'], ['camera', 'Lobby Camera']]]] },
    warehouse: { edge: ['router', 'Site Router'], isp: 'Metro Fibra', pv: ['Bodega Software', 'vendor'], parts: [
        ['Office', '10.80.10', [['server', 'Stock Server', 'pv'], ['pc', 'Office PC'], ['printer', 'Label Printer']]],
        ['Floor', '10.80.20', [['iot', 'Scanner 1', 'pv'], ['iot', 'Scanner 2', 'pv'], ['iot', 'Forklift Terminal'], ['camera', 'Dock Camera']]]] },
    factory: { edge: ['firewall', 'Plant Firewall'], isp: 'Metro Fibra', pv: ['Automata Integradores', 'vendor'], parts: [
        ['Office', '10.20.10', [['pc', 'Engineering PC'], ['printer', 'Office Printer']]],
        ['Plant floor', '10.20.20', [['server', 'SCADA', 'pv'], ['pc', 'Operator PC'], ['iot', 'PLC 1', 'pv'], ['iot', 'PLC 2', 'pv'], ['camera', 'QA Camera']]]] },
    studio: { edge: ['router', 'Studio Router'], isp: 'Backbone Uno', pv: ['Almacena Systems', 'vendor'], parts: [
        ['Edit suite', '10.40.10', [['server', 'NAS', 'pv'], ['pc', 'Edit PC 1'], ['pc', 'Edit PC 2'], ['pc', 'Edit PC 3']]],
        ['Studio floor', '10.40.20', [['camera', 'Studio Cam A'], ['camera', 'Studio Cam B'], ['pc', 'Streaming PC']]]] },
    military: { edge: ['firewall', 'Base Firewall'], isp: 'Base Telecom', pv: ['Seguridad Perimetral', 'security'], parts: [
        ['Offices', '10.90.10', [['server', 'Mail Server'], ['pc', 'Duty PC'], ['pc', 'Ops PC'], ['printer', 'Printer']]],
        ['Gate', '10.90.20', [['camera', 'Gate Camera', 'pv'], ['custom', 'Access Control', 'pv'], ['pc', 'Guard PC']]]] },
    vessel: { edge: ['router', 'Satellite Router'], isp: 'Mar Satelital', pv: ['Puerto Electrónica Naval', 'vendor'], parts: [
        ['Bridge', '172.20.10', [['pc', 'Bridge PC', 'pv'], ['iot', 'Radar Display', 'pv'], ['iot', 'Chart Plotter', 'pv']]],
        ['Engine room', '172.20.20', [['iot', 'Engine Monitor'], ['pc', 'Engine PC']]],
        ['Crew', '172.20.30', [['pc', 'Crew PC'], ['voip', 'Crew Phone']]]] },
    offlineLean: { edge: ['router', 'Router'], isp: 'Fibra Norte', parts: [
        ['Home', '192.168.88', [['server', 'Mini PC'], ['pc', 'Laptop'], ['iot', 'Tablet']]]] },
    offlineBalanced: { edge: ['router', 'Router'], isp: 'Fibra Norte', parts: [
        ['Home', '192.168.88', [['server', 'Mini PC'], ['server', 'NAS'], ['pc', 'Laptop'], ['iot', 'Tablet']]],
        ['Workshop', '192.168.89', [['pc', 'Workshop PC'], ['printer', 'Printer']]]] },
    offlineExtended: { edge: ['router', 'Router'], isp: 'Fibra Norte', parts: [
        ['Home', '192.168.88', [['server', 'Mini PC'], ['server', 'NAS'], ['server', 'GPU PC'], ['pc', 'Laptop']]],
        ['Workshop', '192.168.89', [['pc', 'Workshop PC'], ['printer', 'Printer'], ['iot', 'Tablet']]]] }
};
const SIMPLE_ROW = 3, SIMPLE_DX = 150, SIMPLE_DY = 130;
function simpleSample(spec) {
    const dns = '1.1.1.1';
    const widths = spec.parts.map(([, , devs]) => Math.max(2, Math.min(SIMPLE_ROW, devs.length)) * SIMPLE_DX + 60);
    const total = widths.reduce((a, b) => a + b, 0);
    const nodes = [
        { id: 's_net', type: 'cloud', name: 'Internet', x: 0, y: 40, interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.1/30' }] },
        { id: 's_rtr', type: spec.edge[0], name: spec.edge[1], x: 0, y: 170, gw: '203.0.113.1', dns,
          interfaces: [{ id: 'i0', name: 'wan', ip: '203.0.113.2/30' }].concat(spec.parts.map(([, net], k) => ({ id: `i${k + 1}`, name: spec.parts.length > 1 ? `lan${k + 1}` : 'lan', ip: `${net}.1/24` }))) }
    ];
    const links = [{ id: 's_l0', source: 's_net', target: 's_rtr', sourceIface: 'i1', targetIface: 'i0' }];
    const netNames = {};
    let left = -total / 2;
    spec.parts.forEach(([name, net, devs], k) => {
        netNames[`${net}.0/24`] = { name };
        const mid = left + widths[k] / 2;
        const sw = `s_sw${k + 1}`;
        nodes.push({ id: sw, type: 'switch', name: spec.parts.length > 1 ? `${name} Switch` : 'Switch', x: mid, y: 310, portCount: 8, interfaces: [] });
        links.push({ id: `s_u${k + 1}`, source: 's_rtr', target: sw, sourceIface: `i${k + 1}`, targetIface: 'p1' });
        const cols = Math.min(SIMPLE_ROW, devs.length);
        devs.forEach(([type, dname, pv], i) => {
            const id = `s_${k + 1}_${i + 1}`;
            const row = Math.floor(i / SIMPLE_ROW), col = i % SIMPLE_ROW;
            const inRow = Math.min(cols, devs.length - row * SIMPLE_ROW);
            // The simple Common Errors: the second device on the first one's
            // address, the third with a gateway nobody has.
            const host = spec.faults && i === 1 ? 10 : 10 + i;
            nodes.push({ id, type, name: dname, x: mid + (col - (inRow - 1) / 2) * SIMPLE_DX, y: 460 + row * SIMPLE_DY,
                gw: spec.faults && i === 2 ? `${net}.254` : `${net}.1`, dns,
                interfaces: [{ id: 'i1', name: 'eth0', ip: `${net}.${host}/24` }], _pv: pv });
            links.push({ id: `s_l${k + 1}_${i + 1}`, source: sw, target: id, sourceIface: `p${i + 2}`, targetIface: 'i1' });
        });
        left += widths[k];
    });
    nodes.forEach((n) => { n.x = Math.round(n.x + total / 2 + 60); });
    return { netNames, nodes, links };
}
// Who answers for what in a simple sample: the ISP for the internet line,
// and the second provider for the devices marked for it.
function simpleSampleExtras(spec, doc) {
    const providers = [{ id: 'pv_isp', name: spec.isp, service: 'internet' }];
    const nodes = { s_net: { providers: ['pv_isp'] } };
    if (spec.pv) providers.push({ id: 'pv_2', name: spec.pv[0], service: spec.pv[1] });
    spec.parts.forEach(([, , devs], k) => devs.forEach(([, , pv], i) => { if (pv === 'pv') nodes[`s_${k + 1}_${i + 1}`] = { providers: ['pv_2'] }; }));
    return { providers, nodes, links: [['s_net', 's_rtr', 'pv_isp']] };
}
Object.keys(SIMPLE_SAMPLES).forEach((key) => {
    const doc = simpleSample(SIMPLE_SAMPLES[key]);
    doc.nodes.forEach((n) => { delete n._pv; });
    templatesData[key + SIMPLE_SUFFIX] = doc;
});

Object.keys(templatesData).forEach((key) => {
    const half = new Set((templatesData[key].nodes || []).filter((n) => n.rackDepth === 'half').map((n) => n.id));
    const names = templatesData[key].netNames;
    const doc = nameSampleNetworks(migrateDoc({ ...templatesData[key], v: 2 }).doc, names);
    if (half.size) doc.nodes.forEach((n) => { if (half.has(n.id)) n.rackDepth = 'half'; });
    // A sample's Wi-Fi network names its subnet by address: the networks are
    // only declared (and given their ids) by the migration above.
    (doc.wifi || []).forEach((w) => {
        const net = (doc.networks || []).find((x) => x.cidr === w.network);
        if (net) w.network = net.id;
    });
    templatesData[key] = doc;
});

// ---- Who answers for what, and the dates (js/model.js "Providers", "Age
// and upkeep") ----
// The samples a visitor opens should show the register filled in, not just
// the addressing: who provides the line and the support, the vendor under
// contract, when the boxes went in and when they were last serviced. Every
// company here is made up (example.* addresses, 555 numbers). Laid over the
// migrated documents by id, so the samples above keep their own shape.
//
// The dates are chosen so a sample opens clean for years: nothing was put in
// service long enough ago to be past its expected life before 2029, and
// every interval falls due after that, so the checks' findings are what the
// sample was written to show, not what the calendar did to it. The offline
// tiers, the military base and Common Errors are left as they are: their
// findings are part of what they teach.
const SAMPLE_EXTRAS = {
    house: {
        providers: [
            { id: 'pv_isp', name: 'Fibra Norte', service: 'internet', phone: '+52 55 5555 0101', email: 'soporte@fibranorte.example', account: 'FN-2219-4471', hours: '24/7 by phone', notes: 'The router is theirs: they swap it if it fails.' },
            { id: 'pv_sec', name: 'Casa Segura', service: 'security', contact: 'Rosa Medina', phone: '+52 55 5555 0144', hours: 'Mon–Sat 8–20' }
        ],
        nodes: {
            h1: { providers: ['pv_isp'] },
            h2: { providers: ['pv_isp'], serial: 'FN-RT-88213', inService: '2024-05' },
            h3: { inService: '2023-11' },
            hp1: { inService: '2024' },
            h5: { inService: '2024-12' },
            h6: { providers: ['pv_sec'], inService: '2025-02', serviced: '2026-02', serviceEvery: 36 }
        },
        links: [['h1', 'h2', 'pv_isp']]
    },
    bank: {
        providers: [
            { id: 'pv_wan', name: 'Red Bancaria Telecom', service: 'internet', phone: '+52 55 5555 0200', email: 'noc@redbancaria.example', account: 'RBT-MPLS-0457', hours: '24/7 NOC · 4 h restore' },
            { id: 'pv_msp', name: 'Andes IT Services', service: 'it', contact: 'Jorge Salas', phone: '+52 55 5555 0233', email: 'mesa@andesit.example', account: 'Contract AIT-2025-118', hours: 'Mon–Fri 8–19 · on-site next business day' },
            { id: 'pv_atm', name: 'Cajeros del Centro', service: 'vendor', phone: '+52 55 5555 0277', email: 'servicio@cajeros.example', account: 'Maintenance 7731', hours: '24/7 · 4 h on-site', notes: 'Cash and card faults go to them, not to IT.' }
        ],
        nodes: {
            b1: { providers: ['pv_wan'] },
            b2: { providers: ['pv_wan', 'pv_msp'], serial: 'FG-60F-7X21', assetTag: 'BK-0001', inService: '2024-02', serviced: '2026-02', serviceEvery: 36 },
            b3: { providers: ['pv_msp'], assetTag: 'BK-0002', inService: '2024-02' },
            b4: { providers: ['pv_msp'], inService: '2024-03' },
            b8: { providers: ['pv_msp'], inService: '2024-03' },
            b5: { inService: '2025-01' },
            b6: { inService: '2025-01' },
            b9: { providers: ['pv_atm'], serial: 'ATM-44-1902', inService: '2023-06', serviced: '2026-04', serviceEvery: 36 },
            b10: { providers: ['pv_atm'], serial: 'ATM-44-1977', inService: '2023-06', serviced: '2026-04', serviceEvery: 36 },
            b11: { providers: ['pv_msp'], inService: '2024-02' }
        },
        links: [['b1', 'b2', 'pv_wan']]
    },
    datacenter: {
        providers: [
            { id: 'pv_bb', name: 'Backbone Uno', service: 'internet', phone: '+1 555 0100 200', email: 'noc@backbone-uno.example', account: 'Circuit BU-10G-3381', hours: '24/7 NOC · SLA 99.95%' },
            { id: 'pv_colo', name: 'ColoSpace Norte', service: 'cloud', contact: 'Remote hands desk', phone: '+1 555 0100 260', email: 'hands@colospace.example', account: 'Cage 14 · contract CS-0912', hours: '24/7 remote hands' },
            { id: 'pv_stor', name: 'Almacena Systems', service: 'vendor', phone: '+1 555 0100 290', email: 'support@almacena.example', account: 'Support SR-55120', hours: 'Next business day parts' }
        ],
        groups: { g_hall: { providers: ['pv_colo'] } },
        nodes: {
            d1: { providers: ['pv_bb'] },
            d2: { inService: '2024-09', serviced: '2026-03', serviceEvery: 36 },
            d3: { serial: 'PA-3410-55X1', inService: '2024-09', serviced: '2026-03', serviceEvery: 36 },
            d9: { inService: '2024-06' },
            d10: { inService: '2024-06' },
            d13: { inService: '2024-06', serviced: '2026-05', serviceEvery: 36 },
            d14: { inService: '2024-06', serviced: '2026-05', serviceEvery: 36 },
            d15: { providers: ['pv_stor'], serial: 'ALM-N8-00731', inService: '2025-01', serviced: '2026-07', serviceEvery: 36 }
        },
        links: [['d1', 'd2', 'pv_bb']]
    },
    hospital: {
        add: [
            { on: 'hp4', node: { id: 'hp12', type: 'pc', name: 'Admin PC', x: 250, y: 560, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.10.10.51/24' }], inService: '2025-01' } },
            { on: 'hp8', node: { id: 'hp13', type: 'pc', name: 'Nurse Station 2', x: 450, y: 560, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.100.50/24' }], inService: '2025-01' } },
            { on: 'hp8', node: { id: 'hp14', type: 'iot', name: 'Infusion Pump', x: 550, y: 560, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.100.60/24' }], inService: '2024-11', serviced: '2026-05', serviceEvery: 36 } },
            { on: 'hp8', node: { id: 'hp15', type: 'dicom', name: 'X-ray', x: 650, y: 560, interfaces: [{ id: 'i1', name: 'eth0', ip: '192.168.100.12/24' }], providers: ['pv_med'], serial: 'DX-500-3391', inService: '2023-07', serviced: '2026-07', serviceEvery: 36 } }
        ],
        providers: [
            { id: 'pv_isp', name: 'Salud Conecta', service: 'internet', phone: '+52 81 5555 0300', email: 'soporte@saludconecta.example', account: 'SC-HOSP-0071', hours: '24/7 · 2 h restore' },
            { id: 'pv_it', name: 'Clínica IT', service: 'it', contact: 'Mesa de ayuda', phone: '+52 81 5555 0333', email: 'ayuda@clinicait.example', hours: '24/7 on call' },
            { id: 'pv_med', name: 'MedImagen Service', service: 'vendor', contact: 'Ing. Paula Ríos', phone: '+52 81 5555 0377', email: 'servicio@medimagen.example', account: 'Service contract MI-2024-33', hours: '24/7 · 6 h on-site', notes: 'Only their engineers touch the scanner and the archive.' }
        ],
        nodes: {
            hp1: { providers: ['pv_isp'] },
            hp2: { providers: ['pv_isp', 'pv_it'], inService: '2024-04', serviced: '2026-04', serviceEvery: 36 },
            hp3: { providers: ['pv_it'], inService: '2024-04' },
            // The EHR's HL7 listener: a connect only, nothing is sent.
            hp5: { providers: ['pv_it'], assetTag: 'HSP-0105', inService: '2024-08', serviced: '2026-08', serviceEvery: 36,
                outage: 'record', checks: [{ id: 'ck_ehr_mllp', proto: 'mllp' }] },
            hp9: { providers: ['pv_med'], serial: 'PX-7781-A', inService: '2022-03', serviced: '2026-03', serviceEvery: 36,
                outage: 'record', checks: [{ id: 'ck_pacs_dicom', proto: 'dicom', calledAe: 'PACS_ARCHIVE', callingAe: 'TOPO' }] },
            hp10: { providers: ['pv_med'], serial: 'MR-1.5T-20811', inService: '2021-10', serviced: '2026-06', serviceEvery: 36,
                outage: 'record', checks: [{ id: 'ck_mri_dicom', proto: 'dicom', calledAe: 'MRI', callingAe: 'TOPO' }] }
        },
        links: [['hp1', 'hp2', 'pv_isp']]
    },
    campus: {
        add: [
            { on: 'c4', node: { id: 'c11', type: 'server', name: 'File Server', x: 200, y: 680, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.1.20/24' }], group: 'g_main', inService: '2024-07', serviced: '2026-07', serviceEvery: 36 } },
            { on: 'c7', node: { id: 'c12', type: 'pc', name: 'HR Desktop 2', x: 420, y: 680, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.2.51/24' }], group: 'g_hr', inService: '2025-03' } },
            { on: 'c7', node: { id: 'c13', type: 'printer', name: 'HR Printer', x: 540, y: 680, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.2.80/24' }], group: 'g_hr', inService: '2024-08' } }
        ],
        providers: [
            { id: 'pv_isp', name: 'Metro Fibra', service: 'internet', phone: '+52 33 5555 0400', email: 'empresas@metrofibra.example', account: 'MF-CORP-2290', hours: '24/7' },
            { id: 'pv_it', name: 'Andes IT Services', service: 'it', contact: 'Jorge Salas', phone: '+52 55 5555 0233', email: 'mesa@andesit.example', hours: 'Mon–Fri 8–19' }
        ],
        groups: { g_main: { providers: ['pv_it'] }, g_hr: { providers: ['pv_it'] }, g_vis: { providers: ['pv_it'] } },
        nodes: {
            c1: { providers: ['pv_isp'] },
            c2: { inService: '2024-07', serviced: '2026-07', serviceEvery: 36 },
            c5: { inService: '2024-07', serviced: '2026-07', serviceEvery: 36 }
        },
        links: [['c1', 'c2', 'pv_isp']]
    },
    retail: {
        providers: [
            { id: 'pv_isp', name: 'Fibra Norte', service: 'internet', phone: '+52 55 5555 0101', email: 'negocios@fibranorte.example', account: 'FN-BIZ-7702', hours: '24/7' },
            { id: 'pv_pos', name: 'CobraFácil POS', service: 'vendor', phone: '+52 55 5555 0511', email: 'soporte@cobrafacil.example', account: 'Store 118', hours: 'Every day 7–23', notes: 'Tills and the receipt printer: call them before IT.' },
            { id: 'pv_sec', name: 'Vigilancia Total', service: 'security', contact: 'Central de monitoreo', phone: '+52 55 5555 0555', hours: '24/7 monitoring' }
        ],
        nodes: {
            r1: { providers: ['pv_isp'] },
            r5: { providers: ['pv_pos'], assetTag: 'POS-01', inService: '2025-03' },
            r6: { providers: ['pv_pos'], assetTag: 'POS-02', inService: '2025-03' },
            // The receipt printer's raw print port, and the NVR's web page.
            r7: { providers: ['pv_pos'], inService: '2025-03', outage: 'record', checks: [{ id: 'ck_rcpt_tcp', proto: 'tcp', port: 9100 }] },
            r8: { providers: ['pv_sec'], inService: '2024-10' },
            r9: { providers: ['pv_sec'], serial: 'NVR-16-4410', inService: '2024-10', serviced: '2026-04', serviceEvery: 36,
                outage: 'record', checks: [{ id: 'ck_nvr_https', proto: 'https' }] },
            r10: { providers: ['pv_sec'], inService: '2024-10' },
            r11: { providers: ['pv_sec'], inService: '2024-10' }
        },
        links: [['r1', 'r2', 'pv_isp']]
    },
    imaging: {
        providers: [
            { id: 'pv_isp', name: 'Salud Conecta', service: 'internet', phone: '+52 81 5555 0300', email: 'soporte@saludconecta.example', account: 'SC-IMG-0144', hours: '24/7' },
            { id: 'pv_mod', name: 'MedImagen Service', service: 'vendor', contact: 'Ing. Paula Ríos', phone: '+52 81 5555 0377', email: 'servicio@medimagen.example', account: 'Service contract MI-2024-51', hours: '24/7 · 6 h on-site' },
            { id: 'pv_it', name: 'Clínica IT', service: 'it', phone: '+52 81 5555 0333', email: 'ayuda@clinicait.example', hours: 'Mon–Sat 7–21' },
            { id: 'pv_tele', name: 'TeleRad Lectura', service: 'other', contact: 'Reading coordinator', phone: '+52 81 5555 0399', email: 'coordinacion@telerad.example', hours: 'Reads 24/7', notes: 'The remote radiologist and the VPN to them.' }
        ],
        groups: { g_ctmr: { providers: ['pv_mod'] }, g_usxr: { providers: ['pv_mod'] }, g_srv: { providers: ['pv_it'] } },
        nodes: {
            i_net: { providers: ['pv_isp'] },
            i_vpn: { providers: ['pv_tele'] },
            i_rad: { providers: ['pv_tele'] },
            i_ct: { serial: 'CT-128-50731', inService: '2022-05', serviced: '2026-05', serviceEvery: 36,
                outage: 'record', checks: [{ id: 'ck_ct_dicom', proto: 'dicom', calledAe: 'CT128', callingAe: 'TOPO' }] },
            i_mr: { serial: 'MR-3T-11902', inService: '2021-11', serviced: '2026-06', serviceEvery: 36 },
            i_us: { inService: '2024-01', serviced: '2026-01', serviceEvery: 36 },
            i_cr: { inService: '2023-08', serviced: '2026-02', serviceEvery: 36 },
            // The PACS: DICOM C-ECHO, and its web viewer on 443.
            i_pacs: { inService: '2024-03', serviced: '2026-03', serviceEvery: 36,
                outage: 'record', checks: [{ id: 'ck_pacs_dicom', proto: 'dicom', calledAe: 'PACS', callingAe: 'TOPO' }, { id: 'ck_pacs_web', proto: 'https' }] },
            i_vna: { inService: '2024-03' }
        },
        links: [['i_net', 'i_rtr', 'pv_isp']]
    },
    hotel: {
        providers: [
            { id: 'pv_isp', name: 'Costa Net', service: 'internet', phone: '+52 998 555 0600', email: 'hoteles@costanet.example', account: 'CN-HTL-3390', hours: '24/7' },
            { id: 'pv_pms', name: 'HuéspedSoft', service: 'vendor', phone: '+52 998 555 0644', email: 'soporte@huespedsoft.example', account: 'Licence HS-8812', hours: '24/7 hotline' },
            { id: 'pv_lock', name: 'Cerraduras Pro', service: 'security', phone: '+52 998 555 0677', hours: 'Every day 8–22' }
        ],
        nodes: {
            h_net: { providers: ['pv_isp'] },
            h_pms: { providers: ['pv_pms'], inService: '2024-11', serviced: '2026-05', serviceEvery: 36 },
            h_lock: { providers: ['pv_lock'], inService: '2024-06' },
            h_cam: { providers: ['pv_lock'], inService: '2024-06' }
        }
    },
    warehouse: {
        providers: [
            { id: 'pv_isp', name: 'Metro Fibra', service: 'internet', phone: '+52 33 5555 0400', account: 'MF-IND-5521', hours: '24/7' },
            { id: 'pv_wms', name: 'Bodega Software', service: 'vendor', phone: '+52 33 5555 0711', email: 'soporte@bodegasoft.example', account: 'Contract BS-221', hours: 'Mon–Sat 6–22', notes: 'The WMS and the handheld scanners.' }
        ],
        nodes: {
            wh_net: { providers: ['pv_isp'] },
            wh_wms: { providers: ['pv_wms'], inService: '2024-08', serviced: '2026-08', serviceEvery: 36 },
            wh_h1: { providers: ['pv_wms'], inService: '2025-04' },
            wh_h2: { providers: ['pv_wms'], inService: '2025-04' }
        }
    },
    callcenter: {
        providers: [
            { id: 'pv_isp', name: 'Metro Fibra', service: 'internet', phone: '+52 33 5555 0400', email: 'empresas@metrofibra.example', account: 'MF-CC-1180', hours: '24/7' },
            { id: 'pv_voip', name: 'VozClara', service: 'phone', contact: 'Trunk support', phone: '+1 555 0100 330', email: 'support@vozclara.example', account: 'SIP trunk VC-5520', hours: '24/7 · 1 h response', notes: 'Calls not connecting: them first, then the PBX.' },
            { id: 'pv_it', name: 'Andes IT Services', service: 'it', contact: 'Jorge Salas', phone: '+52 55 5555 0233', email: 'mesa@andesit.example', hours: 'Mon–Fri 8–19' }
        ],
        groups: { g_cc: { providers: ['pv_it'] } },
        nodes: {
            c1: { providers: ['pv_isp'] },
            c10: { providers: ['pv_voip'], serial: 'PBX-200-7761', inService: '2024-04', serviced: '2026-04', serviceEvery: 36 },
            c14: { inService: '2024-04', serviced: '2026-04', serviceEvery: 36 },
            c3: { serial: 'UTM-60-2290', inService: '2024-04' },
            c11: { inService: '2025-02' }, c12: { inService: '2025-02' }, c13: { inService: '2025-02' }
        },
        links: [['c1', 'c2', 'pv_isp']]
    },
    factory: {
        add: [
            { on: 'f5', node: { id: 'f9', type: 'iot', name: 'PLC Controller 2', x: 450, y: 570, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.20.52/24' }], providers: ['pv_ot'], serial: 'PLC-1500-8813', inService: '2023-09' } },
            { on: 'f5', node: { id: 'f10', type: 'pc', name: 'Operator HMI', x: 550, y: 570, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.20.60/24' }], inService: '2024-02' } },
            { on: 'f5', node: { id: 'f11', type: 'pc', name: 'Maintenance Laptop', x: 650, y: 570, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.20.61/24' }], inService: '2025-05' } }
        ],
        providers: [
            { id: 'pv_isp', name: 'Metro Fibra', service: 'internet', phone: '+52 33 5555 0400', account: 'MF-IND-3302', hours: '24/7' },
            { id: 'pv_ot', name: 'Automata Integradores', service: 'vendor', contact: 'Ing. Luis Pardo', phone: '+52 33 5555 0820', email: 'soporte@automata.example', account: 'Contract AUT-77', hours: 'Every day 6–22 · 8 h on-site', notes: 'PLCs, the robot and SCADA: OT changes go through them.' }
        ],
        nodes: {
            f1: { providers: ['pv_isp'] },
            f4: { providers: ['pv_ot'], inService: '2023-09', serviced: '2026-03', serviceEvery: 36 },
            f6: { providers: ['pv_ot'], serial: 'PLC-1500-8812', inService: '2023-09' },
            f7: { providers: ['pv_ot'], serial: 'ARM-6-0042', inService: '2024-01', serviced: '2026-01', serviceEvery: 36 },
            f2: { inService: '2024-05', serviced: '2026-05', serviceEvery: 36 }
        },
        links: [['f1', 'f2', 'pv_isp']]
    },
    studio: {
        add: [
            { on: 's3', node: { id: 's10', type: 'pc', name: 'Edit Bay 3', x: 350, y: 470, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.52/24' }], inService: '2025-01' } },
            { on: 's3', node: { id: 's11', type: 'pc', name: 'Streaming PC', x: 450, y: 470, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.60/24' }], inService: '2025-04' } }
        ],
        providers: [
            { id: 'pv_isp', name: 'Backbone Uno', service: 'internet', phone: '+1 555 0100 200', account: 'BU-MEDIA-0310', hours: '24/7' },
            { id: 'pv_stor', name: 'Almacena Systems', service: 'vendor', phone: '+1 555 0100 290', email: 'support@almacena.example', account: 'Support SR-60881', hours: 'Next business day parts' }
        ],
        nodes: {
            s1: { providers: ['pv_isp'] },
            s4: { providers: ['pv_stor'], serial: 'ALM-N12-01190', inService: '2024-10', serviced: '2026-04', serviceEvery: 36 },
            s6: { inService: '2025-01' }, s7: { inService: '2025-01' }
        },
        links: [['s1', 's2', 'pv_isp']]
    },
    vessel: {
        providers: [
            { id: 'pv_sat', name: 'Mar Satelital', service: 'internet', contact: 'Network operations', phone: '+1 555 0100 900', email: 'noc@marsatelital.example', account: 'VSAT plan MS-OCEAN-14', hours: '24/7 NOC' },
            { id: 'pv_marine', name: 'Puerto Electrónica Naval', service: 'vendor', phone: '+52 229 555 0950', hours: 'In port: next day', notes: 'Bridge and engine-room electronics.' }
        ],
        groups: { g_bridge: { providers: ['pv_marine'] }, g_engine: { providers: ['pv_marine'] } },
        nodes: {
            v_sat: { providers: ['pv_sat'] },
            v_mdm: { providers: ['pv_sat'], serial: 'SAT-MDM-30117', inService: '2024-06' },
            v_fw: { inService: '2024-06', serviced: '2026-06', serviceEvery: 36 }
        },
        links: [['v_sat', 'v_mdm', 'pv_sat']]
    },
    // The lab's watched addresses (D469): reached through its router, on
    // TEST-NET, Record only as every new one is.
    checksLab: {
        providers: [{ id: 'pv_isp', name: 'Fibra Norte', service: 'internet', phone: '+52 55 5555 0101', email: 'negocios@fibranorte.example', hours: '24/7' }],
        nodes: { cl_net: { providers: ['pv_isp'] }, cl_rtr: { providers: ['pv_isp'], inService: '2025-06' } },
        links: [['cl_net', 'cl_rtr', 'pv_isp']],
        watch: [
            { id: 'wa_lab_gw', name: 'Upstream gateway', address: '192.0.2.254', via: 'cl_rtr', checks: [{ id: 'ck_w_ping', proto: 'ping' }] },
            { id: 'wa_lab_dns', name: 'Outside resolver', address: '198.51.100.53', via: 'cl_rtr', checks: [{ id: 'ck_w_dns', proto: 'dns', name: 'example.com' }] },
            { id: 'wa_lab_web', name: 'Supplier portal', address: '203.0.113.200', via: 'cl_rtr', checks: [{ id: 'ck_w_https', proto: 'https' }] }
        ]
    },
    showcase: {
        providers: [
            { id: 'pv_isp', name: 'Backbone Uno', service: 'internet', phone: '+1 555 0100 200', email: 'noc@backbone-uno.example', account: 'BU-ENT-7710', hours: '24/7 NOC' },
            { id: 'pv_voip', name: 'VozClara', service: 'phone', phone: '+1 555 0100 330', email: 'support@vozclara.example', account: 'SIP trunk VC-4471', hours: '24/7' },
            { id: 'pv_it', name: 'Andes IT Services', service: 'it', contact: 'Jorge Salas', phone: '+52 55 5555 0233', email: 'mesa@andesit.example', hours: 'Mon–Fri 8–19' }
        ],
        groups: { g_branch: { providers: ['pv_it'] } },
        nodes: {
            net: { providers: ['pv_isp'] },
            pbx: { providers: ['pv_voip'], inService: '2024-09', serviced: '2026-03', serviceEvery: 36, outage: 'record', checks: [{ id: 'ck_pbx_sip', proto: 'sip' }] },
            fw: { inService: '2024-09', serviced: '2026-03', serviceEvery: 36 },
            pacs: { outage: 'record', checks: [{ id: 'ck_pacs_dicom', proto: 'dicom', calledAe: 'PACS', callingAe: 'TOPO' }] },
            dcm: { outage: 'record', checks: [{ id: 'ck_ct_dicom', proto: 'dicom', calledAe: 'CT64', callingAe: 'TOPO' }] },
            as: { outage: 'record', checks: [{ id: 'ck_as_https', proto: 'https' }, { id: 'ck_as_ping', proto: 'ping' }] },
            nas: { outage: 'record', checks: [{ id: 'ck_nas_smb', proto: 'tcp', port: 445 }] },
            wcam: { outage: 'record', checks: [{ id: 'ck_wcam_rtsp', proto: 'rtsp' }] }
        }
    }
};
// add: devices the full sample gains, each cabled to a switch's next free
// port (on), or associated to an access point's radio (wifi: { ap, iface,
// ssid, signal }), placed where it says, its address on that part's subnet.
function applySampleExtras(doc, extra, key) {
    const miss = (what, id) => { throw new Error(`SAMPLE_EXTRAS.${key}: no ${what} ${id}`); };
    (extra.add || []).forEach(({ node, on, wifi }) => {
        if (doc.nodes.some((x) => x.id === node.id)) miss('new id for', node.id);
        doc.nodes.push(Object.assign({ gw: '', dns: '', os: '', ports: '', notes: '', nat: false }, node));
        if (wifi) {
            if (!doc.nodes.some((x) => x.id === wifi.ap)) miss('access point', wifi.ap);
            const w = {};
            if (wifi.ssid) w.ssid = wifi.ssid;
            if (Number.isFinite(wifi.signal)) w.signal = wifi.signal;
            doc.links.push({ id: `${node.id}_l`, source: wifi.ap, target: node.id, sourceIface: wifi.iface, targetIface: node.interfaces[0].id, wifi: w });
            return;
        }
        if (!doc.nodes.some((x) => x.id === on)) miss('switch', on);
        const used = new Set(doc.links.flatMap((l) => [l.source === on ? l.sourceIface : null, l.target === on ? l.targetIface : null]).filter(Boolean));
        let p = 1;
        while (used.has(`p${p}`)) p++;
        doc.links.push({ id: `${node.id}_l`, source: on, target: node.id, sourceIface: `p${p}`, targetIface: node.interfaces[0].id });
    });
    doc.providers = normalizeProviders(extra.providers || []);
    Object.entries(extra.groups || {}).forEach(([id, set]) => { const g = (doc.groups || []).find((x) => x.id === id) || miss('group', id); Object.assign(g, set); });
    Object.entries(extra.nodes || {}).forEach(([id, set]) => { const n = doc.nodes.find((x) => x.id === id) || miss('device', id); Object.assign(n, set); });
    (extra.links || []).forEach(([a, b, pv]) => {
        const l = doc.links.find((x) => (x.source === a && x.target === b) || (x.source === b && x.target === a)) || miss('cable', `${a}–${b}`);
        l.providers = [pv];
    });
    // Watched addresses (doc.watch, D469), each reached through a device
    // the sample has.
    if (extra.watch) {
        extra.watch.forEach((w) => { if (w.via && !doc.nodes.some((x) => x.id === w.via)) miss('device', w.via); });
        doc.watch = normalizeWatch(extra.watch, { nodes: doc.nodes, groups: doc.groups || [], providers: doc.providers });
    }
    return doc;
}
Object.keys(SAMPLE_EXTRAS).forEach((key) => { if (templatesData[key]) applySampleExtras(templatesData[key], SAMPLE_EXTRAS[key], key); });
// A simple sample's providers (simpleSampleExtras).
Object.keys(SIMPLE_SAMPLES).forEach((key) => applySampleExtras(templatesData[key + SIMPLE_SUFFIX],
    simpleSampleExtras(SIMPLE_SAMPLES[key]), key + SIMPLE_SUFFIX));

// ---- Power in the samples ----
// Every sample carries what its equipment draws, so the Table can be sorted
// by it and the PoE checks, the energy use and the report have something to
// show.
//
// - Declared power (energy use, document v23): each device's average watts
//   while on (powerW), by type, or by name where one type spans from a phone
//   to a scanner, and for PCs and printers the hours a day they are on
//   (powerHours, 9; everything else is on all day). Typical figures, not
//   measured ones.
// - PoE: a camera, a desk phone or an access point cabled into a switch
//   port takes its power from it: a PoE draw on the device, PoE on the
//   port ('af', or 'at' for an access point) and a budget on the switch,
//   kept well under so no near-budget note shows. Such a device has no
//   watts of its own: its power is in its switch's figure, which adds what
//   the switch hands out (at 90 % efficiency) to its own draw, so nothing
//   is counted twice.
//
// Left without PoE: Common Errors (its seven faults are what it teaches),
// the Offline tiers (their diagram is a bill of materials), and Full
// Showcase, which already shows PoE its own way. All three get watts.
//
// - A last electricity bill on Smart Home and the Imaging Centre, the first
//   two networks on the start page, so the kWh over the bill and the part
//   not itemised have something to show.
const POWER_DAY_TYPES = { pc: 9, printer: 9 };
const POWER_BILLS = {
    house: { from: '2026-09-15', to: '2026-11-13', kwh: 520 },
    imaging: { from: '2026-10-01', to: '2026-10-31', kwh: 61800 }
};
const POWER_NO_POE = new Set(['errors', 'offlineLean', 'offlineBalanced', 'offlineExtended', 'showcase']);
const POWER_POE = { camera: { draw: 6.49, port: 'af' }, voip: { draw: 5.1, port: 'af' }, ap: { draw: 13, port: 'at' } };
const POWER_BUDGETS = [65, 120, 240, 370];
// First match wins: [type, name pattern or null, watts].
const POWER_WATTS = [
    ['dicom', /\bMRI\b/, 30000], ['dicom', /\bCT\b/, 12000], ['dicom', /X-ray|\bCR\b|\bDX\b/, 1500],
    ['dicom', /Ultrasound/, 400], ['dicom', null, 300],
    ['server', /GPU/, 450], ['server', /NAS|Mini PC|cold copies/, 35], ['server', /NVR/, 40],
    ['server', /Proxmox|replica \(site/, 90], ['server', /PACS|VNA|DB |Database/, 300], ['server', /DNS/, 40],
    ['server', null, 150],
    ['pc', /Laptop/, 30], ['pc', /Edit|Reading|Radiolog|Streaming/, 200], ['pc', /Register|Teller|Kiosk|HMI/, 45],
    ['pc', null, 60],
    ['printer', /Film/, 300], ['printer', /Label|Receipt/, 15], ['printer', null, 35],
    ['iot', /Robotic/, 1500], ['iot', /TV|IPTV/, 80], ['iot', /Radar Display/, 60], ['iot', /Vitals|Chart Plotter/, 25],
    ['iot', /PLC|Engine|Forklift|Pump|AIS/, 15], ['iot', /Phone|Tablet|Scanner|Handheld|Sensor|Hub/, 4], ['iot', null, 10],
    ['custom', /Radar/, 1500], ['custom', /ATM/, 250], ['custom', /ECDIS|SCADA/, 120], ['custom', /PBX|Phone System|Call Manager/, 60],
    ['custom', /LTO/, 30], ['custom', null, 20],
    ['router', /Core|Campus|Satellite/, 50], ['router', null, 12],
    ['firewall', null, 35], ['edge', null, 40], ['vpn', /TACLANE/, 60], ['vpn', null, 15], ['loadbalancer', null, 120],
    ['l3switch', /Fabric/, 350], ['l3switch', null, 150],
    ['switch', /10G|Core|Storage|Web|Apps|Data/, 45], ['switch', null, 20],
    ['ap', null, 14], ['camera', null, 7], ['voip', null, 5]
];
function sampleWatts(node) {
    const row = POWER_WATTS.find(([type, re]) => type === node.type && (!re || re.test(node.name || '')));
    return row ? row[2] : null;
}
function applySamplePower(doc, key) {
    const byId = new Map(doc.nodes.map((n) => [n.id, n]));
    const fed = new Map(); // switch id -> watts it hands out
    if (!POWER_NO_POE.has(key)) {
        doc.links.forEach((l) => {
            if (!isExclusiveLink(l) || l.medium && l.medium !== 'utp') return;
            [[l.source, l.sourceIface, l.target], [l.target, l.targetIface, l.source]].forEach(([swId, port, devId]) => {
                const sw = byId.get(swId), dev = byId.get(devId), poe = dev && POWER_POE[dev.type];
                if (!poe || !sw || sw.type !== 'switch' || !/^p\d+$/.test(port || '') || dev.poeDraw !== undefined) return;
                if (+port.slice(1) > (sw.portCount || 0)) return;
                dev.poeDraw = poe.draw;
                setPortAttr(sw, port, 'poe', poe.port);
                fed.set(sw.id, (fed.get(sw.id) || 0) + poe.draw);
            });
        });
        fed.forEach((used, id) => {
            const sw = byId.get(id);
            if (sw.poeBudget === undefined) sw.poeBudget = POWER_BUDGETS.find((b) => used <= b * 0.6) || POWER_BUDGETS[POWER_BUDGETS.length - 1];
        });
    }
    doc.nodes.forEach((n) => {
        if (!canHoldPower(n) || n.poeDraw !== undefined) return;
        const w = sampleWatts(n);
        if (w == null) return;
        n.powerW = Math.round(w + (fed.get(n.id) || 0) / 0.9);
        if (POWER_DAY_TYPES[n.type]) n.powerHours = POWER_DAY_TYPES[n.type];
    });
    if (POWER_BILLS[key]) doc.bill = { ...POWER_BILLS[key] };
    return doc;
}
Object.keys(templatesData).forEach((key) => applySamplePower(templatesData[key], key));

// Menu copy for the library tabs. Order here is the order shown; the key must
// match templatesData / SNIPPETS.
// The Networks tab. A handful of real starting points first, the kinds of
// site people actually document (a home or small office, a clinic, a shop, an
// office floor, a small server room) plus Common Errors to learn the checks
// on. Everything else is `example: true` and sits in a collapsed Examples
// group below them: the industry set, the showpieces (Military Base, Vessel,
// Full Showcase) and the three Offline tiers. None was deleted. The Offline
// tiers in particular are a contract with offline.carino.systems
// (tests/suites/offline.js): the diagram of its bill of materials must not
// drift from the bill. Their blurbs say what each tier buys and never what it
// costs; prices live on Offline, where they are kept current.
const TEMPLATE_META = [
    { key: 'house',      icon: '🏠', name: 'Smart Home',      blurb: 'Router, Wi-Fi and a handful of devices' },
    { key: 'imaging',    icon: '🩻', name: 'Imaging Centre',  blurb: 'Modalities → PACS → VNA, teleradiology over VPN' },
    { key: 'retail',     icon: '🛒', name: 'Retail POS',      blurb: 'Tills, back office and guest Wi-Fi' },
    { key: 'callcenter', icon: '📞', name: 'Call Center',     blurb: 'PBX, agent phones and workstations' },
    { key: 'datacenter', icon: '🏢', name: 'Data Centre',     blurb: 'Spine/leaf fabric with server pods' },
    { key: 'errors',     icon: '🚑', name: 'Common Errors',   blurb: 'Broken on purpose — seven faults to find' },
    { key: 'hospital',   icon: '🏥', name: 'Hospital',        blurb: 'Clinical VLANs, PACS and modalities', example: true },
    { key: 'bank',       icon: '🏦', name: 'Bank Branch',     blurb: 'Segmented cardholder and staff zones', example: true },
    { key: 'campus',     icon: '🎓', name: 'Corporate Campus', blurb: 'Multi-building core with wireless', example: true },
    { key: 'hotel',      icon: '🏨', name: 'Hotel',           blurb: 'Guest Wi-Fi, PMS, IPTV and door locks', example: true },
    { key: 'warehouse',  icon: '📦', name: 'Warehouse',       blurb: 'Aisle APs, handheld scanners and a WMS', example: true },
    { key: 'factory',    icon: '🏭', name: 'Smart Factory',   blurb: 'OT/IT split with PLCs and SCADA', example: true },
    { key: 'studio',     icon: '🎬', name: 'Media Studio',    blurb: '10G edit bays and a passthrough render node', example: true },
    { key: 'military',   icon: '🪖', name: 'Military Base',   blurb: 'Air-gapped NIPR and SIPR enclaves, Type 1 crypto', example: true },
    { key: 'vessel',     icon: '🚢', name: 'Vessel',          blurb: 'Satellite uplink, bridge, engine room, crew', example: true },
    { key: 'offlineLean',     icon: '🔌', name: 'Offline · Lean',     blurb: 'One node, one site — the smallest tier', example: true },
    { key: 'offlineBalanced', icon: '🔋', name: 'Offline · Balanced', blurb: 'Second site over VPN, LTE failover — the recommended tier', example: true },
    { key: 'offlineExtended', icon: '🛰️', name: 'Offline · Extended', blurb: 'Third site, satellite path and a GPU node', example: true },
    { key: 'zbf',        icon: '🧱', name: 'Zone-based Firewall', blurb: 'INSIDE and OUTSIDE security zones on a Cisco router', example: true },
    { key: 'checksLab',  icon: '📡', name: 'Monitoring Lab',  blurb: 'All 15 answer checks, on addresses that never answer', example: true },
    { key: 'showcase',   icon: '🧩', name: 'Full Showcase',   blurb: 'Every node type, medium and feature at once', last: true },
];

const SNIPPET_META = [
    { key: 'dicom',        icon: '🩻', name: 'DICOM Imaging',   blurb: 'Modalities → PACS' },
    { key: 'dmz',          icon: '🛡️', name: 'DMZ',             blurb: 'Firewall + security zones' },
    { key: 'dcpod',        icon: '🗄️', name: 'DC Pod',          blurb: 'L3 + servers, VM, container' },
    { key: 'webfarm',      icon: '🌐', name: 'Web Farm',        blurb: 'Load balancer + 3 servers' },
    { key: 'k8s',          icon: '☸️', name: 'Kubernetes',      blurb: 'Ingress, control plane, workers' },
    { key: 'homelab',      icon: '🧪', name: 'Homelab',         blurb: 'Hypervisor, VMs and a NAS' },
    { key: 'vlan',         icon: '🔀', name: 'VLAN Segment',    blurb: 'Gateway, switch + 3 hosts' },
    { key: 'wifi',         icon: '📶', name: 'Wireless Cell',   blurb: 'Gateway, AP + 3 clients' },
    { key: 'iotseg',       icon: '🔌', name: 'Isolated IoT',    blurb: 'Firewall + AP + guest devices' },
    { key: 'voip',         icon: '📞', name: 'VoIP',            blurb: 'PBX, switch and phones' },
    { key: 'surveillance', icon: '📹', name: 'Surveillance',    blurb: 'NVR + PoE switch + 3 cameras' },
    { key: 'storage',      icon: '💽', name: 'Storage',         blurb: 'NAS + backup target' },
    { key: 'mgmt',         icon: '🛠️', name: 'Management',      blurb: 'Monitoring, syslog, jump host' },
    { key: 'branch',       icon: '🏢', name: 'Branch Office',   blurb: 'Router, LAN and a phone' },
    { key: 'vpnsite',      icon: '🔒', name: 'VPN Site-to-Site', blurb: 'Tunnel between two sites' },
    { key: 'hapair',       icon: '⚖️', name: 'HA Firewall Pair', blurb: 'Primary + standby' }
];

// ---- Building-block snippets (stamped, not replacing) ----
// Common Errors used to be a block as well as a template (the same six
// faults in both menus); it is a template only now. COMMON_ERRORS above
// still holds it in block form, which commonErrorsTemplate() places.
const SNIPPETS = {
    dmz: { netNames: { '10.20.0.0/24': { name: 'LAN' }, '10.20.10.0/24': { name: 'DMZ' } }, nodes: [
        { tid: 'fw', type: 'firewall', name: 'Edge FW', dx: 0, dy: -60, interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.1/30' }, { id: 'i2', name: 'eth1', ip: '10.20.0.1/24' }, { id: 'i3', name: 'eth2', ip: '10.20.10.1/24' }], dns: '1.1.1.1' },
        { tid: 'sw1', type: 'switch', name: 'LAN SW', dx: -120, dy: 60, portCount: 8, interfaces: [] },
        { tid: 'sw2', type: 'switch', name: 'DMZ SW', dx: 120, dy: 60, portCount: 8, interfaces: [] },
        { tid: 'srv', type: 'server', name: 'DMZ Server', dx: 120, dy: 180, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.20.10.10/24' }], gw: '10.20.10.1', ports: '80, 443' } ],
      links: [{ s: 'fw', t: 'sw1' }, { s: 'fw', t: 'sw2' }, { s: 'sw2', t: 'srv' }],
      // Its firewall's security zones (D464): out, in and the DMZ between.
      zones: [{ id: 'sz1', name: 'OUTSIDE', device: 'fw', members: ['i1'], rules: [{ to: 'sz3', action: 'inspect', ports: '80, 443' }] },
          { id: 'sz2', name: 'INSIDE', device: 'fw', members: ['i2'], rules: [{ to: 'sz1', action: 'inspect' }, { to: 'sz3', action: 'inspect' }] },
          { id: 'sz3', name: 'DMZ', device: 'fw', members: ['i3'], rules: [{ to: 'sz1', action: 'inspect', ports: 'dns, 80, 443' }] }] },
    dcpod: { netNames: { '10.30.0.0/24': { name: 'Pod' } }, nodes: [
        { tid: 'core', type: 'l3switch', name: 'Pod Core L3', dx: 0, dy: -60, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.1/24' }] },
        { tid: 's1', type: 'server', name: 'App Server', dx: -160, dy: 90, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.11/24' }], gw: '10.30.0.1', ports: '8080' },
        { tid: 's2', type: 'server', name: 'DB Server', dx: -40, dy: 90, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.12/24' }], gw: '10.30.0.1', ports: '5432' },
        { tid: 'c1', type: 'container', name: 'Container', dx: 80, dy: 90, host: 's1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.13/24' }], gw: '10.30.0.1', ports: '8080' },
        { tid: 'vm1', type: 'vm', name: 'Worker VM', dx: 200, dy: 90, host: 's1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.30.0.14/24' }], gw: '10.30.0.1' } ],
      links: [{ s: 'core', t: 's1' }, { s: 'core', t: 's2' }, { s: 'core', t: 'c1', attachment: 'bridged' }, { s: 'core', t: 'vm1', attachment: 'bridged' }] },
    vlan: { netNames: { '10.40.0.0/24': { name: 'Segment' } }, nodes: [
        { tid: 'gw', type: 'router', name: 'Gateway', dx: 0, dy: -110, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.40.0.1/24' }] },
        { tid: 'sw', type: 'switch', name: 'VLAN SW', dx: 0, dy: 0, portCount: 8, interfaces: [] },
        { tid: 'p1', type: 'pc', name: 'Host 1', dx: -120, dy: 120, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.40.0.51/24' }], gw: '10.40.0.1' },
        { tid: 'p2', type: 'pc', name: 'Host 2', dx: 0, dy: 120, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.40.0.52/24' }], gw: '10.40.0.1' },
        { tid: 'p3', type: 'pc', name: 'Host 3', dx: 120, dy: 120, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.40.0.53/24' }], gw: '10.40.0.1' } ],
      links: [{ s: 'gw', t: 'sw' }, { s: 'sw', t: 'p1' }, { s: 'sw', t: 'p2' }, { s: 'sw', t: 'p3' }] },
    wifi: { netNames: { '10.50.0.0/24': { name: 'Wireless' } }, nodes: [
        { tid: 'gw', type: 'router', name: 'Gateway', dx: 0, dy: -110, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.50.0.1/24' }] },
        { tid: 'ap', type: 'ap', name: 'Access Point', dx: 0, dy: 0, interfaces: [{ id: 'w1', name: 'wlan0', ip: '' }] },
        { tid: 'c1', type: 'iot', name: 'Phone', dx: -120, dy: 120, gw: '10.50.0.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.50.0.101/24' }] },
        { tid: 'c2', type: 'pc', name: 'Laptop', dx: 0, dy: 120, gw: '10.50.0.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.50.0.102/24' }] },
        { tid: 'c3', type: 'camera', name: 'WiFi Cam', dx: 120, dy: 120, gw: '10.50.0.1', interfaces: [{ id: 'i1', name: 'wlan0', ip: '10.50.0.103/24' }] } ],
      links: [{ s: 'gw', t: 'ap' }, { s: 'ap', t: 'c1', medium: 'wireless' }, { s: 'ap', t: 'c2', medium: 'wireless' }, { s: 'ap', t: 'c3', medium: 'wireless' }] },
    hapair: { nodes: [
        { tid: 'f1', type: 'firewall', name: 'FW Primary', dx: -80, dy: 0, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.2/24' }], dns: '1.1.1.1' },
        { tid: 'f2', type: 'firewall', name: 'FW Standby', dx: 80, dy: 0, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.3/24' }], dns: '1.1.1.1' } ],
      links: [{ s: 'f1', t: 'f2' }] },
    webfarm: { netNames: { '10.61.0.0/24': { name: 'Web' } }, nodes: [
        { tid: 'lb', type: 'loadbalancer', name: 'Web LB', dx: 0, dy: -60, nat: true, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.60.0.5/24' }, { id: 'i2', name: 'eth1', ip: '10.61.0.1/24' }], ports: '80, 443' },
        { tid: 'w1', type: 'server', name: 'Web 1', dx: -120, dy: 90, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.61.0.11/24' }], gw: '10.61.0.1', ports: '80, 443' },
        { tid: 'w2', type: 'server', name: 'Web 2', dx: 0, dy: 90, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.61.0.12/24' }], gw: '10.61.0.1', ports: '80, 443' },
        { tid: 'w3', type: 'server', name: 'Web 3', dx: 120, dy: 90, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.61.0.13/24' }], gw: '10.61.0.1', ports: '80, 443' } ],
      links: [{ s: 'lb', t: 'w1' }, { s: 'lb', t: 'w2' }, { s: 'lb', t: 'w3' }] },
    vpnsite: { netNames: { '10.70.0.0/24': { name: 'HQ' }, '10.71.0.0/24': { name: 'Branch' } }, nodes: [
        { tid: 'net', type: 'cloud', name: 'Internet', dx: 0, dy: -130, interfaces: [] },
        { tid: 'g1', type: 'vpn', name: 'HQ VPN GW', dx: -150, dy: 0, nat: true, gw: '203.0.113.9', interfaces: [{ id: 'i1', name: 'eth0', ip: '203.0.113.10/30' }, { id: 'i2', name: 'eth1', ip: '10.70.0.1/24' }], ports: '443, 500, 4500' },
        { tid: 'g2', type: 'router', name: 'Branch GW', dx: 150, dy: 0, nat: true, gw: '198.51.100.9', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.10/30' }, { id: 'i2', name: 'eth1', ip: '10.71.0.1/24' }] },
        { tid: 'h1', type: 'pc', name: 'HQ Host', dx: -150, dy: 120, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.70.0.50/24' }], gw: '10.70.0.1' },
        { tid: 'h2', type: 'pc', name: 'Branch Host', dx: 150, dy: 120, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.71.0.50/24' }], gw: '10.71.0.1' } ],
      links: [{ s: 'net', t: 'g1' }, { s: 'net', t: 'g2' }, { s: 'g1', t: 'g2', medium: 'vpn' }, { s: 'g1', t: 'h1' }, { s: 'g2', t: 'h2' }] },
    voip: { netNames: { '10.80.0.0/24': { name: 'Voice' } }, nodes: [
        { tid: 'gw', type: 'router', name: 'Gateway', dx: 0, dy: -170, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.80.0.1/24' }] },
        { tid: 'sw', type: 'switch', name: 'Voice Switch', dx: 0, dy: -60, portCount: 8, interfaces: [] },
        { tid: 'pbx', type: 'custom', name: 'PBX', dx: -130, dy: 60, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.80.0.10/24' }], gw: '10.80.0.1', ports: '5060, 5061' },
        { tid: 'p1', type: 'voip', name: 'Phone 1', dx: 0, dy: 90, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.80.0.61/24' }], gw: '10.80.0.1', ports: '5060' },
        { tid: 'p2', type: 'voip', name: 'Phone 2', dx: 120, dy: 90, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.80.0.62/24' }], gw: '10.80.0.1', ports: '5060' } ],
      links: [{ s: 'gw', t: 'sw' }, { s: 'sw', t: 'pbx' }, { s: 'sw', t: 'p1' }, { s: 'sw', t: 'p2' }] },
    surveillance: { netNames: { '10.90.0.0/24': { name: 'Cameras' } }, nodes: [
        { tid: 'gw', type: 'router', name: 'Gateway', dx: 140, dy: -70, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.0.1/24' }] },
        { tid: 'nvr', type: 'server', name: 'NVR', dx: 0, dy: -70, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.0.10/24' }], gw: '10.90.0.1', ports: '554, 80' },
        { tid: 'sw', type: 'switch', name: 'PoE Switch', dx: 0, dy: 30, portCount: 8, interfaces: [] },
        { tid: 'cam1', type: 'camera', name: 'Camera 1', dx: -130, dy: 150, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.0.91/24' }], gw: '10.90.0.1', ports: '554' },
        { tid: 'cam2', type: 'camera', name: 'Camera 2', dx: 0, dy: 150, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.0.92/24' }], gw: '10.90.0.1', ports: '554' },
        { tid: 'cam3', type: 'camera', name: 'Camera 3', dx: 130, dy: 150, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.90.0.93/24' }], gw: '10.90.0.1', ports: '554' } ],
      links: [{ s: 'gw', t: 'sw' }, { s: 'sw', t: 'nvr' }, { s: 'sw', t: 'cam1' }, { s: 'sw', t: 'cam2' }, { s: 'sw', t: 'cam3' }] },
    storage: { netNames: { '10.100.0.0/24': { name: 'Storage' } }, nodes: [
        { tid: 'gw', type: 'router', name: 'Gateway', dx: 0, dy: -170, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.100.0.1/24' }] },
        { tid: 'sw', type: 'switch', name: 'Storage Switch', dx: 0, dy: -60, portCount: 8, interfaces: [] },
        { tid: 'nas', type: 'server', name: 'NAS', dx: -90, dy: 70, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.100.0.10/24' }], gw: '10.100.0.1', ports: '2049, 445' },
        { tid: 'bkp', type: 'server', name: 'Backup', dx: 90, dy: 70, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.100.0.11/24' }], gw: '10.100.0.1', ports: '873' } ],
      links: [{ s: 'gw', t: 'sw' }, { s: 'sw', t: 'nas' }, { s: 'sw', t: 'bkp' }] },
    // Medical imaging: US/CT/MR/CR/DX modalities send DICOM to a PACS,
    // with reading workstations and a DICOM film printer.
    dicom: { netNames: { '10.120.0.0/24': { name: 'Imaging' } }, nodes: [
        // 16, not 8: nine cables land here, and an explicit count is no longer
        // grown to fit them (js/model.js), so 8 drew a port-overflow finding.
        { tid: 'gw', type: 'router', name: 'Gateway', dx: 0, dy: -210, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.1/24' }] },
        { tid: 'sw',   type: 'switch',  name: 'Imaging Switch',  dx: 0,    dy: -100, portCount: 16, interfaces: [] },
        { tid: 'pacs', type: 'server',  name: 'PACS Server',     dx: -240, dy: 20,  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.10/24' }], gw: '10.120.0.1', ports: '104, 11112, 443' },
        { tid: 'prn',  type: 'printer', name: 'DICOM Printer',   dx: -120, dy: 20,  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.80/24' }], gw: '10.120.0.1', ports: '104' },
        { tid: 'ws1',  type: 'pc',      name: 'Reading WS 1',    dx: 150,  dy: 20,  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.51/24' }], gw: '10.120.0.1' },
        { tid: 'ws2',  type: 'pc',      name: 'Reading WS 2',    dx: 250,  dy: 20,  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.52/24' }], gw: '10.120.0.1' },
        { tid: 'us',   type: 'dicom',   name: 'US Scanner',      dx: -160, dy: 160, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.21/24' }], gw: '10.120.0.1', ports: '104' },
        { tid: 'ct',   type: 'dicom',   name: 'CT Scanner',      dx: -80,  dy: 160, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.22/24' }], gw: '10.120.0.1', ports: '104' },
        { tid: 'mr',   type: 'dicom',   name: 'MR Scanner',      dx: 0,    dy: 160, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.23/24' }], gw: '10.120.0.1', ports: '104' },
        { tid: 'cr',   type: 'dicom',   name: 'CR Unit',         dx: 80,   dy: 160, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.24/24' }], gw: '10.120.0.1', ports: '104' },
        { tid: 'dx',   type: 'dicom',   name: 'DX Unit',         dx: 160,  dy: 160, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.120.0.25/24' }], gw: '10.120.0.1', ports: '104' } ],
      links: [{ s: 'gw', t: 'sw' }, { s: 'sw', t: 'pacs' }, { s: 'sw', t: 'prn' }, { s: 'sw', t: 'ws1' }, { s: 'sw', t: 'ws2' }, { s: 'sw', t: 'us' }, { s: 'sw', t: 'ct' }, { s: 'sw', t: 'mr' }, { s: 'sw', t: 'cr' }, { s: 'sw', t: 'dx' }] },
    // Homelab: a hypervisor running VMs + a container, plus a NAS. The three
    // run on it (host, js/model.js "Hosts"), so the block shows the host
    // badge and its fold as it lands; insertBlockNow renames host to the copy.
    homelab: { netNames: { '10.110.0.0/24': { name: 'Lab' } }, nodes: [
        { tid: 'gw', type: 'router', name: 'Gateway', dx: 0, dy: -180, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.110.0.1/24' }] },
        { tid: 'sw',  type: 'switch',    name: 'Lab Switch',        dx: 0,    dy: -70, portCount: 8, interfaces: [] },
        { tid: 'hv',  type: 'server',    name: 'Hypervisor (PVE)',  dx: -120, dy: 50,  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.110.0.10/24' }], gw: '10.110.0.1', ports: '8006, 22' },
        { tid: 'nas', type: 'server',    name: 'NAS',               dx: 120,  dy: 50,  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.110.0.20/24' }], gw: '10.110.0.1', ports: '2049, 445' },
        { tid: 'vm1', type: 'vm',        name: 'VM: Web',           dx: -60,  dy: 160, host: 'hv', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.110.0.21/24' }], gw: '10.110.0.1', ports: '80, 443' },
        { tid: 'vm2', type: 'vm',        name: 'VM: DB',            dx: 40,   dy: 160, host: 'hv', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.110.0.22/24' }], gw: '10.110.0.1', ports: '5432' },
        { tid: 'ct1', type: 'container', name: 'Container: App',    dx: 140,  dy: 160, host: 'hv', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.110.0.31/24' }], gw: '10.110.0.1', ports: '8080' } ],
      links: [{ s: 'gw', t: 'sw' }, { s: 'sw', t: 'hv' }, { s: 'sw', t: 'nas' }, { s: 'hv', t: 'vm1', attachment: 'bridged' }, { s: 'hv', t: 'vm2', attachment: 'bridged' }, { s: 'hv', t: 'ct1', attachment: 'bridged' }] },
    // A complete small branch office behind its own NAT router.
    branch: { netNames: { '172.16.9.0/24': { name: 'Branch' } }, nodes: [
        { tid: 'net', type: 'cloud',   name: 'Internet',       dx: 0,    dy: -210, interfaces: [] },
        { tid: 'rtr', type: 'router',  name: 'Branch Router',  dx: 0,    dy: -100, nat: true, gw: '198.51.100.9', interfaces: [{ id: 'i1', name: 'eth0', ip: '198.51.100.10/30' }, { id: 'i2', name: 'eth1', ip: '172.16.9.1/24' }] },
        { tid: 'sw',  type: 'switch',  name: 'Branch Switch',  dx: 0,    dy: 10,  portCount: 8, interfaces: [] },
        { tid: 'pc1', type: 'pc',      name: 'Desk 1',         dx: -150, dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '172.16.9.51/24' }], gw: '172.16.9.1' },
        { tid: 'pc2', type: 'pc',      name: 'Desk 2',         dx: -50,  dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '172.16.9.52/24' }], gw: '172.16.9.1' },
        { tid: 'prn', type: 'printer', name: 'Printer',        dx: 50,   dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '172.16.9.80/24' }], gw: '172.16.9.1', ports: '9100' },
        { tid: 'ph',  type: 'voip',    name: 'Desk Phone',     dx: 150,  dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '172.16.9.60/24' }], gw: '172.16.9.1', ports: '5060' } ],
      links: [{ s: 'net', t: 'rtr' }, { s: 'rtr', t: 'sw' }, { s: 'sw', t: 'pc1' }, { s: 'sw', t: 'pc2' }, { s: 'sw', t: 'prn' }, { s: 'sw', t: 'ph' }] },
    // Kubernetes: control plane + worker pods behind an ingress load balancer.
    k8s: { netNames: { '10.130.0.0/24': { name: 'Cluster' } }, nodes: [
        { tid: 'gw', type: 'router', name: 'Gateway', dx: 150, dy: -90, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.130.0.1/24' }] },
        { tid: 'lb', type: 'loadbalancer', name: 'Ingress LB',    dx: 0,    dy: -90, nat: true, gw: '10.130.0.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.130.0.5/24' }], ports: '80, 443' },
        { tid: 'sw', type: 'switch',       name: 'Cluster Switch',dx: 0,    dy: 10,  portCount: 8, interfaces: [] },
        { tid: 'cp', type: 'server',       name: 'Control Plane', dx: -150, dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.130.0.10/24' }], gw: '10.130.0.1', ports: '6443' },
        { tid: 'w1', type: 'container',    name: 'Worker Pod 1',  dx: -40,  dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.130.0.21/24' }], gw: '10.130.0.1', ports: '8080' },
        { tid: 'w2', type: 'container',    name: 'Worker Pod 2',  dx: 60,   dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.130.0.22/24' }], gw: '10.130.0.1', ports: '8080' },
        { tid: 'w3', type: 'container',    name: 'Worker Pod 3',  dx: 160,  dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.130.0.23/24' }], gw: '10.130.0.1', ports: '8080' } ],
      links: [{ s: 'gw', t: 'sw' }, { s: 'lb', t: 'sw' }, { s: 'sw', t: 'cp' }, { s: 'sw', t: 'w1' }, { s: 'sw', t: 'w2' }, { s: 'sw', t: 'w3' }] },
    // Isolated IoT / guest VLAN gated by its own firewall.
    iotseg: { netNames: { '10.140.0.0/24': { name: 'IoT' } }, nodes: [
        { tid: 'fw',  type: 'firewall', name: 'IoT Firewall',  dx: 0,    dy: -100, nat: true, dns: '1.1.1.1', interfaces: [{ id: 'i1', name: 'eth0', ip: '10.0.0.9/24' }, { id: 'i2', name: 'eth1', ip: '10.140.0.1/24' }] },
        { tid: 'ap',  type: 'ap',       name: 'IoT AP',        dx: 0,    dy: 10,  interfaces: [{ id: 'w1', name: 'wlan0', ip: '' }] },
        { tid: 'hub', type: 'iot',      name: 'Smart Hub',     dx: -140, dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.140.0.10/24' }], gw: '10.140.0.1', ports: '1883' },
        { tid: 'cam', type: 'camera',   name: 'WiFi Camera',   dx: -30,  dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.140.0.90/24' }], gw: '10.140.0.1', ports: '554' },
        { tid: 'sen', type: 'iot',      name: 'Sensor',        dx: 80,   dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.140.0.100/24' }], gw: '10.140.0.1', ports: '1883' },
        { tid: 'tv',  type: 'iot',      name: 'Smart TV',      dx: 180,  dy: 140, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.140.0.101/24' }], gw: '10.140.0.1' } ],
      links: [{ s: 'fw', t: 'ap' }, { s: 'ap', t: 'hub', medium: 'wireless' }, { s: 'ap', t: 'cam', medium: 'wireless' }, { s: 'ap', t: 'sen', medium: 'wireless' }, { s: 'ap', t: 'tv', medium: 'wireless' }] },
    // Out-of-band management / monitoring segment.
    mgmt: { netNames: { '10.150.0.0/24': { name: 'Management' } }, nodes: [
        { tid: 'gw', type: 'router', name: 'Gateway', dx: 0, dy: -180, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.150.0.1/24' }] },
        { tid: 'sw',   type: 'switch', name: 'Mgmt Switch',      dx: 0,    dy: -70, portCount: 8, interfaces: [] },
        { tid: 'mon',  type: 'server', name: 'Monitoring',       dx: -110, dy: 60,  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.150.0.10/24' }], gw: '10.150.0.1', ports: '3000, 9090' },
        { tid: 'log',  type: 'server', name: 'Syslog / SIEM',    dx: 110,  dy: 60,  interfaces: [{ id: 'i1', name: 'eth0', ip: '10.150.0.11/24' }], gw: '10.150.0.1', ports: '514, 443' },
        { tid: 'jump', type: 'pc',     name: 'Jump Host',        dx: 0,    dy: 160, interfaces: [{ id: 'i1', name: 'eth0', ip: '10.150.0.50/24' }], gw: '10.150.0.1', ports: '22' } ],
      links: [{ s: 'gw', t: 'sw' }, { s: 'sw', t: 'mon' }, { s: 'sw', t: 'log' }, { s: 'sw', t: 'jump' }] }
};

// The shipped blocks as saved selections (plan R8): each is the same kind of
// document fragment a user's "Save selection as block" stores (js/add.js),
// device positions relative to the block's middle, cables between them, and
// the networks they sit on. Written above in the compact block form (tid,
// dx/dy, s/t, si/ti, which pin a cable to an interface where a block means
// to show a particular binding) and put through the v2 -> v3 step once, here,
// as templatesData is: that declares their networks the way a migrated
// document's are, deterministically, so every visitor inserts the same
// block. Inserting one re-addresses it into the next free network
// (readdressBlock, js/add.js); the addresses here are only where it starts.
const BUILTIN_BLOCKS = {};
Object.keys(SNIPPETS).forEach((key) => {
    const snip = SNIPPETS[key];
    const doc = {
        v: 2,
        nodes: snip.nodes.map(({ tid, dx, dy, ...rest }) => ({ ...cloneData(rest), id: tid, x: dx, y: dy })),
        links: snip.links.map((l, i) => ({ id: `l${i + 1}`, source: l.s, target: l.t, attachment: l.attachment || null,
            medium: l.medium, sourceIface: l.si || null, targetIface: l.ti || null }))
    };
    if (snip.zones) doc.zones = cloneData(snip.zones);
    BUILTIN_BLOCKS[key] = nameSampleNetworks(migrateDoc(doc).doc, snip.netNames);
});

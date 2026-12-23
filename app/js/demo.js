// The Burrow: a made-up office to poke at. A few things in it are wrong on purpose (see the Checks tab).
const HARDWARE = { rooms: [], racks: [], devices: [], cables: [], pages: [], models: [], vlans: [] };
export const blankSite = (name) => ({ name, ...structuredClone(HARDWARE) });

export function demoSite(now = Date.now()) {
  const ago = (days) => new Date(now - days * 864e5).toISOString();
  const s = blankSite('The Burrow (demo)');
  s.vlans = [{ id: 10, name: 'Staff', color: '#4a8ee6' }, { id: 20, name: 'Voice', color: '#a06ddb' }, { id: 30, name: 'Cameras', color: '#d9a62e' }, { id: 40, name: 'Guest Wi-Fi', color: '#3fae8f' }, { id: 99, name: 'Management', color: '#d4605a' }];
  const room = (id, name, x0, z0, x1, z1) => s.rooms.push({ id, name, x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 });
  room('closet', 'Comms closet', -8, -5, -4.6, -1.6);
  room('meeting', 'Meeting room', -4.6, -5, 0, -1.6);
  room('office', 'Office', 0, -5, 3.6, -1.6);
  room('workshop', 'Workshop', 3.6, -5, 8, -1.6);
  room('front', 'Front desk', -8, -1.6, -3.5, 5);
  room('open', 'Open office', -3.5, -1.6, 8, 5);
  s.racks.push(
    { id: 'rack-net', name: 'Network rack', kind: 'cabinet', u: 24, x: -7.1, z: -3.9, rot: 0 },
    { id: 'rack-srv', name: 'Server rack', kind: 'cabinet', u: 24, x: -5.9, z: -3.9, rot: 0 },
    { id: 'rack-ws', name: 'Workshop cabinet', kind: 'wall', u: 9, x: 7.68, z: -3.3, rot: -90 },
  );

  const dev = (id, name, model, o = {}) => s.devices.push({ id, name, model, checked: ago(20), ...o });
  const inRack = (rack, u, id, name, model, o) => dev(id, name, model, { rack, u, ...o });
  inRack('rack-net', 24, 'pp-a', 'PP-A', 'pp24');
  inRack('rack-net', 23, 'sw-a1', 'SW-ACCESS-1', 'sw24p', { ip: '10.0.99.11', note: 'Desks and phones. Port n goes to PP-A port n.' });
  inRack('rack-net', 22, 'pp-b', 'PP-B', 'pp24');
  inRack('rack-net', 21, 'sw-a2', 'SW-ACCESS-2', 'sw24p', { ip: '10.0.99.12', note: 'Wi-Fi, cameras and the door. Port n goes to PP-B port n.' });
  inRack('rack-net', 19, 'sw-core', 'SW-CORE', 'agg', { ip: '10.0.99.2', note: 'Everything meets here. Two power supplies, one on each UPS.\nDo not reboot during office hours.' });
  inRack('rack-net', 17, 'fw', 'FW-EDGE', 'fw', { ip: '10.0.99.1' });
  inRack('rack-net', 15, 'modem', 'ISP modem', 'modem', { slot: 0, note: 'Provider owns this one. Power-cycle it before calling them.' });
  inRack('rack-net', 15, 'lte', 'LTE backup', 'lte', { slot: 1, checked: ago(320) });
  inRack('rack-net', 5, 'pdu-a', 'PDU-A', 'pdu8');
  inRack('rack-net', 1, 'ups-a', 'UPS-A', 'ups2', { ip: '10.0.99.21', note: 'Batteries replaced March 2025.' });
  inRack('rack-srv', 21, 'kvm', 'Console', 'kvm', { ip: '10.0.99.30' });
  inRack('rack-srv', 18, 'srv-1', 'SRV-VM1', 'srv2', { ip: '10.0.10.21' });
  inRack('rack-srv', 16, 'srv-2', 'SRV-VM2', 'srv2', { ip: '10.0.10.22' });
  inRack('rack-srv', 13, 'nas', 'NAS', 'nas2', { ip: '10.0.10.30' });
  inRack('rack-srv', 10, 'nvr', 'NVR', 'nvr', { ip: '10.0.30.5', checked: ago(240) });
  inRack('rack-srv', 5, 'pdu-b', 'PDU-B', 'pdu8');
  inRack('rack-srv', 1, 'ups-b', 'UPS-B', 'ups2', { ip: '10.0.99.22' });
  inRack('rack-ws', 9, 'pp-w', 'PP-W', 'pp24');
  inRack('rack-ws', 7, 'sw-ws', 'SW-WORKSHOP', 'sw16p', { ip: '10.0.99.13' });

  const at = (id, name, model, x, y, z, rot = 0, o = {}) => dev(id, name, model, { x, y, z, rot, ...o });
  at('ap-front', 'AP Front desk', 'ap', -5.8, 2.55, 1.8, 0, { ip: '10.0.99.41' });
  at('ap-open-w', 'AP Open west', 'ap', -0.4, 2.55, 1.6, 0, { ip: '10.0.99.42' });
  at('ap-open-e', 'AP Open east', 'ap', 5.2, 2.55, 1.6, 0, { ip: '10.0.99.43' });
  at('ap-meet', 'AP Meeting', 'ap', -2.3, 2.55, -3.3, 0, { ip: '10.0.99.44' });
  at('ap-ws', 'AP Workshop', 'ap', 5.6, 2.55, -3.3, 0, { ip: '10.0.99.45' });
  at('cam-door', 'Camera Entrance', 'cam', -7.8, 2.4, 4.8, 135, { ip: '10.0.30.11' });
  at('cam-open', 'Camera Open office', 'cam', 7.8, 2.4, 4.8, 225, { ip: '10.0.30.12', flag: true, note: 'Drops out at night. Cable or camera?\nTry another port first.' });
  at('cam-ws', 'Camera Workshop', 'cam', 3.8, 2.4, -4.8, 45, { ip: '10.0.30.13' });
  at('cam-closet', 'Camera Closet', 'cam', -4.8, 2.4, -1.8, 225, { ip: '10.0.30.14', checked: null });
  at('door', 'Door controller', 'iot', -7.96, 1.2, 3.6, 90, { ip: '10.0.10.61' });
  at('screen', 'Meeting room screen', 'iot', -2.3, 1.2, -4.94, 0, { ip: '10.0.10.71' });

  // desks: a jack on the wall, a computer, sometimes a phone in between
  const desk = (n, who, x, z, rot, jx, jz, phone) => {
    at('jack-' + n, 'Jack ' + n.toUpperCase(), 'jack2', jx, 0.3, jz, rot);
    at('pc-' + n, who, 'pc', x, 0, z, rot, { ip: '10.0.10.1' + (30 + s.devices.length) });
    if (phone) { const r = rot * Math.PI / 180; at('ph-' + n, `Phone ${n.toUpperCase()}`, 'phone', x - 0.52 * Math.cos(r), 0.75, z + 0.52 * Math.sin(r), rot, { ip: '10.0.20.1' + (10 + s.devices.length % 80) }); }
  };
  desk('f1', 'Reception PC', -7.55, 1.2, 90, -7.96, 0.2, true);
  desk('o1', 'Accounts PC', 1.1, -4.55, 0, 2, -4.96, true);
  desk('o2', 'Manager PC', 2.8, -4.55, 0, 3.4, -4.96, true);
  desk('s1', 'Desk 1', -2.4, 4.55, 180, -3.2, 4.96);
  desk('s2', 'Desk 2', -0.2, 4.55, 180, -1.1, 4.96, true);
  desk('s3', 'Desk 3', 2, 4.55, 180, 1.1, 4.96);
  desk('s4', 'Desk 4', 4.2, 4.55, 180, 3.3, 4.96, true);
  desk('w1', 'Workshop PC', 6.2, -4.55, 0, 7.1, -4.96);
  at('jack-p1', 'Jack P1', 'jack1', 7.96, 0.3, 1.8, -90);
  at('printer', 'Office printer', 'printer', 7.6, 0, 0.9, -90, { ip: '10.0.10.61' });

  const cable = (a, b, color, type, label = '', vlan = null, note) => {
    const end = (e) => { const [d, p] = e.split(':'); return { d, p: p || '1' }; };
    s.cables.push({ id: 'c' + (s.cables.length + 1), a: end(a), b: end(b), color, type, label, ...(vlan ? { vlan } : {}), ...(note ? { note } : {}) });
  };
  const pad = (n) => String(n).padStart(2, '0');
  /** switch port n, patch panel port n, and the run in the wall behind it */
  const drop = (sw, pp, tag, n, to, color, vlan) => {
    cable(`${sw}:${n}`, `${pp}:${n}`, color, 'cat6', `${tag}${pad(n)}-P`, vlan);
    cable(`${pp}:${n}r`, to, 'grey', 'cat6', `${tag}${pad(n)}`, vlan);
  };
  let n = 1;
  for (const j of ['f1', 'o1', 'o2', 's1', 's2', 's3', 's4']) {
    const phone = s.devices.some(d => d.id === 'ph-' + j);
    drop('sw-a1', 'pp-a', 'A', n++, `jack-${j}:1r`, phone ? 'purple' : 'blue', phone ? 20 : 10);
    if (phone) { cable(`jack-${j}:1`, `ph-${j}:lan`, 'purple', 'cat6', '', 20); cable(`ph-${j}:pc`, `pc-${j}:eth`, 'blue', 'cat6', '', 10); }
    else cable(`jack-${j}:1`, `pc-${j}:eth`, 'blue', 'cat6', '', 10);
    cable(`pp-a:${n}r`, `jack-${j}:2r`, 'grey', 'cat6', `A${pad(n)}`);     // the second jack is wired but not patched
    n++;
  }
  drop('sw-a1', 'pp-a', 'A', n++, 'screen:eth', 'blue', 10);
  drop('sw-a1', 'pp-a', 'A', n++, 'jack-p1:1r', 'blue', 10);
  cable('jack-p1:1', 'printer:eth', 'blue', 'cat6', '', 10);
  [['ap-front', 'green', 40], ['ap-open-w', 'green', 40], ['ap-open-e', 'green', 40], ['ap-meet', 'green', 40], ['cam-door', 'yellow', 30], ['cam-open', 'yellow', 30], ['door', 'blue', 10]]
    .forEach(([id, color, vlan], i) => drop('sw-a2', 'pp-b', 'B', i + 1, `${id}:eth`, color, vlan));
  cable('sw-core:4', 'cam-closet:eth', 'yellow', 'cat6', 'TEMP', 30, 'Put in quickly during the refit. Should go through PP-B.');
  drop('sw-ws', 'pp-w', 'W', 1, 'ap-ws:eth', 'green', 40);
  drop('sw-ws', 'pp-w', 'W', 2, 'cam-ws:eth', 'yellow', 30);
  drop('sw-ws', 'pp-w', 'W', 3, 'jack-w1:1r', 'blue', 10);
  cable('jack-w1:1', 'pc-w1:eth', 'blue', 'cat6', '', 10);

  cable('modem:1', 'fw:wan1', 'red', 'cat6', 'WAN-1');
  cable('lte:1', 'fw:wan2', 'red', 'cat6', 'WAN-2');
  cable('fw:sfp1', 'sw-core:sfp16', 'aqua', 'om3', 'UP-FW');
  cable('sw-core:sfp1', 'sw-a1:sfp1', 'aqua', 'om3', 'UP-A1');
  cable('sw-core:sfp2', 'sw-a2:sfp1', 'aqua', 'om3', 'UP-A2');
  cable('sw-core:sfp3', 'sw-ws:sfp1', 'aqua', 'om3', 'UP-WS', null, 'Runs over the meeting room ceiling. 35 m, one spare pair.');
  cable('sw-core:sfp5', 'srv-1:sfp1', 'black', 'dac', 'VM1');
  cable('sw-core:sfp6', 'srv-2:sfp1', 'black', 'dac', 'VM2');
  cable('sw-core:sfp7', 'nas:sfp1', 'black', 'dac', 'NAS');
  cable('sw-a2:23', 'nvr:1', 'yellow', 'cat6', 'NVR', 30);
  cable('sw-a1:23', 'kvm:1', 'white', 'cat6', 'MGMT-KVM', 99);
  cable('sw-a1:24', 'ups-a:1', 'white', 'cat6', 'MGMT-UPSA', 99);
  cable('sw-a2:24', 'ups-b:1', 'white', 'cat6', 'MGMT-UPSB', 99);
  const power = (a, b) => cable(a, b, 'black', 'power');
  power('ups-a:out1', 'pdu-a:in'); power('ups-b:out1', 'pdu-b:in');
  power('pdu-a:out1', 'fw:psu1'); power('pdu-a:out2', 'sw-core:psu1'); power('pdu-a:out3', 'sw-a1:psu1'); power('pdu-a:out4', 'sw-a2:psu1');
  power('pdu-a:out5', 'modem:psu1'); power('pdu-a:out6', 'lte:psu1'); power('pdu-a:out7', 'srv-1:psu2'); power('pdu-a:out8', 'srv-2:psu2');
  power('pdu-b:out1', 'srv-1:psu1'); power('pdu-b:out2', 'srv-2:psu1'); power('pdu-b:out3', 'nas:psu1'); power('pdu-b:out4', 'nvr:psu1');
  power('pdu-b:out5', 'kvm:psu1'); power('pdu-b:out6', 'sw-core:psu2'); power('ups-b:out2', 'nas:psu2');

  const page = (id, parent, title, days, body) => s.pages.push({ id, parent, title, body: body.trim(), order: s.pages.length, created: ago(days + 30), updated: ago(days), history: [] });
  page('start', null, 'Start here', 3, `
The Burrow is one floor, three racks and about forty things on the network. The internet comes in at the [[rack:rack-net|Network rack]], everything meets at [[dev:sw-core|SW-CORE]], and one fibre run feeds the [[rack:rack-ws|Workshop cabinet]].

{{rack:rack-net|Network rack}}

> [!warn]
> [[dev:sw-core|SW-CORE]] is the one box we can't lose. Tell people before you touch it.

## If something is broken
- No internet anywhere: [[pg:internet-down|The internet is down]]
- One desk is dead: click its jack in the 3D view and follow the cable back
- The lights went out: [[pg:power|Power cut]]

## Numbers worth knowing
| What | Where |
| --- | --- |
| Circuit ID | On the sticker under [[dev:modem|ISP modem]] |
| Closet key | Front desk, second drawer |
| Spare patch cables | On the shelf behind the server rack |
`);
  page('runbooks', null, 'Runbooks', 12, `Step-by-step pages for the days when nobody wants to think. Each one says what to check, in order, and links to the actual port.`);
  page('internet-down', 'runbooks', 'The internet is down', 5, `
Work from the outside in. Stop when something doesn't look the way it should.

1. Is [[dev:modem|ISP modem]] online? If its light is red, unplug it for a minute.
2. Check [[port:fw:wan1|FW-EDGE WAN 1]]. The red cable should be lit at both ends.
3. Is [[dev:lte|LTE backup]] carrying traffic? Then people are online, only slower.
4. Restart [[dev:fw|FW-EDGE]] last. It takes four minutes to come back.

{{ports:fw|FW-EDGE}}

> [!danger]
> Don't factory-reset the firewall. The last good config is on [[dev:nas|NAS]] and you need the network to reach it.

## Afterwards
- [ ] Write down when it started and stopped
- [ ] Ask the provider for a fault number
`);
  page('power', 'runbooks', 'Power cut', 40, `
[[dev:ups-a|UPS-A]] and [[dev:ups-b|UPS-B]] carry the racks for about 20 minutes. After ten, start shutting things down in this order:

1. [[dev:srv-1|SRV-VM1]] and [[dev:srv-2|SRV-VM2]]
2. [[dev:nas|NAS]], once both servers are off
3. [[dev:nvr|NVR]]

Leave the network rack running until it drops by itself, so phones keep working.

{{cables:pdu-a|PDU-A}}

> [!tip]
> Select a UPS in the 3D view and press P to see what goes with it.
`);
  page('new-ap', 'runbooks', 'Replace an access point', 60, `
1. Find the access point in the 3D view and note which panel port it goes to.
2. Check that the switch port gives PoE. On [[dev:sw-a2|SW-ACCESS-2]] every port does.
3. Swap the unit, wait for a steady light, then mark it as checked here.

{{ports:sw-a2|SW-ACCESS-2}}
`);
  page('addressing', null, 'VLANs and addresses', 25, `
Colour the cables by VLAN with **Colour by** above the 3D view.

| VLAN | Name | Range | Notes |
| --- | --- | --- | --- |
| 10 | Staff | 10.0.10.0/24 | Desks, servers, printer |
| 20 | Voice | 10.0.20.0/24 | Phones; desks behind a phone use 10 |
| 30 | Cameras | 10.0.30.0/24 | No internet access |
| 40 | Guest Wi-Fi | 10.0.40.0/23 | Kept apart from everything |
| 99 | Management | 10.0.99.0/24 | Only from the office |
`);
  page('log', null, 'Site log', 2, `One page per visit, newest first.`);
  page('log-camera', 'log', 'Camera in the open office keeps dropping', 2, `
[[dev:cam-open|Camera Open office]] goes offline most nights between two and four.

- [x] Restarted the camera
- [x] Swapped the patch cable at [[port:pp-b:6|PP-B port 6]]
- [ ] Move it to a free port on [[dev:sw-a2|SW-ACCESS-2]]
- [ ] Test the run in the wall

{{cables:cam-open|Camera Open office}}
`);
  page('log-fibre', 'log', 'Fibre to the workshop', 44, `
New OM3 run from [[port:sw-core:sfp3|SW-CORE SFP 3]] to [[port:sw-ws:sfp1|SW-WORKSHOP SFP 1]], over the meeting room ceiling. The workshop used to hang off a copper run that dropped whenever the compressor started.

> [!info]
> There is one spare pair in the same cable, ending behind [[dev:pp-w|PP-W]].
`);
  return s;
}

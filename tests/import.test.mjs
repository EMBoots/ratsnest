// Bringing things in: configs, port maps, and what ends up on the map. The samples are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { blankSite } from '../app/js/demo.js';
import { portOf } from '../app/js/catalog.js';
import { checks, indexOf, trace } from '../app/js/net.js';
import { build, merge, modelFor, plan, portId, shortPort } from '../app/js/import/draft.js';
import { readConfig } from '../app/js/import/configs.js';
import { parseXml } from '../app/js/import/files.js';
import { aiDraft, askText, fitSize, readAnswer, readImport, scrub } from '../app/js/import/ai.js';
import { cableType, guess, mdTables, parseCsv, readDocx, readXlsx, splitEnd, tableDraft } from '../app/js/import/tables.js';

const range = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n');
const dev = (draft, name) => draft.devices.find(d => d.name === name);
const cable = (p, a, b) => p.cables.find(c => [c.a.d.name, c.b.d.name].sort().join() === [a, b].sort().join());

const IOS = `Building configuration...
!
version 17.9
service password-encryption
hostname SW-CORE
enable secret 9 $9$hunter2hunter2
username admin privilege 15 secret 9 $9$topsecret
switch 1 provision c9300-24p
license udi pid C9300-24P sn FCW2233A0AB
!
vlan 10
 name STAFF
vlan 20
 name VOICE
!
${range(24, i => `interface GigabitEthernet1/0/${i}\n${i === 1 ? ' description Uplink to FW-EDGE port2\n switchport mode trunk\n switchport trunk allowed vlan 10,20\n' : i === 7 ? ' description Lobby camera\n switchport access vlan 10\n switchport mode access\n' : i === 9 ? ' shutdown\n' : ' switchport access vlan 10\n switchport voice vlan 20\n'}!`)}
${range(8, i => `interface TenGigabitEthernet1/1/${i}\n!`)}
interface Vlan1
 no ip address
interface Vlan10
 ip address 10.0.10.2 255.255.255.0
end
SW-CORE#show cdp neighbors detail
-------------------------
Device ID: SW-ACCESS.corp.example
Entry address(es):
  IP address: 10.0.10.3
Platform: cisco WS-C2960X-48TS-L,  Capabilities: Switch IGMP
Interface: TenGigabitEthernet1/1/1,  Port ID (outgoing port): GigabitEthernet1/0/49
Holdtime : 143 sec
-------------------------
Device ID: SEP001122334455
Entry address(es):
  IP address: 10.0.20.14
Platform: Cisco IP Phone 8841,  Capabilities: Host Phone Two-port Mac Relay
Interface: GigabitEthernet1/0/5,  Port ID (outgoing port): Port 1
Holdtime : 170 sec
`;

test('Cisco IOS with its CDP neighbours', () => {
  const { platform, draft } = readConfig(IOS, 'core.txt');
  assert.equal(platform, 'Cisco IOS');
  const d = dev(draft, 'SW-CORE');
  assert.deepEqual([d.kind, d.model, d.serial, d.ip, d.ports.rj, d.ports.sfp, d.ports.poe], ['switch', 'C9300-24P', 'FCW2233A0AB', '10.0.10.2', 24, 8, 24]);
  assert.deepEqual(draft.vlans.map(v => [v.id, v.name]), [[10, 'STAFF'], [20, 'VOICE']]);
  assert.equal(dev(draft, 'SEP001122334455').kind, 'phone');
  assert.ok(!/hunter2|topsecret/.test(JSON.stringify(draft)), 'passwords stay behind');
  const site = blankSite('T'), p = plan(site, merge([draft]));
  const up = cable(p, 'SW-CORE', 'SW-ACCESS');
  assert.deepEqual([up.a.id, up.b.id, up.status], ['sfp1', 'sfp1', 'new']);      // 48 ports, so 49 is its first uplink
  assert.equal(cable(p, 'SW-CORE', 'SEP001122334455').a.id, '5');
  assert.ok(cable(p, 'SW-CORE', 'Lobby camera').sure < 0.6 && !cable(p, 'SW-CORE', 'Lobby camera').on);
  const r = build(site, p);
  assert.equal(r.wired, p.cables.filter(c => c.on).length);
  assert.equal(checks(indexOf(site)).filter(c => /same place|missing|too/i.test(c.text || '')).length, 0);
});

test('two switches that both list the link give one cable', () => {
  const nb = (me, my, them, their) => `${me}#show cdp neighbors\nDevice ID        Local Intrfce     Holdtme    Capability  Platform  Port ID\n${them}\n                 ${my}         154              S I   WS-C2960X ${their}\n`;
  const a = readConfig(nb('SW1', 'Gig 1/0/24', 'SW2.example.net', 'Gig 1/0/23')).draft, b = readConfig(nb('SW2', 'Gig 1/0/23', 'SW1.example.net', 'Gig 1/0/24')).draft;
  const p = plan(blankSite('T'), merge([a, b]));
  assert.deepEqual(p.devices.map(d => d.name).sort(), ['SW1', 'SW2']);
  assert.equal(p.cables.length, 1);
  assert.deepEqual([p.cables[0].a.id, p.cables[0].b.id], ['24', '23']);
});

test('a stack becomes one box per member', () => {
  const t = `hostname STACK\n${[1, 2].map(m => range(48, i => `interface GigabitEthernet${m}/0/${i}\n switchport access vlan 5`)).join('\n')}\n`;
  const { draft } = readConfig(t);
  assert.deepEqual(draft.devices.map(d => [d.name, d.ports.rj]), [['STACK', 48], ['STACK (2)', 48]]);
  const far = readConfig('EDGE#show cdp neighbors detail\nDevice ID: STACK\nPlatform: cisco C9300-48P,  Capabilities: Switch\nInterface: GigabitEthernet1/0/1,  Port ID (outgoing port): GigabitEthernet2/0/48\n').draft;
  for (const d of [merge([draft, far]), merge([far, draft])]) {
    const p = plan(blankSite('T'), d), c = p.cables[0], e = [c.a, c.b].find(x => x.d.name !== 'EDGE');
    assert.deepEqual([p.devices.length, e.d.name, e.id], [3, 'STACK (2)', '48']);
  }
});

test('NX-OS, EOS, ASA and AOS-CX', () => {
  const nx = readConfig(`version 9.3(8)\nswitchname LEAF1\nfeature lldp\nvlan 1,100\nvlan 100\n  name PROD\n${range(54, i => `interface Ethernet1/${i}\n  switchport access vlan 100`)}\ninterface mgmt0\n  ip address 192.0.2.11/24\n`).draft;
  assert.deepEqual([nx.devices[0].name, nx.devices[0].ip, nx.devices[0].ports.rj + nx.devices[0].ports.sfp], ['LEAF1', '192.0.2.11', 54]);
  const eos = readConfig(`! Command: show running-config\n! device: ar1 (DCS-7050TX-48, EOS-4.27.0F)\nhostname ar1\n${range(4, i => `interface Ethernet${i}\n   description srv${i}`)}\ninterface Management1\n   ip address 10.9.9.9/24\n`);
  assert.deepEqual([eos.platform, eos.draft.devices[0].model, eos.draft.devices[0].ip], ['Arista EOS', 'DCS-7050TX-48', '10.9.9.9']);
  const asa = readConfig(`ASA Version 9.12(4)\nhostname edge-asa\ninterface GigabitEthernet1/1\n nameif outside\n security-level 0\n ip address 203.0.113.2 255.255.255.248\n!\ninterface GigabitEthernet1/2\n nameif inside\n security-level 100\n ip address 10.0.0.1 255.255.255.0\n`);
  assert.deepEqual([asa.platform, asa.draft.devices[0].kind, asa.draft.devices[0].ports.rj], ['Cisco ASA', 'firewall', 2]);
  const cx = readConfig(`!Version ArubaOS-CX FL.10.08\nhostname cx1\nvlan 30\n    name cams\n${range(24, i => `interface 1/1/${i}\n    no shutdown\n    vlan access 30`)}\n${range(4, i => `interface 1/1/${24 + i}\n    vlan trunk native 1\n    vlan trunk allowed all`)}\ninterface vlan 30\n    ip address 10.3.0.2/24\n`);
  assert.deepEqual([cx.platform, cx.draft.devices[0].ports.rj, cx.draft.devices[0].ports.sfp, cx.draft.devices[0].ip], ['Aruba AOS-CX', 24, 4, '10.3.0.2']);
});

test('ProCurve, with its port lists', () => {
  const { platform, draft } = readConfig(`; J9773A Configuration Editor; Created on release #YA.16.10\nhostname "HP-2F"\ninterface 3\n   name "AP hallway"\n   exit\nvlan 1\n   name "DEFAULT_VLAN"\n   no untagged 1-24\n   untagged 25-28\n   ip address 10.1.0.5 255.255.255.0\n   exit\nvlan 40\n   name "Guests"\n   untagged 1-24\n   tagged 25-28\n   exit\n`);
  const d = draft.devices[0];
  assert.deepEqual([platform, d.name, d.model, d.ip, d.ports.rj, d.ports.sfp], ['Aruba AOS-S (ProCurve)', 'HP-2F', 'J9773A', '10.1.0.5', 24, 4]);
  assert.equal(draft.hints[0].text, 'AP hallway');
});

test('Junos, as set lines and in braces', () => {
  const a = readConfig(`set version 21.4R3\nset system host-name ex1\nset vlans staff vlan-id 10\nset interfaces ge-0/0/0 description "to fw1"\nset interfaces ge-0/0/0 unit 0 family ethernet-switching vlan members staff\nset interfaces ge-0/0/23 unit 0 family ethernet-switching interface-mode trunk\nset interfaces xe-0/1/0 unit 0 family ethernet-switching\nset interfaces irb unit 10 family inet address 10.0.10.4/24\n`).draft;
  const b = readConfig(`system {\n    host-name ex1;\n}\ninterfaces {\n    ge-0/0/0 {\n        description "to fw1";\n        unit 0 {\n            family ethernet-switching {\n                vlan {\n                    members staff;\n                }\n            }\n        }\n    }\n    ge-0/0/23 {\n        unit 0;\n    }\n    xe-0/1/0 {\n        unit 0;\n    }\n    irb {\n        unit 10 {\n            family inet {\n                address 10.0.10.4/24;\n            }\n        }\n    }\n}\nvlans {\n    staff {\n        vlan-id 10;\n    }\n}\n`).draft;
  for (const d of [a, b]) {
    assert.deepEqual([d.devices[0].name, d.devices[0].ip, d.devices[0].ports.rj, d.devices[0].ports.sfp], ['ex1', '10.0.10.4', 24, 1]);
    assert.equal(d.devices[0].map['ge-0/0/0'], '1');
    assert.deepEqual(d.vlans, [{ id: 10, name: 'staff' }]);
    assert.equal(d.sheets[0].rows[0].vlan, '10');
  }
});

test('MikroTik with renamed ports and neighbours', () => {
  const { draft } = readConfig(`# 2024-05-01 10:00:00 by RouterOS 7.14\n# model = RB5009UG+S+\n# serial number = HEX123\n/interface ethernet\nset [ find default-name=ether1 ] name=ether1-WAN\nset [ find default-name=ether2 ] comment="NAS in the \\\n    closet"\n/interface vlan\nadd interface=bridge name=guests vlan-id=50\n/ip address\nadd address=192.168.88.1/24 interface=bridge network=192.168.88.0\n/system identity\nset name=home-rtr\n[admin@home-rtr] > /ip neighbor print detail\n 0 interface=ether3,bridge address=192.168.88.7 mac-address=AA:BB:CC:00:11:22 identity="ap-up" platform="MikroTik" board="wAP ac" interface-name="ether1"\n`);
  const d = draft.devices[0];
  assert.deepEqual([d.name, d.kind, d.model, d.serial, d.ip], ['home-rtr', 'router', 'RB5009UG+S+', 'HEX123', '192.168.88.1']);
  assert.equal(draft.hints.find(h => h.port === 'ether2').text, 'NAS in the closet');
  assert.deepEqual([draft.cables[0].a.port, dev(draft, 'ap-up').kind], ['ether3', 'ap']);
});

test('FortiGate, Palo Alto and pfSense', () => {
  const f = readConfig(`#config-version=FGT60F-7.2.5-FW-build1517\nconfig system global\n    set hostname "FW-EDGE"\nend\nconfig system interface\n    edit "wan1"\n        set ip 203.0.113.9 255.255.255.252\n        set type physical\n        set alias "Fibre from ISP"\n    next\n    edit "internal1"\n        set type physical\n    next\n    edit "internal2"\n        set ip 10.0.0.1 255.255.255.0\n        set type physical\n    next\n    edit "staff"\n        set vlanid 10\n        set interface "internal1"\n    next\nend\nconfig system admin\n    edit "admin"\n        set password ENC SH2abcdef\n    next\nend\n`).draft;
  const d = f.devices[0], m = modelFor(d);
  assert.deepEqual([d.name, d.model, d.ports.rj, d.ports.named, d.ip], ['FW-EDGE', 'FortiGate 60F', 2, ['wan1:WAN 1'], '10.0.0.1']);
  assert.ok(portOf(m, 'wan1') && portId(m, 'wan1', d.map) === 'wan1' && portId(m, 'internal2', d.map) === '2');
  assert.deepEqual(f.vlans, [{ id: 10, name: 'staff' }]);
  assert.ok(!/SH2abc/.test(JSON.stringify(f)));
  const pa = readConfig('set deviceconfig system hostname pa1\nset deviceconfig system ip-address 10.5.5.5\nset network interface ethernet ethernet1/1 comment "ISP"\nset network interface ethernet ethernet1/2 layer3 ip 10.5.0.1/24\n').draft.devices[0];
  assert.deepEqual([pa.name, pa.kind, pa.ip, pa.ports.rj], ['pa1', 'firewall', '10.5.5.5', 2]);
  const pf = readConfig('<?xml version="1.0"?><pfsense><system><hostname>pf</hostname></system><interfaces><wan><if>igb0</if><descr>WAN</descr><ipaddr>dhcp</ipaddr></wan><lan><if>igb1</if><descr><![CDATA[Office & lab]]></descr><ipaddr>192.168.1.1</ipaddr></lan></interfaces><vlans><vlan><if>igb1</if><tag>30</tag><descr>cams</descr></vlan></vlans></pfsense>').draft;
  assert.deepEqual([pf.devices[0].name, pf.devices[0].ip, pf.devices[0].ports.named.length, pf.vlans], ['pf', '192.168.1.1', 2, [{ id: 30, name: 'cams' }]]);
});

test('UniFi device list', () => {
  const { draft } = readConfig(JSON.stringify({ data: [
    { mac: 'aa:aa:aa:00:00:01', type: 'usw', name: 'USW 24', model: 'US24P250', ip: '10.0.0.2', port_table: Array.from({ length: 26 }, (_, i) => ({ port_idx: i + 1, media: i < 24 ? 'GE' : 'SFP', port_poe: i < 24 })) },
    { mac: 'aa:aa:aa:00:00:02', type: 'uap', name: 'AP hall', model: 'U7PG2', uplink: { type: 'wire', uplink_mac: 'aa:aa:aa:00:00:01', uplink_remote_port: 9 } }] }));
  const p = plan(blankSite('T'), merge([draft])), c = p.cables[0];
  assert.deepEqual([c.a.d.name, c.a.id, c.b.d.name, c.b.id, c.on], ['USW 24', '9', 'AP hall', 'eth', true]);
});

test('LLDP in three dialects', () => {
  const j = readConfig('admin@ex1> show lldp neighbors\nLocal Interface    Parent Interface    Chassis Id          Port info          System Name\nge-0/0/11          -                   00:11:22:33:44:55   ge-0/0/3           ex2\n').draft;
  assert.deepEqual([j.devices[0].name, j.cables[0].a.port, j.cables[0].b.port, dev(j, 'ex2').name], ['ex1', 'ge-0/0/11', 'ge-0/0/3', 'ex2']);
  const c = readConfig('sw9#show lldp neighbors detail\n------------------------------------------------\nLocal Intf: Gi1/0/2\nChassis id: 0011.2233.4455\nPort id: eth0\nPort Description: eth0\nSystem Name: esx1.lab.example\n\nSystem Description: \nVMware ESX Releasebuild-1\n\nSystem Capabilities: B,R\n').draft;
  assert.deepEqual([c.cables[0].a.port, dev(c, 'esx1').kind, dev(c, 'esx1').mac], ['gi1/0/2', 'server', '0011.2233.4455']);
});

test('a letter to the team is not a config', () => {
  assert.equal(readConfig('Hello all,\n\nthe interface looks nice. See you Monday.\n'), null);
  assert.equal(readConfig('{"a": 1}'), null);
  assert.equal(readConfig(''), null);
});

test('one port, many spellings', () => {
  for (const s of ['GigabitEthernet1/0/24', 'Gig 1/0/24', 'gi1/0/24', 'Gi 1/0/24']) assert.equal(shortPort(s), 'gi1/0/24');
  const m = modelFor({ kind: 'switch', ports: { rj: 24, sfp: 4 } });
  assert.deepEqual(['gi1/0/24', '7', 'Port 7', 'Te1/1/2', 'sfp3', 'gi1/0/26', 'ge-0/0/0', 'xe-0/1/1', '99'].map(s => portId(m, s)), ['24', '7', '7', 'sfp2', 'sfp3', 'sfp2', '1', 'sfp2', null]);
});

test('every made-up model fits the front of its box', () => {
  for (const [rj, sfp] of [[24, 4], [48, 6], [52, 0], [0, 48], [96, 0], [10, 2], [1, 0], [48, 24], [150, 0]]) {
    const m = modelFor({ kind: 'switch', model: 'X', ports: { rj, sfp } });
    assert.ok(m.u <= 12, `${rj}+${sfp} is ${m.u}U`);
    assert.ok(portOf(m, rj ? String(rj) : 'sfp' + sfp), `${rj}+${sfp} lost ports`);
  }
});

test('importing twice changes nothing the second time', () => {
  const site = blankSite('T'), d = merge([readConfig(IOS).draft]);
  build(site, plan(site, d));
  const before = JSON.stringify([site.devices, site.cables]), again = plan(site, d);
  assert.ok(again.devices.filter(x => x.on).every(x => x.status === 'same'), 'known devices');
  assert.ok(again.cables.filter(c => c.sure >= 0.6).every(c => c.status === 'same'));
  build(site, again);
  assert.equal(JSON.stringify([site.devices, site.cables]), before);
});

test('what is there stays put, clashes start unticked, and saying yes swaps the cable', () => {
  const site = blankSite('T');
  build(site, plan(site, merge([readConfig(IOS).draft])));
  const core = site.devices.find(d => d.name === 'SW-CORE'), spot = JSON.stringify(core), other = `SW-CORE#show cdp neighbors detail\nDevice ID: PRINT1\nPlatform: HP LaserJet,  Capabilities: Host\nInterface: GigabitEthernet1/0/5,  Port ID (outgoing port): eth0\n`;
  const p = plan(site, merge([readConfig(other).draft])), c = p.cables[0];
  assert.equal(c.status, 'taken');
  assert.equal(c.on, false);
  assert.match(c.text, /SEP001122334455/);
  c.on = true;
  const n = site.cables.length;
  build(site, p);
  assert.equal(site.cables.length, n);
  assert.equal(JSON.stringify(core), spot);
  assert.equal(trace(indexOf(site), core.id, '5').at(-1).dev, site.devices.find(d => d.name === 'PRINT1').id);
});

test('XML that tries things', () => {
  assert.equal(parseXml('<!DOCTYPE a [<!ENTITY x "boom">]><a b="1 &amp; 2">&x;<c/></a>').attrs.b, '1 & 2');
  assert.equal(parseXml('no'), null);
});

// ------------------------------------------------------------ tables
const XLSX = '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';
const DOCX = 'UEsDBBQAAAAIAAAAIVgLBOOC3AAAAAwEAAARAAAAd29yZC9kb2N1bWVudC54bWytk8sKwjAQRX9lcB/Thrqw1IIoulCxWMR1TAMW+yKNVv9eU/GB1sKgmztZzEk4E8ar3CgXh1RmGk5pkpVuNeicOr5Xuds8OptamFAmtL/iYg9Dj5qzSVVn3aG3SV1uneKdXDdA9N742T6Wx1hIHLPII5ngkFCqmLcw9CH0RYs5uAeDgDSNr4VgDhS50lBwLXbXzLCOv9gx5Dg3WLtRn1nWnDAnIM4Uh06WI/sHN5sg5dZBiLULU640uYJg9yzrz99GHzv3is3kGeISuAa9kxDJct9tvum23vS5//4FUEsBAhQAFAAAAAgAAAAhWAsE44LcAAAADAQAABEAAAAAAAAAAAAAAIABAAAAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAABAAEAPwAAAAsBAAAAAA==';
const bytes = (b) => Uint8Array.from(Buffer.from(b, 'base64')).buffer;
const csv = (text, name = '') => { const t = { name, rows: parseCsv(text) }, g = guess(t); return { t, g, draft: tableDraft(t, g, name) }; };

test('a cable list exported from here reads back the same', () => {
  const { g, draft } = csv('Label,From,From port,To,To port,Type,Colour,VLAN,Note\r\nC-1,SW1,Port 3,PP-A,Port 3,Cat 6A,blue,10,"in, the ""tray"""\r\n,SW1,SFP 1,SW2,SFP 1,Fibre OM4,aqua,,\r\n');
  assert.deepEqual(g.roles, ['label', 'dev1', 'port1', 'dev2', 'port2', 'type', 'color', 'vlan', 'note']);
  const site = blankSite('T'), p = plan(site, merge([draft]));
  assert.deepEqual(p.cables.map(c => [c.a.id, c.b.id, c.type, c.color, c.vlan, c.on]), [['3', '3', 'cat6a', 'blue', 10, true], ['sfp1', 'sfp1', 'om4', 'aqua', null, true]]);
  build(site, p);
  assert.deepEqual([site.cables[0].label, site.cables[0].note, site.cables[0].vlan], ['C-1', 'in, the "tray"', 10]);
});

test('a port map in Excel: title above, panel in the middle, words for what is there', async () => {
  const sheets = await readXlsx(bytes(XLSX));
  assert.deepEqual(sheets.map(s => s.name), ['Floor 2']);
  const g = guess(sheets[0]), site = blankSite('T'), p = plan(site, merge([tableDraft(sheets[0], g, 'ports.xlsx')]));
  assert.deepEqual(g.roles, ['port1', 'desc', 'vlan', 'via']);
  assert.deepEqual(p.devices.map(d => [d.name, d.kind]).sort(), [['Lobby AP', 'ap'], ['PP1', 'panel'], ['Printer 2nd floor', 'printer'], ['SW-2F', 'switch'], ['Uplink to SW-CORE port 24', 'switch']].sort());
  build(site, p);
  const sw = site.devices.find(d => d.name === 'SW-2F'), end = trace(indexOf(site), sw.id, '1').at(-1);
  assert.equal(site.devices.find(d => d.id === end.dev).name, 'Printer 2nd floor');      // through the panel
  const with2 = plan(site, merge([tableDraft(sheets[0], g), { devices: [{ key: 'c', name: 'SW-CORE', kind: 'switch', sure: 1 }] }]));
  assert.ok(cable(with2, 'SW-2F', 'SW-CORE'));
});

test('a rack layout in Word', async () => {
  const { tables, text } = await readDocx(bytes(DOCX));
  assert.match(text, /Key is at the desk/);
  const site = blankSite('T');
  build(site, plan(site, merge([tableDraft(tables[0])])));
  assert.deepEqual(site.racks.map(r => r.name), ['Rack A']);
  assert.deepEqual(site.devices.map(d => [d.name, d.u]).sort(), [['PP-A', 24], ['SW-A', 22], ['UPS-A', 1]]);
});

test('jacks, repeated names, headings between rows and blanks', () => {
  const { draft } = csv('Switch;Port;Patch panel port;Wall jack;Connected device;Location\nSW1;1;A-1;2-01;PC;Room 201\n;2;A-2;2-02;PC;Room 201\n;3;;;spare;\nSW1;4;A-4;2-04;NAS;Closet\n');
  const site = blankSite('T'), p = plan(site, merge([draft]));
  build(site, p);
  assert.deepEqual(site.devices.map(d => d.name).sort(), ['Jack 2-01', 'Jack 2-02', 'Jack 2-04', 'NAS', 'PC', 'PC 2', 'Panel A', 'SW1']);
  assert.deepEqual(site.rooms.map(r => r.name).sort(), ['Closet', 'Room 201']);
  const ix = indexOf(site), sw = site.devices.find(d => d.name === 'SW1');
  assert.equal(ix.dev.get(trace(ix, sw.id, '2').at(-1).dev).name, 'PC 2');
  assert.equal(site.cables.length, 9);
});

test('no headings, pasted tabs, Markdown, joined cells', () => {
  assert.deepEqual(guess({ rows: parseCsv('SW1\t1\tSW2\t2\nSW1\t3\tSW4\t4\n') }), { head: -1, roles: ['dev1', 'port1', 'dev2', 'port2'] });
  const m = mdTables('## Closet\n\n| From | To |\n| --- | --- |\n| SW1 Gi1/0/3 | [[dev:x|SW2]] port 4 |\n\nEnd');
  const p = plan(blankSite('T'), merge([tableDraft(m[0])]));
  assert.deepEqual([p.cables[0].a.d.name, p.cables[0].a.id, p.cables[0].b.d.name, p.cables[0].b.id], ['SW1', '3', 'SW2', '4']);
  assert.deepEqual([splitEnd('PP1-12', true), splitEnd('Desk 4'), splitEnd('SW1: 7'), splitEnd('sw-core Te1/1/1')], [['PP1', '12'], ['Desk 4', ''], ['SW1', '7'], ['sw-core', 'Te1/1/1']]);
  assert.deepEqual(['Cat 6A', 'CAT6', 'cat5e', 'OM4 LC-LC', 'single mode', 'Twinax', 'string'].map(cableType), ['cat6a', 'cat6', 'cat5e', 'om4', 'os2', 'dac', undefined]);
});

test('an inventory fills in what is missing and touches nothing else', () => {
  const site = blankSite('T');
  build(site, plan(site, merge([csv('Name,Model\nSW1,C9200-24T\nSRV1,PowerEdge R650').draft])));
  site.devices[0].ip = '10.0.0.9';
  const p = plan(site, merge([csv('Hostname,IP address,Serial number\nsw1.corp.example,10.0.0.1,ABC\nSRV1,10.0.0.2,DEF').draft]));
  assert.deepEqual(p.devices.map(d => d.status), ['adds', 'adds']);
  assert.match(p.devices[0].differs, /10\.0\.0\.9/);
  build(site, p);
  assert.deepEqual(site.devices.map(d => [d.name, d.ip, d.serial]), [['SW1', '10.0.0.9', 'ABC'], ['SRV1', '10.0.0.2', 'DEF']]);
});

// ------------------------------------------------------------ what Claude read
test('an answer about a photo becomes a draft, whatever is in it', () => {
  const dev1 = (id, name, kind, more = {}) => ({ id, name, kind, maker_and_model: null, rj45_ports: null, sfp_ports: null, height_u: null, rack: null, u: null, order_from_top: null, room: null, ip: null, mac: null, serial: null, box: null, evidence: 'seen', confidence: 0.9, ...more });
  const cab = (from_device, from_port, to_device, to_port, more = {}) => ({ from_device, from_port, to_device, to_port, color: 'blue', type: null, label: null, vlan: null, box: null, evidence: 'followed it', confidence: 0.8, ...more });
  const answer = { summary: '', devices: [dev1('d1', null, 'switch', { rj45_ports: 24, sfp_ports: 4, order_from_top: 2, box: { image: 1, x1: 100, y1: 50, x2: 900, y2: 150 } }), dev1('d2', 'PP-A', 'panel', { rj45_ports: 24, order_from_top: 1 }), dev1('d3', null, 'switch'), dev1('d4', null, 'spaceship')],
    cables: [cab('d1', '3', 'd2', '3'), cab('d1', '4', null, null, { color: 'red' }), cab('d1', null, 'd2', '9'), cab('d1', '1', 'd9', null), cab('d8', '1', 'd1', '2')], vlans: [], not_readable: ['The lower half is blurry'] };
  const d = merge([aiDraft(answer, [{ w: 1000, h: 500 }])]), site = blankSite('T');
  assert.deepEqual(d.devices.map(x => x.name), ['Switch', 'PP-A', 'Switch 2', 'Other rack gear']);      // a kind nobody knows isn't lost
  assert.deepEqual(d.devices[0].pic, { i: 0, x: 0.1, y: 0.1, w: 0.8, h: 0.2 });
  let p = plan(site, d);
  assert.deepEqual(p.cables.map(c => c.status), ['new', 'loose', 'noport', 'loose']);
  // the person says where the red one goes, and which port the third is in
  p = plan(site, d, { to: { c1: p.devices[2].key }, ports: { 'c1:b': '7', 'c2:a': '9' }, on: {} });
  assert.deepEqual(p.cables.map(c => c.status), ['new', 'new', 'new', 'loose']);
  build(site, p);
  assert.equal(site.cables.length, 3);
  const at = (n) => site.devices.find(x => x.name === n).u;
  assert.ok(at('PP-A') > at('Switch'), 'in the order they hang');
  assert.doesNotThrow(() => [null, {}, { devices: [null, {}], cables: [null, {}] }, { devices: 'x' }].forEach(a => plan(site, merge([aiDraft(a)]))));
});

test('a loose end can go to something already on the map', () => {
  const site = blankSite('T');
  build(site, plan(site, merge([csv('Name\nNAS-1\nNAS-2').draft])));
  const d = merge([{ devices: [{ key: 's', name: 'SW1', kind: 'switch', sure: 1 }], cables: [{ a: { dev: 's', port: '5' }, b: { dev: null } }] }]), nas = site.devices[1];
  build(site, plan(site, d, { to: { c0: 'site.' + nas.id } }));
  assert.equal(site.devices.length, 3);
  assert.equal(site.cables[0].b.d, nas.id);
});

test('pictures are sent at a size that isn\'t shrunk again', () => {
  for (const [w, h] of [[4032, 3024], [3024, 4032], [8000, 600], [640, 480], [2576, 2576], [1, 9000]]) {
    const [a, b] = fitSize(w, h);
    assert.ok(Math.max(a, b) <= 2576 && Math.ceil(a / 28) * Math.ceil(b / 28) <= 4784 && a >= 1 && b >= 1, `${w}x${h}`);
  }
  assert.deepEqual(fitSize(640, 480), [640, 480]);
});

test('secrets are taken out of text before it is sent', () => {
  const t = scrub('hostname X\nenable secret 9 $9$abc\nsnmp-server community pubLIC ro\n set psksecret ENC zzTop==\n<password>hunter2</password>\n{"x_passphrase": "hunter3", "name": "AP"}\n-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----\nusername bob password 7 0822455D\nWi-Fi password: hunter4\nPort 3 | Printer');
  assert.ok(!/abc|pubLIC|zzTop|hunter|0822/.test(t), t);
  assert.match(t, /hostname X[\s\S]*"name": "AP"[\s\S]*Port 3 \| Printer/);
});

test('a port map, a photo and a config of one switch: the config knows its ports', () => {
  const map = csv('Switch,Port,Connected device\nSW-2F,1,NAS\nSW-2F,2,Printer').draft, photo = aiDraft({ devices: [{ id: 'd', name: 'SW-2F', kind: 'switch', rj45_ports: 20, confidence: 0.9 }], cables: [] });
  const cdp = readConfig('SW1#show cdp neighbors detail\nDevice ID: SW-2F\nPlatform: cisco WS-C2960X-48TS-L,  Capabilities: Switch\nInterface: GigabitEthernet1/0/20,  Port ID (outgoing port): GigabitEthernet1/0/49\n').draft;
  for (const l of [[map, photo, cdp], [cdp, photo, map], [photo, map, cdp]]) {
    const p = plan(blankSite('T'), merge(l)), d = p.devices.find(x => x.name === 'SW-2F'), c = cable(p, 'SW1', 'SW-2F');
    assert.deepEqual([d.model.rj, d.model.sfp, [c.a, c.b].find(e => e.d === d).id], [48, 4, 'sfp1']);
  }
});

test('a second photo of the same rack finds the unlabelled firewall again', () => {
  const a = { devices: [{ id: '1', name: 'SW1', kind: 'switch', confidence: 0.9 }, { id: '2', name: null, kind: 'firewall', confidence: 0.9 }], cables: [{ from_device: '1', from_port: '24', to_device: '2', to_port: 'WAN 1', confidence: 0.9 }, { from_device: '1', from_port: '24', to_device: null, confidence: 0.9 }] };
  const site = blankSite('T'), d = merge([aiDraft(a)]);
  build(site, plan(site, d));
  const p = plan(site, d);
  assert.deepEqual([...p.devices, ...p.cables].map(x => x.status), ['same', 'same', 'same', 'same']);
});

test('neighbour tables from Aruba and Arista', () => {
  const cx = readConfig('cx1# show lldp neighbor-info\n\nLLDP Neighbor Information\n=========================\n\nLOCAL-PORT  CHASSIS-ID         PORT-ID     PORT-DESC      TTL   SYS-NAME\n---------------------------------------------------------------------\n1/1/25      00:fd:45:67:aa:80  1/1/26      1/1/26         120   cx2\n').draft;
  assert.deepEqual([cx.devices[0].name, cx.cables[0].a.port, cx.cables[0].b.port, dev(cx, 'cx2').kind], ['cx1', '1/1/25', '1/1/26', 'switch']);
  const hp = readConfig('HP-2F# show lldp info remote-device\n\n LLDP Remote Devices Information\n\n  LocalPort | ChassisId                 PortId PortDescr SysName\n  --------- + ------------------------- ------ --------- ----------------------\n  25        | 00 9c 02 d5 1b 40         49     49        HP-CORE\n').draft;
  assert.deepEqual([hp.devices[0].name, hp.cables[0].a.port, hp.cables[0].b.port, !!dev(hp, 'HP-CORE')], ['HP-2F', '25', '49', true]);
  const eos = readConfig('ar1#show lldp neighbors\nLast table change time   : 0:01:00 ago\n\nPort       Neighbor Device ID               Neighbor Port ID           TTL\nEt1        ar2                              Ethernet3                  120\nEt49/1     spine1                           Ethernet5/1                120\n').draft;
  const p = plan(blankSite('T'), merge([eos]));
  assert.deepEqual(p.cables.map(c => [c.a.id, c.b.d.name, c.b.id]), [['1', 'ar2', '3'], ['sfp1', 'spine1', '1']]);
});

test('an answer copied out of the Claude app', () => {
  const a = { summary: 'x', devices: [{ id: 1, name: 'SW1', kind: 'switch', picture: 2, confidence: 0.9 }, { id: 2, name: 'Box', kind: 'toaster', picture: 9 }], cables: [{ from_device: '1', from_port: '3', to_device: '2', to_port: '1', color: 'pink', type: 'string', picture: 1, confidence: 0.9 }, { from_device: 1, from_port: '4', to_device: null, color: 'blue' }], vlans: [], not_readable: [] };
  const json = JSON.stringify(a, null, 2), pics = [{ w: 10, h: 10 }, { w: 10, h: 10 }];
  for (const t of [json, '```json\n' + json + '\n```', 'Here is what I see {roughly}:\n\n```json\n' + json + '\n```\nThe {rest} was dark.', 'Sure!\n' + json + '\nDone.']) {
    const d = aiDraft(readAnswer(t), pics, 3);
    assert.deepEqual(d.devices.map(x => [x.name, x.kind, x.pic]), [['SW1', 'switch', { i: 4 }], ['Box', 'other', null]]);
    assert.deepEqual(d.cables.map(c => [c.b.dev !== null, c.color, c.type, c.pic]), [[true, '', '', { i: 3 }], [false, 'blue', '', null]]);
    const site = blankSite('T');
    build(site, plan(site, merge([d])));
    assert.equal(site.cables.length, 1);
  }
  assert.throws(() => readAnswer(json.slice(0, -40)), /isn't complete/);
  assert.throws(() => readAnswer('I can\'t see any gear'), /no list/);
  assert.throws(() => readAnswer(JSON.stringify(blankSite('T'))), /isn't complete/);
});

test('the question for the Claude app has the names, and the text without its passwords', () => {
  const t = askText('BASE', { known: ['SW1', 'NAS'], hint: ' left rack ', texts: [{ name: 'notes.txt', text: 'port 3 is the NAS\nWi-Fi password: hunter4' }] });
  assert.match(t, /^BASE\n\n[\s\S]*SW1\nNAS[\s\S]*left rack[\s\S]*port 3 is the NAS/);
  assert.ok(!t.includes('hunter4'));
  assert.equal(askText('BASE'), 'BASE');
});

test('the file from /map-rack is known from other JSON', () => {
  const answer = { devices: [{ id: 'd1', name: 'SW1', kind: 'switch', picture: 2, evidence: 'label' }], cables: [] };
  const got = readImport(JSON.stringify({ ratsnest_import: 1, answer, pictures: [{ name: 'a', data: 'x' }, { name: 'b', data: 'y' }, { name: 'c' }] }));
  assert.deepEqual([got.pictures.map(p => p.name), got.answer.devices[0].box.image], [['a', 'b'], 2]);
  assert.equal(readImport(JSON.stringify(answer)).pictures.length, 0);
  for (const other of ['', 'hostname x', '{oops', '{"data":[{"mac":"x"}]}', JSON.stringify(blankSite('T')), '{"devices":[{"name":"a"}],"cables":[]}']) assert.equal(readImport(other), null);
  assert.throws(() => readImport('{"ratsnest_import":1}'), /isn't complete/);
});

test('WAN ports that only a cable tells of, and two small boxes in one rack unit', () => {
  const d = (id, name, kind, rj45_ports, more = {}) => ({ id, name, kind, rj45_ports, sfp_ports: 0, confidence: 0.9, ...more }), c = (from_device, from_port, to_device, to_port) => ({ from_device, from_port, to_device, to_port, confidence: 0.9 });
  for (const [rj, sfp, model] of [[8, 2, 'fw'], [10, 2, 'fw'], [null, null, 'fw'], [4, 0, undefined]]) {
    const a = { devices: [d('f', 'FW', 'firewall', rj, { sfp_ports: sfp, u: 17 }), d('i', 'ISP', 'isp', 2, { u: 15 }), d('l', 'LTE', 'router', 1, { u: 15 })], cables: [c('f', 'WAN 1', 'i', '1'), c('f', 'WAN2', 'l', '1')] };
    const site = blankSite('T'), p = plan(site, merge([aiDraft(a)]));
    assert.deepEqual(p.cables.map(x => [x.status, x.a.id]), [['new', 'wan1'], ['new', 'wan2']], `${rj} ports`);
    assert.equal(p.devices[0].model.id, model);
    build(site, p);
    assert.deepEqual(site.devices.map(x => [x.name, x.u, x.slot]).sort(), [['FW', 17, undefined], ['ISP', 15, 0], ['LTE', 15, 1]]);
    assert.deepEqual(plan(site, merge([aiDraft(a)])).cables.map(x => x.status), ['same', 'same']);
  }
  // one WAN port without a number, on something whose ports nobody counted
  const p = plan(blankSite('T'), merge([csv('From,From port,To,To port\nRouter,WAN,Modem,1').draft]));
  assert.deepEqual([p.cables[0].status, p.cables[0].a.id], ['new', 'wan1']);
  // two big switches in the same unit are a mistake, not half as wide
  assert.ok(plan(blankSite('T'), merge([aiDraft({ devices: [d('a', 'A', 'switch', 24, { u: 3 }), d('b', 'B', 'switch', 24, { u: 3 })], cables: [] })])).devices.every(x => !x.model.half));
});
test('a row of leads whose port numbers nobody could read stays a row of leads', () => {
  const d = (id, kind, n, o) => ({ id, name: null, kind, rj45_ports: n, sfp_ports: 0, order_from_top: o, confidence: 0.8 }), c = (from_port, to_port) => ({ from_device: 'p', from_port, to_device: 's', to_port, confidence: 0.65 });
  const a = { devices: [d('p', 'panel', 24, 1), d('s', 'switch', 48, 2)], cables: [c('1', '1'), c('2', '3'), c(null, null), c(null, null), c(null, null)] };
  const p = plan(blankSite('T'), merge([aiDraft(a)]));
  assert.deepEqual(p.cables.map(x => x.status), ['new', 'new', 'noport', 'noport', 'noport']);
  assert.deepEqual(p.cables.map(x => x.on), [true, true, false, false, false], 'counted leads start ticked');
  // the same lead read off two sources is still one
  const twice = plan(blankSite('T'), merge([aiDraft({ ...a, devices: a.devices.map(x => ({ ...x, name: x.id })) }), aiDraft({ ...a, devices: a.devices.map(x => ({ ...x, name: x.id })), cables: a.cables.slice(0, 2) })]));
  assert.equal(twice.cables.filter(x => x.status === 'new').length, 2);
});

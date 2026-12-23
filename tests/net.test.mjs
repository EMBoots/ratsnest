import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN, portOf, portsOf } from '../app/js/catalog.js';
import { blankSite, demoSite } from '../app/js/demo.js';
import { checks, farEnd, fitsAt, indexOf, links, outage, pathOut, simulate, slots, trace, traceCable, weakSpots } from '../app/js/net.js';

const ix = indexOf(demoSite());
const devs = (steps) => steps.filter(s => s.dev).map(s => s.dev).filter((d, i, a) => d !== a[i - 1]);

test('every model has ports with their own ids, inside its own front', () => {
  for (const m of BUILTIN) {
    const ps = portsOf(m), w = m.half ? 206 : 440;
    assert.equal(new Set(ps.map(p => p.id)).size, ps.length, m.id);
    if (m.u) for (const p of ps) { assert.ok(Math.abs(p.x) < w / 2 - 3, `${m.id} ${p.id} at ${p.x}`); assert.ok(Math.abs(p.y) < m.u * 44.45 / 2 - 5, `${m.id} ${p.id} y`); }
    for (const a of ps) for (const b of ps) if (a !== b && a.face === b.face && m.u) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 12, `${m.id}: ${a.id} on top of ${b.id}`);
  }
});
test('the demo only uses ports that exist, once each', () => {
  const used = new Set();
  for (const c of ix.site.cables) for (const e of [c.a, c.b]) {
    assert.ok(ix.dev.has(e.d), e.d);
    assert.ok(portOf(ix.model.get(e.d), e.p), `${e.d}:${e.p}`);
    assert.ok(!used.has(e.d + ':' + e.p), `${e.d}:${e.p} twice`);
    used.add(e.d + ':' + e.p);
  }
  for (const ids of slots(ix).values()) assert.equal(ids.length, 1);
});
test('a trace goes through the panel and the jack, from anywhere on the run', () => {
  const want = ['sw-a1', 'pp-a', 'jack-s1', 'pc-s1'];
  assert.deepEqual(devs(trace(ix, 'sw-a1', '7')), want);
  assert.deepEqual(devs(trace(ix, 'pc-s1', 'eth')), [...want].reverse());
  assert.deepEqual(devs(trace(ix, 'pp-a', '7')).sort(), [...want].sort());
  assert.deepEqual(devs(trace(ix, 'pp-a', '7r')).sort(), [...want].sort());
  const c = ix.at.get('pp-a:7r').id;
  assert.deepEqual(devs(traceCable(ix, c)).sort(), [...want].sort());
  assert.equal(farEnd(ix, 'sw-a1', '7').dev, 'pc-s1');
  assert.equal(farEnd(ix, 'sw-a1', '20'), null);
});
test('everything in the demo is powered; the badly plugged camera is not', () => {
  const s = simulate(ix);
  assert.deepEqual([...ix.dev.keys()].filter(d => !s.powered.has(d)), ['cam-closet']);
});
test('losing one internet line costs nothing behind it, losing the firewall cuts everything', () => {
  assert.deepEqual(outage(ix, new Set(['modem'])), { dark: [], cut: [] });
  const o = outage(ix, new Set(['fw']));
  assert.ok(o.cut.includes('pc-s1') && o.cut.includes('srv-1') && !o.dark.length);
});
test('power: the core survives one UPS, phones die with their switch', () => {
  const a = outage(ix, new Set(['ups-a']));
  assert.ok(!a.dark.includes('sw-core') && !a.dark.includes('srv-1'));
  assert.ok(a.dark.includes('fw') && a.dark.includes('ph-f1') && a.dark.includes('ap-front'));
  const sw = outage(ix, new Set(['sw-a1']));
  assert.ok(sw.dark.includes('ph-f1') && sw.cut.includes('pc-f1') && sw.cut.includes('pc-s1'));
});
test('pulling a panel or one cable cuts just what runs through it', () => {
  const c = ix.at.get('sw-a1:7').id;
  assert.deepEqual(outage(ix, new Set([c])).cut, ['pc-s1']);
  assert.ok(outage(ix, new Set(['pp-b'])).dark.includes('ap-meet'));
});
test('the way out from a desk ends at a modem', () => {
  const p = pathOut(ix, 'pc-w1');
  assert.ok(p.ok);
  assert.deepEqual(p.devs.filter(d => !d.startsWith('pp') && !d.startsWith('jack')), ['pc-w1', 'sw-ws', 'sw-core', 'fw', 'modem']);
  assert.equal(p.cables[0], ix.at.get('pc-w1:eth').id);
});
test('weak spots put the core or the firewall on top', () => {
  assert.ok(['sw-core', 'fw', 'pdu-a', 'ups-a'].includes(weakSpots(ix)[0].id));
  assert.ok(links(ix).length > 40);
});
test('checks find what was planted in the demo', () => {
  const t = checks(ix).map(c => c.text).join('\n');
  assert.match(t, /Camera Closet needs PoE/);
  assert.match(t, /both have 10\.0\.10\.61/);
  assert.match(t, /Camera Open office is flagged/);
  assert.match(t, /what powers SW-WORKSHOP/);
  assert.match(t, /LTE backup was last checked 320 days ago/);
});
test('rack space, loops and empty sites', () => {
  const m = BUILTIN.find(m => m.id === 'srv2'), half = BUILTIN.find(m => m.id === 'sw8p'), taken = slots(ix);
  assert.ok(fitsAt(ix, taken, m, 'rack-net', 7));
  assert.ok(!fitsAt(ix, taken, m, 'rack-net', 24) && !fitsAt(ix, taken, m, 'rack-net', 18) && !fitsAt(ix, taken, half, 'rack-net', 15, 1));
  const s = blankSite('loop');
  s.devices.push({ id: 'p', name: 'P', model: 'pp24' }, { id: 'q', name: 'Q', model: 'pp24' });
  s.cables.push({ id: 'x', a: { d: 'p', p: '1' }, b: { d: 'q', p: '1' } }, { id: 'y', a: { d: 'q', p: '1r' }, b: { d: 'p', p: '1r' } });
  const li = indexOf(s);
  assert.ok(trace(li, 'p', '1').length < 12);
  assert.deepEqual(links(li), []);
  assert.deepEqual(checks(indexOf(blankSite('empty'))), []);
});

// The 3D view: rooms, racks, devices, ports and every cable. It draws what it's told (setSite, setLook) and reports what people point
// at (onPick, onHover, onPlace); it never changes the site itself.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BODY_W, HALF_W, JACKETS, RACK_W, U, isRacked, portOf, portsOf, unitWidth } from './catalog.js';
import { fitsAt, key, slots } from './net.js';
import { MM, ON_WALL, SCALE, SIZE, atLeast, bezier, endpointMeshes, faceTexture, floorText, railTexture, rounded, socketTexture, tube } from './shapes.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const RACKS = { cabinet: { w: 0.6, d: 0.95, front: 0.36, base: 0.08, y: 0 }, open: { w: 0.52, d: 0.5, front: 0.1, base: 0.06, y: 0 }, wall: { w: 0.6, d: 0.5, front: 0.17, base: 0.045, y: 1.15 } };
export const rackSpec = (r) => RACKS[r.kind] || RACKS.cabinet;
export const rackHeight = (r) => r.u * U * MM + rackSpec(r).base * 2;
const CEILING = 2.74;
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class Viewer {
  constructor(el, on = {}) {
    this.el = el;
    this.on = { pick() {}, hover() {}, place() {}, frame() {}, ...on };
    this.look = { sel: null, hot: null, xray: false, gone: new Set(), dark: new Set(), cut: new Set(), ports: () => 'free', colorOf: (c) => JACKETS[c.color] || JACKETS.grey, cables: true, runs: true };
    const r = this.r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    el.append(r.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.02, 200);
    this.camera.position.set(3, 12, 17);
    const c = this.controls = new OrbitControls(this.camera, r.domElement);
    Object.assign(c, { enableDamping: true, dampingFactor: 0.12, minDistance: 0.12, maxDistance: 60, maxPolarAngle: Math.PI * 0.56, zoomToCursor: true, zoomSpeed: 1.2 });
    c.target.set(0, 0.5, 0);
    c.addEventListener('change', () => this.redraw());
    c.addEventListener('start', () => { this.fly = null; this.keep = null; });

    this.scene.add(this.sky = new THREE.HemisphereLight('#f6f5fa', '#8a8694', 2.3));
    const sun = this.sun = new THREE.DirectionalLight('#ffffff', 2.1);
    sun.position.set(5, 14, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun, sun.target);
    const back = new THREE.DirectionalLight('#dfe6ff', 0.9);
    back.position.set(-6, 5, -9);
    this.scene.add(back);
    // a lamp on the camera, so whatever you fly up to (the back of a rack, too) is lit
    this.lamp = new THREE.DirectionalLight('#ffffff', 1.5);
    this.scene.add(this.lamp, this.lamp.target);

    this.sockets = Object.fromEntries(['rj45', 'sfp', 'c13', 'c14', 'con'].map(k => [k, socketTexture(k)]));
    this.faces = new Map();
    this.rails = new Map();
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.clock = new THREE.Clock();
    const dom = r.domElement;
    let down = null, moveEv = null;
    dom.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    dom.addEventListener('pointerup', e => {
      const click = down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5;
      down = null;
      if (!click || e.button !== 0) return;
      if (this.placing) return this._drop(e);
      this.on.pick(this.hit(e), e);
    });
    dom.addEventListener('dblclick', () => { if (!this.placing && this.look.sel) this.frame(this.look.sel); });
    dom.addEventListener('pointermove', e => {
      if (!moveEv) requestAnimationFrame(() => { const ev = moveEv; moveEv = null; if (!ev || ev.buttons) return; if (this.placing) this._ghost(ev); else { const h = this.hit(ev); dom.style.cursor = h ? 'pointer' : ''; this.on.hover(h, ev); } if (this.wire) this._wireTo(ev); });
      moveEv = e;
    });
    dom.addEventListener('pointerleave', () => { moveEv = null; this.on.hover(null); });
    new ResizeObserver(() => this.resize()).observe(el);
    this.theme();
    this.resize();
    const loop = () => { requestAnimationFrame(loop); this._tick(); };
    loop();
  }
  redraw() { this.stale = true; }
  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.r.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.keep) { const again = this.keep; again(); if (this.fly) { this.camera.position.copy(this.fly.p1); this.controls.target.copy(this.fly.t1); this.fly = null; } this.keep = again; }
    atLeast.px.value = 2 * Math.tan(this.camera.fov * Math.PI / 360) / h;
    this.redraw();
  }
  theme() {
    this.colors = { bg: css('--viewport'), grid: css('--vp-grid'), floor: css('--vp-floor'), wall: css('--vp-wall'), text: css('--vp-ink'), accent: css('--accent'), dark: css('--red'), cut: css('--amber'), up: css('--green') };
    this.scene.background = new THREE.Color(this.colors.bg);
    if (this.ix) this.setSite(this.ix);
    this.redraw();
  }
  _tick() {
    const dt = Math.min(0.05, this.clock.getDelta());
    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, (performance.now() - f.at) / 1000 / f.time);     // by the clock, so a slow machine gets there just as soon
      const k = 1 - (1 - f.t) ** 3;
      this.camera.position.lerpVectors(f.p0, f.p1, k);
      this.controls.target.lerpVectors(f.t0, f.t1, k);
      if (f.t === 1) this.fly = null;
      this.redraw();
    }
    this.controls.update();
    if (this.pulse) { this.pulse.at += dt; this._movePulses(); this.redraw(); }
    if (!this.stale || !this.el.clientWidth) return;
    this.stale = false;
    this.lamp.position.copy(this.camera.position);
    this._clearWalls();
    this.lamp.target.position.copy(this.controls.target);
    this.r.render(this.scene, this.camera);
    this.on.frame();
  }

  // ---------------------------------------------------------- building the scene
  setSite(ix) {
    this.ix = ix;
    if (this.world) { this.scene.remove(this.world); this.world.traverse(o => { o.geometry?.dispose(); for (const m of [o.material].flat()) if (m && !m.userData.shared) { if (m.userData.ownMap) m.map?.dispose(); m.dispose(); } o.dispose?.(); }); }
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.solid = [];           // what the pointer can hit
    this.body = new Map();     // device id → { mats, edges, box }
    this.mat = new Map();      // device id → matrix
    this.rackM = new Map();
    this._rooms();
    for (const r of ix.site.racks) this._rack(r);
    const used = new Set();
    for (const d of ix.site.devices) this._device(d, used);
    for (const [k, t] of this.faces) if (!used.has(k)) { t.dispose(); this.faces.delete(k); }
    this._ports();
    this._cables();
    this.setLook({});
  }
  _rooms() {
    const { rooms } = this.ix.site, C = this.colors, b = this.bounds();
    const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2, span = Math.max(b.max.x - b.min.x, b.max.z - b.min.z, 6);
    this.sun.position.set(cx + 5, 16, cz + 9);
    this.sun.target.position.set(cx, 0, cz);
    Object.assign(this.sun.shadow.camera, { left: -span * 0.75, right: span * 0.75, top: span * 0.75, bottom: -span * 0.75, near: 1, far: 50 });
    this.sun.shadow.camera.updateProjectionMatrix();
    const size = Math.ceil(span * 1.6 / 2) * 2, grid = new THREE.GridHelper(size, size, C.grid, C.grid);
    grid.material.transparent = true;
    grid.material.opacity = 0.5;
    grid.position.set(Math.round(cx), -0.03, Math.round(cz));
    this.world.add(grid);
    const wallMat = new THREE.MeshStandardMaterial({ color: C.wall, roughness: 0.95 });
    this.walls = [];
    this.wallMat = wallMat;
    this.glassWall = new THREE.MeshBasicMaterial({ color: C.wall, transparent: true, opacity: 0.13, depthWrite: false });
    rooms.forEach((r, i) => {
      const f = new THREE.Mesh(new THREE.BoxGeometry(r.w, 0.02, r.d), new THREE.MeshStandardMaterial({ color: new THREE.Color(C.floor).offsetHSL(0, 0, (i % 3 - 1) * 0.012), roughness: 1 }));
      f.position.set(r.x, -0.011, r.z);
      f.receiveShadow = true;
      f.userData.room = r.id;
      this.world.add(f);
      this.solid.push(f);
      const h = 0.34, t = 0.06;
      for (const [w, d, x, z] of [[r.w + t, t, 0, -r.d / 2], [r.w + t, t, 0, r.d / 2], [t, r.d + t, -r.w / 2, 0], [t, r.d + t, r.w / 2, 0]]) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
        m.position.set(r.x + x, h / 2 - 0.02, r.z + z);
        m.receiveShadow = m.castShadow = true;
        this.world.add(m);
        this.walls.push(m);
      }
      const text = floorText(r.name, C.text);
      const k = Math.min(1, (r.w - 0.5) / text.userData.w);
      text.scale.setScalar(k);
      text.position.set(r.x - r.w / 2 + 0.22 + text.userData.w * k / 2, 0.012, r.z + r.d / 2 - Math.min(0.8, r.d * 0.3));
      text.material.polygonOffset = true;
      text.material.polygonOffsetFactor = text.material.polygonOffsetUnits = -8;
      text.material.userData.ownMap = true;
      this.world.add(text);
    });
  }
  _rack(r) {
    const S = rackSpec(r), H = rackHeight(r), g = new THREE.Group();
    g.position.set(r.x, S.y, r.z);
    g.rotation.y = (r.rot || 0) * Math.PI / 180;
    const steel = new THREE.MeshStandardMaterial({ color: '#494b54', roughness: 0.7 });
    const add = (w, h, d, x, y, z, mat = steel) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; m.userData.rack = r.id; g.add(m); this.solid.push(m); return m; };
    const zf = S.d / 2, open = r.kind === 'open';
    if (!open) {
      for (const x of [-1, 1]) for (const z of [-1, 1]) add(0.03, H, 0.03, x * (S.w / 2 - 0.015), H / 2, z * (zf - 0.015));
      add(S.w, 0.022, S.d, 0, H - 0.011, 0);
      add(S.w, 0.03, S.d, 0, 0.015, 0);
      const smoke = new THREE.MeshStandardMaterial({ color: '#1b1c21', transparent: true, opacity: 0.42, roughness: 0.4, depthWrite: false, side: THREE.DoubleSide });
      for (const x of [-1, 1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(S.d - 0.06, H - 0.05), smoke); m.rotation.y = Math.PI / 2; m.position.set(x * (S.w / 2 - 0.004), H / 2, 0); g.add(m); }
      if (r.kind === 'wall') add(S.w, H, 0.012, 0, H / 2, -zf + 0.006, new THREE.MeshStandardMaterial({ color: '#2b2d33', roughness: 0.8 }));
    } else add(S.w, 0.04, S.d, 0, 0.02, 0);
    if (!this.rails.has(r.u)) this.rails.set(r.u, railTexture(r.u));
    const rh = r.u * U * MM, tex = this.rails.get(r.u);
    for (const x of [-1, 1]) {
      const map = x < 0 ? tex : tex.clone();
      if (x > 0) { map.wrapS = THREE.RepeatWrapping; map.repeat.x = -1; map.needsUpdate = true; }
      const rm = new THREE.MeshStandardMaterial({ map, roughness: 0.6 });
      // the numbers only read the right way round on the left rail
      if (x > 0) { map.offset.x = 0.99; map.repeat.x = -0.36; }
      add(x < 0 ? 0.032 : 0.02, rh, 0.004, x * (RACK_W / 2 * MM + (x < 0 ? 0.0125 : 0.0065)) , S.base + rh / 2, S.front - 0.006, rm);
      if (open) add(0.04, H, 0.05, x * 0.245, H / 2, S.front - 0.04);
    }
    this.world.add(g);
    g.updateMatrixWorld(true);
    this.rackM.set(r.id, g.matrixWorld.clone());
  }
  /** where a device stands: racked in its rack's frame, or on its own */
  matrixOf(d, m) {
    const M = new THREE.Matrix4();
    if (isRacked(m) && d.rack && this.rackM.has(d.rack)) {
      const S = rackSpec(this.ix.rack.get(d.rack));
      return M.copy(this.rackM.get(d.rack)).multiply(new THREE.Matrix4().makeTranslation((m.half ? (d.slot ? 1 : -1) * (BODY_W - HALF_W) / 2 : 0) * MM, S.base + (d.u - 1 + m.u / 2) * U * MM, S.front));
    }
    const k = SCALE[m.kind] || 1;
    // rack gear that isn't in a rack stands on the floor
    return M.compose(V(d.x || 0, isRacked(m) ? m.u * U * MM / 2 + (d.y || 0) : d.y ?? m.y ?? 0, d.z || 0), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), (d.rot || 0) * Math.PI / 180), V(k, k, k));
  }
  _face(name, m, face, used) {
    const k = JSON.stringify([name, face, m]);
    used.add(k);
    if (!this.faces.has(k)) this.faces.set(k, faceTexture(name, m, face));
    return this.faces.get(k);
  }
  _device(d, used) {
    const m = this.ix.model.get(d.id), M = this.matrixOf(d, m), g = new THREE.Group(), mats = [];
    g.matrixAutoUpdate = false;
    g.matrix.copy(M);
    this.mat.set(d.id, M);
    const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); g.add(o); mats.push(...[mat].flat()); return o; };
    let size, mid;
    if (isRacked(m)) {
      const w = unitWidth(m) * MM, h = (m.u * U - 1.2) * MM, dp = m.depth * MM, col = new THREE.Color(m.color).multiplyScalar(0.8);
      const side = new THREE.MeshStandardMaterial({ color: col, roughness: 0.65 });
      const backM = new THREE.MeshStandardMaterial({ map: this._face(d.name, m, 'back', used), roughness: 0.7 });
      const front = new THREE.MeshStandardMaterial({ map: this._face(d.name, m, 'front', used), roughness: 0.55 });
      const thin = m.kind === 'panel' || m.shelf ? 0.012 : h;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, m.kind === 'panel' ? h : thin, dp - 0.002), [side, side, side, side, side, backM]);
      body.position.set(0, m.shelf ? -h / 2 + 0.006 : 0, -dp / 2 - 0.001);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(m.half ? w : RACK_W * MM, m.shelf ? 0.02 : h, 0.002), [side, side, side, side, front, side]);
      plate.position.set(0, m.shelf ? -h / 2 + 0.01 : 0, -0.001);
      g.add(body, plate);
      mats.push(side, backM, front);
      size = V(m.half ? w : RACK_W * MM, h, dp);
      mid = V(0, 0, -dp / 2);
    } else {
      for (const o of endpointMeshes(m.kind)) { g.add(o); mats.push(o.material); }
      size = V(...(SIZE[m.kind] || SIZE.iot));
      mid = V(0, m.kind === 'pc' || m.kind === 'printer' ? size.y / 2 : m.kind === 'phone' ? size.y / 2 - 0.01 : 0, 0);
      const y = M.elements[13];
      if (y > 0.5 && m.kind !== 'phone') {     // a thin line down to the floor, so you can tell where a thing in the air is
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(M.elements[12], 0, M.elements[14]), V(M.elements[12], y, M.elements[14])]), new THREE.LineBasicMaterial({ color: this.colors.text, transparent: true, opacity: 0.35 }));
        const dot = new THREE.Mesh(new THREE.CircleGeometry(0.05, 20), new THREE.MeshBasicMaterial({ color: this.colors.text, transparent: true, opacity: 0.45 }));
        dot.rotation.x = -Math.PI / 2;
        dot.position.set(M.elements[12], 0.006, M.elements[14]);
        this.world.add(line, dot);
      }
    }
    const bx = new THREE.BoxGeometry(size.x + 0.004, size.y + 0.004, size.z + 0.006);
    const shell = new THREE.Mesh(bx, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.16, depthWrite: false }));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(bx), new THREE.LineBasicMaterial({ transparent: true }));
    shell.position.copy(mid);
    edges.position.copy(mid);
    edges.renderOrder = 4;
    shell.visible = edges.visible = false;
    for (const o of g.children) { o.castShadow = o.receiveShadow = true; o.userData.dev = d.id; this.solid.push(o); }
    // small things get an unseen, bigger box to click on
    if (!isRacked(m) && Math.max(size.x, size.y) < 0.3) { const t = new THREE.Mesh(new THREE.BoxGeometry(size.x + 0.06, size.y + 0.06, size.z + 0.06), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })); t.position.copy(mid); t.userData.dev = d.id; t.userData.fat = true; g.add(t); this.solid.push(t); }
    g.add(shell, edges);
    this.world.add(g);
    g.updateMatrixWorld(true);
    this.body.set(d.id, { mats, shell, edges, center: mid.clone().applyMatrix4(M), size: size.clone().multiplyScalar(SCALE[m.kind] || 1), color: mats.map(x => x.color?.clone()) });
  }
  /** a port's place in the world: { p: point, n: which way it faces } */
  anchor(dev, port) {
    const m = this.ix.model.get(dev), p = m && portOf(m, port), M = this.mat.get(dev);
    if (!p || !M) return null;
    return { p: V(p.x, p.y, p.z).multiplyScalar(MM).applyMatrix4(M), n: V(...p.n).transformDirection(M), spec: p, dev, M };
  }
  _ports() {
    const byKind = {}, leds = [], plugs = [], one = V(1, 1, 1), Z = V(0, 0, 1);
    for (const d of this.ix.site.devices) {
      const m = this.ix.model.get(d.id);
      for (const p of portsOf(m)) {
        if (!isRacked(m) && p.face === 'back') continue;       // inside the wall
        const a = this.anchor(d.id, p.id), q = new THREE.Quaternion().setFromUnitVectors(Z, a.n);
        if (a.n.z < -0.999) q.setFromAxisAngle(V(0, 1, 0), Math.PI);
        else if (isRacked(m)) { const e = new THREE.Matrix4().extractRotation(a.M); q.setFromRotationMatrix(e); if (p.face === 'back') q.multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI)); }
        const item = { dev: d.id, port: p.id, spec: p, a, q };
        (byKind[p.kind] ||= []).push(item);
        if (isRacked(m) && !p.power && !m.pass && p.kind !== 'con') leds.push(item);
        if (this.ix.at.has(key(d.id, p.id))) plugs.push(item);
      }
    }
    const DIM = { rj45: [11.8, 9.6], con: [11.8, 9.6], sfp: [13.8, 9.4], c13: [27, 20], c14: [27, 20] }, M = new THREE.Matrix4();
    const inst = (items, geo, mat, at, scale = () => one) => {
      const im = new THREE.InstancedMesh(geo, mat, items.length);
      items.forEach((it, i) => im.setMatrixAt(i, M.compose(at(it), it.q, scale(it))));
      im.userData.items = items;
      im.frustumCulled = false;
      this.world.add(im);
      return im;
    };
    for (const [k, items] of Object.entries(byKind)) {
      const shared = new THREE.MeshStandardMaterial({ color: '#5d6068', roughness: 0.6 });
      const im = inst(items, new THREE.BoxGeometry(DIM[k][0] * MM, DIM[k][1] * MM, 0.003), [shared, shared, shared, shared, new THREE.MeshStandardMaterial({ map: this.sockets[k], roughness: 0.6 }), shared], it => it.a.p.clone().addScaledVector(it.a.n, 0.0005));
      this.solid.push(im);
    }
    this.leds = leds.length ? inst(leds, new THREE.BoxGeometry(0.0034, 0.0017, 0.0012), new THREE.MeshBasicMaterial({ toneMapped: false }), it => {
      const up = V(0, 1, 0).applyQuaternion(it.q), rt = V(1, 0, 0).applyQuaternion(it.q), m = this.ix.model.get(it.dev), low = it.spec.row > 0 || !portsOf(m).some(p => p.row > 0 && p.face === it.spec.face);
      return it.a.p.clone().addScaledVector(up, (low ? -1 : 1) * 0.0066).addScaledVector(rt, 0.0032).addScaledVector(it.a.n, 0.0008);
    }) : null;
    this.plugs = plugs.length ? inst(plugs, new THREE.BoxGeometry(0.0105, 0.0085, 0.02), new THREE.MeshStandardMaterial({ roughness: 0.55 }), it => it.a.p.clone().addScaledVector(it.a.n, 0.009), it => (it.spec.power ? V(2.1, 1.9, 1.3) : one)) : null;
    if (this.plugs) this.solid.push(this.plugs);
  }

  // ---------------------------------------------------------- cables
  /** the points a cable goes through */
  route(c) {
    const A = this.anchor(c.a.d, c.a.p), B = this.anchor(c.b.d, c.b.p);
    if (!A || !B) return null;
    const lane = hash(c.id), da = this.ix.dev.get(c.a.d), db = this.ix.dev.get(c.b.d);
    const ra = isRacked(this.ix.model.get(da.id)) && da.rack, rb = isRacked(this.ix.model.get(db.id)) && db.rack;
    const out = (e, k) => e.p.clone().addScaledVector(e.n, k), stick = 0.05 + lane * 0.03;
    if (ra && ra === rb) {
      const inv = this.rackM.get(ra).clone().invert(), a = A.p.clone().applyMatrix4(inv), b = B.p.clone().applyMatrix4(inv);
      const same = A.spec.face === B.spec.face, dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (same && dist < 0.16) return { run: false, pts: bezier(A.p, out(A, 0.035 + dist * 0.45 + lane * 0.012), out(B, 0.035 + dist * 0.45 + lane * 0.012).add(V(0, -0.012, 0)), B.p) };
      const ch = this._channel(ra, a.x + b.x, lane), nz = (e) => (e.spec.face === 'front' ? 1 : -1);
      const oa = a.clone().setZ(a.z + nz(A) * stick), ob = b.clone().setZ(b.z + nz(B) * stick);
      return { run: false, pts: rounded([a, oa, V(ch, a.y, oa.z), V(ch, b.y, oa.z), V(ch, b.y, ob.z), ob, b], 0.035).map(p => p.applyMatrix4(this.rackM.get(ra))) };
    }
    const low = (e) => e.p.y < 1.5;
    const inWall = (e) => e.spec.face === 'back' && !isRacked(this.ix.model.get(e.dev));
    if (!ra && !rb && low(A) && low(B) && !inWall(A) && !inWall(B) && A.p.distanceTo(B.p) < 4) {
      const y = Math.min(A.p.y, B.p.y) > 0.6 ? Math.min(A.p.y, B.p.y) - 0.02 : 0.02, oa = out(A, 0.05), ob = out(B, 0.05);
      return { run: false, pts: rounded([A.p, oa, oa.clone().setY(y), ob.clone().setY(y), ob, B.p], 0.06) };
    }
    // through the building: up to the ceiling, along x, along z, down again
    const H = CEILING + lane * 0.07, jit = (hash(c.id + 'j') - 0.5) * 0.12;
    const riser = (e, rack) => {
      if (!rack) { const o = out(e, 0.04); return [e.p, o, o.clone().setY(H)]; }
      const m = this.rackM.get(rack), l = e.p.clone().applyMatrix4(m.clone().invert()), z = l.z + (e.spec.face === 'front' ? 1 : -1) * stick, ch = this._channel(rack, l.x, lane);
      const top = V(ch, 0, z).applyMatrix4(m).setY(H);
      return [e.p, V(l.x, l.y, z).applyMatrix4(m), V(ch, l.y, z).applyMatrix4(m), top];
    };
    const pa = riser(A, ra), pb = riser(B, rb), ta = pa[pa.length - 1], tb = pb[pb.length - 1];
    const zMid = (ra ? ta.z : rb ? tb.z : ta.z) + jit;
    const mid = ra || !rb ? [V(ta.x, H, zMid), V(tb.x, H, zMid)] : [V(ta.x, H, zMid), V(tb.x, H, zMid)];
    return { run: true, pts: rounded([...pa, ...mid, ...pb.reverse()], 0.09) };
  }
  /** where cables go up and down inside a rack: beside the devices, on the side they're nearest */
  _channel(rack, x, lane) {
    const S = rackSpec(this.ix.rack.get(rack));
    return (x < 0 ? -1 : 1) * (S.w > 0.55 ? 0.262 + lane * 0.022 : 0.275 + lane * 0.03);
  }
  _cables() {
    this.wires = new Map();
    this.jackets = new Map();
    this.wireGroup = new THREE.Group();
    this.world.add(this.wireGroup);
    for (const c of this.ix.site.cables) {
      const w = this.route(c);
      if (!w) continue;
      const fibre = /^om|^os/.test(c.type), r = c.type === 'power' ? 0.0036 : fibre ? 0.0016 : c.type === 'dac' ? 0.0024 : 0.0027;
      const mesh = new THREE.Mesh(tube(w.pts, w.run ? r * 1.25 : r), null);
      mesh.userData.cable = c.id;
      this.wireGroup.add(mesh);
      // sparser points are enough for finding the cable under the pointer
      this.wires.set(c.id, { ...w, mesh, c, r: w.run ? r * 1.25 : r });
    }
  }
  _jacket(color, state, r) {
    const k = color + state + r;
    if (!this.jackets.has(k)) {
      const o = { color, roughness: 0.5 };
      if (state === 'dim') Object.assign(o, { transparent: true, opacity: 0.1, depthWrite: false });
      if (state === 'off') Object.assign(o, { color: '#4a4850', transparent: true, opacity: 0.55 });
      if (state === 'run') Object.assign(o, { transparent: true, opacity: 0.5 });
      const m = atLeast(new THREE.MeshStandardMaterial(o), r, state === 'dim' || state === 'run' ? 0.4 : 0.62);
      m.userData.shared = true;
      this.jackets.set(k, m);
    }
    return this.jackets.get(k);
  }

  // ---------------------------------------------------------- what stands out
  /** sel, hot: { cables: [ids in order], devs: Set }, xray, gone / dark / cut: Sets, ports(dev, port) → up|poe|free|off, colorOf(cable), cables, runs */
  setLook(look) {
    Object.assign(this.look, look);
    const L = this.look, C = this.colors;
    if (!this.world) return;
    const hot = L.hot?.cables?.length ? new Set(L.hot.cables) : null, hotDevs = L.hot?.devs || new Set(), outage = L.gone.size > 0;
    for (const [id, b] of this.body) {
      const isSel = L.sel?.dev === id, gone = L.gone.has(id), dark = L.dark.has(id), cut = L.cut.has(id), ghost = L.xray || gone;
      b.mats.forEach((m, i) => {
        m.transparent = ghost;
        m.opacity = ghost ? (gone ? 0.15 : 0.2) : 1;
        m.depthWrite = !ghost;
        if (b.color[i]) m.color.copy(b.color[i]).multiplyScalar(dark || (cut && outage) ? 0.45 : 1);
        m.needsUpdate = true;
      });
      const tone = isSel ? C.accent : gone || dark ? C.dark : cut ? C.cut : hotDevs.has(id) ? C.accent : L.xray ? C.text : null;
      b.shell.visible = isSel || gone || dark || cut || hotDevs.has(id);
      b.edges.visible = !!tone;
      if (tone) { b.edges.material.color.set(tone); b.shell.material.color.set(tone); b.edges.material.opacity = isSel || gone || dark || cut ? 1 : 0.6; b.shell.material.opacity = isSel || gone ? 0.16 : dark || cut ? 0.22 : 0.07; }
      // selection shows through whatever is in front of it
      b.edges.material.depthTest = !isSel && !gone;
    }
    this.wireGroup.visible = L.cables;
    for (const [id, w] of this.wires) {
      const off = L.gone.has(id) || L.gone.has(w.c.a.d) || L.gone.has(w.c.b.d);
      w.mesh.visible = !w.run || L.runs || !!hot?.has(id);
      w.mesh.material = this._jacket(L.colorOf(w.c), off ? 'off' : hot && !hot.has(id) ? 'dim' : w.run ? 'run' : '', w.r);
    }
    const col = new THREE.Color();
    if (this.leds) {
      const tint = { up: C.up, poe: '#ffb02e', free: '#0a0a0c', off: '#5a1d1b' };
      this.leds.userData.items.forEach((it, i) => this.leds.setColorAt(i, col.set(tint[L.ports(it.dev, it.port)] || tint.free)));
      this.leds.instanceColor.needsUpdate = true;
    }
    if (this.plugs) {
      this.plugs.userData.items.forEach((it, i) => { const c = this.ix.at.get(key(it.dev, it.port)); col.set(L.colorOf(c)); if (L.gone.has(c.id)) col.set('#333'); this.plugs.setColorAt(i, col); });
      this.plugs.instanceColor.needsUpdate = true;
      this.plugs.visible = L.cables;
    }
    this._glow();
    this._portMark();
    this.redraw();
  }
  _clear(k) { if (!this[k]) return; this.scene.remove(this[k]); this[k].traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); this[k] = null; }
  /** the traced path: a wide soft line you can see through walls, with pulses running along it */
  _glow() {
    this._clear('glow');
    this.pulse = null;
    const ids = (this.look.hot?.cables || []).filter(id => this.wires.has(id));
    if (!ids.length) return;
    this.glow = new THREE.Group();
    const line = [];
    ids.forEach((id, i) => {
      const w = this.wires.get(id), c = w.c;
      const g = tube(w.pts, w.r);
      const wide = atLeast(new THREE.MeshBasicMaterial({ color: this.colors.accent, transparent: true, opacity: 0.3, depthTest: false, depthWrite: false }), w.r, 2.6);
      const core = atLeast(new THREE.MeshBasicMaterial({ color: this.colors.accent, transparent: true, opacity: 0.95, depthTest: false }), w.r, 0.9);
      const m1 = new THREE.Mesh(g, wide), m2 = new THREE.Mesh(g, core);
      m1.renderOrder = 5; m2.renderOrder = 6;
      this.glow.add(m1, m2);
      // which way along: towards the device it shares with the next cable, away from the one before
      const next = ids[i + 1] && this.ix.cable.get(ids[i + 1]), prev = i && this.ix.cable.get(ids[i - 1]);
      const touches = (x, d) => x && (x.a.d === d || x.b.d === d);
      const fwd = next ? touches(next, c.b.d) && !(touches(next, c.a.d) && prev && touches(prev, c.b.d)) : prev ? touches(prev, c.a.d) : true;
      line.push(...(fwd ? w.pts : [...w.pts].reverse()));
    });
    this.scene.add(this.glow);
    if (still() || line.length < 2) return;
    const len = [0];
    for (let i = 1; i < line.length; i++) len.push(len[i - 1] + line[i].distanceTo(line[i - 1]));
    const total = len[len.length - 1], n = Math.min(60, Math.max(2, Math.round(total / 0.8)));
    const im = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true }), n);
    im.renderOrder = 7;
    im.frustumCulled = false;
    this.glow.add(im);
    this.pulse = { im, line, len, total, n, at: 0 };
    this._movePulses();
  }
  _movePulses() {
    const { im, line, len, total, n, at } = this.pulse, M = new THREE.Matrix4(), q = new THREE.Quaternion(), p = V(0, 0, 0);
    const speed = Math.max(0.25, Math.min(1.6, total / 6));
    for (let i = 0, k = 1; i < n; i++) {
      const s = ((i / n) * total + ((at * speed) % (total / n))) % total;
      while (k < len.length - 1 && len[k] < s) k++;
      p.lerpVectors(line[k - 1], line[k], (s - len[k - 1]) / Math.max(1e-6, len[k] - len[k - 1]));
      const r = Math.max(0.0028, 2.2 * atLeast.px.value * p.distanceTo(this.camera.position));
      im.setMatrixAt(i, M.compose(p, q, V(r, r, r)));
    }
    im.instanceMatrix.needsUpdate = true;
  }
  _portMark() {
    this._clear('mark');
    const s = this.look.sel, a = s?.port && this.anchor(s.dev, s.port);
    if (!a) return;
    const k = a.spec.power ? 0.034 : 0.019, e = new THREE.EdgesGeometry(new THREE.BoxGeometry(k, k * 0.86, 0.012));
    this.mark = new THREE.LineSegments(e, new THREE.LineBasicMaterial({ color: this.colors.accent, depthTest: false, transparent: true }));
    this.mark.renderOrder = 8;
    this.mark.position.copy(a.p).addScaledVector(a.n, 0.004);
    this.mark.quaternion.setFromUnitVectors(V(0, 0, 1), a.n);
    if (a.n.z < -0.999) this.mark.quaternion.setFromAxisAngle(V(0, 1, 0), Math.PI);
    this.scene.add(this.mark);
  }

  // ---------------------------------------------------------- pointing at things
  _aim(e) {
    const r = this.r.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.pointer, this.camera);
    return this.ray;
  }
  hit(e) {
    if (!this.ix) return null;
    const seen = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    const h = this._aim(e).intersectObjects(this.solid, false).find(x => seen(x.object));
    const u = h?.object.userData || {}, it = u.items?.[h.instanceId];
    if (it && h.distance < 4) return { dev: it.dev, port: it.port };
    const near = this._cableAt(e, h && !u.room ? h.distance : Infinity);
    if (near && !(u.fat && near.d > 2)) return { cable: near.id };
    if (it) return { dev: it.dev };
    if (u.dev) return { dev: u.dev };
    if (u.rack) return { rack: u.rack };
    if (u.room) return { room: u.room };
    return null;
  }
  _cableAt(e, depth) {
    if (!this.look.cables) return null;
    const r = this.r.domElement.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, q = V(0, 0, 0), cam = this.camera.position;
    let best = null;
    for (const [id, w] of this.wires) {
      if (!w.mesh.visible) continue;
      let px = null, py = 0, pd = 0;
      for (const p of w.pts) {
        q.copy(p).project(this.camera);
        const x = (q.x + 1) / 2 * r.width, y = (1 - q.y) / 2 * r.height, dist = p.distanceTo(cam), ok = q.z < 1;
        if (px !== null && ok) {
          const dx = x - px, dy = y - py, t = Math.max(0, Math.min(1, ((mx - px) * dx + (my - py) * dy) / (dx * dx + dy * dy || 1)));
          const d = Math.hypot(px + dx * t - mx, py + dy * t - my), at = pd + (dist - pd) * t;
          if (d < 5 && at < depth + 0.03 && (!best || d < best.d - 1 || (d < best.d + 1 && at < best.at))) best = { id, d, at };
        }
        px = ok ? x : null; py = y; pd = dist;
      }
    }
    return best;
  }

  // ---------------------------------------------------------- putting things down
  /** what: { kind: device|rack|room, model?, rack?, skip? (the id being moved), rot } ; onPlace gets where it went */
  place(what) {
    this.cancel();
    this.placing = { rot: 0, ...what };
    this.taken = slots(this.ix, what.skip);
    this.ghost = new THREE.Group();
    this.scene.add(this.ghost);
    this.r.domElement.style.cursor = 'crosshair';
    this.redraw();
  }
  cancel() {
    this.placing = null;
    this._clear('ghost');
    this.r.domElement.style.cursor = '';
    this.redraw();
  }
  turn() { if (this.placing) { this.placing.rot = (this.placing.rot + 45) % 360; this.placing.turned = true; if (this.lastMove) this._ghost(this.lastMove); } }
  _floorAt(e) { return this._aim(e).ray.intersectPlane(new THREE.Plane(V(0, 1, 0), 0), V(0, 0, 0)); }
  _spot(e) {
    const P = this.placing, snap = (x) => Math.round(x * 20) / 20;
    if (P.kind === 'device' && isRacked(P.model)) {
      const ray = this._aim(e).ray;
      let best = null;
      for (const [id, M] of this.rackM) {
        const r = this.ix.rack.get(id), S = rackSpec(r), l = ray.clone().applyMatrix4(M.clone().invert());
        const p = l.intersectPlane(new THREE.Plane(V(0, 0, 1), -S.front), V(0, 0, 0));
        if (!p || Math.abs(p.x) > 0.32 || p.y < 0 || p.y > rackHeight(r)) continue;
        const dist = l.origin.distanceTo(p);
        if (best && best.dist < dist) continue;
        const u = Math.max(1, Math.min(r.u - P.model.u + 1, Math.round((p.y - S.base) / (U * MM) - P.model.u / 2) + 1)), slot = P.model.half && p.x > 0 ? 1 : 0;
        best = { dist, rack: id, u, slot, ok: fitsAt(this.ix, this.taken, P.model, id, u, slot) };
      }
      return best;
    }
    const p = this._floorAt(e);
    if (!p) return null;
    if (P.kind === 'room') return { x: Math.round(p.x * 5) / 5, z: Math.round(p.z * 5) / 5, ok: true };
    const spot = { x: snap(p.x), z: snap(p.z), rot: P.rot, ok: true };
    const wall = P.kind === 'rack' ? P.rack.kind === 'wall' : ON_WALL.has(P.model.kind);
    if (wall) {
      const back = P.kind === 'rack' ? 0.25 : { pc: 0.36, printer: 0.36 }[P.model.kind] || 0.04;
      let near = 0.7;
      for (const r of this.ix.site.rooms) {
        if (Math.abs(p.x - r.x) > r.w / 2 || Math.abs(p.z - r.z) > r.d / 2) continue;
        for (const [d, x, z, rot] of [[p.z - (r.z - r.d / 2), null, r.z - r.d / 2 + back, 0], [r.z + r.d / 2 - p.z, null, r.z + r.d / 2 - back, 180], [p.x - (r.x - r.w / 2), r.x - r.w / 2 + back, null, 90], [r.x + r.w / 2 - p.x, r.x + r.w / 2 - back, null, -90]]) {
          if (d < near) { near = d; Object.assign(spot, { x: x ?? snap(p.x), z: z ?? snap(p.z), rot: P.turned ? P.rot : rot }); }
        }
      }
    }
    return spot;
  }
  _ghost(e) {
    this.lastMove = e;
    const P = this.placing, s = this._spot(e);
    for (const o of this.ghost.children) { o.geometry.dispose(); o.material.dispose(); }
    this.ghost.clear();
    P.spot = s;
    if (s) {
      let size, M = new THREE.Matrix4();
      if (P.kind === 'room') {
        const a = P.from || s;
        size = V(Math.max(0.1, Math.abs(s.x - a.x)), 0.06, Math.max(0.1, Math.abs(s.z - a.z)));
        M.makeTranslation((s.x + a.x) / 2, 0.03, (s.z + a.z) / 2);
      } else if (P.kind === 'rack') {
        const S = rackSpec(P.rack), h = rackHeight(P.rack);
        size = V(S.w, h, S.d);
        M.compose(V(s.x, S.y + h / 2, s.z), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), s.rot * Math.PI / 180), V(1, 1, 1));
      } else {
        const m = P.model;
        M = this.matrixOf({ ...s, y: m.y }, m);
        size = isRacked(m) ? V(m.half ? HALF_W * MM : RACK_W * MM, m.u * U * MM, m.depth * MM) : V(...(SIZE[m.kind] || SIZE.iot));
        M.multiply(new THREE.Matrix4().makeTranslation(0, ['pc', 'printer'].includes(m.kind) ? size.y / 2 : 0, isRacked(m) ? -size.z / 2 : 0));
      }
      const col = s.ok ? this.colors.accent : this.colors.dark, g = new THREE.BoxGeometry(size.x, size.y, size.z);
      const a = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthTest: false })), b = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: col, depthTest: false }));
      a.renderOrder = 8; b.renderOrder = 9;
      this.ghost.add(a, b);
      this.ghost.matrixAutoUpdate = false;
      this.ghost.matrix.copy(M);
    }
    this.redraw();
    this.on.hover(null, e, P);
  }
  _drop(e) {
    this._ghost(e);
    const P = this.placing, s = P.spot;
    if (!s?.ok) return this.on.place(null, P);
    if (P.kind === 'room') {
      if (!P.from) { P.from = s; return; }
      if (Math.abs(s.x - P.from.x) < 0.6 || Math.abs(s.z - P.from.z) < 0.6) return this.on.place(null, P);
      const cm = (v) => Math.round(v * 100) / 100;
      return this.on.place({ x: cm((s.x + P.from.x) / 2), z: cm((s.z + P.from.z) / 2), w: cm(Math.abs(s.x - P.from.x)), d: cm(Math.abs(s.z - P.from.z)) }, P);
    }
    this.on.place(s, P);
  }
  /** a loose end from a port to the pointer while someone picks where a cable goes */
  startWire(dev, port, color) { this.endWire(); this.wire = { a: this.anchor(dev, port), color }; }
  endWire() { this.wire = null; this._clear('loose'); this.redraw(); }
  _wireTo(e) {
    this._clear('loose');
    const { a, color } = this.wire, ray = this._aim(e).ray, h = this.ray.intersectObjects(this.solid, false)[0], d = h ? h.distance - 0.03 : a.p.distanceTo(this.camera.position);
    const b = ray.at(d, V(0, 0, 0)), k = Math.min(0.4, a.p.distanceTo(b) * 0.4);
    this.loose = new THREE.Mesh(tube(bezier(a.p, a.p.clone().addScaledVector(a.n, k), b.clone().add(V(0, -k * 0.5, 0)), b), 0.0027), atLeast(new THREE.MeshBasicMaterial({ color, depthTest: false }), 0.0027, 1.2));
    this.loose.renderOrder = 8;
    this.scene.add(this.loose);
    this.redraw();
  }

  // ---------------------------------------------------------- camera
  bounds() {
    const b = new THREE.Box3(), { rooms, racks, devices } = this.ix.site;
    for (const r of rooms) { b.expandByPoint(V(r.x - r.w / 2, 0, r.z - r.d / 2)); b.expandByPoint(V(r.x + r.w / 2, 0.5, r.z + r.d / 2)); }
    for (const r of racks) { b.expandByPoint(V(r.x - 0.6, 0, r.z - 0.6)); b.expandByPoint(V(r.x + 0.6, 1.4, r.z + 0.6)); }
    for (const d of devices) if (!d.rack) b.expandByPoint(V(d.x || 0, 0, d.z || 0));
    if (b.isEmpty()) b.set(V(-3, 0, -2), V(3, 1, 2));
    return b;
  }
  go(pos, target, time = 0.55) {
    this.keep = null;      // how to frame this again when the pane changes size; forgotten once someone moves the camera
    if (still() || !this.moved) { this.camera.position.copy(pos); this.controls.target.copy(target); this.fly = null; this.moved = true; this.controls.update(); return this.redraw(); }
    this.fly = { p0: this.camera.position.clone(), p1: pos.clone(), t0: this.controls.target.clone(), t1: target.clone(), t: 0, at: performance.now(), time };
  }
  /** a low wall between you and what you're looking at turns to glass */
  _clearWalls() {
    const c = this.camera.position, t = this.controls.target, near = c.distanceTo(t) < 9;
    for (const m of this.walls || []) {
      const { width: w, depth: d } = m.geometry.parameters, along = w > d ? 'x' : 'z', across = w > d ? 'z' : 'x', p = m.position;
      const f = (p[across] - c[across]) / (t[across] - c[across]), at = c[along] + (t[along] - c[along]) * f;
      const cuts = near && f > 0 && f < 1 && Math.abs(at - p[along]) < Math.max(w, d) / 2 + 0.6 && c.y + (t.y - c.y) * f < 1.6;
      m.material = cuts ? this.glassWall : this.wallMat;
    }
  }
  /** distance at which something w × h metres fills the view */
  _fit(w, h) { const t = Math.tan(this.camera.fov * Math.PI / 360); return Math.max(h / 2 / t, w / 2 / t / this.camera.aspect); }
  frameAll(top = false) {
    if (!this.ix) return;
    const b = this.bounds(), c = b.getCenter(V(0, 0, 0)).setY(0), w = b.max.x - b.min.x, d = b.max.z - b.min.z;
    if (top) { this.go(c.clone().add(V(0, this._fit(w + 1, d + 1), 0.01)), c); this.keep = () => this.frameAll(true); return; }
    // step back until every corner is in view, so it fits a narrow pane as well as a wide one
    const dir = V(0.07, 0.74, 0.95).normalize(), at = c.clone().setY(0.4), z = dir, x = V(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x), ty = Math.tan(this.camera.fov * Math.PI / 360) * 0.92, tx = ty * this.camera.aspect;
    let k = 4;
    for (const px of [b.min.x, b.max.x]) for (const pz of [b.min.z, b.max.z]) for (const py of [0, 2.2]) {
      const p = V(px, py, pz).sub(at);
      k = Math.max(k, p.dot(z) + Math.abs(p.dot(x)) / tx, p.dot(z) + Math.abs(p.dot(y)) / ty);
    }
    this.go(at.clone().addScaledVector(dir, k), at);
    this.keep = () => this.frameAll();
  }
  frameRack(id, face = 'front') {
    const r = this.ix.rack.get(id), M = this.rackM.get(id);
    if (!r) return;
    const h = rackHeight(r), c = V(0, h / 2, 0).applyMatrix4(M), k = this._fit(0.85, h + 0.18) + 0.45;
    const dir = face === 'angle' ? V(0.34, 0.26, 1).normalize() : V(0.0001, 0.02, face === 'back' ? -1 : 1);
    this.go(c.clone().addScaledVector(dir.transformDirection(M), k), c);
    this.keep = () => this.frameRack(id, face);
  }
  frame(s) {
    if (!s || !this.ix) return;
    this._frame(s);
    this.keep = () => this._frame(s);
  }
  _frame(s) {
    if (s.rack) return this.frameRack(s.rack, 'angle');
    if (s.room) { const r = this.ix.site.rooms.find(x => x.id === s.room); if (r) { const c = V(r.x, 0.4, r.z), k = this._fit(r.w + 0.6, r.d * 0.8 + 1.6); this.go(c.clone().add(V(0.15, 0.85, 0.9).normalize().multiplyScalar(k)), c); } return; }
    if (s.cable) {
      const w = this.wires.get(s.cable);
      if (!w) return;
      const b = new THREE.Box3().setFromPoints(w.pts), c = b.getCenter(V(0, 0, 0)), z = b.getSize(V(0, 0, 0)), a = this.anchor(w.c.a.d, w.c.a.p);
      const dir = w.run ? V(0.15, 0.85, 0.9).normalize() : a.n.clone().add(V(0, 0.25, 0)).normalize();
      return this.go(c.clone().addScaledVector(dir, this._fit(Math.max(z.x, z.z) + 0.3, Math.max(z.y, z.z * 0.8) + 0.3) + 0.2), c);
    }
    const b = this.body.get(s.dev);
    if (!b) return;
    const m = this.ix.model.get(s.dev), M = this.mat.get(s.dev), a = s.port && this.anchor(s.dev, s.port);
    if (isRacked(m)) {
      const face = a ? a.spec.face : portsOf(m).some(p => p.face === 'front') || m.kind === 'ups' ? 'front' : 'back';
      const n = V(0, 0, face === 'front' ? 1 : -1).transformDirection(M), c = a ? a.p.clone().lerp(V(0, 0, 0).applyMatrix4(M).add(a.p.clone().sub(V(0, 0, 0).applyMatrix4(M)).projectOnVector(n)), 0.35) : V(0, 0, face === 'front' ? 0 : -m.depth * MM).applyMatrix4(M);
      const right = V(1, 0, 0).transformDirection(M);
      return this.go(c.clone().addScaledVector(n, this._fit(a ? 0.3 : 0.62, 0.2) + 0.08).addScaledVector(right, a ? 0.05 : 0.12).add(V(0, a ? 0.05 : 0.11, 0)), c);
    }
    const c = b.center, k = Math.max(1.1, this._fit(b.size.x * 3, b.size.y * 3)), n = V(0, 0, 1).transformDirection(M);
    this.go(c.clone().addScaledVector(n, k * 0.85).add(V(0.3, k * (c.y > 2 ? 0.25 : 0.55), 0)), c.clone());
  }
  view() { const r = (v) => v.toArray().map(x => +x.toFixed(3)); return [...r(this.camera.position), ...r(this.controls.target)]; }
  setView(v) { if (v?.length === 6 && v.every(Number.isFinite)) this.go(V(v[0], v[1], v[2]), V(v[3], v[4], v[5])); }
  /** a point's place on screen, in the view's own pixels; null when it's behind you */
  toScreen(p) {
    const q = p.clone().project(this.camera);
    return q.z > 1 ? null : { x: (q.x + 1) / 2 * this.el.clientWidth, y: (1 - q.y) / 2 * this.el.clientHeight, d: p.distanceTo(this.camera.position) };
  }
  centerOf(id) { return this.body.get(id)?.center; }
  rackTop(id) { const r = this.ix.rack.get(id); return V(0, rackHeight(r) + 0.05, rackSpec(r).front).applyMatrix4(this.rackM.get(id)); }
}

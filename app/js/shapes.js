// Drawing and geometry for the 3D view: printed device fronts, endpoint shapes, and cables that bend like cables.
import * as THREE from 'three';
import { RACK_W, U, portsOf, unitWidth } from './catalog.js';

export const MM = 0.001;
const FONT = "'Atkinson Hyperlegible Mono', ui-monospace, Consolas, monospace";
const luma = (hex) => { const c = new THREE.Color(hex); return 0.3 * c.r + 0.59 * c.g + 0.11 * c.b; };

// ------------------------------------------------------------ printed fronts (3 px per mm)
export function faceTexture(name, m, face) {
  const px = 3, ears = !m.half && face === 'front', W = ears ? RACK_W : unitWidth(m), H = m.u * U - 1;
  const cv = document.createElement('canvas');
  cv.width = Math.round(W * px);
  cv.height = Math.round(H * px);
  const g = cv.getContext('2d');
  g.scale(px, px);
  const base = face === 'front' ? m.color : '#26282d', light = luma(base) > 0.35, ink = light ? 'rgba(20,20,24,.75)' : 'rgba(235,235,240,.72)';
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  g.fillStyle = light ? 'rgba(255,255,255,.5)' : 'rgba(255,255,255,.10)';
  g.fillRect(0, 0, W, 0.8);
  g.fillStyle = 'rgba(0,0,0,.35)';
  g.fillRect(0, H - 0.8, W, 0.8);
  if (ears) {
    g.fillStyle = light ? 'rgba(0,0,0,.14)' : 'rgba(255,255,255,.07)';
    g.fillRect(20.5, 0, 0.8, H);
    g.fillRect(W - 21.3, 0, 0.8, H);
    for (let u = 0; u < m.u; u++) for (const x of [8, W - 8]) for (const y of [u * U + 7, u * U + U - 8]) { g.fillStyle = '#0d0e10'; g.beginPath(); g.ellipse(x, y, 3.6, 2.6, 0, 0, 7); g.fill(); g.fillStyle = '#8b8e95'; g.beginPath(); g.arc(x, y, 1.9, 0, 7); g.fill(); }
  }
  const ports = portsOf(m).filter(p => p.face === face);
  const X = (p) => W / 2 + (face === 'front' ? p.x : -p.x), Y = (p) => H / 2 - p.y;
  const left = Math.min(W - 8, ...ports.map(p => X(p) - 9)), x0 = ears ? 25 : 6;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (face === 'front' && m.bays) {
    const cols = m.u === 1 ? m.bays : Math.ceil(m.bays / m.u), rows = Math.ceil(m.bays / cols), bx = 150, bw = (W - 32 - bx) / cols, bh = (H - 8) / rows;
    for (let i = 0; i < m.bays; i++) {
      const x = bx + (i % cols) * bw, y = 4 + Math.floor(i / cols) * bh;
      g.fillStyle = '#15161a'; g.fillRect(x + 0.6, y + 0.6, bw - 1.2, bh - 1.2);
      g.fillStyle = '#3c3f46'; g.fillRect(x + 1.6, y + 1.6, bw - 3.2, bh - 3.2);
      g.fillStyle = '#17181b'; for (let k = 0; k < 5; k++) g.fillRect(x + 4 + k * (bw - 12) / 5, y + 4, (bw - 12) / 9, bh - 8);
      g.fillStyle = '#6fcf7c'; g.fillRect(x + bw - 5, y + bh - 5, 1.8, 1.8);
    }
  } else if (face === 'front' && m.kind === 'ups') {
    g.fillStyle = '#0c0d10'; g.fillRect(W - 190, 14, 74, H - 28);
    g.fillStyle = '#6fb7d8'; g.font = `600 13px ${FONT}`; g.fillText('100 %', W - 153, H / 2 - 7); g.font = `500 8px ${FONT}`; g.fillText('ON LINE', W - 153, H / 2 + 10);
    g.fillStyle = 'rgba(255,255,255,.05)'; for (let x = W - 104; x < W - 28; x += 7) g.fillRect(x, 12, 3.5, H - 24);
  } else if (!ports.length || left - x0 > 150) {
    g.fillStyle = light ? 'rgba(0,0,0,.13)' : 'rgba(0,0,0,.4)';
    const from = x0 + 105, to = (ports.length ? left : W - 26) - 10;
    if (m.depth > 100 && face === 'front') for (let x = from; x < to; x += 6) for (let y = 10; y < H - 8; y += 6) { g.beginPath(); g.arc(x, y, 1.5, 0, 7); g.fill(); }
  }
  // the name, as a strip of label tape
  if (face === 'front' && m.id !== 'blank') {
    const room = (m.bays ? 146 : Math.min(left, W)) - x0 - 2;
    let size = 11;
    const wide = () => { g.font = `600 ${size}px ${FONT}`; return g.measureText(name).width + 7; };
    while (wide() > room && size > 3.6) size -= 0.25;
    const w = Math.min(wide(), room);
    if (room > 14) {
      g.fillStyle = '#f4f2ec'; g.fillRect(x0, H / 2 - size * 0.8, w, size * 1.6);
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x0, H / 2 + size * 0.8, w, 0.5);
      g.save(); g.beginPath(); g.rect(x0, 0, w, H); g.clip();
      g.fillStyle = '#17181b'; g.textAlign = 'left'; g.fillText(name, x0 + 3.5, H / 2 + 0.4); g.restore();
    }
  }
  // port numbers
  g.textAlign = 'center';
  g.fillStyle = ink;
  const many = ports.some(p => p.row > 0);
  for (const p of ports) {
    const n = /^\d+r?$/.test(p.id) ? p.id.replace('r', '') : p.id.replace(/^(sfp|psu|out)(\d+)r?$/, '$2').toUpperCase();
    g.font = `500 ${n.length > 2 ? 3.1 : 4}px ${FONT}`;
    const big = p.power ? 12.5 : 8.8;
    g.fillText(n, X(p) - (p.power || n.length > 2 ? 0 : 2.4), Y(p) + (p.row > 0 || !many ? big : -big));
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
/** what a socket looks like from the front */
export function socketTexture(kind) {
  const cv = document.createElement('canvas');
  cv.width = 96; cv.height = 78;
  const g = cv.getContext('2d');
  const box = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  if (kind === 'sfp') { box('#9a9da4', 0, 0, 96, 78); box('#050506', 7, 9, 82, 60); box('#26282d', 7, 9, 82, 8); box('#55585f', 30, 62, 36, 7); }
  else if (kind === 'c13' || kind === 'c14') { box('#3a3c42', 0, 0, 96, 78); box('#08080a', 10, 10, 76, 58); box(kind === 'c14' ? '#b9bcc3' : '#2e3036', 45, 20, 6, 16); box(kind === 'c14' ? '#b9bcc3' : '#2e3036', 26, 38, 6, 16); box(kind === 'c14' ? '#b9bcc3' : '#2e3036', 64, 38, 6, 16); }
  else { box(kind === 'con' ? '#69b7dd' : '#6f7279', 0, 0, 96, 78); box('#060607', 9, 8, 78, 50); box('#060607', 28, 56, 40, 13); g.fillStyle = '#b58f3d'; for (let i = 0; i < 8; i++) g.fillRect(19 + i * 7.6, 8, 3.2, 15); }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
/** the numbered strip with square holes down each side of a rack */
export function railTexture(units) {
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = units * 64;
  const g = cv.getContext('2d');
  g.fillStyle = '#4a4d55'; g.fillRect(0, 0, 64, cv.height);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 23px ${FONT}`;
  for (let i = 0; i < units; i++) {
    g.fillStyle = '#141518';
    for (const y of [9, 32, 55]) g.fillRect(41, i * 64 + y - 6, 13, 12);
    g.fillStyle = '#c9ccd3'; g.fillText(String(units - i), 20, i * 64 + 33);
    g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(0, i * 64, 64, 1.5);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
export function floorText(text, color) {
  const cv = document.createElement('canvas'), g = cv.getContext('2d'), font = "600 60px 'Atkinson Hyperlegible Next', sans-serif";
  g.font = font;
  cv.width = Math.ceil(g.measureText(text).width) + 12; cv.height = 84;
  g.font = font; g.fillStyle = color; g.textBaseline = 'middle'; g.fillText(text, 6, 44);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(cv.width / 84 * 0.42, 0.42), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.userData.w = cv.width / 84 * 0.42;
  return m;
}

// ------------------------------------------------------------ endpoint shapes (metres, origin where the device's x / y / z is)
export const SIZE = { ap: [0.2, 0.04, 0.2], camera: [0.09, 0.1, 0.18], jack: [0.075, 0.115, 0.02], phone: [0.2, 0.12, 0.2], pc: [1.2, 1.2, 0.6], printer: [0.55, 1, 0.6], iot: [0.14, 0.1, 0.04] };
/** small things are drawn a bit bigger than life, or you'd never find them in a whole building */
export const SCALE = { ap: 1.8, camera: 1.8, jack: 1.6, phone: 1.15, iot: 1.9 };
export const ON_WALL = new Set(['jack', 'camera', 'iot', 'pc', 'printer']);
export function endpointMeshes(kind) {
  const mat = (c, rough = 0.7) => new THREE.MeshStandardMaterial({ color: c, roughness: rough });
  const box = (c, w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c)); m.position.set(x, y, z); return m; };
  const cyl = (c, r1, r2, h, x, y, z) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, 28), mat(c, 0.5)); m.position.set(x, y, z); return m; };
  switch (kind) {
    case 'ap': { const ring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.004, 8, 32), new THREE.MeshBasicMaterial({ color: '#7cc8ff' })); ring.rotation.x = Math.PI / 2; ring.position.y = -0.017; return [cyl('#eceef0', 0.1, 0.092, 0.03, 0, 0, 0), ring]; }
    case 'camera': { const body = cyl('#e6e8ea', 0.034, 0.034, 0.13, 0, -0.03, 0.045); body.rotation.x = Math.PI / 2 + 0.35; const eye = cyl('#121317', 0.026, 0.026, 0.01, 0, -0.054, 0.108); eye.rotation.x = Math.PI / 2 + 0.35; return [box('#c9ccd0', 0.07, 0.07, 0.02, 0, 0, -0.05), box('#c9ccd0', 0.018, 0.018, 0.06, 0, 0, -0.02), body, eye]; }
    case 'jack': return [box('#f0efe9', 0.075, 0.115, 0.008, 0, 0, 0)];
    case 'phone': { const base = box('#2b2d33', 0.2, 0.03, 0.18, 0, 0.03, 0); base.rotation.x = 0.35; const scr = box('#8fb8c9', 0.085, 0.004, 0.05, 0.035, 0.061, -0.035); scr.rotation.x = 0.35; const hs = box('#1c1d22', 0.045, 0.03, 0.185, -0.068, 0.062, 0); hs.rotation.x = 0.35; return [base, scr, hs]; }
    case 'pc': return [box('#b79a78', 1.2, 0.028, 0.6, 0, 0.72, 0), ...[-0.56, 0.56].map(x => box('#5b5e66', 0.04, 0.7, 0.52, x, 0.35, 0)), box('#24262b', 0.17, 0.4, 0.38, 0.48, 0.23, 0), box('#1b1c20', 0.56, 0.33, 0.022, 0.08, 1.01, -0.12), box('#6b8fb3', 0.53, 0.3, 0.004, 0.08, 1.01, -0.107), box('#3a3c42', 0.05, 0.14, 0.03, 0.08, 0.8, -0.14), box('#3a3c42', 0.2, 0.012, 0.15, 0.08, 0.74, -0.12), box('#2c2e34', 0.4, 0.014, 0.13, 0.08, 0.742, 0.13)];
    case 'printer': return [box('#d9dadc', 0.55, 0.62, 0.56, 0, 0.31, 0), box('#44474e', 0.55, 0.1, 0.56, 0, 0.67, 0), box('#e4e5e7', 0.55, 0.13, 0.56, 0, 0.785, 0), box('#6b8fb3', 0.14, 0.012, 0.08, 0.16, 0.857, 0.2), ...[0.13, 0.31, 0.49].map(y => box('#b9bbc0', 0.5, 0.012, 0.01, 0, y, 0.282))];
    default: return [box('#3b3e45', 0.14, 0.1, 0.035, 0, 0, 0), box('#6fcf7c', 0.008, 0.008, 0.004, 0.05, 0.03, 0.018)];
  }
}

// ------------------------------------------------------------ cables
const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** a path of straight pieces with its corners rounded off */
export function rounded(pts, r) {
  const p = pts.filter((q, i) => !i || q.distanceTo(pts[i - 1]) > 0.0015), out = [p[0].clone()];
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1], b = p[i], c = p[i + 1], ab = a.distanceTo(b), bc = b.distanceTo(c), k = Math.min(r, ab * 0.48, bc * 0.48);
    const s = b.clone().lerp(a, k / ab), e = b.clone().lerp(c, k / bc);
    for (let t = 0; t <= 6; t++) { const u = t / 6; out.push(s.clone().multiplyScalar((1 - u) ** 2).addScaledVector(b, 2 * u * (1 - u)).addScaledVector(e, u * u)); }
  }
  if (p.length > 1) out.push(p[p.length - 1].clone());
  return out;
}
export function bezier(a, b, c, d, n = 18) {
  return Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return V(0, 0, 0).addScaledVector(a, u ** 3).addScaledVector(b, 3 * u * u * t).addScaledVector(c, 3 * u * t * t).addScaledVector(d, t ** 3); });
}
/** a tube round a list of points (unlike TubeGeometry it keeps long straight pieces cheap and short bends smooth) */
export function tube(pts, radius, sides = 6) {
  pts = pts.filter((p, i) => !i || p.distanceTo(pts[i - 1]) > 1e-5);
  const n = pts.length, pos = new Float32Array(n * (sides + 1) * 3), nor = new Float32Array(n * (sides + 1) * 3), idx = [];
  const T = pts.map((_, i) => pts[Math.min(n - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize());
  let N = Math.abs(T[0].y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0);
  N.addScaledVector(T[0], -N.dot(T[0])).normalize();
  const B = V(0, 0, 0), q = new THREE.Quaternion(), d = V(0, 0, 0);
  for (let i = 0, k = 0; i < n; i++) {
    if (i) { q.setFromUnitVectors(T[i - 1], T[i]); N.applyQuaternion(q); N.addScaledVector(T[i], -N.dot(T[i])).normalize(); }
    B.crossVectors(T[i], N);
    for (let j = 0; j <= sides; j++, k += 3) {
      const a = (j / sides) * Math.PI * 2;
      d.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
      nor[k] = d.x; nor[k + 1] = d.y; nor[k + 2] = d.z;
      pos[k] = pts[i].x + d.x * radius; pos[k + 1] = pts[i].y + d.y * radius; pos[k + 2] = pts[i].z + d.z * radius;
      if (i && j) { const s = sides + 1, a0 = (i - 1) * s + j - 1, a1 = i * s + j - 1; idx.push(a0, a0 + 1, a1, a1, a0 + 1, a1 + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
/** cables keep a minimum width on screen, so a run across the building doesn't fade away when you zoom out */
export function atLeast(material, radius, px) {
  material.onBeforeCompile = (s) => {
    s.uniforms.uPx = atLeast.px;
    s.vertexShader = 'uniform float uPx;\n' + s.vertexShader.replace('#include <begin_vertex>',
      `vec3 transformed = position + normal * max(0.0, ${px.toFixed(2)} * uPx * distance(position, cameraPosition) - ${radius.toFixed(5)});`);
  };
  material.customProgramCacheKey = () => `${radius}|${px}`;
  return material;
}
atLeast.px = { value: 0.0006 };      // half a pixel's size at one metre; the viewer sets it when the window changes

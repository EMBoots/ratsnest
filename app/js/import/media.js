// Photos and videos, made ready to be read. A picture is drawn again as a smaller JPEG, which also drops where and when it was taken. A video
// never leaves the browser: only its sharpest stills do, and never its sound.
import { fitSize } from './ai.js';

export const MOST_STILLS = 12;
const jpeg = (canvas, q) => new Promise((ok, no) => canvas.toBlob(b => (b ? ok(b) : no(new Error('this browser couldn\'t save the picture'))), 'image/jpeg', q));
const base64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
async function still(src, w, h, name) {
  const [a, b] = fitSize(w, h), c = document.createElement('canvas');
  c.width = a; c.height = b;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff';
  g.fillRect(0, 0, a, b);
  g.drawImage(src, 0, 0, a, b);
  const blob = await jpeg(c, 0.86);
  return { name, w: a, h: b, blob, url: URL.createObjectURL(blob) };
}
export async function readPicture(file) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error(/hei[cf]/i.test(file.name + file.type) ? 'this browser can\'t open HEIC photos. Save it as JPEG first' : 'this browser can\'t open that picture'); }
  try { return await still(img, img.width, img.height, file.name); } finally { img.close(); }
}
/** what's sent for a picture */
export const packed = async (p) => ({ name: p.name, w: p.w, h: p.h, data: await base64(p.blob) });
export const pdfData = (file) => base64(file);

// ------------------------------------------------------------ video
const once = (el, good, ms = 15000) => new Promise((ok, no) => {
  const end = (f, v) => { clearTimeout(t); el.removeEventListener(good, yes); el.removeEventListener('error', bad); f(v); }, yes = () => end(ok), bad = () => end(no, new Error('this browser can\'t play that video. An MP4 (H.264) works everywhere, or take photos instead')), t = setTimeout(bad, ms);
  el.addEventListener(good, yes);
  el.addEventListener('error', bad);
});
/** the sharpest still of each stretch of a video, without the ones that show the same as the one before. step(0…1) as it goes */
export async function readVideo(file, step = () => {}) {
  const v = document.createElement('video'), url = URL.createObjectURL(file), out = [];
  Object.assign(v, { muted: true, playsInline: true, preload: 'auto' });
  try {
    const ready = once(v, 'loadeddata');
    v.src = url;
    await ready;
    const seek = async (t) => { if (Math.abs(v.currentTime - t) < 0.001) return; const p = once(v, 'seeked'); v.currentTime = t; await p; };
    if (!Number.isFinite(v.duration)) await seek(1e7).catch(() => {});      // a recording from a browser doesn't say how long it is until you've been to the end
    const long = Number.isFinite(v.duration) ? v.duration : v.currentTime, n = Math.max(1, Math.min(72, Math.ceil(long * 2.5))), look = document.createElement('canvas'), W = 192, H = Math.max(8, Math.round(192 * v.videoHeight / v.videoWidth));
    if (!v.videoWidth) throw new Error('there\'s no picture in that video');
    look.width = W; look.height = H;
    const g = look.getContext('2d', { willReadFrequently: true }), seen = [];
    for (let i = 0; i < n; i++) {
      const t = Math.min(long * (i + 0.5) / n, Math.max(0, long - 0.05));
      await seek(t);
      g.drawImage(v, 0, 0, W, H);
      seen.push({ t, ...judge(g.getImageData(0, 0, W, H).data, W, H) });
      step(0.8 * (i + 1) / n);
    }
    const parts = Math.min(MOST_STILLS, n), pick = [];
    for (let k = 0; k < parts; k++) {
      const best = seen.slice(Math.floor(k * n / parts), Math.floor((k + 1) * n / parts)).reduce((a, b) => (b.sharp > a.sharp ? b : a)), last = pick.at(-1);
      if (last && apart(last.tiny, best.tiny) < 5) { if (best.sharp > last.sharp) pick[pick.length - 1] = best; } else pick.push(best);
    }
    for (const [i, p] of pick.entries()) {
      await seek(p.t);
      out.push(await still(v, v.videoWidth, v.videoHeight, `${file.name} at ${Math.floor(p.t / 60)}:${String(Math.floor(p.t % 60)).padStart(2, '0')}`));
      step(0.8 + 0.2 * (i + 1) / pick.length);
    }
    return out;
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}
/** how sharp a still is, and a tiny grey copy to compare it by */
function judge(px, w, h) {
  const grey = new Float32Array(w * h), tiny = new Float32Array(16 * 9);
  for (let i = 0; i < grey.length; i++) grey[i] = 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2];
  let sum = 0, sq = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, l = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - w] - grey[i + w]; sum += l; sq += l * l; n++; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) tiny[Math.floor(y * 9 / h) * 16 + Math.floor(x * 16 / w)] += grey[y * w + x] / (w * h / 144);
  return { sharp: sq / n - (sum / n) ** 2, tiny };
}
const apart = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

'use strict';
const APP_VERSION = '0.1.37';
const MAX_ROLLS = 2; /* rolls held at most: unused stock + the shooting roll (v0.1.35) */
const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const $ = s => document.querySelector(s);

/* ---------- settings (localStorage: settings only) ---------- */
const SET_KEY = 'eight-camera-settings';
let settings = { flash: 'auto', shutterSound: true, rollSound: true, testUnlocked: false, testMode: false, devEpoch: 0, seen: false, dayBase: { date: '', count: 0 }, rollStock: 0, lastRefill: '' };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SET_KEY) || '{}')); } catch (e) {}
/* developer-state generation (v0.1.27): whenever DEV_EPOCH advances, a device
   that had the developer section unlocked / test mode on is reset to locked /
   off on first boot of the new generation. Normal settings (flash, sounds,
   dayBase, seen) and all photo data are untouched. */
const DEV_EPOCH = 2;
if (settings.devEpoch !== DEV_EPOCH) {
  settings.testUnlocked = false;
  settings.testMode = false;
  settings.devEpoch = DEV_EPOCH;
  try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch (e) {}
}
function saveSettings() { try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch (e) {} }

/* ---------- utils ---------- */
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
function dayKey(ts) { const d = new Date(ts); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
function fmtDate(ts) { const d = new Date(ts); return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate(); }
function fmtDateTime(ts) { if (!ts) return fmtDate(ts); const d = new Date(ts); const p = n => String(n).padStart(2, '0'); return fmtDate(ts) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); }
/* relative day labels (v0.1.17): people remember "yesterday", not timestamps */
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
function relDayLabel(ts) {
  const d = new Date(ts), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, now)) return '今日';
  if (sameDay(d, y)) return '昨日';
  return (d.getMonth() + 1) + '月' + d.getDate() + '日（' + WEEKDAYS[d.getDay()] + '）';
}
function relTime(ts) { const d = new Date(ts); const p = n => String(n).padStart(2, '0'); return p(d.getHours()) + ':' + p(d.getMinutes()); }
function relRollName(ts) { const l = relDayLabel(ts); return l === '今日' ? '今日のロール' : l === '昨日' ? '昨日のロール' : l + 'のロール'; }
const CHECK_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function fileStamp(ts) {
  const d = new Date(ts), p = n => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

/* ---------- ZIP (store-only, no external lib) ---------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(u8) { let c = -1; for (let i = 0; i < u8.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ u8[i]) & 0xFF]; return (c ^ -1) >>> 0; }
async function zipBlob(entries) {
  const enc = new TextEncoder(); const chunks = []; const central = []; let offset = 0;
  for (const e of entries) {
    const data = new Uint8Array(await e.blob.arrayBuffer());
    const name = enc.encode(e.name); const crc = crc32(data);
    const d = new Date(e.time || Date.now());
    const dosT = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF;
    const dosD = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(10, dosT, true); lh.setUint16(12, dosD, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint16(12, dosT, true); ch.setUint16(14, dosD, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  let cenSize = 0; for (const c of central) cenSize += c.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

/* ---------- IndexedDB ---------- */
let db = null;
function openDB() {
  return new Promise((res, rej) => {
    const rq = indexedDB.open('eight-camera', 1);
    rq.onupgradeneeded = () => {
      const d = rq.result;
      d.createObjectStore('rolls', { keyPath: 'id' });
      const ps = d.createObjectStore('photos', { keyPath: 'id' });
      ps.createIndex('rollId', 'rollId', { unique: false });
    };
    rq.onsuccess = () => { db = rq.result; res(db); };
    rq.onerror = () => rej(rq.error);
  });
}
function store(name, mode) { return db.transaction(name, mode).objectStore(name); }
function reqP(rq) { return new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); }); }
const dbPut = (s, v) => reqP(store(s, 'readwrite').put(v));
const dbGet = (s, k) => reqP(store(s, 'readonly').get(k));
const dbAll = s => reqP(store(s, 'readonly').getAll());
const dbDel = (s, k) => reqP(store(s, 'readwrite').delete(k));
const dbClear = s => reqP(store(s, 'readwrite').clear());
async function photosOfRoll(rollId) {
  const all = await reqP(store('photos', 'readonly').index('rollId').getAll(rollId));
  return all.sort((a, b) => a.index - b.index);
}

/* ---------- film processing (deterministic per roll seed) ---------- */
const procCache = new Map(); // photo.id -> canvas (processed, drawing not included)
function leakIndexOf(roll) { return 1 + Math.floor(mulberry32(roll.seed)() * 8); }
async function processedCanvas(photo) {
  if (procCache.has(photo.id)) return procCache.get(photo.id);
  const roll = photo.rollId ? await dbGet('rolls', photo.rollId) : null;
  const seed = roll ? roll.seed : hashStr(photo.id);
  const bmp = await createImageBitmap(photo.blob);
  const W = bmp.width, H = bmp.height;
  /* v0.1.36: photos shot from this version carry tex:1 (set in
     savePhoto) and get a light film / feature-phone texture layered
     over the fixed grade below. The first step is an effective-
     resolution drop — 70% downscale and back up with a whisper of
     blur — whose result feeds every later stage. Photos without the
     flag (everything shot before v0.1.36) take the exact old path.
     The live finder is never touched: this runs only on the
     display/export pipeline, long after the shot. */
  const tex = !!photo.tex;
  let src = bmp;
  if (tex) {
    const dw = Math.max(2, Math.round(W * 0.7)), dh = Math.max(2, Math.round(H * 0.7));
    const down = document.createElement('canvas'); down.width = dw; down.height = dh;
    down.getContext('2d').drawImage(bmp, 0, 0, dw, dh);
    const up = document.createElement('canvas'); up.width = W; up.height = H;
    const uctx = up.getContext('2d');
    uctx.filter = 'blur(' + Math.max(0.3, W / 1700) + 'px)';
    uctx.drawImage(down, 0, 0, W, H);
    src = up;
  }
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  // peripheral softness: blurred base + sharp center (fixed-focus lens)
  const blurCv = document.createElement('canvas'); blurCv.width = W; blurCv.height = H;
  const bctx = blurCv.getContext('2d'); bctx.filter = 'blur(' + Math.max(3, W / 220) + 'px)'; bctx.drawImage(src, 0, 0);
  ctx.drawImage(blurCv, 0, 0);
  const mask = document.createElement('canvas'); mask.width = W; mask.height = H;
  const mctx = mask.getContext('2d');
  const mg = mctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.18, W / 2, H / 2, Math.max(W, H) * 0.62);
  mg.addColorStop(0, 'rgba(0,0,0,1)'); mg.addColorStop(0.75, 'rgba(0,0,0,0.92)'); mg.addColorStop(1, 'rgba(0,0,0,0)');
  mctx.fillStyle = mg; mctx.fillRect(0, 0, W, H);
  mctx.globalCompositeOperation = 'source-in'; mctx.drawImage(src, 0, 0);
  ctx.drawImage(mask, 0, 0);
  bmp.close();
  // color grade: warm shift, saturation, contrast (fixed recipe)
  const img = ctx.getImageData(0, 0, W, H); const px = img.data;
  const sat = 1.14, con = 1.07, warm = 10;
  /* v0.1.36 texture grain fields, generated once per photo at half
     resolution (the loop samples them 2x2-blocked, like the overlay
     grain below): texNoise is ~gaussian with sd 6 (0-255 scale),
     texNoiseC sd 2. Seeded by the photo id, so a photo's grain is
     the same on every render, like the rest of the grade. */
  let texNoise = null, texNoiseC = null, tnw = 0, tnLen = 0;
  if (tex) {
    const trng = mulberry32(hashStr(photo.id) ^ 0x51f15e);
    tnw = Math.ceil(W / 2);
    tnLen = tnw * Math.ceil(H / 2);
    texNoise = new Float32Array(tnLen); texNoiseC = new Float32Array(tnLen);
    for (let i = 0; i < tnLen; i++) {
      texNoise[i] = (trng() + trng() + trng() - 1.5) * 12;
      texNoiseC[i] = (trng() + trng() + trng() - 1.5) * 4;
    }
  }
  let tx = 0, ty = 0;
  for (let i = 0; i < px.length; i += 4) {
    let r = px[i], g = px[i + 1], b = px[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    r = lum + (r - lum) * sat; g = lum + (g - lum) * sat; b = lum + (b - lum) * sat;
    r = (r - 128) * con + 128 + warm; g = (g - 128) * con + 128 + warm * 0.35; b = (b - 128) * con + 128 - warm * 0.8;
    if (tex) {
      /* light texture grade (the approved PIL "light" recipe):
         highlights x1.02, blacks lifted (fade +8), saturation x0.85,
         warm cast x(1.03, 1.00, 0.94), then grain — luminance noise
         weighted towards the shadows (factor 1.2 - luminance) plus
         a third as much colour noise. */
      r *= 1.02; g *= 1.02; b *= 1.02;
      r = r * 0.9686 + 8; g = g * 0.9686 + 8; b = b * 0.9686 + 8;
      const l2 = 0.299 * r + 0.587 * g + 0.114 * b;
      r = l2 + (r - l2) * 0.85; g = l2 + (g - l2) * 0.85; b = l2 + (b - l2) * 0.85;
      r *= 1.03; b *= 0.94;
      const l3 = 0.299 * r + 0.587 * g + 0.114 * b;
      const ni = (ty >> 1) * tnw + (tx >> 1);
      let nc1 = ni + 977; if (nc1 >= tnLen) nc1 -= tnLen;
      let nc2 = ni + 1951; if (nc2 >= tnLen) nc2 -= tnLen;
      const n = texNoise[ni] * (1.2 - l3 / 255);
      r += n + texNoiseC[ni]; g += n + texNoiseC[nc1]; b += n + texNoiseC[nc2];
      if (++tx === W) { tx = 0; ty++; }
    }
    px[i] = r; px[i + 1] = g; px[i + 2] = b;
  }
  ctx.putImageData(img, 0, 0);
  // flash: hard light, bright center with fast falloff
  if (photo.flashUsed) {
    const fg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.72);
    fg.addColorStop(0, 'rgba(255,250,235,0.20)'); fg.addColorStop(0.55, 'rgba(255,250,235,0.05)'); fg.addColorStop(1, 'rgba(0,0,10,0.22)');
    ctx.fillStyle = fg; ctx.fillRect(0, 0, W, H);
  }
  // grain (seeded)
  const rng = mulberry32(seed ^ Math.imul(photo.index, 7919));
  const gw = Math.ceil(W / 2), gh = Math.ceil(H / 2);
  const grain = document.createElement('canvas'); grain.width = gw; grain.height = gh;
  const gctx = grain.getContext('2d'); const gimg = gctx.createImageData(gw, gh);
  for (let i = 0; i < gimg.data.length; i += 4) { const v = Math.floor(rng() * 255); gimg.data[i] = gimg.data[i + 1] = gimg.data[i + 2] = v; gimg.data[i + 3] = 255; }
  gctx.putImageData(gimg, 0, 0);
  ctx.save(); ctx.globalAlpha = 0.08; ctx.globalCompositeOperation = 'overlay'; ctx.imageSmoothingEnabled = false;
  ctx.drawImage(grain, 0, 0, W, H); ctx.restore();
  /* v0.1.36: the texture's own soft vignette (recipe: up to 0.15,
     outer area only) on top of the grade's vignette below */
  if (tex) {
    const tg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.28, W / 2, H / 2, Math.max(W, H) * 0.72);
    tg.addColorStop(0, 'rgba(0,0,0,0)'); tg.addColorStop(1, 'rgba(0,0,0,0.15)');
    ctx.fillStyle = tg; ctx.fillRect(0, 0, W, H);
  }
  // light leak on one frame per roll
  if (roll && photo.index === leakIndexOf(roll)) {
    const lg = ctx.createLinearGradient(W * 0.72, 0, W, 0);
    lg.addColorStop(0, 'rgba(255,110,30,0)'); lg.addColorStop(1, 'rgba(255,130,40,0.38)');
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = lg; ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  // strong vignette
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.36, W / 2, H / 2, Math.max(W, H) * 0.78);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.52)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  procCache.set(photo.id, cv);
  return cv;
}
/* Decode a photo's drawing layer into a drawable image, or null.
   A stored blob that does not decode is regenerated from the photo's
   strokes and the healed blob persisted — the same policy as the
   viewer (v0.1.19). Shared by exports and thumbnail compositing. */
async function drawingDrawable(photo) {
  if (!photo.drawingBlob) return null;
  try { return await createImageBitmap(photo.drawingBlob); } catch (e) { /* fall through to regeneration */ }
  const healed = await regenDrawingBlob(photo);
  if (healed) {
    try { const d = await createImageBitmap(healed); persistHealedDrawing(photo, healed); return d; } catch (e) { /* give up on the layer */ }
  }
  return null;
}
/* The canvas thumbnails/lists should show: the processed photo WITH
   its drawing composited — the same image exportCanvas produces
   (v0.1.23; before this, album covers, the roll grid and the board
   rendered processedCanvas only, so paintings never appeared in
   lists). Photos without a drawing return the shared processedCanvas
   untouched (no extra work, cache intact); photos with one get a
   composited copy, memoised per photo and invalidated whenever the
   drawing blob or stroke count changes. A drawing that cannot be
   decoded resolves through drawingDrawable (regeneration/heal), so a
   thumbnail can never turn into a broken image either. */
const compCache = new Map();
async function displayCanvas(photo) {
  const base = await processedCanvas(photo);
  if (!photo.drawingBlob) return base;
  const stamp = (photo.drawingBlob.size || 0) + ':' + ((photo.strokes || []).length) + ':' + (photo.blob ? photo.blob.size : 0);
  const hit = compCache.get(photo.id);
  if (hit && hit.stamp === stamp) return hit.cv;
  const out = document.createElement('canvas'); out.width = base.width; out.height = base.height;
  const ctx = out.getContext('2d'); ctx.drawImage(base, 0, 0);
  const d = await drawingDrawable(photo);
  if (d) {
    ctx.imageSmoothingEnabled = false; // 1:1 copy, same as export
    ctx.drawImage(d, 0, 0, out.width, out.height); if (d.close) d.close();
  }
  if (compCache.size > 64) compCache.clear();
  compCache.set(photo.id, { stamp, cv: out });
  return out;
}
async function exportCanvas(photo) {
  const cv = await processedCanvas(photo);
  const out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
  const ctx = out.getContext('2d'); ctx.drawImage(cv, 0, 0);
  if (photo.drawingBlob) {
    /* v0.1.22: this used to await createImageBitmap(drawingBlob)
       directly, so one undecodable drawing layer threw and aborted
       the WHOLE (batch) save with an unhandled rejection — the share
       silently produced nothing. Now the layer is resolved through
       drawingDrawable (regeneration included) and, worst case, the
       photo is exported without its drawing instead of failing the
       entire save. Nothing in the save path writes or deletes photo
       records; the only write is the healed-blob persistence inside
       drawingDrawable, which replaces a broken blob with a decodable
       one generated from the photo's own strokes. */
    const d = await drawingDrawable(photo);
    if (d) {
      ctx.imageSmoothingEnabled = false; // 1:1 copy: no interpolation fringe
      ctx.drawImage(d, 0, 0, out.width, out.height); if (d.close) d.close();
    }
  }
  return out;
}
async function exportBlob(photo) {
  const out = await exportCanvas(photo);
  return new Promise(res => out.toBlob(res, 'image/jpeg', 0.92));
}
/* film strip: all frames on one black film band with perforations. No text, dates or watermarks. */
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function setBusy(on) { $('#busy').classList.toggle('hidden', !on); }
async function shareOrDownload(photos, zipName) { setBusy(true); try { await shareOrDownloadInner(photos, zipName); } finally { setBusy(false); } }
async function shareOrDownloadInner(photos, zipName) {
  const files = [];
  const usedNames = new Set();
  for (const p of photos) {
    const b = await exportBlob(p);
    let name = fileStamp(p.capturedAt) + '.jpg';
    if (usedNames.has(name)) { let n = 2; while (usedNames.has(name.replace('.jpg', '_' + n + '.jpg'))) n++; name = name.replace('.jpg', '_' + n + '.jpg'); }
    usedNames.add(name);
    files.push(new File([b], name, { type: 'image/jpeg' }));
  }
  if (files.length && navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  if (files.length === 1) { download(files[0], files[0].name); return; }
  const zip = await zipBlob(files.map((f, i) => ({ name: f.name, blob: f, time: photos[i].capturedAt })));
  download(zip, zipName || ('eight-camera_' + fileStamp(Date.now()) + '.zip'));
}

/* ---------- app state ---------- */
let currentRoll = null;
let viewStack = ['camera'];
let photoCtx = { list: [], idx: 0, rollId: null };
let lastCellRect = null, pendingZoom = false;
const VIEW_MS = () => settings.testMode ? 60 * 1000 : 7 * 24 * 3600 * 1000;

/* ---------- roll stock & daily refill (v0.1.35) ----------
   The per-day shot limit (16/day, reset at midnight, in-progress roll
   discarded by the date change) is gone. The model now:
   - the shooting roll simply persists across days, remaining shots
     included — nothing about it is keyed to a date;
   - rolls are a stock: settings.rollStock counts UNUSED rolls, and the
     shooting roll (an IndexedDB record, as before) counts as one more.
     Held total = rollStock + (shooting roll ? 1 : 0), capped at
     MAX_ROLLS (2), so at most 2 x 8 = 16 shots are ever available;
   - once per local day (settings.lastRefill), the stock is topped up
     so the held total is MAX_ROLLS again — never above it, however
     many days were skipped;
   - finishing a roll moves it to the album and promotes one stocked
     roll into the shooting slot; with an empty stock there is no
     shooting roll and the camera cannot shoot until the next refill.
   The stock counters live in localStorage settings (not IndexedDB), so
   the DB format is unchanged. Legacy shooting rolls (created by older
   versions, carrying their creation date) are found by state alone and
   carry over untouched; the first refill under the new model tops a
   migrated device up to MAX_ROLLS held. */
const NO_ROLL_MSG = 'ロールがありません（明日補充されます）';
function rollsHeld() { return settings.rollStock + (currentRoll ? 1 : 0); }
async function refillRollsIfNeeded() {
  const tk = dayKey(Date.now());
  if (settings.lastRefill === tk) return;
  const rolls = await dbAll('rolls');
  const hasShooting = rolls.some(r => r.state === 'shooting');
  if (settings.rollStock + (hasShooting ? 1 : 0) < MAX_ROLLS) {
    settings.rollStock = MAX_ROLLS - (hasShooting ? 1 : 0);
  }
  settings.lastRefill = tk;
  saveSettings();
}
/* The current shooting roll: the existing one if there is one, else
   one promoted out of stock, else null (nothing to shoot with). */
async function ensureShootingRoll() {
  const rolls = await dbAll('rolls');
  const existing = rolls.find(x => x.state === 'shooting');
  if (existing) return existing;
  if (settings.rollStock <= 0) return null;
  settings.rollStock--; saveSettings();
  const r = { id: uid(), state: 'shooting', createdAt: Date.now(), completedAt: null, developAt: null, seed: (Math.random() * 0xFFFFFFFF) >>> 0, shotCount: 0 };
  await dbPut('rolls', r);
  return r;
}
/* ---------- expiry cleanup ----------
   v0.1.32: the favourites feature was removed, so expiry now applies to
   every photo with no exceptions. A photo whose roll no longer exists
   (an orphan left over from the favourites era, when starred photos
   survived their roll) is unreachable in the UI and is deleted once it
   is older than the view window. Legacy `favorite` fields on existing
   records are simply ignored. */
let cleanupInFlight = false;
async function cleanupExpired() {
  /* v0.1.37: re-entrancy guard. The day-rollover maintenance (app
     resume / date-change check) can call this while the init-time
     call is still running; a concurrent second pass would walk the
     same rolls and photos and repeat the same deletes, so it is
     skipped instead — the pass already in flight covers the same
     expiry set (expiry is measured in days, not milliseconds). */
  if (cleanupInFlight) return;
  cleanupInFlight = true;
  try {
    const now = Date.now(); const rolls = await dbAll('rolls');
    const rollIds = new Set(rolls.map(r => r.id));
    for (const r of rolls) {
      if ((r.state === 'ready' || r.state === 'developed') && r.developAt && now - r.developAt > VIEW_MS()) {
        const photos = await photosOfRoll(r.id);
        for (const p of photos) await dbDel('photos', p.id);
        await dbDel('rolls', r.id);
        rollIds.delete(r.id);
      }
    }
    const photos = await dbAll('photos');
    for (const p of photos) {
      if ((!p.rollId || !rollIds.has(p.rollId)) && now - p.capturedAt > VIEW_MS()) await dbDel('photos', p.id);
    }
  } finally { cleanupInFlight = false; }
}


/* ---------- view switching ---------- */
let navDir = 'fwd';
let navLockUntil = 0;
function showView(name) {
  document.querySelectorAll('.view').forEach(v => {
    v.classList.remove('active', 'anim-fwd', 'anim-back', 'anim-scale', 'anim-fade', 'nav-drag');
    /* v0.1.16 defence in depth: a view must never come up (or go away)
       carrying a leftover inline transform/transition from any gesture
       machinery — that residue is what "the slide animation is broken"
       looked like on device. Screen swipe nav no longer sets either, so
       this is a guarantee, not a cleanup path. */
    v.style.transform = '';
    v.style.transition = '';
  });
  const el = $('#view-' + name);
  el.classList.add('active', navDir === 'back' ? 'anim-back' : name === 'camera' ? 'anim-fade' : 'anim-fwd');
  navLockUntil = Date.now() + 360; /* swallow repeat swipes while the transition runs */
}
function go(name) { navDir = 'fwd'; viewStack.push(name); showView(name); }
function back() {
  navDir = 'back';
  if (viewStack.length <= 1) viewStack = ['camera']; /* never pop the root away */
  else viewStack.pop();
  const top = viewStack[viewStack.length - 1] || 'camera';
  showView(top);
  if (top === 'camera') updateCounters();
  if (top === 'album') renderAlbum();
  if (top === 'roll') renderRoll(currentRollId);
}
document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', back));

/* ---------- swipe navigation (v0.1.11) ----------
   Separation of concerns, so gestures never fight:
   - Screen-level swipes are tracked ONLY on non-interactive areas (headers,
     list background, the camera finder) or from the left screen edge
     (startX <= 28px) for "back" on child screens.
   - Roll cards own their row-level left swipe (delete) and are excluded here.
   - The photo viewer and the drawing screen are excluded entirely (viewer
     photo swipes and drawing/pinch keep priority).
   - Grid bodies are excluded except for the edge rule (vertical scroll and
     pinch column changes keep priority).
   A single-pointer, clearly horizontal gesture (>70px, |dx| > 1.6|dy|) is
   required, and the nav lock in showView() swallows repeats mid-transition. */
function anyOverlayOpen() {
  return !$('#confirmDlg').classList.contains('hidden');
}
/* a completed swipe must not also produce a click on whatever it ended
   on. v0.1.16: the suppression is matched by POSITION, not just time —
   the gesture's own synthetic click fires at the release point, so only
   a click within 24px of that point (and 350ms) is eaten. The old
   blanket 400ms window also ate a deliberate back-button tap made right
   after a swipe, which read on device as "the back button does not
   respond". */
let lastSwipeNav = null;
document.addEventListener('click', e => {
  if (lastSwipeNav && Date.now() - lastSwipeNav.t < 350 &&
      Math.hypot(e.clientX - lastSwipeNav.x, e.clientY - lastSwipeNav.y) < 24) {
    lastSwipeNav = null;
    e.stopPropagation(); e.preventDefault();
  }
}, true);
function addSwipeNav(el, opts) {
  /* v0.1.16: back to the v0.1.11 threshold semantics — the handler fires
     IMMEDIATELY on pointerup, and the view element is never transformed.
     The v0.1.14 finger-follow version broke navigation on the real
     device ("slide animation broken / cannot go back"), and both failure
     modes were reproduced in Chromium before this revert:
       (1) a second finger landing mid-drag set tracking=false, after
           which the first pointer's pointerup took an early return and
           never cleared the drag transform — the view stayed shifted
           (translateX(60px) still present 600ms later);
       (2) completion was deferred to a setTimeout (up to ~280ms) that
           the nav lock did NOT cover (the lock is only set inside
           showView, which ran after the timeout), so a second gesture
           landing inside the completion window fired the handler a
           second time — one intended back-swipe on the roll screen
           popped the stack twice (['camera','album','roll'] ->
           ['camera']), skipping a screen and desyncing back().
     With no inline transform, no completion timer and no deferred
     handler there is nothing left to stick, race or double-fire; the
     incoming view keeps the showView direction animation. The viewer's
     finger-follow paging (peek) is a separate mechanism on #photoStage
     and is unchanged. */
  let sx = 0, sy = 0, tracking = false, pid = null;
  el.addEventListener('pointerdown', e => {
    if (pid !== null) return; /* a pointer is already tracked: extra fingers change nothing */
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (Date.now() < navLockUntil || anyOverlayOpen()) return;
    const t = e.target;
    if (opts.exclude && t.closest && t.closest(opts.exclude)) return;
    sx = e.clientX; sy = e.clientY;
    if (opts.edgeOnly && !(sx <= 28 || (t.closest && t.closest('.bar')))) return;
    pid = e.pointerId; tracking = true;
  });
  el.addEventListener('pointerup', e => {
    if (!tracking || e.pointerId !== pid) return;
    tracking = false; pid = null;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Date.now() < navLockUntil || anyOverlayOpen()) return;
    const handler = dx < 0 ? opts.onLeft : opts.onRight;
    if (handler && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      lastSwipeNav = { t: Date.now(), x: e.clientX, y: e.clientY };
      handler();
    }
  });
  const cancel = e => { if (e.pointerId === pid) { pid = null; tracking = false; } };
  el.addEventListener('pointercancel', cancel);
}
/* camera: swipe left on the finder goes to the album (controls excluded) */
addSwipeNav($('#view-camera'), {
  exclude: 'button, .cam-top, .cam-bottom, #firstNotice, #camError, #camToast',
  onLeft: () => { go('album'); renderAlbum(); }
});
/* album: swipe right on the header / list background goes back to the
   camera. Roll cards are excluded: their left swipe is row delete. */
addSwipeNav($('#view-album'), {
  exclude: '.roll-card, .swipe-del, button',
  onRight: () => back()
});
/* roll grid: back-swipe from the left edge or the header only (grid body keeps
   scroll / pinch / tap) */
addSwipeNav($('#view-roll'), {
  exclude: 'button, #selBar',
  edgeOnly: true,
  onRight: () => back()
});
/* settings: right swipe on non-interactive areas goes back */
addSwipeNav($('#view-settings'), {
  exclude: 'button, input, label',
  onRight: () => back()
});

/* ---------- confirm dialog ---------- */
let confirmCb = null;
function askConfirm(msg, yesLabel, cb, detail, opts) {
  $('#confirmMsg').textContent = msg;
  const det = $('#confirmDetail');
  if (det) { if (detail) { det.textContent = detail; det.classList.remove('hidden'); } else { det.textContent = ''; det.classList.add('hidden'); } }
  const yes = $('#btnConfirmYes');
  yes.textContent = yesLabel || '削除';
  /* opts.danger === false gives the yes button the plain style (the
     non-destructive draw-save confirmation, v0.1.34); every call resets
     both the style and the no label so nothing leaks into the next
     dialog */
  yes.classList.toggle('danger', !(opts && opts.danger === false));
  $('#btnConfirmNo').textContent = (opts && opts.noLabel) || 'キャンセル';
  confirmCb = cb; const d = $('#confirmDlg'); d.classList.remove('hidden', 'closing');
}
function closeDlg() { const d = $('#confirmDlg'); if (d.classList.contains('hidden')) return; d.classList.add('closing'); setTimeout(() => { d.classList.add('hidden'); d.classList.remove('closing'); }, REDUCED ? 0 : 170); }
$('#btnConfirmNo').addEventListener('click', () => { closeDlg(); confirmCb = null; });
$('#btnConfirmYes').addEventListener('click', () => { closeDlg(); if (confirmCb) confirmCb(); confirmCb = null; });

/* ---------- camera ---------- */
const video = $('#finder');
let stream = null, capturing = false, audioCtx = null, rollJustCompleted = false;
let shootLeft = 8; /* cached shots left in the current roll, refreshed by updateCounters; lets the shutter guard decide synchronously */
async function startCamera() {
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('unsupported');
    let s = null;
    try {
      /* all-ideal constraints (never OverconstrainedError): facing mode
         plus a high resolution ask since v0.1.31 — the LCD view canvas
         renders at up to 3x the display size, and a default-resolution
         stream (often 1280x720 or less) was the ceiling on how sharp
         the finder could look. 1920x1440 (4:3) is what iPhone rear
         cameras offer for video; the portrait 2:3 crop uses the full
         frame height, so height is what matters. Capture output is
         unchanged: it centre-crops the same LCD-box aspect and caps
         the long side at 1600px regardless of stream size. */
      s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
    } catch (e) {
      s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
    stream = s;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.srcObject = stream;
    fitVideo(); setTimeout(fitVideo, 400);
    try { await video.play(); } catch (e) {
      video.addEventListener('loadedmetadata', () => { video.play().catch(() => {}); }, { once: true });
    }
    $('#camError').classList.add('hidden');
    diag('camera started: ' + videoDiag());
  } catch (e) {
    $('#camError').classList.remove('hidden');
    diag('getUserMedia failed: ' + videoDiag(e));
  }
}
$('#btnCamRetry').addEventListener('click', startCamera);
let toastTimer = null;
function showCamMsg(msg, isErr) {
  const t = $('#camToast');
  t.textContent = msg; t.classList.remove('hidden', 'shake'); void t.offsetWidth; if (isErr) t.classList.add('shake');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), settings.testMode ? 6000 : 2800);
}
/* app-wide toast (any screen): used so a failed save/delete is never silent */
let appToastTimer = null;
function showAppMsg(msg, isErr) {
  const t = $('#appToast'); if (!t) return;
  t.textContent = msg; t.classList.remove('hidden', 'shake'); void t.offsetWidth; if (isErr) t.classList.add('shake');
  clearTimeout(appToastTimer);
  appToastTimer = setTimeout(() => t.classList.add('hidden'), 3400);
}
/* test-mode diagnostics: last few events/errors on screen, for real-device debugging */
const diagLines = [];
function diag(msg) {
  if (!settings.testMode) return;
  const el = $('#camDiag');
  diagLines.push(new Date().toLocaleTimeString('ja-JP') + ' ' + msg);
  while (diagLines.length > 4) diagLines.shift();
  el.textContent = diagLines.join('\n');
  el.classList.remove('hidden');
}
/* frame-arrival wait: loadeddata/canplay events + requestVideoFrameCallback when present,
   otherwise polling for videoWidth>0 AND currentTime actually advancing.
   Never fails on an instant readyState check alone. */
function waitForFrame(timeoutMs) {
  return new Promise(resolve => {
    let done = false, rvfcId = null, poll = null, to = null;
    const cleanup = () => {
      video.removeEventListener('loadeddata', onEvent);
      video.removeEventListener('canplay', onEvent);
      if (rvfcId !== null && video.cancelVideoFrameCallback) { try { video.cancelVideoFrameCallback(rvfcId); } catch (e) {} }
      if (poll) clearInterval(poll);
      if (to) clearTimeout(to);
    };
    const finish = ok => { if (done) return; done = true; cleanup(); resolve(ok); };
    const hasFrame = () => video.videoWidth > 0 && video.readyState >= 2;
    function onEvent() { if (hasFrame() && typeof video.requestVideoFrameCallback !== 'function') finish(true); }
    video.addEventListener('loadeddata', onEvent);
    video.addEventListener('canplay', onEvent);
    if (typeof video.requestVideoFrameCallback === 'function') {
      rvfcId = video.requestVideoFrameCallback(() => { if (video.videoWidth > 0) finish(true); });
    }
    let lastT = -1, progressed = 0;
    poll = setInterval(() => {
      if (!hasFrame()) return;
      if (video.currentTime !== lastT) { progressed++; lastT = video.currentTime; if (progressed >= 2) finish(true); }
    }, 120);
    to = setTimeout(() => finish(hasFrame()), timeoutMs);
    if (hasFrame() && video.currentTime > 0) { /* already playing: the poll/rvfc path will confirm */ }
  });
}
/* video/track state snapshot for test-mode diagnostics */
function videoDiag(e) {
  const t = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
  return 'readyState=' + video.readyState + ' video=' + video.videoWidth + 'x' + video.videoHeight +
    ' paused=' + video.paused + ' currentTime=' + video.currentTime.toFixed(2) +
    ' track=' + (t ? ('readyState=' + t.readyState + ' muted=' + t.muted + ' enabled=' + t.enabled) : 'none') +
    (e ? ' error=' + (e && e.name) + ': ' + (e && e.message) : '');
}
/* blank-frame check: a captured canvas that is one flat color means no real frame was drawn */
function isBlankCanvas(cv) {
  try {
    const s = document.createElement('canvas'); s.width = 16; s.height = 12;
    const x = s.getContext('2d'); x.drawImage(cv, 0, 0, 16, 12);
    const d = x.getImageData(0, 0, 16, 12).data;
    let mn = 255, mx = 0;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (lum < mn) mn = lum;
      if (lum > mx) mx = lum;
    }
    return (mx - mn) < 2;
  } catch (e) { return false; }
}
function shutterSound() {
  /* sound setting (v0.1.11): off means no shutter sound at all; the haptic
     tick is not a sound and stays.
     v0.1.14: two-stage mechanical sound, replacing the old flat
     "white noise x2 through a highpass" electronic click.
       stage 1 (at 0ms): band-limited noise (lowpass 650Hz) + a decaying
         140Hz sine — the low "thock" of the shutter body.
       stage 2 (at +80ms): a short, quieter high-band noise burst
         (highpass 2600Hz) — the curtain closing, completing a "ka-sha".
     The schedule is published on window.__shutterSchedule so automated
     verification can check the stage timing / bands without a microphone. */
  if (settings.shutterSound === false) { if (navigator.vibrate) navigator.vibrate(12); return; }
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t = audioCtx.currentTime;
    const sr = audioCtx.sampleRate;
    const noiseBuf = dur => {
      const buf = audioCtx.createBuffer(1, Math.ceil(sr * dur), sr);
      const d = buf.getChannelData(0);
      for (let j = 0; j < d.length; j++) { const k = 1 - j / d.length; d[j] = (Math.random() * 2 - 1) * k * k; }
      return buf;
    };
    const stage = (at, dur, type, freq, peak) => {
      const src = audioCtx.createBufferSource(); src.buffer = noiseBuf(dur);
      const f = audioCtx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(peak, t + at);
      g.gain.exponentialRampToValueAtTime(0.001, t + at + dur);
      src.connect(f); f.connect(g); g.connect(audioCtx.destination); src.start(t + at);
    };
    /* stage 1: low body resonance */
    stage(0, 0.09, 'lowpass', 650, 0.55);
    const osc = audioCtx.createOscillator(); osc.type = 'sine'; osc.frequency.value = 140;
    const og = audioCtx.createGain();
    og.gain.setValueAtTime(0.32, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
    osc.connect(og); og.connect(audioCtx.destination); osc.start(t); osc.stop(t + 0.09);
    /* stage 2: curtain close, 80ms later, shorter and quieter */
    stage(0.08, 0.04, 'highpass', 2600, 0.22);
    window.__shutterSchedule = { version: '0.1.14', stages: [
      { at: 0, kind: 'noise', filter: 'lowpass', freq: 650, dur: 0.09, peak: 0.55 },
      { at: 0, kind: 'sine', freq: 140, dur: 0.085, peak: 0.32 },
      { at: 0.08, kind: 'noise', filter: 'highpass', freq: 2600, dur: 0.04, peak: 0.22 }
    ] };
    if (navigator.vibrate) navigator.vibrate(12);
  } catch (e) {}
}
function frameBrightness() {
  const c = document.createElement('canvas'); c.width = 32; c.height = 24;
  const x = c.getContext('2d'); x.drawImage(video, 0, 0, 32, 24);
  const d = x.getImageData(0, 0, 32, 24).data; let s = 0;
  for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return s / (d.length / 4);
}
/* roll-complete chime (v0.1.14, user: 「ぴろん」): one bright note when a
   roll is finished, played ~450ms after completion is detected so it
   lands after the 8th shot's shutter sound, together with the counter
   glow / "ロールが完成しました" message. A sine fundamental gliding
   gently down (1568Hz -> 1047Hz over 220ms) with a quiet 2x harmonic —
   a soft "pi-ron", not a square-wave beep. Controlled by its OWN
   setting (settings.rollSound, default on), independent of the shutter
   sound setting. The schedule is published for verification. */
function rollCompleteSound() {
  if (settings.rollSound === false) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t = audioCtx.currentTime + 0.01;
    const mk = (mult, peak, dur) => {
      const o = audioCtx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(1567.98 * mult, t);
      o.frequency.exponentialRampToValueAtTime(1046.5 * mult, t + 0.22);
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t + dur + 0.05);
    };
    mk(1, 0.26, 0.5);   /* fundamental */
    mk(2, 0.07, 0.3);   /* soft harmonic sparkle */
    window.__rollSoundSchedule = { version: '0.1.14', at: Date.now(), notes: [
      { type: 'sine', from: 1567.98, to: 1046.5, glideMs: 220, peak: 0.26, dur: 0.5 },
      { type: 'sine', from: 3135.96, to: 2093, glideMs: 220, peak: 0.07, dur: 0.3 }
    ] };
  } catch (e) {}
}
async function setTorch(on) {
  try {
    const track = stream && stream.getVideoTracks()[0];
    if (track && track.getCapabilities && track.getCapabilities().torch) {
      await track.applyConstraints({ advanced: [{ torch: on }] }); return true;
    }
  } catch (e) {}
  return false;
}
/* immediate press feedback: blackout + shutter sound come first, before any capture work */
function pressFeedback() {
  shutterSound();
  const bo = $('#blackout'); bo.classList.add('on'); setTimeout(() => bo.classList.remove('on'), 110);
  /* presentation only: brief flash frame + film-advance jiggle of the finder */
  const fl = $('#shotFlash'); fl.classList.remove('on'); void fl.offsetWidth; fl.classList.add('on');
  const fw = document.querySelector('.finder-wrap'); fw.classList.remove('advance'); void fw.offsetWidth; fw.classList.add('advance');
  setTimeout(() => fw.classList.remove('advance'), 340);
}
/* shared save path: used by the live capture and the file-input fallback alike */
async function savePhoto(blob, useFlash) {
  const idx = currentRoll.shotCount + 1;
  const photo = { id: uid(), rollId: currentRoll.id, index: idx, capturedAt: Date.now(), blob, drawingBlob: null, strokes: [], drawUsed: false, flashUsed: useFlash, tex: 1 };
  await dbPut('photos', photo);
  currentRoll.shotCount = idx;
  if (idx >= 8) { rollJustCompleted = true;
    currentRoll.state = 'ready';
    currentRoll.completedAt = photo.capturedAt;
    currentRoll.developAt = photo.capturedAt;
    await dbPut('rolls', currentRoll);
    /* v0.1.35: the next roll comes out of stock; with an empty stock
       there is no shooting roll until the next daily refill */
    currentRoll = await ensureShootingRoll();
  } else {
    await dbPut('rolls', currentRoll);
  }
}
async function capture() {
  if (capturing || !currentRoll) return;
  if (!stream) { $('#camError').classList.remove('hidden'); diag('capture: no stream'); return; }
  capturing = true; $('#shutterBtn').disabled = true;
  try {
    if (currentRoll.shotCount >= 8) { return; }
    /* restart playback inside the shutter flow, then wait for real frames (events / rVFC / currentTime progress) */
    try { const p = video.play(); if (p) p.catch(() => {}); } catch (e) {}
    let frameOk = await waitForFrame(2600);
    if (!frameOk) {
      try { const p = video.play(); if (p) p.catch(() => {}); } catch (e) {}
      frameOk = await waitForFrame(2600);
    }
    if (!frameOk) {
      showCamMsg('カメラの準備ができていません', true);
      diag('frame timeout: ' + videoDiag());
      return;
    }
    let useFlash = settings.flash === 'on';
    if (settings.flash === 'auto') useFlash = frameBrightness() < 55;
    let torchOn = false;
    if (useFlash) { torchOn = await setTorch(true); if (torchOn) await new Promise(r => setTimeout(r, 380)); }
    const drawOnce = () => {
      const vw = video.videoWidth, vh = video.videoHeight;
      /* v0.1.21: the photo takes the aspect ratio of the finder at the
         moment of the shot (was: fixed 3:2, so a portrait-held phone
         still produced landscape photos). #finder IS the video
         element, shown object-fit:cover over its box; centre-cropping
         the frame to that box's aspect saves exactly the field of
         view the finder displayed — portrait when held portrait,
         landscape when the phone is rotated. The ratio is decided
         per shot and frozen into the saved blob's dimensions, so it
         never changes afterwards. Falls back to 3:2 only if the
         finder has no size (cannot happen while a frame is live). */
      /* v0.1.29: the reference box is the LCD screen (.lcd-screen),
         not the video element — the video is cover-fitted by JS
         (fitVideo, below) so its own rect no longer equals the
         display box. Display crop and capture crop both derive from
         this one box, so they always agree. */
      const fr = (document.querySelector('.lcd-screen') || video).getBoundingClientRect();
      const targetAR = (fr.width > 0 && fr.height > 0) ? fr.width / fr.height : 3 / 2;
      let sw = vw, sh = vw / targetAR;
      if (sh > vh) { sh = vh; sw = vh * targetAR; }
      const sx = (vw - sw) / 2, sy = (vh - sh) / 2;
      const scale = Math.min(1, 1600 / Math.max(sw, sh));
      const W = Math.round(sw * scale), H = Math.round(sh * scale);
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d');
      if (useFlash && !torchOn) x.filter = 'brightness(1.32) contrast(1.03)';
      x.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
      return c;
    };
    let cv = drawOnce();
    if (isBlankCanvas(cv)) {
      /* drawn frame was flat/empty: wait for the next real frame and retry once */
      diag('blank frame, retrying: ' + videoDiag());
      await new Promise(r => setTimeout(r, 350));
      try { const p = video.play(); if (p) p.catch(() => {}); } catch (e) {}
      await waitForFrame(1200);
      cv = drawOnce();
      if (isBlankCanvas(cv)) {
        if (torchOn) await setTorch(false);
        showCamMsg('撮影に失敗しました', true);
        diag('blank frame after retry: ' + videoDiag());
        return;
      }
    }
    if (torchOn) await setTorch(false);
    let blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) { await new Promise(r => setTimeout(r, 200)); blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85)); }
    if (!blob) { showCamMsg('撮影に失敗しました', true); diag('toBlob returned null: ' + videoDiag()); return; }
    await savePhoto(blob, useFlash);
  } catch (e) {
    showCamMsg('撮影に失敗しました', true);
    diag('capture failed: ' + videoDiag(e));
  } finally {
    capturing = false; $('#shutterBtn').disabled = false; updateCounters(true);
  }
}
/* shutter trigger: pointerup (reliable on mobile) + click (mouse/keyboard), deduped so one press = one shot.
   Feedback (blackout + sound) fires immediately on press, before any capture work. */
let lastTrigger = 0;
function shutterTrigger() {
  const now = Date.now();
  if (now - lastTrigger < 450) return;
  lastTrigger = now;
  /* v0.1.14 bug fix: when no shot can be taken (no roll available —
     the stock model since v0.1.35 — roll already full, or a capture is
     in flight), the press feedback used to
     fire anyway — shutterTrigger played the sound / blackout / flash /
     film-advance first and capture() only discovered afterwards that it
     could not shoot, so an exhausted camera still "acted" the shot. Now
     the blocked state is decided BEFORE any feedback: no sound, no
     blackout, no flash, no advance — only the disabled look (the button
     is :disabled, greyed) plus, when no shot is available, the plain message. */
  if (capturing) return;
  if (!currentRoll || currentRoll.shotCount >= 8 || shootLeft <= 0) {
    if (shootLeft <= 0) showCamMsg(NO_ROLL_MSG);
    diag('shutter blocked: no shot available');
    return;
  }
  diag('shutter pressed');
  pressFeedback();
  /* iOS plays back most reliably when play() is called inside the user-gesture flow */
  try { const p = video.play(); if (p) p.catch(() => {}); } catch (e) {}
  capture();
}
$('#shutterBtn').addEventListener('pointerup', shutterTrigger);
$('#shutterBtn').addEventListener('click', shutterTrigger);
/* shutter press travel (v0.1.14): the dome starts sinking on pointerdown
   (not just :active), reaches its deepest point while the shot fires on
   pointerup — so sound / blackout / capture are in sync with the bottom
   of the travel — and springs back with a slight overshoot over ~300ms
   once the finger lifts. Rapid presses clear the pending release first,
   so the animation restarts cleanly instead of stacking. This listener
   is registered AFTER shutterTrigger's pointerup, so the shot (and its
   feedback) fires before the release animation begins. */
(() => {
  const btn = $('#shutterBtn');
  let releaseTimer = null;
  btn.addEventListener('pointerdown', () => {
    /* no press travel when no shot can be taken (v0.1.14): the disabled /
       blocked shutter stays visually still instead of sinking */
    if (btn.disabled || capturing || shootLeft <= 0 || !currentRoll || currentRoll.shotCount >= 8) return;
    clearTimeout(releaseTimer);
    btn.classList.remove('releasing');
    btn.classList.add('pressing');
    /* warm the AudioContext inside the press gesture so the two-stage
       shutter sound can start without latency at fire time (the context
       is still only ever created/resumed on this pre-capture path) */
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {}
  });
  const release = () => {
    if (!btn.classList.contains('pressing')) return;
    btn.classList.remove('pressing');
    btn.classList.add('releasing');
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => btn.classList.remove('releasing'), 340);
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
})();
/* fallback: when getUserMedia is unavailable (e.g. home-screen PWA), shoot via the OS camera through a capture file input */
$('#btnFileShot').addEventListener('click', async () => {
  if (!currentRoll) { showCamMsg(NO_ROLL_MSG); return; }
  if (currentRoll.shotCount >= 8) { updateCounters(); return; }
  $('#fileCapture').click();
});
$('#fileCapture').addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file || capturing || !currentRoll) return;
  if (currentRoll.shotCount >= 8) { updateCounters(); return; }
  capturing = true;
  try {
    let bmp = null;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (err) { try { bmp = await createImageBitmap(file); } catch (err2) {} }
    if (!bmp) { showCamMsg('写真を読み込めませんでした'); return; }
    const vw = bmp.width, vh = bmp.height;
    /* v0.1.28: the finder is a fixed portrait 2:3 LCD now, so the file
       fallback crops to the same portrait 2:3 (was: fixed landscape 3:2) */
    const targetAR = 2 / 3; let sw = vw, sh = vw / targetAR;
    if (sh > vh) { sh = vh; sw = vh * targetAR; }
    const sx = (vw - sw) / 2, sy = (vh - sh) / 2;
    const scale = Math.min(1, 1600 / Math.max(sw, sh));
    const W = Math.round(sw * scale), H = Math.round(sh * scale);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    cv.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, W, H);
    if (bmp.close) bmp.close();
    let blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) { await new Promise(r => setTimeout(r, 200)); blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85)); }
    if (!blob) { showCamMsg('撮影に失敗しました', true); diag('file capture: toBlob returned null'); return; }
    await savePhoto(blob, false);
    pressFeedback();
  } catch (e) {
    showCamMsg('撮影に失敗しました', true);
    diag('file capture error: ' + (e && e.name) + ' ' + (e && e.message));
  } finally {
    capturing = false; updateCounters(true);
  }
});
async function updateCounters(pop) {
  /* v0.1.35: every counter refresh first runs the daily refill (a date
     change while the app sat open tops the stock back up) and promotes
     a stocked roll into an empty shooting slot, so the displays below
     always reflect the stock model. */
  await refillRollsIfNeeded();
  if (!currentRoll) currentRoll = await ensureShootingRoll();
  const held = rollsHeld();
  shootLeft = currentRoll ? Math.max(0, 8 - currentRoll.shotCount) : 0;
  /* v0.1.14 bug fix — the counter used to show the NEW roll's remaining
     count the instant a roll was finished (savePhoto swaps currentRoll
     to a fresh roll before updateCounters runs), so right after using a
     roll up the display read "8 / 8" again, indistinguishable from a
     fresh roll; and with no shots left it still read 8 even though no
     shot could be taken. Now:
       - the displayed remainder is the current roll's remainder (0
         when there is no roll at all);
       - on the update right after a roll completes, it holds 0 (the
         finished roll) through the completion glow/toast, then re-renders
         with the new roll's count. */
  const completedNow = rollJustCompleted;
  let remain = shootLeft;
  if (completedNow) remain = 0;
  const el = $('#remainCount');
  el.textContent = remain;
  el.classList.toggle('last', remain === 1);
  if (pop) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); hudState.popAt = Date.now(); setTimeout(drawHud, 190); }
  if (completedNow) {
    rollJustCompleted = false;
    const cw = document.querySelector('.counter-window');
    cw.classList.remove('complete'); void cw.offsetWidth; cw.classList.add('complete');
    setTimeout(() => cw.classList.remove('complete'), 1200);
    hudState.glowUntil = Date.now() + 1100; setTimeout(drawHud, 1250);
    showCamMsg('ロールが完成しました');
    /* completion chime, slightly after the shutter sound of the 8th shot */
    setTimeout(rollCompleteSound, 450);
    setTimeout(() => { if (!rollJustCompleted) updateCounters(); }, 1300); /* now show the new roll's count */
  }
  document.querySelectorAll('#remainSeg i').forEach((s, i) => s.classList.toggle('off', i >= remain));
  /* v0.1.28: the LCD header shows a battery glyph (HTML) + this number only.
     v0.1.35: the number is the rolls held (stock + shooting roll, max 2);
     it drops by one when a roll is used up, not when one is started. */
  $('#todayRemain').textContent = '' + held;
  /* v0.1.29: mirror the same state into the canvas HUD */
  hudState.remain = remain; hudState.rolls = held; drawHud();
  $('#shutterBtn').disabled = remain <= 0 || capturing;
}
const FLASH_LABELS = { on: 'オン', off: 'オフ', auto: 'オート' };
function renderFlash() {
  $('#flashLabel').textContent = FLASH_LABELS[settings.flash];
  $('#btnFlash').classList.toggle('off', settings.flash === 'off');
  $('#flashLabel').classList.toggle('off', settings.flash === 'off');
  /* v0.1.28: the in-LCD flash indicator follows the same mode
     (auto = bolt + A, on = bolt only, off = bolt with a slash) */
  const lf = $('#lcdFlash'); if (lf) lf.dataset.mode = settings.flash;
  drawHud();
}

/* ---------- v0.1.29: canvas LCD view + canvas HUD ----------
   The picture the user sees is NOT the raw video: each frame is drawn
   onto #lcdView and scaled back up, like a period digicam LCD.
   Capture and frameBrightness keep reading the video element
   directly — full resolution, unchanged — and the video keeps its
   layout box, so the capture aspect logic is untouched. If the canvas
   path fails repeatedly, the canvas hides and the plain video shows
   through (fallback).
   The HUD is drawn on #lcdHud, following the approved sample's canvas
   approach. The state stays where it always was: updateCounters() and
   renderFlash() own the numbers / mode and the (now visually hidden)
   DOM HUD; they mirror into hudState and call drawHud().
   v0.1.30: real-device feedback — the v0.1.29 pass (view at fixed
   164x246, HUD at 183x275, both pixelated) was too coarse, too "bit".
   The backing stores now track the LCD box (see sizeLcdCanvases:
   view at 2x display size — DPR-following up to 3x since v0.1.31 —
   HUD at 1x) and both canvases upscale
   smoothly (image-rendering: auto). drawHud() still lays out in the
   183x275 design space and scales by the backing-store factor, so
   positions and relative sizes are unchanged. */
const lcdView = $('#lcdView'), lcdHud = $('#lcdHud'), camViewEl = $('#view-camera');
const lcdCtx = lcdView ? lcdView.getContext('2d') : null;
const hudCtx = lcdHud ? lcdHud.getContext('2d') : null;
let hudState = { remain: 8, rolls: MAX_ROLLS, popAt: 0, glowUntil: 0 };
const HUD_DW = 183; /* design width: drawHud() lays out in the 183x275
   space and the context is scaled by lcdHud.width / HUD_DW (v0.1.30) */
function drawHud() {
  if (!hudCtx || !lcdHud) return;
  const g = hudCtx, W = HUD_DW, S = lcdHud.width / HUD_DW;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, lcdHud.width, lcdHud.height);
  g.setTransform(S, 0, 0, S, 0, 0);
  g.fillStyle = '#fff'; g.strokeStyle = '#fff';
  /* shadow offsets/blur are NOT scaled by the transform, so multiply
     by S by hand to keep the same look as the 1x design */
  g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 2 * S; g.shadowOffsetX = S; g.shadowOffsetY = S;
  /* counter: remaining shots + segment bar (yellow on the last shot,
     brief fade right after a shot, glow when a roll completes).
     v0.1.31: the post-shot feedback used to also translate the whole
     counter group up by 1.5 design units (= 3 backing px) for 170ms —
     on device that read as the counter physically jumping at every
     shot (user report). The feedback is now opacity-only: the counter
     is drawn at exactly the same coordinates in every state. (The DOM
     HUD's old CSS @keyframes pop has a translate too, but that layer
     has been visibility:hidden since v0.1.29 and cannot be seen; the
     canvas was the visible shifter.) */
  const main = hudState.remain === 1 ? '#ffd60a' : '#fff';
  g.save();
  if (Date.now() - hudState.popAt < 170) { g.globalAlpha = .55; }
  if (Date.now() < hudState.glowUntil) { g.shadowColor = 'rgba(255,255,255,.9)'; g.shadowBlur = 6 * S; }
  g.fillStyle = main;
  g.font = '700 8.5px ui-monospace, Menlo, monospace';
  g.fillText('' + hudState.remain, 6, 13);
  const rw = g.measureText('' + hudState.remain).width;
  g.fillStyle = 'rgba(255,255,255,.85)';
  g.font = '700 6px ui-monospace, Menlo, monospace';
  g.fillText('/ 8', 6 + rw + 2, 13);
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i < hudState.remain ? main : 'rgba(255,255,255,.28)';
    g.fillRect(6 + i * 5.4, 17.5, 4.2, 1.6);
  }
  g.restore();
  /* flash mode, centre top: auto = bolt + A, on = bolt, off = bolt + slash */
  g.save();
  const mode = settings.flash, bx = W / 2 - 5.4, by = 4.6, s = 0.52;
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(bx + 7.2 * s, by);
  g.lineTo(bx, by + 10.2 * s);
  g.lineTo(bx + 4.4 * s, by + 10.2 * s);
  g.lineTo(bx + 3.4 * s, by + 18 * s);
  g.lineTo(bx + 11.4 * s, by + 6.6 * s);
  g.lineTo(bx + 6.6 * s, by + 6.6 * s);
  g.closePath(); g.fill();
  if (mode === 'auto') {
    g.fillStyle = '#fff';
    g.font = '700 7px ui-monospace, Menlo, monospace';
    g.fillText('A', bx + 8, by + 8.8);
  }
  if (mode === 'off') {
    /* slash with a dark under-stroke so it reads as "crossed out"
       instead of merging into the bolt at this size */
    g.beginPath(); g.moveTo(bx + 7.6, by - 1.8); g.lineTo(bx - 1.6, by + 11.4);
    g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = 1.9; g.stroke();
    g.beginPath(); g.moveTo(bx + 7.6, by - 1.8); g.lineTo(bx - 1.6, by + 11.4);
    g.strokeStyle = '#fff'; g.lineWidth = 1; g.stroke();
  }
  g.restore();
  /* rolls held, right: battery glyph over the number (v0.1.35: the
     glyph IS the remaining-rolls gauge — one filled bar per held roll,
     filled from the bottom, max MAX_ROLLS; the number below is the
     same count) */
  g.save();
  const ex = W - 11.5, ey = 5;
  g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = 1;
  g.fillRect(ex + 1.5, ey - 1.6, 3, 1.6);
  g.strokeRect(ex, ey, 6.5, 10.5);
  const bars = Math.max(0, Math.min(MAX_ROLLS, hudState.rolls));
  /* v0.1.36: the bars now divide the frame's inner height by
     MAX_ROLLS (one hairline gap between bars), so a full hold fills
     the frame top to bottom — the old fixed-size bars stopped short
     and left a gap at the top even at max. held=1 fills the bottom
     half, held=0 leaves the frame empty. */
  const ix = ex + 1.1, iy = ey + 1.1, iw = 6.5 - 2.2, ih = 10.5 - 2.2, bgap = 0.8;
  const bh = (ih - bgap * (MAX_ROLLS - 1)) / MAX_ROLLS;
  for (let i = 0; i < bars; i++) g.fillRect(ix, iy + ih - (i + 1) * bh - i * bgap, iw, bh);
  g.font = '700 6.5px ui-monospace, Menlo, monospace';
  const t = '' + hudState.rolls;
  g.fillText(t, ex + 3.25 - g.measureText(t).width / 2, ey + 19.5);
  g.restore();
  g.setTransform(1, 0, 0, 1, 0, 0);
}
let lcdLoopOn = false, lcdFailures = 0;
function lcdFrame() {
  if (!lcdLoopOn) return;
  requestAnimationFrame(lcdFrame);
  if (!lcdCtx || !stream || video.readyState < 2 || !video.videoWidth) return;
  if (!camViewEl.classList.contains('active')) return;
  try {
    const vw = video.videoWidth, vh = video.videoHeight;
    const targetAR = lcdView.width / lcdView.height;
    let sw = vw, sh = vw / targetAR;
    if (sh > vh) { sh = vh; sw = vh * targetAR; }
    lcdCtx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, lcdView.width, lcdView.height);
    lcdFailures = 0;
  } catch (e) {
    if (++lcdFailures > 30) { lcdLoopOn = false; lcdView.style.display = 'none'; diag('lcd view fallback: ' + (e && e.message)); }
  }
}
function startLcdLoop() { if (lcdLoopOn || !lcdCtx) return; lcdLoopOn = true; requestAnimationFrame(lcdFrame); }

/* --- cover-fit for the video element itself (the fallback path) ---
   v0.1.28 real-device bug: after the app was reopened on iPhone, the
   finder picture came back shrunk with black bars on all four sides
   (non-uniform scale), while the HUD and grid — pure CSS layout —
   stayed exactly right. Measured for this fix: the app never resizes
   the video in JS, the only #finder rule is inset:0 +
   object-fit:cover, and in Chromium the rendered content fills the
   box under every stream swap / restart / re-init condition. So the
   divergence is inside WebKit's rendering of a MediaStream whose
   capture session was interrupted by the app being backgrounded: it
   stops applying object-fit:cover against the CSS box and lays the
   picture out against a stale size. The fix removes the dependency
   instead of poking at it: the video element is sized IN PIXELS from
   the stream's own aspect and the LCD box (cover), centred via
   left/top, so the picture fills the LCD whatever object-fit does
   (element aspect == stream aspect, so the rendering fills the
   element at any object-fit value). The canvas path above never
   relied on object-fit; capture() reads the LCD box, so display and
   capture crops agree on every path. */
const lcdScreenEl = document.querySelector('.lcd-screen');
/* v0.1.30: canvas backing stores track the LCD box — the view canvas
   at 2x the display size (drawn and upscaled smoothly; the v0.1.29
   fixed 164x246 + pixelated read as too coarse on device) and the HUD
   canvas at 1x (drawHud writes in a fixed 183x275 design space and
   scales by the backing-store factor). Resizing a canvas clears it,
   so the HUD is redrawn immediately; the view canvas repaints on the
   next animation frame anyway.
   v0.1.31: the view canvas factor follows the device pixel ratio
   (capped at 3) instead of a fixed 2x — on a DPR-3 phone the 2x store
   was still being upscaled ~1.5x on screen. Paired with the higher
   getUserMedia ask in startCamera and the halved dot overlay in
   style.css. The HUD canvas stays 1x (its design-space scaling is a
   deliberate look, and its content is vector-drawn each state change). */
function sizeLcdCanvases() {
  if (!lcdScreenEl) return;
  const bw = lcdScreenEl.clientWidth, bh = lcdScreenEl.clientHeight;
  if (!bw || !bh) return;
  if (lcdView) {
    const f = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.round(bw * f), h = Math.round(bh * f);
    if (lcdView.width !== w || lcdView.height !== h) { lcdView.width = w; lcdView.height = h; }
  }
  if (lcdHud) {
    const w = Math.round(bw), h = Math.round(bh);
    if (lcdHud.width !== w || lcdHud.height !== h) { lcdHud.width = w; lcdHud.height = h; drawHud(); }
  }
}
sizeLcdCanvases();
function fitVideo() {
  if (!lcdScreenEl) return;
  const vw = video.videoWidth, vh = video.videoHeight;
  const bw = lcdScreenEl.clientWidth, bh = lcdScreenEl.clientHeight;
  if (!vw || !vh || !bw || !bh) return;
  const scale = Math.max(bw / vw, bh / vh);
  const w = Math.ceil(vw * scale), h = Math.ceil(vh * scale);
  video.style.width = w + 'px';
  video.style.height = h + 'px';
  video.style.left = Math.round((bw - w) / 2) + 'px';
  video.style.top = Math.round((bh - h) / 2) + 'px';
}
video.addEventListener('loadedmetadata', fitVideo);
if (window.ResizeObserver && lcdScreenEl) new ResizeObserver(() => { fitVideo(); sizeLcdCanvases(); }).observe(lcdScreenEl);
window.addEventListener('resize', fitVideo);
window.addEventListener('resize', sizeLcdCanvases);
/* ---------- day-rollover maintenance (v0.1.37) ----------
   The daily refill and the expiry cleanup used to run only at init
   (the refill also inside updateCounters). A copy that resumed from
   the background without a reload — or sat open across midnight —
   therefore kept yesterday's state: with the stock empty the shutter
   stayed disabled even though the no-roll toast had promised a refill
   "tomorrow", until some unrelated action happened to refresh the
   counters. The same maintenance now runs when the app returns to the
   foreground and when the local date rolls over while it stays open.
   Both steps are idempotent — the refill is gated on
   settings.lastRefill, the cleanup on the in-flight guard above —
   and the wrapper's own guard keeps overlapping triggers (a
   visibilitychange and a pageshow arriving together, the interval
   firing mid-resume) from stacking duplicate runs. */
let lastDayKey = dayKey(Date.now());
let dailyMaintInFlight = false;
async function runDailyMaintenance() {
  if (dailyMaintInFlight) return;
  dailyMaintInFlight = true;
  lastDayKey = dayKey(Date.now());
  try {
    await cleanupExpired();
    await updateCounters();
  } catch (e) { diag('daily maintenance failed: ' + (e && e.message)); }
  finally { dailyMaintInFlight = false; }
}
/* While the app stays open, notice the local date changing. One cheap
   Date comparison per minute is plenty: a return from the background
   is covered separately by resumeCamera, background timers are
   throttled by the OS anyway, and this keeps the refill landing
   within a minute of midnight at negligible cost. */
function checkDayRollover() {
  if (dayKey(Date.now()) !== lastDayKey) runDailyMaintenance();
}
setInterval(checkDayRollover, 60000);

/* reopening / returning to the app: if iOS ended the stream while
   backgrounded, restart it; either way re-play and re-fit, since the
   stream's dimensions may only settle after a short delay. */
let resumeArmed = false;
function resumeCamera() {
  if (!resumeArmed) return;
  runDailyMaintenance();
  fitVideo();
  const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
  if (!stream || !track || track.readyState === 'ended') { diag('resume: stream ended, restarting camera'); startCamera(); return; }
  try { const p = video.play(); if (p) p.catch(() => {}); } catch (e) {}
  setTimeout(fitVideo, 300); setTimeout(fitVideo, 1000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumeCamera(); });
window.addEventListener('pageshow', resumeCamera);
$('#btnFlash').addEventListener('click', () => {
  settings.flash = settings.flash === 'auto' ? 'on' : settings.flash === 'on' ? 'off' : 'auto';
  saveSettings(); renderFlash();
  const fb = $('#btnFlash'); fb.classList.remove('pop'); void fb.offsetWidth; fb.classList.add('pop');
});
$('#btnNoticeClose').addEventListener('click', () => { settings.seen = true; saveSettings(); $('#firstNotice').classList.add('hidden'); });

/* ---------- album ---------- */
let currentRollId = null;
$('#btnAlbum').addEventListener('click', () => { go('album'); renderAlbum(); });
function daysLeft(roll) {
  const ms = roll.developAt + VIEW_MS() - Date.now();
  return Math.max(0, Math.ceil(ms / (24 * 3600 * 1000)));
}
/* Roll deletion: every photo in the roll is deleted with the roll
   record (v0.1.32: no favourites exemption remains). */
async function deleteRoll(roll) {
  const photos = await photosOfRoll(roll.id);
  for (const p of photos) await dbDel('photos', p.id);
  await dbDel('rolls', roll.id);
}
function confirmDeleteRoll(roll, after) {
  (async () => {
    const photos = await photosOfRoll(roll.id);
    const detail = photos.length + '枚の写真を削除します。元に戻せません。';
    askConfirm(fmtDateTime(roll.developAt) + ' のロールを削除しますか？', '削除', async () => {
      await deleteRoll(roll);
      if (after) after();
    }, detail);
  })();
}
/* Row-level swipe-to-delete on the album list: a left swipe on a roll card
   reveals the delete action behind it (iOS style). This is deliberately
   scoped to the card element itself; screen-level swipe navigation on the
   album view ignores touches that start on a card, so the two never fight. */
function attachCardSwipe(wrap, card, roll) {
  const delBtn = wrap.querySelector('.swipe-del');
  let sx = 0, sy = 0, dx = 0, tracking = false, open = false, suppressClick = false;
  const DEL_W = 84;
  const setX = x => { card.style.transform = 'translateX(' + x + 'px)'; };
  card.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    sx = e.clientX; sy = e.clientY; dx = 0; tracking = true;
    card.classList.add('swiping');
  });
  card.addEventListener('pointermove', e => {
    if (!tracking) return;
    const mx = e.clientX - sx, my = e.clientY - sy;
    if (!dx && Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { tracking = false; card.classList.remove('swiping'); if (!open) setX(0); return; } /* vertical: let the list scroll */
    dx = mx;
    const base = open ? -DEL_W : 0;
    setX(Math.max(-DEL_W, Math.min(0, base + mx)));
  });
  const finish = () => {
    if (!tracking) return;
    tracking = false; card.classList.remove('swiping');
    const base = open ? -DEL_W : 0;
    const finalX = Math.max(-DEL_W, Math.min(0, base + dx));
    if (!open && finalX < -DEL_W * 0.45) { open = true; setX(-DEL_W); suppressClick = true; }
    else if (open && finalX > -DEL_W * 0.55) { open = false; setX(0); suppressClick = true; }
    else { setX(open ? -DEL_W : 0); if (dx) suppressClick = true; }
    dx = 0;
  };
  card.addEventListener('pointerup', finish);
  card.addEventListener('pointercancel', finish);
  /* capture on the wrap (an ancestor) runs before the card's own click
     handlers, so a tap after swiping closes the row instead of navigating */
  wrap.addEventListener('click', e => {
    if (e.target === delBtn) return;
    if (suppressClick) { suppressClick = false; e.stopPropagation(); e.preventDefault(); return; }
    if (open) { open = false; setX(0); e.stopPropagation(); e.preventDefault(); }
  }, true);
  delBtn.addEventListener('click', e => {
    e.stopPropagation();
    confirmDeleteRoll(roll, () => renderAlbum());
  });
}
/* Render guards (v0.1.12): album / roll grid are re-rendered
   from many paths (go, back, swipe nav, delete flows), and each render is
   async. Two failure modes made the screens come up blank intermittently:
   (1) one bad photo (e.g. an undecodable blob) let processedCanvas throw
       and aborted the whole render after the container was cleared;
   (2) overlapping renders interleaved clear/append and wiped each other.
   So every render takes a token (a stale render stops appending) and every
   item is isolated in try/catch with a placeholder fallback. */
const renderSeq = { album: 0, roll: 0 };
async function renderAlbum() {
  const token = ++renderSeq.album;
  const list = $('#rollList'); list.innerHTML = '';
  const all = await dbAll('rolls');
  const rolls = all.filter(r => r.state === 'ready' || r.state === 'developed')
    .sort((a, b) => (b.developAt || 0) - (a.developAt || 0));
  if (token !== renderSeq.album) return;
  if (!rolls.length) { list.innerHTML = '<p class="empty-note">まだ現像したロールがありません<span class="empty-sub">8枚撮り切ると、ここに現像されます</span></p>'; }
  const expiryHtml = r => {
    const d = daysLeft(r);
    if (d <= 1) return '<div class="rc-exp warn"><b>明日まで</b><span>期限が近い</span></div>';
    if (d === 2) return '<div class="rc-exp warn"><b>あと2日</b><span>期限が近い</span></div>';
    return '<div class="rc-exp"><b>あと' + d + '日</b></div>';
  };
  let cardIdx = 0, lastDay = null, heroUsed = false;
  for (const r of rolls) {
    const day = relDayLabel(r.developAt);
    if (day !== lastDay) {
      lastDay = day;
      const n = rolls.filter(x => relDayLabel(x.developAt) === day).length;
      const hd = document.createElement('div'); hd.className = 'day-head';
      hd.innerHTML = '<span class="day-head-d">' + day + '</span><span class="day-head-n">' + n + 'ロール</span>';
      list.appendChild(hd);
    }
    const wrap = document.createElement('div'); wrap.className = 'swipe-wrap';
    wrap.style.animationDelay = Math.min(cardIdx++ * 45, 270) + 'ms';
    const delBtn = document.createElement('button'); delBtn.type = 'button'; delBtn.className = 'swipe-del'; delBtn.textContent = '削除';
    wrap.appendChild(delBtn);
    const card = document.createElement('div'); card.className = 'roll-card'; card.setAttribute('role', 'button');
    if (r.state === 'ready') {
      const openHandler = async () => {
        const openRoll = async () => { r.state = 'developed'; await dbPut('rolls', r); currentRollId = r.id; go('roll'); renderRoll(r.id); };
        if (REDUCED || card.classList.contains('opening')) { openRoll(); return; }
        card.classList.add('opening'); setTimeout(openRoll, 440);
      };
      if (!heroUsed) {
        heroUsed = true; card.classList.add('hero-card');
        card.innerHTML = '<div class="hero-cap"><div class="hero-d">' + (day === '今日' ? '今日のロール' : day === '昨日' ? '昨日のロール' : day + 'のロール') + '</div><div class="hero-m">8枚 ・ 未開封 ・ あと' + daysLeft(r) + '日</div></div><span class="rc-open">開封する</span>';
      } else {
        card.innerHTML = '<div class="sealed">8</div><div class="rc-main"><div class="rc-date">' + relTime(r.developAt) + ' のロール</div><div class="rc-sub">未開封 ・ 8枚 ・ あと' + daysLeft(r) + '日</div></div><span class="rc-open">開封</span>';
      }
      card.addEventListener('click', openHandler);
    } else {
      let photos = [], cover = null;
      try {
        photos = await photosOfRoll(r.id);
        cover = photos[0] ? await displayCanvas(photos[0]) : null;
      } catch (e) { console.error('renderAlbum: cover failed for roll', r.id, e); }
      if (token !== renderSeq.album) return;
      const imgHtml = cover ? '<img src="' + cover.toDataURL('image/jpeg', 0.7) + '" alt="">' : '<div class="sealed">8</div>';
      card.innerHTML = imgHtml + '<div class="rc-main"><div class="rc-date">' + relTime(r.developAt) + ' のロール</div><div class="rc-sub">開封済み ・ ' + photos.length + '枚</div></div>' + expiryHtml(r);
      card.addEventListener('click', () => { currentRollId = r.id; go('roll'); renderRoll(r.id); });
    }
    wrap.appendChild(card);
    attachCardSwipe(wrap, card, r);
    list.appendChild(wrap);
  }
  const shooting = all.find(r => r.state === 'shooting');
  if (shooting) {
    const band = document.createElement('div'); band.className = 'shooting-band';
    band.innerHTML = '<span class="sb-no">8</span><div><div class="sb-t">撮影中のロール</div><div class="sb-s">あと' + Math.max(0, 8 - (shooting.shotCount || 0)) + '枚で開封できます</div></div>';
    list.appendChild(band);
  }
}

/* ---------- roll grid ---------- */
let gridCols = 2, selecting = false; /* v0.1.17: contact-sheet 2-col default; pinch range unchanged (2-5) */ const selected = new Set();
$('#btnSelectMode').addEventListener('click', () => {
  selecting = !selecting; selected.clear();
  $('#btnSelectMode').textContent = selecting ? '完了' : '選択';
  $('#grid').classList.toggle('selecting', selecting);
  $('#selBar').classList.toggle('hidden', !selecting);
  renderGridSelection();
});
async function renderRoll(rollId) {
  const token = ++renderSeq.roll;
  const roll = await dbGet('rolls', rollId); if (!roll) { back(); return; }
  $('#rollTitle').textContent = relRollName(roll.developAt);
  selecting = false; selected.clear();
  $('#btnSelectMode').textContent = '選択';
  $('#grid').classList.remove('selecting'); $('#selBar').classList.add('hidden');
  const photos = await photosOfRoll(rollId);
  $('#rollMeta').textContent = photos.length + '枚 ・ あと' + daysLeft(roll) + '日で消えます';
  let cellIdx = 0;
  const grid = $('#grid'); grid.innerHTML = '';
  grid.style.gridTemplateColumns = 'repeat(' + gridCols + ',1fr)';
  for (const p of photos) {
    const cell = document.createElement('div'); cell.className = 'cell'; cell.dataset.id = p.id;
    cell.style.animationDelay = Math.min(cellIdx++ * 30, 240) + 'ms';
    let cv = null;
    try { cv = await displayCanvas(p); } catch (e) { console.error('renderRoll: photo failed', p.id, e); }
    if (token !== renderSeq.roll) return;
    if (cv) {
      const img = document.createElement('img'); img.src = cv.toDataURL('image/jpeg', 0.72); img.alt = '';
      cell.appendChild(img);
    } else { cell.classList.add('cell-broken'); cell.textContent = '表示できません'; }
    const chk = document.createElement('span'); chk.className = 'check'; chk.innerHTML = CHECK_SVG; cell.appendChild(chk);
    const idxEl = document.createElement('span'); idxEl.className = 'cell-idx'; idxEl.textContent = String(cellIdx).padStart(2, '0'); cell.appendChild(idxEl);
    cell.addEventListener('click', () => {
      if (selecting) {
        selected.has(p.id) ? selected.delete(p.id) : selected.add(p.id);
        renderGridSelection();
      } else {
        lastCellRect = cell.getBoundingClientRect();
        openPhoto(photos, photos.indexOf(p), rollId);
      }
    });
    grid.appendChild(cell);
  }
}
function renderGridSelection() {
  document.querySelectorAll('#grid .cell').forEach(c => c.classList.toggle('sel', selected.has(c.dataset.id)));
  $('#selCount').textContent = selected.size ? selected.size + '枚' : '';
}
async function selectedPhotos() {
  const photos = await photosOfRoll(currentRollId);
  return photos.filter(p => selected.has(p.id));
}
$('#btnSelShare').addEventListener('click', async () => { const ps = await selectedPhotos(); if (ps.length) shareOrDownload(ps); });
$('#btnSelZip').addEventListener('click', async () => {
  const ps = await selectedPhotos(); if (!ps.length) return; setBusy(true); try {
  const entries = [];
  for (const p of ps) entries.push({ name: fileStamp(p.capturedAt) + '.jpg', blob: await exportBlob(p), time: p.capturedAt });
  download(await zipBlob(entries), 'eight-camera_' + fileStamp(Date.now()) + '.zip');
  } finally { setBusy(false); }
});
$('#btnRollShare').addEventListener('click', async () => {
  const ps = await photosOfRoll(currentRollId); if (!ps.length) return;
  shareOrDownload(ps);
});
/* sharing entry points: the roll screen's whole-roll share (#btnRollShare,
   restored in v0.1.14 per user request — v0.1.11 had removed it), the roll
   grid's selection mode (#btnSelShare), and the viewer's single-photo
   share (#btnShare). The roll screen's whole-roll ZIP button was removed
   in v0.1.15 per user request; ZIP export remains in selection mode. The
   roll share sends the
   developed, drawing-composited JPEGs via Web Share, falling back to a
   single download / ZIP where file sharing is unavailable. */
/* grid pinch: change column count */
(() => {
  const grid = $('#grid'); const ptrs = new Map(); let startDist = 0, startCols = 2;
  grid.addEventListener('pointerdown', e => { ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (ptrs.size === 2) { const a = [...ptrs.values()]; startDist = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); startCols = gridCols; } });
  grid.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2 && startDist > 0) {
      const a = [...ptrs.values()]; const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      const cols = Math.min(5, Math.max(2, Math.round(startCols * startDist / Math.max(40, d))));
      if (cols !== gridCols) { gridCols = cols; grid.style.gridTemplateColumns = 'repeat(' + cols + ',1fr)'; }
    }
  });
  const up = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) startDist = 0; };
  grid.addEventListener('pointerup', up); grid.addEventListener('pointercancel', up);
})();

/* ---------- photo viewer ---------- */
const stage = $('#photoStage'), photoImg = $('#photoImg'), photoDraw = $('#photoDraw');
let pv = { scale: 1, tx: 0, ty: 0 };
let drawObjUrl = null;
/* neighbour peek (v0.1.14): the previous / next photos sit one stage-width
   away on either side and slide in WITH the finger while dragging, instead
   of only appearing after the release-time cut. Their images are rendered
   (processed + drawing overlay) as soon as a photo is shown, so the peek
   is ready before the user starts to drag. */
const peekSlots = {
  prev: { img: $('#photoImgPrev'), draw: $('#photoDrawPrev'), drawUrl: null },
  next: { img: $('#photoImgNext'), draw: $('#photoDrawNext'), drawUrl: null }
};
/* ---------- drawing-layer loading (v0.1.19) ----------
   The v0.1.18 viewer set #photoDraw.src from the stored drawingBlob and
   displayed it unconditionally. On the user's iPhone a painted photo
   showed Safari's broken-image placeholder at the centre of the photo
   and no drawing: the blob URL failed to decode in the <img>, and with
   no load/error handling the failed layer just stayed on screen (an
   <img> that fails keeps display:'' with naturalWidth 0 — reproduced
   in Chromium with a damaged blob). The same flaw sat in the peek
   slots, and renderPeek revoked the old blob URL while the slot's draw
   <img> still pointed at it, which can break a load still in flight.
   Rules from v0.1.19:
   - a drawing layer is only displayed after an off-screen Image proves
     the URL decodes (probe), and an 'error' listener hides any of the
     six viewer images instantly if a load still fails;
   - if the blob URL does not decode, retry via a data URL (no revoke
     semantics at all); if the stored blob itself is undecodable,
     regenerate the layer from the photo's strokes (the source of
     truth) and persist the healed blob;
   - an object URL is revoked only AFTER the <img> using it has been
     detached, and each slot tracks its draw URL separately. */
function probeImgUrl(url, timeoutMs = 4000) {
  return new Promise(resolve => {
    if (!url) { resolve(false); return; }
    const im = new Image();
    let done = false;
    const fin = ok => { if (!done) { done = true; resolve(!!ok && im.naturalWidth > 0); } };
    const t = setTimeout(() => fin(false), timeoutMs);
    im.onload = () => { clearTimeout(t); fin(true); };
    im.onerror = () => { clearTimeout(t); fin(false); };
    im.src = url;
  });
}
async function probeBlob(blob) {
  if (!blob || !blob.size) return false;
  const u = URL.createObjectURL(blob);
  const ok = await probeImgUrl(u);
  URL.revokeObjectURL(u);
  return ok;
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
/* regenerate a drawing layer PNG from a photo's strokes. Uses the draw
   canvas as a scratch surface (the draw screen re-initialises it on
   entry, and the live stroke state is saved/restored around the call). */
async function regenDrawingBlob(photo) {
  if (!photo.strokes || !photo.strokes.length) return null;
  try {
    const cv = await processedCanvas(photo);
    const saved = strokes;
    drawCv.width = cv.width; drawCv.height = cv.height;
    strokes = JSON.parse(JSON.stringify(photo.strokes));
    try { redrawStrokes(); return await canvasBlobSafe(drawCv); }
    finally { strokes = saved; }
  } catch (e) { return null; }
}
async function persistHealedDrawing(photo, blob) {
  try {
    photo.drawingBlob = blob;
    const rec = (await dbGet('photos', photo.id)) || photo;
    rec.drawingBlob = blob;
    await dbPut('photos', rec);
    const inList = photoCtx.list.find(p => p.id === photo.id);
    if (inList) inList.drawingBlob = blob;
  } catch (e) { /* best effort: display already healed for this view */ }
}
/* Resolve a displayable src for a photo's drawing layer, or null when
   nothing decodable exists (the layer then stays hidden — never a
   broken placeholder). Returns {src, obj} where obj marks an object
   URL the caller owns and must revoke after detaching. */
async function resolveDrawSrc(photo) {
  if (!photo.drawingBlob) return null;
  const url = URL.createObjectURL(photo.drawingBlob);
  if (await probeImgUrl(url)) return { src: url, obj: true };
  URL.revokeObjectURL(url);
  try {
    const du = await blobToDataUrl(photo.drawingBlob);
    if (du && await probeImgUrl(du)) return { src: du, obj: false };
  } catch (e) { /* fall through to regeneration */ }
  const healed = await regenDrawingBlob(photo);
  if (healed) {
    const hu = URL.createObjectURL(healed);
    if (await probeImgUrl(hu)) { persistHealedDrawing(photo, healed); return { src: hu, obj: true }; }
    URL.revokeObjectURL(hu);
    try {
      const du2 = await blobToDataUrl(healed);
      if (du2 && await probeImgUrl(du2)) { persistHealedDrawing(photo, healed); return { src: du2, obj: false }; }
    } catch (e) { /* nothing decodable: stay hidden */ }
  }
  return null;
}
/* last-resort net: if any viewer image still fails to load, hide it
   instead of leaving the browser's broken-image placeholder on screen */
for (const el of [photoImg, photoDraw, peekSlots.prev.img, peekSlots.prev.draw, peekSlots.next.img, peekSlots.next.draw]) {
  el.addEventListener('error', () => { el.style.display = 'none'; });
}
function peekOffset() { return stage.clientWidth + 20; }
function applyPeek() {
  for (const dir of [-1, 1]) {
    const s = dir < 0 ? peekSlots.prev : peekSlots.next;
    const t = 'translate(-50%,-50%) translate(' + (pv.tx + dir * peekOffset()) + 'px,' + pv.ty + 'px)';
    s.img.style.transform = t; s.draw.style.transform = t;
  }
}
function applyPv() { const t = 'translate(-50%,-50%) translate(' + pv.tx + 'px,' + pv.ty + 'px) scale(' + pv.scale + ')'; photoImg.style.transform = t; photoDraw.style.transform = t; applyPeek(); }
async function renderPeek(dir) {
  const s = dir < 0 ? peekSlots.prev : peekSlots.next;
  const p = photoCtx.list[photoCtx.idx + dir];
  /* detach BEFORE revoke: revoking a URL an <img> still points at can
     break that image (v0.1.19; the old order did exactly this) */
  const clearDraw = () => {
    s.draw.style.display = 'none'; s.draw.removeAttribute('src');
    if (s.drawUrl) { URL.revokeObjectURL(s.drawUrl); s.drawUrl = null; }
  };
  if (!p) { s.img.removeAttribute('src'); s.img.style.display = 'none'; clearDraw(); return; }
  try {
    const cv = await processedCanvas(p);
    if (!photoCtx.list[photoCtx.idx + dir] || photoCtx.list[photoCtx.idx + dir].id !== p.id) return; /* moved on */
    s.img.src = cv.toDataURL('image/jpeg', 0.92); s.img.style.display = '';
    clearDraw();
    if (p.drawingBlob) {
      const r = await resolveDrawSrc(p);
      if (!photoCtx.list[photoCtx.idx + dir] || photoCtx.list[photoCtx.idx + dir].id !== p.id) {
        if (r && r.obj) URL.revokeObjectURL(r.src);
        return; /* moved on while resolving */
      }
      if (r) { s.draw.src = r.src; if (r.obj) s.drawUrl = r.src; s.draw.style.display = ''; }
    }
    applyPv();
  } catch (e) { s.img.style.display = 'none'; clearDraw(); }
}
async function openPhoto(list, idx, rollId) {
  photoCtx = { list, idx, rollId };
  pendingZoom = !!lastCellRect;
  $('#view-photo').classList.remove('ui-hide');
  go('photo'); await showPhoto();
}
let showSeq = 0;
async function showPhoto() {
  const p = photoCtx.list[photoCtx.idx]; if (!p) return;
  /* v0.1.19: showPhoto is async and was re-enterable — a stale call
     finishing late could revoke the URL the current photo's layer was
     loading from, or paint its own layer over the new photo. The
     sequence token makes only the latest call touch the DOM. */
  const seq = ++showSeq;
  let cv;
  try { cv = await processedCanvas(p); }
  catch (e) { console.error('showPhoto: photo could not be rendered', e); back(); return; }
  if (seq !== showSeq) return;
  /* the drawing layer stays a lossless PNG overlay (see #photoDraw in the
     stylesheet): baking it into this JPEG smeared the line colours */
  photoImg.src = cv.toDataURL('image/jpeg', 0.92);
  /* detach the old layer first, then revoke its URL (never the reverse),
     and show the new layer only once its src is proven decodable */
  photoDraw.style.display = 'none'; photoDraw.removeAttribute('src');
  if (drawObjUrl) { URL.revokeObjectURL(drawObjUrl); drawObjUrl = null; }
  if (p.drawingBlob) {
    const r = await resolveDrawSrc(p);
    if (seq !== showSeq) { if (r && r.obj) URL.revokeObjectURL(r.src); return; }
    if (r) {
      photoDraw.src = r.src;
      if (r.obj) drawObjUrl = r.src;
      photoDraw.style.display = '';
    }
  }
  for (const el of [photoImg, photoDraw]) { el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap'); }
  if (pendingZoom) { pendingZoom = false; for (const el of [photoImg, photoDraw]) { el.classList.remove('zoom-in'); void el.offsetWidth; el.classList.add('zoom-in'); } }
  pv = { scale: 1, tx: 0, ty: 0 }; applyPv();
  $('#photoTitle').textContent = (photoCtx.idx + 1) + ' / ' + photoCtx.list.length;
  /* v0.1.33/0.1.34: drawing is once per photo. A photo whose one chance
     is spent keeps the 描く button as an inert status mark (green pencil
     with a check badge, .drawn in the stylesheet) instead of it
     vanishing; the click handler below and the openDraw guard still
     refuse to reopen the editor for it. */
  { const bd = $('#btnDraw'), spent = drawUsed(p);
    bd.classList.toggle('drawn', spent);
    bd.setAttribute('aria-disabled', spent ? 'true' : 'false'); }
  { const pm = $('#photoMeta'); if (pm) { const r = photoCtx.rollId ? await dbGet('rolls', photoCtx.rollId) : null; pm.textContent = r ? ('あと' + daysLeft(r) + '日') : ''; } }
  renderPeek(-1); renderPeek(1); /* preload neighbours for the drag peek */
}
function stepPhoto(d) {
  const n = photoCtx.idx + d;
  if (n < 0 || n >= photoCtx.list.length) return;
  photoCtx.idx = n; showPhoto();
}
$('#btnShare').addEventListener('click', () => { const p = photoCtx.list[photoCtx.idx]; if (p) shareOrDownload([p]); });
$('#btnDraw').addEventListener('click', () => { const p = photoCtx.list[photoCtx.idx]; if (p && !drawUsed(p)) openDraw(p); });
/* viewer chrome: a clean single tap (not a swipe or pinch) toggles the bars.
   There is no double-tap zoom anywhere in the app (v0.1.9: pinch only), so the
   toggle fires immediately instead of waiting to disambiguate a second tap. */
(() => {
  let sx = 0, sy = 0, st = 0, multi = false;
  const active = new Set();
  stage.addEventListener('pointerdown', e => {
    if (active.size > 0) multi = true; // a second finger makes this a pinch, never a tap
    active.add(e.pointerId);
    if (active.size === 1) { sx = e.clientX; sy = e.clientY; st = Date.now(); }
  });
  stage.addEventListener('pointerup', e => {
    active.delete(e.pointerId);
    if (active.size > 0) return; // fingers still down: pinch in progress
    const wasMulti = multi; multi = false;
    if (wasMulti) return; // the gesture was a pinch: not a tap
    if (Math.hypot(e.clientX - sx, e.clientY - sy) > 8 || Date.now() - st > 300) return;
    $('#view-photo').classList.toggle('ui-hide');
  });
  stage.addEventListener('pointercancel', e => { active.delete(e.pointerId); if (!active.size) multi = false; });
})();
(() => {
  /* v0.1.14 interactive paging: at scale 1 the photo follows the finger
     1:1 and the neighbour peeks in from the side (renderPeek). On release
     the page completes when the drag passed 35% of the stage width OR
     the flick velocity passed 0.5px/ms; completion animates the rest of
     the way from the release position at a duration derived from the
     flick velocity (velocity inheritance). Otherwise the photo springs
     back. Dragging against an edge with no neighbour gets resistance. */
  const ptrs = new Map(); let startDist = 0, startScale = 1, downX = 0, downY = 0, moved = false;
  let samples = [], paging = false;
  const allImgs = () => [photoImg, photoDraw, peekSlots.prev.img, peekSlots.prev.draw, peekSlots.next.img, peekSlots.next.draw];
  function setTrans(css) { for (const el of allImgs()) el.style.transition = css; }
  function velocity() {
    const now = performance.now();
    const recent = samples.filter(s => now - s.t <= 120);
    if (recent.length < 2) return 0;
    const a = recent[0], b = recent[recent.length - 1];
    return b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0;
  }
  stage.addEventListener('pointerdown', e => {
    if (paging) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) { downX = e.clientX; downY = e.clientY; moved = false; samples = [{ t: performance.now(), x: e.clientX }]; setTrans('none'); }
    if (ptrs.size === 2) { const a = [...ptrs.values()]; startDist = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); startScale = pv.scale; }
  });
  stage.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId) || paging) return;
    const prev = ptrs.get(e.pointerId);
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (Math.abs(e.clientX - downX) + Math.abs(e.clientY - downY) > 8) moved = true;
    if (ptrs.size === 2 && startDist > 0) {
      const a = [...ptrs.values()]; const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      pv.scale = Math.min(4, Math.max(1, startScale * d / startDist)); applyPv();
    } else if (ptrs.size === 1 && pv.scale > 1) {
      pv.tx += dx; pv.ty += dy; applyPv();
    } else if (ptrs.size === 1 && pv.scale === 1 && moved) {
      samples.push({ t: performance.now(), x: e.clientX });
      const rawX = e.clientX - downX, rawY = e.clientY - downY;
      const hasNext = photoCtx.idx < photoCtx.list.length - 1, hasPrev = photoCtx.idx > 0;
      /* 1:1 follow where a neighbour exists; rubber-band resistance at the ends */
      pv.tx = (rawX < 0 && !hasNext) || (rawX > 0 && !hasPrev) ? rawX * 0.35 : rawX;
      pv.ty = rawY * 0.22; applyPv();
    }
  });
  stage.addEventListener('pointerup', e => {
    ptrs.delete(e.pointerId);
    if (ptrs.size || paging) return;
    /* no double-tap zoom (v0.1.9): zoom is pinch only, handled above */
    if (pv.scale > 1) {
      if (pv.tx || pv.ty) { pv.tx = 0; pv.ty = 0; photoImg.classList.add('snap'); photoDraw.classList.add('snap'); applyPv(); setTimeout(() => { photoImg.classList.remove('snap'); photoDraw.classList.remove('snap'); }, 240); }
      return;
    }
    if (!moved) { setTrans(''); return; }
    const dx = e.clientX - downX, dy = e.clientY - downY;
    if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.4) { pv.tx = 0; pv.ty = 0; setTrans(''); applyPv(); back(); return; }
    const dir = dx < 0 ? 1 : -1;
    const has = dir === 1 ? photoCtx.idx < photoCtx.list.length - 1 : photoCtx.idx > 0;
    const vx = velocity();
    const W = stage.clientWidth;
    const complete = has && Math.abs(dx) > Math.abs(dy) * 1.4 &&
      (Math.abs(pv.tx) > W * 0.35 || (Math.abs(vx) > 0.5 && Math.abs(dx) > 30 && Math.sign(vx) === Math.sign(dx)));
    if (complete) {
      paging = true;
      const target = dir === 1 ? -peekOffset() : peekOffset();
      const remaining = Math.abs(target - pv.tx);
      const dur = REDUCED ? 0 : Math.max(110, Math.min(320, remaining / Math.max(Math.abs(vx), 0.7)));
      setTrans('transform ' + dur + 'ms cubic-bezier(.22,.61,.21,1)');
      pv.tx = target; pv.ty = 0; applyPv();
      setTimeout(() => { setTrans(''); paging = false; stepPhoto(dir); }, dur + 24);
    } else if (pv.tx || pv.ty) {
      /* spring back to centre */
      setTrans(REDUCED ? '' : 'transform .3s cubic-bezier(.34,1.4,.44,1)');
      pv.tx = 0; pv.ty = 0; applyPv();
      setTimeout(() => setTrans(''), 320);
    } else setTrans('');
  });
  stage.addEventListener('pointercancel', e => {
    ptrs.delete(e.pointerId);
    if (!ptrs.size && !paging && pv.scale === 1 && (pv.tx || pv.ty)) { setTrans('transform .3s cubic-bezier(.34,1.4,.44,1)'); pv.tx = 0; pv.ty = 0; applyPv(); setTimeout(() => setTrans(''), 320); }
  });
})();

/* ---------- drawing ---------- */
const PEN_WIDTHS = [10, 20, 36]; // px at 1600px-wide canvas
let drawPhoto = null, strokes = [], redoStack = [], penColor = '#1c1c1e', penWidthIdx = 1, curStroke = null;
let drawSaving = false;
/* canvas -> Blob that cannot silently hang or come back null (v0.1.13).
   The old save path awaited canvas.toBlob directly: if the callback never
   fires or fires with null (seen on iOS under memory pressure), the save
   handler stalled before dbPut/navigation with no error anywhere — the
   user's "完了を押しても何も起きない". Here a 2.5s watchdog and a
   toDataURL fallback guarantee the promise settles with a Blob or null. */
function canvasBlobSafe(cv, type = 'image/png') {
  return new Promise(resolve => {
    let done = false;
    const finish = b => { if (!done) { done = true; resolve(b || null); } };
    const viaDataUrl = () => {
      try {
        const url = cv.toDataURL(type);
        const bin = atob(url.split(',')[1]);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        finish(new Blob([arr], { type }));
      } catch (e) { finish(null); }
    };
    let timer = setTimeout(viaDataUrl, 2500);
    try {
      if (typeof cv.toBlob === 'function') {
        cv.toBlob(b => { clearTimeout(timer); if (b) finish(b); else viaDataUrl(); }, type);
      } else { clearTimeout(timer); viaDataUrl(); }
    } catch (e) { clearTimeout(timer); viaDataUrl(); }
  });
}
/* canvas -> Blob via an explicit toDataURL round-trip (the fallback
   path of canvasBlobSafe, exposed for the decode check below) */
function canvasDataUrlBlob(cv, type = 'image/png') {
  try {
    const url = cv.toDataURL(type);
    const bin = atob(url.split(',')[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type });
  } catch (e) { return null; }
}
/* v0.1.19: a canvas blob is only fit to store once it is proven to
   decode as an image. v0.1.18 verified size > 0 after read-back, but a
   non-empty blob can still be undecodable — and exactly such a layer
   later surfaced in the viewer as a broken-image placeholder with the
   drawing missing. Prefer the toBlob result; if it does not decode,
   fall back to the dataURL-derived blob; if neither decodes, return
   null so the caller fails the save instead of storing a broken layer. */
async function verifiedCanvasBlob(cv) {
  const b = await canvasBlobSafe(cv);
  if (b && await probeBlob(b)) return b;
  const alt = canvasDataUrlBlob(cv);
  if (alt && await probeBlob(alt)) return alt;
  return null;
}
const drawCv = $('#drawCanvas'), drawCtx = drawCv.getContext('2d');
/* v0.1.25: keep iOS Safari from starting a selection / long-press
   callout while painting (the blue highlight). The CSS in style.css
   (#view-draw user-select / touch-callout / ::selection) is the main
   defence; here: no draggable images on the paint screen, context
   menu suppressed screen-wide, and touchstart on the drawing stage
   itself is preventDefault()ed so a long press there cannot begin a
   selection gesture. The stage handler is scoped to the canvases —
   the draw canvas's own pointer handlers (which already
   preventDefault on pointerdown) and the tool buttons are untouched,
   so drawing, pinch and Undo behave exactly as before. */
document.querySelectorAll('#view-draw img').forEach(im => { im.draggable = false; });
$('#view-draw').addEventListener('contextmenu', e => e.preventDefault());
document.querySelector('.draw-stage').addEventListener('touchstart', e => {
  if (e.target === drawCv || e.target === $('#baseCanvas')) e.preventDefault();
}, { passive: false });
/* color picker: any color via the OS picker; the swatch shows the current color */
const colorInput = $('#penColor'), colorSwatch = $('#colorSwatch');
function syncSwatch() { colorSwatch.style.background = penColor; }
colorInput.addEventListener('input', () => { penColor = colorInput.value; syncSwatch(); });
colorInput.addEventListener('change', () => { penColor = colorInput.value; syncSwatch(); });
syncSwatch();
/* undo / redo (stroke units) */
function updateUndoRedo() {
  $('#btnUndo').disabled = !strokes.length;
  $('#btnRedo').disabled = !redoStack.length;
}
document.querySelectorAll('#widthRow button').forEach(b => b.addEventListener('click', () => {
  penWidthIdx = +b.dataset.w;
  document.querySelectorAll('#widthRow button').forEach(x => x.classList.remove('on')); b.classList.add('on');
}));
/* v0.1.33: drawing is once per photo (user-approved 案B). The chance is
   spent ONLY by a verified save from the draw screen, which sets
   drawUsed; leaving the draw screen without saving — cancel, back, any
   navigation — never spends it, and the in-session strokes live only in
   the draw screen's working copy until then. Nothing auto-saves a
   draft: the only writes of strokes/drawingBlob outside the save
   handler are derived-data heals for photos that already carry strokes.
   Used test: the flag OR any existing drawing (blob or strokes).
   Records saved before v0.1.33 have no flag, so a photo that already
   carries a drawing counts as used through its drawing alone — flag
   and drawing can never disagree about a photo that was drawn on. */
function drawUsed(p) {
  return !!p && (p.drawUsed === true || !!p.drawingBlob || ((p.strokes || []).length > 0));
}
async function openDraw(photo) {
  if (!photo || drawUsed(photo)) return; /* spent chances never reopen */
  drawPhoto = photo;
  const cv = await processedCanvas(photo);
  const base = $('#baseCanvas'); base.width = cv.width; base.height = cv.height;
  base.getContext('2d').drawImage(cv, 0, 0);
  drawCv.width = cv.width; drawCv.height = cv.height;
  const stageEl = document.querySelector('.draw-stage');
  stageEl.style.aspectRatio = cv.width + ' / ' + cv.height;
  strokes = JSON.parse(JSON.stringify(photo.strokes || []));
  redoStack = [];
  resetDrawView();
  redrawStrokes();
  updateUndoRedo();
  go('draw');
  /* self-heal: strokes are the source of truth, the PNG layer is derived.
     A record saved by an older version can hold strokes whose drawingBlob
     never made it (e.g. toBlob came back null) — such a photo shows no
     drawing in the viewer/thumbnails/exports. The strokes have just been
     redrawn onto drawCv, so regenerate the layer from them and persist. */
  if (strokes.length && !drawPhoto.drawingBlob) {
    try {
      const b = await verifiedCanvasBlob(drawCv);
      if (b) {
        drawPhoto.drawingBlob = b;
        const rec = (await dbGet('photos', drawPhoto.id)) || drawPhoto;
        rec.strokes = drawPhoto.strokes; rec.drawingBlob = b;
        await dbPut('photos', rec);
        const inList = photoCtx.list.find(p => p.id === drawPhoto.id);
        if (inList) inList.drawingBlob = b;
      }
    } catch (e) { /* best effort: drawing itself is unaffected */ }
  }
}
/* One segment of a stroke. `final` is true only when the stroke is complete:
   the exit taper needs the final point count, so during live drawing it is
   NOT applied (taperOut = 1). Until v0.1.11 the live preview rendered only
   the last 3 points as a mini-stroke, so the taper was computed against
   n = 3 and nearly every segment came out thin; the commit-time full
   redraw then re-applied the taper against the real n and the line
   visibly fattened on pointer-up (measured 27px -> 32px). Now the live
   preview and the final redraw use the same per-segment widths, and the
   final redraw can only make the last few segments thinner (exit taper),
   never thicker. */
/* width of the stroke at one point, shared by segment drawing and the
   end dots below so live preview and final redraw agree exactly (the
   v0.1.12 no-fattening rule).
   v0.1.24: the taper is abolished (it existed as a floor of 0.55 in
   v0.1.18, 0.25 before). A stroke now keeps its nominal pen width
   from the first point to the last: the per-point speed/pressure
   factor is clamped so it can make the line THICKER (factors above 1
   are kept) but never thinner than nominal. Roundness at the ends
   comes from lineCap round plus the end dots stamped at this same
   width in strokePath — the shape is a semicircle, not a spike.
   ib / nRaw / final are kept in the signature so every caller (live
   segments, Chaikin final redraw, end dots) stays the same shape. */
function widthAtPoint(s, pt, ib, nRaw, final) {
  return PEN_WIDTHS[s.w] * Math.max(pt.w, 1);
}
function strokeSegment(ctx, s, i, final) {
  const a = s.points[i - 1], b = s.points[i];
  /* smoothed (Chaikin) points carry `oi`, their fractional index in the
     RAW stroke: taper is computed from the raw index, so the final
     redraw's width at any point along the stroke matches the live
     preview's width there (the v0.1.12 no-fattening rule survives
     smoothing, which otherwise inflates the point count). Live points
     carry no oi: their raw index is the segment index i itself. */
  const ib = (b.oi != null ? b.oi : i);
  const nRaw = s.nRaw != null ? s.nRaw : s.points.length;
  ctx.lineWidth = widthAtPoint(s, b, ib, nRaw, final);
  ctx.beginPath(); ctx.moveTo(a.x * drawCv.width, a.y * drawCv.height);
  ctx.lineTo(b.x * drawCv.width, b.y * drawCv.height); ctx.stroke();
}
/* a filled disc of the stroke's own width at a point: guarantees the
   stroke ends are true semicircles even where per-segment stroking or
   Chaikin resampling would leave a flat or angled tip (v0.1.18), and
   gives a one-point stroke (a tap) a visible dot at all. Single opaque
   pass, same colour — no bleed, no width change elsewhere. */
function stampDot(ctx, s, pt, wPx) {
  ctx.fillStyle = s.color; ctx.globalAlpha = 1; ctx.shadowBlur = 0;
  ctx.beginPath(); ctx.arc(pt.x * drawCv.width, pt.y * drawCv.height, wPx / 2, 0, Math.PI * 2); ctx.fill();
}
/* Chaikin corner cutting (v0.1.14 paint smoothing): two iterations turn
   the raw polyline's corners into short arcs, with widths interpolated
   the same way as positions. Applied ONLY to the final redraw — the live
   preview keeps drawing the raw points, but it now receives coalesced
   events plus interpolated sub-points (see the pointermove handler), so
   its point spacing is already fine and the final smoothing only rounds
   corners; it never widens the line (widths are lerped, not maxed) and
   adds no bleed (still a single opaque pass). */
function chaikinPoints(points) {
  let pts = points.map((p, i) => ({ x: p.x, y: p.y, w: p.w, oi: i }));
  for (let iter = 0; iter < 2; iter++) {
    if (pts.length < 3) break;
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25, w: a.w * 0.75 + b.w * 0.25, oi: a.oi * 0.75 + b.oi * 0.25 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75, w: a.w * 0.25 + b.w * 0.75, oi: a.oi * 0.25 + b.oi * 0.75 });
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}
function strokePath(ctx, s, final = true) {
  if (!s.points.length) return;
  ctx.strokeStyle = s.color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  /* no bleed: a single fully opaque, crisp pass only — no halo, no shadow,
     no blurred underlay. Speed/pressure width variation stays, clamped
     to never go below nominal (widthAtPoint, v0.1.24). */
  ctx.globalAlpha = 1; ctx.shadowBlur = 0;
  if (s.points.length === 1) {
    /* a tap: one round dot at exactly the nominal pen diameter
       (v0.1.24: the stored w of a lone point is the 0.5 entry value,
       which the clamp raises to the full width factor 1). */
    const p = s.points[0];
    stampDot(ctx, s, p, PEN_WIDTHS[s.w] * Math.max(p.w, 1));
    return;
  }
  const eff = final && s.points.length >= 4 ? { color: s.color, w: s.w, points: chaikinPoints(s.points), nRaw: s.points.length } : s;
  for (let i = 1; i < eff.points.length; i++) strokeSegment(ctx, eff, i, final);
  /* v0.1.18 rounder ends: stamp a disc of the local width on both ends */
  const nRaw = eff.nRaw != null ? eff.nRaw : eff.points.length;
  const p0 = eff.points[0], pN = eff.points[eff.points.length - 1];
  stampDot(ctx, eff, p0, widthAtPoint(eff, p0, p0.oi != null ? p0.oi : 0, nRaw, final));
  stampDot(ctx, eff, pN, widthAtPoint(eff, pN, pN.oi != null ? pN.oi : nRaw - 1, nRaw, final));
}
function redrawStrokes() {
  drawCtx.clearRect(0, 0, drawCv.width, drawCv.height);
  for (const s of strokes) strokePath(drawCtx, s);
}
function canvasPos(e) {
  const r = drawCv.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}
/* zoom/pan is a pure display transform on both canvases; strokes are stored in
   photo coordinates, so line position/width never depend on the zoom state */
const drawView = { scale: 1, tx: 0, ty: 0 };
function applyDrawView() {
  const t = 'translate(-50%,-50%) translate(' + drawView.tx + 'px,' + drawView.ty + 'px) scale(' + drawView.scale + ')';
  drawCv.style.transform = t;
  $('#baseCanvas').style.transform = t;
}
function resetDrawView() { drawView.scale = 1; drawView.tx = 0; drawView.ty = 0; applyDrawView(); }
function clampDrawPan() {
  const st = drawCv.parentElement;
  const mx = st.clientWidth, my = st.clientHeight;
  drawView.tx = Math.max(-mx, Math.min(mx, drawView.tx));
  drawView.ty = Math.max(-my, Math.min(my, drawView.ty));
}
(() => {
  let last = null, lastT = 0;
  const ptrs = new Map(); // pointerId -> {x, y} in client coords
  let pinch = null;       // {d, scale, tx, ty, mx, my} snapshot at pinch start
  let blocked = false;    // after a pinch, drawing stays off until every pointer is up
  function startPinch() {
    /* a second finger means zoom, not drawing: cancel the in-progress stroke
       (it never enters the undo history) and switch to pinch mode */
    if (curStroke) {
      if (strokes[strokes.length - 1] === curStroke) strokes.pop();
      curStroke = null;
      redrawStrokes(); updateUndoRedo();
    }
    blocked = true;
    const a = [...ptrs.values()];
    pinch = {
      d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y),
      scale: drawView.scale, tx: drawView.tx, ty: drawView.ty,
      mx: (a[0].x + a[1].x) / 2, my: (a[0].y + a[1].y) / 2
    };
  }
  drawCv.addEventListener('pointerdown', e => {
    e.preventDefault();
    try { drawCv.setPointerCapture(e.pointerId); } catch (err) {}
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) { startPinch(); return; }
    if (ptrs.size > 2 || blocked) return;
    const p = canvasPos(e);
    /* the entry point stores w 0.5; since v0.1.24 widthAtPoint clamps
       every factor to >= 1, the head renders at full nominal width
       from the first pixel (no taper) */
    curStroke = { color: penColor, w: penWidthIdx, points: [{ x: p.x, y: p.y, w: 0.5 }] };
    strokes.push(curStroke); last = p; lastT = performance.now();
    /* v0.1.18: stamp the start dot immediately, at exactly the width the
       final redraw will give the first point, so the stroke's head is
       round while drawing and does not change when the finger lifts */
    stampDot(drawCtx, curStroke, curStroke.points[0], widthAtPoint(curStroke, curStroke.points[0], 0, 1, false));
  });
  drawCv.addEventListener('pointermove', e => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size >= 2) {
      /* pinch: zoom around the moving midpoint; two-finger drag pans. never draws */
      const a = [...ptrs.values()];
      const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      const mx = (a[0].x + a[1].x) / 2, my = (a[0].y + a[1].y) / 2;
      if (pinch.d > 0) drawView.scale = Math.min(4, Math.max(1, pinch.scale * d / pinch.d));
      drawView.tx = pinch.tx + (mx - pinch.mx);
      drawView.ty = pinch.ty + (my - pinch.my);
      if (drawView.scale === 1) { drawView.tx = 0; drawView.ty = 0; }
      clampDrawPan(); applyDrawView();
      return;
    }
    if (!curStroke || blocked) return;
    /* v0.1.14 paint latency / smoothness: process every coalesced event
       the browser batched into this pointermove (the raw handler used to
       see only the last one, dropping the points in between — a visible
       cause of both lag and angular, jumping lines), and subdivide long
       jumps into interpolated sub-points so fast strokes stay dense. */
    const evs = (typeof e.getCoalescedEvents === 'function' && e.getCoalescedEvents().length) ? e.getCoalescedEvents() : [e];
    for (const ev of evs) addDrawPoint(ev);
  });
  function addDrawPoint(e) {
    if (!curStroke) return;
    const p = canvasPos(e);
    const now = performance.now();
    const dist = Math.hypot(p.x - last.x, p.y - last.y) * drawCv.width;
    if (dist < 3) return;
    const dt = Math.max(1, now - lastT);
    const speed = dist / dt; // px per ms
    let f = Math.min(1.25, Math.max(0.3, 1.35 - speed * 0.55));
    if (e.pressure && e.pressure > 0) f *= 0.45 + e.pressure * 0.9;
    const prevW = curStroke.points[curStroke.points.length - 1].w;
    const w = prevW + (f - prevW) * 0.45;
    const steps = dist >= 10 ? Math.min(4, Math.floor(dist / 8)) : 1;
    drawCtx.strokeStyle = curStroke.color; drawCtx.lineCap = 'round'; drawCtx.lineJoin = 'round'; drawCtx.globalAlpha = 1; drawCtx.shadowBlur = 0;
    for (let k = 1; k <= steps; k++) {
      const ip = { x: last.x + (p.x - last.x) * k / steps, y: last.y + (p.y - last.y) * k / steps, w: prevW + (w - prevW) * k / steps };
      curStroke.points.push(ip);
      // draw only the newest segment, with its absolute index so the width
      // matches the final redraw (no fattening on pointer-up)
      strokeSegment(drawCtx, curStroke, curStroke.points.length - 1, false);
    }
    last = p; lastT = now;
  }
  const endPointer = e => {
    ptrs.delete(e.pointerId);
    if (pinch && ptrs.size < 2) pinch = null;
    if (ptrs.size) return; // a finger is still down: its motion must not draw
    blocked = false;
    if (curStroke) {
      /* stroke committed: a new stroke invalidates the redo history */
      curStroke = null;
      redoStack = [];
      redrawStrokes(); updateUndoRedo();
    }
  };
  drawCv.addEventListener('pointerup', endPointer);
  drawCv.addEventListener('pointercancel', endPointer);
})();
$('#btnUndo').addEventListener('click', () => {
  if (!strokes.length) return;
  redoStack.push(strokes.pop()); redrawStrokes(); updateUndoRedo();
});
$('#btnRedo').addEventListener('click', () => {
  if (!redoStack.length) return;
  strokes.push(redoStack.pop()); redrawStrokes(); updateUndoRedo();
});
$('#btnClear').addEventListener('click', () => askConfirm('描いたものをすべて消しますか？', '全消し', () => { strokes = []; redoStack = []; redrawStrokes(); updateUndoRedo(); }));
$('#btnDrawCancel').addEventListener('click', back);
/* Save (完了). Until v0.1.12 this awaited canvas.toBlob and dbPut with no
   error handling at all: any stall/rejection in that chain (iOS toBlob
   returning null or never calling back, an IndexedDB write failure)
   killed the handler before back() — the user saw literally nothing
   happen, no navigation and no error, and the drawing was lost. Now:
   the blob comes from canvasBlobSafe (watchdog + dataURL fallback), the
   record stored is a fresh read from IndexedDB with only strokes /
   drawingBlob replaced, the write is verified by reading it back (one
   retry with a regenerated blob), and only a verified save navigates
   back and shows the check. Any failure keeps the user on the draw
   screen, drawing intact, with a visible error message. */
async function saveDrawing() {
  if (!drawPhoto || drawSaving) return;
  drawSaving = true;
  try {
    const strokesCopy = JSON.parse(JSON.stringify(strokes));
    let blob = strokesCopy.length ? await verifiedCanvasBlob(drawCv) : null;
    if (strokesCopy.length && !blob) throw new Error('drawing layer could not be created');
    let verified = null;
    for (let attempt = 0; attempt < 2 && !verified; attempt++) {
      const rec = (await dbGet('photos', drawPhoto.id)) || drawPhoto;
      rec.strokes = strokesCopy;
      rec.drawingBlob = blob;
      rec.drawUsed = true; /* v0.1.33: a verified save spends the one chance */
      await dbPut('photos', rec);
      const rb = await dbGet('photos', drawPhoto.id);
      /* v0.1.19: the read-back check also proves the stored layer
         DECODES (probeBlob), not merely that it is non-empty */
      if (rb && rb.drawUsed === true && (rb.strokes || []).length === strokesCopy.length &&
          (strokesCopy.length === 0 ? !rb.drawingBlob : await probeBlob(rb.drawingBlob))) {
        verified = rb;
      } else if (attempt === 0 && strokesCopy.length) {
        blob = await verifiedCanvasBlob(drawCv); /* regenerate and retry once */
        if (!blob) break;
      }
    }
    if (!verified) throw new Error('drawing could not be verified after save');
    drawPhoto.strokes = strokesCopy; drawPhoto.drawingBlob = blob; drawPhoto.drawUsed = true;
    const inList = photoCtx.list.find(p => p.id === drawPhoto.id);
    if (inList) { inList.strokes = strokesCopy; inList.drawingBlob = blob; inList.drawUsed = true; }
    back(); showPhoto();
    const sc = $('#saveCheck'); sc.classList.remove('hidden'); sc.classList.remove('show'); void sc.offsetWidth; sc.classList.add('show');
    setTimeout(() => sc.classList.add('hidden'), 950);
  } catch (e) {
    console.error('draw save failed', e);
    showAppMsg('保存できませんでした。もう一度「完了」を押してください', true);
  } finally { drawSaving = false; }
}
/* v0.1.34: every 完了 press asks first — saving spends the photo's one
   drawing chance (v0.1.33), so it must never happen on a stray tap.
   Cancelling returns to the draw screen untouched and unspent; an
   empty canvas is confirmed exactly the same way (no special case). */
$('#btnDrawDone').addEventListener('click', () => {
  if (!drawPhoto || drawSaving) return;
  askConfirm('保存すると描き直せません', '保存する', () => { saveDrawing(); }, null, { danger: false, noLabel: 'やめる' });
});

/* ---------- settings (dedicated screen, v0.1.11) ---------- */
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
$('#btnSettings').addEventListener('click', () => { go('settings'); renderSettings(); });
/* The settings figure is the app's own IndexedDB total (photo blobs +
   drawing blobs), summed directly. navigator.storage.estimate() was used
   before, but it did not move after "delete non-favourites" even though the
   records were really gone: estimate() is the browser's whole-origin usage
   accounting and does not track deletions immediately. The IDB sum is exact
   and reflects a deletion as soon as it completes. */
async function idbUsage() {
  const photos = await dbAll('photos');
  let bytes = 0;
  for (const p of photos) {
    if (p.blob) bytes += p.blob.size || 0;
    if (p.drawingBlob) bytes += p.drawingBlob.size || 0;
  }
  return { bytes, count: photos.length };
}
function fmtBytes(n) {
  if (n >= 1024 * 1024) return (n / 1048576).toFixed(1) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}
async function updateStorageInfo() {
  const el = $('#storageInfo'); if (!el) return;
  try {
    const u = await idbUsage();
    el.textContent = '約' + fmtBytes(u.bytes) + '（写真 ' + u.count + '枚）';
    return;
  } catch (e) {}
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      el.textContent = '約' + fmtBytes(est.usage || 0);
      return;
    }
  } catch (e) {}
  el.textContent = '使用量 —';
}
function isStandalone() { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone; }
async function renderSettings() {
  $('#installRow').classList.toggle('hidden', isStandalone());
  $('#installGuide').classList.add('hidden');
  const devSec = $('#devSection'); if (devSec) devSec.classList.toggle('hidden', !settings.testUnlocked);
  updateStorageInfo();
  $('#chkTestMode').checked = !!settings.testMode;
  const snd = $('#chkShutterSound'); if (snd) snd.checked = settings.shutterSound !== false;
  const rsnd = $('#chkRollSound'); if (rsnd) rsnd.checked = settings.rollSound !== false;
}
$('#btnInstall').addEventListener('click', async () => {
  if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; }
  else $('#installGuide').classList.remove('hidden');
});
$('#chkTestMode').addEventListener('change', e => { settings.testMode = e.target.checked; if (!settings.testMode) $('#camDiag').classList.add('hidden'); saveSettings(); });
$('#chkShutterSound').addEventListener('change', e => { settings.shutterSound = e.target.checked; saveSettings(); });
$('#chkRollSound').addEventListener('change', e => { settings.rollSound = e.target.checked; saveSettings(); });
/* v0.1.20: the whole settings row is the tap target, not just the
   button's text or the switch itself. A tap anywhere on an action row
   (icon disc, note text, empty right side) triggers its button; a tap
   anywhere on a switch row toggles its checkbox. Double-firing is
   excluded structurally: a tap that lands on the control itself is
   left to the control's own handling, and for switch rows the label's
   native click-forwarding is preventDefault()ed when we toggle
   programmatically (the forwarded click would toggle a second time).
   Display-only rows (storage usage) get no handler. */
document.querySelectorAll('#view-settings .srow').forEach(row => {
  const btn = row.querySelector('button.srow-btn');
  const chk = row.querySelector('input[type="checkbox"]');
  if (!btn && !chk) return;
  row.classList.add('srow-tap');
  row.addEventListener('click', e => {
    if (btn) {
      if (e.target.closest('button')) return; /* the button itself was tapped: its handler runs */
      btn.click();
    } else if (chk) {
      if (e.target === chk) return; /* the switch itself was tapped: native toggle proceeds */
      e.preventDefault(); /* stop the <label> forwarding this click to the checkbox */
      chk.click();
    }
  });
});
/* dev only: force the daily refill now (v0.1.35: tops the held rolls
   back up to MAX_ROLLS; replaces the old per-day counter reset) */
$('#btnDayReset').addEventListener('click', async () => {
  const rolls = await dbAll('rolls');
  const hasShooting = rolls.some(r => r.state === 'shooting');
  settings.rollStock = MAX_ROLLS - (hasShooting ? 1 : 0);
  settings.lastRefill = dayKey(Date.now());
  saveSettings(); updateCounters();
});
$('#btnUpdate').addEventListener('click', async () => {
  /* check for a new Service Worker; the new SW skipWaiting()s and the controllerchange handler reloads.
     IndexedDB is never touched here — only the SW cache is replaced by the new SW itself. */
  let willReload = false;
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
        if (reg.installing || reg.waiting) willReload = true;
      }
    } catch (e) {}
  }
  if (willReload) {
    /* give the new SW a moment to activate; controllerchange reloads first if it fires */
    setTimeout(() => location.reload(), 1500);
  } else {
    /* no SW / no update found: reload with a cache-busting query */
    const u = new URL(location.href);
    u.searchParams.set('u', Date.now().toString());
    location.replace(u.toString());
  }
});
$('#btnWipe').addEventListener('click', async () => {
  const allRolls = await dbAll('rolls'); const allPhotos = await dbAll('photos');
  const detail = 'ロール ' + allRolls.length + '本 ・ 写真 ' + allPhotos.length + '枚 をすべて削除します。元に戻せません。';
  askConfirm('すべての写真とロールを削除しますか？', 'すべて削除', async () => {
  await dbClear('photos'); await dbClear('rolls'); procCache.clear();
  /* v0.1.35: a wipe also resets the roll stock, which then refills to
     full for today like a fresh install */
  settings.rollStock = 0; settings.lastRefill = ''; saveSettings();
  await refillRollsIfNeeded();
  currentRoll = await ensureShootingRoll();
  renderSettings(); updateCounters();
  }, detail);
});
/* hidden test mode (v0.1.27, method 2): long-press the version label for
   2 seconds, release, then tap it 3 times within 3 seconds. A long-press
   alone, taps alone, and the old 5-tap sequence no longer unlock. */
(() => {
  const el = $('#versionLabel');
  let pressTimer = null, longPressed = false, armedUntil = 0, taps = 0, suppressClick = false;
  el.addEventListener('pointerdown', () => {
    longPressed = false;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { longPressed = true; }, 2000);
  });
  const endPress = () => {
    clearTimeout(pressTimer);
    if (longPressed) {
      longPressed = false;
      suppressClick = true; /* the release click of the long-press is not a tap */
      armedUntil = Date.now() + 3000;
      taps = 0;
    }
  };
  el.addEventListener('pointerup', endPress);
  el.addEventListener('pointercancel', () => { clearTimeout(pressTimer); longPressed = false; });
  el.addEventListener('click', () => {
    if (suppressClick) { suppressClick = false; return; }
    if (Date.now() > armedUntil) { taps = 0; return; }
    taps++;
    if (taps >= 3) {
      armedUntil = 0; taps = 0;
      settings.testUnlocked = !settings.testUnlocked;
      if (!settings.testUnlocked) settings.testMode = false;
      saveSettings(); renderSettings();
    }
  });
})();

/* ---------- camera-screen zoom lock (v0.1.11 bug fix, camera only) ----------
   On the real device, rapid taps on the camera screen still double-tap
   zoomed: the shutter button was excluded from the global JS guard below
   (v0.1.1 no-response workaround), and that hole is exactly where rapid
   taps land. The camera screen has no pinch feature, so it gets the
   strongest lock, scoped to #view-camera only:
   - CSS: touch-action:none on the view and all descendants (style.css).
   - This JS layer covers ALL elements in the view, shutter included:
     a second touchend within 350ms is preventDefault()ed. The shutter
     still fires because it triggers on pointerup, which is dispatched
     before touchend; repeat shots stay governed by shutterTrigger's
     450ms dedupe and capture()'s in-flight flag, exactly as before.
   - Multi-touch touchstart is preventDefault()ed (no pinch to protect).
   - iOS Safari's gesturestart/gesturechange are preventDefault()ed.
   - dblclick is preventDefault()ed.
   Other screens keep the v0.1.9 behaviour (pinch stays available). */
(() => {
  const cam = $('#view-camera');
  let lastEnd = 0;
  cam.addEventListener('touchstart', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  cam.addEventListener('touchend', e => {
    const now = Date.now();
    if (now - lastEnd < 350) e.preventDefault();
    lastEnd = now;
  }, { passive: false });
  cam.addEventListener('gesturestart', e => e.preventDefault());
  cam.addEventListener('gesturechange', e => e.preventDefault());
  cam.addEventListener('dblclick', e => e.preventDefault());
})();

/* ---------- double-tap zoom guard (v0.1.9: applies to every screen/element) ----------
   Layer 1 is CSS: `* { touch-action: manipulation }` in style.css covers every
   element including div/span/svg/canvas (elements with their own pinch handling
   — photo stage, draw canvas — use touch-action:none, which also blocks it).
   This JS layer catches what CSS alone misses (notably iOS home-screen PWA):
   a second touchend within 300ms is preventDefault()ed so its click never fires.
   Exclusions, each a past real bug if guarded:
   - #shutterBtn: preventDefault would eat the shutter click (v0.1.1 no-response bug).
     The camera view has its own stronger lock above (v0.1.11) which does
     cover the shutter — safe there because the shutter fires on pointerup.
   - [data-noguard]: self-managed gesture areas (photo stage, grid pinch, draw
     stage, colour picker, version label's 5-tap test-mode unlock) and the
     viewer's floating control bar / roll selection bar (v0.1.18: their
     buttons must never lose a tap to this guard — a lost tap on the
     viewer's favourite button read on device as "favourites don't work";
     CSS touch-action:manipulation still blocks the zoom itself)
   - form inputs: colour picker etc. must keep their native tap behaviour
   - multi-touch: pinch must never be suppressed (pinchUntil window) */
(() => {
  let lastEnd = 0, pinchUntil = 0;
  document.addEventListener('touchstart', e => { if (e.touches.length > 1) pinchUntil = Date.now() + 400; }, { passive: true });
  document.addEventListener('touchend', e => {
    if (e.target.closest && e.target.closest('#shutterBtn')) return; /* never let the zoom guard eat a shutter tap (its preventDefault would suppress the click) */
    if (e.target.closest && e.target.closest('[data-noguard]')) return;
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    const now = Date.now();
    if (now < pinchUntil) return;
    if (now - lastEnd < 300) e.preventDefault();
    lastEnd = now;
  }, { passive: false });
})();

/* ---------- PWA ---------- */
if ('serviceWorker' in navigator) {
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return; reloaded = true; location.reload();
  });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

/* ---------- init ---------- */
(async function init() {
  $('#versionLabel').textContent = '8カメラ ' + APP_VERSION;
  { const uv = $('#updateVer'); if (uv) uv.textContent = APP_VERSION; }
  await openDB();
  await cleanupExpired();
  /* v0.1.35: daily refill first (a migrated shooting roll counts as
     held), then the shooting slot is filled from stock if empty */
  await refillRollsIfNeeded();
  currentRoll = await ensureShootingRoll();
  renderFlash();
  if (!settings.seen) $('#firstNotice').classList.remove('hidden');
  await updateCounters();
  showView('camera');
  startCamera();
  startLcdLoop();
  resumeArmed = true;
  if (location.hash === '#selftest') runSelfTest();
})();

/* ---------- self test (verification only, #selftest) ---------- */
async function runSelfTest() {
  const out = [];
  const log = m => { out.push(m); document.title = out.join(' | '); console.log('[selftest]', m); };
  try {
    for (let i = 0; i < 40 && !stream; i++) await new Promise(r => setTimeout(r, 250));
    log(stream ? 'camera-ok' : 'camera-ng');
    for (let i = 0; i < 8; i++) { await capture(); await new Promise(r => setTimeout(r, 120)); }
    const rolls = await dbAll('rolls');
    const ready = rolls.find(r => r.state === 'ready');
    log('rolls:' + rolls.map(r => r.state + '(' + r.shotCount + ')').join(','));
    if (ready) {
      ready.state = 'developed'; await dbPut('rolls', ready);
      const photos = await photosOfRoll(ready.id);
      log('photos:' + photos.length);
      const b1 = await exportBlob(photos[0]);
      const b2 = await exportBlob(photos[0]);
      log('export:' + b1.size + '/' + b2.size + (b1.size === b2.size ? ':same' : ':diff'));
      photos[0].strokes = [{ color: '#e53935', w: 1, points: [{ x: 0.2, y: 0.2, w: 0.4 }, { x: 0.5, y: 0.5, w: 1 }, { x: 0.8, y: 0.3, w: 0.4 }] }];
      await dbPut('photos', photos[0]);
      const b3 = await exportBlob(photos[0]);
      log('strokes-saved export:' + b3.size);
      const zip = await zipBlob([{ name: 'a.jpg', blob: b1, time: Date.now() }]);
      log('zip:' + zip.size + ':' + (await zip.slice(0, 2).text()));
      log('rolls: stock=' + settings.rollStock + ' held=' + rollsHeld());
      currentRollId = ready.id; go('roll'); await renderRoll(ready.id);
      log('grid-rendered');
    }
    log('DONE');
  } catch (e) { log('ERROR:' + (e && e.message)); }
  const pre = document.createElement('pre'); pre.id = 'selftest-out'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
}

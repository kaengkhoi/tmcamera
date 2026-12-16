// ============================================================
//  bpread.js — อ่านค่าความดันจากรูปจอเครื่องวัด / ใบพิมพ์ผล
//  AI อ่านตัวเลข (model-bp/) โหลดเมื่อใช้ครั้งแรกเท่านั้น · ทำงานในเครื่อง รูปไม่ถูกส่งไปไหน
//  ตรวจหลักทีละตัว (detector.js) → แปลงเป็นค่า (bpparse.js) · ไม่เจอ → ลองหมุนรูป 90° ซ้าย/ขวา
// ============================================================
import { loadDetector } from './detector.js';
import { parseReading } from './bpparse.js';

const MODEL_URL = './model-bp/';
let modelPromise = null;

export function loadReader({ onProgress } = {}) {
  modelPromise ||= loadDetector(MODEL_URL, { onProgress }).catch((e) => {
    modelPromise = null; // ครั้งหน้าลองโหลดใหม่
    throw e;
  });
  return modelPromise;
}

function rotated(img, deg) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const c = document.createElement('canvas');
  c.width = h;
  c.height = w;
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2);
  g.rotate((deg * Math.PI) / 180);
  g.drawImage(img, -w / 2, -h / 2);
  return c;
}

/** กรอบในรูปที่หมุน deg → กรอบในรูปเดิม (w, h = ขนาดรูปเดิม) */
function unrotate(box, deg, w, h) {
  if (!box) return null;
  const pts = [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]]
    .map(([x, y]) => (deg === 90 ? [y, h - x] : deg === 270 ? [w - y, x] : [x, y]));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** ส่วนของรูปที่มีตัวเลข (ขยายขอบ) → ซูมดูอีกรอบให้ตัวเลขใหญ่ขึ้น · null = ตัวเลขเต็มรูปอยู่แล้ว ซูมไม่ช่วย */
function zoomArea(objects, W, H) {
  if (objects.length < 2) return null;
  const hs = objects.map((o) => o.h).sort((a, b) => a - b);
  let x1 = Math.min(...objects.map((o) => o.x));
  let y1 = Math.min(...objects.map((o) => o.y));
  let x2 = Math.max(...objects.map((o) => o.x + o.w));
  let y2 = Math.max(...objects.map((o) => o.y + o.h));
  const pad = Math.max(1.5 * hs[Math.floor(hs.length / 2)], 0.1 * Math.max(x2 - x1, y2 - y1));
  x1 = Math.max(0, x1 - pad);
  y1 = Math.max(0, y1 - pad);
  x2 = Math.min(W, x2 + pad);
  y2 = Math.min(H, y2 + pad);
  if ((x2 - x1) * (y2 - y1) > 0.5 * W * H) return null;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

function cropOf(img, a) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(a.w));
  c.height = Math.max(1, Math.round(a.h));
  c.getContext('2d').drawImage(img, a.x, a.y, a.w, a.h, 0, 0, c.width, c.height);
  return c;
}

/**
 * รูป (<img>/<canvas>) → { sys, dia, pul, boxes: { sys, dia, pul } (กรอบในรูป), ms } หรือ null = อ่านไม่ออก
 * ผลต้องให้ผู้ใช้ตรวจกับรูปเองทุกครั้ง
 *  1) ทั้งรูป  2) ยังไม่ได้/ไม่เจอชีพจร → ซูมส่วนที่มีตัวเลข (ใบพิมพ์/เครื่องวัดเล็กในรูป)  3) ยังไม่ได้ → ลองหมุน 90° ซ้าย/ขวา
 *  ผลจากทั้งรูปที่ครบแล้วไม่เอาผลซูมมาแทน: วัดกับภาพทดสอบ 300 รูปแล้ว ซูมทุกครั้งอ่านผิดมากขึ้น (_dev/eval_bpread.py)
 */
export async function readPhoto(img, { onProgress } = {}) {
  const model = await loadReader({ onProgress });
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const detect = (src) => model.detectStill(src, { minScore: 0.25, maxDet: 300 });
  let best = null;
  let ms = 0;
  const first = await detect(img);
  if (first) {
    ms += first.ms;
    best = parseReading(first.objects, { minScore: 0.3 });
    if (best) best.deg = 0;
    const area = best?.pul != null ? null : zoomArea(first.objects.filter((o) => o.score >= 0.3), w, h);
    if (area) {
      const z = await detect(cropOf(img, area));
      if (z) {
        ms += z.ms;
        const objects = z.objects.map((o) => ({ ...o, x: o.x + area.x, y: o.y + area.y }));
        const p = parseReading(objects, { minScore: 0.3 });
        if (p && (!best || p.pul != null)) best = { ...p, deg: 0 };
      }
    }
  }
  if (!best) {
    for (const deg of [90, 270]) {
      const r = await detect(rotated(img, deg));
      if (!r) continue;
      ms += r.ms;
      const p = parseReading(r.objects, { minScore: 0.3 });
      if (p && (!best || p.score > best.score)) best = { ...p, deg };
    }
  }
  if (!best) return null;
  const box = (n) => n && unrotate({ x: n.x, y: n.y, w: n.w, h: n.h }, best.deg, w, h);
  return {
    sys: best.sys,
    dia: best.dia,
    pul: best.pul,
    boxes: { sys: box(best.picked.sys), dia: box(best.picked.dia), pul: box(best.picked.pul) },
    ms,
  };
}

// ============================================================
//  detector.js — แกนตรวจจับวัตถุ (YOLO) ไม่ยุ่งกับหน้าตา UI
//
//    const det  = await loadDetector('./model/');         // อ่าน model/meta.json + model.onnx
//    const r    = await det.detect(imgOrVideo, { minScore: 0.5 });
//    r.objects  // [{ label, cls, score, x, y, w, h }]  พิกัดเป็นพิกเซลของภาพต้นฉบับ
//    const s    = await det.detectStill(img);              // ภาพนิ่ง: ตรวจละเอียด 4 รอบแล้วรวมผล
//
//    const live = new LiveDetector(det, camera, (r) => draw(r.objects), { threshold: 0.5 });
//    live.start();  …  live.threshold = 0.7;  …  live.stop();
// ============================================================
import { AppError } from './camera.js';

// ตรวจละเอียด (ภาพนิ่ง): ตรวจภาพเดิมซ้ำแบบพลิก แล้วรวมผล — ใช้เฉพาะการพลิกที่โมเดลเคยเห็นตอนเทรน
//  meta.stillViews ['', 'x', 'y', 'xy'] = ปกติ + พลิกซ้าย-ขวา + บน-ล่าง + ทั้งสองทาง (train.py ใส่ให้: ยาเม็ดถ่ายจากด้านบน)
//  ไม่มี = ['', 'x'] (โมเดล YOLO ทั่วไปเทรนด้วยภาพพลิกซ้าย-ขวาเท่านั้น คน/รถกลับหัวจะทายแย่ลง)
const DEFAULT_VIEWS = ['', 'x'];
const VIEW_MIN_SCORE = 0.05; // แต่ละรอบเก็บแม้คะแนนต่ำ เพื่อเอามาเฉลี่ยรวม

export async function loadDetector(baseUrl = './model/', { onProgress } = {}) {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const meta = await fetchMeta(new URL('meta.json', new URL(base, location.href)).href);
  let worker;
  try {
    worker = new Worker(new URL('./detector-worker.js', import.meta.url), { type: 'module' });
  } catch (e) {
    throw new AppError('old-browser', 'เบราว์เซอร์นี้เก่าเกินไป — อัปเดตเบราว์เซอร์ หรือเปิดด้วย Chrome / Safari รุ่นใหม่', e);
  }
  const det = new Detector(worker, meta, base);
  await det.init(onProgress);
  return det;
}

async function fetchMeta(url) {
  let res;
  try {
    res = await fetch(url, { cache: 'no-cache' });
  } catch (e) {
    throw new AppError('network', 'ต่ออินเทอร์เน็ตไม่ได้ — โหลดโมเดลไม่สำเร็จ', e);
  }
  if (!res.ok) {
    throw new AppError('not-found', res.status === 404
      ? 'ไม่พบโมเดล (model/meta.json)'
      : `โหลดโมเดลไม่สำเร็จ (HTTP ${res.status})`);
  }
  let meta;
  try {
    meta = await res.json();
  } catch (e) {
    throw new AppError('bad-model', 'อ่านไฟล์ model/meta.json ไม่ได้', e);
  }
  if (!Array.isArray(meta.labels) || !meta.labels.length || !(meta.imgsz > 0)) {
    throw new AppError('bad-model', 'ไฟล์ model/meta.json ไม่มีชื่อวัตถุ หรือขนาดภาพ');
  }
  return meta;
}

class Detector {
  constructor(worker, meta, base) {
    this.worker = worker;
    this.meta = meta;
    this.base = base;
    this.labels = meta.labels.map(String);
    this.imgsz = meta.imgsz;
    this.dynamic = meta.dynamic === true; // โมเดลรับภาพได้ทุกสัดส่วน → ไม่ต้องเติมขอบเทาเยอะ
    this.agnostic = meta.agnosticNms === true; // 1 ตำแหน่ง = 1 กรอบ (โมเดลที่เทรนเอง) → นับไม่ซ้ำ
    const views = Array.isArray(meta.stillViews) ? meta.stillViews.filter((v) => ['', 'x', 'y', 'xy'].includes(v)) : [];
    this.stillViews = views.length ? views : DEFAULT_VIEWS;
    this.pending = new Map();
    this.seq = 0;
    this.lastMs = 0;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  /**
   * ขนาดภาพที่ป้อนเข้าโมเดล: ด้านยาว = imgsz (ตรงกับตอนเทรน), ด้านสั้นตามสัดส่วนภาพ ปัดขึ้นทีละ 32
   * ภาพแนวตั้งจากมือถือ 720×1280 กับ imgsz 480 → 288×480 (วัตถุใหญ่กว่าแบบจัตุรัส 320×320 ราว 1.5 เท่า)
   */
  inputSize(w, h) {
    const S = this.imgsz;
    if (!this.dynamic) return [S, S];
    const short = (n) => Math.max(32, Math.min(S, Math.ceil((S * n) / Math.max(w, h) / 32) * 32));
    return w >= h ? [S, short(h)] : [short(w), S];
  }

  init(onProgress) {
    return new Promise((resolve, reject) => {
      const fileUrl = new URL(this.meta.file || 'model.onnx', new URL(this.base, location.href));
      if (this.meta.version) fileUrl.searchParams.set('v', this.meta.version); // อัปโมเดลใหม่ → ลิงก์เปลี่ยน ไม่ติดของเก่า

      this.worker.onerror = (e) => {
        e.preventDefault?.();
        const err = new AppError('old-browser', 'เปิดตัวประมวลผล AI ไม่ได้ — ลองอัปเดตเบราว์เซอร์ หรือเปิดด้วย Chrome / Safari');
        reject(err);
        this.failAll(err);
      };
      this.worker.onmessage = ({ data: msg }) => {
        if (msg.type === 'progress') onProgress?.(msg.loaded, msg.total);
        else if (msg.type === 'ready') {
          this.outputDims = msg.dims;
          const classes = msg.dims[2] === 6 ? null : msg.dims[1] - 4;
          if (classes !== null && classes !== this.labels.length) {
            reject(new AppError('bad-model', `โมเดลมี ${classes} คลาส แต่ meta.json มี ${this.labels.length} ชื่อ`));
            return;
          }
          resolve(this);
        } else if (msg.type === 'error') {
          const err = new AppError(msg.code, msg.message);
          if (msg.id && this.pending.has(msg.id)) {
            this.pending.get(msg.id).reject(err);
            this.pending.delete(msg.id);
          } else reject(err);
        } else if (msg.type === 'result') this.onResult(msg);
      };
      const [width, height] = this.inputSize(720, 1280); // อุ่นเครื่องด้วยขนาดภาพกล้องมือถือ
      this.worker.postMessage({ type: 'init', modelUrl: fileUrl.href, width, height });
    });
  }

  /**
   * ตรวจจับ 1 ภาพ — source เป็น <video>, <img>, <canvas> ก็ได้
   * คืน { objects, ms, width, height } (width/height = ขนาดภาพต้นฉบับ) หรือ null ถ้าภาพยังไม่พร้อม
   * flip: '' | 'x' | 'y' | 'xy' = พลิกภาพก่อนส่งให้ AI (พิกัดที่คืนพลิกกลับให้แล้ว)
   * scores: true = แนบคะแนนทุกชนิดของแต่ละกรอบ (o.scores) ใช้ตอนรวมผลถ่ายนิ่ง
   */
  detect(source, { minScore = 0.25, iou = 0.5, maxDet = 50, flip = '', scores = false } = {}) {
    const w = source.videoWidth || source.naturalWidth || source.width;
    const h = source.videoHeight || source.naturalHeight || source.height;
    if (!w || !h) return Promise.resolve(null);

    // ย่อทั้งภาพลงกรอบ W×H เติมขอบสีเทาส่วนที่เหลือ (letterbox แบบเดียวกับตอนเทรน)
    const [W, H] = this.inputSize(w, h);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    const r = Math.min(W / w, H / h);
    const nw = Math.round(w * r);
    const nh = Math.round(h * r);
    const dx = Math.floor((W - nw) / 2);
    const dy = Math.floor((H - nh) / 2);
    const ctx = this.ctx;
    ctx.fillStyle = 'rgb(114,114,114)';
    ctx.fillRect(0, 0, W, H);
    if (flip) {
      ctx.save();
      ctx.translate(flip.includes('x') ? W : 0, flip.includes('y') ? H : 0);
      ctx.scale(flip.includes('x') ? -1 : 1, flip.includes('y') ? -1 : 1);
    }
    ctx.drawImage(source, dx, dy, nw, nh);
    if (flip) ctx.restore();
    const px = ctx.getImageData(0, 0, W, H).data;
    const area = W * H;
    const pixels = new Float32Array(3 * area);
    for (let i = 0, p = 0; i < area; i++, p += 4) {
      pixels[i] = px[p] / 255;
      pixels[i + area] = px[p + 1] / 255;
      pixels[i + 2 * area] = px[p + 2] / 255;
    }

    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, map: { r, dx, dy, w, h, W, H, flip } });
      this.worker.postMessage({
        type: 'run', id, pixels: pixels.buffer, width: W, height: H, minScore, iou, maxDet, agnostic: this.agnostic, scores,
      }, [pixels.buffer]);
    });
  }

  onResult({ id, dets, stride = 6, ms }) {
    const job = this.pending.get(id);
    if (!job) return;
    this.pending.delete(id);
    this.lastMs = ms;
    const { r, dx, dy, w, h, W, H, flip } = job.map;
    const objects = [];
    for (let i = 0; i < dets.length; i += stride) {
      let [a, b, c, d] = [dets[i], dets[i + 1], dets[i + 2], dets[i + 3]];
      if (flip.includes('x')) [a, c] = [W - c, W - a]; // พลิกพิกัดกลับเป็นภาพปกติ
      if (flip.includes('y')) [b, d] = [H - d, H - b];
      const x1 = clamp((a - dx) / r, 0, w);
      const y1 = clamp((b - dy) / r, 0, h);
      const x2 = clamp((c - dx) / r, 0, w);
      const y2 = clamp((d - dy) / r, 0, h);
      if (x2 - x1 < 2 || y2 - y1 < 2) continue;
      const cls = dets[i + 5] | 0;
      const o = {
        cls,
        label: this.labels[cls] ?? `คลาส ${cls + 1}`,
        score: dets[i + 4],
        x: x1, y: y1, w: x2 - x1, h: y2 - y1,
      };
      if (stride > 6) o.scores = Array.from(dets.subarray(i + 6, i + stride));
      objects.push(o);
    }
    job.resolve({ objects, ms, width: w, height: h });
  }

  /**
   * ตรวจละเอียดสำหรับภาพนิ่ง: ตรวจหลายรอบ (ภาพปกติ + ภาพพลิกตาม stillViews) แล้วรวมผลด้วย mergeViews()
   * ชิ้นที่เจอครบทุกรอบได้คะแนนเต็ม เจอรอบเดียวคะแนนถูกหาร → ทักผิดน้อยลง นับแม่นขึ้น (ใช้เวลาตามจำนวนรอบ)
   * คืน { objects, ms (เวลา AI รวม), width, height, views } หรือ null ถ้าภาพยังไม่พร้อม
   */
  async detectStill(source, { minScore = 0.1, iou = 0.5, maxDet = 100 } = {}) {
    const views = [];
    let ms = 0;
    let last = null;
    for (const flip of this.stillViews) {
      last = await this.detect(source, { minScore: VIEW_MIN_SCORE, iou, maxDet, flip, scores: true });
      if (!last) return null;
      views.push(last.objects);
      ms += last.ms;
    }
    const objects = mergeViews(views, { agnostic: this.agnostic, minScore, iou, maxDet })
      .map((o) => ({ ...o, label: this.labels[o.cls] ?? `คลาส ${o.cls + 1}` }));
    return { objects, ms, width: last.width, height: last.height, views: views.length };
  }

  failAll(err) {
    for (const job of this.pending.values()) job.reject(err);
    this.pending.clear();
  }

  dispose() {
    this.worker.terminate();
    this.failAll(new AppError('aborted', 'ปิดโมเดลแล้ว'));
  }
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * รวมผลหลายรอบ (หลายมุมมองของภาพเดียวกัน) เป็นคำตอบเดียว — tools/evaluate.py ทำแบบเดียวกันทุกขั้น
 *  1) เรียงทุกกรอบจากมั่นใจมากไปน้อย จับกลุ่มกรอบที่ซ้อนกัน ≥ 55% (กลุ่มละไม่เกินรอบละ 1 กรอบ)
 *  2) เฉลี่ยคะแนนทุกชนิดข้ามรอบ (รอบที่ไม่เจอ = 0) → ชนิด = ตัวที่เฉลี่ยสูงสุด, คะแนน = ค่าเฉลี่ยนั้น
 *     (รอบหนึ่งทายหมา 0.85/แมว 0.35 อีกรอบทายแมว 0.88/หมา 0.30 → หลักฐานทั้งสองรอบนับรวมกัน ไม่หายไปครึ่งหนึ่ง)
 *     โมเดลที่ไม่มีคะแนนทุกชนิด (end2end) → ใช้ผลรวมคะแนนของชนิดที่ทายแต่ละรอบแทน
 *  3) ตำแหน่ง = ค่าเฉลี่ยถ่วงด้วยคะแนน แล้วตัดกรอบซ้อนอีกรอบ (NMS)
 */
export function mergeViews(viewObjects, { agnostic = false, minScore = 0.1, iou: nmsIou = 0.5, maxDet = 100, clusterIou = 0.55 } = {}) {
  const n = viewObjects.length;
  const all = [];
  viewObjects.forEach((list, v) => list.forEach((o) => all.push({ ...o, v })));
  all.sort((a, b) => b.score - a.score);
  const clusters = [];
  for (const d of all) {
    const c = clusters.find((k) => (agnostic || k.cls === d.cls) && !k.views.has(d.v) && iou(k.ref, d) >= clusterIou);
    if (c) {
      c.members.push(d);
      c.views.add(d.v);
    } else clusters.push({ ref: d, cls: d.cls, members: [d], views: new Set([d.v]) });
  }
  const merged = [];
  for (const c of clusters) {
    let cls = c.cls;
    let best = -1;
    if (c.members.every((m) => m.scores)) {
      const vec = new Float64Array(c.members[0].scores.length);
      for (const m of c.members) m.scores.forEach((s, k) => { vec[k] += s; });
      cls = 0;
      for (let k = 1; k < vec.length; k++) if (vec[k] > vec[cls]) cls = k;
      best = vec[cls];
    } else {
      const sums = new Map();
      for (const m of c.members) sums.set(m.cls, (sums.get(m.cls) || 0) + m.score);
      for (const [k, total] of sums) {
        if (total > best) [best, cls] = [total, k];
      }
    }
    const score = best / n;
    if (score < minScore) continue;
    let sw = 0;
    let x1 = 0;
    let y1 = 0;
    let x2 = 0;
    let y2 = 0;
    for (const m of c.members) {
      sw += m.score;
      x1 += m.x * m.score;
      y1 += m.y * m.score;
      x2 += (m.x + m.w) * m.score;
      y2 += (m.y + m.h) * m.score;
    }
    merged.push({ cls, score, x: x1 / sw, y: y1 / sw, w: (x2 - x1) / sw, h: (y2 - y1) / sw, votes: c.views.size });
  }
  merged.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const o of merged) {
    if (kept.length >= maxDet) break;
    if (kept.every((k) => (!agnostic && k.cls !== o.cls) || iou(k, o) < nmsIou)) kept.push(o);
  }
  return kept;
}

// ------------------------------------------------------------
//  กันกรอบกระพริบ/สั่น: จับคู่กรอบกับเฟรมก่อน (คลาสเดียวกัน ซ้อนกันพอ) แล้วเฉลี่ยตำแหน่ง
// ------------------------------------------------------------
export class Tracker {
  constructor({ keepMs = 300, minIou = 0.3, alpha = 0.6 } = {}) {
    Object.assign(this, { keepMs, minIou, alpha });
    this.tracks = [];
    this.nextId = 1;
  }

  update(objects, now = performance.now()) {
    const used = new Set();
    const a = this.alpha;
    for (const o of [...objects].sort((p, q) => q.score - p.score)) {
      let best = null;
      let bestIou = this.minIou;
      for (const t of this.tracks) {
        if (used.has(t) || t.cls !== o.cls) continue;
        const v = iou(t, o);
        if (v > bestIou) {
          bestIou = v;
          best = t;
        }
      }
      if (best) {
        for (const k of ['x', 'y', 'w', 'h', 'score']) best[k] += (o[k] - best[k]) * a;
        best.seen = now;
        used.add(best);
      } else {
        const t = { ...o, id: this.nextId++, seen: now };
        this.tracks.push(t);
        used.add(t);
      }
    }
    this.tracks = this.tracks.filter((t) => now - t.seen <= this.keepMs);
    return this.tracks.map((t) => ({ ...t, fresh: used.has(t) }));
  }

  clear() {
    this.tracks = [];
  }
}

function iou(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  return inter / (a.w * a.h + b.w * b.h - inter);
}

// ------------------------------------------------------------
//  ตรวจจับต่อเนื่องจากกล้อง
// ------------------------------------------------------------
export class LiveDetector {
  /**
   * @param detector  ผลจาก loadDetector()
   * @param camera    Camera ที่เปิดแล้ว
   * @param onResult  เรียกทุกครั้งที่ได้ผลใหม่ → { objects, ms, width, height }
   * @param threshold ความมั่นใจขั้นต่ำ (0–1) เปลี่ยนระหว่างทำงานได้
   * @param fps       ตรวจกี่ครั้งต่อวินาที (สูงสุด — เครื่องช้าจะได้น้อยกว่านี้เอง)
   */
  constructor(detector, camera, onResult, { threshold = 0.5, fps = 15, onError } = {}) {
    Object.assign(this, { detector, camera, onResult, threshold, fps, onError });
    this.tracker = new Tracker();
    this.running = false;
    this.busy = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = 0;
    this.tracker.clear();
    const loop = (now) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      if (this.busy || now - this.last < 1000 / this.fps) return;
      const v = this.camera.video;
      if (v.readyState < 2 || !v.videoWidth) return;
      this.busy = true;
      this.last = now;
      this.detector.detect(v, { minScore: this.threshold })
        .then((r) => {
          if (!this.running || !r) return;
          this.onResult({ ...r, objects: this.tracker.update(r.objects) });
        })
        .catch((err) => this.onError?.(err))
        .finally(() => { this.busy = false; });
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.tracker.clear();
  }
}

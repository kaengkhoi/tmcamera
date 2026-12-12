// ============================================================
//  detector-worker.js — รันโมเดล YOLO (ONNX) แยกจากหน้าเว็บ
//  หน้าเว็บจะได้ไม่ค้างระหว่าง AI คิด (ใช้ผ่าน detector.js เท่านั้น)
// ============================================================
const ORT_VERSION = '1.31.1'; // ล็อกเวอร์ชันไว้ — เปลี่ยนแล้วต้องทดสอบใหม่
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

let ort = null;
let session = null;
let inputName = '';
let outputName = '';

self.onmessage = async ({ data: msg }) => {
  try {
    if (msg.type === 'init') await init(msg);
    else if (msg.type === 'run') await run(msg);
  } catch (err) {
    self.postMessage({
      type: 'error',
      id: msg.id,
      code: err?.code || (msg.type === 'init' ? 'model-load' : 'detect'),
      message: String(err?.message || err),
    });
  }
};

function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

async function init({ modelUrl, width, height }) {
  try {
    ort = await import(`${ORT_BASE}ort.wasm.bundle.min.mjs`);
  } catch (e) {
    throw fail('lib-missing', 'โหลดไลบรารี AI ไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วเปิดแอปใหม่');
  }
  ort.env.wasm.wasmPaths = ORT_BASE;
  ort.env.wasm.numThreads = 1; // GitHub Pages เปิดหลายเธรดไม่ได้ (ต้องตั้ง header พิเศษ)

  const bytes = await download(modelUrl);
  try {
    session = await ort.InferenceSession.create(bytes, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
  } catch (e) {
    throw fail('bad-model', `ไฟล์โมเดลเสียหรือไม่ใช่โมเดล YOLO (${e?.message || e})`);
  }
  inputName = session.inputNames[0];
  outputName = session.outputNames[0];

  // อุ่นเครื่อง: รอบแรกช้าเสมอ ทำทิ้งไว้ก่อนเปิดกล้อง + ได้รูปร่างผลลัพธ์มาตรวจ
  const t0 = performance.now();
  const out = await session.run({ [inputName]: blankInput(width, height) });
  const dims = out[outputName].dims;
  self.postMessage({ type: 'ready', dims: Array.from(dims), warmupMs: performance.now() - t0 });
}

async function download(url) {
  let res;
  try {
    res = await fetch(url, { cache: 'no-cache' }); // ถามเซิร์ฟเวอร์ทุกครั้ง → อัปโมเดลใหม่แล้วเห็นทันที
  } catch (e) {
    throw fail('network', 'ต่ออินเทอร์เน็ตไม่ได้ — โหลดโมเดลไม่สำเร็จ');
  }
  if (!res.ok) {
    throw fail(res.status === 404 ? 'not-found' : 'model-load',
      res.status === 404 ? 'ไม่พบไฟล์โมเดล (model.onnx)' : `โหลดโมเดลไม่สำเร็จ (HTTP ${res.status})`);
  }
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body?.getReader) return new Uint8Array(await res.arrayBuffer());

  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastPost = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    const now = performance.now();
    if (now - lastPost > 100) {
      lastPost = now;
      self.postMessage({ type: 'progress', loaded, total });
    }
  }
  const bytes = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    bytes.set(c, off);
    off += c.length;
  }
  return bytes;
}

function blankInput(w, h) {
  return new ort.Tensor('float32', new Float32Array(3 * w * h).fill(114 / 255), [1, 3, h, w]);
}

async function run({ id, pixels, width, height, minScore, iou, maxDet, agnostic, scores }) {
  const t0 = performance.now();
  const input = new ort.Tensor('float32', new Float32Array(pixels), [1, 3, height, width]);
  const out = (await session.run({ [inputName]: input }))[outputName];
  const ms = performance.now() - t0;
  const { dets, stride } = decode(out.data, out.dims, minScore, iou, maxDet, agnostic, scores);
  self.postMessage({ type: 'result', id, dets, stride, ms }, [dets.buffer]);
}

/**
 * ผลลัพธ์ YOLO → { dets: Float32Array [x1, y1, x2, y2, คะแนน, คลาส, (คะแนนทุกคลาส...)] ต่อวัตถุ, stride }
 * (พิกัดในภาพที่ป้อนเข้าโมเดล)
 *  - แบบปกติ  [1, 4+คลาส, N]  (cx, cy, w, h, คะแนนแต่ละคลาส) → ตัดกรอบซ้อนด้วย NMS
 *  - แบบ end2end [1, N, 6]    (x1, y1, x2, y2, คะแนน, คลาส) → ใช้ได้เลย (ไม่มีคะแนนทุกคลาส)
 *  agnostic = ตัดกรอบซ้อนข้ามชนิดด้วย (1 ตำแหน่ง = 1 กรอบ เหมาะกับของที่ไม่วางซ้อนกัน เช่น ยาเม็ด)
 *  scores   = แนบคะแนนทุกคลาสของแต่ละกรอบมาด้วย (ถ่ายนิ่งใช้เฉลี่ยข้ามรอบ)
 */
function decode(data, dims, minScore, iou, maxDet, agnostic = false, scores = false) {
  const found = [];
  if (dims.length === 3 && dims[2] === 6) {
    const n = dims[1];
    for (let i = 0; i < n; i++) {
      const o = i * 6;
      if (data[o + 4] >= minScore) found.push([data[o], data[o + 1], data[o + 2], data[o + 3], data[o + 4], data[o + 5]]);
    }
    found.sort((a, b) => b[4] - a[4]);
    return { dets: pack(found.slice(0, maxDet)), stride: 6 };
  }

  const ch = dims[1];
  const n = dims[2];
  const classes = ch - 4;
  for (let j = 0; j < n; j++) {
    let best = 0;
    let cls = 0;
    for (let c = 0; c < classes; c++) {
      const s = data[(4 + c) * n + j];
      if (s > best) {
        best = s;
        cls = c;
      }
    }
    if (best < minScore) continue;
    const cx = data[j];
    const cy = data[n + j];
    const w = data[2 * n + j];
    const h = data[3 * n + j];
    found.push([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, best, cls, j]); // j = ตำแหน่งในผลลัพธ์ (ไว้ดึงคะแนนทุกคลาส)
  }
  found.sort((a, b) => b[4] - a[4]);

  // NMS: กรอบที่ซ้อนกันมาก เก็บไว้แค่อันที่มั่นใจสุด (ปกติเทียบเฉพาะชนิดเดียวกัน, agnostic เทียบทุกชนิด)
  const kept = [];
  for (const d of found) {
    if (kept.length >= maxDet) break;
    if (kept.every((k) => (!agnostic && k[5] !== d[5]) || overlap(k, d) < iou)) kept.push(d);
  }
  if (!scores) return { dets: pack(kept), stride: 6 };
  const stride = 6 + classes;
  const outArr = new Float32Array(kept.length * stride);
  kept.forEach((d, i) => {
    for (let k = 0; k < 6; k++) outArr[i * stride + k] = d[k];
    for (let c = 0; c < classes; c++) outArr[i * stride + 6 + c] = data[(4 + c) * n + d[6]];
  });
  return { dets: outArr, stride };
}

function overlap(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter);
}

function pack(list) {
  const out = new Float32Array(list.length * 6);
  list.forEach((d, i) => out.set(d.slice(0, 6), i * 6));
  return out;
}

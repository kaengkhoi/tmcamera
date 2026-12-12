/* global tf, tmImage */
// ============================================================
//  tm-core.js — แกนหลักของแอป (ไม่ยุ่งกับหน้าตา UI)
//
//    const model = await loadModel('https://teachablemachine.withgoogle.com/models/xxxx/');
//    const cam   = new Camera(videoElement);
//    await cam.start();                       // เปิดกล้อง (กล้องหลังก่อน)
//    const live  = new LiveClassifier(model, cam, (r) => {
//      console.log(r.top.label, r.top.prob);  // ผลทาย: ชื่อคลาส + ความมั่นใจ 0–1
//    });
//    live.start();   …   live.stop(); cam.stop();
//
//  ใช้กับโมเดล Teachable Machine แบบ Image Project ที่ Export เป็น Tensorflow.js
//  ต้องโหลด tf.min.js + teachablemachine-image.min.js ไว้ก่อน (ดู index.html)
// ============================================================

export class TMError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'TMError';
    this.code = code;
    this.cause = cause;
  }
}

/** ลิงก์โมเดล → โฟลเดอร์ที่ลงท้ายด้วย /  (ตัด model.json / metadata.json ท้ายลิงก์ออกให้) */
export function normalizeModelUrl(input) {
  let u = String(input ?? '').trim();
  if (!u) return '';
  u = u.replace(/[?#].*$/, '').replace(/(model|metadata)\.json$/i, '');
  return u.endsWith('/') ? u : u + '/';
}

// ------------------------------------------------------------
//  1) โหลดโมเดล
// ------------------------------------------------------------
export async function loadModel(url) {
  const base = normalizeModelUrl(url);
  if (!base) throw new TMError('no-model', 'ยังไม่ได้ใส่ลิงก์โมเดล');
  if (typeof tf === 'undefined' || typeof tmImage === 'undefined') {
    throw new TMError('lib-missing', 'โหลดไลบรารี AI ไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วเปิดแอปใหม่');
  }

  const meta = await fetchJson(base + 'metadata.json');
  if (Array.isArray(meta.wordLabels)) {
    throw new TMError('wrong-type', 'ลิงก์นี้เป็นโมเดลเสียง (Audio Project) — แอปนี้ใช้ Image Project');
  }
  if (/pose/i.test(meta.packageName || '')) {
    throw new TMError('wrong-type', 'ลิงก์นี้เป็นโมเดลท่าทาง (Pose Project) — แอปนี้ใช้ Image Project');
  }
  if (!Array.isArray(meta.labels) || meta.labels.length === 0) {
    throw new TMError('bad-model', 'ไฟล์ metadata.json ไม่มีชื่อคลาส');
  }

  let layers;
  try {
    // no-cache = ถามเซิร์ฟเวอร์ทุกครั้งว่าไฟล์เปลี่ยนไหม (อัปโมเดลใหม่ที่ลิงก์เดิมแล้วแอปจะเห็นทันที)
    layers = await tf.loadLayersModel(base + 'model.json', { requestInit: { cache: 'no-cache' } });
  } catch (e) {
    throw new TMError('model-load', 'โหลดไฟล์โมเดลไม่สำเร็จ — ตรวจอินเทอร์เน็ตหรือลิงก์โมเดล', e);
  }
  if (layers.inputs[0].shape.length !== 4) {
    layers.dispose();
    throw new TMError('wrong-type', 'โมเดลนี้ไม่ใช่โมเดลรูปภาพ (Image Project)');
  }

  // ใช้ตัวทายของไลบรารี Teachable Machine เอง → ครอป/ย่อ/ปรับค่าสีเหมือนบนเว็บ TM ทุกอย่าง
  const tm = new tmImage.CustomMobileNet(layers, meta);
  const size = tm.getMetadata().imageSize;
  const count = layers.outputs[0].shape[1];
  const labels = Array.from({ length: count }, (_, i) => String(meta.labels[i] ?? `คลาส ${i + 1}`));

  // อุ่นเครื่อง: ครั้งแรกที่ทายจะช้า (เตรียม GPU) ทำทิ้งไว้ก่อนเปิดกล้อง
  const blank = document.createElement('canvas');
  blank.width = blank.height = size;
  await tm.predict(blank);

  return {
    url: base,
    labels,
    imageSize: size,
    backend: tf.getBackend(),
    /** ทายภาพ 1 ครั้ง — source เป็น <video>, <img>, <canvas> ก็ได้ (TM จะครอปตรงกลางเป็นจัตุรัส) */
    async predict(source, flipped = false) {
      const preds = await tm.predict(source, flipped);
      return toResult(labels, preds.map((p) => p.probability));
    },
    dispose() {
      layers.dispose();
    },
  };
}

async function fetchJson(url) {
  let res;
  try {
    res = await fetch(url, { cache: 'no-cache' });
  } catch (e) {
    throw new TMError('network', 'ต่ออินเทอร์เน็ตไม่ได้ หรือลิงก์นี้ไม่ใช่ลิงก์โมเดล', e);
  }
  if (!res.ok) {
    throw new TMError('not-found', res.status === 404
      ? 'ไม่พบโมเดลที่ลิงก์นี้ — ตรวจลิงก์อีกครั้ง'
      : `โหลดโมเดลไม่สำเร็จ (HTTP ${res.status})`);
  }
  try {
    return await res.json();
  } catch (e) {
    throw new TMError('bad-model', 'ลิงก์นี้ไม่ใช่โมเดล Teachable Machine (อ่าน metadata.json ไม่ได้)', e);
  }
}

/** { top: {label, prob, index}, items: [{label, prob}, …] } — items เรียงตามลำดับคลาสในโมเดล */
function toResult(labels, probs) {
  const items = labels.map((label, i) => ({ label, prob: probs[i] ?? 0 }));
  let best = 0;
  for (let i = 1; i < items.length; i++) if (items[i].prob > items[best].prob) best = i;
  return { top: { ...items[best], index: best }, items };
}

// ------------------------------------------------------------
//  2) กล้อง
// ------------------------------------------------------------
export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.seq = 0;
    this.facing = 'environment'; // environment = กล้องหลัง, user = กล้องหน้า
    this.isFront = false;        // กล้องหน้า → แสดงกลับด้านเหมือนกระจก
    video.muted = true;
    video.playsInline = true;    // iPhone: ไม่ให้เด้งเต็มจอ
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
  }

  get active() {
    return !!this.stream;
  }

  async start(facing = this.facing, { exact = false } = {}) {
    if (!window.isSecureContext) {
      throw new TMError('insecure', 'กล้องใช้ได้เฉพาะเว็บที่เปิดด้วย https:// เท่านั้น');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new TMError('camera-unsupported', 'เบราว์เซอร์นี้เปิดกล้องไม่ได้');
    }
    this.stop();
    const ticket = this.seq; // ถ้ามีคนสั่ง stop()/start() ใหม่ระหว่างรอ ticket จะไม่ตรง
    const video = {
      facingMode: exact ? { exact: facing } : { ideal: facing },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      resizeMode: { ideal: 'none' }, // ห้ามเบราว์เซอร์ครอป/ย่อภาพเอง (ไม่งั้นภาพแนวตั้งโดนตัดเป็นแนวนอน)
    };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    } catch (e) {
      if (ticket !== this.seq) throw new TMError('aborted', 'ยกเลิกการเปิดกล้อง');
      if (exact && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
        return this.start(facing, { exact: false }); // ไม่มีกล้องด้านที่ขอ → ใช้ตัวที่มี
      }
      throw cameraError(e);
    }
    if (ticket !== this.seq) { // ถูกยกเลิกระหว่างรอผู้ใช้กดอนุญาต → ปิดทิ้ง ไม่ให้ไฟกล้องค้าง
      stream.getTracks().forEach((t) => t.stop());
      throw new TMError('aborted', 'ยกเลิกการเปิดกล้อง');
    }
    this.stream = stream;
    this.facing = facing;
    const reported = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
    // คอมพิวเตอร์มักไม่บอกด้านกล้อง แต่เว็บแคมหันหาคนเสมอ → ถือเป็นกล้องหน้า
    this.isFront = reported ? reported === 'user'
      : facing === 'user' || !matchMedia('(pointer: coarse)').matches;

    this.video.srcObject = stream;
    await this.video.play().catch(() => {}); // บางเครื่องต้องแตะจอก่อน — หน้า UI เช็ก video.paused เอง
    if (!this.video.videoWidth) {
      await new Promise((resolve) => {
        this.video.addEventListener('loadedmetadata', resolve, { once: true });
        setTimeout(resolve, 4000);
      });
    }
    return this;
  }

  /** สลับกล้องหน้า/หลัง */
  flip() {
    return this.start(this.facing === 'user' ? 'environment' : 'user', { exact: true });
  }

  stop() {
    this.seq++; // ยกเลิก start() ที่ยังรออยู่ด้วย
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  /** จำนวนกล้องในเครื่อง (รู้ได้แน่นอนหลังผู้ใช้อนุญาตกล้องแล้ว) */
  static async count() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'videoinput').length;
    } catch {
      return 0;
    }
  }
}

function cameraError(e) {
  switch (e?.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return new TMError('camera-denied', 'ไม่ได้รับอนุญาตให้ใช้กล้อง', e);
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return new TMError('camera-not-found', 'ไม่พบกล้องในเครื่องนี้', e);
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return new TMError('camera-busy', 'กล้องถูกแอปอื่นใช้อยู่ หรือเปิดไม่ได้ชั่วคราว', e);
    default:
      return new TMError('camera-error', 'เปิดกล้องไม่สำเร็จ', e);
  }
}

// ------------------------------------------------------------
//  3) ทายต่อเนื่องจากกล้อง
// ------------------------------------------------------------
export class LiveClassifier {
  /**
   * @param model     ผลจาก loadModel()
   * @param camera    Camera ที่เปิดแล้ว
   * @param onResult  เรียกทุกครั้งที่ได้ผลใหม่ (ค่าเฉลี่ยแบบนุ่ม ๆ กันตัวเลขกระโดด)
   * @param fps       ทายกี่ครั้งต่อวินาที
   * @param smoothing 0 = ไม่เฉลี่ย, ยิ่งมากยิ่งนิ่งแต่ตอบช้าลง
   */
  constructor(model, camera, onResult, { fps = 10, smoothing = 0.5, onError } = {}) {
    Object.assign(this, { model, camera, onResult, fps, smoothing, onError });
    this.running = false;
    this.busy = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.avg = null;
    this.last = 0;
    const loop = (now) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      if (this.busy || now - this.last < 1000 / this.fps) return;
      const v = this.camera.video;
      if (v.readyState < 2 || !v.videoWidth) return;
      this.busy = true;
      this.last = now;
      this.model.predict(v, this.camera.isFront)
        .then((r) => {
          if (!this.running) return;
          const a = 1 - this.smoothing;
          const probs = r.items.map((it) => it.prob);
          this.avg = this.avg ? this.avg.map((s, i) => s + (probs[i] - s) * a) : probs;
          this.onResult(toResult(this.model.labels, this.avg));
        })
        .catch((err) => this.onError?.(err))
        .finally(() => { this.busy = false; });
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }
}

// ------------------------------------------------------------
//  4) รูปจากเครื่อง (เผื่อเครื่องที่เปิดกล้องสดไม่ได้)
// ------------------------------------------------------------
/** อ่านไฟล์รูป → { img, url }  ใช้ img ทาย, url แสดงผล (เลิกใช้แล้ว URL.revokeObjectURL(url)) */
export async function loadImageFile(file) {
  const url = URL.createObjectURL(file);
  const img = new Image(); // ไม่ใส่ลงหน้าเว็บ → ขนาดเป็นขนาดจริงของรูป
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw new TMError('bad-image', 'เปิดไฟล์รูปนี้ไม่ได้ — ลองเลือกรูปแบบ .jpg หรือ .png', e);
  }
  return { img, url };
}

/**
 * ตำแหน่งกรอบจัตุรัสตรงกลางภาพบนจอ = ส่วนที่โมเดลมองเห็นจริง
 * (TM ครอปกลางภาพเป็นจัตุรัสก่อนทาย) fit = 'cover' สำหรับวิดีโอ, 'contain' สำหรับรูป
 */
export function visibleSquare(srcW, srcH, boxW, boxH, fit = 'cover') {
  if (!srcW || !srcH || !boxW || !boxH) return null;
  const scale = fit === 'cover'
    ? Math.max(boxW / srcW, boxH / srcH)
    : Math.min(boxW / srcW, boxH / srcH);
  const side = Math.min(srcW, srcH) * scale;
  const w = Math.min(side, boxW);
  const h = Math.min(side, boxH);
  return { left: (boxW - w) / 2, top: (boxH - h) / 2, width: w, height: h };
}

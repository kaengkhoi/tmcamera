// ============================================================
//  camera.js — เปิด/ปิดกล้อง + อ่านไฟล์รูป (ไม่ยุ่งกับหน้าตา UI)
//
//    const cam = new Camera(videoElement);
//    await cam.start();     // เปิดกล้อง (กล้องหลังก่อน)
//    await cam.flip();      // สลับกล้องหน้า/หลัง
//    cam.stop();
// ============================================================

export class AppError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.cause = cause;
  }
}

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
      throw new AppError('insecure', 'กล้องใช้ได้เฉพาะเว็บที่เปิดด้วย https:// เท่านั้น');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new AppError('camera-unsupported', 'เบราว์เซอร์นี้เปิดกล้องไม่ได้');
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
      if (ticket !== this.seq) throw new AppError('aborted', 'ยกเลิกการเปิดกล้อง');
      if (exact && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
        return this.start(facing, { exact: false }); // ไม่มีกล้องด้านที่ขอ → ใช้ตัวที่มี
      }
      throw cameraError(e);
    }
    if (ticket !== this.seq) { // ถูกยกเลิกระหว่างรอผู้ใช้กดอนุญาต → ปิดทิ้ง ไม่ให้ไฟกล้องค้าง
      stream.getTracks().forEach((t) => t.stop());
      throw new AppError('aborted', 'ยกเลิกการเปิดกล้อง');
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
      return new AppError('camera-denied', 'ไม่ได้รับอนุญาตให้ใช้กล้อง', e);
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return new AppError('camera-not-found', 'ไม่พบกล้องในเครื่องนี้', e);
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return new AppError('camera-busy', 'กล้องถูกแอปอื่นใช้อยู่ หรือเปิดไม่ได้ชั่วคราว', e);
    default:
      return new AppError('camera-error', 'เปิดกล้องไม่สำเร็จ', e);
  }
}

/** อ่านไฟล์รูป → { img, url }  ใช้ img ตรวจจับ, url แสดงผล (เลิกใช้แล้ว URL.revokeObjectURL(url)) */
export async function loadImageFile(file) {
  const url = URL.createObjectURL(file);
  const img = new Image(); // ไม่ใส่ลงหน้าเว็บ → ขนาดเป็นขนาดจริงของรูป
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw new AppError('bad-image', 'เปิดไฟล์รูปนี้ไม่ได้ — ลองเลือกรูปแบบ .jpg หรือ .png', e);
  }
  return { img, url };
}

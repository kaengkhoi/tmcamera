// ============================================================
//  photos.js — รูปเครื่องวัดความดันที่แนบกับบันทึก
//  เก็บใน IndexedDB ของเครื่องนี้เท่านั้น (ไม่ส่งไปไหน) · ย่อรูปก่อนเก็บ (~100–200 KB ต่อรูป)
// ============================================================
const DB_NAME = 'pnavy'; // ชื่อเดิมของแอป — ห้ามเปลี่ยน ไม่งั้นข้อมูลที่ผู้ใช้บันทึกไว้ในเครื่องจะหาย
const STORE = 'photos';
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) {
        reject(new Error('เบราว์เซอร์นี้เก็บรูปไม่ได้'));
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('เปิดที่เก็บรูปไม่ได้'));
      req.onblocked = () => reject(new Error('ที่เก็บรูปถูกใช้อยู่ — ปิดแท็บอื่นของแอปนี้แล้วลองใหม่'));
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function run(mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('บันทึกรูปไม่สำเร็จ (ที่เก็บเต็ม?)'));
  }));
}

export const putPhoto = (id, blob) => run('readwrite', (s) => s.put(blob, id));
export const getPhoto = (id) => run('readonly', (s) => s.get(id)).then((b) => b || null, () => null);
export const deletePhoto = (id) => run('readwrite', (s) => s.delete(id)).catch(() => {});

// ลิงก์รูป (object URL) ที่สร้างไว้ — ใช้ซ้ำ ไม่ต้องอ่านจากที่เก็บทุกครั้ง
const urls = new Map();
export async function photoUrl(id) {
  if (!urls.has(id)) {
    const blob = await getPhoto(id);
    if (!blob) return null;
    urls.set(id, URL.createObjectURL(blob));
  }
  return urls.get(id);
}
export function forgetUrl(id) {
  if (urls.has(id)) URL.revokeObjectURL(urls.get(id));
  urls.delete(id);
}

/** ย่อรูปให้ด้านยาวไม่เกิน max แล้วบีบเป็น JPEG (รูปจากเครื่องหมุนตาม EXIF ให้แล้วตอนโหลด) */
export function shrink(source, { max = 1280, quality = 0.8 } = {}) {
  const w = source.naturalWidth || source.width;
  const h = source.naturalHeight || source.height;
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', quality));
}

/**
 * เวลาถ่ายรูปจาก EXIF (DateTimeOriginal) → ms หรือ null
 * ใช้เป็นเวลาที่วัดเมื่อเลือกรูปเก่าจากเครื่อง (ถ่ายใหม่ตอนนี้ = เวลาตอนนี้อยู่แล้ว)
 */
export async function photoTime(file) {
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) !== 0xffd8) return null; // ไม่ใช่ JPEG
    let i = 2;
    while (i + 10 < v.byteLength) {
      const marker = v.getUint16(i);
      if ((marker & 0xff00) !== 0xff00) break;
      const len = v.getUint16(i + 2);
      if (marker === 0xffe1 && v.getUint32(i + 4) === 0x45786966) return exifTime(v, i + 10); // "Exif"
      i += 2 + len;
    }
  } catch {
    // ไฟล์แปลก/ตัดกลาง → ไม่มีเวลา
  }
  return null;
}

function exifTime(v, tiff) {
  const little = v.getUint16(tiff) === 0x4949;
  const u16 = (o) => v.getUint16(tiff + o, little);
  const u32 = (o) => v.getUint32(tiff + o, little);
  const tag = (ifd, id) => {
    const n = u16(ifd);
    for (let k = 0; k < n; k++) if (u16(ifd + 2 + k * 12) === id) return ifd + 2 + k * 12;
    return -1;
  };
  const ifd0 = u32(4);
  const entries = [];
  const exifPtr = tag(ifd0, 0x8769);
  if (exifPtr >= 0) {
    const e = tag(u32(exifPtr + 8), 0x9003); // DateTimeOriginal
    if (e >= 0) entries.push(e);
  }
  const e0 = tag(ifd0, 0x0132); // DateTime
  if (e0 >= 0) entries.push(e0);
  for (const e of entries) {
    const off = u32(e + 8);
    let s = '';
    for (let k = 0; k < 19; k++) s += String.fromCharCode(v.getUint8(tiff + off + k));
    const m = s.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
    if (m) {
      const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
      if (Number.isFinite(t)) return t;
    }
  }
  return null;
}

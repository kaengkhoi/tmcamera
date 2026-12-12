// ============================================================
//  overlay.js — วาดกรอบ + ชื่อวัตถุทับภาพกล้อง/รูป (บน <canvas> ที่ซ้อนอยู่บนภาพ)
//  เปลี่ยนสี/ตัวอักษรได้ที่ STYLE
// ============================================================
export const STYLE = {
  // สีกรอบแต่ละชนิด (ไม่มีแดง — แดงสงวนไว้เตือนยาที่ผู้ใช้แพ้: ใส่ o.color มาเอง)
  colors: ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#65a30d', '#4f46e5', '#0d9488', '#a16207'],
  line: 3,
  radius: 10,
  font: '700 15px "Sarabun", "Noto Sans Thai", "Leelawadee UI", "Thonburi", system-ui, sans-serif',
};

export const colorFor = (cls) => STYLE.colors[cls % STYLE.colors.length];

/** ภาพขนาด srcW×srcH แสดงในกล่อง boxW×boxH แบบ object-fit (cover/contain) → ย่อ/เลื่อนเท่าไร */
export function fitTransform(srcW, srcH, boxW, boxH, fit = 'cover') {
  const s = fit === 'cover' ? Math.max(boxW / srcW, boxH / srcH) : Math.min(boxW / srcW, boxH / srcH);
  return { s, ox: (boxW - srcW * s) / 2, oy: (boxH - srcH * s) / 2 };
}

export class Overlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.shown = new Map(); // id → ตำแหน่งที่วาดอยู่ (ขยับเข้าหาตำแหน่งใหม่แบบนุ่ม ๆ)
    this.lastT = 0;
  }

  /** ให้ขนาด canvas ตรงกับที่เห็นบนจอ (คมชัดบนจอความละเอียดสูง) */
  fit() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.dpr = dpr;
    return { w, h };
  }

  clear() {
    this.shown.clear();
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * @param objects  [{ id?, cls, label, score, x, y, w, h, color? }] พิกัดในภาพต้นฉบับ (color = บังคับสีกรอบ)
   * @param view     { srcW, srcH, fit: 'cover'|'contain', mirrored }
   * @param animate  true = กรอบเลื่อนนุ่ม ๆ (ใช้กับกล้อง), false = วาดตรงตำแหน่ง (ใช้กับรูป)
   */
  draw(objects, { srcW, srcH, fit = 'cover', mirrored = false }, animate = true) {
    const { w: W, h: H } = this.fit();
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!srcW || !srcH) return;

    const now = performance.now();
    const k = animate ? 1 - Math.exp(-(now - (this.lastT || now)) / 70) : 1;
    this.lastT = now;
    const { s, ox, oy } = fitTransform(srcW, srcH, W, H, fit);
    const alive = new Set();

    // วาดตัวที่มั่นใจน้อยก่อน → ตัวมั่นใจมากอยู่บนสุด
    for (const o of [...objects].sort((a, b) => a.score - b.score)) {
      let x = ox + o.x * s;
      const y = oy + o.y * s;
      const w = o.w * s;
      const h = o.h * s;
      if (mirrored) x = W - x - w;

      let box = { x, y, w, h };
      if (o.id != null) {
        alive.add(o.id);
        const prev = this.shown.get(o.id);
        if (prev && k < 1) {
          box = {
            x: prev.x + (x - prev.x) * k,
            y: prev.y + (y - prev.y) * k,
            w: prev.w + (w - prev.w) * k,
            h: prev.h + (h - prev.h) * k,
          };
        }
        this.shown.set(o.id, box);
      }
      this.drawBox(box, o, o.color || colorFor(o.cls), W, H);
    }
    for (const id of this.shown.keys()) if (!alive.has(id)) this.shown.delete(id);
  }

  drawBox({ x, y, w, h }, o, color, W, H) {
    const ctx = this.ctx;
    ctx.lineWidth = STYLE.line;
    ctx.strokeStyle = color;
    ctx.globalAlpha = o.fresh === false ? 0.6 : 1;
    roundRect(ctx, x, y, w, h, STYLE.radius);
    ctx.stroke();

    const text = `${o.label} ${Math.round(o.score * 100)}%`;
    ctx.font = STYLE.font;
    const tw = ctx.measureText(text).width;
    const lh = 24;
    const lw = tw + 16;
    let lx = Math.min(Math.max(x, 0), Math.max(0, W - lw));
    let ly = y - lh - 4;
    if (ly < 0) ly = Math.min(y + 4, H - lh); // ชิดขอบบน → เอาป้ายเข้าไปในกรอบ
    lx = Math.max(0, lx);
    ctx.fillStyle = color;
    roundRect(ctx, lx, ly, lw, lh, 8);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, lx + 8, ly + lh / 2 + 1);
    ctx.globalAlpha = 1;
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  else ctx.rect(x, y, w, h);
}

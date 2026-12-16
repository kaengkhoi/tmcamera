// ============================================================
//  bpparse.js — ตัวเลขที่ AI เห็นในรูปทีละหลัก → ค่าความดันตัวบน / ตัวล่าง / ชีพจร
//  ไม่มีโค้ดหน้าจอ → ทดสอบด้วย node ได้ (_dev/test_bpparse.mjs)
//
//  1) หามุมเอียงของบรรทัด (ภาพถ่ายเอียง) แล้วหมุนกลับก่อน → ลำดับบน/ล่าง ซ้าย/ขวา ไม่สลับ
//  2) รวมหลักที่อยู่แถวเดียวกัน สูงพอ ๆ กัน และชิดกัน เป็นตัวเลข 1 จำนวน
//     ช่องว่างกว้างผิดปกติ (เช่น 13/6, 132/85) = คนละจำนวน
//  3) เลือกคู่ตัวบน-ตัวล่าง: ค่าอยู่ในช่วงที่เป็นไปได้ · ตัวบนมากกว่าตัวล่าง · ตัวบนมาก่อน (อยู่บน/ซ้าย)
//     ชอบตัวใหญ่ (จอเครื่องวัด: 2 แถวบนตัวใหญ่สุด) และคู่ที่ติดกัน (ใบพิมพ์: บรรทัดติดกัน)
//  4) ชีพจร = จำนวนหลังตัวล่างที่ตัวใหญ่สุด (เสมอกันเอาตัวที่มาก่อน) · มีเลข MAP ตรงกับคู่ไหน = คู่นั้น
// ============================================================

export const RANGE = { sys: [60, 260], dia: [30, 160], pul: [30, 220] };

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/** หลักในพิกัดที่หมุนกลับ −theta: cx, cy = จุดกลาง · w, h = ขนาดจริงของตัวเลข (ไม่ใช่กรอบที่ขยายเพราะเอียง) */
function rotated(d, theta) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const x = d.x + d.w / 2;
  const y = d.y + d.h / 2;
  let w = d.w;
  let h = d.h;
  const det = c * c - s * s;
  if (Math.abs(theta) > 0.02 && det > 0.3) {
    const as = Math.abs(s);
    w = Math.max(d.w * 0.25, (c * d.w - as * d.h) / det);
    h = Math.max(d.h * 0.5, (c * d.h - as * d.w) / det);
  }
  return { ...d, cx: x * c + y * s, cy: -x * s + y * c, rw: w, rh: h };
}

function makeNumber(ds) {
  const x1 = Math.min(...ds.map((d) => d.x));
  const y1 = Math.min(...ds.map((d) => d.y));
  const x2 = Math.max(...ds.map((d) => d.x + d.w));
  const y2 = Math.max(...ds.map((d) => d.y + d.h));
  const text = ds.map((d) => d.cls).join('');
  return {
    text,
    value: Number(text),
    n: ds.length,
    digits: ds,
    x: x1, y: y1, w: x2 - x1, h: y2 - y1,          // กรอบในภาพ (ใช้วาด)
    cx: ds.reduce((s, d) => s + d.cx, 0) / ds.length, // จุดกลางในพิกัดที่หมุนกลับ (ใช้เรียงลำดับ)
    cy: ds.reduce((s, d) => s + d.cy, 0) / ds.length,
    dh: median(ds.map((d) => d.rh)),                // ความสูงตัวเลข
    score: ds.reduce((s, d) => s + d.score, 0) / ds.length,
  };
}

/** ระยะว่างระหว่างหลัก a (ซ้าย) กับ b (ขวา) */
const edgeGap = (a, b) => (b.cx - b.rw / 2) - (a.cx + a.rw / 2);

// เลขที่ไม่มีขีดด้านซ้าย (1 3 7) ของจอ 7 ขีดตัวเอียง ขอบซ้ายห่างจากหลักก่อนหน้ามาก → ไม่ใช้กฎช่องว่างกับเลขพวกนี้
const NO_LEFT_EDGE = new Set([1, 3, 7]);

function group(items) {
  const sorted = [...items].sort((a, b) => a.cx - b.cx);
  const groups = [];
  for (const d of sorted) {
    let best = null;
    let bestDx = Infinity;
    for (const g of groups) {
      const last = g[g.length - 1];
      const hMax = Math.max(last.rh, d.rh);
      const hMin = Math.min(last.rh, d.rh);
      if (hMax / hMin > 1.4) continue;                                        // ขนาดต่างกัน = คนละจำนวน
      const overlap = Math.min(last.cy + last.rh / 2, d.cy + d.rh / 2) - Math.max(last.cy - last.rh / 2, d.cy - d.rh / 2);
      if (overlap < 0.55 * hMin) continue;                                     // คนละแถว
      const dx = d.cx - last.cx;
      if (dx < 0.2 * hMin || dx > 1.25 * hMax) continue;                      // ซ้อนกัน หรือห่างเกินไป
      if (!NO_LEFT_EDGE.has(d.cls) && edgeGap(last, d) > 0.38 * hMax) continue; // มีอะไรคั่น เช่น / : -
      if (dx < bestDx) {
        best = g;
        bestDx = dx;
      }
    }
    if (best) best.push(d);
    else groups.push([d]);
  }
  return groups;
}

/**
 * จำนวนที่ยาวเกิน 3 หลัก → แยกตรงช่องที่ห่างผิดปกติ (ปีอย่าง 2569 ช่องเท่ากัน ไม่แยก)
 * 5–6 หลัก เช่น "139/73" ที่ขีดทับบาง ๆ จนช่องไม่กว้าง → แยกตรงช่องกว้างสุด เฉพาะเมื่อได้คู่ความดันที่เป็นไปได้
 */
function splitLong(ds) {
  if (ds.length <= 3) return [ds];
  const gaps = ds.slice(1).map((d, i) => d.cx - ds[i].cx);
  const typical = median(gaps);
  let at = -1;
  gaps.forEach((g, i) => {
    if (g > typical * 1.3 && (at < 0 || g > gaps[at])) at = i;
  });
  if (at < 0 && (ds.length === 5 || ds.length === 6)) {
    const i = gaps.indexOf(Math.max(...gaps));
    const a = ds.slice(0, i + 1);
    const b = ds.slice(i + 1);
    const sys = Number(a.map((d) => d.cls).join(''));
    const dia = Number(b.map((d) => d.cls).join(''));
    if (a.length >= 2 && a.length <= 3 && b.length >= 2 && b.length <= 3 && a[0].cls !== 0 && b[0].cls !== 0
      && within(sys, RANGE.sys) && dia >= 40 && dia <= RANGE.dia[1] && sys - dia >= 15 && sys - dia <= 120) at = i;
  }
  if (at < 0) return [ds];
  return [...splitLong(ds.slice(0, at + 1)), ...splitLong(ds.slice(at + 1))];
}

/** มุมเอียงของบรรทัด (เรเดียน): แต่ละหลักกับหลักถัดไปทางขวาที่ใกล้สุด (ขนาดพอ ๆ กัน) → ค่ากลาง */
function lineAngle(items) {
  const angles = [];
  for (const a of items) {
    let best = null;
    let bestD = Infinity;
    for (const b of items) {
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      if (b === a || dx <= 0 || Math.abs(dy) > dx) continue; // ทางขวา ไม่เกิน 45°
      const hMax = Math.max(a.rh, b.rh);
      if (hMax / Math.min(a.rh, b.rh) > 1.4) continue;
      const dist = Math.hypot(dx, dy);
      if (dist <= 1.3 * hMax && dist < bestD) {
        best = b;
        bestD = dist;
      }
    }
    if (best) angles.push(Math.atan2(best.cy - a.cy, best.cx - a.cx));
  }
  return angles.length >= 2 ? median(angles) : 0;
}

/** หลักทีละตัว [{ cls, score, x, y, w, h }] → จำนวน [{ text, value, n, x, y, w, h, cx, cy, dh, score }] */
export function groupNumbers(digits) {
  const theta = lineAngle(digits.map((d) => rotated(d, 0)));
  // เอียง 3–40 องศา → หมุนกลับก่อนจัดกลุ่ม
  const items = digits.map((d) => rotated(d, Math.abs(theta) > 0.05 && Math.abs(theta) < 0.7 ? theta : 0));
  const groups = group(items);
  return groups.flatMap(splitLong).map(makeNumber);
}

/** a มาก่อน b ตามลำดับการอ่าน (บน → ล่าง, แถวเดียวกัน ซ้าย → ขวา) */
function before(a, b) {
  const tol = 0.5 * Math.min(a.dh, b.dh);
  return Math.abs(a.cy - b.cy) < tol ? a.cx < b.cx : a.cy < b.cy;
}

const within = (v, [lo, hi]) => v >= lo && v <= hi;

/** จำนวนทั้งหมดในรูป → { sys, dia, pul, picked: { sys, dia, pul } (จำนวนที่เลือก), score } หรือ null */
export function pickReading(numbers) {
  const cands = numbers.filter((c) => c.n >= 2 && c.n <= 3 && c.text[0] !== '0');
  if (cands.length < 2) return null;
  const hMax = Math.max(...cands.map((c) => c.dh));
  let best = null;
  for (const S of cands) {
    if (!within(S.value, RANGE.sys)) continue;
    for (const D of cands) {
      if (D === S || !within(D.value, RANGE.dia) || S.value - D.value < 10 || !before(S, D)) continue;
      const ratio = Math.min(S.dh, D.dh) / Math.max(S.dh, D.dh);
      if (ratio < 0.5 || Math.abs(D.cy - S.cy) > 4 * S.dh) continue;
      const between = cands.some((C) => C !== S && C !== D && before(S, C) && before(C, D)
        && C.dh >= 0.6 * Math.min(S.dh, D.dh));
      let score = (S.dh + D.dh) / (2 * hMax) + 0.5 * ratio + (between ? 0 : 0.4) + 0.3 * ((S.score + D.score) / 2);
      // ชีพจร: หลังตัวล่าง ตัวใหญ่สุด (ใบพิมพ์ตัวเท่ากัน → บรรทัดถัดไป)
      let P = null;
      let pScore = -Infinity;
      const after = cands.filter((C) => C !== S && C !== D && within(C.value, RANGE.pul) && before(D, C)
        && C.dh >= 0.25 * S.dh && C.cy - D.cy <= 4 * S.dh)
        .sort((a, b) => (before(a, b) ? -1 : 1));
      after.forEach((C, rank) => {
        const s = C.dh / S.dh - 0.05 * rank;
        if (s > pScore) {
          P = C;
          pScore = s;
        }
      });
      if (P) score += 0.25 * Math.min(1, P.dh / S.dh) + 0.1;
      // ใบพิมพ์บางแบบมี MAP = (ตัวบน + 2 × ตัวล่าง) / 3 → มีเลขนี้ในรูป = คู่นี้ถูกแน่
      const map = (S.value + 2 * D.value) / 3;
      if (cands.some((C) => C !== S && C !== D && C !== P && Math.abs(C.value - map) <= 1)) score += 0.3;
      if (!best || score > best.score) best = { S, D, P, score };
    }
  }
  if (!best) return null;
  return {
    sys: best.S.value,
    dia: best.D.value,
    pul: best.P ? best.P.value : null,
    picked: { sys: best.S, dia: best.D, pul: best.P },
    score: best.score,
  };
}

/** ผลตรวจจับ (หลักทีละตัว) → ค่าความดัน หรือ null */
export function parseReading(objects, { minScore = 0.3 } = {}) {
  const digits = objects.filter((o) => o.score >= minScore && o.cls >= 0 && o.cls <= 9 && o.w > 0 && o.h > 0);
  const numbers = groupNumbers(digits);
  const r = pickReading(numbers);
  return r ? { ...r, numbers } : null;
}

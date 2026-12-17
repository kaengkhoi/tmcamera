// ============================================================
//  bpparse.js — สิ่งที่ AI เห็นในรูป (เลขทีละหลัก + ป้าย SYS/DIA/PUL/MAP) → ความดันตัวบน / ตัวล่าง / ชีพจร
//  ไม่มีโค้ดหน้าจอ → ทดสอบด้วย node ได้ (_dev/test_bpparse.mjs)
//
//  1) หามุมเอียงของบรรทัด (ภาพถ่ายเอียง) แล้วหมุนกลับก่อน → ลำดับบน/ล่าง ซ้าย/ขวา ไม่สลับ
//  2) รวมหลักที่อยู่แถวเดียวกัน สูงพอ ๆ กัน และชิดกัน เป็นตัวเลข 1 จำนวน
//     ช่องว่างกว้างผิดปกติ (เช่น 13/6, 132/85) = คนละจำนวน
//     เลข 3 หลักขึ้นต้นด้วย 7 หรือ 4 เป็นความดัน/ชีพจรไม่ได้ = หลักร้อยคือ 1 ที่ AI อ่านผิด (เห็นขีดจาง ๆ ด้านบน) → แก้เป็น 1
//  3) ป้ายบนจอ/ใบพิมพ์ (SYS, DIA, PR/PUL/PULSE, MAP และคำไทย) → จับคู่กับตัวเลขที่ป้ายนั้นกำกับ
//     ลองทุกแบบ (ป้ายอยู่ซ้าย/ขวา/บน/ล่างของตัวเลข) เอาแบบที่จับคู่ได้มากและชิดที่สุด (ป้ายที่ AI ไม่มั่นใจนับน้อยลง)
//     เลขที่มีป้าย MAP (ความดันเฉลี่ย) ไม่ใช่ตัวบน/ตัวล่าง/ชีพจร — เครื่องที่แสดง SYS MAP DIA PR จะไม่อ่านผิดแถว
//     AI อ่านป้ายผิดชนิดได้ (ป้ายเล็ก): ป้ายชนิดเดียวกัน 2 อัน → เลือกตัวที่ค่ารวมสมจริงกว่า · ป้ายที่ขัดกันเองตัดออก
//     · ป้าย MAP ที่ไม่อยู่ระหว่างตัวล่างกับตัวบน → ไม่ใช้ป้าย MAP แล้วเลือกใหม่
//  4) เลือกตัวบน-ตัวล่าง-ชีพจร: ตรงป้ายได้คะแนนมาก · ไม่มีป้ายใช้ตำแหน่ง/ขนาด/ค่า
//     ค่าอยู่ในช่วงที่เป็นไปได้ · ตัวบนมากกว่าตัวล่าง · ตัวบนมาก่อน (อยู่บน/ซ้าย) · ชอบตัวใหญ่ และคู่ที่ติดกัน
//     เลขระหว่างตัวบนกับตัวล่างที่ค่าอยู่ช่วง MAP (ตัวล่าง + ¼–½ ของส่วนต่าง) = MAP ไม่ใช่ตัวคั่น
//     ชีพจร = จำนวนหลังตัวล่างที่ตัวใหญ่สุด (เสมอกันเอาตัวที่มาก่อน, ค่าแบบ MAP ได้คะแนนน้อยลง)
// ============================================================

export const RANGE = { sys: [60, 260], dia: [30, 160], pul: [30, 220] };

// ป้ายจากโมเดล: ชื่อคลาส SYS DIA PUL MAP (คลาส 10–13 ของ model-bp)
const TAG_NAMES = { SYS: 'sys', DIA: 'dia', PUL: 'pul', MAP: 'map' };
const TAG_BY_CLASS = ['sys', 'dia', 'pul', 'map'];

/** ชนิดป้ายของกรอบ (null = เป็นตัวเลข หรือไม่ใช่ป้าย) */
function tagRole(o) {
  if (typeof o.label === 'string' && /^\d$/.test(o.label)) return null;
  if (typeof o.label === 'string' && TAG_NAMES[o.label.toUpperCase()]) return TAG_NAMES[o.label.toUpperCase()];
  return o.cls >= 10 && o.cls < 10 + TAG_BY_CLASS.length ? TAG_BY_CLASS[o.cls - 10] : null;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/** กรอบในพิกัดที่หมุนกลับ −theta: cx, cy = จุดกลาง · rw, rh = ขนาดจริง (ไม่ใช่กรอบที่ขยายเพราะเอียง) */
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
    l: Math.min(...ds.map((d) => d.cx - d.rw / 2)), // ขอบในพิกัดที่หมุนกลับ (ใช้จับคู่ป้าย)
    r: Math.max(...ds.map((d) => d.cx + d.rw / 2)),
    t: Math.min(...ds.map((d) => d.cy - d.rh / 2)),
    b: Math.max(...ds.map((d) => d.cy + d.rh / 2)),
    score: ds.reduce((s, d) => s + d.score, 0) / ds.length,
  };
}

/** ระยะว่างระหว่างหลัก a (ซ้าย) กับ b (ขวา) */
const edgeGap = (a, b) => (b.cx - b.rw / 2) - (a.cx + a.rw / 2);

// เลขที่ไม่มีขีดด้านซ้าย (1 3 7) ของจอ 7 ขีดตัวเอียง ขอบซ้ายห่างจากหลักก่อนหน้ามาก → ไม่ใช้กฎช่องว่างกับเลขพวกนี้
const NO_LEFT_EDGE = new Set([1, 3, 7]);

function group(items, theta = 0) {
  // รูปเอียงมาก: ขนาดกรอบหลังหมุนกลับคลาดเคลื่อน (เลข 7 ขีดตัวเอียง) → ยอมให้ขนาด/ช่องว่างต่างกันมากขึ้น
  const tilted = Math.abs(theta) > 0.15;
  const maxRatio = tilted ? 1.5 : 1.4;
  const maxGap = tilted ? 0.5 : 0.38;
  const sorted = [...items].sort((a, b) => a.cx - b.cx);
  const groups = [];
  for (const d of sorted) {
    let best = null;
    let bestDx = Infinity;
    for (const g of groups) {
      const last = g[g.length - 1];
      const hMax = Math.max(last.rh, d.rh);
      const hMin = Math.min(last.rh, d.rh);
      if (hMax / hMin > maxRatio) continue;                                   // ขนาดต่างกัน = คนละจำนวน
      const overlap = Math.min(last.cy + last.rh / 2, d.cy + d.rh / 2) - Math.max(last.cy - last.rh / 2, d.cy - d.rh / 2);
      if (overlap < 0.55 * hMin) continue;                                     // คนละแถว
      const dx = d.cx - last.cx;
      // ซ้อนกัน หรือห่างเกินไป (เลข 1 ของจอ 7 ขีดอยู่ชิดขวาของช่อง จุดกลางจึงห่างจากหลักก่อนหน้ามากกว่าเลขอื่น)
      if (dx < 0.2 * hMin || dx > (d.cls === 1 ? 1.45 : 1.25) * hMax) continue;
      if (!NO_LEFT_EDGE.has(d.cls) && edgeGap(last, d) > maxGap * hMax) continue; // มีอะไรคั่น เช่น / : -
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

/** มุมที่ใช้หมุนกลับ: เอียง 3–40 องศาเท่านั้น */
function deskewAngle(digits) {
  const theta = lineAngle(digits.map((d) => rotated(d, 0)));
  return Math.abs(theta) > 0.05 && Math.abs(theta) < 0.7 ? theta : 0;
}

function numbersAt(digits, theta) {
  const groups = group(digits.map((d) => rotated(d, theta)), theta);
  return groups.flatMap(splitLong).map(makeNumber);
}

/** หลักทีละตัว [{ cls, score, x, y, w, h }] → จำนวน [{ text, value, n, x, y, w, h, cx, cy, dh, score }] */
export function groupNumbers(digits) {
  return numbersAt(digits, deskewAngle(digits));
}

/**
 * เลข 3 หลักที่ขึ้นต้นด้วย 7 หรือ 4 (700+, 400+) เป็นค่าความดัน/ชีพจรไม่ได้
 * จอ 7 ขีด: เลข 1 ที่มีขีดบนจาง ๆ / ขีดซ้ายจาง ๆ ถูกอ่านเป็น 7 / 4 → แก้หลักร้อยเป็น 1 (ทำเครื่องหมาย fixed ไว้)
 */
function fixLeading(N) {
  if (N.n !== 3 || (N.text[0] !== '7' && N.text[0] !== '4')) return N;
  const text = `1${N.text.slice(1)}`;
  return { ...N, text, value: Number(text), fixed: true };
}

// ---------------------------------------------------------------- ป้าย → ตัวเลข

/** ต้นทุนที่ป้าย T กำกับตัวเลข N แบบ rel (Infinity = เป็นไปไม่ได้) — หน่วย = ความสูงตัวเลข */
function relCost(T, N, rel) {
  const h = N.dh;
  if (T.h > 2 * h) return Infinity; // ป้ายตัวใหญ่กว่าเลขมาก = ไม่ใช่ป้ายของเลขนี้ (คำไทยมีสระบน-ล่าง สูงกว่าเลขได้)
  if (rel === 'left' || rel === 'right') {
    const gap = rel === 'left' ? N.l - T.r : T.l - N.r;
    if (gap < -0.3 * h || gap > 10 * h) return Infinity;
    if (T.cy < N.t - 0.3 * h || T.cy > N.b + 0.1 * h) return Infinity;      // คนละแถว
    return 0.25 * Math.max(0, gap) / h + 0.3 * Math.abs(T.cy - (N.t + N.b) / 2) / h;
  }
  const gap = rel === 'above' ? N.t - T.b : T.t - N.b;
  if (gap < -0.3 * h || gap > 1.5 * h) return Infinity;
  const off = Math.max(0, N.l - T.cx, T.cx - N.r);                         // ป้ายต้องอยู่ในแนวตัวเลข
  if (off > 0.6 * h) return Infinity;
  return Math.max(0, gap) / h + off / h;
}

/** ค่าที่ป้ายบอกขัดกันเอง (ตัวบน ≤ ตัวล่าง, MAP ไม่อยู่ระหว่าง, ค่านอกช่วง) → จำนวนข้อที่ผิด */
function roleProblems(byRole, drop = false) {
  const g = (r) => byRole.get(r);
  const bad = [];
  if (g('pul') && !within(g('pul').value, RANGE.pul)) bad.push(['pul']);
  if (g('sys') && !within(g('sys').value, RANGE.sys)) bad.push(['sys']);
  if (g('dia') && !within(g('dia').value, RANGE.dia)) bad.push(['dia']);
  if (g('sys') && g('dia') && g('sys').value - g('dia').value < 10) bad.push(['sys', 'dia']);
  if (g('map') && (g('sys') && g('dia') ? mapFit(g('map'), g('sys'), g('dia')) === 0
    : (g('sys') && g('map').value >= g('sys').value) || (g('dia') && g('map').value <= g('dia').value))) bad.push(['map']);
  if (drop) bad.flat().forEach((r) => byRole.delete(r));
  return bad.length;
}

/** ค่าตามป้ายดูไม่สมจริงแค่ไหน — ใช้เลือกเมื่อป้ายชนิดเดียวกันมี 2 อัน (AI อ่านป้าย MAP เป็น DIA ฯลฯ) */
function implausible(byRole, cands) {
  const s = byRole.get('sys');
  const d = byRole.get('dia');
  let bad = roleProblems(byRole) + (s && d && s.value - d.value < 20 ? 0.5 : 0); // ตัวบน-ตัวล่างห่างไม่ถึง 20 พบน้อย
  // ตัวเลขใหญ่ที่เหลือต้องเป็น MAP หรือชีพจรได้ · เป็นไม่ได้ทั้งคู่ = น่าจะเลือกตัวล่างผิดตัว
  if (s && d) {
    const used = new Set(byRole.values());
    const big = 0.6 * Math.max(s.dh, d.dh);
    let odd = cands.filter((C) => !used.has(C) && C.dh >= big && mapFit(C, s, d) === 0);
    if (!byRole.get('pul')) odd = odd.filter((C) => !within(C.value, RANGE.pul)).concat(odd.filter((C) => within(C.value, RANGE.pul)).slice(1));
    bad += 0.25 * odd.length;
  }
  return bad;
}

// ป้ายส่วนใหญ่อยู่หน้า (ซ้าย) หรือบนตัวเลข · หลังตัวเลขมักเป็นหน่วย → ต้นทุนเพิ่มเล็กน้อย
const RELS = ['left', 'right', 'above', 'below'];
const REL_PRIOR = { left: 0, above: 0.05, right: 0.15, below: 0.2 };
const W_COST = 0.5; // ป้ายที่อยู่ห่างตัวเลข (ต้นทุนสูง) นับเป็นหลักฐานน้อยลง
const P_DROP = 0.3; // ป้ายที่ขัดกับป้ายอื่นจนต้องตัดออก

/**
 * ป้ายทุกอันในรูป → Map(ตัวเลข → 'sys' | 'dia' | 'pul' | 'map')
 * เครื่องหนึ่งวางป้ายแบบเดียวกันทั้งจอ → ลองทีละแบบ (ซ้าย/ขวา/บน/ล่าง) จับคู่จากคู่ที่ใกล้สุดก่อน
 * ป้าย 1 อัน = 1 ตัวเลข · ตัวเลข 1 จำนวนรับป้ายได้ชนิดเดียว (ป้ายบนจอ + ป้ายข้างจอของแถวเดียวกันได้)
 */
function assignTags(tags, numbers) {
  const cands = numbers.filter((c) => c.n >= 2 && c.n <= 3 && c.text[0] !== '0');
  let best = null;
  for (const rel of RELS) {
    const pairs = [];
    for (const T of tags) {
      for (const N of cands) {
        // ป้ายที่ AI ไม่ค่อยมั่นใจ (อาจอ่านชนิดป้ายผิด) → ต้นทุนเพิ่ม
        const c = relCost(T, N, rel) + REL_PRIOR[rel] + 0.5 * (1 - (T.score ?? 1));
        if (c < Infinity) pairs.push({ T, N, c });
      }
    }
    pairs.sort((a, b) => a.c - b.c);
    const done = new Set();
    const roleOfNum = new Map();
    const numOfRole = new Map();
    const used = []; // คู่ป้าย-ตัวเลขที่จับได้
    const alts = []; // ป้ายชนิดเดียวกันอีกอันชี้ตัวเลขอื่น
    for (const pr of pairs) {
      const { T, N } = pr;
      if (done.has(T)) continue;
      const r0 = roleOfNum.get(N);
      const n0 = numOfRole.get(T.role);
      if (n0 && n0 !== N && !r0) alts.push(pr);
      if ((r0 && r0 !== T.role) || (n0 && n0 !== N)) continue;
      done.add(T);
      used.push(pr);
      roleOfNum.set(N, T.role);
      numOfRole.set(T.role, N);
    }
    if (!done.size) continue;
    // ป้ายซ้ำชนิด: เลือกตัวเลขที่ทำให้ค่ารวมสมจริงกว่า (เท่ากัน = คู่ที่ชิดกว่า)
    let pick = numOfRole;
    for (const { T, N } of alts) {
      if (roleOfNum.get(N)) continue;
      const alt = new Map(numOfRole).set(T.role, N);
      if (implausible(alt, cands) < implausible(pick, cands)) pick = alt;
    }
    // AI สลับป้าย MAP กับชีพจรบ่อย (ป้ายเล็ก): "MAP" ที่ค่าไม่ใช่แบบ MAP แต่ "ชีพจร" เป็นแบบ MAP → สลับกัน
    const [ps, pd, pm, pp] = ['sys', 'dia', 'map', 'pul'].map((r) => pick.get(r));
    if (ps && pd && pm && pp && mapFit(pm, ps, pd) === 0 && mapFit(pp, ps, pd) > 0) pick = new Map(pick).set('map', pp).set('pul', pm);
    // คะแนนของแบบนี้: ป้ายที่จับคู่ได้ (ชิดมาก = ได้มาก) · ป้ายที่ขัดกันเองตัดออก ไม่ทิ้งทั้งแบบ (AI อ่านป้ายผิด 1 อัน)
    const kept = new Map(pick);
    roleProblems(kept, true);
    let score = -P_DROP * (pick.size - kept.size);
    const counted = new Set();
    for (const { T, N, c } of [...used, ...alts]) {
      if (counted.has(T) || kept.get(T.role) !== N) continue;
      counted.add(T);
      score += 1 - W_COST * c;
    }
    if (!best || score > best.score) best = { score, numOfRole: kept };
  }
  const out = new Map();
  if (!best) return out;
  for (const [role, N] of best.numOfRole) out.set(N, role);
  return out;
}

// ---------------------------------------------------------------- เลือกค่า

/** a มาก่อน b ตามลำดับการอ่าน (บน → ล่าง, แถวเดียวกัน ซ้าย → ขวา) */
function before(a, b) {
  const tol = 0.5 * Math.min(a.dh, b.dh);
  return Math.abs(a.cy - b.cy) < tol ? a.cx < b.cx : a.cy < b.cy;
}

const within = (v, [lo, hi]) => v >= lo && v <= hi;

/** เลข M ดูเป็น MAP ของคู่ S/D แค่ไหน (0–1): MAP ≈ ตัวล่าง + 0.3–0.45 ของส่วนต่าง */
function mapFit(M, S, D) {
  const f = (M.value - D.value) / (S.value - D.value);
  return f < 0.2 || f > 0.6 ? 0 : Math.max(0, 1 - Math.abs(f - 0.38) / 0.2);
}

/**
 * จำนวนทั้งหมดในรูป (+ ป้ายที่จับคู่แล้ว) → { sys, dia, pul, picked: { sys, dia, pul }, tagged, score } หรือ null
 * tags = Map(ตัวเลข → 'sys' | 'dia' | 'pul' | 'map') จาก assignTags (ไม่มีก็ได้)
 */
export function pickReading(numbers, tags = new Map()) {
  const cands = numbers.filter((c) => c.n >= 2 && c.n <= 3 && c.text[0] !== '0' && tags.get(c) !== 'map');
  if (cands.length < 2) return null;
  const hMax = Math.max(...cands.map((c) => c.dh));
  // เลขที่มีป้ายเป็นได้แค่ค่าตามป้าย · ไม่มีป้ายเป็นอะไรก็ได้
  const can = (N, role) => !tags.get(N) || tags.get(N) === role;
  const tagScore = (N, role) => {
    if (tags.get(N) === role) return 0.8;
    return N.fixed ? -0.3 : 0; // หลักร้อยที่แก้จาก 7/4 เป็น 1 โดยไม่มีป้ายยืนยัน → เชื่อน้อยลง
  };
  const taggedPul = cands.find((c) => tags.get(c) === 'pul' && within(c.value, RANGE.pul));
  let best = null;
  for (const S of cands) {
    if (!within(S.value, RANGE.sys) || !can(S, 'sys')) continue;
    for (const D of cands) {
      if (D === S || !within(D.value, RANGE.dia) || S.value - D.value < 10 || !can(D, 'dia')) continue;
      const both = tags.get(S) === 'sys' && tags.get(D) === 'dia';
      const ratio = Math.min(S.dh, D.dh) / Math.max(S.dh, D.dh);
      // คนละบรรทัด: ตัวล่างควรอยู่แนวเดียวกับตัวบน (คอลัมน์ค่า) · เลขที่อยู่นอกแนว (เช่น ป้ายที่ AI อ่านเป็นตัวเลข) ไม่นับเป็นตัวคั่น
      const hMin = Math.min(S.dh, D.dh);
      const rows = Math.abs(D.cy - S.cy) >= 0.5 * hMin;
      const colL = Math.min(S.l, D.l) - 0.3 * hMin;
      const colR = Math.max(S.r, D.r) + 0.3 * hMin;
      const offCol = rows && Math.min(S.r, D.r) - Math.max(S.l, D.l) < -0.5 * hMin;
      // ตัวคั่นระหว่างตัวบนกับตัวล่าง: มีตัวเดียวและค่าแบบ MAP = เครื่องเรียง SYS MAP DIA (หรือตาราง SYS MAP / DIA PR) → ไม่นับเป็นตัวคั่น
      const betweenAll = cands.filter((C) => C !== S && C !== D && before(S, C) && before(C, D) && C.dh >= 0.6 * hMin);
      const between = rows ? betweenAll.filter((C) => C.r > colL && C.l < colR) : betweenAll;
      const single = betweenAll.length === 1 ? betweenAll[0] : between.length === 1 ? between[0] : null;
      let midMap = single && !tags.get(single) ? mapFit(single, S, D) : 0;
      if (!both && (!before(S, D) || ratio < 0.5 || Math.abs(D.cy - S.cy) > (midMap ? 7 : 4) * S.dh)) continue;
      // ชีพจร: มีป้าย = ตัวนั้น · ไม่มี = หลังตัวล่าง ตัวใหญ่สุด (ใบพิมพ์ตัวเท่ากัน → บรรทัดถัดไป) ค่าแบบ MAP ได้คะแนนน้อยลง
      let P = taggedPul && taggedPul !== S && taggedPul !== D ? taggedPul : null;
      if (!P) {
        let pScore = -Infinity;
        cands.filter((C) => C !== S && C !== D && !tags.get(C) && within(C.value, RANGE.pul) && before(D, C)
          && C.dh >= 0.25 * S.dh && C.cy - D.cy <= (both ? 9 : 6) * S.dh)
          .sort((a, b) => (before(a, b) ? -1 : 1))
          .forEach((C, rank) => {
            const formula = Math.abs(C.value - (S.value + 2 * D.value) / 3) <= 1.2 ? 0.3 : 0; // ตรงสูตร MAP พอดี
            const s = C.dh / S.dh - 0.05 * rank - 0.2 * mapFit(C, S, D) - formula + (C.fixed ? -0.3 : 0);
            if (s > pScore) {
              P = C;
              pScore = s;
            }
          });
      }
      // แบบ SYS MAP DIA PR ต้องมีชีพจรต่อจากตัวล่าง (ไม่มี = เลขตรงกลางคือตัวล่างจริง ไม่ใช่ MAP)
      if (!P) midMap = 0;
      let score = (S.dh + D.dh) / (2 * hMax) + 0.5 * ratio + (between.length && !midMap ? 0 : 0.4)
        + 0.15 * midMap + 0.3 * ((S.score + D.score) / 2) + tagScore(S, 'sys') + tagScore(D, 'dia')
        - (offCol && !both ? 0.5 : 0);
      if (P) score += 0.25 * Math.min(1, P.dh / S.dh) + 0.1 + (within(P.value, [45, 110]) ? 0.05 : 0) + tagScore(P, 'pul');
      // MAP ในรูป: ตรงสูตร (ตัวบน + 2 × ตัวล่าง) / 3 = คู่นี้ถูกแน่ · ค่าอยู่ช่วง MAP = น่าจะถูก
      const map = (S.value + 2 * D.value) / 3;
      let mapBonus = 0;
      for (const C of numbers) {
        if (C === S || C === D || C === P || C.n < 2 || C.n > 3) continue;
        if (Math.abs(C.value - map) <= 1) mapBonus = Math.max(mapBonus, 0.3);
        else if (!between.includes(C) && before(D, C)) mapBonus = Math.max(mapBonus, 0.15 * mapFit(C, S, D));
      }
      score += mapBonus;
      if (!best || score > best.score) best = { S, D, P, score };
    }
  }
  if (!best) return null;
  return {
    sys: best.S.value,
    dia: best.D.value,
    pul: best.P ? best.P.value : null,
    picked: { sys: best.S, dia: best.D, pul: best.P },
    tagged: { sys: tags.get(best.S) === 'sys', dia: tags.get(best.D) === 'dia', pul: !!best.P && tags.get(best.P) === 'pul' },
    score: best.score,
  };
}

/** ผลตรวจจับ (เลขทีละหลัก + ป้าย) → ค่าความดัน หรือ null */
export function parseReading(objects, { minScore = 0.3 } = {}) {
  const ok = (o) => o.score >= minScore && o.w > 0 && o.h > 0;
  const digits = objects.filter((o) => ok(o) && !tagRole(o) && o.cls >= 0 && o.cls <= 9);
  const theta = deskewAngle(digits);
  const numbers = numbersAt(digits, theta).map(fixLeading);
  const tags = objects.filter((o) => ok(o) && tagRole(o)).map((o) => {
    const r = rotated(o, theta);
    return { role: tagRole(o), score: o.score, cx: r.cx, cy: r.cy, h: r.rh, l: r.cx - r.rw / 2, r: r.cx + r.rw / 2, t: r.cy - r.rh / 2, b: r.cy + r.rh / 2 };
  });
  const byTag = tags.length ? assignTags(tags, numbers) : undefined;
  let r = pickReading(numbers, byTag);
  // ป้าย MAP ที่ค่าไม่ใช่แบบ MAP ของค่าที่ได้ (ตัวล่าง + 0.2–0.6 ของส่วนต่าง) หรือทำให้หาค่าไม่ได้ = AI อ่านป้ายผิด → ไม่ใช้ป้าย MAP แล้วเลือกใหม่
  const maps = byTag ? [...byTag].filter(([, role]) => role === 'map').map(([N]) => N) : [];
  if (maps.length && (!r || maps.some((M) => mapFit(M, { value: r.sys }, { value: r.dia }) === 0))) {
    const r2 = pickReading(numbers, new Map([...byTag].filter(([, role]) => role !== 'map')));
    if (r2) r = r2;
  }
  return r ? { ...r, numbers } : null;
}

// ============================================================
//  logstore.js — ข้อมูลหน้า "บันทึกประวัติ": ยาที่กินประจำ + การกินแต่ละครั้ง + ความดัน
//  เก็บในเครื่องนี้เท่านั้น (localStorage 'pnavy.log') · รูปเครื่องวัดเก็บแยกใน IndexedDB (photos.js)
//  ไม่มีโค้ดหน้าจอ → ทดสอบด้วย node ได้ (_dev/test_logstore.mjs)
//
//  { v: 1,
//    meds:  [{ id, name, drugId, amount, unit, slots: ['morning', …], meal, start: 'YYYY-MM-DD',
//              end: 'YYYY-MM-DD' | '' (ต่อเนื่อง), stopped, note, created, updated }],
//    taken: { 'idยา|YYYY-MM-DD|slot': เวลาที่กด (ms) },        ← ไม่มี = ยังไม่ได้กิน
//    bp:    [{ id, at (ms), sys, dia, pul, note, photo, read: {sys, dia, pul} | null, created }] }
// ============================================================

export const KEY = 'pnavy.log'; // ชื่อเดิมของแอป — ห้ามเปลี่ยน ไม่งั้นข้อมูลที่ผู้ใช้บันทึกไว้ในเครื่องจะหาย

export const SLOTS = [
  { id: 'morning', name: 'เช้า' },
  { id: 'noon', name: 'กลางวัน' },
  { id: 'evening', name: 'เย็น' },
  { id: 'bed', name: 'ก่อนนอน' },
];
const SLOT_ORDER = Object.fromEntries(SLOTS.map((s, i) => [s.id, i]));
export const slotName = (id) => SLOTS.find((s) => s.id === id)?.name || id;

export const MEALS = ['ก่อนอาหาร', 'หลังอาหาร', 'หลังอาหารทันที', 'พร้อมอาหาร'];
export const UNITS = ['เม็ด', 'แคปซูล', 'ช้อนชา', 'ซอง', 'มล.', 'หยด', 'ครั้ง'];

// ความดัน (mmHg) — แนวทางวัดความดันที่บ้าน สมาคมความดันโลหิตสูงแห่งประเทศไทย 2565:
// ค่าเฉลี่ยที่บ้าน ≥ 135/85 = ความดันสูง · 125–134/75–84 = ค่อนข้างสูง (ใช้กับค่าเฉลี่ย ไม่ใช่การวัดครั้งเดียว)
export const HOME_HIGH = { sys: 135, dia: 85 };
export const HOME_HIGH_NORMAL = { sys: 125, dia: 75 };
export const VERY_HIGH = { sys: 180, dia: 110 }; // วัดครั้งเดียวก็เตือนให้พักแล้ววัดซ้ำ
export const LIMITS = { sys: [50, 300], dia: [20, 200], pul: [20, 250] };

// ---------------- วันที่ (เวลาเครื่อง) ----------------
const pad = (n) => String(n).padStart(2, '0');
export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function parseDay(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return new Date(y, m - 1, d);
}
export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && dayKey(parseDay(s)) === s;
export function addDays(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}
export const daysBetween = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400000);
export const dayOf = (ms) => dayKey(new Date(ms));

export function newId(prefix) {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ---------------- อ่าน / เขียน ----------------
export const emptyData = () => ({ v: 1, meds: [], taken: {}, bp: [] });

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v));
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const inRange = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;

export function cleanMed(m) {
  if (!m || typeof m !== 'object') return null;
  const slots = Array.isArray(m.slots) ? SLOTS.map((s) => s.id).filter((id) => m.slots.includes(id)) : [];
  const name = text(m.name, 80);
  if (!name || !slots.length || !isDay(m.start)) return null;
  const amount = num(m.amount);
  return {
    id: text(m.id, 40) || newId('m'),
    name,
    drugId: text(m.drugId, 80),
    amount: amount > 0 && amount <= 100 ? Math.round(amount * 100) / 100 : 1,
    unit: text(m.unit, 20) || 'เม็ด',
    slots,
    meal: MEALS.includes(m.meal) ? m.meal : '',
    start: m.start,
    end: isDay(m.end) ? (m.end >= m.start ? m.end : m.start) : '',
    stopped: m.stopped === true && isDay(m.end),
    note: text(m.note, 200),
    created: num(m.created) || Date.now(),
    updated: num(m.updated) || Date.now(),
  };
}

export function cleanBp(r) {
  if (!r || typeof r !== 'object') return null;
  const sys = num(r.sys);
  const dia = num(r.dia);
  const pul = r.pul == null || r.pul === '' ? null : num(r.pul);
  const at = num(r.at);
  if (!inRange(sys, LIMITS.sys) || !inRange(dia, LIMITS.dia) || sys <= dia || !(at > 0)) return null;
  const read = r.read && typeof r.read === 'object' ? {
    sys: num(r.read.sys) || null, dia: num(r.read.dia) || null, pul: num(r.read.pul) || null,
  } : null;
  return {
    id: text(r.id, 40) || newId('b'),
    at,
    sys: Math.round(sys),
    dia: Math.round(dia),
    pul: pul != null && inRange(pul, LIMITS.pul) ? Math.round(pul) : null,
    note: text(r.note, 200),
    photo: r.photo === true,
    read,
    created: num(r.created) || Date.now(),
  };
}

export function normalize(raw) {
  const data = emptyData();
  if (!raw || typeof raw !== 'object') return data;
  const byId = new Map();
  for (const m of Array.isArray(raw.meds) ? raw.meds : []) {
    const c = cleanMed(m);
    if (c && !byId.has(c.id)) {
      byId.set(c.id, c);
      data.meds.push(c);
    }
  }
  if (raw.taken && typeof raw.taken === 'object') {
    for (const [k, v] of Object.entries(raw.taken)) {
      const [id, day, slot] = k.split('|');
      const m = byId.get(id);
      if (m && isDay(day) && isActiveOn(m, day) && m.slots.includes(slot) && num(v) > 0) data.taken[k] = num(v);
    }
  }
  const bpIds = new Set();
  for (const r of Array.isArray(raw.bp) ? raw.bp : []) {
    const c = cleanBp(r);
    if (c && !bpIds.has(c.id)) {
      bpIds.add(c.id);
      data.bp.push(c);
    }
  }
  data.bp.sort(newestFirst);
  return data;
}

export function load(storage = globalThis.localStorage) {
  try {
    return normalize(JSON.parse(storage?.getItem(KEY) || 'null'));
  } catch {
    return emptyData();
  }
}

/** เขียนลงเครื่อง — เขียนไม่ได้ (โหมดส่วนตัว/เต็ม) จะ throw ให้หน้าจอบอกผู้ใช้ */
export function save(data, storage = globalThis.localStorage) {
  storage.setItem(KEY, JSON.stringify(data));
}

// ---------------- ยาที่กินประจำ ----------------
export const doseKey = (id, day, slot) => `${id}|${day}|${slot}`;
export const findMed = (data, id) => data.meds.find((m) => m.id === id) || null;
export const isActiveOn = (m, day) => m.start <= day && (!m.end || day <= m.end);

/** จำนวนต่อครั้ง: "1" "0.5" "1/2" "½" "1½" "1 1/2" "ครึ่ง" "2 เม็ด" → ตัวเลข (อ่านไม่ออก = NaN) */
export function parseAmount(text) {
  let t = String(text ?? '').trim().replace(/,/g, '.')
    .replace(/(เม็ด|แคปซูล|ช้อนชา|ช้อน|ซอง|มล\.?|หยด|ครั้ง)$/, '').trim()
    .replace('½', ' 1/2').replace('¼', ' 1/4').replace('¾', ' 3/4').trim();
  if (/^ครึ่ง/.test(t)) return 0.5;
  let m = t.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/); // 1 1/2
  if (m) return Number(m[3]) ? Number(m[1]) + Number(m[2]) / Number(m[3]) : NaN;
  m = t.match(/^(\d+)\s*\/\s*(\d+)$/); // 1/2
  if (m) return Number(m[2]) ? Number(m[1]) / Number(m[2]) : NaN;
  return /^\d*\.?\d+$/.test(t) ? Number(t) : NaN; // 1 · 0.5 · .5
}

/** วันสุดท้ายจากวันเริ่ม + จำนวนวัน (0 = ต่อเนื่อง → '') */
export const endFromDays = (start, days) => (days > 0 ? addDays(start, days - 1) : '');

/** มื้อที่ต้องกินของยานี้ในวันนั้น — วันที่กดหยุดยา นับเฉพาะมื้อที่กินไปแล้ว (มื้อหลังจากนั้นไม่ต้องกินแล้ว) */
export function slotsOn(data, m, day) {
  if (!isActiveOn(m, day)) return [];
  if (m.stopped && day === m.end) return m.slots.filter((s) => data.taken[doseKey(m.id, day, s)]);
  return m.slots;
}

/** รายการกินยาของวันหนึ่ง เรียงตามมื้อ → [{ med, slot, key, at }] (at = เวลาที่กดว่ากินแล้ว, null = ยังไม่ได้กิน) */
export function dosesOn(data, day) {
  const out = [];
  for (const med of data.meds) {
    for (const slot of slotsOn(data, med, day)) {
      const key = doseKey(med.id, day, slot);
      out.push({ med, slot, key, at: data.taken[key] || null });
    }
  }
  return out.sort((a, b) => SLOT_ORDER[a.slot] - SLOT_ORDER[b.slot] || a.med.name.localeCompare(b.med.name, 'th'));
}

export function setTaken(data, key, at) {
  if (at) data.taken[key] = at;
  else delete data.taken[key];
}

const SCHEDULE = ['amount', 'unit', 'slots', 'meal'];
const sameSchedule = (a, b) => SCHEDULE.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

/** เพิ่มยา → คืนยาที่บันทึก (null = ข้อมูลไม่ครบ) */
export function addMed(data, fields) {
  const med = cleanMed({ ...fields, id: newId('m'), created: Date.now(), updated: Date.now() });
  if (med) data.meds.push(med);
  return med;
}

/**
 * แก้ยา — วิธีกิน (ครั้งละ/มื้อ/อาหาร) เปลี่ยนหลังจากเริ่มกินไปแล้ว:
 *   from = วันนี้ → ของเดิมจบเมื่อวาน + สร้างรายการใหม่ตั้งแต่วันนี้ (ประวัติเดิมไม่เปลี่ยน เช่น แพทย์ปรับยา)
 *   from = null   → แก้ทั้งรายการย้อนหลัง (เช่น ตั้งผิดตั้งแต่แรก)
 * คืน { med (รายการที่ใช้อยู่ตอนนี้), split: true/false } หรือ null ถ้าข้อมูลไม่ครบ
 */
export function updateMed(data, id, fields, { from = null } = {}) {
  const old = findMed(data, id);
  if (!old) return null;
  const next = cleanMed({ ...old, ...fields, id: old.id, created: old.created, updated: Date.now() });
  if (!next) return null;
  next.stopped = old.stopped && next.end === old.end; // แก้อย่างอื่นของยาที่หยุดแล้ว → ยังหยุดอยู่
  const split = from && old.start < from && next.start < from && !sameSchedule(old, next)
    && (!next.end || next.end >= from);
  if (!split) {
    Object.assign(old, next);
    dropOutside(data, old);
    return { med: old, split: false };
  }
  const fresh = cleanMed({ ...next, id: newId('m'), start: from, stopped: false, created: Date.now() });
  // ของเดิม (วิธีกินเดิม) จบเมื่อวาน — ชื่อ/หมายเหตุ/วันเริ่มที่แก้ ใช้กับของเดิมด้วย
  Object.assign(old, {
    name: next.name, drugId: next.drugId, note: next.note, start: next.start,
    end: addDays(from, -1), stopped: false, updated: Date.now(),
  });
  for (const [k, v] of Object.entries(data.taken)) {
    const [mid, day, slot] = k.split('|');
    if (mid === old.id && day >= from) {
      delete data.taken[k];
      data.taken[doseKey(fresh.id, day, slot)] = v;
    }
  }
  data.meds.push(fresh);
  dropOutside(data, old);
  dropOutside(data, fresh);
  return { med: fresh, split: true };
}

/** ลบการกดกินของวันที่อยู่นอกช่วงของยา (เช่น แก้ให้สั้นลง) */
function dropOutside(data, m) {
  for (const k of Object.keys(data.taken)) {
    const [mid, day, slot] = k.split('|');
    if (mid === m.id && (!isActiveOn(m, day) || !m.slots.includes(slot))) delete data.taken[k];
  }
}

/** หยุดยาวันนี้ (มื้อที่ยังไม่ได้กินของวันนี้ไม่นับว่าขาด) — ยังไม่ถึงวันเริ่ม = ลบทิ้ง */
export function stopMed(data, id, today) {
  const m = findMed(data, id);
  if (!m) return null;
  if (m.start > today) {
    removeMed(data, id);
    return 'removed';
  }
  m.end = today;
  m.stopped = true;
  m.updated = Date.now();
  dropOutside(data, m);
  return 'stopped';
}

export function removeMed(data, id) {
  data.meds = data.meds.filter((m) => m.id !== id);
  for (const k of Object.keys(data.taken)) if (k.startsWith(`${id}|`)) delete data.taken[k];
}

/** สถานะของยา ณ วันนี้ → { kind: 'future'|'active'|'last'|'done'|'stopped'|'ongoing', left } */
export function medStatus(m, today) {
  if (m.start > today) return { kind: 'future', left: daysBetween(today, m.start) };
  if (m.stopped && m.end <= today) return { kind: 'stopped' };
  if (!m.end) return { kind: 'ongoing' };
  if (m.end < today) return { kind: 'done' };
  if (m.end === today) return { kind: 'last' };
  return { kind: 'active', left: daysBetween(today, m.end) + 1 };
}

/**
 * กินยาครบไหมในช่วง from–to (นับถึงวันนี้เท่านั้น)
 * ก่อนวันนี้ไม่ได้กด = ขาด · วันนี้ยังไม่ได้กด = ยังไม่ถึงเวลา (ไม่นับว่าขาด)
 */
export function adherence(data, from, to, today) {
  const last = to < today ? to : today;
  const rows = [];
  for (const med of data.meds) {
    const a = med.start > from ? med.start : from;
    const b = med.end && med.end < last ? med.end : last;
    if (a > b) continue;
    const row = { med, from: a, to: b, due: 0, taken: 0, missed: 0, pending: 0, missedList: [] };
    for (let day = a; day <= b; day = addDays(day, 1)) {
      for (const slot of slotsOn(data, med, day)) {
        row.due++;
        if (data.taken[doseKey(med.id, day, slot)]) row.taken++;
        else if (day < today) {
          row.missed++;
          row.missedList.push({ day, slot });
        } else row.pending++;
      }
    }
    if (row.due) rows.push(row);
  }
  rows.sort((x, y) => x.med.name.localeCompare(y.med.name, 'th') || x.from.localeCompare(y.from));
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const taken = sum('taken');
  const missed = sum('missed');
  return { rows, due: sum('due'), taken, missed, pending: sum('pending'), rate: taken + missed ? taken / (taken + missed) : null };
}

// ---------------- ความดัน ----------------
/** ใหม่ → เก่า (นาทีเดียวกัน: บันทึกทีหลังมาก่อน) */
const newestFirst = (a, b) => b.at - a.at || b.created - a.created;

export function addBp(data, fields) {
  const r = cleanBp({ ...fields, id: newId('b'), created: Date.now() });
  if (!r) return null;
  data.bp.push(r);
  data.bp.sort(newestFirst);
  return r;
}

export function updateBp(data, id, fields) {
  const i = data.bp.findIndex((r) => r.id === id);
  if (i < 0) return null;
  const r = cleanBp({ ...data.bp[i], ...fields, id });
  if (!r) return null;
  data.bp[i] = r;
  data.bp.sort(newestFirst);
  return r;
}

export function removeBp(data, id) {
  data.bp = data.bp.filter((r) => r.id !== id);
}

/** ค่าที่วัดได้ในช่วงวัน from–to (รวมทั้งสองวัน) เรียงเก่า → ใหม่ */
export function bpBetween(data, from, to) {
  return data.bp.filter((r) => {
    const d = dayOf(r.at);
    return d >= from && d <= to;
  }).sort((a, b) => a.at - b.at || a.created - b.created);
}

export const isMorning = (ms) => {
  const h = new Date(ms).getHours();
  return h >= 4 && h < 12;
};

const avg = (xs) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null);

/** สรุปค่าความดัน (list เรียงอย่างไรก็ได้) */
export function bpStats(list) {
  if (!list.length) return null;
  const pick = (rs) => ({
    n: rs.length,
    sys: avg(rs.map((r) => r.sys)),
    dia: avg(rs.map((r) => r.dia)),
    pul: avg(rs.map((r) => r.pul).filter((p) => p != null)),
  });
  const bySys = [...list].sort((a, b) => b.sys - a.sys || b.dia - a.dia);
  return {
    ...pick(list),
    days: new Set(list.map((r) => dayOf(r.at))).size,
    max: bySys[0],
    min: bySys[bySys.length - 1],
    morning: pick(list.filter((r) => isMorning(r.at))),
    evening: pick(list.filter((r) => !isMorning(r.at))),
    high: list.filter((r) => r.sys >= HOME_HIGH.sys || r.dia >= HOME_HIGH.dia).length,
  };
}

/** ระดับของค่าเฉลี่ยที่บ้าน → 'high' | 'high-normal' | 'normal' */
export function homeLevel(sys, dia) {
  if (sys >= HOME_HIGH.sys || dia >= HOME_HIGH.dia) return 'high';
  if (sys >= HOME_HIGH_NORMAL.sys || dia >= HOME_HIGH_NORMAL.dia) return 'high-normal';
  return 'normal';
}

export const isVeryHigh = (sys, dia) => sys >= VERY_HIGH.sys || dia >= VERY_HIGH.dia;

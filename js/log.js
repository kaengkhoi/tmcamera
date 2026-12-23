// ============================================================
//  log.js — หน้า "บันทึกประวัติ"
//    กินยา   : ยาที่ต้องกินประจำ + ช่วงวันที่ → รายการกินยาทุกวัน กด "กินแล้ว" (เริ่มต้น = ยังไม่ได้กิน)
//    ความดัน : ถ่ายรูปจอเครื่องวัด/ใบพิมพ์ผล → AI อ่านตัวเลขให้ → ผู้ใช้ตรวจแล้วบันทึก (เก็บรูปไว้ด้วย)
//    รายงาน  : สรุปช่วงที่เลือก — กินยาครบไหม ขาดกี่ครั้ง + ค่าความดันเฉลี่ย/กราฟ → พิมพ์/PDF ให้แพทย์
//  ข้อมูลอยู่ในเครื่องนี้เท่านั้น: logstore.js (localStorage) + photos.js (รูปใน IndexedDB)
// ============================================================
import { h, icon, toast, ask } from './ui.js';
import * as store from './logstore.js';
import * as photos from './photos.js';
import { loadImageFile } from './camera.js';
import * as drugs from './drugs.js';
import { getProfile, allergiesOf } from './profile.js';

const $ = (sel) => document.querySelector(sel);
const SVG_NS = 'http://www.w3.org/2000/svg';
const TH = 'th-TH';

let ctx = { back: () => history.back(), go: (p) => { location.hash = `#${p}`; }, openTab: (p) => { location.hash = `#${p}`; } };
export function setContext(c) { ctx = { ...ctx, ...c }; }

let data = store.load();
let view = null;          // 'meds' | 'bp' | 'report'
let day = null;           // วันที่ดูอยู่ในหน้ากินยา (null = วันนี้)
let pendingPhoto = null;  // รูปที่เพิ่งถ่าย/เลือก รอเปิดในฟอร์มความดัน
let report = { kind: '30', from: '', to: '' };
let bpShown = 30;         // จำนวนรายการประวัติความดันที่แสดง (กด "แสดงเพิ่ม" ได้)
let persistAsked = false;
let renderedDay = null;   // วันที่ตอนวาดหน้าล่าสุด (กลับมาที่แอปแล้วข้ามวัน → วาดใหม่)

// ---------------- ตัวช่วยแสดงผล ----------------
const today = () => store.dayKey();
const fmtDay = (key, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => store.parseDay(key).toLocaleDateString(TH, opts);
const fmtTime = (ms) => new Date(ms).toLocaleTimeString(TH, { hour: '2-digit', minute: '2-digit' });
const pct = (x) => `${Math.round(x * 100)}%`;
/** ใส่ลูกใหม่ทั้งหมด ข้ามค่าว่าง/false (replaceChildren เขียน false เป็นคำว่า "false") */
const fill = (root, ...kids) => root.replaceChildren(...kids.flat().filter((k) => k != null && k !== false && k !== ''));

function dayName(key) {
  const t = today();
  if (key === t) return 'วันนี้';
  if (key === store.addDays(t, -1)) return 'เมื่อวาน';
  return store.parseDay(key).toLocaleDateString(TH, { weekday: 'long' });
}

function rangeText(a, b) {
  if (a === b) return fmtDay(a);
  const sameYear = a.slice(0, 4) === b.slice(0, 4);
  return `${fmtDay(a, sameYear ? { day: 'numeric', month: 'short' } : undefined)} – ${fmtDay(b)}`;
}

function whenText(ms) {
  const d = store.dayOf(ms);
  const t = today();
  const dd = d === t ? 'วันนี้' : d === store.addDays(t, -1) ? 'เมื่อวาน' : fmtDay(d, { day: 'numeric', month: 'short' });
  return `${dd} ${fmtTime(ms)} น.`;
}

const FRACTIONS = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
function amountText(n) {
  const whole = Math.floor(n);
  const frac = Math.round((n - whole) * 100) / 100;
  if (!frac) return String(whole);
  if (FRACTIONS[frac]) return `${whole || ''}${FRACTIONS[frac]}`;
  return String(n);
}
const perDose = (m) => `ครั้งละ ${amountText(m.amount)} ${m.unit}`;
const scheduleText = (m) => [perDose(m), m.slots.map(store.slotName).join(' '), m.meal].filter(Boolean).join(' · ');

function persist() {
  try {
    store.save(data);
  } catch {
    data = store.load();
    toast('บันทึกไม่ได้ — เบราว์เซอร์ไม่ให้เก็บข้อมูล (โหมดส่วนตัว? ที่เก็บเต็ม?)', 4500);
    return false;
  }
  if (!persistAsked) {
    persistAsked = true;
    navigator.storage?.persist?.().catch(() => {}); // ขอไม่ให้เบราว์เซอร์ลบข้อมูลเองตอนที่เก็บใกล้เต็ม
  }
  return true;
}

// iPhone/iPad ใน Safari (ไม่ได้เพิ่มลงหน้าจอโฮม): Safari ลบข้อมูลของเว็บที่ไม่ได้เปิดนาน ๆ ได้
const IOS_HINT = 'pnavy.hint.ios';
function iosHint() {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (!ios || standalone || localStorage.getItem(IOS_HINT)) return null;
  const box = h('p', { class: 'checked note ios-hint' }, icon('i-warn'),
    h('span', null, 'iPhone/iPad: Safari อาจลบข้อมูลของเว็บที่ไม่ได้เปิดนาน ๆ — กดปุ่มแชร์ › ',
      h('b', null, 'เพิ่มไปยังหน้าจอโฮม'), ' แล้วเปิดแอปจากไอคอนนั้นแทน ประวัติจะไม่หาย ',
      h('button', {
        class: 'link-btn', type: 'button',
        onclick: () => { localStorage.setItem(IOS_HINT, '1'); box.remove(); },
      }, 'ไม่ต้องเตือนอีก')));
  return box;
}

// ---------------- เปิดหน้า ----------------
export function show(v = 'meds', prev = null) {
  data = store.load(); // แท็บอื่นอาจแก้ไว้
  if (prev !== 'log-med' && prev !== 'log') day = null; // เปิดแท็บใหม่ → เริ่มที่วันนี้
  if (view !== v) bpShown = 30;
  view = v;
  for (const a of document.querySelectorAll('.seg a')) {
    if (a.dataset.seg === v) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  renderedDay = today();
  if (v === 'bp') renderBp();
  else if (v === 'report') renderReport();
  else renderMeds();
}

/**
 * กลับมาที่แอป → วาดใหม่เฉพาะเมื่อข้ามวันแล้ว (force = ข้อมูลเปลี่ยนจากแท็บอื่น)
 * ไม่วาดใหม่ทุกครั้ง: กลับจากแอปกล้องแล้วช่องเลือกรูปต้องยังอยู่ รอรับรูป
 */
export function refresh({ force = false } = {}) {
  const page = $('[data-page="log"]');
  if (!view || !page || page.hidden) return;
  if (force || renderedDay !== today()) {
    const y = window.scrollY;
    show(view);
    window.scrollTo(0, y);
  }
}

// =================================================================
//  กินยา
// =================================================================
function renderMeds() {
  const root = $('#log-view');
  const t = today();
  if (!data.meds.length) {
    fill(root, h('div', { class: 'empty-card' },
      icon('t-log', 'empty-ic'),
      h('h2', null, 'ยังไม่มียาที่ต้องกินประจำ'),
      h('p', null, 'เพิ่มยาที่แพทย์สั่งให้กินทุกวัน เช่น ยาฆ่าเชื้อ 7 วัน หรือยาโรคประจำตัว แอปจะสร้างรายการกินยาของทุกวันให้ — กินแล้วกด ',
        h('b', null, 'กินแล้ว'), ' แล้วดูรายงานว่ากินครบไหมได้'),
      h('a', { class: 'btn btn-maroon', href: '#/log/med/new' }, icon('i-plus'), 'เพิ่มยาที่กินประจำ'),
      h('p', { class: 'privacy' }, icon('i-lock'), 'ข้อมูลเก็บในเครื่องนี้เท่านั้น ไม่ถูกส่งไปไหน')),
    iosHint());
    return;
  }
  const first = data.meds.reduce((m, x) => (x.start < m ? x.start : m), t);
  if (!day || day > t) day = t;
  if (day < first) day = first;
  const doses = store.dosesOn(data, day);
  const done = doses.filter((d) => d.at).length;
  const past = day < t;

  const nav = h('div', { class: 'day-nav' },
    h('button', {
      class: 'day-step', type: 'button', 'aria-label': 'วันก่อนหน้า', disabled: day <= first,
      onclick: () => { day = store.addDays(day, -1); renderMeds(); },
    }, icon('i-back')),
    h('div', { class: 'day-title' }, h('b', null, dayName(day)), h('span', null, fmtDay(day, { day: 'numeric', month: 'long', year: 'numeric' }))),
    h('button', {
      class: 'day-step', type: 'button', 'aria-label': 'วันถัดไป', disabled: day >= t,
      onclick: () => { day = store.addDays(day, 1); renderMeds(); },
    }, icon('i-chevron')));

  const bar = h('i');
  bar.style.width = doses.length ? pct(done / doses.length) : '0%';
  const progress = doses.length
    ? h('div', { class: `dose-progress${done === doses.length ? ' all' : ''}` },
      h('span', null, done === doses.length ? `กินครบแล้ว ${done} ครั้ง` : `กินแล้ว ${done} จาก ${doses.length} ครั้ง`),
      h('div', { class: 'bar' }, bar))
    : h('p', { class: 'hint center' }, day === t ? 'วันนี้ไม่มียาที่ต้องกิน' : 'วันนั้นไม่มียาที่ต้องกิน');

  const slots = store.SLOTS.map((s) => {
    const list = doses.filter((d) => d.slot === s.id);
    if (!list.length) return null;
    return h('section', { class: 'slot' },
      h('h3', null, icon(s.id === 'bed' ? 'i-moon' : 'i-clock'), s.name),
      list.map((d) => doseCard(d, past)));
  });

  fill(root,
    nav,
    progress,
    past && doses.some((d) => !d.at) && h('p', { class: 'hint center' }, 'ลืมกดวันก่อน? กดตอนนี้ได้ — นับว่ากินแล้ว'),
    ...slots.filter(Boolean),
    h('a', { class: 'btn btn-maroon btn-block', href: '#/log/med/new' }, icon('i-plus'), 'เพิ่มยาที่กินประจำ'),
    planList(t),
    iosHint(),
  );
}

function doseCard(d, past) {
  const taken = !!d.at;
  const sameDay = taken && store.dayOf(d.at) === day;
  const btn = h('button', {
    class: `dose-btn${taken ? ' on' : past ? ' missed' : ''}`, type: 'button', 'aria-pressed': String(taken),
    onclick: () => toggleDose(d),
  }, taken
    ? [icon('i-check'), h('span', null, 'กินแล้ว'), sameDay && h('small', null, fmtTime(d.at))]
    : [h('i', { class: 'ring' }), h('span', null, past ? 'ไม่ได้กิน' : 'ยังไม่ได้กิน')]);
  return h('div', { class: `dose${taken ? ' done' : ''}` },
    h('div', { class: 'dose-text' },
      h('b', null, d.med.name),
      h('span', null, [perDose(d.med), d.slot !== 'bed' && d.med.meal].filter(Boolean).join(' · '))),
    btn);
}

async function toggleDose(d) {
  if (d.at) {
    const ok = await ask({
      title: 'ยกเลิก "กินแล้ว"?',
      text: `${d.med.name} · ${store.slotName(d.slot)} ${dayName(day)}`,
      buttons: [{ label: 'ไม่ยกเลิก', value: false }, { label: 'ยกเลิก ยังไม่ได้กิน', value: true, primary: true }],
    });
    if (!ok) return;
  }
  store.setTaken(data, d.key, d.at ? null : Date.now());
  if (persist() && !d.at) toast(`${d.med.name} — กินแล้ว`);
  const y = window.scrollY;
  renderMeds();
  window.scrollTo(0, y);
}

function planList(t) {
  const rows = data.meds.map((m) => ({ m, st: store.medStatus(m, t) }));
  const now = rows.filter((r) => !['done', 'stopped'].includes(r.st.kind));
  const old = rows.filter((r) => ['done', 'stopped'].includes(r.st.kind));
  const order = { last: 0, active: 1, ongoing: 2, future: 3 };
  now.sort((a, b) => order[a.st.kind] - order[b.st.kind] || a.m.name.localeCompare(b.m.name, 'th'));
  old.sort((a, b) => b.m.end.localeCompare(a.m.end));
  return h('section', { class: 'plans' },
    h('h2', null, 'ยาที่บันทึกไว้'),
    now.length ? now.map(planRow) : h('p', { class: 'hint' }, 'ตอนนี้ไม่มียาที่ต้องกิน'),
    old.length > 0 && h('details', { class: 'plans-old' },
      h('summary', null, `ยาที่กินครบ/หยุดแล้ว (${old.length})`),
      old.map(planRow)));
}

function statusText(m, st) {
  switch (st.kind) {
    case 'future': return `เริ่ม ${fmtDay(m.start, { day: 'numeric', month: 'short' })} (อีก ${st.left} วัน)`;
    case 'ongoing': return `กินต่อเนื่อง ตั้งแต่ ${fmtDay(m.start)}`;
    case 'last': return `${rangeText(m.start, m.end)} · วันนี้วันสุดท้าย`;
    case 'active': return `${rangeText(m.start, m.end)} · เหลือ ${st.left} วัน`;
    case 'stopped': return `หยุดแล้ว ${fmtDay(m.end)} (เริ่ม ${fmtDay(m.start, { day: 'numeric', month: 'short' })})`;
    default: {
      // แพทย์ปรับยา (แยกเป็นรายการใหม่ตั้งแต่วันถัดไป) ≠ กินครบ
      const next = data.meds.find((x) => x !== m && x.name === m.name && x.start === store.addDays(m.end, 1));
      return next ? `เปลี่ยนวิธีกิน ${fmtDay(next.start, { day: 'numeric', month: 'short' })} · เดิม ${rangeText(m.start, m.end)}`
        : `ครบแล้ว · ${rangeText(m.start, m.end)}`;
    }
  }
}

function planRow({ m, st }) {
  return h('a', { class: `plan plan-${st.kind}`, href: `#/log/med/${encodeURIComponent(m.id)}` },
    h('div', { class: 'plan-text' },
      h('b', null, m.name),
      h('span', null, scheduleText(m)),
      h('small', null, statusText(m, st))),
    icon('i-chevron', 'chev'));
}

// ---------------- ฟอร์มเพิ่ม/แก้ยา ----------------
const medForm = $('#med-form');
const mf = (name) => medForm.elements.namedItem(name);
const QUICK_DAYS = [3, 5, 7, 10, 14, 30];
let medEditing = null;
let medDrug = null;      // ยาจากข้อมูลยาที่ตรงกับชื่อ (ใช้เติมค่าเริ่มต้น + เตือนแพ้ยา)
let medDays = 7;         // 0 = ต่อเนื่อง
let medFrom = null;      // หน้าที่เปิดฟอร์มนี้มา

function initMedForm() {
  $('#med-slots').replaceChildren(...store.SLOTS.map((s) => h('label', { class: 'toggle' },
    h('input', { type: 'checkbox', name: 'slot', value: s.id }), h('span', null, s.name))));
  $('#med-meal').replaceChildren(...[...store.MEALS, ''].map((m) => h('label', { class: 'toggle' },
    h('input', { type: 'radio', name: 'meal', value: m }), h('span', null, m || 'ไม่ระบุ'))));
  mf('unit').replaceChildren(...store.UNITS.map((u) => h('option', null, u)));
  $('#med-days').replaceChildren(
    ...QUICK_DAYS.map((n) => h('button', { class: 'toggle-btn', type: 'button', 'data-days': n, onclick: () => setDays(n) }, `${n} วัน`)),
    h('button', { class: 'toggle-btn', type: 'button', 'data-days': 0, onclick: () => setDays(0) }, 'ต่อเนื่อง'));
  mf('name').addEventListener('input', () => {
    medDrug = matchDrug(mf('name').value);
    renderSuggest();
    renderAllergy();
  });
  mf('days').addEventListener('input', () => {
    const n = parseInt(mf('days').value.replace(/\D/g, ''), 10);
    medDays = n > 0 ? Math.min(n, 999) : medDays;
    renderDays(false);
  });
  mf('days').addEventListener('blur', () => { if (medDays) mf('days').value = String(medDays); });
  mf('start').addEventListener('change', () => renderDays(false));
  medForm.addEventListener('change', (ev) => { if (ev.target.name === 'slot') renderDays(false); });
  medForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    saveMed();
  });
  $('#med-stop').addEventListener('click', stopMed);
  $('#med-delete').addEventListener('click', deleteMed);
}

function matchDrug(name) {
  const n = drugs.norm(name);
  if (!n) return null;
  return drugs.allDrugs().find((d) => [d.name, d.label, d.en, ...d.keys].some((k) => k && drugs.norm(k) === n)) || null;
}

function renderSuggest() {
  const q = drugs.norm(mf('name').value);
  const box = $('#med-suggest');
  if (q.length < 2 || medDrug) {
    box.replaceChildren();
    return;
  }
  const hits = drugs.allDrugs().filter((d) => [d.name, d.label, d.en, ...d.keys].some((k) => k && drugs.norm(k).includes(q))).slice(0, 6);
  box.replaceChildren(...hits.map((d) => h('button', { type: 'button', onclick: () => pickDrug(d) }, `+ ${d.name}`)));
}

function pickDrug(d) {
  mf('name').value = d.name;
  medDrug = d;
  prefillFromDrug(d);
  renderSuggest();
  renderAllergy();
  renderDays(false);
}

/** เติมหน่วย + เวลากินตามข้อมูลยา (เฉพาะช่องที่ผู้ใช้ยังไม่ได้เลือก) */
function prefillFromDrug(d) {
  const shape = d.pill?.shape;
  const unit = { capsule: 'แคปซูล', liquid: 'ช้อนชา', powder: 'ซอง', cream: 'ครั้ง', patch: 'ครั้ง' }[shape] || 'เม็ด';
  mf('unit').value = unit;
  const meal = ['ก่อนอาหาร', 'หลังอาหารทันที', 'พร้อมอาหาร', 'หลังอาหาร'].find((w) => d.when.includes(w));
  if (meal) for (const r of medForm.querySelectorAll('input[name="meal"]')) r.checked = r.value === meal;
  const slots = [...medForm.querySelectorAll('input[name="slot"]')];
  if (!slots.some((c) => c.checked) && d.when.length === 1 && d.when[0] === 'ก่อนนอน') {
    for (const c of slots) c.checked = c.value === 'bed';
  }
}

function renderAllergy() {
  const box = $('#med-allergy');
  const name = mf('name').value.trim();
  const hits = name ? drugs.allergyHits(allergiesOf(), medDrug, name) : [];
  box.hidden = !hits.length;
  box.replaceChildren(...(hits.length ? [icon('i-warn'),
    h('span', null, `คุณบันทึกว่าแพ้ "${hits.join('", "')}" — ตรวจกับแพทย์หรือเภสัชกรก่อนกินยานี้`)] : []));
}

function setDays(n) {
  medDays = n;
  renderDays(true);
}

function renderDays(fillInput) {
  for (const b of $('#med-days').querySelectorAll('button')) b.classList.toggle('on', Number(b.dataset.days) === medDays);
  const daysField = mf('days').closest('.field');
  daysField.hidden = medDays === 0;
  if (fillInput && medDays) mf('days').value = String(medDays);
  const start = mf('start').value;
  const slots = medForm.querySelectorAll('input[name="slot"]:checked').length;
  let text = '';
  if (store.isDay(start)) {
    if (medDays) {
      const end = store.endFromDays(start, medDays);
      text = `กิน ${medDays} วัน: ${rangeText(start, end)}${slots ? ` · รวม ${medDays * slots} ครั้ง` : ''}`;
    } else {
      text = `กินทุกวันตั้งแต่ ${fmtDay(start)} จนกว่าจะกด หยุดกินยานี้`;
    }
  }
  $('#med-range').textContent = text;
}

export function showMedForm(key, from = null) {
  data = store.load();
  medFrom = from;
  const [mode, drugId] = key.startsWith('new') ? ['new', key.split('/')[1] || ''] : ['edit', ''];
  medEditing = mode === 'edit' ? store.findMed(data, key) : null;
  if (mode === 'edit' && !medEditing) {
    $('#med-title').textContent = 'ไม่พบยานี้';
    medForm.hidden = true;
    return;
  }
  medForm.hidden = false;
  medForm.reset();
  $('#med-error').hidden = true;
  const m = medEditing;
  $('#med-title').textContent = m ? 'แก้ไขยาที่กินประจำ' : 'เพิ่มยาที่กินประจำ';
  mf('name').value = m ? m.name : '';
  mf('amount').value = m ? String(m.amount) : '1';
  mf('unit').value = m ? m.unit : 'เม็ด';
  for (const c of medForm.querySelectorAll('input[name="slot"]')) c.checked = !!m?.slots.includes(c.value);
  for (const r of medForm.querySelectorAll('input[name="meal"]')) r.checked = r.value === (m ? m.meal : '');
  mf('start').value = m ? m.start : today();
  mf('note').value = m ? m.note : '';
  medDays = m ? (m.end ? store.daysBetween(m.start, m.end) + 1 : 0) : 7;
  mf('days').value = medDays ? String(medDays) : '';
  medDrug = m ? (drugs.findDrug(m.drugId) || matchDrug(m.name)) : null;
  if (!m && drugId) {
    const fill = () => {
      const d = drugs.findDrug(drugId);
      if (d && !mf('name').value) pickDrug(d);
    };
    if (drugs.isLoaded()) fill();
    else drugs.loadDrugs().then(() => { if (!medEditing && !medForm.hidden) fill(); });
  }
  renderSuggest();
  renderAllergy();
  renderDays(false);
  const st = m ? store.medStatus(m, today()) : null;
  $('#med-more').hidden = !m;
  $('#med-stop').hidden = !st || ['done', 'stopped'].includes(st.kind);
}

function medFields() {
  const amount = store.parseAmount(mf('amount').value);
  const start = mf('start').value;
  return {
    name: mf('name').value.trim().replace(/\s+/g, ' '),
    drugId: medDrug?.id || '',
    amount,
    unit: mf('unit').value,
    slots: [...medForm.querySelectorAll('input[name="slot"]:checked')].map((c) => c.value),
    meal: medForm.querySelector('input[name="meal"]:checked')?.value || '',
    start,
    end: store.isDay(start) ? store.endFromDays(start, medDays) : '',
    note: mf('note').value.trim(),
  };
}

function medError(text) {
  const p = $('#med-error');
  p.textContent = text;
  p.hidden = !text;
  if (text) p.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

async function saveMed() {
  const f = medFields();
  if (!f.name) return medError('ใส่ชื่อยาก่อน');
  if (!(f.amount > 0 && f.amount <= 100)) return medError('ใส่จำนวนที่กินต่อครั้งเป็นตัวเลข เช่น 1 หรือ 0.5 (ครึ่งเม็ด)');
  if (!f.slots.length) return medError('เลือกเวลาที่กินอย่างน้อย 1 เวลา (เช้า กลางวัน เย็น ก่อนนอน)');
  if (!store.isDay(f.start)) return medError('เลือกวันที่เริ่มกินยา');
  medError('');
  const t = today();
  let result;
  if (!medEditing) {
    result = { med: store.addMed(data, f), split: false };
  } else {
    let from = null;
    const scheduleChanged = ['amount', 'unit', 'meal'].some((k) => String(f[k]) !== String(medEditing[k]))
      || f.slots.join() !== medEditing.slots.join();
    if (scheduleChanged && medEditing.start < t && f.start < t && (!f.end || f.end >= t)) {
      from = await ask({
        title: 'เปลี่ยนวิธีกินยาตั้งแต่เมื่อไร?',
        text: 'ยานี้เริ่มกินมาแล้ว — ถ้าแพทย์เพิ่งปรับยา ให้เปลี่ยนตั้งแต่วันนี้ ประวัติวันก่อน ๆ จะยังเป็นแบบเดิม',
        buttons: [
          { label: 'ตั้งแต่วันนี้', sub: 'แพทย์ปรับยา', value: t, primary: true },
          { label: 'แก้ทั้งหมดย้อนหลัง', sub: 'ตอนเพิ่มยาตั้งผิด', value: 'all' },
        ],
      });
      if (from === null) return;
      if (from === 'all') from = null;
    }
    result = store.updateMed(data, medEditing.id, f, { from });
  }
  if (!result?.med) return medError('ข้อมูลไม่ครบ — ตรวจชื่อยา เวลา และวันที่อีกครั้ง');
  if (!persist()) return;
  toast(result.split ? 'บันทึกแล้ว — วิธีกินใหม่เริ่มวันนี้' : medEditing ? 'แก้ไขยาแล้ว' : 'เพิ่มยาแล้ว — กด "กินแล้ว" ทุกครั้งที่กิน');
  day = null;
  leaveMedForm();
}

/** บันทึกเสร็จ → กลับหน้ากินยา (เปิดมาจากหน้าอื่น เช่น ข้อมูลยา → ไปที่แท็บบันทึกประวัติเลย) */
function leaveMedForm() {
  if (!medFrom || medFrom === 'log') ctx.back('/log');
  else ctx.openTab('/log');
}

async function stopMed() {
  const m = medEditing;
  if (!m) return;
  const t = today();
  const future = m.start > t;
  const ok = await ask({
    title: future ? 'ยกเลิกยานี้?' : 'หยุดกินยานี้ตั้งแต่วันนี้?',
    text: future ? 'ยังไม่ถึงวันเริ่มกิน — จะลบรายการนี้ออก'
      : 'มื้อที่ยังไม่ได้กินของวันนี้จะไม่นับว่าขาดยา ประวัติก่อนหน้ายังอยู่ในรายงาน',
    buttons: [{ label: 'ไม่หยุด', value: false }, { label: future ? 'ลบออก' : 'หยุดยา', value: true, primary: true }],
  });
  if (!ok) return;
  store.stopMed(data, m.id, t);
  if (!persist()) return;
  toast(future ? 'ลบยาแล้ว' : `หยุด ${m.name} แล้ว`);
  ctx.back('/log');
}

async function deleteMed() {
  const m = medEditing;
  if (!m) return;
  const ok = await ask({
    title: `ลบ "${m.name}"?`,
    text: 'ประวัติการกินยานี้ทั้งหมดจะหายถาวร (ถ้าแค่เลิกกิน ให้กด หยุดกินยานี้ แทน ประวัติจะยังอยู่)',
    buttons: [{ label: 'ไม่ลบ', value: false }, { label: 'ลบถาวร', value: true, primary: true }],
  });
  if (!ok) return;
  store.removeMed(data, m.id);
  if (!persist()) return;
  toast('ลบยาแล้ว');
  ctx.back('/log');
}

// =================================================================
//  ความดัน
// =================================================================
function photoInput(capture, inForm = false) {
  return h('input', {
    type: 'file', accept: 'image/*', capture: capture ? 'environment' : null, class: 'vh', tabindex: '-1',
    onchange: (ev) => {
      const f = ev.target.files?.[0];
      ev.target.value = '';
      if (!f) return;
      if (inForm) startPhoto(f, ++bpToken); // ถ่ายใหม่ในฟอร์ม
      else {
        pendingPhoto = f;
        ctx.go('/log/bp/new');
      }
    },
  });
}

function thumb(id, cls = 'thumb') {
  const img = h('img', { class: cls, alt: 'รูปเครื่องวัด', loading: 'lazy' });
  photos.photoUrl(id).then((u) => { if (u) img.src = u; else img.remove(); });
  return img;
}

function renderBp() {
  const root = $('#log-view');
  const list = data.bp; // ใหม่ → เก่า
  const r = list[0];
  const t = today();
  const week = store.bpStats(store.bpBetween(data, store.addDays(t, -6), t));
  fill(root,
    h('div', { class: 'bp-actions' },
      h('label', { class: 'btn btn-maroon btn-block bp-shoot' }, icon('i-camera'), h('span', null, 'ถ่ายรูปเครื่องวัด / ใบพิมพ์ผล'), photoInput(true)),
      h('p', { class: 'bp-alt' },
        h('label', { class: 'link-btn' }, 'เลือกรูปในเครื่อง', photoInput(false)),
        h('a', { class: 'link-btn', href: '#/log/bp/new' }, 'กรอกตัวเลขเอง')),
      h('p', { class: 'hint center' }, 'AI อ่านตัวเลขจากรูปให้ แล้วตรวจให้ตรงก่อนบันทึก · รูปอยู่ในเครื่องนี้เท่านั้น')),
    r ? h('a', { class: 'bp-latest', href: `#/log/bp/${encodeURIComponent(r.id)}` },
      h('div', { class: 'bp-latest-text' },
        h('small', null, `ล่าสุด · ${whenText(r.at)}`),
        h('div', { class: 'bp-big' }, h('b', null, `${r.sys}/${r.dia}`), h('span', null, 'mmHg')),
        r.pul != null && h('div', { class: 'bp-pul' }, icon('i-heart'), `ชีพจร ${r.pul} ครั้ง/นาที`),
        week && week.n > 1 && h('small', { class: 'bp-week' }, `เฉลี่ย 7 วัน ${week.sys}/${week.dia} (${week.n} ครั้ง)`)),
      r.photo && thumb(r.id, 'thumb big'))
      : h('div', { class: 'empty-card small' },
        icon('i-heart', 'empty-ic line'),
        h('h2', null, 'ยังไม่มีบันทึกความดัน'),
        h('p', null, 'ถ่ายรูปหน้าจอเครื่องวัดความดัน หรือใบที่พิมพ์ออกมาจากตู้วัดความดัน แอปจะอ่านตัวเลขและเก็บประวัติให้')),
    tipCard(),
    list.length > 0 && bpHistory(list),
    iosHint(),
  );
}

function tipCard() {
  return h('details', { class: 'info-card tip' },
    h('summary', null, icon('i-check'), 'วัดอย่างไรให้แม่น'),
    h('ul', { class: 'ticks small' },
      h('li', null, 'นั่งพัก 5 นาทีก่อนวัด หลังพิงพนัก เท้าวางราบ วางแขนบนโต๊ะให้ผ้าพันแขนอยู่ระดับหัวใจ ไม่พูดคุยระหว่างวัด'),
      h('li', null, 'ช่วงเช้า (ก่อนกินยาและอาหารเช้า) กับก่อนนอน — ช่วงละ 2 ครั้ง ห่างกัน 1 นาที'),
      h('li', null, 'วัดต่อเนื่อง 7 วันก่อนพบแพทย์ แล้วเปิดแท็บ รายงาน ให้แพทย์ดู'),
      h('li', null, 'ถ่ายรูปตรง ๆ ให้ตัวเลขใหญ่เต็มจอ ไม่มีแสงสะท้อน')),
    h('p', { class: 'source' }, 'ที่มา: แนวทางการวัดความดันโลหิตที่บ้าน สมาคมความดันโลหิตสูงแห่งประเทศไทย พ.ศ. 2565'));
}

function bpHistory(list) {
  const shown = list.slice(0, bpShown);
  const byDay = new Map();
  for (const r of shown) {
    const d = store.dayOf(r.at);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(r);
  }
  return h('section', { class: 'bp-history' },
    h('h2', null, 'ประวัติ'),
    [...byDay].map(([d, rs]) => h('div', { class: 'bp-day' },
      h('h3', null, `${dayName(d)} · ${fmtDay(d, { day: 'numeric', month: 'short', year: 'numeric' })}`),
      rs.map((r) => h('a', { class: `bp-row${isHigh(r) ? ' high' : ''}`, href: `#/log/bp/${encodeURIComponent(r.id)}` },
        h('span', { class: 'bp-time' }, fmtTime(r.at)),
        h('span', { class: 'bp-row-main' },
          h('b', null, `${r.sys}/${r.dia}`, isHigh(r) && h('span', { class: 'vh' }, ' (สูงกว่าเกณฑ์ที่บ้าน)')),
          h('small', null, [r.pul != null && `ชีพจร ${r.pul}`, r.note].filter(Boolean).join(' · '))),
        r.photo ? thumb(r.id, 'thumb') : h('span', { class: 'thumb none' }),
        icon('i-chevron', 'chev'))))),
    list.length > bpShown && h('button', {
      class: 'btn btn-ghost btn-block', type: 'button',
      onclick: () => { bpShown += 60; renderBp(); },
    }, `แสดงเพิ่ม (อีก ${list.length - bpShown} รายการ)`));
}

const isHigh = (r) => r.sys >= store.HOME_HIGH.sys || r.dia >= store.HOME_HIGH.dia;

// ---------------- ฟอร์มความดัน ----------------
const bpForm = $('#bp-form');
const bf = (name) => bpForm.elements.namedItem(name);
let bpEditing = null;
let bpBlob = null;   // รูปใหม่ (ย่อแล้ว) ที่จะเก็บตอนบันทึก
let bpRead = null;   // ค่าที่ AI อ่านได้ (เก็บไว้เทียบว่าผู้ใช้แก้ไหม)
let bpToken = 0;
let ownUrl = null;   // object URL ของรูปที่เพิ่งเลือก (ต้องคืนเมื่อเลิกใช้)
let bpTyped = false; // ผู้ใช้พิมพ์ตัวเลขเองหลังเลือกรูป → ผลจาก AI ไม่ทับ
let bpAt = null;     // { text, ms }: เวลาที่ใส่ให้ในช่อง "วัดเมื่อ" — ผู้ใช้ไม่ได้แก้ → ใช้เวลาจริงถึงวินาที

const toLocalInput = (ms) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
};
const fromLocalInput = (s) => {
  const t = new Date(s).getTime(); // "YYYY-MM-DDTHH:MM" = เวลาเครื่อง
  return Number.isFinite(t) ? t : null;
};
const digitsOnly = (s) => String(s || '').replace(/[^\d]/g, '').slice(0, 3);

function initBpForm() {
  for (const name of ['sys', 'dia', 'pul']) {
    bf(name).addEventListener('input', () => {
      const v = digitsOnly(bf(name).value);
      if (v !== bf(name).value) bf(name).value = v;
      bpTyped = true;
      bpError('');
    });
  }
  bpForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    saveBp();
  });
  $('#bp-delete').addEventListener('click', deleteBp);
  $('#bp-retake').append(photoInput(true, true));
}

function setBpPhoto(url, own = false) {
  if (ownUrl && ownUrl !== url) URL.revokeObjectURL(ownUrl);
  ownUrl = own ? url : null;
  const img = $('#bp-photo-img');
  $('#bp-photo').hidden = !url;
  if (url) img.src = url;
  else img.removeAttribute('src');
  $('#bp-marks').replaceChildren();
}

function bpStatus(text, kind = '') {
  const p = $('#bp-read');
  p.textContent = text;
  p.dataset.kind = kind;
}

export function showBpForm(key) {
  data = store.load();
  const token = ++bpToken;
  bpEditing = key === 'new' ? null : data.bp.find((r) => r.id === key) || null;
  bpBlob = null;
  bpRead = null;
  bpForm.reset();
  bpError('');
  bpStatus('');
  setBpPhoto(null);
  $('#bp-retake').hidden = true;
  const r = bpEditing;
  if (key !== 'new' && !r) {
    $('#bp-title').textContent = 'ไม่พบรายการนี้';
    bpForm.hidden = true;
    return;
  }
  bpForm.hidden = false;
  $('#bp-title').textContent = r ? 'แก้ไขค่าความดัน' : 'บันทึกความดัน';
  bf('sys').value = r ? String(r.sys) : '';
  bf('dia').value = r ? String(r.dia) : '';
  bf('pul').value = r?.pul != null ? String(r.pul) : '';
  bpAt = r ? null : { text: toLocalInput(Date.now()), ms: Date.now() };
  bf('at').value = r ? toLocalInput(r.at) : bpAt.text;
  bf('at').max = toLocalInput(Date.now() + 5 * 60000);
  bf('note').value = r ? r.note : '';
  $('#bp-more').hidden = !r;
  if (r?.photo) {
    photos.photoUrl(r.id).then((u) => { if (token === bpToken && u) setBpPhoto(u); });
  }
  if (!r && pendingPhoto) {
    const f = pendingPhoto;
    pendingPhoto = null;
    startPhoto(f, token);
  } else if (!r) {
    setTimeout(() => { if (token === bpToken) bf('sys').focus({ preventScroll: true }); }, 50);
  }
}

async function startPhoto(file, token) {
  $('#bp-retake').hidden = false;
  bpTyped = false;
  bpRead = null;
  bpStatus('กำลังเปิดรูป…', 'busy');
  let img;
  try {
    const loaded = await loadImageFile(file);
    if (token !== bpToken) return URL.revokeObjectURL(loaded.url);
    img = loaded.img;
    setBpPhoto(loaded.url, true);
    bpBlob = await photos.shrink(img);
  } catch (e) {
    if (token === bpToken) bpStatus(e?.message || 'เปิดรูปนี้ไม่ได้', 'bad');
    return;
  }
  // รูปเก่าจากเครื่อง → ใช้เวลาที่ถ่ายรูปเป็นเวลาที่วัด (ถ้าไม่เกิน 60 วัน)
  const shot = await photos.photoTime(file);
  if (token !== bpToken) return;
  if (shot && shot <= Date.now() + 5 * 60000 && Date.now() - shot < 60 * 86400000 && !bpEditing) {
    bpAt = { text: toLocalInput(shot), ms: shot };
    bf('at').value = bpAt.text;
  }

  bpStatus('กำลังอ่านตัวเลข…', 'busy');
  let r = null;
  try {
    const { readPhoto } = await import('./bpread.js');
    r = await readPhoto(img, {
      onProgress: (loaded, total) => {
        if (token === bpToken && total) bpStatus(`กำลังโหลดตัวอ่านตัวเลข ${Math.min(99, Math.round((loaded / total) * 100))}% (ครั้งแรกครั้งเดียว)`, 'busy');
      },
    });
  } catch (e) {
    console.warn('bpread:', e);
    if (token === bpToken) {
      bpStatus(navigator.onLine === false
        ? 'ต้องต่อเน็ตเพื่อโหลดตัวอ่านตัวเลข — ตอนนี้กรอกเองได้เลย'
        : 'อ่านตัวเลขอัตโนมัติไม่ได้ตอนนี้ — กรอกเองได้เลย', 'bad');
    }
    return;
  }
  if (token !== bpToken) return;
  if (!r) {
    bpStatus('อ่านตัวเลขไม่ออก — กรอกเองได้ หรือถ่ายใหม่ให้ตัวเลขใหญ่ ตรง ๆ ไม่มีแสงสะท้อน', 'bad');
    return;
  }
  bpRead = r;
  // ผู้ใช้พิมพ์เองระหว่างรอ → ไม่ทับ (เติมเฉพาะช่องที่ยังว่าง)
  const put = (name, v) => { if (v != null && (!bpTyped || !bf(name).value)) bf(name).value = String(v); };
  put('sys', r.sys);
  put('dia', r.dia);
  put('pul', r.pul);
  drawMarks(r, img.naturalWidth, img.naturalHeight);
  bpStatus(`อ่านได้ ${r.sys}/${r.dia}${r.pul != null ? ` ชีพจร ${r.pul}` : ' (หาชีพจรไม่เจอ)'} — ดูกรอบในรูปว่าตรงไหม แก้ได้ก่อนกดบันทึก`, 'ok');
}

function drawMarks(r, W, H) {
  const marks = [['sys', 'ตัวบน'], ['dia', 'ตัวล่าง'], ['pul', 'ชีพจร']].map(([k, label]) => {
    const b = r.boxes[k];
    if (!b) return null;
    const m = h('i', { class: `mark mark-${k}` }, h('span', null, label));
    Object.assign(m.style, {
      left: `${(b.x / W) * 100}%`, top: `${(b.y / H) * 100}%`, width: `${(b.w / W) * 100}%`, height: `${(b.h / H) * 100}%`,
    });
    return m;
  });
  $('#bp-marks').replaceChildren(...marks.filter(Boolean));
}

function bpError(text) {
  const p = $('#bp-error');
  p.textContent = text;
  p.hidden = !text;
}

async function saveBp() {
  const sys = Number(bf('sys').value);
  const dia = Number(bf('dia').value);
  const pulText = bf('pul').value.trim();
  const pul = pulText ? Number(pulText) : null;
  const [sLo, sHi] = store.LIMITS.sys;
  const [dLo, dHi] = store.LIMITS.dia;
  const [pLo, pHi] = store.LIMITS.pul;
  if (!sys || !dia) return bpError('ใส่ค่าตัวบนและตัวล่าง');
  if (sys < sLo || sys > sHi) return bpError(`ตัวบนควรอยู่ระหว่าง ${sLo}–${sHi}`);
  if (dia < dLo || dia > dHi) return bpError(`ตัวล่างควรอยู่ระหว่าง ${dLo}–${dHi}`);
  if (sys <= dia) return bpError('ตัวบนต้องมากกว่าตัวล่าง — สลับช่องกันหรือเปล่า?');
  if (pul != null && (pul < pLo || pul > pHi)) return bpError(`ชีพจรควรอยู่ระหว่าง ${pLo}–${pHi} (ไม่ทราบให้เว้นว่าง)`);
  let at = bpAt && bf('at').value === bpAt.text ? bpAt.ms : fromLocalInput(bf('at').value) ?? Date.now();
  if (at > Date.now() + 5 * 60000) return bpError('เวลาที่วัดเลยเวลาปัจจุบัน — ตรวจวันเวลาอีกครั้ง');
  at = Math.round(at);
  const fields = {
    sys, dia, pul, at,
    note: bf('note').value.trim(),
    read: bpRead ? { sys: bpRead.sys, dia: bpRead.dia, pul: bpRead.pul } : bpEditing?.read ?? null,
  };
  const rec = bpEditing ? store.updateBp(data, bpEditing.id, fields) : store.addBp(data, { ...fields, photo: false });
  if (!rec) return bpError('ข้อมูลไม่ถูกต้อง');
  if (!persist()) return;
  if (bpBlob) {
    try {
      await photos.putPhoto(rec.id, bpBlob);
      photos.forgetUrl(rec.id);
      store.updateBp(data, rec.id, { photo: true });
      persist();
    } catch (e) {
      toast(`บันทึกค่าแล้ว แต่เก็บรูปไม่ได้ — ${e?.message || ''}`, 4000);
    }
  }
  if (store.isVeryHigh(sys, dia)) {
    const call = await ask({
      title: 'ความดันสูงมาก',
      text: `${sys}/${dia} — นั่งพักเงียบ ๆ 5 นาทีแล้ววัดซ้ำ ถ้ายังสูงมาก หรือมีอาการ เจ็บแน่นหน้าอก หายใจลำบาก `
        + 'ปวดหัวรุนแรงทันที แขนขาอ่อนแรงหรือชาครึ่งซีก พูดไม่ชัด ตามัว ให้โทร 1669 ทันที',
      buttons: [{ label: 'โทร 1669', value: true }, { label: 'เข้าใจแล้ว', value: false, primary: true }],
    });
    if (call) location.href = 'tel:1669';
  } else {
    toast(bpEditing ? 'แก้ไขแล้ว' : `บันทึก ${sys}/${dia} แล้ว`);
  }
  if (onPage('log-bp')) ctx.back('/log/bp'); // ระหว่างกล่องเตือน ผู้ใช้อาจกดย้อนกลับไปเองแล้ว
}

const onPage = (name) => !document.querySelector(`[data-page="${name}"]`)?.hidden;

async function deleteBp() {
  const r = bpEditing;
  if (!r) return;
  const ok = await ask({
    title: `ลบ ${r.sys}/${r.dia} (${whenText(r.at)})?`,
    text: 'ลบถาวร รวมรูปที่แนบไว้',
    buttons: [{ label: 'ไม่ลบ', value: false }, { label: 'ลบ', value: true, primary: true }],
  });
  if (!ok) return;
  store.removeBp(data, r.id);
  if (!persist()) return;
  photos.deletePhoto(r.id);
  photos.forgetUrl(r.id);
  toast('ลบแล้ว');
  ctx.back('/log/bp');
}

// =================================================================
//  รายงาน
// =================================================================
const RANGES = [['7', '7 วัน'], ['30', '30 วัน'], ['90', '90 วัน'], ['all', 'ทั้งหมด'], ['custom', 'เลือกวันเอง']];

function reportRange() {
  const t = today();
  if (report.kind === 'custom' && store.isDay(report.from) && store.isDay(report.to)) {
    return report.from <= report.to ? { from: report.from, to: report.to } : { from: report.to, to: report.from };
  }
  if (report.kind === 'all' || report.kind === 'custom') {
    const starts = [...data.meds.map((m) => m.start), ...data.bp.map((r) => store.dayOf(r.at))].filter((d) => d <= t);
    const from = starts.length ? starts.reduce((a, b) => (a < b ? a : b)) : t;
    return { from, to: t };
  }
  return { from: store.addDays(t, -(Number(report.kind) - 1)), to: t };
}

function renderReport() {
  const root = $('#log-view');
  const { from, to } = reportRange();
  const t = today();
  if (report.kind === 'custom' && !store.isDay(report.from)) Object.assign(report, { from, to });

  const tools = h('div', { class: 'report-tools no-print' },
    h('div', { class: 'gchips', role: 'group', 'aria-label': 'ช่วงเวลา' },
      RANGES.map(([k, label]) => h('button', {
        class: `gchip${report.kind === k ? ' on' : ''}`, type: 'button', 'aria-pressed': String(report.kind === k),
        onclick: () => { report.kind = k; renderReport(); },
      }, label))),
    report.kind === 'custom' && h('div', { class: 'field-row custom-range' },
      h('label', { class: 'field' }, h('span', null, 'ตั้งแต่'), h('input', {
        type: 'date', value: report.from, max: t,
        onchange: (ev) => { report.from = ev.target.value; renderReport(); },
      })),
      h('label', { class: 'field' }, h('span', null, 'ถึง'), h('input', {
        type: 'date', value: report.to, max: t,
        onchange: (ev) => { report.to = ev.target.value; renderReport(); },
      }))),
    h('button', { class: 'btn btn-maroon btn-block', type: 'button', onclick: printReport }, icon('i-print'), 'พิมพ์ / บันทึกเป็น PDF'));

  const days = store.daysBetween(from, to) + 1;
  const p = getProfile();
  fill(root, tools, h('article', { class: 'report', id: 'report' },
    h('header', { class: 'report-head' },
      h('h2', null, 'สรุปการกินยาและความดันโลหิต'),
      h('p', { class: 'report-range' }, `${rangeText(from, to)} (${days} วัน)`),
      profileBlock(p)),
    bpSection(from, to),
    medSection(from, to, t),
    h('footer', { class: 'report-foot' },
      h('p', null, 'ผู้ใช้บันทึกเองในแอป ProDrug — ค่าความดันจากเครื่องวัดที่บ้าน (ตัวเลขที่ AI อ่านจากรูป ผู้ใช้ตรวจและแก้ก่อนบันทึก) · '
        + 'การกินยา: นับจากการกด "กินแล้ว" ในแอป'),
      h('p', null, `เกณฑ์ความดันที่บ้าน (ค่าเฉลี่ย): ตั้งแต่ ${store.HOME_HIGH.sys}/${store.HOME_HIGH.dia} mmHg = สูง · `
        + `${store.HOME_HIGH_NORMAL.sys}–${store.HOME_HIGH.sys - 1}/${store.HOME_HIGH_NORMAL.dia}–${store.HOME_HIGH.dia - 1} = ค่อนข้างสูง `
        + '— แนวทางการวัดความดันโลหิตที่บ้าน สมาคมความดันโลหิตสูงแห่งประเทศไทย พ.ศ. 2565'),
      h('p', null, `พิมพ์เมื่อ ${new Date().toLocaleString(TH, { dateStyle: 'medium', timeStyle: 'short' })} น.`))));
}

function ageOf(birth) {
  const b = store.isDay(birth) ? store.parseDay(birth) : null;
  if (!b) return null;
  const now = new Date();
  let y = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) y--;
  return y >= 0 && y < 130 ? y : null;
}

function profileBlock(p) {
  if (!p) {
    return h('p', { class: 'hint no-print' }, 'ใส่ชื่อ อายุ และยาที่แพ้ได้ที่แท็บ ', h('a', { href: '#/card', 'data-tab': 'card' }, 'บัตรประจำตัว'),
      ' — จะขึ้นที่หัวรายงานนี้');
  }
  const age = ageOf(p.birth);
  const allergies = allergiesOf(p);
  const item = (label, value, cls = '') => value && h('div', { class: `rp ${cls}` }, h('small', null, label), h('span', null, value));
  return h('div', { class: 'report-person' },
    item('ชื่อ', p.name || '–'),
    item('อายุ', age != null ? `${age} ปี` : ''),
    item('แพ้ยา', p.noAllergy ? 'ไม่มีประวัติแพ้ยา' : allergies.length ? allergies.join(', ') : 'ไม่ได้บันทึก', allergies.length ? 'bad' : ''),
    item('โรคประจำตัว', p.diseases));
}

const LEVEL_TEXT = { high: 'สูง', 'high-normal': 'ค่อนข้างสูง', normal: 'ปกติ' };

function bpSection(from, to) {
  const list = store.bpBetween(data, from, to);
  const head = h('h3', null, icon('i-heart'), 'ความดันโลหิต');
  if (!list.length) return h('section', { class: 'report-sec' }, head, h('p', { class: 'muted' }, 'ไม่มีการวัดความดันในช่วงนี้'));
  const s = store.bpStats(list);
  const level = store.homeLevel(s.sys, s.dia);
  const tile = (label, value, sub, cls = '') => h('div', { class: `tile ${cls}` }, h('small', null, label), h('b', null, value), sub && h('span', null, sub));
  const half = (x, label) => (x.n ? tile(label, `${x.sys}/${x.dia}`, `${x.n} ครั้ง${x.pul ? ` · ชีพจร ${x.pul}` : ''}`) : null);
  return h('section', { class: 'report-sec' }, head,
    h('div', { class: 'tiles' },
      tile('ค่าเฉลี่ย', `${s.sys}/${s.dia}`, `mmHg · ${LEVEL_TEXT[level]}`, `lv-${level}`),
      tile('ชีพจรเฉลี่ย', s.pul != null ? String(s.pul) : '–', 'ครั้ง/นาที'),
      tile('วัดทั้งหมด', `${s.n} ครั้ง`, `${s.days} วัน`),
      half(s.morning, 'เฉลี่ยตอนเช้า'),
      half(s.evening, 'เฉลี่ยบ่าย–กลางคืน'),
      tile(`ตั้งแต่ ${store.HOME_HIGH.sys}/${store.HOME_HIGH.dia}`, `${s.high} ครั้ง`, pct(s.high / s.n), s.high ? 'lv-high' : ''),
      tile('สูงสุด', `${s.max.sys}/${s.max.dia}`, whenText(s.max.at)),
      tile('ต่ำสุด', `${s.min.sys}/${s.min.dia}`, whenText(s.min.at))),
    bpChart(list, store.parseDay(from).getTime(), store.parseDay(store.addDays(to, 1)).getTime()),
    h('details', { class: 'report-more' },
      h('summary', null, `ค่าที่วัดทั้งหมด (${list.length} ครั้ง)`),
      h('table', { class: 'report-table' },
        h('thead', null, h('tr', null, h('th', null, 'วันที่'), h('th', null, 'เวลา'), h('th', null, 'ตัวบน/ตัวล่าง'), h('th', null, 'ชีพจร'), h('th', null, 'หมายเหตุ'))),
        h('tbody', null, list.map((r) => h('tr', { class: isHigh(r) ? 'high' : null },
          h('td', null, fmtDay(store.dayOf(r.at), { day: 'numeric', month: 'short', year: '2-digit' })),
          h('td', null, fmtTime(r.at)),
          h('td', null, h('b', null, `${r.sys}/${r.dia}`)),
          h('td', null, r.pul ?? ''),
          h('td', null, r.note)))))));
}

function svg(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

/** กราฟเส้นตัวบน/ตัวล่างตามเวลา + เส้นเกณฑ์ 135/85 */
function bpChart(list, t0, t1) {
  const W = 480;
  const H = 230;
  const L = 32;
  const R = 8;
  const T = 14;
  const B = 28;
  const yMax = Math.max(160, Math.ceil((Math.max(...list.map((r) => r.sys)) + 5) / 20) * 20);
  const yMin = Math.min(60, Math.floor((Math.min(...list.map((r) => r.dia)) - 5) / 20) * 20);
  const x = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R);
  const y = (v) => T + ((yMax - v) / (yMax - yMin)) * (H - T - B);
  const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bp-chart', role: 'img', 'aria-label': 'กราฟความดันตัวบนและตัวล่างตามวันที่' });
  for (let v = yMin; v <= yMax; v += 20) {
    g.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }),
      svg('text', { x: L - 6, y: y(v) + 4, class: 'ylab', 'text-anchor': 'end' }, v));
  }
  for (const [v, cls] of [[store.HOME_HIGH.sys, 'ref sys'], [store.HOME_HIGH.dia, 'ref dia']]) {
    g.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: cls }),
      svg('text', { x: W - R - 2, y: y(v) - 4, class: `reflab ${cls}`, 'text-anchor': 'end' }, v));
  }
  // วันที่ใต้กราฟ ไม่เกิน ~5 ป้าย
  const days = Math.max(1, Math.round((t1 - t0) / 86400000));
  const step = Math.max(1, Math.ceil(days / 5));
  for (let i = 0; i < days; i += step) {
    const t = t0 + i * 86400000;
    g.append(svg('text', { x: x(t + 43200000), y: H - 10, class: 'xlab', 'text-anchor': 'middle' },
      new Date(t).toLocaleDateString(TH, { day: 'numeric', month: 'short' })));
  }
  for (const [k, cls] of [['sys', 'sys'], ['dia', 'dia']]) {
    const pts = list.map((r) => `${x(r.at).toFixed(1)},${y(r[k]).toFixed(1)}`).join(' ');
    if (list.length > 1) g.append(svg('polyline', { points: pts, class: `line ${cls}` }));
    for (const r of list) g.append(svg('circle', { cx: x(r.at).toFixed(1), cy: y(r[k]).toFixed(1), r: list.length > 60 ? 1.8 : 3, class: `pt ${cls}` }));
  }
  return h('figure', { class: 'chart' }, g,
    h('figcaption', null,
      h('span', null, h('i', { class: 'key sys' }), 'ตัวบน (SYS)'),
      h('span', null, h('i', { class: 'key dia' }), 'ตัวล่าง (DIA)'),
      h('span', null, h('i', { class: 'key ref' }), `เกณฑ์ที่บ้าน ${store.HOME_HIGH.sys}/${store.HOME_HIGH.dia}`)));
}

function medSection(from, to, t) {
  const a = store.adherence(data, from, to, t);
  const head = h('h3', null, icon('i-pill'), 'การกินยา');
  if (!a.rows.length) return h('section', { class: 'report-sec' }, head, h('p', { class: 'muted' }, 'ไม่มียาที่บันทึกไว้ในช่วงนี้'));
  const counted = a.taken + a.missed;
  return h('section', { class: 'report-sec' }, head,
    h('div', { class: 'adh-sum' },
      h('b', { class: a.missed ? 'warn' : 'ok' }, a.rate == null ? '–' : pct(a.rate)),
      h('div', null,
        h('span', null, counted ? `กินแล้ว ${a.taken} จาก ${counted} ครั้ง` : 'ยังไม่ถึงเวลากิน'),
        h('span', { class: a.missed ? 'bad' : '' }, a.missed ? `ขาดยา ${a.missed} ครั้ง` : 'ไม่ขาดยาเลย'),
        a.pending > 0 && h('small', null, `วันนี้ยังไม่ได้กด ${a.pending} ครั้ง (ยังไม่นับ)`))),
    a.rows.map((r) => {
      const n = r.taken + r.missed;
      const bar = h('i');
      bar.style.width = n ? pct(r.taken / n) : '0%';
      return h('div', { class: 'adh-row' },
        h('div', { class: 'adh-head' },
          h('b', null, r.med.name),
          h('span', { class: 'adh-num' }, n ? `${r.taken}/${n}` : '–', n ? h('small', null, ` (${pct(r.taken / n)})`) : '')),
        h('p', { class: 'adh-info' }, `${scheduleText(r.med)} · ${rangeText(r.from, r.to)}`,
          r.med.stopped ? ' · หยุดยาแล้ว' : !r.med.end ? ' · กินต่อเนื่อง' : ''),
        h('div', { class: `bar${r.missed ? '' : ' all'}` }, bar),
        r.missed > 0 && h('p', { class: 'adh-missed' }, `ขาด ${r.missed} ครั้ง: `,
          missedText(r.missedList)));
    }));
}

function missedText(list) {
  const byDay = new Map();
  for (const { day: d, slot } of list) {
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(store.slotName(slot));
  }
  const parts = [...byDay].map(([d, slots]) => `${fmtDay(d, { day: 'numeric', month: 'short' })} ${slots.join(' ')}`);
  return parts.length > 14 ? `${parts.slice(0, 14).join(' · ')} · และอีก ${parts.length - 14} วัน` : parts.join(' · ');
}

const openDetails = () => { for (const d of document.querySelectorAll('#report details')) d.open = true; };
function printReport() {
  openDetails();
  window.print();
}
window.addEventListener('beforeprint', openDetails); // สั่งพิมพ์จากเมนูเบราว์เซอร์ก็ได้ตารางครบ

// ---------------- เริ่ม ----------------
initMedForm();
initBpForm();
window.addEventListener('storage', (ev) => { if (ev.key === store.KEY) refresh({ force: true }); }); // แก้จากอีกแท็บ

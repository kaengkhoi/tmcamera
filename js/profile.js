// ============================================================
//  profile.js — หน้า "บัตรประจำตัว"
//  เก็บในเครื่องนี้เท่านั้น (localStorage) ไม่ส่งไปไหน · ใช้เตือนตอนสแกนเจอยาที่แพ้
// ============================================================
import { h, icon, toast } from './ui.js';
import { norm } from './drugs.js';

const KEY = 'pnavy.profile'; // ชื่อเดิมของแอป — ห้ามเปลี่ยน ไม่งั้นข้อมูลที่ผู้ใช้บันทึกไว้ในเครื่องจะหาย
const FIELDS = ['name', 'birth', 'blood', 'weight', 'diseases', 'meds', 'contactName', 'contactPhone', 'note'];
const $ = (sel) => document.querySelector(sel);

let ctx = { back: () => history.back(), suggestions: () => [], changed: () => {} };
export function setContext(c) { ctx = { ...ctx, ...c }; }

export function getProfile() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null');
    return p && typeof p === 'object' ? p : null;
  } catch {
    return null;
  }
}

/** รายชื่อยาที่แพ้ (ว่าง = ไม่มี/ไม่ได้บันทึก) */
export function allergiesOf(p = getProfile()) {
  if (!p || p.noAllergy || !Array.isArray(p.allergies)) return [];
  return p.allergies.map((a) => String(a).trim()).filter(Boolean);
}

function ageOf(birth) {
  const b = new Date(`${birth}T00:00:00`);
  if (!birth || Number.isNaN(b.getTime())) return null;
  const now = new Date();
  let y = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) y--;
  return y >= 0 && y < 130 ? y : null;
}

const thaiDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });

// ---------------- ดูบัตร ----------------
export function showCard() {
  const root = $('#card-view');
  const p = getProfile();
  if (!p) {
    root.replaceChildren(h('div', { class: 'empty-card' },
      icon('t-card', 'empty-ic'),
      h('h2', null, 'ยังไม่มีบัตรประจำตัว'),
      h('p', null, 'บันทึกยาที่แพ้ โรคประจำตัว และเบอร์ติดต่อฉุกเฉิน ไว้เปิดให้แพทย์หรือเภสัชกรดู — แอปจะเตือนเมื่อสแกนเจอยาที่คุณแพ้'),
      h('a', { class: 'btn btn-maroon', href: '#/card/edit' }, icon('i-plus'), 'สร้างบัตรประจำตัว'),
      h('p', { class: 'privacy' }, icon('i-lock'), 'ข้อมูลเก็บในเครื่องนี้เท่านั้น ไม่ถูกส่งไปไหน')));
    return;
  }

  const age = ageOf(p.birth);
  const allergies = allergiesOf(p);
  const fact = (label, value, sub) => h('div', { class: 'fact' }, h('small', null, label), h('b', null, value), sub && h('span', { class: 'sub' }, sub));
  const sec = (title, text) => text && h('section', { class: 'idcard-sec' }, h('h3', null, title), h('p', null, text));
  const phone = String(p.contactPhone || '').replace(/[^\d+]/g, '');

  root.replaceChildren(
    h('article', { class: 'idcard' },
      h('div', { class: 'idcard-band' }, h('span', { class: 'hearts', 'aria-hidden': 'true' }, '♥♥♥'), h('span', null, 'บัตรประจำตัว')),
      h('div', { class: 'idcard-main' },
        h('div', { class: 'idcard-name' }, p.name || 'ไม่ได้ใส่ชื่อ'),
        h('div', { class: 'facts' },
          fact('อายุ', age != null ? `${age} ปี` : '–', p.birth && age != null ? `เกิด ${thaiDate(p.birth)}` : ''),
          fact('กรุ๊ปเลือด', p.blood || 'ไม่ทราบ'),
          fact('น้ำหนัก', p.weight ? `${p.weight} กก.` : '–'))),
      h('section', { class: 'idcard-sec danger' },
        h('h3', null, icon('i-warn'), 'แพ้ยา'),
        p.noAllergy ? h('p', null, 'ไม่มีประวัติแพ้ยา')
          : allergies.length ? h('div', { class: 'chips' }, allergies.map((a) => h('span', { class: 'chip chip-bad' }, a)))
            : h('p', { class: 'muted' }, 'ยังไม่ได้บันทึก')),
      sec('โรคประจำตัว', p.diseases),
      sec('ยาที่ใช้ประจำ', p.meds),
      (p.contactName || phone) && h('section', { class: 'idcard-sec' },
        h('h3', null, 'ติดต่อฉุกเฉิน'),
        h('p', null, p.contactName || '', p.contactName && phone ? ' · ' : '', phone && h('a', { href: `tel:${phone}` }, p.contactPhone))),
      sec('หมายเหตุ', p.note)),
    h('a', { class: 'btn btn-maroon btn-block', href: '#/card/edit' }, icon('i-edit'), 'แก้ไขข้อมูล'),
    h('p', { class: 'privacy' }, icon('i-lock'), 'ข้อมูลเก็บในเครื่องนี้เท่านั้น ไม่ถูกส่งไปไหน'),
    h('div', { class: 'card-actions' }, h('button', { class: 'link-btn danger', type: 'button', onclick: removeCard }, 'ลบบัตรนี้')),
  );
}

function removeCard() {
  if (!confirm('ลบบัตรประจำตัวในเครื่องนี้?\nข้อมูลจะหายถาวร')) return;
  try { localStorage.removeItem(KEY); } catch { /* ไม่มีอะไรให้ลบ */ }
  toast('ลบบัตรประจำตัวแล้ว');
  ctx.changed();
  showCard();
}

// ---------------- แก้ไขบัตร ----------------
const form = $('#card-form');
const field = (name) => form.elements.namedItem(name);
let draft = []; // ยาที่แพ้ระหว่างแก้

export function showForm() {
  const p = getProfile() || {};
  for (const name of FIELDS) field(name).value = p[name] ?? '';
  field('noAllergy').checked = !!p.noAllergy;
  draft = Array.isArray(p.allergies) ? p.allergies.map(String) : [];
  $('#allergy-input').value = '';
  renderAllergies();
}

function renderAllergies() {
  const box = $('#allergy-chips');
  const input = $('#allergy-input');
  for (const c of box.querySelectorAll('.chip')) c.remove();
  draft.forEach((a, i) => {
    box.insertBefore(h('span', { class: 'chip chip-bad' }, a,
      h('button', {
        class: 'chip-x', type: 'button', 'aria-label': `ลบ ${a}`,
        onclick: () => { draft.splice(i, 1); renderAllergies(); },
      }, '×')), input);
  });
  const have = new Set(draft.map(norm));
  $('#allergy-suggest').replaceChildren(...ctx.suggestions()
    .filter((t) => !have.has(norm(t))).slice(0, 12)
    .map((t) => h('button', { type: 'button', onclick: () => addAllergy(t) }, `+ ${t}`)));
  const none = field('noAllergy').checked;
  box.classList.toggle('off', none);
  $('#allergy-suggest').classList.toggle('off', none);
}

function addAllergy(text) {
  const t = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  $('#allergy-input').value = '';
  if (!t) return;
  if (!draft.some((a) => norm(a) === norm(t))) draft.push(t);
  field('noAllergy').checked = false;
  renderAllergies();
}

$('#allergy-add').addEventListener('click', () => {
  addAllergy($('#allergy-input').value);
  $('#allergy-input').focus();
});
$('#allergy-input').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' || ev.key === ',') {
    ev.preventDefault();
    addAllergy(ev.target.value);
  }
});
field('noAllergy').addEventListener('change', renderAllergies);

form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  addAllergy($('#allergy-input').value); // พิมพ์ค้างไว้แต่ยังไม่กดเพิ่ม → นับด้วย
  const p = {};
  for (const name of FIELDS) p[name] = String(field(name).value || '').trim();
  const w = Number(p.weight);
  p.weight = w > 0 && w < 400 ? String(Math.round(w * 10) / 10) : '';
  p.noAllergy = field('noAllergy').checked;
  p.allergies = p.noAllergy ? [] : [...draft];
  p.updated = new Date().toISOString();
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    toast('บันทึกไม่ได้ — เบราว์เซอร์ไม่ให้เก็บข้อมูล (โหมดส่วนตัว?)');
    return;
  }
  toast('บันทึกบัตรประจำตัวแล้ว');
  ctx.changed();
  ctx.back('/card');
});

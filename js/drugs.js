// ============================================================
//  drugs.js — หน้า "ข้อมูลยา" + เทียบกับยาที่ผู้ใช้แพ้
//  ข้อมูลยาอยู่ที่ data/drugs.json — เพิ่ม/แก้ผ่านสตูดิโอในคอม (แท็บ 💊 ข้อมูลยา) ไม่ต้องแก้โค้ด
//  ยาที่เภสัชกรยังไม่ตรวจ (checked ไม่ใช่ true) ยังแสดง แต่มีหมายเหตุกำกับ
// ============================================================
import { h, icon, pillSvg, keepWords } from './ui.js';

const DATA_URL = 'data/drugs.json';
const $ = (sel) => document.querySelector(sel);

let data = { drugs: [], allergyHints: [] };
let error = null;
let loaded = false;
let loading = null;
let current = null; // หน้าที่แสดงอยู่: { kind: 'list' } | { kind: 'detail', key }

// แอปบอกข้อมูลจากส่วนอื่น: ชื่อที่ AI รู้จัก + ยาที่ผู้ใช้แพ้
let ctx = { labels: () => [], allergies: () => [] };
export function setContext(c) { ctx = { ...ctx, ...c }; }

/** ทำให้เทียบชื่อได้: ตัวเล็ก ไม่สนช่องว่าง/ขีด/วงเล็บ */
export const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase()
  .replace(/[\s​\-–—_.,:;/\\()[\]{}"'“”‘’]+/g, '');

const str = (v) => (v == null ? '' : String(v).trim());
const list = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []);

function clean(raw) {
  const drugs = [];
  const ids = new Set();
  (Array.isArray(raw?.drugs) ? raw.drugs : []).forEach((d, i) => {
    if (!d || typeof d !== 'object' || !(d.label || d.name)) return;
    let id = str(d.id || d.label || d.name);
    if (ids.has(id)) id = `${id}-${i}`;
    ids.add(id);
    drugs.push({
      ...d,
      id,
      label: str(d.label || d.name),
      name: str(d.name || d.label),
      en: str(d.en),
      group: str(d.group),
      type: str(d.type),
      warn: list(d.warn),
      side: list(d.side),
      keys: list(d.keys),
      checked: d.checked === true || !!str(d.checkedBy), // checkedBy = แบบเก่า (ชื่อผู้ตรวจ)
      source: str(d.source),
    });
  });
  return { drugs, allergyHints: list(raw?.allergyHints) };
}

export function loadDrugs() {
  loading ||= fetch(DATA_URL, { cache: 'no-cache' })
    .then((r) => {
      if (!r.ok) throw new Error(`โหลดไฟล์ไม่ได้ (HTTP ${r.status})`);
      return r.text();
    })
    .then((text) => {
      try {
        data = clean(JSON.parse(text));
      } catch (e) {
        throw new Error(`ไฟล์รูปแบบผิด — ${e.message}`);
      }
    })
    .catch((e) => {
      error = e;
      console.error('data/drugs.json:', e);
    })
    .then(() => {
      loaded = true;
      refresh();
    });
  return loading;
}

export const isLoaded = () => loaded;

/** ยาจาก id หรือชื่อที่ AI รู้จัก (label) — ไม่เจอ = null */
export function findDrug(key) {
  if (key == null || key === '') return null;
  const byId = data.drugs.find((d) => d.id === key);
  if (byId) return byId;
  const n = norm(key);
  if (!n) return null;
  return data.drugs.find((d) => norm(d.label) === n)
    || data.drugs.find((d) => norm(d.name) === n)
    || data.drugs.find((d) => d.keys.some((k) => norm(k) === n))
    || null;
}

/**
 * ยาที่แพ้ (จากบัตรประจำตัว) ที่ตรงกับยานี้ → [] = ไม่แพ้
 * เทียบแบบคำหนึ่งอยู่ในอีกคำ เช่น แพ้ "เพนิซิลลิน" ↔ keys ของอะม็อกซีซิลลิน, แพ้ "พารา" ↔ พาราเซตามอล
 * ยาที่ไม่มีข้อมูล เทียบกับชื่อที่ AI ทายตรง ๆ
 */
export function allergyHits(allergies, drug, label = '') {
  if (!allergies?.length) return [];
  const keys = (drug ? [drug.label, drug.name, drug.en, ...drug.keys] : [label])
    .map(norm).filter((k) => k.length >= 3);
  return allergies.filter((a) => {
    const x = norm(a);
    return x.length >= 3 && keys.some((k) => x.includes(k) || k.includes(x));
  });
}

/** คำแนะนำในช่อง "ยาที่แพ้" ของบัตรประจำตัว */
export function allergySuggestions() {
  return [...new Set([...data.allergyHints, ...data.drugs.map((d) => d.label)])];
}

/** ข้อมูลเปลี่ยน (โหลดเสร็จ / AI พร้อม / แก้บัตร) → วาดหน้าที่เปิดอยู่ใหม่ */
export function refresh() {
  if (current?.kind === 'list') renderList();
  else if (current?.kind === 'detail') renderDetail(current.key);
}

// ---------------- รายการยา ----------------
export function showList() {
  current = { kind: 'list' };
  renderList();
}

function drugPic(d, big = false) {
  const box = h('span', { class: big ? 'drug-pic big' : 'drug-pic' });
  if (d?.photo) box.append(h('img', { src: d.photo, alt: '', loading: 'lazy' }));
  else box.append(pillSvg(d?.pill));
  return box;
}

const drugHref = (key) => `#/drug/${encodeURIComponent(key)}`;

function renderList() {
  const ul = $('#drug-list');
  const hint = $('#drug-hint');
  const more = $('#more-labels');
  if (!loaded) {
    hint.textContent = 'กำลังโหลดข้อมูลยา…';
    ul.replaceChildren();
    more.hidden = true;
    return;
  }
  if (error) {
    hint.textContent = '';
    ul.replaceChildren(h('li', { class: 'empty' }, `อ่านข้อมูลยาไม่ได้: ${error.message}`));
    more.hidden = true;
    return;
  }
  const q = norm($('#drug-q').value);
  const labels = ctx.labels();
  const scannable = new Set(labels.map(norm));
  const allergies = ctx.allergies();
  const shown = data.drugs.filter((d) => !q
    || [d.label, d.name, d.en, d.group, ...d.keys].some((t) => norm(t).includes(q)));

  hint.textContent = q
    ? `พบ ${shown.length} จาก ${data.drugs.length} รายการ`
    : `${data.drugs.length} รายการ · แตะเพื่อดูรายละเอียด`;
  ul.replaceChildren(...(shown.length ? shown.map((d) => {
    const allergic = allergyHits(allergies, d).length > 0;
    return h('li', null, h('a', { class: allergic ? 'drug-item allergic' : 'drug-item', href: drugHref(d.id) },
      drugPic(d),
      h('span', { class: 'drug-text' },
        h('span', { class: 'drug-name' }, ...keepWords(d.name)),
        d.en && h('span', { class: 'drug-en' }, d.en),
        h('span', { class: 'tags' },
          allergic && h('span', { class: 'tag tag-bad' }, 'คุณแพ้ยานี้'),
          d.group && h('span', { class: 'tag' }, d.group),
          scannable.has(norm(d.label)) && h('span', { class: 'tag tag-ai' }, 'AI สแกนได้'),
          !d.checked && h('span', { class: 'tag tag-note' }, 'รอเภสัชกรตรวจ'))),
      icon('i-chevron', 'chev')));
  }) : [h('li', { class: 'empty' }, 'ไม่พบยาที่ค้นหา')]));

  // ชื่อที่ AI สแกนได้ แต่ยังไม่มีข้อมูลยา
  const missing = labels.filter((l) => !findDrug(l));
  more.hidden = !missing.length || !!q;
  $('#more-labels-title').textContent = `AI สแกนได้ แต่ยังไม่มีข้อมูล (${missing.length})`;
  $('#more-labels-list').replaceChildren(...missing.map((l) => h('li', null, h('a', { class: 'chip', href: drugHref(l) }, l))));
}

// ---------------- รายละเอียดยา ----------------
export function showDetail(key) {
  current = { kind: 'detail', key };
  renderDetail(key);
}

function section(title, body, { cls = '', ic = '' } = {}) {
  const items = Array.isArray(body) ? body.filter(Boolean) : body ? [body] : [];
  if (!items.length) return null;
  return h('section', { class: `info-card ${cls}` },
    h('h2', null, ic && icon(ic), title),
    Array.isArray(body) ? h('ul', null, items.map((t) => h('li', null, t))) : h('p', null, body));
}

function renderDetail(key) {
  const root = $('#drug-detail');
  if (!loaded) {
    root.replaceChildren(h('p', { class: 'hint' }, 'กำลังโหลดข้อมูลยา…'));
    return;
  }
  const d = findDrug(key);
  const name = d ? d.name : key;
  const scannable = ctx.labels().some((l) => norm(l) === norm(d ? d.label : key));
  const hits = allergyHits(ctx.allergies(), d, key);

  const hero = h('div', { class: 'drug-hero' },
    drugPic(d, true),
    h('div', null,
      h('h1', null, ...keepWords(name)),
      d?.en && h('div', { class: 'drug-en' }, d.en),
      h('div', { class: 'tags' },
        d?.group && h('span', { class: 'tag' }, d.group),
        d?.type && h('span', { class: 'tag tag-type' }, d.type),
        scannable && h('span', { class: 'tag tag-ai' }, 'AI สแกนได้'))));
  const alert = hits.length > 0 && h('div', { class: 'alert-bad', role: 'alert' },
    icon('i-warn'),
    h('span', null, `คุณบันทึกว่าแพ้ "${hits.join('", "')}" — ห้ามใช้ยานี้ ปรึกษาแพทย์หรือเภสัชกร`));

  if (!d) {
    root.replaceChildren(hero, alert || '',
      h('section', { class: 'info-card' },
        h('h2', null, 'ยังไม่มีข้อมูลยานี้'),
        h('p', null, 'ผู้ดูแลแอปเพิ่มข้อมูลยาได้ที่สตูดิโอในคอม (แท็บ ข้อมูลยา)')));
    return;
  }
  root.replaceChildren(...[
    hero,
    alert,
    !d.checked && h('p', { class: 'checked note', role: 'note' }, icon('i-warn'),
      'หมายเหตุ: ข้อมูลยานี้ยังไม่ผ่านการตรวจจากเภสัชกร ใช้เป็นข้อมูลเบื้องต้นเท่านั้น'),
    section('ใช้สำหรับ', d.use),
    section('วิธีใช้ทั่วไป', d.how),
    section('ข้อควรระวัง', d.warn, { cls: 'warn', ic: 'i-warn' }),
    section('อาการไม่พึงประสงค์', d.side),
    section('ลักษณะเม็ดยา', d.looks),
    section('การเก็บรักษา', d.keep),
    d.checked && h('p', { class: 'checked ok' }, icon('i-check'),
      `ตรวจข้อมูลโดยเภสัชกรแล้ว${d.source ? ` · แหล่งข้อมูล: ${d.source}` : ''}`),
    !d.checked && d.source && h('p', { class: 'source' }, `แหล่งข้อมูล: ${d.source}`),
    h('p', { class: 'fine-print' }, 'ยาหน้าตาคล้ายกันอาจเป็นคนละตัว — ดูชื่อยาบนแผงหรือฉลากทุกครั้ง และถามเภสัชกรก่อนใช้'),
  ].filter(Boolean));
}

// ค้นหา: พิมพ์แล้วกรองทันที
$('#drug-q')?.addEventListener('input', () => { if (current?.kind === 'list') renderList(); });

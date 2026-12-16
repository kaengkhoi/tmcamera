// ============================================================
//  drugs.js — หน้า "ข้อมูลยา" + เทียบกับยาที่ผู้ใช้แพ้
//  ข้อมูลยาอยู่ที่ data/drugs.json — เพิ่ม/แก้ผ่านสตูดิโอในคอม (แท็บ 💊 ข้อมูลยา) ไม่ต้องแก้โค้ด
//  ยาที่เภสัชกรยังไม่ตรวจ (checked ไม่ใช่ true) ยังแสดง แต่มีหมายเหตุกำกับ
//  ยาที่ไม่มี label = ข้อมูลอย่างเดียว (ยังไม่ได้สอน AI) ค้นหา/เปิดดูได้ แต่สแกนไม่เจอ
// ============================================================
import { h, icon, pillSvg, keepWords } from './ui.js';

const DATA_URL = 'data/drugs.json';
const $ = (sel) => document.querySelector(sel);

let data = { drugs: [], allergyHints: [] };
let error = null;
let loaded = false;
let loading = null;
let current = null; // หน้าที่แสดงอยู่: { kind: 'list' } | { kind: 'detail', key }
let group = '';     // กลุ่มยาที่กรองอยู่ ('' = ทั้งหมด)

// แอปบอกข้อมูลจากส่วนอื่น: ชื่อที่ AI รู้จัก + ยาที่ผู้ใช้แพ้
let ctx = { labels: () => [], allergies: () => [] };
export function setContext(c) { ctx = { ...ctx, ...c }; }

/** ทำให้เทียบชื่อได้: ตัวเล็ก ไม่สนช่องว่าง/ขีด/วงเล็บ */
export const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase()
  .replace(/[\s​\-–—_.,:;/\\()[\]{}"'“”‘’]+/g, '');

const str = (v) => (v == null ? '' : String(v).trim());
const list = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []);

// เวลากินยา (ตัวเลือกเดียวกับสตูดิโอ) → ไอคอน + คำอธิบายสั้น
const WHEN_ICON = {
  'ก่อนอาหาร': 'i-bowl', 'พร้อมอาหาร': 'i-bowl', 'หลังอาหาร': 'i-bowl', 'หลังอาหารทันที': 'i-bowl',
  'ก่อนนอน': 'i-moon', 'เมื่อมีอาการ': 'i-thermo', 'เวลาใดก็ได้': 'i-clock',
};
const WHEN_NOTE = { 'เวลาใดก็ได้': 'ไม่ต้องอิงมื้ออาหาร' };

// ประเภทยา → ซื้อที่ไหน ใครจ่าย (ตาม พ.ร.บ.ยา)
const TYPE_NOTE = {
  'ยาสามัญประจำบ้าน': 'ซื้อใช้เองได้ ร้านค้าทั่วไปขายได้ — ใช้ตามฉลากอย่างเคร่งครัด',
  'ซื้อที่ร้านยา ให้เภสัชกรแนะนำ': 'ไม่ใช่ยาสามัญประจำบ้าน — ซื้อที่ร้านยาที่มีเภสัชกร ให้เภสัชกรซักอาการและแนะนำขนาดยา · ถ้าบนกล่องมีคำว่า "ยาอันตราย" (ตัวสีแดง) ต้องให้เภสัชกรเป็นผู้จ่าย',
  'ยาอันตราย': 'ต้องซื้อที่ร้านยาที่มีเภสัชกร และให้เภสัชกรเป็นผู้จ่าย (บนกล่องมีคำว่า "ยาอันตราย" ตัวสีแดง)',
  'ยาควบคุมพิเศษ': 'ใช้ตามคำสั่งของแพทย์ (บนกล่องมีคำว่า "ยาควบคุมพิเศษ" ตัวสีแดง)',
};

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
      label: str(d.label), // ว่าง = ยังไม่ได้สอน AI (ข้อมูลอย่างเดียว)
      name: str(d.name || d.label),
      en: str(d.en),
      group: str(d.group),
      type: str(d.type),
      use: str(d.use),
      how: str(d.how),
      when: list(d.when),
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

/** ยาทั้งหมดที่มีข้อมูล (ใช้แนะนำชื่อยาในหน้า บันทึกประวัติ) */
export const allDrugs = () => data.drugs;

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
  return [...new Set([...data.allergyHints, ...data.drugs.map((d) => d.label).filter(Boolean)])];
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

/** ปุ่มกรองกลุ่มยา (แถวเลื่อนซ้ายขวาได้) — สร้างใหม่เฉพาะตอนรายชื่อกลุ่มเปลี่ยน จะได้ไม่เด้งกลับซ้ายสุด */
function renderGroups(groups) {
  const box = $('#drug-groups');
  if (!box) return;
  const sig = groups.join('\n');
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.replaceChildren(...['', ...groups].map((g) => h('button', {
      type: 'button',
      class: 'gchip',
      'data-group': g,
      onclick: () => {
        group = group === g ? '' : g;
        renderList();
      },
    }, g || 'ทั้งหมด')));
  }
  box.hidden = groups.length < 2;
  for (const b of box.children) {
    const on = b.dataset.group === group;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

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
  const groups = [...new Set(data.drugs.map((d) => d.group).filter(Boolean))];
  if (group && !groups.includes(group)) group = '';
  renderGroups(groups);

  const q = norm($('#drug-q').value);
  const labels = ctx.labels();
  const scannable = new Set(labels.map(norm));
  const allergies = ctx.allergies();
  const shown = data.drugs.filter((d) => (!group || d.group === group)
    && (!q || [d.label, d.name, d.en, d.group, d.use, ...d.keys].some((t) => norm(t).includes(q))));

  hint.textContent = q || group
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
          d.group && !group && h('span', { class: 'tag' }, d.group),
          d.label && scannable.has(norm(d.label)) && h('span', { class: 'tag tag-ai' }, 'AI สแกนได้'),
          !d.checked && h('span', { class: 'tag tag-note' }, 'รอเภสัชกรตรวจ'))),
      icon('i-chevron', 'chev')));
  }) : [h('li', { class: 'empty' }, q ? 'ไม่พบยาที่ค้นหา' : 'ไม่มียาในกลุ่มนี้')]));

  // ชื่อที่ AI สแกนได้ แต่ยังไม่มีข้อมูลยา
  const missing = labels.filter((l) => !findDrug(l));
  more.hidden = !missing.length || !!q || !!group;
  $('#more-labels-title').textContent = `AI สแกนได้ แต่ยังไม่มีข้อมูล (${missing.length})`;
  $('#more-labels-list').replaceChildren(...missing.map((l) => h('li', null, h('a', { class: 'chip', href: drugHref(l) }, l))));
}

// ---------------- รายละเอียดยา ----------------
export function showDetail(key) {
  current = { kind: 'detail', key };
  renderDetail(key);
}

/** ข้อความที่คั่นด้วย " · " → แยกเป็นข้อ อ่านง่ายกว่าย่อหน้ายาว */
const steps = (text) => str(text).split(/\s+·\s+/).filter(Boolean);

function section(title, body, { cls = '', ic = '' } = {}) {
  const items = Array.isArray(body) ? body.filter(Boolean) : body ? [body] : [];
  if (!items.length) return null;
  return h('section', { class: `info-card ${cls}` },
    h('h2', null, ic && icon(ic), title),
    Array.isArray(body) ? h('ul', null, items.map((t) => h('li', null, t))) : h('p', null, body));
}

/** วิธีใช้: ชิปเวลากินยา + ขั้นตอน */
function howCard(d) {
  const parts = steps(d.how);
  if (!parts.length && !d.when.length) return null;
  return h('section', { class: 'info-card' },
    h('h2', null, 'วิธีใช้'),
    d.when.length > 0 && h('ul', { class: 'when-list', 'aria-label': 'เวลากินยา' }, d.when.map((w) => h('li', { class: 'when-chip' },
      icon(WHEN_ICON[w] || 'i-clock'),
      h('span', null, w, WHEN_NOTE[w] && h('small', null, ` · ${WHEN_NOTE[w]}`))))),
    parts.length > 1 ? h('ul', null, parts.map((t) => h('li', null, t))) : parts.length === 1 && h('p', null, parts[0]));
}

/** ลิงก์ http(s) ในแหล่งข้อมูล → กดเปิดได้ (แสดงชื่อเว็บแทน URL ยาว ๆ) */
function linkify(text) {
  return str(text).split(/(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/g).filter(Boolean).map((part) => {
    if (!/^https?:\/\//.test(part)) return part;
    let host;
    try {
      host = new URL(part).host;
    } catch {
      return part;
    }
    return h('a', { href: part, target: '_blank', rel: 'noopener noreferrer' }, host, icon('i-external', 'ext'));
  });
}

function renderDetail(key) {
  const root = $('#drug-detail');
  if (!loaded) {
    root.replaceChildren(h('p', { class: 'hint' }, 'กำลังโหลดข้อมูลยา…'));
    return;
  }
  const d = findDrug(key);
  const name = d ? d.name : key;
  const label = d ? d.label : key;
  const scannable = !!label && ctx.labels().some((l) => norm(l) === norm(label));
  const hits = allergyHits(ctx.allergies(), d, key);

  const hero = h('div', { class: 'drug-hero' },
    drugPic(d, true),
    h('div', null,
      h('h1', null, ...keepWords(name)),
      d?.en && h('div', { class: 'drug-en' }, d.en),
      h('div', { class: 'tags' },
        d?.group && h('span', { class: 'tag' }, d.group),
        d?.type && h('span', { class: 'tag tag-type' }, d.type),
        scannable && h('span', { class: 'tag tag-ai' }, 'AI สแกนได้')),
      d?.type && TYPE_NOTE[d.type] && h('p', { class: 'type-note' }, TYPE_NOTE[d.type])));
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
  const keep = steps(d.keep);
  root.replaceChildren(...[
    hero,
    alert,
    !d.checked && h('p', { class: 'checked note', role: 'note' }, icon('i-warn'),
      'หมายเหตุ: ข้อมูลยานี้ยังไม่ผ่านการตรวจจากเภสัชกร ใช้เป็นข้อมูลเบื้องต้นเท่านั้น'),
    section('ใช้สำหรับ', d.use),
    howCard(d),
    !hits.length && h('a', { class: 'pill-btn add-log', href: `#/log/med/new/${encodeURIComponent(d.id)}` },
      icon('i-plus'), 'บันทึกเป็นยาที่ต้องกินประจำ'),
    section('ข้อควรระวัง', d.warn, { cls: 'warn', ic: 'i-warn' }),
    section('อาการไม่พึงประสงค์', d.side),
    section('ลักษณะยา', d.looks),
    section('การเก็บรักษา', keep.length > 1 ? keep : keep[0]),
    d.checked && h('p', { class: 'checked ok' }, icon('i-check'),
      h('span', null, 'ตรวจข้อมูลโดยเภสัชกรแล้ว', d.source && [' · แหล่งข้อมูล: ', ...linkify(d.source)])),
    !d.checked && d.source && h('p', { class: 'source' }, 'แหล่งข้อมูล: ', ...linkify(d.source)),
    h('p', { class: 'fine-print' }, 'ยาหน้าตาคล้ายกันอาจเป็นคนละตัว — ดูชื่อยาบนแผงหรือฉลากทุกครั้ง และถามเภสัชกรก่อนใช้'),
  ].filter(Boolean));
}

// ค้นหา: พิมพ์แล้วกรองทันที
$('#drug-q')?.addEventListener('input', () => { if (current?.kind === 'list') renderList(); });

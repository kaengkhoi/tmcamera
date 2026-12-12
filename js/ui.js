// ============================================================
//  ui.js — ตัวช่วยสร้างหน้าจอ: สร้าง element, ไอคอน, ข้อความเด้ง (toast), รูปเม็ดยา
// ============================================================
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * สร้าง element แบบสั้น ๆ
 *   h('a', { class: 'x', href: '#/', onclick: fn }, 'ข้อความ', ลูกอื่น ๆ)
 * ค่าที่เป็น null / false / '' ถูกข้าม (ใช้เขียนเงื่อนไขในบรรทัดเดียวได้)
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === '') continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

/** ไอคอนจาก <symbol id="…"> ใน index.html */
/**
 * ชื่อภาษาไทยที่ขึ้นบรรทัดใหม่ตรงช่องว่างเท่านั้น (เบราว์เซอร์ตัดคำทับศัพท์ผิดที่ เช่น "อะม็อกซีซิล|ลิน")
 * คำยาวมาก (> 16 ตัว) ยังให้ตัดได้ กันล้นจอ
 */
export function keepWords(text) {
  return String(text ?? '').split(/(\s+)/).filter(Boolean)
    .map((t) => (/\s/.test(t) || t.length > 16 ? t : h('span', { class: 'nw' }, t)));
}

export function icon(id, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  if (cls) svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

let toastTimer = 0;
/** ข้อความเด้งด้านล่างจอ หายเองใน ~2.6 วินาที */
export function toast(text, ms = 2600) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = text;
  t.hidden = false;
  t.style.animation = 'none';
  void t.offsetWidth; // เล่นแอนิเมชันใหม่ทุกครั้ง
  t.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------------- รูปเม็ดยา (วาดจากข้อมูลใน data/drugs.json) ----------------
const EDGE = 'rgba(70, 40, 30, .32)';
const okColor = (c) => typeof c === 'string' && (/^#[0-9a-f]{3,8}$/i.test(c) || /^[a-z]{3,20}$/i.test(c));

function s(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/**
 * pill = { shape: 'round' | 'oval' | 'capsule', colors: ['#ffffff', '#c62828'], line: true, size: 'small' | 'big' }
 *  - round = เม็ดกลม · oval = เม็ดรี · capsule = แคปซูล (2 สี)
 *  - line = มีขีดแบ่งครึ่ง · size ใช้กับเม็ดกลม
 */
export function pillSvg(pill) {
  const p = pill && typeof pill === 'object' ? pill : {};
  const colors = Array.isArray(p.colors) ? p.colors : [];
  const c0 = okColor(colors[0]) ? colors[0] : '#ffffff';
  const c1 = okColor(colors[1]) ? colors[1] : c0;
  const svg = s('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true', class: 'pill-svg' });
  const shine = (d) => s('path', { d, fill: 'none', stroke: '#fff', 'stroke-opacity': 0.75, 'stroke-width': 3, 'stroke-linecap': 'round' });

  if (p.shape === 'capsule') {
    const g = s('g', { transform: 'rotate(-35 32 32)' });
    g.append(
      s('path', { d: 'M32 20H20a12 12 0 0 0 0 24h12z', fill: c0 }),
      s('path', { d: 'M32 20h12a12 12 0 0 1 0 24H32z', fill: c1 }),
      s('rect', { x: 8, y: 20, width: 48, height: 24, rx: 12, fill: 'none', stroke: EDGE, 'stroke-width': 1.5 }),
      s('path', { d: 'M32 20v24', stroke: EDGE, 'stroke-width': 1.2 }),
      shine('M15 27h11'),
    );
    svg.append(g);
  } else if (p.shape === 'oval') {
    const g = s('g', { transform: 'rotate(-25 32 32)' });
    g.append(s('rect', { x: 7, y: 18, width: 50, height: 28, rx: 14, fill: c0, stroke: EDGE, 'stroke-width': 1.5 }));
    if (p.line) g.append(s('path', { d: 'M32 20.5v23', stroke: EDGE, 'stroke-width': 1.6 }));
    g.append(shine('M15 25.5q5-3 11-3'));
    svg.append(g);
  } else {
    const r = p.size === 'big' ? 25 : p.size === 'small' ? 14 : 20;
    svg.append(s('circle', { cx: 32, cy: 32, r, fill: c0, stroke: EDGE, 'stroke-width': 1.5 }));
    if (p.size === 'big') svg.append(s('circle', { cx: 32, cy: 32, r: r - 4, fill: 'none', stroke: EDGE, 'stroke-width': 1 }));
    if (p.line) svg.append(s('path', { d: `M${32 - r + 3} 32H${32 + r - 3}`, stroke: EDGE, 'stroke-width': 1.6 }));
    svg.append(shine(`M${32 - r * 0.62} ${32 - r * 0.2}a${r * 0.66} ${r * 0.66} 0 0 1 ${r * 0.42} -${r * 0.42}`));
  }
  return svg;
}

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

/**
 * กล่องถามให้เลือก (แทน confirm ที่มีแค่ ตกลง/ยกเลิก)
 *   const v = await ask({ title, text, buttons: [{ label, value, primary }] })  → value หรือ null (ปิด/กดนอกกล่อง)
 */
export function ask({ title, text = '', buttons }) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const close = (value) => {
      box.remove();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('popstate', onNav);
      window.removeEventListener('hashchange', onNav);
      prev?.focus?.({ preventScroll: true });
      resolve(value);
    };
    const onKey = (ev) => { if (ev.key === 'Escape') close(null); };
    const onNav = () => close(null); // กดย้อนกลับ/เปลี่ยนหน้า = ยกเลิก (กล่องไม่ค้างบนหน้าอื่น)
    const box = h('div', { class: 'ask', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'ask-backdrop', onclick: () => close(null) }),
      h('div', { class: 'ask-panel' },
        h('h2', null, title),
        text && h('p', null, text),
        h('div', { class: 'ask-buttons' }, buttons.map((b) => h('button', {
          type: 'button', class: `btn ${b.primary ? 'btn-maroon' : 'btn-ghost'}`, onclick: () => close(b.value),
        }, b.label, b.sub && h('small', null, b.sub))))));
    document.body.append(box);
    document.addEventListener('keydown', onKey);
    window.addEventListener('popstate', onNav);
    window.addEventListener('hashchange', onNav);
    box.querySelector('.ask-buttons button')?.focus({ preventScroll: true });
  });
}

// ---------------- รูปยา (วาดจากข้อมูลใน data/drugs.json) ----------------
const EDGE = 'rgba(70, 40, 30, .32)';
const GLASS = '#eef3f8'; // ขวด/หลอด/ซอง (สีของตัวยาอยู่ใน colors)
const CAP = '#8696aa';
const BOTTLE = 'M26 14h12v4c6 1.5 11 5 11 10v24a6 6 0 0 1-6 6H21a6 6 0 0 1-6-6V28c0-5 5-8.5 11-10z';
const okColor = (c) => typeof c === 'string' && (/^#[0-9a-f]{3,8}$/i.test(c) || /^[a-z]{3,20}$/i.test(c));

function s(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/**
 * pill = { shape, colors: ['#ffffff', '#c62828'], line: true, size: 'small' | 'big' }
 *  - round = เม็ดกลม · oval = เม็ดรี · capsule = แคปซูล (2 สี)
 *  - liquid = ยาน้ำในขวด · powder = ยาผงในซอง · cream = ครีม/ยาทาในหลอด · patch = แผ่นแปะ · other = กล่องยา
 *    (colors[0] = สีของตัวยา เช่น สีน้ำยา สีผง สีครีม)
 *  - line = มีขีดแบ่งครึ่ง (เม็ดกลม/รี) · size ใช้กับเม็ดกลม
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
  } else if (p.shape === 'liquid') {
    svg.append(
      s('rect', { x: 24, y: 5, width: 16, height: 9, rx: 2, fill: CAP }),
      s('path', { d: BOTTLE, fill: GLASS }),
      s('path', { d: 'M15 34h34v18a6 6 0 0 1-6 6H21a6 6 0 0 1-6-6z', fill: c0 }),
      s('path', { d: 'M15 34h34', stroke: EDGE, 'stroke-width': 1 }),
      s('path', { d: BOTTLE, fill: 'none', stroke: EDGE, 'stroke-width': 1.5 }),
      shine('M20.5 29v20'),
    );
  } else if (p.shape === 'powder') {
    const g = s('g', { transform: 'rotate(-12 32 32)' });
    g.append(
      s('rect', { x: 14, y: 8, width: 36, height: 48, rx: 3, fill: GLASS, stroke: EDGE, 'stroke-width': 1.5 }),
      s('path', { d: 'M14 14h36M14 50h36', stroke: EDGE, 'stroke-width': 1, 'stroke-dasharray': '2 2' }),
      s('path', { d: 'M20 42q12-20 24 0z', fill: c0, stroke: EDGE, 'stroke-width': 1.3, 'stroke-linejoin': 'round' }),
      s('circle', { cx: 24, cy: 45, r: 1.2, fill: c0, stroke: EDGE, 'stroke-width': 0.6 }),
      s('circle', { cx: 39, cy: 45.5, r: 1.2, fill: c0, stroke: EDGE, 'stroke-width': 0.6 }),
    );
    svg.append(g);
  } else if (p.shape === 'cream') {
    const g = s('g', { transform: 'rotate(-35 32 32)' });
    g.append(
      s('rect', { x: 5, y: 19, width: 5, height: 26, rx: 1, fill: '#d9e0e8', stroke: EDGE, 'stroke-width': 1.2 }),
      s('path', { d: 'M10 20h30l6 7v10l-6 7H10z', fill: GLASS, stroke: EDGE, 'stroke-width': 1.5, 'stroke-linejoin': 'round' }),
      s('rect', { x: 46, y: 27.5, width: 9, height: 9, rx: 2, fill: CAP }),
      s('rect', { x: 15, y: 25, width: 20, height: 14, rx: 3, fill: c0, stroke: EDGE, 'stroke-width': 1 }),
      shine('M14 23.5h22'),
    );
    svg.append(g);
  } else if (p.shape === 'patch') {
    const g = s('g', { transform: 'rotate(-15 32 32)' });
    g.append(
      s('rect', { x: 7, y: 18, width: 50, height: 28, rx: 9, fill: c0, stroke: EDGE, 'stroke-width': 1.5 }),
      s('rect', { x: 23, y: 23, width: 18, height: 18, rx: 4, fill: 'rgba(255,255,255,.55)', stroke: EDGE, 'stroke-width': 1 }),
      ...[[13, 26], [13, 38], [51, 26], [51, 38]].map(([cx, cy]) => s('circle', { cx, cy, r: 1.3, fill: EDGE })),
    );
    svg.append(g);
  } else if (p.shape === 'other') {
    svg.append(
      s('path', { d: 'M13 23l8-8h30l-8 8z', fill: c0, stroke: EDGE, 'stroke-width': 1.5, 'stroke-linejoin': 'round' }),
      s('path', { d: 'M13 23l8-8h30l-8 8z', fill: 'rgba(255,255,255,.4)' }),
      s('path', { d: 'M43 23l8-8v31l-8 8z', fill: c0, stroke: EDGE, 'stroke-width': 1.5, 'stroke-linejoin': 'round' }),
      s('path', { d: 'M43 23l8-8v31l-8 8z', fill: 'rgba(0,0,0,.1)' }),
      s('rect', { x: 13, y: 23, width: 30, height: 31, fill: c0, stroke: EDGE, 'stroke-width': 1.5 }),
      s('path', { d: 'M28 31v15M20.5 38.5h15', stroke: EDGE, 'stroke-width': 3.5, 'stroke-linecap': 'round' }),
    );
  } else {
    const r = p.size === 'big' ? 25 : p.size === 'small' ? 14 : 20;
    svg.append(s('circle', { cx: 32, cy: 32, r, fill: c0, stroke: EDGE, 'stroke-width': 1.5 }));
    if (p.size === 'big') svg.append(s('circle', { cx: 32, cy: 32, r: r - 4, fill: 'none', stroke: EDGE, 'stroke-width': 1 }));
    if (p.line) svg.append(s('path', { d: `M${32 - r + 3} 32H${32 + r - 3}`, stroke: EDGE, 'stroke-width': 1.6 }));
    svg.append(shine(`M${32 - r * 0.62} ${32 - r * 0.2}a${r * 0.66} ${r * 0.66} 0 0 1 ${r * 0.42} -${r * 0.42}`));
  }
  return svg;
}

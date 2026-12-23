// ============================================================
//  app.js — โครงแอป ProDrug: เปลี่ยนหน้า + แถบเมนูล่าง + เมนูข้าง + หน้าหลัก + หน้าสแกน
//  แกนหลัก: camera.js (กล้อง) · detector.js (AI) · overlay.js (กรอบ)
//  หน้าอื่น: drugs.js (ข้อมูลยา) · pharmacy.js (ร้านยาใกล้ฉัน) · profile.js (บัตรประจำตัว)
// ============================================================
import { CONFIG } from './config.js';
import { Camera, loadImageFile } from './camera.js';
import { loadDetector, LiveDetector } from './detector.js';
import { Overlay, colorFor, fitTransform } from './overlay.js';
import { h } from './ui.js';
import * as drugs from './drugs.js';
import * as pharmacy from './pharmacy.js';
import * as profile from './profile.js';
import * as log from './log.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
const LS_THR = 'tmcamera.threshold';
const ALLERGY_COLOR = '#c0262d';

const el = {
  modelProgress: $('#model-progress'),
  modelProgressFill: $('#model-progress-fill'),
  modelName: $('#model-name'),
  modelLabels: $('#model-labels'),
  btnModelRetry: $('#btn-model-retry'),
  btnStudio: $('#btn-studio'),
  btnMenu: $('#btn-menu'),
  drawer: $('#drawer'),
  drawerClose: $('#btn-drawer-close'),
  stage: $('#stage'),
  video: $('#video'),
  photo: $('#photo'),
  overlay: $('#overlay'),
  msg: $('#stage-msg'),
  msgText: $('#stage-msg-text'),
  msgHelp: $('#stage-msg-help'),
  msgActions: $('#stage-msg-actions'),
  btnBack: $('#btn-back'),
  btnFlip: $('#btn-flip'),
  btnShot: $('#btn-shot'),
  btnAgain: $('#btn-again'),
  btnAgainText: $('#btn-again-text'),
  allergyAlert: $('#allergy-alert'),
  allergyAlertText: $('#allergy-alert-text'),
  foundTitle: $('#found-title'),
  foundList: $('#found-list'),
  thrRow: $('#thr-row'),
  thr: $('#thr'),
  thrVal: $('#thr-val'),
  speed: $('#speed'),
  file: $('#file'),
};

const savedThr = Number(localStorage.getItem(LS_THR));
const state = {
  path: null,
  page: null,
  model: null,
  modelPromise: null,
  camera: new Camera(el.video),
  overlay: new Overlay(el.overlay),
  live: null,
  mode: 'camera',     // 'camera' = กล้องสด, 'photo' = ภาพนิ่ง (ถ่ายนิ่ง หรือรูปจากเครื่อง)
  stillKind: null,    // ภาพนิ่งมาจาก 'snapshot' = กดถ่ายนิ่ง, 'file' = รูปจากเครื่อง
  photoUrl: null,
  photoObjects: [],   // ผลตรวจภาพนิ่ง (เก็บทุกตัวที่ ≥ 10% เลื่อนเกณฑ์แล้วกรองใหม่ได้ทันที)
  pendingFile: null,  // รูปที่เลือกจากหน้าอื่น รอเปิดในหน้าสแกน
  objects: [],        // สิ่งที่เจออยู่ตอนนี้
  drawObjects: [],    // สิ่งที่วาดกรอบ (ยาที่แพ้ = กรอบแดง + ⚠)
  view: null,         // { srcW, srcH, fit, mirrored }
  token: 0,           // กันงานเก่าที่ยังค้าง (เช่นกดออกระหว่างรอกล้อง)
  resumeOnShow: false,
  threshold: CONFIG.ADJUSTABLE_CONFIDENCE && savedThr >= 0.1 && savedThr <= 0.95 ? savedThr : CONFIG.CONFIDENCE,
  resultTimes: [],
  summary: null,      // ผลล่าสุดที่แสดงอยู่ (ไม่เปลี่ยน = ไม่ต้องวาดรายการใหม่)
  rendering: false,
  stash: null,        // ภาพนิ่ง + ผลตรวจ ที่เก็บไว้ตอนแตะไปดูข้อมูลยา (กดย้อนกลับมาแล้วยังอยู่)
  allergies: [],      // ยาที่แพ้จากบัตรประจำตัว (อ่านใหม่ทุกครั้งที่เปิดหน้าสแกน)
  allergyCache: new Map(), // ชื่อที่ AI ทาย → ยาที่แพ้ที่ตรงกัน
};

// ---------------- โมเดล ----------------
function ensureModel() {
  if (!state.modelPromise) {
    renderModelStatus('loading');
    state.modelPromise = loadDetector(CONFIG.MODEL_URL, {
      onProgress: (loaded, total) => renderModelStatus('loading', null, total ? loaded / total : 0),
    }).then(
      (m) => {
        state.model = m;
        renderModelStatus('ready');
        return m;
      },
      (err) => {
        state.modelPromise = null; // ครั้งหน้าลองโหลดใหม่
        renderModelStatus('error', err);
        throw err;
      },
    );
  }
  return state.modelPromise;
}

const modelLabels = () => state.model?.labels || [];

function renderModelStatus(kind, err, progress = 0) {
  for (const d of $$('[data-model-dot]')) d.dataset.state = kind;
  el.btnModelRetry.hidden = kind !== 'error';
  el.modelProgress.hidden = !(kind === 'loading' && progress > 0);
  let text;
  if (kind === 'loading') {
    text = progress > 0 ? `กำลังโหลด AI ${Math.min(99, Math.round(progress * 100))}%` : 'กำลังโหลด AI…';
    el.modelProgressFill.style.transform = `scaleX(${Math.min(1, progress)})`;
  } else if (kind === 'error') {
    text = 'โหลด AI ไม่สำเร็จ';
  } else {
    text = `AI พร้อม · รู้จัก ${state.model.labels.length} ชนิด`;
  }
  for (const s of $$('[data-model-status]')) s.textContent = text;
  if (kind === 'loading') return;

  // รายละเอียดในเมนูข้าง
  el.modelLabels.replaceChildren();
  if (kind === 'error') {
    el.modelName.textContent = [err?.message, HELP[err?.code]].filter(Boolean).join(' — ');
    return;
  }
  const m = state.model;
  el.modelName.textContent = [m.meta.name, m.meta.trainedAt && `อัปเดต ${thaiDate(m.meta.trainedAt)}`]
    .filter(Boolean).join(' · ');
  const SHOW = 12;
  const many = m.labels.length > SHOW + 2;
  for (const [i, label] of m.labels.entries()) {
    if (i === SHOW && many) {
      el.modelLabels.append(h('button', {
        class: 'chip chip-more', type: 'button',
        onclick: (ev) => { el.modelLabels.classList.add('all'); ev.currentTarget.remove(); },
      }, `+ อีก ${m.labels.length - SHOW} ชนิด`));
    }
    el.modelLabels.append(h('span', { class: i >= SHOW && many ? 'chip chip-extra' : 'chip' }, label));
  }
  drugs.refresh(); // ป้าย "AI สแกนได้" ในหน้าข้อมูลยา
}

function thaiDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })
    + ` ${d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`;
}

// ---------------- ยาที่แพ้ ----------------
/** ชื่อที่ AI ทาย → ยาที่ผู้ใช้แพ้ที่ตรงกัน ([] = ไม่แพ้) */
function allergyFor(label) {
  if (!state.allergies.length) return [];
  if (!state.allergyCache.has(label)) {
    state.allergyCache.set(label, drugs.allergyHits(state.allergies, drugs.findDrug(label), label));
  }
  return state.allergyCache.get(label);
}

function markAllergic(objects) {
  if (!state.allergies.length) return objects;
  return objects.map((o) => (allergyFor(o.label).length ? { ...o, color: ALLERGY_COLOR, label: `⚠ ${o.label}` } : o));
}

// ---------------- แสดงผลสแกน ----------------
const pct = (p) => `${Math.round(p * 100)}%`;

function setObjects(objects, view) {
  state.objects = objects;
  state.drawObjects = markAllergic(objects);
  state.view = view;
  renderFound(objects);
}

// กล้องสดแสดงแบบเต็มจอ (ขอบภาพบางส่วนล้นจอ) → นับเฉพาะชิ้นที่จุดกลางอยู่ในส่วนที่เห็นบนจอ
function visibleOnly(objects, { srcW, srcH, fit }) {
  const W = el.overlay.clientWidth;
  const H = el.overlay.clientHeight;
  if (fit !== 'cover' || !W || !H) return objects;
  const { s, ox, oy } = fitTransform(srcW, srcH, W, H, 'cover');
  const [x0, x1, y0, y1] = [-ox / s, (W - ox) / s, -oy / s, (H - oy) / s];
  return objects.filter((o) => {
    const cx = o.x + o.w / 2;
    const cy = o.y + o.h / 2;
    return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1;
  });
}

function renderFound(objects) {
  const groups = new Map();
  for (const o of objects) {
    const g = groups.get(o.label) || { label: o.label, cls: o.cls, n: 0, best: 0 };
    g.n++;
    g.best = Math.max(g.best, o.score);
    groups.set(o.label, g);
  }
  const list = [...groups.values()].sort((a, b) => b.best - a.best);
  // อัปเดตหน้าจอเฉพาะตอนผลเปลี่ยน (ตัวเลขปัดทีละ 5% กันกระพริบ)
  const summary = list.map((g) => `${g.label}|${g.n}|${Math.round(g.best * 20)}`).join(',');
  if (summary === state.summary) return;
  state.summary = summary;

  el.foundTitle.textContent = objects.length
    ? `พบ ${objects.length} เม็ด`
    : state.mode === 'photo' ? 'ไม่พบยาที่ระบบรู้จักในภาพนี้' : 'ยังไม่พบยาที่ระบบรู้จัก';
  el.foundTitle.dataset.state = objects.length ? 'found' : 'none';

  const bad = [];
  el.foundList.replaceChildren(...list.map((g) => {
    const drug = drugs.findDrug(g.label);
    const allergic = allergyFor(g.label).length > 0;
    if (allergic) bad.push(drug?.name || g.label);
    const dot = h('i');
    dot.style.setProperty('--c', allergic ? ALLERGY_COLOR : colorFor(g.cls));
    return h('li', { class: allergic ? 'allergic' : null },
      h('a', { href: `#/drug/${encodeURIComponent(drug ? drug.id : g.label)}`, title: 'ดูข้อมูลยา' },
        dot,
        h('b', null, g.n > 1 ? `${g.label} ×${g.n}` : g.label),
        h('span', null, pct(g.best))));
  }));
  el.allergyAlert.hidden = !bad.length;
  el.allergyAlertText.textContent = bad.length ? `ระวัง! พบยาที่คุณแพ้: ${bad.join(', ')}` : '';
}

function resetFound() {
  state.summary = null;
  state.objects = [];
  state.drawObjects = [];
  state.view = null;
  state.resultTimes = [];
  state.overlay.clear();
  el.foundTitle.textContent = '…';
  el.foundTitle.dataset.state = '';
  el.foundList.replaceChildren();
  el.allergyAlert.hidden = true;
  el.speed.textContent = '';
}

function renderSpeed(ms) {
  const now = performance.now();
  const t = state.resultTimes;
  t.push(now);
  while (t.length > 1 && now - t[0] > 2000) t.shift();
  const fps = t.length > 1 ? ((t.length - 1) * 1000) / (now - t[0]) : 0;
  el.speed.textContent = `ตรวจ ${fps ? fps.toFixed(fps < 10 ? 1 : 0) : '–'} ครั้ง/วินาที · AI คิด ${Math.round(ms)} ms ต่อภาพ`;
}

// วาดกรอบทุกเฟรมจอ (กรอบเลื่อนตามนุ่ม ๆ ระหว่างรอผลใหม่)
function startRenderLoop() {
  if (state.rendering) return;
  state.rendering = true;
  requestAnimationFrame(renderLoop);
}

function renderLoop() {
  if (state.page !== 'scan') {
    state.rendering = false;
    return;
  }
  requestAnimationFrame(renderLoop);
  if (state.view) state.overlay.draw(state.drawObjects, state.view, state.mode === 'camera');
}

// ---------------- เกณฑ์ความมั่นใจ ----------------
function renderThreshold() {
  el.thr.value = String(Math.round(state.threshold * 100));
  el.thrVal.textContent = pct(state.threshold);
}

function setThreshold(v) {
  state.threshold = v;
  localStorage.setItem(LS_THR, String(v));
  renderThreshold();
  if (state.live) state.live.threshold = v;
  if (state.mode === 'photo' && state.view) {
    setObjects(state.photoObjects.filter((o) => o.score >= v), state.view);
  }
}

// ---------------- ข้อความบนจอกล้อง ----------------
const HELP = {
  insecure: 'ต้องเปิดแอปจากลิงก์ https:// เท่านั้น (เปิดจากไฟล์ในเครื่อง หรือ http:// ธรรมดา เบราว์เซอร์จะไม่ให้ใช้กล้อง)',
  'camera-unsupported': 'ลองเปิดลิงก์นี้ด้วย Chrome หรือ Safari — เบราว์เซอร์ในแอป LINE / Facebook มักเปิดกล้องไม่ได้',
  'camera-denied': 'กดไอคอนกล้องหรือแม่กุญแจที่แถบที่อยู่ แล้วเลือก "อนุญาต" · iPhone: ตั้งค่า › Safari › กล้อง › อนุญาต จากนั้นกดลองอีกครั้ง',
  'camera-not-found': 'เครื่องนี้ไม่มีกล้อง — เลือกรูปจากเครื่องแทนได้',
  'camera-busy': 'ปิดแอปอื่นที่ใช้กล้องอยู่ (เช่น Zoom, Meet, แอปกล้อง) แล้วลองอีกครั้ง',
  network: 'ตรวจอินเทอร์เน็ต แล้วลองอีกครั้ง',
  'lib-missing': 'ตรวจอินเทอร์เน็ต แล้วลองอีกครั้ง',
  'old-browser': 'ใช้ Chrome หรือ Safari รุ่นใหม่ (iPhone ต้อง iOS 15 ขึ้นไป)',
  'not-found': 'ยังไม่มีไฟล์โมเดลในเว็บ — ให้ผู้ดูแลรัน train.bat แล้ว publish.bat',
  'bad-model': 'ไฟล์โมเดลไม่ครบหรือเสีย — ให้ผู้ดูแลรัน train.bat ใหม่',
};

function showMsg({ loading = false, text = '', help = '', actions = [] }) {
  el.msg.hidden = false;
  el.msg.classList.toggle('loading', loading);
  el.msgText.textContent = text;
  el.msgHelp.textContent = help;
  el.msgHelp.hidden = !help;
  el.msgActions.replaceChildren(...actions.map(([label, onClick, ghost]) => h('button', {
    type: 'button', class: `btn ${ghost ? 'btn-ghost' : 'btn-primary'}`, onclick: onClick,
  }, label)));
}
const hideMsg = () => { el.msg.hidden = true; };

function showError(err) {
  console.error(err);
  const code = err?.code || '';
  const cameraProblem = code === 'insecure' || code.startsWith('camera');
  showMsg({
    text: err?.message || 'เกิดข้อผิดพลาด',
    help: HELP[code] || '',
    actions: [
      ['ลองอีกครั้ง', () => startCamera()],
      ...(cameraProblem ? [['เลือกรูปแทน', pickPhoto, true]] : []),
    ],
  });
}

// ---------------- หน้าสแกน ----------------
function enterScan() {
  state.allergies = profile.allergiesOf();
  state.allergyCache = new Map();
  resetFound();
  startRenderLoop();
  if (popping && state.stash) {
    restoreStill(state.stash); // กลับมาจากหน้าข้อมูลยา → ภาพนิ่งเดิม ไม่ต้องถ่ายใหม่
    state.stash = null;
    return;
  }
  dropStash();
  if (state.pendingFile) {
    const f = state.pendingFile;
    state.pendingFile = null;
    showPhoto(f);
  } else {
    startCamera();
  }
}

function leaveScan() {
  state.token++;
  state.resumeOnShow = false;
  stopLive();
  state.camera.stop();
  stashStill();
  clearPhoto();
  hideMsg();
  resetFound();
}

// ออกจากหน้าสแกนตอนดูภาพนิ่งอยู่ → เก็บภาพ + ผลไว้ (เช่นแตะชื่อยาไปอ่านข้อมูล แล้วกดย้อนกลับ)
function stashStill() {
  dropStash();
  if (state.mode !== 'photo' || !state.photoUrl || !state.view || el.photo.hidden) return;
  state.stash = {
    url: state.photoUrl,
    objects: state.photoObjects,
    view: state.view,
    kind: state.stillKind,
    speed: el.speed.textContent,
  };
  state.photoUrl = null; // clearPhoto() จะได้ไม่ลบรูปทิ้ง
}

function dropStash() {
  if (state.stash) URL.revokeObjectURL(state.stash.url);
  state.stash = null;
}

function restoreStill(s) {
  state.token++;
  state.mode = 'photo';
  state.stillKind = s.kind;
  state.photoUrl = s.url;
  el.photo.src = s.url;
  el.photo.classList.toggle('mirror', !!s.view.mirrored);
  el.photo.hidden = false;
  el.video.hidden = true;
  el.btnFlip.hidden = true;
  hideMsg();
  state.photoObjects = s.objects;
  setObjects(s.objects.filter((o) => o.score >= state.threshold), s.view);
  el.speed.textContent = s.speed;
  setScanButtons('still');
}

function stopLive() {
  state.live?.stop();
  state.live = null;
}

function modelLoadingText() {
  return state.model ? 'กำลังเปิดกล้อง…' : 'กำลังเปิดกล้อง และโหลด AI…';
}

// ปุ่มล่างกลางจอ: 'live' = ถ่ายนิ่ง, 'still' = ถ่ายใหม่/เปิดกล้อง, 'none' = ซ่อน (ระหว่างรอ/มีข้อความ)
function setScanButtons(kind) {
  el.btnShot.hidden = kind !== 'live';
  el.btnAgain.hidden = kind !== 'still';
  if (kind === 'still') el.btnAgainText.textContent = state.stillKind === 'snapshot' ? 'ถ่ายใหม่' : 'เปิดกล้อง';
}

async function startCamera({ facing, exact = false } = {}) {
  const token = ++state.token;
  state.mode = 'camera';
  state.stillKind = null;
  stopLive();
  clearPhoto();
  resetFound();
  el.video.hidden = false;
  setScanButtons('none');
  showMsg({ loading: true, text: modelLoadingText() });

  let model;
  try {
    [model] = await Promise.all([ensureModel(), state.camera.start(facing, { exact })]);
  } catch (err) {
    if (token !== state.token) return;
    state.camera.stop();
    showError(err);
    return;
  }
  if (token !== state.token) return; // ออกจากหน้านี้ไประหว่างรอ — งานใหม่ปิดกล้องให้แล้ว

  hideMsg();
  el.video.classList.toggle('mirror', state.camera.isFront);
  state.live = new LiveDetector(model, state.camera, (r) => {
    const view = { srcW: r.width, srcH: r.height, fit: 'cover', mirrored: state.camera.isFront };
    setObjects(visibleOnly(r.objects, view), view);
    renderSpeed(r.ms);
  }, {
    threshold: state.threshold,
    fps: CONFIG.FPS,
    onError: (e) => console.error(e),
  });
  state.live.start();
  setScanButtons('live');

  if (el.video.paused) {
    // บางเครื่อง (เช่น iPhone โหมดประหยัดแบต) ต้องแตะก่อนวิดีโอถึงจะเล่น
    showMsg({
      text: 'แตะเพื่อเริ่มกล้อง',
      actions: [['เริ่ม', () => el.video.play().then(hideMsg, () => {})]],
    });
  }
  const cameras = await Camera.count();
  if (token === state.token) el.btnFlip.hidden = cameras < 2;
}

/**
 * แสดงภาพนิ่งเต็มภาพ (ไม่ล้นจอ) แล้วตรวจละเอียดหลายรอบ (detectStill) — ใช้ทั้งปุ่มถ่ายนิ่งและรูปจากเครื่อง
 * ผลเก็บไว้ทุกตัวที่ ≥ 10% → เลื่อนเกณฑ์ความมั่นใจแล้วกรองใหม่ได้ทันทีโดยไม่ต้องตรวจซ้ำ
 */
async function showStill({ kind, source, url, mirrored = false, token }) {
  state.mode = 'photo';
  state.stillKind = kind;
  clearPhoto();
  state.photoUrl = url;
  el.photo.src = url;
  el.photo.classList.toggle('mirror', mirrored); // กล้องหน้า: ให้เหมือนภาพที่เห็นตอนเล็ง
  await el.photo.decode().catch(() => {});
  if (token !== state.token) return;
  el.photo.hidden = false;
  el.video.hidden = true;
  el.btnFlip.hidden = true;
  if (state.camera.active) state.camera.stop(); // ไฟกล้องดับระหว่างดูผล
  resetFound();
  showMsg({ loading: true, text: state.model ? 'กำลังตรวจละเอียด…' : 'กำลังโหลด AI…' });
  const model = await ensureModel();
  const r = await model.detectStill(source, { minScore: 0.1 });
  if (token !== state.token) return;
  if (!r) throw new Error('อ่านภาพนี้ไม่ได้');
  hideMsg();
  state.photoObjects = r.objects;
  setObjects(r.objects.filter((o) => o.score >= state.threshold),
    { srcW: r.width, srcH: r.height, fit: 'contain', mirrored });
  el.speed.textContent = `${kind === 'snapshot' ? 'ภาพนิ่ง' : 'รูปจากเครื่อง'} · ตรวจละเอียด ${r.views} รอบ · AI คิด ${Math.round(r.ms)} ms`;
  setScanButtons('still');
}

/** ปุ่มถ่ายนิ่ง: จับภาพจากกล้องตอนกดทันที (เต็มความละเอียดกล้อง) แล้วตรวจละเอียด */
async function takeSnapshot() {
  const v = el.video;
  if (state.mode !== 'camera' || !state.live || !v.videoWidth) return;
  const token = ++state.token;
  const frame = document.createElement('canvas');
  frame.width = v.videoWidth;
  frame.height = v.videoHeight;
  frame.getContext('2d').drawImage(v, 0, 0, frame.width, frame.height);
  el.stage.classList.remove('flash');
  void el.stage.offsetWidth; // เริ่มแอนิเมชันแฟลชใหม่ทุกครั้ง
  el.stage.classList.add('flash');
  const mirrored = state.camera.isFront;
  stopLive();
  setScanButtons('none');
  try {
    const blob = await new Promise((resolve) => frame.toBlob(resolve, 'image/jpeg', 0.92));
    if (token !== state.token) return;
    const url = blob ? URL.createObjectURL(blob) : frame.toDataURL('image/jpeg', 0.92);
    await showStill({ kind: 'snapshot', source: frame, url, mirrored, token });
  } catch (err) {
    if (token !== state.token) return;
    console.error(err);
    showMsg({ text: err?.message || 'ตรวจภาพนี้ไม่สำเร็จ', help: HELP[err?.code] || '', actions: [['ถ่ายใหม่', () => startCamera()]] });
  }
}

async function showPhoto(file) {
  const token = ++state.token;
  stopLive();
  state.camera.stop();
  state.mode = 'photo';
  state.stillKind = 'file';
  resetFound();
  setScanButtons('none');
  el.btnFlip.hidden = true;
  showMsg({ loading: true, text: state.model ? 'กำลังดูรูป…' : 'กำลังโหลด AI…' });
  try {
    const [, { img, url }] = await Promise.all([ensureModel(), loadImageFile(file)]);
    if (token !== state.token) {
      URL.revokeObjectURL(url);
      return;
    }
    await showStill({ kind: 'file', source: img, url, token });
  } catch (err) {
    if (token !== state.token) return;
    console.error(err);
    showMsg({
      text: err?.message || 'ดูรูปนี้ไม่ได้',
      help: HELP[err?.code] || '',
      actions: [['เลือกรูปอื่น', pickPhoto], ['ใช้กล้อง', () => startCamera(), true]],
    });
  }
}

function clearPhoto() {
  if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
  state.photoUrl = null;
  state.photoObjects = [];
  el.photo.hidden = true;
  el.photo.classList.remove('mirror');
  el.photo.removeAttribute('src');
}

function pickPhoto() {
  el.file.value = '';
  el.file.click();
}

// ---------------- เปลี่ยนหน้า ----------------
// ประวัติการเปิดหน้าเก็บความลึก d ไว้ (0 = หน้าหลักเสมอ) → ปุ่มย้อนกลับของมือถือทำงานเหมือนแอป:
// แท็บ → ย้อน = หน้าหลัก · หน้าย่อย (ยา 1 ตัว / แก้บัตร / สแกน) → ย้อน = หน้าก่อนหน้า
const ROUTES = [
  { page: 'home', re: /^\/$/, tab: 'home' },
  { page: 'scan', re: /^\/scan$/, parent: '/' },
  { page: 'drugs', re: /^\/drugs$/, tab: 'drugs' },
  { page: 'drug', re: /^\/drug\/(.+)$/, tab: 'drugs', parent: '/drugs' },
  { page: 'pharmacy', re: /^\/pharmacy$/, tab: 'pharmacy' },
  { page: 'card', re: /^\/card$/, tab: 'card' },
  { page: 'card-edit', re: /^\/card\/edit$/, tab: 'card', parent: '/card' },
  { page: 'log', re: /^\/log(?:\/(bp|report))?$/, tab: 'log' },
  { page: 'log-med', re: /^\/log\/med\/(.+)$/, tab: 'log', parent: '/log' },
  { page: 'log-bp', re: /^\/log\/bp\/(.+)$/, tab: 'log', parent: '/log/bp' },
];

const ENTER = {
  scan: enterScan,
  drugs: () => drugs.showList(),
  drug: (m, prev) => {
    // เปิดจากผลสแกน → ปุ่มบนซ้ายพากลับไปหน้าสแกน
    $('#drug-back-text').textContent = prev === 'scan' || (popping && state.stash) ? 'กลับไปหน้าสแกน' : 'ข้อมูลยา';
    drugs.showDetail(safeDecode(m[1]));
  },
  pharmacy: () => pharmacy.enter(),
  card: () => profile.showCard(),
  'card-edit': () => profile.showForm(),
  log: (m, prev) => log.show(m[1] === 'bp' ? 'bp' : m[1] === 'report' ? 'report' : 'meds', prev),
  'log-med': (m, prev) => log.showMedForm(safeDecode(m[1]), prev),
  'log-bp': (m) => log.showBpForm(safeDecode(m[1])),
};

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

const currentPath = () => location.hash.replace(/^#/, '') || '/';
function matchRoute(path) {
  for (const r of ROUTES) {
    const m = path.match(r.re);
    if (m) return { r, m };
  }
  return { r: ROUTES[0], m: ['/'] };
}
const parentOf = (path) => matchRoute(path).r.parent ?? '/';
const depth = () => (typeof history.state?.d === 'number' ? history.state.d : 0);

const scrollMem = new Map();
let pendingPath = null;
let popping = false;

function go(path, { replace = false } = {}) {
  const d = replace ? depth() : depth() + 1;
  history[replace ? 'replaceState' : 'pushState']({ d }, '', `#${path}`);
  route();
}

function back(fallback = '/') {
  if (depth() > 0) history.back();
  else go(fallback, { replace: true });
}

function openTab(path) {
  const d = depth();
  if (path === currentPath()) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (path === '/') {
    if (d > 0) history.go(-d);
    else go('/', { replace: true });
  } else if (d === 0) {
    go(path);
  } else if (d === 1) {
    go(path, { replace: true });
  } else {
    pendingPath = path; // ถอยกลับไประดับแท็บก่อน แล้วค่อยเปลี่ยนเป็นแท็บใหม่ (ตอน popstate)
    history.go(-(d - 1));
  }
}

function route() {
  setDrawer(history.state?.drawer === true);
  const path = currentPath();
  if (path === state.path) return;
  const { r, m } = matchRoute(path);
  if (state.path != null) scrollMem.set(state.path, window.scrollY);
  const prev = state.page;
  if (prev === 'scan') leaveScan();
  state.path = path;
  state.page = r.page;
  for (const s of $$('[data-page]')) s.hidden = s.dataset.page !== r.page;
  for (const t of $$('.tab[data-tab]')) {
    if (t.dataset.tab === r.tab) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  }
  document.body.classList.toggle('scanning', r.page === 'scan');
  ENTER[r.page]?.(m, prev);
  window.scrollTo(0, popping ? scrollMem.get(path) || 0 : 0);
}

window.addEventListener('popstate', () => {
  if (pendingPath) {
    const p = pendingPath;
    pendingPath = null;
    history.replaceState({ d: depth() }, '', `#${p}`);
  }
  popping = true;
  route();
  popping = false;
});
window.addEventListener('hashchange', route); // พิมพ์ที่อยู่เอง

// ลิงก์ในแอป (#/…) → เปลี่ยนหน้าเอง ประวัติจะได้ถูกต้อง
document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a[href^="#/"]');
  if (!a || ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
  ev.preventDefault();
  const path = a.getAttribute('href').slice(1);
  if (a.hasAttribute('data-tab')) openTab(path);
  else go(path);
});
for (const b of $$('[data-back]')) b.addEventListener('click', () => back(b.dataset.back));

// ---------------- เมนูข้าง ----------------
function setDrawer(open) {
  el.drawer.classList.toggle('open', open);
  el.drawer.inert = !open;
  el.btnMenu.setAttribute('aria-expanded', String(open));
  if (open) el.drawerClose.focus({ preventScroll: true });
}
function openDrawer() {
  if (history.state?.drawer) return;
  history.pushState({ d: depth() + 1, drawer: true }, '', location.hash || '#/');
  setDrawer(true);
}
function closeDrawer() {
  if (history.state?.drawer) history.back(); // ปุ่มย้อนกลับของมือถือก็ปิดเมนูได้
  else setDrawer(false);
}
el.btnMenu.addEventListener('click', openDrawer);
for (const b of $$('[data-close-drawer]')) b.addEventListener('click', closeDrawer);
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && el.drawer.classList.contains('open')) closeDrawer();
});

// ปุ่ม "สอน AI เพิ่ม" ขึ้นเฉพาะตอนเปิดแอปในคอมผ่าน start.bat (เว็บจริงไม่มีหน้านี้)
async function detectStudio() {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return;
  try {
    const res = await fetch('/api/ping', { cache: 'no-store' });
    el.btnStudio.hidden = !res.ok;
  } catch {
    // ไม่ได้เปิดผ่าน start.bat
  }
}

// ---------------- ผูกปุ่ม ----------------
el.btnBack.addEventListener('click', () => back('/'));
el.btnFlip.addEventListener('click', () => startCamera({
  facing: state.camera.facing === 'user' ? 'environment' : 'user',
  exact: true,
}));
el.btnShot.addEventListener('click', takeSnapshot);
el.btnAgain.addEventListener('click', () => startCamera());
// คอมพิวเตอร์: Space = ถ่ายนิ่ง / ถ่ายใหม่
document.addEventListener('keydown', (ev) => {
  if (state.page !== 'scan' || ev.key !== ' ' || ev.target.closest('input, button, a')) return;
  ev.preventDefault();
  if (!el.btnShot.hidden) takeSnapshot();
  else if (!el.btnAgain.hidden) startCamera();
});
for (const n of [$('#home-notice'), $('#sheet-notice'), $('#drawer-notice')]) {
  n.textContent = CONFIG.NOTICE || '';
  n.hidden = !CONFIG.NOTICE;
}
for (const b of $$('[data-pick-photo]')) b.addEventListener('click', pickPhoto);
el.file.addEventListener('change', () => {
  const f = el.file.files?.[0];
  if (!f) return;
  if (state.page === 'scan') showPhoto(f);
  else {
    state.pendingFile = f;
    go('/scan');
  }
});
el.btnModelRetry.addEventListener('click', () => ensureModel().catch(() => {}));
el.thrRow.hidden = !CONFIG.ADJUSTABLE_CONFIDENCE;
el.thr.addEventListener('input', () => setThreshold(Number(el.thr.value) / 100));
renderThreshold();

// สลับไปแอปอื่น → ปิดกล้อง (ประหยัดแบต + ไฟกล้องดับ) กลับมาค่อยเปิดใหม่
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.page === 'log') log.refresh(); // เปิดค้างไว้ข้ามวัน → รายการกินยาของวันใหม่
  if (state.page !== 'scan' || state.mode !== 'camera') return;
  if (document.hidden) {
    state.token++;
    stopLive();
    state.camera.stop();
    state.resumeOnShow = true;
  } else if (state.resumeOnShow) {
    state.resumeOnShow = false;
    startCamera({ facing: state.camera.facing });
  }
});

// ---------------- เริ่มแอป ----------------
drugs.setContext({ labels: modelLabels, allergies: () => profile.allergiesOf() });
log.setContext({ back, go, openTab });
profile.setContext({
  back,
  suggestions: () => drugs.allergySuggestions(),
  changed: () => drugs.refresh(),
});
drugs.loadDrugs().then(() => {
  // ข้อมูลยามาถึงระหว่างสแกนอยู่ → เทียบยาที่แพ้ใหม่
  state.allergyCache = new Map();
  state.summary = null;
});

history.scrollRestoration = 'manual';
if (typeof history.state?.d !== 'number') {
  // เปิดแอปครั้งแรก (หรือเปิดลิงก์ตรงเข้าหน้าย่อย) → วางหน้าหลักไว้ล่างสุดของประวัติเสมอ
  const { r } = matchRoute(currentPath());
  const target = r.page === 'home' ? '/' : currentPath();
  const chain = [];
  for (let p = target; p !== '/'; p = parentOf(p)) chain.unshift(p);
  history.replaceState({ d: 0 }, '', '#/');
  chain.forEach((p, i) => history.pushState({ d: i + 1 }, '', `#${p}`));
}
route();
ensureModel().catch(() => {}); // โหลด AI รอไว้ตั้งแต่เปิดแอป
detectStudio();

// ============================================================
//  app.js — หน้าแอป (หน้าแรก / หน้าสแกน) ต่อกับแกนหลักใน tm-core.js
//  หน้าตาเป็นแบบชั่วคราว รอแบบ UI จริง
// ============================================================
import { CONFIG } from './config.js';
import {
  loadModel, Camera, LiveClassifier, loadImageFile, normalizeModelUrl, visibleSquare,
} from './tm-core.js';

const $ = (sel) => document.querySelector(sel);
const LS_MODEL = 'tmcamera.modelUrl';

const el = {
  modelDot: $('#model-dot'),
  modelStatus: $('#model-status'),
  modelLabels: $('#model-labels'),
  modelSource: $('#model-source'),
  btnModel: $('#btn-model'),
  btnModelRetry: $('#btn-model-retry'),
  stage: $('#stage'),
  video: $('#video'),
  photo: $('#photo'),
  guide: $('#guide'),
  msg: $('#stage-msg'),
  msgText: $('#stage-msg-text'),
  msgHelp: $('#stage-msg-help'),
  msgActions: $('#stage-msg-actions'),
  btnBack: $('#btn-back'),
  btnFlip: $('#btn-flip'),
  btnCamera: $('#btn-camera'),
  answer: $('#answer'),
  answerLabel: $('#answer-label'),
  answerProb: $('#answer-prob'),
  bars: $('#bars'),
  file: $('#file'),
  dlg: $('#dlg-model'),
  dlgForm: $('#model-form'),
  dlgInput: $('#model-url'),
  dlgError: $('#model-url-error'),
  dlgSave: $('#btn-model-save'),
  dlgCancel: $('#btn-model-cancel'),
  dlgReset: $('#btn-model-reset'),
};

const state = {
  page: null,
  prevPage: null,
  model: null,
  modelPromise: null,
  camera: new Camera(el.video),
  live: null,
  mode: 'camera',     // 'camera' = กล้องสด, 'photo' = รูปจากเครื่อง
  photoUrl: null,
  pendingFile: null,  // รูปที่เลือกจากหน้าแรก รอเปิดในหน้าสแกน
  token: 0,           // กันงานเก่าที่ยังค้าง (เช่นกดออกระหว่างรอกล้อง)
  resumeOnShow: false,
};

// ---------------- โมเดล ----------------
const savedModelUrl = () => (CONFIG.ALLOW_MODEL_CHANGE && localStorage.getItem(LS_MODEL)) || '';
const modelUrl = () => savedModelUrl() || CONFIG.MODEL_URL;

function ensureModel() {
  if (!state.modelPromise) {
    renderModelStatus('loading');
    state.modelPromise = loadModel(modelUrl()).then(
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

function useModel(m, url) {
  const old = state.model;
  state.model = m;
  state.modelPromise = Promise.resolve(m);
  if (url) localStorage.setItem(LS_MODEL, normalizeModelUrl(url));
  else localStorage.removeItem(LS_MODEL);
  if (old && old !== m) old.dispose();
  renderModelStatus('ready');
}

function renderModelStatus(kind, err) {
  el.modelDot.dataset.state = kind;
  el.modelLabels.replaceChildren();
  if (kind === 'loading') {
    el.modelStatus.textContent = 'กำลังโหลดโมเดล…';
  } else if (kind === 'error') {
    el.modelStatus.textContent = err?.message || 'โหลดโมเดลไม่สำเร็จ';
  } else {
    const m = state.model;
    el.modelStatus.textContent = `โมเดลพร้อม · ${m.labels.length} คลาส`;
    for (const label of m.labels) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = label;
      el.modelLabels.append(chip);
    }
    buildBars(m.labels);
  }
  const url = normalizeModelUrl(modelUrl());
  el.modelSource.textContent = /^https?:/.test(url)
    ? url.replace(/^https?:\/\//, '')
    : url === './sample-model/' ? 'โมเดลตัวอย่าง (หมา/แมว)' : `โมเดลในเว็บ ${url}`;
  el.btnModelRetry.hidden = kind !== 'error';
  el.btnModel.hidden = !CONFIG.ALLOW_MODEL_CHANGE;
}

// ---------------- แสดงผลทาย ----------------
const pct = (p) => `${Math.round(p * 100)}%`;

function buildBars(labels) {
  el.bars.replaceChildren(...labels.map((label) => {
    const li = document.createElement('li');
    li.innerHTML = '<span class="bar-label"></span><span class="bar-track"><span class="bar-fill"></span></span><span class="bar-pct"></span>';
    li.querySelector('.bar-label').textContent = label;
    return li;
  }));
  resetAnswer();
}

function resetAnswer() {
  el.answer.dataset.state = 'idle';
  el.answerLabel.textContent = '…';
  el.answerProb.textContent = '';
  for (const li of el.bars.children) {
    li.classList.remove('top');
    li.querySelector('.bar-fill').style.transform = 'scaleX(0)';
    li.querySelector('.bar-pct').textContent = '';
  }
}

function renderResult(r) {
  const sure = r.top.prob >= CONFIG.CONFIDENCE;
  el.answer.dataset.state = sure ? 'sure' : 'unsure';
  el.answerLabel.textContent = sure ? r.top.label : 'ไม่แน่ใจ…';
  el.answerProb.textContent = sure
    ? `มั่นใจ ${pct(r.top.prob)}`
    : `ใกล้เคียงสุด: ${r.top.label} ${pct(r.top.prob)}`;
  r.items.forEach((it, i) => {
    const li = el.bars.children[i];
    if (!li) return;
    li.classList.toggle('top', i === r.top.index);
    li.querySelector('.bar-fill').style.transform = `scaleX(${it.prob})`;
    li.querySelector('.bar-pct').textContent = pct(it.prob);
  });
}

// ---------------- ข้อความบนจอกล้อง ----------------
const HELP = {
  insecure: 'ต้องเปิดแอปจากลิงก์ https:// เท่านั้น (เปิดจากไฟล์ในเครื่อง หรือ http:// ธรรมดา เบราว์เซอร์จะไม่ให้ใช้กล้อง)',
  'camera-unsupported': 'ลองเปิดลิงก์นี้ด้วย Chrome หรือ Safari — เบราว์เซอร์ในแอป LINE / Facebook มักเปิดกล้องไม่ได้',
  'camera-denied': 'กดไอคอนกล้องหรือแม่กุญแจที่แถบที่อยู่ แล้วเลือก "อนุญาต" · iPhone: ตั้งค่า › Safari › กล้อง › อนุญาต จากนั้นกดลองอีกครั้ง',
  'camera-not-found': 'เครื่องนี้ไม่มีกล้อง — เลือกรูปจากเครื่องแทนได้',
  'camera-busy': 'ปิดแอปอื่นที่ใช้กล้องอยู่ (เช่น Zoom, Meet, แอปกล้อง) แล้วลองอีกครั้ง',
  network: 'ตรวจอินเทอร์เน็ต แล้วลองอีกครั้ง',
  'not-found': 'กลับไปหน้าแรก กด "เปลี่ยนโมเดล" แล้ววางลิงก์ใหม่',
  'wrong-type': 'ใน Teachable Machine ต้องสร้างแบบ Image Project',
};

function showMsg({ loading = false, text = '', help = '', actions = [] }) {
  el.msg.hidden = false;
  el.msg.classList.toggle('loading', loading);
  el.msgText.textContent = text;
  el.msgHelp.textContent = help;
  el.msgHelp.hidden = !help;
  el.msgActions.replaceChildren(...actions.map(([label, onClick, ghost]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn ${ghost ? 'btn-ghost' : 'btn-primary'}`;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }));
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
  resetAnswer();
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
  clearPhoto();
  hideMsg();
}

function stopLive() {
  state.live?.stop();
  state.live = null;
}

async function startCamera({ facing, exact = false } = {}) {
  const token = ++state.token;
  state.mode = 'camera';
  stopLive();
  clearPhoto();
  el.video.hidden = false;
  el.guide.hidden = true;
  el.btnCamera.hidden = true;
  showMsg({ loading: true, text: 'กำลังเปิดกล้อง…' });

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
  layoutGuide();
  state.live = new LiveClassifier(model, state.camera, renderResult, {
    fps: CONFIG.FPS,
    onError: (e) => console.error(e),
  });
  state.live.start();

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

async function showPhoto(file) {
  const token = ++state.token;
  state.mode = 'photo';
  stopLive();
  state.camera.stop();
  el.video.hidden = true;
  el.guide.hidden = true;
  el.btnFlip.hidden = true;
  el.btnCamera.hidden = false;
  resetAnswer();
  showMsg({ loading: true, text: 'กำลังดูรูป…' });
  try {
    const [model, { img, url }] = await Promise.all([ensureModel(), loadImageFile(file)]);
    if (token !== state.token) {
      URL.revokeObjectURL(url);
      return;
    }
    clearPhoto();
    state.photoUrl = url;
    el.photo.src = url;
    el.photo.hidden = false;
    await el.photo.decode().catch(() => {});
    hideMsg();
    layoutGuide();
    renderResult(await model.predict(img));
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
  el.photo.hidden = true;
  el.photo.removeAttribute('src');
}

/** วางกรอบให้ตรงกับส่วนที่ AI มองเห็นจริง (ตรงกลางภาพ เป็นจัตุรัส) */
function layoutGuide() {
  const W = el.stage.clientWidth;
  const H = el.stage.clientHeight;
  let box = null;
  if (state.mode === 'camera' && state.camera.active) {
    box = visibleSquare(el.video.videoWidth, el.video.videoHeight, W, H, 'cover');
  } else if (state.mode === 'photo' && !el.photo.hidden) {
    box = visibleSquare(el.photo.naturalWidth, el.photo.naturalHeight, W, H, 'contain');
  }
  el.guide.hidden = !box;
  if (box) {
    Object.assign(el.guide.style, {
      left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
    });
  }
}

function pickPhoto() {
  el.file.value = '';
  el.file.click();
}

// ---------------- เปลี่ยนหน้า ----------------
const PAGES = ['home', 'scan'];

function route() {
  const name = location.hash.replace(/^#\/?/, '') || 'home';
  const page = PAGES.includes(name) ? name : 'home';
  if (page === state.page) return;
  if (state.page === 'scan') leaveScan();
  state.prevPage = state.page;
  state.page = page;
  for (const s of document.querySelectorAll('[data-page]')) s.hidden = s.dataset.page !== page;
  if (page === 'scan') enterScan();
}

function goHome() {
  if (state.prevPage === 'home') history.back(); // ปุ่มย้อนกลับของมือถือจะได้ไม่วนกลับมาหน้ากล้อง
  else location.hash = '#/';
}

// ---------------- กล่องเปลี่ยนโมเดล ----------------
function openModelDialog() {
  el.dlgInput.value = savedModelUrl();
  el.dlgError.hidden = true;
  el.dlgReset.hidden = !savedModelUrl();
  el.dlg.showModal();
}

async function saveModelFromDialog(ev) {
  ev.preventDefault();
  const url = el.dlgInput.value.trim();
  if (!url) {
    el.dlgError.textContent = 'วางลิงก์โมเดลก่อน';
    el.dlgError.hidden = false;
    return;
  }
  el.dlgSave.disabled = true;
  el.dlgSave.textContent = 'กำลังลองโหลด…';
  el.dlgError.hidden = true;
  try {
    useModel(await loadModel(url), url); // โหลดได้จริงก่อนค่อยบันทึก
    el.dlg.close();
  } catch (err) {
    el.dlgError.textContent = err?.message || 'โหลดโมเดลไม่สำเร็จ';
    el.dlgError.hidden = false;
  } finally {
    el.dlgSave.disabled = false;
    el.dlgSave.textContent = 'ใช้โมเดลนี้';
  }
}

function resetModel() {
  localStorage.removeItem(LS_MODEL);
  const old = state.model;
  state.model = null;
  state.modelPromise = null;
  old?.dispose();
  el.dlg.close();
  ensureModel().catch(() => {});
}

// ---------------- ผูกปุ่ม ----------------
el.btnBack.addEventListener('click', goHome);
el.btnFlip.addEventListener('click', () => startCamera({
  facing: state.camera.facing === 'user' ? 'environment' : 'user',
  exact: true,
}));
el.btnCamera.addEventListener('click', () => startCamera());
for (const b of document.querySelectorAll('[data-pick-photo]')) b.addEventListener('click', pickPhoto);
el.file.addEventListener('change', () => {
  const f = el.file.files?.[0];
  if (!f) return;
  if (state.page === 'scan') showPhoto(f);
  else {
    state.pendingFile = f;
    location.hash = '#/scan';
  }
});

el.btnModel.addEventListener('click', openModelDialog);
el.btnModelRetry.addEventListener('click', () => ensureModel().catch(() => {}));
el.dlgForm.addEventListener('submit', saveModelFromDialog);
el.dlgCancel.addEventListener('click', () => el.dlg.close());
el.dlgReset.addEventListener('click', resetModel);

new ResizeObserver(layoutGuide).observe(el.stage);
el.video.addEventListener('resize', layoutGuide); // หมุนจอแล้วขนาดวิดีโอเปลี่ยน

// สลับไปแอปอื่น → ปิดกล้อง (ประหยัดแบต + ไฟกล้องดับ) กลับมาค่อยเปิดใหม่
document.addEventListener('visibilitychange', () => {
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

window.addEventListener('hashchange', route);
route();
ensureModel().catch(() => {}); // โหลดโมเดลรอไว้ตั้งแต่เปิดแอป

// ============================================================
//  pharmacy.js — หน้า "ร้านยาใกล้ฉัน"
//  ขอตำแหน่ง (ผู้ใช้กดเอง) → แผนที่ Google ค้นร้านขายยารอบตัว · ปุ่มเปิดแอป Google Maps เพื่อนำทาง
//  ตำแหน่งใช้เปิดแผนที่เท่านั้น ไม่เก็บลงเครื่อง/ไม่ส่งไปที่อื่น
// ============================================================
const QUERY = 'ร้านขายยา';
const $ = (sel) => document.querySelector(sel);

const el = {
  empty: $('#map-empty'),
  text: $('#map-text'),
  help: $('#map-help'),
  locate: $('#btn-locate'),
  locateText: $('#btn-locate span'),
  frame: $('#map-frame'),
  gmaps: $('#btn-gmaps'),
};

let coords = null; // { lat, lng } ระหว่างเปิดแอป (ไม่บันทึก)
let busy = false;

export function enter() {
  if (coords) return showMap(coords);
  // เคยอนุญาตตำแหน่งแล้ว → แสดงแผนที่ให้เลย ไม่ต้องกดซ้ำ
  navigator.permissions?.query({ name: 'geolocation' })
    .then((p) => { if (p.state === 'granted' && !coords) locate(); })
    .catch(() => {});
}

function setMsg(text, help = '') {
  el.text.textContent = text;
  el.help.textContent = help;
  el.help.hidden = !help;
}

function locate() {
  if (busy) return;
  if (!('geolocation' in navigator)) {
    setMsg('เครื่องนี้หาตำแหน่งไม่ได้', 'กดปุ่ม "เปิดใน Google Maps" ด้านล่างแทน');
    return;
  }
  busy = true;
  el.locate.disabled = true;
  el.locateText.textContent = 'กำลังหาตำแหน่ง…';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      busy = false;
      el.locate.disabled = false;
      el.locateText.textContent = 'ใช้ตำแหน่งของฉัน';
      coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      showMap(coords);
    },
    (err) => {
      busy = false;
      el.locate.disabled = false;
      el.locateText.textContent = 'ลองอีกครั้ง';
      if (err.code === err.PERMISSION_DENIED) {
        setMsg('ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง',
          'เปิดสิทธิ์ตำแหน่งที่ไอคอนแม่กุญแจ/การตั้งค่าเบราว์เซอร์ หรือกด "เปิดใน Google Maps" ด้านล่างแทน');
      } else {
        setMsg('หาตำแหน่งไม่สำเร็จ', 'เปิด GPS / ตำแหน่งของเครื่อง แล้วลองอีกครั้ง');
      }
    },
    { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60 * 1000 },
  );
}

function showMap({ lat, lng }) {
  const ll = `${lat.toFixed(4)},${lng.toFixed(4)}`; // ละเอียด ~10 ม. พอสำหรับหาร้าน
  const src = `https://maps.google.com/maps?q=${encodeURIComponent(QUERY)}&ll=${ll}&z=15&hl=th&output=embed`;
  if (el.frame.getAttribute('src') !== src) el.frame.src = src;
  el.frame.hidden = false;
  el.empty.hidden = true;
  el.gmaps.href = `https://www.google.com/maps/search/${encodeURIComponent(QUERY)}/@${ll},15z`;
}

el.locate.addEventListener('click', locate);

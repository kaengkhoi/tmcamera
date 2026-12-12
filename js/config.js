// ============================================================
//  ตั้งค่าแอป — ปกติแก้แค่ไฟล์นี้
// ============================================================
export const CONFIG = {
  // ลิงก์โมเดล Teachable Machine (Image Project)
  //  • แบบลิงก์: Export Model → แท็บ Tensorflow.js → Upload my model → คัดลอกลิงก์ เช่น
  //      'https://teachablemachine.withgoogle.com/models/AbCdEf123/'
  //  • แบบไฟล์:  Download my model → แตก zip ไว้ที่ web/model/ แล้วใส่ './model/'
  MODEL_URL: './sample-model/',

  // ความมั่นใจขั้นต่ำ (0–1) — ต่ำกว่านี้แอปจะขึ้นว่า "ไม่แน่ใจ"
  CONFIDENCE: 0.7,

  // ทายกี่ครั้งต่อวินาทีตอนเปิดกล้อง (8–15 กำลังดี มากไปเปลืองแบต)
  FPS: 10,

  // ให้กด "เปลี่ยนโมเดล" ในแอปได้ (ช่วงทดลอง) — ใช้งานจริงตั้งเป็น false
  ALLOW_MODEL_CHANGE: true,
};

# กล้องทายของ

เว็บแอปเปิดกล้องแล้ว AI บอกว่าสิ่งที่เห็นคืออะไร ใช้โมเดลจาก
[Teachable Machine](https://teachablemachine.withgoogle.com) (Image Project)

**เปิดใช้:** https://kaengkhoi.github.io/tmcamera/
— บนมือถือกด "เพิ่มไปที่หน้าจอโฮม" จะได้ไอคอนเหมือนแอป

- AI ทำงานบนเครื่องผู้ใช้ด้วย TensorFlow.js ภาพจากกล้องไม่ถูกส่งออกไปไหน
- ลิงก์โมเดลตั้งที่ `js/config.js`
- อยู่ระหว่างพัฒนา: หน้าตาเป็นแบบชั่วคราว

## โมเดลตัวอย่าง (`sample-model/`)

โมเดลหมา/แมวไว้ทดลองเท่านั้น เทรนจากรูป 100 รูปของ **Oxford-IIIT Pet Dataset**
— O. M. Parkhi, A. Vedaldi, A. Zisserman, C. V. Jawahar, *Cats and Dogs*, CVPR 2012
— https://www.robots.ox.ac.uk/~vgg/data/pets/ · สัญญาอนุญาต CC BY-SA 4.0

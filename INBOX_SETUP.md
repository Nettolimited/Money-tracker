# กล่องรายการรอยืนยัน (Inbox) & อ่านสลิปด้วย Gemini API

เวอร์ชัน 6.4 เพิ่ม **กล่องรายการรอยืนยัน (Inbox)** ที่รองรับทั้ง **อ่านรูปสลิปหลายใบด้วย Gemini API (`slip-scan.js`)** และ **วาง/รับแจ้งเตือนธนาคารไทย (`notify-parser.js` + `notify-ingest.js`)**

## ตั้งค่าอ่านรูปสลิปด้วย Gemini API (อ่านโน้ต/บันทึกช่วยจำบนสลิปได้!)
1. ไปที่ Netlify → **Site settings → Environment variables** แล้วเพิ่ม:
   - `GEMINI_API_KEY`: คีย์จาก Google AI Studio
   - *(ไม่บังคับ)* `GEMINI_SLIP_MODEL`: ค่าเริ่มต้นคือ `gemini-helium`
2. หลัง Deploy แล้ว เปิดแอป → กด **`📥 กล่องรอยืนยัน`** → กด **`🖼️ เลือกรูปสลิปจากแกลเลอรี่ (หลายใบได้)`**
   - ระบบย่อรูปอัตโนมัติในเครื่องก่อนส่ง และตั้ง `store: false` เพื่อความเป็นส่วนตัว
   - อ่านทั้ง **ยอดเงิน / วันที่ / ร้านค้า / ธนาคาร** และ **โน้ต (Memo) ที่พิมพ์หรือเขียนลงบนสลิป** พร้อมแนะนำหมวดหมู่ให้ตรงกับที่มีอยู่

## วิธีใช้งานวางข้อความแจ้งเตือน (ไม่ต้องตั้งค่าเพิ่ม)
1. แตะปุ่ม **กล่องรอยืนยัน (Inbox)** บนหน้าแรก
2. เปิดแถบ **หรือวางข้อความแจ้งเตือนธนาคาร / SMS** (วางได้หลายบรรทัดพร้อมกัน) เช่น
   - `เงินออกจากบัญชี X-1234 ไปยัง ร้านป้าดา จำนวน 65.50 บาท`
   - `ได้รับเงินโอน 32,000.00 บาท`
3. กด **แยกรายการเข้ากล่อง** ระบบจะกรองโปรโมชัน/OTP ออกให้เอง และเดาบัญชี/หมวดหมู่ให้เบื้องต้น
4. ตรวจเลือกหมวดหมู่/บัญชี แล้วกด **✓ ยืนยันบันทึก** (ใช้ `createTransaction` และ `saveData` เดิมของแอป)

## วิธีต่อ MacroDroid บน Samsung (ดักแจ้งเตือนอัตโนมัติ)
1. ตั้งค่า Environment Variables ใน Netlify (เลือกใส่ได้ตามต้องการ):
   - `INGEST_SECRET`: รหัสลับที่ตั้งเอง (ส่งผ่าน header `X-Ingest-Secret`)
   - `FIREBASE_DB_URL`: URL ของ Firebase Realtime Database
   - `FIREBASE_UID`: UID บัญชีของคุณ
   - `FIREBASE_DB_AUTH`: secret/token สำหรับเขียนลง `/users/{uid}/inbox/` (หากกฎ Firebase บังคับ auth)
2. ในแอป **MacroDroid** สร้าง Macro ใหม่:
   - **Trigger**: Notification Received → เลือกแอปธนาคารที่ต้องการ (K PLUS, SCB EASY, Krungthai NEXT, TrueMoney)
   - **Action**: HTTP Request (`POST`) ไปที่
     `https://money-tacking.netlify.app/.netlify/functions/notify-ingest`
   - **Headers**:
     - `Content-Type: application/json`
     - `X-Ingest-Secret: <รหัสที่ตั้งไว้>`
   - **Body (JSON)**:
     ```json
     {
       "app": "{not_app_name}",
       "title": "{not_title}",
       "text": "{notification}"
     }
     ```
3. ทดสอบ parser ในเครื่องได้ด้วยคำสั่ง:
   ```sh
   node --test tests/notify-parser.test.cjs tests/voice-expense.test.cjs tests/speech-transcript.test.cjs
   ```

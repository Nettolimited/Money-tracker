const test = require('node:test');
const assert = require('node:assert/strict');
const { parseNotification, matchAccountToApp } = require('../notify-parser.js');

const fixedNow = new Date('2026-12-28T10:00:00+07:00');

test('Parses K PLUS expense notification with merchant and amount', () => {
  const res = parseNotification({
    app: 'K PLUS',
    title: 'แจ้งเตือนเงินออก',
    text: 'เงินออกจากบัญชี X-1234 ไปยัง ร้านป้าดา จำนวน 65.50 บาท'
  }, { now: fixedNow });

  assert.equal(res.ignored, false);
  assert.equal(res.draft.type, 'expense');
  assert.equal(res.draft.amount, 65.5);
  assert.equal(res.draft.accountHint, 'KBank');
  assert.equal(res.draft.merchant, 'ร้านป้าดา');
  assert.equal(res.draft.date, '2026-12-28');
});

test('Parses SCB income notification accurately', () => {
  const res = parseNotification({
    app: 'SCB EASY',
    title: 'เงินเข้าบัญชี',
    text: 'ได้รับเงินโอน 32,000.00 บาท เข้าบัญชี xxx-1234'
  }, { now: fixedNow });

  assert.equal(res.ignored, false);
  assert.equal(res.draft.type, 'income');
  assert.equal(res.draft.amount, 32000);
  assert.equal(res.draft.accountHint, 'SCB');
});

test('Suggests category for Amazon coffee and Thai digits', () => {
  const res = parseNotification({
    app: 'TrueMoney',
    text: 'ชำระเงิน ร้านอเมซอน จำนวน ๕๕ บาท'
  }, { now: fixedNow });

  assert.equal(res.ignored, false);
  assert.equal(res.draft.type, 'expense');
  assert.equal(res.draft.amount, 55);
  assert.equal(res.draft.accountHint, 'TrueMoney');
  assert.equal(res.draft.categoryHint, 'กาแฟ/น้ำหวาน');
});

test('Ignores promotional and OTP notifications', () => {
  assert.equal(parseNotification({ text: 'รหัส OTP ของคุณคือ 123456 ห้ามบอกใคร' }).ignored, true);
  assert.equal(parseNotification({ text: 'โปรโมชันพิเศษ! รับส่วนลด 100 บาท เมื่อช้อปครบ 500 บาท' }).ignored, true);
  assert.equal(parseNotification({ text: 'ระบบจะปิดปรับปรุงชั่วคราวคืนนี้' }).ignored, true);
});

test('Parses pasted multi-line or plain Thai expense message', () => {
  const res = parseNotification('จ่ายเงิน 7-Eleven 129 บาท', { now: fixedNow });
  assert.equal(res.ignored, false);
  assert.equal(res.draft.type, 'expense');
  assert.equal(res.draft.amount, 129);
  assert.equal(res.draft.categoryHint, 'ของใช้');
});

test('Extracts 24-hour time from notification text when present', () => {
  const res = parseNotification('SCB: ชำระเงิน 250.00 บาท เวลา 18.42 น.', { now: fixedNow });
  assert.equal(res.ignored, false);
  assert.equal(res.draft.time, '18:42');
});

test('Does not mistake decimal baht amount like 10.00 for clock time', () => {
  const res = parseNotification('เงินออกจากบัญชี ไปยัง ร้านทดสอบ จำนวน 10.00 บาท เวลา 16:58 น.', { now: fixedNow });
  assert.equal(res.ignored, false);
  assert.equal(res.draft.amount, 10);
  assert.equal(res.draft.time, '16:58');
  const noTime = parseNotification('เงินออกจากบัญชี จำนวน 10.00 บาท', { now: fixedNow });
  assert.equal(noTime.draft.time, '');
});

test('Parses English and mixed alerts from YouTrip, KTC, MAKE, and ttb', () => {
  const yt = parseNotification({ app: 'YouTrip', text: 'You spent THB 185.00 at Starbucks' }, { now: fixedNow });
  assert.equal(yt.ignored, false);
  assert.equal(yt.draft.type, 'expense');
  assert.equal(yt.draft.amount, 185);
  assert.equal(yt.draft.accountHint, 'YouTrip');

  const ktc = parseNotification({ app: 'KTC Mobile', text: 'รายการใช้จ่าย 420.50 บาท ที่ PTT Station เวลา 08:15' }, { now: fixedNow });
  assert.equal(ktc.ignored, false);
  assert.equal(ktc.draft.amount, 420.5);
  assert.equal(ktc.draft.accountHint, 'KTC');
  assert.equal(ktc.draft.time, '08:15');

  const mk = parseNotification({ app: 'MAKE by KBank', text: 'โอนออก 50.00 บาท ไปยัง นายสมชาย' }, { now: fixedNow });
  assert.equal(mk.ignored, false);
  assert.equal(mk.draft.amount, 50);
  assert.equal(mk.draft.accountHint, 'MAKE');
});

test('Parses real MAKE by KBank notification (คุณโอน ฿370.00 ให้ ...)', () => {
  const res = parseNotification({
    app: 'MAKE by KBank',
    title: '💸 คุณโอน ฿370.00 ให้ พร...',
    text: 'ให้ พรเกษม-เซ็นทรัล;'
  }, { now: fixedNow });
  assert.equal(res.ignored, false);
  assert.equal(res.draft.type, 'expense');
  assert.equal(res.draft.amount, 370);
  assert.equal(res.draft.accountHint, 'MAKE');
});

test('Handles all 3 real UCHOOSE notifications accurately (SPENDING 549, PROMOTION ignored, CARD BENEFIT 25)', () => {
  const spending = parseNotification({
    app: 'UCHOOSE',
    title: 'SPENDING [KRUNGSRI NOW PLATINUM CREDIT CARD]',
    text: 'ขอบคุณที่ใช้บัตร X-9362@SHOPEEPAY*SHOPEE ยอด 549.00 บาท'
  }, { now: fixedNow });
  assert.equal(spending.ignored, false);
  assert.equal(spending.draft.type, 'expense');
  assert.equal(spending.draft.amount, 549);
  assert.equal(spending.draft.merchant, 'SHOPEEPAY*SHOPEE');
  assert.equal(spending.draft.accountHint, 'UCHOOSE');

  const promo = parseNotification({
    app: 'UCHOOSE',
    title: 'PROMOTION [KRUNGSRI NOW PLATINUM CREDIT CARD]',
    text: 'คุณมียอดใช้จ่ายที่ร้านค้าออนไลน์ กรณีคะแนนสะสมเพียงพอ แลกรับเครดิตเงินคืน10%(เริ่มต้นทุก 500 คะแนนรับเครดิตเงินคืน 50 บาท) 1 ธ.ค.69 - 31 ธ.ค.69 แลกเลยคลิก https://uchoose.onelink.me/Cu0I/sacbtan0 ใช้เท่าที่จำเป็นและชำระคืนได้เต็มจำนวนตามกำหนด จะได้ไม่เสียดอกเบี้ย 16%ต่อปี'
  }, { now: fixedNow });
  assert.equal(promo.ignored, true);
  assert.equal(promo.reason, 'promo_or_otp');

  const cashback = parseNotification({
    app: 'UCHOOSE',
    title: 'CARD BENEFIT [KRUNGSRI NOW PLATINUM CREDIT CARD]',
    text: 'คุณได้รับเครดิตเงินคืน 25.00 บาท จากรายการ เครดิตเงินคืน 5% หมวดออนไลน์ ผ่านบัตรเครดิต Krungsri NOW จากยอดใช้จ่ายที่ SHOPEEPAY*SHOPEE วันที่ 30/12/2026'
  }, { now: fixedNow });
  assert.equal(cashback.ignored, false);
  assert.equal(cashback.draft.type, 'income');
  assert.equal(cashback.draft.amount, 25);
  assert.equal(cashback.draft.merchant, 'SHOPEEPAY*SHOPEE');
  assert.equal(cashback.draft.categoryHint, 'เครดิตเงินคืน');
  assert.equal(cashback.draft.date, '2026-12-30');
});

test('Maps notification hints and app names directly to app DEFAULT_ACCOUNTS', () => {
  const appAccounts = ['QR Code', 'เงินสด', 'KBank', 'KTC', 'TTB', 'Make', 'Krungsri NOW', 'Easy Pass', 'Spaylater', 'ShopeePay', 'SCB Easy', 'TRUE Money'];

  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'UCHOOSE', sourceApp: 'UCHOOSE', rawText: 'X-9362@SHOPEEPAY*SHOPEE' }), 'Krungsri NOW');
  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'TrueMoney', sourceApp: 'TrueMoney' }), 'TRUE Money');
  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'SCB', sourceApp: 'SCB EASY' }), 'SCB Easy');
  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'MAKE', sourceApp: 'MAKE by KBank' }), 'Make');
  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'ttb', sourceApp: 'ttb touch' }), 'TTB');
  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'KBank', sourceApp: 'K PLUS' }), 'KBank');
  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'KTC', sourceApp: 'KTC Mobile' }), 'KTC');
  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'ShopeePay' }), 'ShopeePay');
  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'Spaylater' }), 'Spaylater');
  assert.equal(matchAccountToApp(appAccounts, { accountHint: 'Easy Pass' }), 'Easy Pass');
  assert.equal(matchAccountToApp(appAccounts, { sourceApp: 'Unknown', rawText: 'จ่ายผ่านบัตร Krungsri NOW' }), 'Krungsri NOW');
});

test('Parses K PLUS รายการใช้บัตร notification (77.00 บาท ที่ TMN*TMN 7-11)', () => {
  const res = parseNotification({
    app: 'K PLUS',
    title: 'รายการใช้บัตร',
    text: 'หมายเลขบัตร xxxx-xxxx-xxxx-3817 จำนวนเงิน 77.00 บาท ที่ TMN*TMN 7-11'
  }, { now: fixedNow });

  assert.equal(res.ignored, false);
  assert.equal(res.draft.type, 'expense');
  assert.equal(res.draft.amount, 77);
  assert.equal(res.draft.merchant, 'TMN*TMN 7-11');
  assert.equal(res.draft.accountHint, 'KBank');
  assert.equal(res.draft.categoryHint, 'ของใช้');
});

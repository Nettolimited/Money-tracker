(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MoneyNotifyParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PROMO_PATTERNS = [
    /\botp\b/i,
    /รหัสยืนยัน/,
    /โปรโมชัน|โปรโมชั่น/,
    /ส่วนลด|คูปอง|แคชแบ็ก|cashback/i,
    /รับสิทธิ์|สิทธิพิเศษ|ลุ้นรับ/,
    /ช้อปครบ|สมัครบัตร|สินเชื่อ|ผ่อน\s*0%/,
    /อัปเดตเวอร์ชัน|ปรับปรุงระบบ/
  ];

  const BANK_HINTS = [
    { re: /make\s*by\s*kbank|make/i, account: 'MAKE' },
    { re: /k\s*plus|kbank|กสิกร|เคพลัส/i, account: 'KBank' },
    { re: /\bscb\b|ไทยพาณิชย์/i, account: 'SCB' },
    { re: /krungthai|ktb|กรุงไทย|เป๋าตัง/i, account: 'KTB' },
    { re: /bualuang|bbl|กรุงเทพ/i, account: 'BBL' },
    { re: /baac|ธ\.?ก\.?ส/i, account: 'BAAC' },
    { re: /ttb|ทหารไทย|ธนชาต/i, account: 'ttb' },
    { re: /kept/i, account: 'Kept' },
    { re: /uchoose/i, account: 'UCHOOSE' },
    { re: /kma|krungsri|กรุงศรี/i, account: 'Krungsri' },
    { re: /ktc/i, account: 'KTC' },
    { re: /youtrip/i, account: 'YouTrip' },
    { re: /alipay/i, account: 'Alipay' },
    { re: /dime/i, account: 'Dime!' },
    { re: /truemoney|ทรูมันนี่|wallet/i, account: 'TrueMoney' },
    { re: /promptpay|พร้อมเพย์/i, account: 'PromptPay' }
  ];

  const INCOME_RE = /(เงินเข้า|รับเงิน|รับโอน|ได้รับเงิน|มีเงินเข้า|ฝากเงิน|รายการฝาก|เข้าบัญชี|รับชำระ|คุณได้รับ|received|deposit|credited|refund|เงินคืน)/i;
  const EXPENSE_RE = /(เงินออก|ออกจากบัญชี|ชำระ|จ่าย|คุณโอน|โอนเงิน|โอนออก|โอนให้|\bโอน\b|หักบัญชี|ซื้อสินค้า|ตัดบัตร|ตัดเงิน|ถอนเงิน|ถอนจาก|รายการถอน|รายการจ่าย|รายการใช้จ่าย|รายการโอน|ยอดใช้จ่าย|ยอดชำระ|spent|paid|payment|purchase|transfer(?:red)?|withdraw(?:n)?|debited|charged)/i;

  function localToday(now) {
    const d = now instanceof Date ? now : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function extractAmount(text) {
    const normalized = String(text || '').replace(/[๐-๙]/g, ch => String(ch.charCodeAt(0) - 0x0E50));
    const patterns = [
      /([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*(?:บาท|บ\.|thb)/i,
      /(?:฿|thb)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/i,
      /(?:จำนวน(?:เงิน)?|ยอด(?:เงิน|ใช้จ่าย|ชำระ)?|จ่าย(?:เงิน)?|โอน(?:เงิน)?|รับ(?:เงิน|โอน)?|ชำระ(?:เงิน)?|เงินเข้า|เงินออก|หัก(?:บัญชี)?|ตัดบัตร|ถอน(?:เงิน)?|spent|paid|payment|purchase|amount|transfer(?:red)?)\s*(?:of|:|-)?\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\b/i
    ];
    for (const re of patterns) {
      const m = normalized.match(re);
      if (m && m[1]) {
        const val = parseFloat(m[1].replace(/,/g, ''));
        if (Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
      }
    }
    return null;
  }

  function extractMerchant(text) {
    const patterns = [
      /(?:ไปยัง|ที่ร้าน|ที่|ให้แก่|ให้|ร้าน|merchant|to)\s+([^\n\r]+?)(?:\s+(?:จำนวน|ยอด|เมื่อ|วันที่|เวลา|คงเหลือ|ผ่าน|ref|รหัส)|$)/i
    ];
    for (const re of patterns) {
      const m = String(text || '').match(re);
      if (m && m[1]) {
        const cleaned = m[1].replace(/^(?:บจก\.|หจก\.)\s*/i, '').trim().replace(/[.,:]+$/, '');
        if (cleaned.length >= 2 && cleaned.length <= 60) return cleaned;
      }
    }
    return '';
  }

  function detectAccount(text, appName) {
    const hay = `${appName || ''} ${text || ''}`;
    for (const h of BANK_HINTS) {
      if (h.re.test(hay)) return h.account;
    }
    return '';
  }

  function suggestCategory(type, text, merchant) {
    if (type === 'income') return 'เงินเดือน';
    const hay = `${text || ''} ${merchant || ''}`.toLowerCase();
    if (/กาแฟ|amazon|อเมซอน|อะเมซอน|starbucks|ชานม|cafe|น้ำปั่น|โกโก้/.test(hay)) return 'กาแฟ/น้ำหวาน';
    if (/7-eleven|7-11|เซเว่น|big c|lotus|โลตัส|makro|แม็คโคร|top|tops/.test(hay)) return 'ของใช้';
    if (/ข้าว|ก๋วยเตี๋ยว|grab\s*food|lineman|line\s*man|อาหาร|mk|kfc|mcdonald|สุกี้/.test(hay)) return 'อาหาร';
    if (/ปตท|ptt|บางจาก|shell|caltex|น้ำมัน|esso/.test(hay)) return 'น้ำมัน';
    if (/bts|mrt|grab|bolt|ทางด่วน|easypass|ค่าเดินทาง/.test(hay)) return 'เดินทาง';
    if (/netflix|spotify|youtube|ais|true|dtac|การไฟฟ้า|ประปา|เน็ต|บิล/.test(hay)) return 'บิล/รายเดือน';
    return '';
  }

  function extractTime(text) {
    const normalized = String(text || '').replace(/[๐-๙]/g, ch => String(ch.charCodeAt(0) - 0x0E50));
    const patterns = [
      /เวลา\s*([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:น\.?)?/,
      /\b([01]?\d|2[0-3]):([0-5]\d)\b/,
      /\b([01]?\d|2[0-3])\.([0-5]\d)\s*น\.?/
    ];
    for (const re of patterns) {
      const m = normalized.match(re);
      if (m) return `${String(m[1]).padStart(2, '0')}:${m[2]}`;
    }
    return '';
  }

  function parseNotification(input, options) {
    const opts = options || {};
    const title = typeof input === 'string' ? '' : String(input?.title || '').trim();
    const body = typeof input === 'string' ? input.trim() : String(input?.text || input?.body || '').trim();
    const appName = typeof input === 'string' ? '' : String(input?.app || input?.sourceApp || '').trim();
    const combined = [title, body].filter(Boolean).join(' ').trim();

    if (!combined) return { ignored: true, reason: 'empty' };

    for (const re of PROMO_PATTERNS) {
      if (re.test(combined)) return { ignored: true, reason: 'promo_or_otp' };
    }

    const amount = extractAmount(combined);
    if (!amount) return { ignored: true, reason: 'no_amount' };

    const isInc = INCOME_RE.test(combined);
    const isExp = EXPENSE_RE.test(combined);
    if (!isInc && !isExp) return { ignored: true, reason: 'not_transaction' };

    const type = isInc && !isExp ? 'income' : 'expense';
    const merchant = extractMerchant(combined);
    const accountHint = detectAccount(combined, appName);
    const categoryHint = suggestCategory(type, combined, merchant);
    const date = localToday(opts.now);
    const time = extractTime(combined);
    const splitHint = /(กับแฟน|หารแฟน|หารกับแฟน|หาร\s*2|แชร์กับแฟน|แชร์กัน|กองกลาง|split\s*bill)/i.test(combined);

    return {
      ignored: false,
      draft: {
        id: 'inb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        source: 'notification',
        sourceApp: appName || accountHint || 'แจ้งเตือน',
        type,
        amount,
        merchant,
        categoryHint,
        accountHint,
        splitHint,
        date,
        time,
        note: merchant ? merchant : combined.slice(0, 80),
        rawText: combined.slice(0, 240),
        createdAt: new Date().toISOString()
      }
    };
  }

  return {
    parseNotification,
    extractAmount,
    extractTime,
    extractMerchant,
    detectAccount,
    suggestCategory
  };
});

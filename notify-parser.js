(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MoneyNotifyParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PROMO_PATTERNS = [
    /\botp\b/i,
    /รหัสยืนยัน/,
    /\bpromotion\b/i,
    /โปรโมชัน|โปรโมชั่น/,
    /ส่วนลด|คูปอง|cashback\s*offer/i,
    /แลกรับเครดิตเงินคืน|คะแนนสะสมเพียงพอ|แลกเลยคลิก|ใช้เท่าที่จำเป็น|ดอกเบี้ย\s*\d+%/i,
    /รับสิทธิ์|สิทธิพิเศษ|ลุ้นรับ/,
    /ช้อปครบ|สมัครบัตร|สินเชื่อ|ผ่อน\s*0%/,
    /อัปเดตเวอร์ชัน|ปรับปรุงระบบ/,
    /uchoose\.onelink\.me/i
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
    { re: /spay\s*later/i, account: 'Spaylater' },
    { re: /shopee\s*pay/i, account: 'ShopeePay' },
    { re: /easy\s*pass/i, account: 'Easy Pass' },
    { re: /promptpay|พร้อมเพย์/i, account: 'PromptPay' }
  ];

  const CASHBACK_INCOME_RE = /(?:card\s*benefit|คุณได้รับเครดิตเงินคืน|ได้รับเครดิตเงินคืน|เครดิตเงินคืน\s+[0-9,]+(?:\.[0-9]{1,2})?\s*บาท)/i;
  const INCOME_RE = /(เงินเข้า|รับเงิน|รับโอน|ได้รับเงิน|มีเงินเข้า|ฝากเงิน|รายการฝาก|เข้าบัญชี|รับชำระ|คุณได้รับ|received|deposit|credited|refund|เงินคืน)/i;
  const EXPENSE_RE = /(spending|ขอบคุณที่ใช้บัตร|รายการใช้บัตร|ใช้บัตร|รูดบัตร|เงินออก|ออกจากบัญชี|ชำระ|จ่าย|คุณโอน|โอนเงิน|โอนออก|โอนให้|\bโอน\b|หักบัญชี|ซื้อสินค้า|ตัดบัตร|ตัดเงิน|ถอนเงิน|ถอนจาก|รายการถอน|รายการจ่าย|รายการใช้จ่าย|รายการโอน|ยอดใช้จ่าย|ยอดชำระ|spent|paid|payment|purchase|transfer(?:red)?|withdraw(?:n)?|debited|charged)/i;

  function localToday(now) {
    const d = now instanceof Date ? now : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function extractDate(text, now) {
    const normalized = String(text || '').replace(/[๐-๙]/g, ch => String(ch.charCodeAt(0) - 0x0E50));
    const m = normalized.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
    if (m) {
      const day = String(parseInt(m[1], 10)).padStart(2, '0');
      const month = String(parseInt(m[2], 10)).padStart(2, '0');
      let year = parseInt(m[3], 10);
      if (year > 2400) year -= 543;
      if (parseInt(month, 10) >= 1 && parseInt(month, 10) <= 12 && parseInt(day, 10) >= 1 && parseInt(day, 10) <= 31) {
        return `${year}-${month}-${day}`;
      }
    }
    return localToday(now);
  }

  function extractAmount(text) {
    const normalized = String(text || '').replace(/[๐-๙]/g, ch => String(ch.charCodeAt(0) - 0x0E50));
    // Prefer explicit cashback amount on CARD BENEFIT alerts
    const cbMatch = normalized.match(/เครดิตเงินคืน\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*(?:บาท|บ\.|thb)/i);
    if (cbMatch && cbMatch[1] && CASHBACK_INCOME_RE.test(normalized)) {
      const v = parseFloat(cbMatch[1].replace(/,/g, ''));
      if (Number.isFinite(v) && v > 0) return Math.round(v * 100) / 100;
    }
    const patterns = [
      /(?:ยอด|จำนวน(?:เงิน)?)\s*[:\-]?\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*(?:บาท|บ\.|thb)/i,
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
    const str = String(text || '');
    // Match UCHOOSE format: "X-9362@SHOPEEPAY*SHOPEE ยอด"
    const atMatch = str.match(/@([^\s\n]+?)(?:\s+(?:ยอด|จำนวน|วันที่|เวลา)|$)/i);
    if (atMatch && atMatch[1]) return atMatch[1].trim();

    // Match cashback merchant: "จากยอดใช้จ่ายที่ SHOPEEPAY*SHOPEE วันที่"
    const spendAt = str.match(/จากยอดใช้จ่ายที่\s+([^\n\r]+?)(?:\s+(?:วันที่|เวลา|จำนวน|ยอด)|$)/i);
    if (spendAt && spendAt[1]) return spendAt[1].trim();

    const patterns = [
      /(?:ไปยัง|ที่ร้าน|ที่|ให้แก่|ให้|ร้าน|merchant|to)\s+([^\n\r]+?)(?:\s+(?:จำนวน|ยอด|เมื่อ|วันที่|เวลา|คงเหลือ|ผ่าน|ref|รหัส)|$)/i
    ];
    for (const re of patterns) {
      const m = str.match(re);
      if (m && m[1]) {
        const cleaned = m[1].replace(/^(?:บจก\.|หจก\.)\s*/i, '').trim().replace(/[.,:;]+$/, '');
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

  function suggestCategory(type, text, merchant, isCashback) {
    if (isCashback) return 'เครดิตเงินคืน';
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

    const isCashback = CASHBACK_INCOME_RE.test(combined);
    const isInc = isCashback || INCOME_RE.test(combined);
    const isExp = !isCashback && EXPENSE_RE.test(combined);
    if (!isInc && !isExp) return { ignored: true, reason: 'not_transaction' };

    const type = isCashback || (isInc && !isExp) ? 'income' : 'expense';
    const merchant = extractMerchant(combined);
    const accountHint = detectAccount(combined, appName);
    const categoryHint = suggestCategory(type, combined, merchant, isCashback);
    const date = extractDate(combined, opts.now);
    const time = extractTime(combined);
    const splitHint = !isCashback && /(กับแฟน|หารแฟน|หารกับแฟน|หาร\s*2|แชร์กับแฟน|แชร์กัน|กองกลาง|split\s*bill)/i.test(combined);

    const note = isCashback
      ? `เครดิตเงินคืน${merchant ? ` · ${merchant}` : ''}`
      : (merchant ? merchant : combined.slice(0, 80));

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
        note,
        rawText: combined.slice(0, 240),
        createdAt: new Date().toISOString()
      }
    };
  }

  const ACCOUNT_ALIASES = [
    ['krungsrinow', 'uchoose', 'krungsri', 'kma', 'กรุงศรี', 'บัตรกรุงศรี', 'krungsrinowplatinum'],
    ['truemoney', 'truemoneywallet', 'ทรูมันนี่'],
    ['scbeasy', 'scb', 'ไทยพาณิชย์'],
    ['kbank', 'kplus', 'kasikorn', 'กสิกร', 'เคพลัส'],
    ['make', 'makebykbank'],
    ['ttb', 'ttbtouch', 'ทหารไทย', 'ธนชาต'],
    ['ktc', 'ktcmobile'],
    ['spaylater', 'shopeepaylater'],
    ['shopeepay'],
    ['easypass'],
    ['qrcode', 'promptpay', 'พร้อมเพย์'],
    ['เงินสด', 'cash'],
    ['ktb', 'krungthai', 'กรุงไทย', 'เป๋าตัง'],
    ['bbl', 'bualuang', 'กรุงเทพ'],
    ['baac', 'ธกส']
  ];

  function normalizeAccountKey(str) {
    return String(str || '').toLowerCase().replace(/[\s\-_.'!:/\\]+/g, '');
  }

  function matchAccountToApp(accounts, draftOrHint) {
    const list = Array.isArray(accounts) ? accounts.filter(Boolean) : [];
    if (!list.length) return '';
    const candidates = typeof draftOrHint === 'string'
      ? [draftOrHint]
      : [draftOrHint?.accountHint, draftOrHint?.sourceApp, draftOrHint?.rawText];
    const primary = candidates.slice(0, 2).map(normalizeAccountKey).filter(Boolean);
    const normedList = list.map(name => ({ name, key: normalizeAccountKey(name) }));

    // 1. Exact normalized match on accountHint / sourceApp
    for (const h of primary) {
      const hit = normedList.find(a => a.key === h);
      if (hit) return hit.name;
    }

    // 2. Substring match on accountHint / sourceApp
    for (const h of primary) {
      if (h.length < 2) continue;
      const hit = normedList.find(a => a.key.includes(h) || (a.key.length >= 2 && h.includes(a.key)));
      if (hit) return hit.name;
    }

    // 3. Alias group match on accountHint / sourceApp
    for (const h of primary) {
      for (const group of ACCOUNT_ALIASES) {
        if (group.some(alias => h === alias || h.includes(alias) || (h.length >= 3 && alias.includes(h)))) {
          const hit = normedList.find(a => group.some(alias => a.key === alias || a.key.includes(alias) || (a.key.length >= 3 && alias.includes(a.key))));
          if (hit) return hit.name;
        }
      }
    }

    // 4. Fallback: scan rawText if provided
    const rawKey = candidates[2] ? normalizeAccountKey(candidates[2]) : '';
    if (rawKey) {
      for (const group of ACCOUNT_ALIASES) {
        if (group.some(alias => alias.length >= 3 && rawKey.includes(alias))) {
          const hit = normedList.find(a => group.some(alias => a.key === alias || a.key.includes(alias)));
          if (hit) return hit.name;
        }
      }
    }

    return list[0] || '';
  }

  return {
    parseNotification,
    extractAmount,
    extractDate,
    extractTime,
    extractMerchant,
    detectAccount,
    suggestCategory,
    matchAccountToApp
  };
});

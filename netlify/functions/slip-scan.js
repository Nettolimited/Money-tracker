const CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const SLIP_SCHEMA = {
  type: 'object',
  properties: {
    is_slip: {
      type: 'boolean',
      description: 'True if the image is ANY bank transfer slip, e-wallet slip, payment screenshot, tax invoice, or printed store/restaurant receipt (ใบเสร็จรับเงิน / ใบกำกับภาษีอย่างย่อ / McDonald\'s / Makro / 7-Eleven / supermarket / cafe).'
    },
    doc_type: {
      type: 'string',
      enum: ['transfer_slip', 'store_receipt', 'other'],
      description: 'transfer_slip for bank/e-wallet slip, store_receipt for printed/digital shop or restaurant receipt'
    },
    type: {
      type: 'string',
      enum: ['expense', 'income'],
      description: 'store_receipt is always expense. Outgoing transfer slip is expense. Incoming transfer slip is income.'
    },
    amount: {
      type: 'number',
      description: 'Final paid total in THB (Grand Total / Total / Net Total / ยอดสุทธิ / รวมทั้งสิ้น / Amount Due). NEVER use Cash Received (เงินสดรับ) or Change (เงินทอน) or Subtotal before discount.'
    },
    date: {
      type: 'string',
      description: 'Transaction date in YYYY-MM-DD format (convert Thai Buddhist Era year e.g. 2569 -> 2026, or short year 69 -> 2026, 26 -> 2026). Empty string if unreadable.'
    },
    time: {
      type: 'string',
      description: 'Transaction time in 24-hour HH:mm format (e.g. 14:35). Empty string if unreadable.'
    },
    merchant: {
      type: 'string',
      description: 'Store, restaurant, or recipient name (e.g. McDonald\'s, Makro, 7-Eleven, Lotus\'s)'
    },
    items_summary: {
      type: 'string',
      description: 'Brief Thai summary of main items bought (e.g. "เบอร์เกอร์, เฟรนช์ฟรายส์, โค้ก" or "เนื้อสัตว์, ผักสด, ของใช้ในบ้าน"), max 80 chars. Empty string if transfer slip without items.'
    },
    memo: {
      type: 'string',
      description: 'Any memo/note typed in the slip field OR handwritten note added onto the image'
    },
    bank: {
      type: 'string',
      description: 'Bank, wallet, or payment method shown (e.g. K PLUS, SCB, PromptPay, Visa, Cash/เงินสด)'
    },
    category_hint: {
      type: 'string',
      description: 'MUST be ONE exact string chosen from the provided category list that best matches the memo, store name, and purchased items.'
    },
    account_hint: {
      type: 'string',
      description: 'MUST be ONE exact string chosen from the provided accounts list if identifiable (e.g. KBank, SCB, PromptPay, บัตรเครดิต, เงินสด), otherwise empty string.'
    }
  },
  required: [
    'is_slip',
    'doc_type',
    'type',
    'amount',
    'date',
    'time',
    'merchant',
    'items_summary',
    'memo',
    'bank',
    'category_hint',
    'account_hint'
  ]
};

function extractModelText(payload) {
  if (!payload || !Array.isArray(payload.steps)) return '';
  const chunks = [];
  for (let i = payload.steps.length - 1; i >= 0; i--) {
    const step = payload.steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const item of step.content) {
        if (item?.type === 'text' && typeof item.text === 'string') {
          chunks.push(item.text);
        }
      }
      if (chunks.length) break;
    }
  }
  return chunks.join('').trim();
}

function buildPrompt(categories, accounts, expenseCategories, incomeCategories) {
  const expList = Array.isArray(expenseCategories) && expenseCategories.length
    ? expenseCategories
    : (Array.isArray(categories) && categories.length ? categories : ['อาหาร', 'กาแฟ/น้ำหวาน', 'เดินทาง', 'น้ำมัน', 'ของใช้', 'บิล/รายเดือน', 'อื่น ๆ']);
  const incList = Array.isArray(incomeCategories) && incomeCategories.length
    ? incomeCategories
    : ['เงินเดือน', 'รายได้อื่น ๆ'];
  const accList = Array.isArray(accounts) && accounts.length
    ? accounts
    : ['KBank', 'SCB', 'PromptPay', 'เงินสด', 'บัตรเครดิต'];

  return [
    'คุณคือผู้ช่วยอ่านสลิปโอนเงินและใบเสร็จรับเงินร้านค้า/ร้านอาหาร (ทั้งภาษาไทยและอังกฤษ) ตอบเป็น JSON ตาม schema เท่านั้น',
    'รองรับทั้ง:',
    '1) สลิปโอนเงิน/QR/e-wallet (K PLUS, SCB, MAKE, TrueMoney, ฯลฯ)',
    '2) ใบเสร็จร้านค้า/ใบกำกับภาษีอย่างย่อ (McDonald\'s/แม็ค, Makro/แม็คโคร, 7-Eleven, Lotus\'s, Big C, ร้านอาหาร, คาเฟ่, ปั๊มน้ำมัน)',
    '',
    'กฎสำคัญในการอ่านยอดเงิน:',
    '- ใช้ยอดที่จ่ายจริงสุทธิหลังหักส่วนลดเท่านั้น (Grand Total / Total / Net / ยอดสุทธิ / รวมทั้งสิ้น / Amount Due / ยอดชำระ)',
    '- ห้ามนำยอด "เงินสดรับ (Cash / Tendered)", "เงินทอน (Change)", "VAT", หรือ "คะแนนสะสม" มาเป็น amount',
    '- แปลงปี พ.ศ. เป็น ค.ศ. ในช่อง date เช่น 2569 -> 2026 หรือ 29/12/69 -> 2026-12-29',
    '- ดึงเวลาทำรายการใส่ช่อง time รูปแบบ 24 ชั่วโมง HH:mm เช่น 14:35',
    '',
    'กฎสำคัญในการแยกหมวดหมู่ (category_hint):',
    '- ต้องเลือกชื่อให้ "ตรงเป๊ะ" กับตัวเลือกที่มีอยู่ในรายการด้านล่าง ห้ามคิดชื่อหมวดหมู่ใหม่เอง',
    '- ลำดับความสำคัญ: (1) โน้ต/memo ที่ผู้ใช้เขียนบนสลิป → (2) รายการสินค้าหลักในใบเสร็จ (items_summary) → (3) ชื่อร้านค้า (merchant)',
    '- แนวทางช่วยแยก: McDonald\'s/เบอร์เกอร์/ร้านข้าว/อาหาร -> หมวดอาหาร; กาแฟ/ชานม/น้ำหวาน -> หมวดกาแฟ/น้ำหวาน; Makro/Big C/Lotus\'s/7-Eleven ถ้าส่วนใหญ่เป็นของใช้ในบ้าน -> หมวดของใช้ แต่ถ้าเป็นอาหาร/วัตถุดิบ -> หมวดอาหาร; ปตท./บางจาก/Shell -> หมวดน้ำมัน',
    '',
    `หมวดหมู่รายจ่ายที่มีอยู่ (เลือกตรงเป๊ะสำหรับ expense): ${expList.join(', ')}`,
    `หมวดหมู่รายรับที่มีอยู่ (เลือกตรงเป๊ะสำหรับ income): ${incList.join(', ')}`,
    `บัญชี/ช่องทางจ่ายที่มีอยู่ (เลือกตรงเป๊ะถ้าเห็นวิธีจ่ายบนใบเสร็จ/สลิป): ${accList.join(', ')}`
  ].join('\n');
}

exports.extractModelText = extractModelText;
exports.buildPrompt = buildPrompt;

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Method not allowed' }) };
  }

  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    return {
      statusCode: 503,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ok: false, code: 'MISSING_API_KEY', error: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY บน Netlify' })
    };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch (e) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Invalid JSON body' }) };
  }

  const imageBase64 = String(body.imageBase64 || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const mimeType = String(body.mimeType || 'image/jpeg');
  if (!imageBase64) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Missing imageBase64' }) };
  }

  const model = process.env.GEMINI_SLIP_MODEL || 'gemini-3.1-flash-lite';
  const reqBody = {
    model,
    store: false,
    input: [
      { type: 'image', mime_type: mimeType, data: imageBase64 },
      {
        type: 'text',
        text: buildPrompt(body.categories, body.accounts, body.expenseCategories, body.incomeCategories)
      }
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: SLIP_SCHEMA
    }
  };

  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(reqBody)
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return {
        statusCode: resp.status >= 400 && resp.status < 600 ? resp.status : 502,
        headers: CORS_HEADERS,
        body: JSON.stringify({ ok: false, error: 'Gemini API error', detail: errText.slice(0, 200) })
      };
    }

    const data = await resp.json();
    const text = extractModelText(data);
    const parsed = JSON.parse(text || '{}');

    if (!parsed.is_slip || !(Number(parsed.amount) > 0)) {
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({
          ok: true,
          ignored: true,
          reason: !parsed.is_slip ? 'not_a_slip' : 'no_amount'
        })
      };
    }

    const memo = String(parsed.memo || '').trim();
    const merchant = String(parsed.merchant || '').trim();
    const itemsSummary = String(parsed.items_summary || '').trim();
    const noteParts = [memo, merchant, itemsSummary].filter(Boolean);
    const note = [...new Set(noteParts)].join(' · ').slice(0, 140);

    const rawTime = String(parsed.time || '').trim();
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime) ? rawTime : '';
    const isReceipt = parsed.doc_type === 'store_receipt';
    const sourceLabel = isReceipt
      ? `ใบเสร็จ${merchant ? ` ${merchant}` : ''}`
      : (parsed.bank ? `สลิป ${parsed.bank}` : 'สลิปโอนเงิน');
    const splitHint = /(กับแฟน|หารแฟน|หารกับแฟน|หาร\s*2|แชร์กับแฟน|แชร์กัน|กองกลาง|split\s*bill)/i.test(`${memo} ${merchant} ${itemsSummary}`);

    const draft = {
      id: 'slip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      source: isReceipt ? 'receipt' : 'slip',
      sourceApp: sourceLabel,
      type: parsed.type === 'income' && !isReceipt ? 'income' : 'expense',
      amount: Math.round(Number(parsed.amount) * 100) / 100,
      merchant,
      itemsSummary,
      memo,
      categoryHint: String(parsed.category_hint || '').trim(),
      accountHint: String(parsed.account_hint || parsed.bank || '').trim(),
      splitHint,
      date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.date || '') ? parsed.date : new Date().toISOString().slice(0, 10),
      time,
      note: note || (isReceipt ? 'จากใบเสร็จ' : 'จากรูปสลิป'),
      createdAt: new Date().toISOString()
    };

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ok: true, ignored: false, draft })
    };
  } catch (e) {
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ok: false, error: 'Slip scan failed', detail: String(e.message || e) })
    };
  }
};

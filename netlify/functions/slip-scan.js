const CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const SLIP_SCHEMA = {
  type: 'object',
  properties: {
    is_slip: { type: 'boolean', description: 'True if the image is a bank transfer slip, payment receipt, or e-wallet slip' },
    type: { type: 'string', enum: ['expense', 'income'], description: 'Usually expense for outgoing transfer slip, income for incoming transfer receipt' },
    amount: { type: 'number', description: 'Transfer or payment amount in THB' },
    date: { type: 'string', description: 'Date in YYYY-MM-DD format (convert Thai Buddhist Era year e.g. 2569 -> 2026)' },
    time: { type: 'string', description: 'Transaction time in 24-hour HH:mm format from the slip (e.g. 14:35), or empty string if missing' },
    merchant: { type: 'string', description: 'Recipient or merchant name' },
    memo: { type: 'string', description: 'Any memo/note typed in the slip field OR handwritten note added onto the slip image' },
    bank: { type: 'string', description: 'Sending bank or wallet name e.g. K PLUS, SCB, Krungthai, TrueMoney' },
    category_hint: { type: 'string', description: 'Best matching category from the provided list, or empty string' },
    account_hint: { type: 'string', description: 'Best matching account from the provided list, or empty string' }
  },
  required: ['is_slip', 'type', 'amount', 'date', 'time', 'merchant', 'memo', 'bank', 'category_hint', 'account_hint']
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

function buildPrompt(categories, accounts) {
  const catList = Array.isArray(categories) && categories.length ? categories.join(', ') : 'อาหาร, กาแฟ/น้ำหวาน, เดินทาง, น้ำมัน, ของใช้, บิล/รายเดือน, อื่น ๆ';
  const accList = Array.isArray(accounts) && accounts.length ? accounts.join(', ') : 'KBank, SCB, PromptPay, เงินสด';
  return [
    'อ่านข้อมูลจากรูปสลิปโอนเงิน/ใบเสร็จภาษาไทยนี้ให้ครบถ้วนและตอบเป็น JSON ตาม schema เท่านั้น',
    'สำคัญมาก: อ่าน "บันทึกช่วยจำ / Memo" ในสลิป รวมถึงข้อความหรือลายมือที่ผู้ใช้เขียนแปะ/โน้ตเพิ่มลงบนรูปสลิป ใส่ลงในช่อง memo',
    'ถ้ามี memo ให้ใช้ memo เป็นข้อมูลหลักในการเลือก category_hint ให้ตรงที่สุด (เช่น "กาแฟ", "ข้าว", "น้ำมัน BRV")',
    'แปลงปี พ.ศ. เป็น ค.ศ. ในช่อง date เช่น 2569 -> 2026',
    'ดึงเวลาทำรายการในสลิปใส่ช่อง time รูปแบบ 24 ชั่วโมง HH:mm เช่น 14:35',
    `หมวดหมู่ที่มีอยู่: ${catList}`,
    `บัญชีที่มีอยู่: ${accList}`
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

  const model = process.env.GEMINI_SLIP_MODEL || 'gemini-helium';
  const reqBody = {
    model,
    store: false,
    input: [
      { type: 'image', mime_type: mimeType, data: imageBase64 },
      { type: 'text', text: buildPrompt(body.categories, body.accounts) }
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
        body: JSON.stringify({ ok: true, ignored: true, reason: 'not_a_slip' })
      };
    }

    const noteParts = [parsed.memo, parsed.merchant].map(s => String(s || '').trim()).filter(Boolean);
    const note = [...new Set(noteParts)].join(' · ');
    const rawTime = String(parsed.time || '').trim();
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime) ? rawTime : '';

    const draft = {
      id: 'slip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      source: 'slip',
      sourceApp: parsed.bank ? `สลิป ${parsed.bank}` : 'สลิปโอนเงิน',
      type: parsed.type === 'income' ? 'income' : 'expense',
      amount: Math.round(Number(parsed.amount) * 100) / 100,
      merchant: String(parsed.merchant || '').trim(),
      memo: String(parsed.memo || '').trim(),
      categoryHint: String(parsed.category_hint || '').trim(),
      accountHint: String(parsed.account_hint || parsed.bank || '').trim(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.date || '') ? parsed.date : new Date().toISOString().slice(0, 10),
      time,
      note: note || 'จากรูปสลิป',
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

const test = require('node:test');
const assert = require('node:assert/strict');
const slipScan = require('../netlify/functions/slip-scan.js');

test('Returns 503 with clear Thai message when GEMINI_API_KEY is missing', async () => {
  const prev = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const res = await slipScan.handler({
      httpMethod: 'POST',
      body: JSON.stringify({ imageBase64: 'abc', mimeType: 'image/jpeg' })
    });
    assert.equal(res.statusCode, 503);
    const json = JSON.parse(res.body);
    assert.equal(json.code, 'MISSING_API_KEY');
  } finally {
    if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
  }
});

test('Parses Gemini structured output including memo written on slip', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = global.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  let capturedBody = null;
  global.fetch = async (url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({
        steps: [
          {
            type: 'model_output',
            content: [{
              type: 'text',
              text: JSON.stringify({
                is_slip: true,
                type: 'expense',
                amount: 145.5,
                date: '2026-12-28',
                time: '14:35',
                merchant: 'ร้านกาแฟอเมซอน',
                memo: 'กาแฟเลี้ยงทีม',
                bank: 'K PLUS',
                category_hint: 'กาแฟ/น้ำหวาน',
                account_hint: 'KBank'
              })
            }]
          }
        ]
      })
    };
  };

  try {
    const res = await slipScan.handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        imageBase64: 'data:image/jpeg;base64,AAAA',
        mimeType: 'image/jpeg',
        categories: ['อาหาร', 'กาแฟ/น้ำหวาน'],
        accounts: ['KBank', 'เงินสด']
      })
    });
    assert.equal(res.statusCode, 200);
    assert.equal(capturedBody.model, 'gemini-helium');
    assert.equal(capturedBody.store, false);
    assert.equal(capturedBody.response_format.mime_type, 'application/json');

    const json = JSON.parse(res.body);
    assert.equal(json.ok, true);
    assert.equal(json.ignored, false);
    assert.equal(json.draft.amount, 145.5);
    assert.equal(json.draft.time, '14:35');
    assert.equal(json.draft.memo, 'กาแฟเลี้ยงทีม');
    assert.equal(json.draft.note, 'กาแฟเลี้ยงทีม · ร้านกาแฟอเมซอน');
    assert.equal(json.draft.categoryHint, 'กาแฟ/น้ำหวาน');
    assert.equal(json.draft.accountHint, 'KBank');
  } finally {
    global.fetch = prevFetch;
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    else delete process.env.GEMINI_API_KEY;
  }
});

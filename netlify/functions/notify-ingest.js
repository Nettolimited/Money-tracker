const { parseNotification } = require('../../notify-parser.js');

const CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, X-Ingest-Secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ok: false, error: 'Method not allowed' })
    };
  }

  const requiredSecret = process.env.INGEST_SECRET || '';
  if (requiredSecret) {
    const provided = event.headers['x-ingest-secret'] || event.headers['X-Ingest-Secret'] || '';
    if (provided !== requiredSecret) {
      return {
        statusCode: 401,
        headers: CORS_HEADERS,
        body: JSON.stringify({ ok: false, error: 'Unauthorized' })
      };
    }
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch (e) {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ok: false, error: 'Invalid JSON body' })
    };
  }

  const result = parseNotification(payload);
  if (result.ignored) {
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ok: true, ignored: true, reason: result.reason })
    };
  }

  // Optional direct push to Firebase RTDB when configured via Netlify env vars
  // FIREBASE_DB_URL (e.g. https://<project>-default-rtdb.asia-southeast1.firebasedatabase.app)
  // FIREBASE_UID (target user's UID)
  // FIREBASE_DB_AUTH (database secret or token if rules require auth)
  let stored = false;
  const dbUrl = (process.env.FIREBASE_DB_URL || '').replace(/\/$/, '');
  const uid = process.env.FIREBASE_UID || '';
  if (dbUrl && uid) {
    try {
      const authParam = process.env.FIREBASE_DB_AUTH
        ? `?auth=${encodeURIComponent(process.env.FIREBASE_DB_AUTH)}`
        : '';
      const target = `${dbUrl}/users/${encodeURIComponent(uid)}/inbox/${encodeURIComponent(result.draft.id)}.json${authParam}`;
      const res = await fetch(target, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(result.draft)
      });
      stored = res.ok;
    } catch (e) {
      stored = false;
    }
  }

  return {
    statusCode: 200,
    headers: CORS_HEADERS,
    body: JSON.stringify({
      ok: true,
      ignored: false,
      stored,
      draft: result.draft
    })
  };
};

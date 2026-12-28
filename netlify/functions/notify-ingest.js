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

  // Push parsed draft directly to Firebase RTDB node /pendingInbox/{id} (sibling of /appData)
  // Set FIREBASE_DB_URL and FIREBASE_DB_AUTH in Netlify env vars if your rules require auth.
  let stored = false;
  let storeError = '';
  const dbUrl = (process.env.FIREBASE_DB_URL || 'https://money-tracker-660d2-default-rtdb.asia-southeast1.firebasedatabase.app').replace(/\/$/, '');
  if (dbUrl) {
    try {
      const authParam = process.env.FIREBASE_DB_AUTH
        ? `?auth=${encodeURIComponent(process.env.FIREBASE_DB_AUTH)}`
        : '';
      const target = `${dbUrl}/pendingInbox/${encodeURIComponent(result.draft.id)}.json${authParam}`;
      const res = await fetch(target, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(result.draft)
      });
      stored = res.ok;
      if (!res.ok) storeError = `HTTP ${res.status}`;
    } catch (e) {
      stored = false;
      storeError = String(e.message || e);
    }
  }

  return {
    statusCode: 200,
    headers: CORS_HEADERS,
    body: JSON.stringify({
      ok: true,
      ignored: false,
      stored,
      ...(storeError ? { storeError } : {}),
      draft: result.draft
    })
  };
};

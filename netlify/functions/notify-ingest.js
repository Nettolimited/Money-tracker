const { parseNotification } = require('../../notify-parser.js');
const wp = require('./_webpush.js');

const CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, X-Ingest-Secret',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
};

function getDbConfig() {
  const dbUrl = (process.env.FIREBASE_DB_URL || 'https://money-tracker-660d2-default-rtdb.asia-southeast1.firebasedatabase.app').replace(/\/$/, '');
  const authParam = process.env.FIREBASE_DB_AUTH
    ? `?auth=${encodeURIComponent(process.env.FIREBASE_DB_AUTH)}`
    : '';
  return { dbUrl, authParam };
}

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }

  // GET: Fetch all pending drafts from Firebase /pendingInbox using server credentials
  if (event.httpMethod === 'GET') {
    const { dbUrl, authParam } = getDbConfig();
    try {
      const res = await fetch(`${dbUrl}/pendingInbox.json${authParam}`);
      if (!res.ok) {
        return {
          statusCode: res.status,
          headers: CORS_HEADERS,
          body: JSON.stringify({ ok: false, error: `Firebase HTTP ${res.status}`, items: [] })
        };
      }
      const val = await res.json();
      const items = val && typeof val === 'object' ? Object.values(val).filter(Boolean) : [];
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({ ok: true, items })
      };
    } catch (e) {
      return {
        statusCode: 500,
        headers: CORS_HEADERS,
        body: JSON.stringify({ ok: false, error: String(e.message || e), items: [] })
      };
    }
  }

  // DELETE: Remove a pending draft after approve or dismiss
  if (event.httpMethod === 'DELETE') {
    const id = event.queryStringParameters?.id || '';
    if (!id) {
      return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Missing id' }) };
    }
    const { dbUrl, authParam } = getDbConfig();
    try {
      const res = await fetch(`${dbUrl}/pendingInbox/${encodeURIComponent(id)}.json${authParam}`, {
        method: 'DELETE'
      });
      return {
        statusCode: res.ok ? 200 : res.status,
        headers: CORS_HEADERS,
        body: JSON.stringify({ ok: res.ok })
      };
    } catch (e) {
      return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: String(e.message || e) }) };
    }
  }

  // PUT: Restore a dismissed pending draft back into Firebase /pendingInbox/{id}
  if (event.httpMethod === 'PUT') {
    let draft;
    try {
      draft = JSON.parse(event.body || '{}');
    } catch (e) {
      return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Invalid JSON body' }) };
    }
    const id = String(event.queryStringParameters?.id || draft?.id || '').trim();
    if (!id || !draft || typeof draft !== 'object') {
      return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Missing draft id' }) };
    }
    const { _remote, deletedAt, ...cleanDraft } = draft;
    cleanDraft.id = id;
    const { dbUrl, authParam } = getDbConfig();
    try {
      const res = await fetch(`${dbUrl}/pendingInbox/${encodeURIComponent(id)}.json${authParam}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cleanDraft)
      });
      return {
        statusCode: res.ok ? 200 : res.status,
        headers: CORS_HEADERS,
        body: JSON.stringify({ ok: res.ok, draft: cleanDraft })
      };
    } catch (e) {
      return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: String(e.message || e) }) };
    }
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

  result.draft.date = wp.getBangkokNow().dateStr;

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

  let push = { sent: 0 };
  if (stored) {
    push = await wp.triggerPushAll().catch(() => ({ sent: 0 }));
  }

  return {
    statusCode: 200,
    headers: CORS_HEADERS,
    body: JSON.stringify({
      ok: true,
      ignored: false,
      stored,
      pushSent: push.sent || 0,
      ...(storeError ? { storeError } : {}),
      draft: result.draft
    })
  };
};

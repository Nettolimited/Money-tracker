const wp = require('./_webpush.js');

const CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS'
};

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }

  try {
    if (event.httpMethod === 'GET') {
      const action = event.queryStringParameters?.action || '';
      if (action === 'status') {
        const forceMissingCheck = event.queryStringParameters?.force === '1';
        const summary = await wp.getStatusSummary(new Date(), { forceMissingCheck });
        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify({ ok: true, ...summary })
        };
      }

      const [vapid, summary] = await Promise.all([
        wp.getOrCreateVapidKeys(),
        wp.getStatusSummary(new Date())
      ]);
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({
          ok: true,
          vapidPublicKey: vapid.publicKey,
          settings: summary.settings,
          status: {
            badgeCount: summary.badgeCount,
            pendingCount: summary.pendingCount,
            hasEntryToday: summary.hasEntryToday,
            missingToday: summary.missingToday,
            title: summary.title,
            body: summary.body,
            targetOpen: summary.targetOpen
          }
        })
      };
    }

    if (event.httpMethod === 'POST') {
      const body = JSON.parse(event.body || '{}');
      const action = body.action || event.queryStringParameters?.action || '';

      if (action === 'subscribe') {
        const sub = body.subscription;
        if (!sub || !sub.endpoint) {
          return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Missing subscription.endpoint' }) };
        }
        const key = wp.subKeyFromEndpoint(sub.endpoint);
        await wp.fbPut(`pushServerConfig/subscriptions/${key}`, {
          ...sub,
          updatedAt: new Date().toISOString()
        });
        return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ ok: true, key }) };
      }

      if (action === 'unsubscribe') {
        const endpoint = body.endpoint || body.subscription?.endpoint;
        if (endpoint) {
          const key = wp.subKeyFromEndpoint(endpoint);
          await wp.fbDelete(`pushServerConfig/subscriptions/${key}`);
        }
        return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ ok: true }) };
      }

      if (action === 'settings') {
        const current = await wp.getReminderSettings();
        const hour = Number(body.reminderHour);
        const next = {
          reminderEnabled: typeof body.reminderEnabled === 'boolean' ? body.reminderEnabled : current.reminderEnabled,
          reminderHour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : current.reminderHour,
          lastRemindedDate: current.lastRemindedDate
        };
        await wp.fbPut('pushServerConfig/settings', next);
        return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ ok: true, settings: next }) };
      }

      if (action === 'test') {
        const pushRes = await wp.triggerPushAll();
        const summary = await wp.getStatusSummary(new Date(), { forceMissingCheck: true });
        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify({ ok: true, push: pushRes, status: summary })
        };
      }

      return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Unknown action' }) };
    }

    return { statusCode: 405, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Method not allowed' }) };
  } catch (e) {
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ok: false, error: String(e.message || e) })
    };
  }
};

const crypto = require('node:crypto');

const DEFAULT_DB_URL = 'https://money-tracker-660d2-default-rtdb.asia-southeast1.firebasedatabase.app';
const DEFAULT_SUBJECT = 'mailto:money-tracker@netlify.app';

function toBase64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function generateVapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1'
  });
  const pubJwk = publicKey.export({ format: 'jwk' });
  const privJwk = privateKey.export({ format: 'jwk' });
  const uncompressed = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(pubJwk.x, 'base64url'),
    Buffer.from(pubJwk.y, 'base64url')
  ]);
  return {
    publicKey: toBase64Url(uncompressed),
    privateJwk: privJwk
  };
}

function buildVapidHeaders(endpoint, vapid, subject = DEFAULT_SUBJECT, nowSec) {
  const url = new URL(endpoint);
  const aud = `${url.protocol}//${url.host}`;
  const exp = (typeof nowSec === 'number' ? nowSec : Math.floor(Date.now() / 1000)) + 12 * 3600;

  const header = toBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = toBase64Url(JSON.stringify({ aud, exp, sub: subject }));
  const signingInput = `${header}.${payload}`;

  const privKey = crypto.createPrivateKey({ key: vapid.privateJwk, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(signingInput), {
    key: privKey,
    dsaEncoding: 'ieee-p1363'
  });
  const jwt = `${signingInput}.${toBase64Url(sig)}`;

  return {
    Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
    TTL: '86400',
    Urgency: 'high'
  };
}

function getBangkokNow(now) {
  const d = now instanceof Date ? now : new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false
  }).formatToParts(d);
  const get = type => parts.find(p => p.type === type)?.value || '00';
  const hourRaw = parseInt(get('hour'), 10);
  return {
    dateStr: `${get('year')}-${get('month')}-${get('day')}`,
    hour: hourRaw === 24 ? 0 : hourRaw
  };
}

function computeBadgeStatus({ pendingCount = 0, hasEntryToday = false, includeMissingToday = false }) {
  const pCount = Math.max(0, Number(pendingCount) || 0);
  const missingToday = Boolean(includeMissingToday && !hasEntryToday);
  const badgeCount = pCount + (missingToday ? 1 : 0);

  if (badgeCount === 0) {
    return {
      badgeCount: 0,
      pendingCount: 0,
      hasEntryToday: Boolean(hasEntryToday),
      missingToday: false,
      title: '',
      body: '',
      targetOpen: 'dashboard'
    };
  }

  if (pCount > 0 && missingToday) {
    return {
      badgeCount,
      pendingCount: pCount,
      hasEntryToday: false,
      missingToday: true,
      title: `มี ${pCount} รายการรอยืนยัน · วันนี้ยังไม่ได้จด`,
      body: 'แตะเพื่อตรวจรายการค้างในกล่องรอยืนยัน',
      targetOpen: 'inbox'
    };
  }

  if (pCount > 0) {
    return {
      badgeCount: pCount,
      pendingCount: pCount,
      hasEntryToday: Boolean(hasEntryToday),
      missingToday: false,
      title: `มี ${pCount} รายการรอยืนยันในกล่อง`,
      body: 'แตะเพื่อตรวจหมวดหมู่และยืนยันบันทึก',
      targetOpen: 'inbox'
    };
  }

  return {
    badgeCount: 1,
    pendingCount: 0,
    hasEntryToday: false,
    missingToday: true,
    title: 'วันนี้ยังไม่ได้จดรายรับ-รายจ่าย',
    body: 'แตะเพื่อจดด่วน พูดจด หรือเช็กสลิปของวันนี้',
    targetOpen: 'add'
  };
}

function getDbConfig() {
  const dbUrl = (process.env.FIREBASE_DB_URL || DEFAULT_DB_URL).replace(/\/$/, '');
  const authParam = process.env.FIREBASE_DB_AUTH
    ? `?auth=${encodeURIComponent(process.env.FIREBASE_DB_AUTH)}`
    : '';
  return { dbUrl, authParam };
}

async function fbGet(path) {
  const { dbUrl, authParam } = getDbConfig();
  const res = await fetch(`${dbUrl}/${path}.json${authParam}`);
  if (!res.ok) throw new Error(`Firebase GET ${path} HTTP ${res.status}`);
  return res.json();
}

async function fbPut(path, data) {
  const { dbUrl, authParam } = getDbConfig();
  const res = await fetch(`${dbUrl}/${path}.json${authParam}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!res.ok) throw new Error(`Firebase PUT ${path} HTTP ${res.status}`);
  return res.json();
}

async function fbDelete(path) {
  const { dbUrl, authParam } = getDbConfig();
  const res = await fetch(`${dbUrl}/${path}.json${authParam}`, { method: 'DELETE' });
  return res.ok;
}

async function getOrCreateVapidKeys() {
  const existing = await fbGet('pushServerConfig/vapid').catch(() => null);
  if (existing && existing.publicKey && existing.privateJwk) {
    return existing;
  }
  const created = generateVapidKeys();
  await fbPut('pushServerConfig/vapid', created);
  return created;
}

async function getReminderSettings() {
  const cfg = await fbGet('pushServerConfig/settings').catch(() => null);
  return {
    reminderEnabled: cfg?.reminderEnabled !== false,
    reminderHour: Number.isInteger(cfg?.reminderHour) ? cfg.reminderHour : 21,
    lastRemindedDate: String(cfg?.lastRemindedDate || '')
  };
}

async function getStatusSummary(now, opts = {}) {
  const { dateStr, hour } = getBangkokNow(now);
  const [inboxObj, txsRaw, settings] = await Promise.all([
    fbGet('pendingInbox').catch(() => null),
    fbGet('appData/transactions').catch(() => null),
    getReminderSettings()
  ]);

  const pendingItems = inboxObj && typeof inboxObj === 'object'
    ? Object.values(inboxObj)
        .filter(d => d && d.id)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 20)
        .map(d => ({
          id: String(d.id),
          type: d.type === 'income' ? 'income' : 'expense',
          amount: Number(d.amount || 0),
          note: String(d.note || d.merchant || 'รายการจากแจ้งเตือน').slice(0, 60),
          sourceApp: String(d.sourceApp || 'แจ้งเตือน').slice(0, 30),
          date: String(d.date || ''),
          time: String(d.time || '')
        }))
    : [];
  const pendingCount = inboxObj && typeof inboxObj === 'object'
    ? Object.values(inboxObj).filter(Boolean).length
    : 0;

  const txs = Array.isArray(txsRaw)
    ? txsRaw
    : (txsRaw && typeof txsRaw === 'object' ? Object.values(txsRaw) : []);
  const hasEntryToday = txs.some(t => t && t.date === dateStr);

  const includeMissingToday = Boolean(
    opts.forceMissingCheck ||
    (settings.reminderEnabled && hour >= settings.reminderHour)
  );

  const status = computeBadgeStatus({ pendingCount, hasEntryToday, includeMissingToday });
  return {
    dateStr,
    hour,
    settings,
    pendingItems,
    ...status
  };
}

function subKeyFromEndpoint(endpoint) {
  return crypto.createHash('sha256').update(String(endpoint || '')).digest('hex').slice(0, 24);
}

async function triggerPushAll() {
  const [vapid, subsObj] = await Promise.all([
    getOrCreateVapidKeys(),
    fbGet('pushServerConfig/subscriptions').catch(() => null)
  ]);
  if (!subsObj || typeof subsObj !== 'object') return { sent: 0, removed: 0 };

  let sent = 0;
  let removed = 0;
  const entries = Object.entries(subsObj);

  await Promise.all(entries.map(async ([key, sub]) => {
    const endpoint = sub?.endpoint;
    if (!endpoint) return;
    try {
      const headers = buildVapidHeaders(endpoint, vapid);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { ...headers, 'Content-Length': '0' }
      });
      if (res.status === 404 || res.status === 410) {
        removed++;
        await fbDelete(`pushServerConfig/subscriptions/${key}`).catch(() => {});
      } else if (res.ok) {
        sent++;
      }
    } catch (e) {}
  }));

  return { sent, removed };
}

module.exports = {
  toBase64Url,
  generateVapidKeys,
  buildVapidHeaders,
  getBangkokNow,
  computeBadgeStatus,
  getDbConfig,
  fbGet,
  fbPut,
  fbDelete,
  getOrCreateVapidKeys,
  getReminderSettings,
  getStatusSummary,
  subKeyFromEndpoint,
  triggerPushAll
};

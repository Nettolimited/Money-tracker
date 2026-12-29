const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const wp = require('../netlify/functions/_webpush.js');
const { evaluateDailyReminder } = require('../netlify/functions/daily-reminder.js');

test('Generates valid 65-byte uncompressed P-256 VAPID public key and verifiable ES256 JWT', () => {
  const keys = wp.generateVapidKeys();
  const pubBuf = Buffer.from(keys.publicKey, 'base64url');
  assert.equal(pubBuf.length, 65);
  assert.equal(pubBuf[0], 0x04);

  const headers = wp.buildVapidHeaders('https://fcm.googleapis.com/fcm/send/example-token', keys, 'mailto:test@example.com', 1800000000);
  assert.match(headers.Authorization, /^vapid t=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+, k=[A-Za-z0-9_-]+$/);

  const jwt = headers.Authorization.split('t=')[1].split(',')[0];
  const [hB64, pB64, sB64] = jwt.split('.');
  const payload = JSON.parse(Buffer.from(pB64, 'base64url').toString('utf8'));
  assert.equal(payload.aud, 'https://fcm.googleapis.com');
  assert.equal(payload.sub, 'mailto:test@example.com');

  const sigBuf = Buffer.from(sB64, 'base64url');
  assert.equal(sigBuf.length, 64); // IEEE P1363 raw R || S

  const pubKeyObj = crypto.createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: keys.privateJwk.x, y: keys.privateJwk.y },
    format: 'jwk'
  });
  const valid = crypto.verify(
    'sha256',
    Buffer.from(`${hB64}.${pB64}`),
    { key: pubKeyObj, dsaEncoding: 'ieee-p1363' },
    sigBuf
  );
  assert.equal(valid, true);
});

test('Computes badge count and Thai notification copy across all 4 states', () => {
  // 1. All clear
  const clear = wp.computeBadgeStatus({ pendingCount: 0, hasEntryToday: true, includeMissingToday: true });
  assert.equal(clear.badgeCount, 0);
  assert.equal(clear.targetOpen, 'dashboard');

  // 2. Pending items only
  const pending = wp.computeBadgeStatus({ pendingCount: 3, hasEntryToday: true, includeMissingToday: true });
  assert.equal(pending.badgeCount, 3);
  assert.equal(pending.targetOpen, 'inbox');
  assert.match(pending.title, /3 รายการรอยืนยัน/);

  // 3. Missing today only (at/after reminder hour)
  const missing = wp.computeBadgeStatus({ pendingCount: 0, hasEntryToday: false, includeMissingToday: true });
  assert.equal(missing.badgeCount, 1);
  assert.equal(missing.targetOpen, 'add');
  assert.match(missing.title, /วันนี้ยังไม่ได้จด/);

  // 4. Both pending items and missing today
  const both = wp.computeBadgeStatus({ pendingCount: 2, hasEntryToday: false, includeMissingToday: true });
  assert.equal(both.badgeCount, 3);
  assert.equal(both.targetOpen, 'inbox');
  assert.match(both.title, /2 รายการรอยืนยัน/);
});

test('Converts UTC timestamp accurately to Asia/Bangkok date and hour', () => {
  // 2026-12-28T14:00:00Z -> 2026-12-28 21:00 Asia/Bangkok
  const bkk = wp.getBangkokNow(new Date('2026-12-28T14:00:00Z'));
  assert.equal(bkk.dateStr, '2026-12-28');
  assert.equal(bkk.hour, 21);

  // 2026-12-28T17:30:00Z -> 2026-12-29 00:30 Asia/Bangkok
  const midnight = wp.getBangkokNow(new Date('2026-12-28T17:30:00Z'));
  assert.equal(midnight.dateStr, '2026-12-29');
  assert.equal(midnight.hour, 0);
});

test('Daily reminder fires once at configured Bangkok hour and skips duplicates or completed days', async () => {
  let savedSettings = null;
  let pushCalls = 0;

  const makeDeps = (overrides = {}) => ({
    getStatusSummary: async () => ({
      dateStr: '2026-12-29',
      hour: 21,
      badgeCount: 1,
      settings: { reminderEnabled: true, reminderHour: 21, lastRemindedDate: '' },
      ...overrides
    }),
    fbPut: async (_path, val) => { savedSettings = val; },
    triggerPushAll: async () => { pushCalls++; return { sent: 1, removed: 0 }; }
  });

  // Wrong hour -> skip
  const wrongHour = await evaluateDailyReminder(new Date(), makeDeps({ hour: 19 }));
  assert.equal(wrongHour.triggered, false);
  assert.equal(wrongHour.reason, 'wrong_hour');
  assert.equal(pushCalls, 0);

  // Already logged today & no pending items -> skip
  const doneDay = await evaluateDailyReminder(new Date(), makeDeps({ badgeCount: 0 }));
  assert.equal(doneDay.triggered, false);
  assert.equal(doneDay.reason, 'nothing_pending_and_logged_today');
  assert.equal(pushCalls, 0);

  // Target hour & missing today -> fire once and record lastRemindedDate
  const fired = await evaluateDailyReminder(new Date(), makeDeps());
  assert.equal(fired.triggered, true);
  assert.equal(pushCalls, 1);
  assert.equal(savedSettings.lastRemindedDate, '2026-12-29');

  // Same day retry -> skip duplicate
  const dup = await evaluateDailyReminder(new Date(), makeDeps({
    settings: { reminderEnabled: true, reminderHour: 21, lastRemindedDate: '2026-12-29' }
  }));
  assert.equal(dup.triggered, false);
  assert.equal(dup.reason, 'already_reminded_today');
  assert.equal(pushCalls, 1);
});

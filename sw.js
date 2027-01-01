const CACHE = 'finance-v88';
const FILES = [
  './index.html',
  './style.css',
  './app.js',
  './voice-expense.js',
  './voice-entry.js',
  './speech-transcript.js',
  './notify-parser.js',
  './partner-split.js',
  './pending-inbox.js',
  './app-badge.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './badge-72.png'
];
const APP_URL = new URL('./index.html', self.registration.scope);
const ROOT_URL = new URL('./', self.registration.scope);
const ASSET_URLS = new Set(FILES.map(file => new URL(file, ROOT_URL).href));
const BADGE_TAG = 'money-tracker-badge';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(FILES.map(file => new Request(new URL(file, ROOT_URL), { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k.startsWith('finance-v') && k !== CACHE).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const isAppNavigation = e.request.mode === 'navigate' && url.origin === ROOT_URL.origin &&
    (url.pathname === ROOT_URL.pathname || url.pathname === APP_URL.pathname);
  if (!isAppNavigation && !ASSET_URLS.has(url.href)) return;

  // Installed apps launch at index.html. Check for the current release online,
  // and use the precached app only if the network is unavailable.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).catch(async error => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(isAppNavigation ? APP_URL : e.request);
    if (cached) return cached;
    throw error;
  }));
});

const ITEM_TAG_PREFIX = 'money-tracker-item:';
const DAILY_TAG = 'money-tracker-daily';

function formatItemNotification(item) {
  const amt = Number(item.amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const sign = item.type === 'income' ? '+' : '−';
  const label = item.note || item.merchant || 'รายการจากแจ้งเตือน';
  const src = item.sourceApp || 'แจ้งเตือน';
  const when = item.time ? ` · ${item.time} น.` : '';
  return {
    title: `${sign}฿${amt} · ${label}`,
    body: `${src}${when} · แตะเพื่อตรวจและยืนยัน`,
    tag: ITEM_TAG_PREFIX + String(item.id),
    targetOpen: 'inbox'
  };
}

async function syncBadgeNotifications({ pendingItems = [], missingToday = false, testMode = false, alertNew = false } = {}) {
  const items = Array.isArray(pendingItems) ? pendingItems.filter(it => it && it.id).slice(0, 20) : [];
  const badgeCount = items.length + (missingToday ? 1 : 0);

  try {
    if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
      if (badgeCount > 0 || testMode) {
        await self.navigator.setAppBadge(badgeCount || 1);
      } else if (typeof self.navigator.clearAppBadge === 'function') {
        await self.navigator.clearAppBadge();
      }
    }
  } catch (err) {}

  let existing = [];
  try {
    existing = await self.registration.getNotifications();
  } catch (err) {}
  const existingTags = new Set(existing.map(n => n.tag));

  const desiredTags = new Set(items.map(it => ITEM_TAG_PREFIX + String(it.id)));
  if (missingToday) desiredTags.add(DAILY_TAG);

  // Close legacy summary tag and any resolved item/daily notifications
  for (const n of existing) {
    const isManaged = n.tag === BADGE_TAG || n.tag === DAILY_TAG || String(n.tag || '').startsWith(ITEM_TAG_PREFIX);
    if (isManaged && !desiredTags.has(n.tag)) {
      try { n.close(); } catch (err) {}
    }
  }

  const icon = new URL('./icon-192.png', ROOT_URL).href;
  const badge = new URL('./badge-72.png', ROOT_URL).href;

  if (badgeCount === 0 && testMode) {
    await self.registration.showNotification('🔔 ทดสอบแจ้งเตือนสำเร็จ', {
      body: 'ไอคอนแอปพร้อมแสดงตัวเลขตรงตามจำนวนรายการค้างจริงแล้ว',
      tag: BADGE_TAG,
      renotify: true,
      icon,
      badge,
      data: { open: 'dashboard', badgeCount: 1 }
    });
    return;
  }

  // Track which newly arrived tag gets sound/vibration (at most 1 buzz per push)
  let alertedOne = false;
  for (const it of items) {
    const fmt = formatItemNotification(it);
    const isNew = !existingTags.has(fmt.tag);
    // When syncing quietly from the app, skip re-showing already visible notifications
    if (!alertNew && !isNew) continue;
    const shouldBuzz = alertNew && isNew && !alertedOne;
    if (shouldBuzz) alertedOne = true;
    await self.registration.showNotification(fmt.title, {
      body: fmt.body,
      tag: fmt.tag,
      renotify: shouldBuzz,
      silent: !shouldBuzz,
      icon,
      badge,
      data: { open: fmt.targetOpen, itemId: it.id, badgeCount }
    });
  }

  if (missingToday) {
    const isNew = !existingTags.has(DAILY_TAG);
    if (alertNew || isNew) {
      const shouldBuzz = alertNew && isNew && !alertedOne;
      await self.registration.showNotification('วันนี้ยังไม่ได้จดรายรับ-รายจ่าย', {
        body: 'แตะเพื่อจดด่วน พูดจด หรือเช็กสลิปของวันนี้',
        tag: DAILY_TAG,
        renotify: shouldBuzz,
        silent: !shouldBuzz,
        icon,
        badge,
        data: { open: 'add', badgeCount }
      });
    }
  }
}

self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let pendingItems = [];
    let missingToday = false;
    let testMode = true;

    try {
      const statusUrl = new URL('./.netlify/functions/push-config?action=status', ROOT_URL);
      const res = await fetch(statusUrl.href, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data && data.badgeCount > 0) {
          pendingItems = Array.isArray(data.pendingItems) ? data.pendingItems : [];
          missingToday = Boolean(data.missingToday);
          testMode = false;
          // Fallback if server did not return pendingItems array
          if (!pendingItems.length && data.pendingCount > 0) {
            for (let i = 0; i < Math.min(data.pendingCount, 20); i++) {
              pendingItems.push({
                id: `pending-${i + 1}`,
                type: 'expense',
                amount: 0,
                note: data.title || `รายการรอยืนยันที่ ${i + 1}`,
                sourceApp: 'กล่องรอยืนยัน'
              });
            }
          }
        }
      }
    } catch (err) {}

    await syncBadgeNotifications({ pendingItems, missingToday, testMode, alertNew: true });
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = e.notification.data?.open || 'inbox';
  e.waitUntil((async () => {
    const winClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of winClients) {
      if (client.url.startsWith(ROOT_URL.origin)) {
        client.postMessage({ type: 'OPEN_TARGET', target });
        return client.focus();
      }
    }
    const openUrl = new URL(`./index.html?open=${encodeURIComponent(target)}`, ROOT_URL);
    return self.clients.openWindow(openUrl.href);
  })());
});

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SYNC_BADGE_NOTIFICATIONS') {
    e.waitUntil(syncBadgeNotifications({
      pendingItems: e.data.pendingItems || [],
      missingToday: Boolean(e.data.missingToday),
      testMode: false,
      alertNew: false
    }));
    return;
  }
  if (e.data && e.data.type === 'CLEAR_BADGE_NOTIFICATIONS') {
    e.waitUntil((async () => {
      try {
        if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
          await self.navigator.clearAppBadge();
        }
      } catch (err) {}
      try {
        const list = await self.registration.getNotifications();
        for (const n of list) {
          if (n.tag === BADGE_TAG || n.tag === DAILY_TAG || String(n.tag || '').startsWith(ITEM_TAG_PREFIX)) {
            n.close();
          }
        }
      } catch (err) {}
    })());
  }
});

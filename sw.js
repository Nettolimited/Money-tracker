const CACHE = 'finance-v83';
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

self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let title = 'บัญชีส่วนตัว';
    let body = 'มีรายการรอดำเนินการ แตะเพื่อเปิดแอป';
    let badgeCount = 1;
    let targetOpen = 'inbox';

    try {
      const statusUrl = new URL('./.netlify/functions/push-config?action=status', ROOT_URL);
      const res = await fetch(statusUrl.href, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data && data.badgeCount > 0) {
          badgeCount = data.badgeCount;
          title = data.title || title;
          body = data.body || body;
          targetOpen = data.targetOpen || 'inbox';
        } else {
          // Triggered via "ทดสอบแจ้งเตือน" button when everything is already cleared
          badgeCount = 1;
          title = '🔔 ทดสอบแจ้งเตือนสำเร็จ';
          body = 'ไอคอนแอปพร้อมแสดงตัวเลขแจ้งเตือนรายการค้างและเตือนจดรายวันแล้ว';
          targetOpen = 'dashboard';
        }
      }
    } catch (err) {}

    try {
      if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
        await self.navigator.setAppBadge(badgeCount);
      }
    } catch (err) {}

    await self.registration.showNotification(title, {
      body,
      tag: BADGE_TAG,
      renotify: true,
      icon: new URL('./icon-192.png', ROOT_URL).href,
      badge: new URL('./badge-72.png', ROOT_URL).href,
      data: { open: targetOpen, badgeCount }
    });
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = e.notification.data?.open || 'dashboard';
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
  if (e.data && e.data.type === 'CLEAR_BADGE_NOTIFICATIONS') {
    e.waitUntil((async () => {
      try {
        if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
          await self.navigator.clearAppBadge();
        }
      } catch (err) {}
      try {
        const list = await self.registration.getNotifications({ tag: BADGE_TAG });
        for (const n of list) n.close();
      } catch (err) {}
    })());
  }
});

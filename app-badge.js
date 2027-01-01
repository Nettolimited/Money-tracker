(function () {
  'use strict';

  const SETTINGS_CACHE_KEY = 'money_tracker_push_cfg_v1';
  const BADGE_TAG = 'money-tracker-badge';

  function loadCachedPushSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        reminderEnabled: parsed?.reminderEnabled !== false,
        reminderHour: Number.isInteger(parsed?.reminderHour) ? parsed.reminderHour : 21
      };
    } catch (e) {
      return { reminderEnabled: true, reminderHour: 21 };
    }
  }

  function saveCachedPushSettings(cfg) {
    try {
      const current = loadCachedPushSettings();
      localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify({
        reminderEnabled: typeof cfg.reminderEnabled === 'boolean' ? cfg.reminderEnabled : current.reminderEnabled,
        reminderHour: Number.isInteger(cfg.reminderHour) ? cfg.reminderHour : current.reminderHour
      }));
    } catch (e) {}
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  function computeLocalBadgeState() {
    const pendingItems = typeof window.getPendingInboxItems === 'function'
      ? window.getPendingInboxItems()
      : [];
    const pendingCount = typeof window.getPendingInboxCount === 'function'
      ? window.getPendingInboxCount()
      : pendingItems.length;

    let hasEntryToday = true;
    try {
      if (typeof getData === 'function' && typeof todayStr === 'function') {
        const today = todayStr();
        const txs = getData()?.transactions || [];
        hasEntryToday = txs.some(t => t && t.date === today);
      }
    } catch (e) {}

    const cfg = loadCachedPushSettings();
    const nowHour = new Date().getHours();
    const missingToday = Boolean(cfg.reminderEnabled && nowHour >= cfg.reminderHour && !hasEntryToday);
    return {
      pendingItems,
      pendingCount,
      missingToday,
      count: pendingCount + (missingToday ? 1 : 0)
    };
  }

  function computeLocalBadgeCount() {
    return computeLocalBadgeState().count;
  }

  async function clearDeliveredBadgeNotifications() {
    try {
      if (typeof navigator.clearAppBadge === 'function') await navigator.clearAppBadge();
    } catch (e) {}
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          if (reg.active) reg.active.postMessage({ type: 'CLEAR_BADGE_NOTIFICATIONS' });
          if (typeof reg.getNotifications === 'function') {
            const list = await reg.getNotifications();
            list.forEach(n => {
              const t = String(n.tag || '');
              if (t === BADGE_TAG || t === 'money-tracker-daily' || t.startsWith('money-tracker-item:')) {
                n.close();
              }
            });
          }
        }
      }
    } catch (e) {}
  }

  async function syncAppBadge() {
    const state = computeLocalBadgeState();
    if (state.count > 0) {
      try {
        if (typeof navigator.setAppBadge === 'function') {
          await navigator.setAppBadge(state.count);
        }
      } catch (e) {}
      try {
        if ('serviceWorker' in navigator && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg && reg.active) {
            reg.active.postMessage({
              type: 'SYNC_BADGE_NOTIFICATIONS',
              pendingItems: state.pendingItems.map(d => ({
                id: String(d.id),
                type: d.type === 'income' ? 'income' : 'expense',
                amount: Number(d.amount || 0),
                note: String(d.note || d.merchant || 'รายการจากแจ้งเตือน').slice(0, 60),
                sourceApp: String(d.sourceApp || 'แจ้งเตือน').slice(0, 30),
                date: String(d.date || ''),
                time: String(d.time || '')
              })),
              missingToday: state.missingToday
            });
          }
        }
      } catch (e) {}
    } else {
      await clearDeliveredBadgeNotifications();
    }
  }

  function openTargetView(target) {
    if (target === 'inbox') {
      if (typeof navigate === 'function') navigate('dashboard');
      setTimeout(() => {
        if (typeof window.openPendingInbox === 'function') window.openPendingInbox();
      }, 80);
    } else if (target === 'add') {
      if (typeof navigate === 'function') navigate('add');
    } else if (target === 'dashboard') {
      if (typeof navigate === 'function') navigate('dashboard');
    }
  }

  function handleLaunchTarget() {
    try {
      const params = new URLSearchParams(window.location.search);
      const target = params.get('open');
      if (target) {
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState(null, '', cleanUrl);
        openTargetView(target);
      }
    } catch (e) {}
  }

  async function getCurrentSubscription() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }

  async function togglePushSubscription(enable) {
    const statusEl = document.getElementById('push-settings-status');
    const toggleEl = document.getElementById('push-enable-toggle');
    const setMsg = msg => { if (statusEl) statusEl.textContent = msg; };

    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setMsg('เบราว์เซอร์นี้ไม่รองรับ Web Push (แนะนำเปิดผ่าน Chrome แล้วกดติดตั้งแอป)');
      if (toggleEl) toggleEl.checked = false;
      return;
    }

    try {
      if (enable) {
        setMsg('กำลังขอสิทธิ์แจ้งเตือน...');
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          setMsg('ไม่ได้รับอนุญาตให้แจ้งเตือน กรุณาเปิดสิทธิ์แจ้งเตือนในตั้งค่าเบราว์เซอร์');
          if (toggleEl) toggleEl.checked = false;
          return;
        }

        const cfgRes = await fetch('/.netlify/functions/push-config', { cache: 'no-store' });
        const cfgJson = await cfgRes.json();
        if (!cfgRes.ok || !cfgJson.vapidPublicKey) {
          throw new Error(cfgJson.error || 'ดึงกุญแจแจ้งเตือนไม่สำเร็จ');
        }
        if (cfgJson.settings) saveCachedPushSettings(cfgJson.settings);

        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(cfgJson.vapidPublicKey)
          });
        }

        const saveRes = await fetch('/.netlify/functions/push-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'subscribe', subscription: sub.toJSON() })
        });
        if (!saveRes.ok) throw new Error('บันทึกอุปกรณ์ไม่สำเร็จ');

        setMsg('✓ เปิดรับแจ้งเตือนและตัวเลข Badge บนไอคอนเรียบร้อยแล้ว');
        if (typeof showToast === 'function') showToast('✓ เปิดแจ้งเตือนบนไอคอนแอปแล้ว');
        syncAppBadge();
      } else {
        const sub = await getCurrentSubscription();
        if (sub) {
          await fetch('/.netlify/functions/push-config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'unsubscribe', endpoint: sub.endpoint })
          }).catch(() => {});
          await sub.unsubscribe().catch(() => {});
        }
        await clearDeliveredBadgeNotifications();
        setMsg('ปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว');
      }
    } catch (err) {
      setMsg('เกิดข้อผิดพลาด: ' + (err.message || err));
      if (toggleEl) toggleEl.checked = false;
    }
  }

  async function saveReminderPreference() {
    const enabledEl = document.getElementById('push-daily-toggle');
    const hourEl = document.getElementById('push-daily-hour');
    const statusEl = document.getElementById('push-settings-status');
    const reminderEnabled = enabledEl ? Boolean(enabledEl.checked) : true;
    const reminderHour = hourEl ? parseInt(hourEl.value, 10) : 21;

    saveCachedPushSettings({ reminderEnabled, reminderHour });
    syncAppBadge();

    try {
      const res = await fetch('/.netlify/functions/push-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'settings', reminderEnabled, reminderHour })
      });
      if (res.ok) {
        if (statusEl) {
          statusEl.textContent = reminderEnabled
            ? `✓ ตั้งเวลาเตือนเมื่อยังไม่ได้จดไว้ที่ ${String(reminderHour).padStart(2, '0')}:00 น.`
            : 'ปิดการเตือนรายวันแล้ว (ยังแจ้งเตือนเมื่อมีรายการค้างในกล่องตามปกติ)';
        }
      }
    } catch (e) {}
  }

  async function sendTestPushNotification() {
    const statusEl = document.getElementById('push-settings-status');
    const sub = await getCurrentSubscription().catch(() => null);
    if (!sub) {
      if (statusEl) statusEl.textContent = 'กรุณาเปิดสวิตช์ "แจ้งเตือน & ตัวเลขบนไอคอน" ด้านบนก่อนทดสอบครับ';
      return;
    }
    if (statusEl) statusEl.textContent = 'กำลังส่งแจ้งเตือนทดสอบไปที่มือถือ...';
    try {
      const res = await fetch('/.netlify/functions/push-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test' })
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok) {
        if (statusEl) statusEl.textContent = '✓ ส่งแจ้งเตือนทดสอบแล้ว ลองกดปุ่มโฮมออกไปดูตัวเลขบนไอคอนแอปได้เลย!';
      } else {
        if (statusEl) statusEl.textContent = 'ส่งแจ้งเตือนทดสอบไม่สำเร็จ กรุณาลองปิดแล้วเปิดสวิตช์ใหม่';
      }
    } catch (e) {
      if (statusEl) statusEl.textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่';
    }
  }

  async function hydratePushSettingsCard() {
    const toggleEl = document.getElementById('push-enable-toggle');
    const dailyEl = document.getElementById('push-daily-toggle');
    const hourEl = document.getElementById('push-daily-hour');
    if (!toggleEl) return;

    const cached = loadCachedPushSettings();
    if (dailyEl) dailyEl.checked = cached.reminderEnabled;
    if (hourEl) hourEl.value = String(cached.reminderHour);

    try {
      const sub = await getCurrentSubscription();
      toggleEl.checked = Boolean(sub && Notification.permission === 'granted');
    } catch (e) {
      toggleEl.checked = false;
    }

    try {
      const res = await fetch('/.netlify/functions/push-config', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json?.settings) {
          saveCachedPushSettings(json.settings);
          if (dailyEl) dailyEl.checked = json.settings.reminderEnabled !== false;
          if (hourEl && Number.isInteger(json.settings.reminderHour)) {
            hourEl.value = String(json.settings.reminderHour);
          }
        }
      }
    } catch (e) {}
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', e => {
      if (e.data && e.data.type === 'OPEN_TARGET') {
        openTargetView(e.data.target);
      }
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncAppBadge();
    }
  });

  window.syncAppBadge = syncAppBadge;
  window.handleLaunchTarget = handleLaunchTarget;
  window.togglePushSubscription = togglePushSubscription;
  window.saveReminderPreference = saveReminderPreference;
  window.sendTestPushNotification = sendTestPushNotification;
  window.hydratePushSettingsCard = hydratePushSettingsCard;
})();

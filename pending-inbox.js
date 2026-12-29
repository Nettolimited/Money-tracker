(function () {
  'use strict';

  const INBOX_KEY = 'money_tracker_inbox_v1';
  let remoteDrafts = [];
  let firebaseListenerAttached = false;

  function loadLocalDrafts() {
    try {
      const raw = localStorage.getItem(INBOX_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function loadDrafts() {
    const map = new Map();
    for (const d of remoteDrafts) {
      if (d && d.id) map.set(d.id, { ...d, _remote: true });
    }
    for (const d of loadLocalDrafts()) {
      if (d && d.id && !map.has(d.id)) map.set(d.id, d);
    }
    return Array.from(map.values()).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  function saveDrafts(list) {
    try {
      const localOnly = list.filter(d => !d._remote);
      localStorage.setItem(INBOX_KEY, JSON.stringify(localOnly));
    } catch (e) {}
    updateBadge();
  }

  function removeRemoteDraft(id) {
    remoteDrafts = remoteDrafts.filter(d => d.id !== id);
    if (!id) return;
    try {
      fetch(`/.netlify/functions/notify-ingest?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    } catch (e) {}
    try {
      if (window._db) window._db.ref(`pendingInbox/${id}`).remove().catch(() => {});
    } catch (e) {}
  }

  async function fetchRemoteInbox() {
    try {
      const res = await fetch('/.netlify/functions/notify-ingest', { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      if (json && json.ok && Array.isArray(json.items)) {
        remoteDrafts = json.items.filter(Boolean);
        updateBadge();
        const dlg = document.getElementById('inbox-dialog');
        if (dlg && (dlg.open || dlg.hasAttribute('open'))) renderInboxList();
      }
    } catch (e) {}
  }

  function attachFirebaseInbox() {
    // Always fetch via server endpoint (works even if Firebase rules lock /pendingInbox)
    fetchRemoteInbox();
    if (firebaseListenerAttached || !window._db) return;
    const auth = typeof firebase !== 'undefined' && firebase.auth ? firebase.auth() : null;
    const start = () => {
      if (firebaseListenerAttached) return;
      firebaseListenerAttached = true;
      try {
        window._db.ref('pendingInbox').on('value', snap => {
          const val = snap.val();
          remoteDrafts = val && typeof val === 'object' ? Object.values(val).filter(Boolean) : [];
          updateBadge();
          const dlg = document.getElementById('inbox-dialog');
          if (dlg && (dlg.open || dlg.hasAttribute('open'))) renderInboxList();
        }, () => {
          // Fallback to server endpoint if Firebase client rules reject /pendingInbox
          fetchRemoteInbox();
        });
      } catch (e) {
        firebaseListenerAttached = false;
      }
    };
    if (auth && typeof auth.onAuthStateChanged === 'function') {
      auth.onAuthStateChanged(user => { if (user) start(); });
    } else {
      start();
    }
  }

  function escapeText(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function getAccountsAndCategories() {
    const data = typeof getData === 'function' ? getData() : {};
    const accounts = Array.isArray(data.accounts) && data.accounts.length ? data.accounts : ['เงินสด'];
    const expCats = Array.isArray(data.categories?.expense) ? data.categories.expense : [];
    const incCats = Array.isArray(data.categories?.income) ? data.categories.income : [];
    return {
      accounts,
      expCats: expCats.map(c => (typeof c === 'string' ? c : c.name)).filter(Boolean),
      incCats: incCats.map(c => (typeof c === 'string' ? c : c.name)).filter(Boolean)
    };
  }

  function matchOption(options, hint) {
    if (!hint || !options.length) return options[0] || '';
    const low = String(hint).toLowerCase();
    return options.find(o => o.toLowerCase().includes(low) || low.includes(o.toLowerCase())) || options[0] || '';
  }

  function updateBadge() {
    const count = loadDrafts().length;
    document.querySelectorAll('.inbox-badge-count').forEach(el => {
      el.textContent = count > 0 ? String(count) : '';
      el.style.display = count > 0 ? 'inline-flex' : 'none';
    });
    if (typeof window.syncAppBadge === 'function') window.syncAppBadge();
  }

  function renderInboxList() {
    const listEl = document.getElementById('inbox-list');
    if (!listEl) return;
    const drafts = loadDrafts();
    if (!drafts.length) {
      listEl.innerHTML = '<div class="inbox-empty">ยังไม่มีรายการรอยืนยัน<br><small>วางข้อความแจ้งเตือนธนาคารด้านบน หรือรอรับจาก MacroDroid</small></div>';
      return;
    }

    const { accounts, expCats, incCats } = getAccountsAndCategories();

    listEl.innerHTML = drafts.map(d => {
      const cats = d.type === 'income' ? incCats : expCats;
      const selCat = matchOption(cats, d.categoryHint);
      const selAcc = matchOption(accounts, d.accountHint);
      const sign = d.type === 'income' ? '+' : '−';
      const amtClass = d.type === 'income' ? 'income-color' : 'expense-color';

      const dateTimeLabel = [d.date, d.time ? `${d.time} น.` : ''].filter(Boolean).join(' ');
      const totalAmt = Number(d.amount || 0);
      const halfAmt = Math.round((totalAmt / 2) * 100) / 100;
      const isExpense = d.type !== 'income';
      const autoSplit = isExpense && Boolean(d.splitHint);

      const splitHtml = isExpense ? `
        <details class="inbox-split-details" ${autoSplit ? 'open' : ''} data-split-total="${totalAmt}">
          <summary class="inbox-split-summary">💑 หารกับแฟน ${autoSplit ? '<span class="split-auto-tag">ตรวจพบจากโน้ต</span>' : ''}</summary>
          <div class="inbox-split-body">
            <label class="inbox-split-check">
              <input type="checkbox" class="inbox-split-enabled" ${autoSplit ? 'checked' : ''}>
              <span>เปิดโหมดหารบิลนี้ (ไม่ติ๊ก = จ่ายเองทั้งหมด)</span>
            </label>
            <div class="inbox-split-grid">
              <select class="form-input inbox-split-payer" aria-label="คนจ่ายบิล">
                <option value="me">เราจ่ายบิลนี้</option>
                <option value="partner">แฟนจ่ายบิลนี้</option>
              </select>
              <div class="inbox-split-share-wrap">
                <input type="number" step="0.01" min="0" max="${totalAmt}" class="form-input inbox-split-myshare" value="${halfAmt}" aria-label="ส่วนของเรา (บาท)" placeholder="ส่วนของเรา">
                <button type="button" class="inbox-split-half" data-split-half="${totalAmt}">÷2</button>
              </div>
            </div>
            <div class="inbox-split-preview"></div>
          </div>
        </details>
      ` : '';

      return `
        <div class="inbox-item" data-inbox-id="${escapeText(d.id)}">
          <div class="inbox-item-head">
            <div>
              <div class="inbox-item-title">${escapeText(d.note || d.merchant || 'รายการจากแจ้งเตือน')}</div>
              <div class="inbox-item-meta">${escapeText(d.sourceApp || 'แจ้งเตือน')} · ${escapeText(dateTimeLabel)}</div>
            </div>
            <div class="inbox-item-amt ${amtClass}">${sign}฿${totalAmt.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</div>
          </div>
          <div class="inbox-item-controls">
            <select class="form-input inbox-sel-cat" aria-label="หมวดหมู่">
              ${cats.map(c => `<option value="${escapeText(c)}" ${c === selCat ? 'selected' : ''}>${escapeText(c)}</option>`).join('')}
            </select>
            <select class="form-input inbox-sel-acc" aria-label="บัญชี">
              ${accounts.map(a => `<option value="${escapeText(a)}" ${a === selAcc ? 'selected' : ''}>${escapeText(a)}</option>`).join('')}
            </select>
          </div>
          ${splitHtml}
          <div class="inbox-item-actions">
            <button type="button" class="inbox-btn-dismiss" data-inbox-dismiss="${escapeText(d.id)}">ลบออก</button>
            ${!isExpense ? `<button type="button" class="inbox-btn-payback" data-inbox-payback="${escapeText(d.id)}">💑 แฟนโอนคืน</button>` : ''}
            <button type="button" class="inbox-btn-approve" data-inbox-approve="${escapeText(d.id)}">✓ ยืนยันบันทึก</button>
          </div>
        </div>
      `;
    }).join('');
    listEl.querySelectorAll('.inbox-item').forEach(updateInboxSplitPreview);
  }

  function updateInboxSplitPreview(row) {
    if (!row || !window.MoneyPartnerSplit) return;
    const enabled = row.querySelector('.inbox-split-enabled')?.checked;
    const details = row.querySelector('.inbox-split-details');
    const preview = row.querySelector('.inbox-split-preview');
    if (!preview || !details) return;
    if (!enabled) {
      preview.textContent = 'บันทึกเต็มจำนวนเป็นรายจ่ายส่วนตัว';
      return;
    }
    const total = parseFloat(details.dataset.splitTotal) || 0;
    const payer = row.querySelector('.inbox-split-payer')?.value || 'me';
    const myShare = row.querySelector('.inbox-split-myshare')?.value;
    const s = window.MoneyPartnerSplit.calcSplit({ total, payer, myShare });
    if (!s) { preview.textContent = ''; return; }
    const fmt = n => Math.abs(n).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const oweText = s.delta > 0
      ? `แฟนค้างเรา +฿${fmt(s.delta)}`
      : (s.delta < 0 ? `เราค้างแฟน −฿${fmt(s.delta)}` : 'ไม่มียอดค้างกัน');
    preview.textContent = `รายจ่ายจริงของเรา: ฿${fmt(s.myShare)} · ${oweText}`;
  }

  function approveDraft(id) {
    const drafts = loadDrafts();
    const idx = drafts.findIndex(d => d.id === id);
    if (idx === -1) return;
    const d = drafts[idx];
    const row = document.querySelector(`[data-inbox-id="${CSS.escape(id)}"]`);
    const category = row?.querySelector('.inbox-sel-cat')?.value || d.categoryHint || 'อื่น ๆ';
    const account = row?.querySelector('.inbox-sel-acc')?.value || d.accountHint || 'เงินสด';

    const data = typeof getData === 'function' ? getData() : null;
    if (!data || typeof createTransaction !== 'function' || typeof saveData !== 'function') {
      if (typeof showToast === 'function') showToast('ยังไม่พร้อมบันทึก กรุณารอโหลดข้อมูล');
      return;
    }

    let finalAmount = Number(d.amount);
    let finalNote = d.note || d.merchant || 'จากแจ้งเตือน';
    let split = null;
    const splitOn = Boolean(d.type !== 'income' && row?.querySelector('.inbox-split-enabled')?.checked && window.MoneyPartnerSplit);
    if (splitOn) {
      const payer = row.querySelector('.inbox-split-payer')?.value || 'me';
      const myShare = row.querySelector('.inbox-split-myshare')?.value;
      const calc = window.MoneyPartnerSplit.calcSplit({ total: Number(d.amount), payer, myShare });
      if (calc) {
        finalAmount = calc.myShare;
        split = {
          total: calc.total,
          payer: calc.payer,
          myShare: calc.myShare,
          partnerShare: calc.partnerShare,
          settled: false
        };
        if (!finalNote.includes('หารกับแฟน')) {
          finalNote = `${finalNote} (หารกับแฟนจาก ฿${calc.total.toLocaleString('th-TH', { maximumFractionDigits: 2 })})`;
        }
      }
    }

    const txFields = {
      type: d.type === 'income' ? 'income' : 'expense',
      amount: finalAmount,
      category,
      account,
      date: d.date || (typeof todayStr === 'function' ? todayStr() : new Date().toISOString().slice(0, 10)),
      time: d.time || '',
      note: finalNote
    };
    if (split) txFields.split = split;

    const tx = createTransaction(txFields);

    data.transactions.push(tx);
    saveData(data);

    if (d._remote) removeRemoteDraft(id);
    drafts.splice(idx, 1);
    saveDrafts(drafts);
    renderInboxList();
    if (typeof reRenderPage === 'function') reRenderPage();
    if (typeof showToast === 'function') showToast(split ? '✓ บันทึกและคำนวณยอดหารกับแฟนแล้ว' : '✓ บันทึกจากกล่องรอยืนยันแล้ว');
  }

  function approvePartnerPayback(id) {
    const drafts = loadDrafts();
    const idx = drafts.findIndex(d => d.id === id);
    if (idx === -1) return;
    const d = drafts[idx];
    const row = document.querySelector(`[data-inbox-id="${CSS.escape(id)}"]`);
    const account = row?.querySelector('.inbox-sel-acc')?.value || d.accountHint || 'เงินสด';
    const data = typeof getData === 'function' ? getData() : null;
    if (!data || typeof createTransaction !== 'function' || typeof saveData !== 'function') {
      if (typeof showToast === 'function') showToast('ยังไม่พร้อมบันทึก กรุณารอโหลดข้อมูล');
      return;
    }

    const amt = Math.round((Number(d.amount) || 0) * 100) / 100;
    const tx = createTransaction({
      type: 'settlement',
      amount: 0,
      category: 'แฟนโอนคืน',
      account,
      date: d.date || (typeof todayStr === 'function' ? todayStr() : new Date().toISOString().slice(0, 10)),
      time: d.time || '',
      note: d.note || `แฟนโอนคืน ฿${amt.toLocaleString('th-TH', { maximumFractionDigits: 2 })}`,
      splitSettlement: { amount: amt, settled: false }
    });

    data.transactions.push(tx);
    saveData(data);

    if (d._remote) removeRemoteDraft(id);
    drafts.splice(idx, 1);
    saveDrafts(drafts);
    renderInboxList();
    if (typeof reRenderPage === 'function') reRenderPage();
    if (typeof showToast === 'function') showToast(`✓ หักยอดแฟนโอนคืน ฿${amt.toLocaleString('th-TH', { maximumFractionDigits: 2 })} แล้ว`);
  }

  function dismissDraft(id) {
    removeRemoteDraft(id);
    const drafts = loadDrafts().filter(d => d.id !== id);
    saveDrafts(drafts);
    renderInboxList();
  }

  function parsePastedText() {
    const input = document.getElementById('inbox-paste-input');
    const status = document.getElementById('inbox-paste-status');
    if (!input || !window.MoneyNotifyParser) return;
    const lines = input.value.split(/\n+/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) {
      if (status) status.textContent = 'กรุณาวางข้อความแจ้งเตือนก่อนครับ';
      return;
    }

    const drafts = loadDrafts();
    let added = 0;
    let skipped = 0;
    for (const line of lines) {
      const res = window.MoneyNotifyParser.parseNotification(line);
      if (!res.ignored && res.draft) {
        drafts.unshift(res.draft);
        added++;
      } else {
        skipped++;
      }
    }

    saveDrafts(drafts);
    renderInboxList();
    if (added > 0) input.value = '';
    if (status) {
      status.textContent = added > 0
        ? `เพิ่มเข้ากล่องแล้ว ${added} รายการ${skipped ? ` (ข้าม ${skipped} ข้อความที่ไม่ใช่รายการเงิน)` : ''}`
        : `ไม่พบรายการเงินที่ชัดเจนในข้อความ (ข้าม ${skipped} ข้อความ)`;
    }
  }

  function openPendingInbox() {
    const dlg = document.getElementById('inbox-dialog');
    if (!dlg) return;
    renderInboxList();
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    fetchRemoteInbox();
  }

  function closePendingInbox() {
    const dlg = document.getElementById('inbox-dialog');
    if (!dlg) return;
    if (typeof dlg.close === 'function') dlg.close();
    else dlg.removeAttribute('open');
  }

  function compressImageToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('อ่านไฟล์รูปไม่สำเร็จ'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('โหลดรูปไม่สำเร็จ'));
        img.onload = () => {
          const maxSide = 1280;
          let w = img.width;
          let h = img.height;
          if (w > maxSide || h > maxSide) {
            if (w >= h) { h = Math.round(h * maxSide / w); w = maxSide; }
            else { w = Math.round(w * maxSide / h); h = maxSide; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
          resolve({ base64: dataUrl.split(',')[1], mimeType: 'image/jpeg' });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleSlipFiles(fileList) {
    const files = Array.from(fileList || []).filter(f => f && f.type.startsWith('image/'));
    const status = document.getElementById('inbox-slip-status');
    const btn = document.getElementById('inbox-slip-btn');
    if (!files.length) return;

    const { accounts, expCats, incCats } = getAccountsAndCategories();
    const categories = [...new Set([...expCats, ...incCats])];
    const drafts = loadDrafts();
    let added = 0;
    let skipped = 0;
    let lastSkipReason = '';
    let missingKey = false;

    if (btn) btn.disabled = true;
    for (let i = 0; i < files.length; i++) {
      if (status) status.textContent = `กำลังอ่านสลิป/ใบเสร็จ ${i + 1}/${files.length} ด้วย Gemini...`;
      try {
        const { base64, mimeType } = await compressImageToBase64(files[i]);
        const resp = await fetch('/.netlify/functions/slip-scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: base64,
            mimeType,
            categories,
            expenseCategories: expCats,
            incomeCategories: incCats,
            accounts
          })
        });
        const json = await resp.json().catch(() => ({}));
        if (resp.status === 503 || json.code === 'MISSING_API_KEY') {
          missingKey = true;
          break;
        }
        if (resp.ok && json.ok && !json.ignored && json.draft) {
          drafts.unshift(json.draft);
          added++;
        } else {
          skipped++;
          lastSkipReason = json.reason || json.error || `HTTP ${resp.status}`;
        }
      } catch (e) {
        skipped++;
        lastSkipReason = 'เชื่อมต่อไม่สำเร็จ';
      }
    }
    if (btn) btn.disabled = false;

    saveDrafts(drafts);
    renderInboxList();

    if (status) {
      if (missingKey) {
        status.textContent = 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Netlify ครับ (ดูวิธีใน INBOX_SETUP.md)';
      } else if (added > 0) {
        status.textContent = `อ่านสลิป/ใบเสร็จเข้ากล่องแล้ว ${added} รูป${skipped ? ` (ข้าม ${skipped} รูป)` : ''}`;
      } else {
        const reasonText = lastSkipReason === 'no_amount'
          ? 'อ่านยอดเงินสุทธิไม่ชัดเจน ลองถ่ายให้สว่างและเห็นยอดรวมชัดขึ้นครับ'
          : (lastSkipReason === 'not_a_slip'
            ? 'ระบบไม่มองว่าเป็นใบเสร็จ/สลิป ลองถ่ายเต็มใบให้เห็นชื่อร้านและยอดรวมครับ'
            : `(${lastSkipReason})`);
        status.textContent = `ไม่พบรายการเงินในรูปที่เลือก ${reasonText}`;
      }
    }
  }

  function bindEvents() {
    document.addEventListener('click', e => {
      if (e.target.closest('#inbox-open-btn') || e.target.closest('#dash-inbox-card')) {
        openPendingInbox();
        return;
      }
      if (e.target.closest('#inbox-close-btn')) {
        closePendingInbox();
        return;
      }
      if (e.target.closest('#inbox-slip-btn')) {
        document.getElementById('inbox-slip-input')?.click();
        return;
      }
      if (e.target.closest('#inbox-parse-btn')) {
        parsePastedText();
        return;
      }
      const paybackBtn = e.target.closest('[data-inbox-payback]');
      if (paybackBtn) {
        approvePartnerPayback(paybackBtn.dataset.inboxPayback);
        return;
      }
      const approveBtn = e.target.closest('[data-inbox-approve]');
      if (approveBtn) {
        approveDraft(approveBtn.dataset.inboxApprove);
        return;
      }
      const halfBtn = e.target.closest('[data-split-half]');
      if (halfBtn) {
        const row = halfBtn.closest('.inbox-item');
        const total = parseFloat(halfBtn.dataset.splitHalf) || 0;
        const shareInput = row?.querySelector('.inbox-split-myshare');
        const cb = row?.querySelector('.inbox-split-enabled');
        if (shareInput) shareInput.value = String(Math.round((total / 2) * 100) / 100);
        if (cb) cb.checked = true;
        updateInboxSplitPreview(row);
        return;
      }
      const dismissBtn = e.target.closest('[data-inbox-dismiss]');
      if (dismissBtn) {
        dismissDraft(dismissBtn.dataset.inboxDismiss);
      }
    });
    document.addEventListener('change', e => {
      if (e.target && e.target.id === 'inbox-slip-input') {
        handleSlipFiles(e.target.files);
        e.target.value = '';
      }
      if (e.target && e.target.matches('.inbox-split-enabled, .inbox-split-payer, .inbox-split-myshare')) {
        const row = e.target.closest('.inbox-item');
        if (e.target.matches('.inbox-split-payer, .inbox-split-myshare')) {
          const cb = row?.querySelector('.inbox-split-enabled');
          if (cb) cb.checked = true;
        }
        updateInboxSplitPreview(row);
      }
    });
    document.addEventListener('input', e => {
      if (e.target && e.target.matches('.inbox-split-myshare')) {
        const row = e.target.closest('.inbox-item');
        const cb = row?.querySelector('.inbox-split-enabled');
        if (cb) cb.checked = true;
        updateInboxSplitPreview(row);
      }
    });
    updateBadge();
    attachFirebaseInbox();
  }

  window.openPendingInbox = openPendingInbox;
  window.closePendingInbox = closePendingInbox;
  window.updateInboxBadge = updateBadge;
  window.getPendingInboxCount = () => loadDrafts().length;
  window.addInboxDraft = function (draft) {
    const drafts = loadDrafts();
    drafts.unshift(draft);
    saveDrafts(drafts);
    renderInboxList();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }
})();

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MoneyPartnerSplit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SPLIT_HINT_RE = /(กับแฟน|หารแฟน|หารกับแฟน|หาร\s*2|แชร์กับแฟน|แชร์กัน|กองกลาง|split\s*bill)/i;

  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function detectSplitHint(text) {
    return SPLIT_HINT_RE.test(String(text || ''));
  }

  function calcSplit({ total, payer = 'me', myShare } = {}) {
    const t = round2(total);
    if (!Number.isFinite(t) || t <= 0) return null;
    const p = payer === 'partner' ? 'partner' : 'me';
    const rawMy = myShare === undefined || myShare === null || myShare === ''
      ? round2(t / 2)
      : round2(myShare);
    const mine = Math.max(0, Math.min(t, rawMy));
    const partnerShare = round2(t - mine);
    // delta > 0 means partner owes me; delta < 0 means I owe partner
    const delta = p === 'me' ? partnerShare : -mine;
    return {
      total: t,
      payer: p,
      myShare: mine,
      partnerShare,
      delta: round2(delta)
    };
  }

  function computePartnerBalance(transactions) {
    const list = Array.isArray(transactions) ? transactions : [];
    let net = 0;
    let unsettledCount = 0;
    for (const tx of list) {
      if (!tx) continue;
      if (tx.splitSettlement && !tx.splitSettlement.settled) {
        const payAmt = round2(tx.splitSettlement.amount);
        if (payAmt !== 0) net = round2(net - payAmt);
        continue;
      }
      if (!tx.split || tx.split.settled) continue;
      const s = tx.split;
      const delta = s.payer === 'partner'
        ? -round2(s.myShare)
        : round2(s.partnerShare != null ? s.partnerShare : (round2(s.total) - round2(s.myShare)));
      if (delta !== 0) {
        net = round2(net + delta);
        unsettledCount++;
      }
    }
    if (Math.abs(net) < 0.01) net = 0;
    let label = 'เคลียร์ครบแล้ว ฿0';
    if (net > 0) label = `แฟนค้างเรา ฿${net.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
    else if (net < 0) label = `เราค้างแฟน ฿${Math.abs(net).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
    return { net, unsettledCount, label };
  }

  function formatSplitBadge(split) {
    if (!split) return '';
    if (split.settled) return `หารแล้ว (เคลียร์แล้ว)`;
    const fmt = n => Math.abs(n).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    if (split.payer === 'partner') return `เราค้างแฟน ฿${fmt(split.myShare)}`;
    const ps = split.partnerShare != null ? split.partnerShare : round2(split.total - split.myShare);
    if (ps <= 0) return `หารกับแฟน`;
    return `แฟนค้าง ฿${fmt(ps)}`;
  }

  return {
    detectSplitHint,
    calcSplit,
    computePartnerBalance,
    formatSplitBadge,
    round2
  };
});

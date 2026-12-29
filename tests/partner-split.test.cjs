const test = require('node:test');
const assert = require('node:assert/strict');
const ps = require('../partner-split.js');

test('Splits bill equally when myShare is omitted', () => {
  const s = ps.calcSplit({ total: 500, payer: 'me' });
  assert.equal(s.total, 500);
  assert.equal(s.myShare, 250);
  assert.equal(s.partnerShare, 250);
  assert.equal(s.delta, 250); // partner owes me 250
});

test('Handles unequal split when I pay more (เราออกมากกว่า)', () => {
  const s = ps.calcSplit({ total: 500, payer: 'me', myShare: 350 });
  assert.equal(s.myShare, 350);
  assert.equal(s.partnerShare, 150);
  assert.equal(s.delta, 150); // partner owes me 150
});

test('Handles unequal split when partner pays the bill (แฟนจ่าย)', () => {
  const s = ps.calcSplit({ total: 500, payer: 'partner', myShare: 200 });
  assert.equal(s.myShare, 200);
  assert.equal(s.partnerShare, 300);
  assert.equal(s.delta, -200); // I owe partner 200
});

test('Computes net partner balance ignoring settled entries', () => {
  const bal = ps.computePartnerBalance([
    { split: { total: 500, payer: 'me', myShare: 250, partnerShare: 250, settled: false } }, // +250
    { split: { total: 500, payer: 'me', myShare: 350, partnerShare: 150, settled: false } }, // +150
    { split: { total: 400, payer: 'partner', myShare: 180, partnerShare: 220, settled: false } }, // -180
    { split: { total: 600, payer: 'me', myShare: 300, partnerShare: 300, settled: true } }, // ignored
    { amount: 80 } // normal solo tx
  ]);
  assert.equal(bal.net, 220);
  assert.equal(bal.unsettledCount, 3);
  assert.match(bal.label, /แฟนค้างเรา ฿220/);
});

test('Detects shared/split keywords from Thai slip memos and notifications', () => {
  assert.equal(ps.detectSplitHint('กินข้าวกับแฟน'), true);
  assert.equal(ps.detectSplitHint('หาร 2 ค่าไฟ'), true);
  assert.equal(ps.detectSplitHint('โอนเข้ากองกลาง'), true);
  assert.equal(ps.detectSplitHint('ข้าวเที่ยงร้านป้าดา'), false);
});

test('Subtracts 1-tap partner payback settlements accurately (partial and full)', () => {
  const partial = ps.computePartnerBalance([
    { split: { total: 500, payer: 'me', myShare: 250, partnerShare: 250, settled: false } },
    { type: 'settlement', amount: 0, splitSettlement: { amount: 100, settled: false } }
  ]);
  assert.equal(partial.net, 150);
  assert.match(partial.label, /แฟนค้างเรา ฿150/);

  const full = ps.computePartnerBalance([
    { split: { total: 500, payer: 'me', myShare: 250, partnerShare: 250, settled: false } },
    { type: 'settlement', amount: 0, splitSettlement: { amount: 250, settled: false } }
  ]);
  assert.equal(full.net, 0);
  assert.match(full.label, /เคลียร์ครบแล้ว/);
});

// Run with: npm test   (or: node --test tests/)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/calc.js');

const line = (qty, price, extra = {}) => ({ qty, price, discountPct: 0, taxIds: [], ...extra });

test('parseDecimal reads plain decimals and rejects junk', () => {
  assert.deepEqual(C.parseDecimal('12.50'), { v: 1250n, s: 2 });
  assert.deepEqual(C.parseDecimal('-3'), { v: -3n, s: 0 });
  assert.deepEqual(C.parseDecimal('.25'), { v: 25n, s: 2 });
  assert.deepEqual(C.parseDecimal(4.2), { v: 42n, s: 1 });
  assert.equal(C.parseDecimal(''), null);
  assert.equal(C.parseDecimal('abc'), null);
  assert.equal(C.parseDecimal('1,000'), null);
  assert.equal(C.parseDecimal(NaN), null);
  assert.deepEqual(C.parseDecimal('0.123456789'), { v: 12345679n, s: 8 });
});

test('divRound rounds half away from zero', () => {
  assert.equal(C.divRound(5n, 2n), 3n);
  assert.equal(C.divRound(-5n, 2n), -3n);
  assert.equal(C.divRound(4n, 3n), 1n);
  assert.equal(C.divRound(-4n, 3n), -1n);
});

test('no floating point drift: 3 × 0.10 is exactly 0.30', () => {
  assert.equal(C.lineGross('3', '0.1', 2), 30n);
  assert.equal(C.lineGross('1.005', '100', 2), 10050n);
  assert.equal(C.lineGross('1.5', '19.99', 2), 2999n); // 29.985 -> 29.99
});

test('currencies with 0 and 3 decimals', () => {
  assert.equal(C.minorDigits('JPY'), 0);
  assert.equal(C.minorDigits('KWD'), 3);
  assert.equal(C.minorDigits('EUR'), 2);
  assert.equal(C.minorDigits('NOT_A_CODE'), 2);
  const jpy = C.computeTotals({ currency: 'JPY', lines: [line('3', '333.5')] });
  assert.equal(jpy.total, 1001); // 1000.5 yen rounds to 1001
  const kwd = C.computeTotals({ currency: 'KWD', lines: [line('1', '1.2345')] });
  assert.equal(kwd.total, 1235); // 1.235 KWD
});

test('two separate taxes on top of the price (e.g. 5% + 7%)', () => {
  const r = C.computeTotals({
    currency: 'CAD',
    taxes: [{ id: 'a', name: 'GST', rate: '5' }, { id: 'b', name: 'PST', rate: '7' }],
    lines: [line('1', '100', { taxIds: ['a', 'b'] })],
  });
  assert.equal(r.net, 10000);
  assert.deepEqual(r.taxes.map((t) => t.amount), [500, 700]);
  assert.equal(r.total, 11200);
});

test('compound tax is charged on price plus the other taxes', () => {
  const r = C.computeTotals({
    currency: 'CAD',
    taxes: [{ id: 'a', name: 'Tax A', rate: '5' }, { id: 'b', name: 'Tax B', rate: '9.975', compound: true }],
    lines: [line('1', '100', { taxIds: ['a', 'b'] })],
  });
  // 105 × 9.975% = 10.47375 -> 10.47
  assert.deepEqual(r.taxes.map((t) => t.amount), [500, 1047]);
  assert.equal(r.taxes[1].base, 10500);
  assert.equal(r.total, 11547);
});

test('tax-inclusive prices: total stays what you typed', () => {
  const vat = [{ id: 'v', name: 'VAT', rate: '20' }];
  const r = C.computeTotals({ currency: 'GBP', taxMode: 'inclusive', taxes: vat, lines: [line('1', '120', { taxIds: ['v'] })] });
  assert.equal(r.total, 12000);
  assert.equal(r.taxTotal, 2000);
  assert.equal(r.net, 10000);
  const odd = C.computeTotals({ currency: 'GBP', taxMode: 'inclusive', taxes: vat, lines: [line('1', '9.99', { taxIds: ['v'] })] });
  // 9.99 / 1.2 = 8.325 net, VAT 1.665 -> 1.67, net shown as 8.32
  assert.equal(odd.total, 999);
  assert.equal(odd.taxTotal, 167);
  assert.equal(odd.net, 832);
});

test('rounding per document vs per line', () => {
  const doc = {
    currency: 'USD',
    taxes: [{ id: 't', name: 'Tax', rate: '15' }],
    lines: [line('1', '0.10', { taxIds: ['t'] }), line('1', '0.10', { taxIds: ['t'] }), line('1', '0.10', { taxIds: ['t'] })],
  };
  assert.equal(C.computeTotals({ ...doc, rounding: 'document' }).taxTotal, 5); // 0.045 -> 0.05
  assert.equal(C.computeTotals({ ...doc, rounding: 'line' }).taxTotal, 6); // 3 × 0.02
});

test('tax only applies to lines that are ticked', () => {
  const r = C.computeTotals({
    currency: 'USD',
    taxes: [{ id: 't', name: 'Sales tax', rate: '8.875' }],
    lines: [line('2', '50', { taxIds: ['t'] }), line('1', '40')],
  });
  assert.equal(r.taxes[0].base, 10000);
  assert.equal(r.taxTotal, 888); // 8.875 -> 8.88
  assert.equal(r.total, 14888);
});

test('line discounts and a percent document discount', () => {
  const r = C.computeTotals({
    currency: 'USD',
    taxes: [{ id: 't', name: 'Tax', rate: '10' }],
    lines: [line('1', '200', { discountPct: '10', taxIds: ['t'] }), line('1', '100', { taxIds: ['t'] })],
    docDiscount: { type: 'percent', value: '5' },
  });
  assert.equal(r.lines[0].net, 18000);
  assert.equal(r.subtotal, 28000);
  assert.equal(r.docDiscount, 1400);
  assert.equal(r.net, 26600);
  assert.equal(r.taxTotal, 2660);
  assert.equal(r.total, 29260);
});

test('a fixed document discount is split exactly across lines', () => {
  const r = C.computeTotals({
    currency: 'USD',
    lines: [line('1', '1'), line('1', '1'), line('1', '1')],
    docDiscount: { type: 'amount', value: '1' },
  });
  assert.deepEqual(r.lines.map((l) => l.docDiscount), [34, 33, 33]);
  assert.equal(r.total, 200);
  const capped = C.computeTotals({ currency: 'USD', lines: [line('1', '5')], docDiscount: { type: 'amount', value: '50' } });
  assert.equal(capped.docDiscount, 500);
  assert.equal(capped.total, 0);
});

test('allocate always adds up to the total', () => {
  for (let total = 0n; total < 200n; total += 7n) {
    const parts = C.allocate(total, [3n, 5n, 0n, 11n]);
    assert.equal(parts.reduce((a, b) => a + b, 0n), total);
    assert.equal(parts[2], 0n);
  }
});

test('credit lines, deposits and balance due', () => {
  const r = C.computeTotals({
    currency: 'EUR',
    lines: [line('10', '25'), line('-1', '25')],
    paid: '100',
  });
  assert.equal(r.total, 22500);
  assert.equal(r.paid, 10000);
  assert.equal(r.balance, 12500);
});

test('bad input never throws', () => {
  const r = C.computeTotals({ currency: '??', lines: [{ qty: 'x', price: null }], taxes: [{ id: 1, rate: 'oops' }], paid: '-5' });
  assert.equal(r.currency, 'USD');
  assert.equal(r.total, 0);
  assert.equal(r.paid, 0);
});

test('formatMoney matches the browser formatter', () => {
  const us = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(1234.5);
  assert.equal(C.formatMoney(123450, 'USD', 'en-US'), us);
  const de = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(-0.05);
  assert.equal(C.formatMoney(-5, 'EUR', 'de-DE'), de);
  const jp = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' }).format(1001);
  assert.equal(C.formatMoney(1001, 'JPY', 'ja-JP'), jp);
});

test('addDays handles month and year ends', () => {
  assert.equal(C.addDays('2026-12-15', 30), '2027-01-14');
  assert.equal(C.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(C.addDays('not a date', 3), '');
});

test('nextNumber continues the sequence', () => {
  assert.equal(C.nextNumber('INV-', []), 'INV-0001');
  assert.equal(C.nextNumber('INV-', ['INV-0007', 'INV-0003', 'Q-0099']), 'INV-0008');
  assert.equal(C.nextNumber('Q-', ['Q-99999']), 'Q-100000');
  assert.equal(C.nextNumber('INV-', ['INV-2026-01']), 'INV-0001');
});

test('normalizeAmount reads amounts the way owners type them', () => {
  const N = C.normalizeAmount;
  assert.equal(N('1,200'), '1200');
  assert.equal(N('$1,200.50'), '1200.50');
  assert.equal(N('CA$ 1,200'), '1200');
  assert.equal(N('1 200,50'), '1200.50');
  assert.equal(N('1.200,50'), '1200.50');
  assert.equal(N('12,5'), '12.5');
  assert.equal(N('1,000,000'), '1000000');
  assert.equal(N('12.345'), '12.345', 'a single dot is always the decimal point');
  assert.equal(N('-15'), '-15');
  assert.equal(N(''), '');
  assert.equal(N('   '), '');
  assert.equal(N('abc'), null);
  assert.equal(N('1,2,3'), null);
});

// Saving, backup and restore. Run with: npm test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/store.js');

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('guessCurrency picks the currency for the browser region', () => {
  assert.equal(S.guessCurrency('en-CA'), 'CAD');
  assert.equal(S.guessCurrency('fr-FR'), 'EUR');
  assert.equal(S.guessCurrency('en_IN'), 'INR');
  assert.equal(S.guessCurrency('sw-KE'), 'KES');
  assert.equal(S.guessCurrency('en'), 'USD');
});

test('a first visit starts with clean defaults', () => {
  const st = S.load(memory(), 'en-GB');
  assert.equal(st.documents.length, 0);
  assert.equal(st.settings.currency, 'GBP');
  assert.equal(st.settings.invoicePrefix, 'INV-');
});

test('save then load gives the same documents back', () => {
  const store = memory();
  const st = S.load(store, 'en-US');
  st.documents.push(S.sanitizeDoc({ id: 'a1', type: 'quote', number: 'Q-0001', lines: [{ qty: '2', price: '9.5' }] }));
  assert.equal(S.save(store, st), true);
  const back = S.load(store, 'en-US');
  assert.equal(back.documents[0].number, 'Q-0001');
  assert.equal(back.documents[0].lines[0].price, '9.5');
});

test('save reports failure instead of throwing when storage is full', () => {
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.equal(S.save(full, S.load(memory(), 'en')), false);
});

test('corrupt saved data does not break the app', () => {
  const store = memory();
  store.setItem(S.KEY, '{not json');
  assert.equal(S.load(store, 'en').documents.length, 0);
});

test('sanitizeDoc drops bad values and unsafe logos', () => {
  const d = S.sanitizeDoc({
    type: 'receipt', status: 'paid', currency: 'eur', issueDate: '15/12/2026',
    logo: 'javascript:alert(1)', lines: [{ qty: '1e9', price: 'free', taxIds: [1, null, 'x'] }],
    docDiscount: { type: 'bogus', value: '10' },
  });
  assert.equal(d.type, 'invoice');
  assert.equal(d.status, 'paid');
  assert.equal(d.currency, 'EUR');
  assert.equal(d.issueDate, '');
  assert.equal(d.logo, '');
  assert.equal(d.lines[0].qty, '');
  assert.equal(d.lines[0].price, '');
  assert.deepEqual(d.lines[0].taxIds, ['1', 'x']);
  assert.equal(d.docDiscount.type, 'percent');
  const q = S.sanitizeDoc({ type: 'quote', status: 'paid' });
  assert.equal(q.status, 'draft');
  const ok = S.sanitizeDoc({ logo: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.equal(ok.logo, 'data:image/png;base64,iVBORw0KGgo=');
});

test('backup round trip merges by id', () => {
  const st = S.load(memory(), 'en-US');
  st.documents = [S.sanitizeDoc({ id: 'a', number: 'INV-0001' }), S.sanitizeDoc({ id: 'b', number: 'INV-0002' })];
  const backup = S.exportJSON(st);
  const other = S.load(memory(), 'en-US');
  other.documents = [S.sanitizeDoc({ id: 'b', number: 'INV-0002-old' }), S.sanitizeDoc({ id: 'c', number: 'INV-0009' })];
  const res = S.importJSON(backup, other, 'en-US');
  assert.equal(res.added, 1);
  assert.equal(res.replaced, 1);
  assert.deepEqual(res.state.documents.map((d) => d.number).sort(), ['INV-0001', 'INV-0002', 'INV-0009']);
});

test('restoring something that is not a backup gives a clear message', () => {
  const st = S.load(memory(), 'en');
  assert.throws(() => S.importJSON('nope', st, 'en'), /not valid JSON/);
  assert.throws(() => S.importJSON('{"documents":[]}', st, 'en'), /not an Invoice & Quote Builder backup/);
});

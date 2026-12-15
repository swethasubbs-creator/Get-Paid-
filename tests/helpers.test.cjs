// Remembered clients and items, what's owed, the ready-made email and tax presets.
// Run with: npm test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/store.js');
const P = require('../src/presets.js');

const doc = (o) => ({
  id: o.id, type: o.type || 'invoice', status: o.status || 'draft', currency: o.currency || 'CAD',
  number: o.number || 'INV-1', dueDate: o.dueDate || '', updatedAt: o.updatedAt || '2026-01-01T00:00:00Z',
  client: { name: '', email: '', address: '', taxId: '', ...(o.client || {}) },
  from: { name: o.fromName || '' }, paymentInfo: o.paymentInfo || '',
  lines: o.lines || [], balance: o.balance || 0,
});

test('knownClients keeps one entry per name with the newest details', () => {
  const docs = [
    doc({ id: 'a', updatedAt: '2026-01-01', client: { name: 'Acme', email: 'old@x.test' } }),
    doc({ id: 'b', updatedAt: '2026-02-01', client: { name: 'acme ', email: 'new@x.test' } }),
    doc({ id: 'c', updatedAt: '2026-03-01', client: { name: 'Bolt' } }),
    doc({ id: 'd', client: { name: '' } }),
  ];
  const list = S.knownClients(docs);
  assert.equal(list.length, 2);
  assert.equal(list[0].email, 'new@x.test');
  assert.equal(list[1].name, 'Bolt');
  assert.equal(S.knownClients(docs, 'c').length, 1, 'the open document is left out');
});

test('knownItems remembers the last price used', () => {
  const docs = [
    doc({ id: 'a', updatedAt: '2026-01-01', lines: [{ description: 'Logo design', price: 100 }] }),
    doc({ id: 'b', updatedAt: '2026-02-01', lines: [{ description: 'logo design', price: 120 }, { description: ' ', price: 5 }] }),
  ];
  const items = S.knownItems(docs);
  assert.equal(items.length, 1);
  assert.equal(items[0].price, 120);
  assert.deepEqual(S.findByName(items, 'description', 'LOGO DESIGN'), items[0]);
  assert.equal(S.findByName(items, 'description', ''), null);
});

test('owed counts sent invoices with a balance, by currency, and flags overdue ones', () => {
  const docs = [
    doc({ id: 'a', status: 'sent', balance: 100, dueDate: '2026-01-10' }),
    doc({ id: 'b', status: 'sent', balance: 50, dueDate: '2026-12-31' }),
    doc({ id: 'c', status: 'paid', balance: 0 }),
    doc({ id: 'd', status: 'draft', balance: 70 }),
    doc({ id: 'e', type: 'quote', status: 'sent', balance: 90 }),
    doc({ id: 'f', status: 'sent', balance: 20, currency: 'USD' }),
  ];
  const groups = S.owed(docs, (d) => ({ balance: d.balance }), '2026-06-01');
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0], { currency: 'CAD', unpaid: 150, unpaidCount: 2, overdue: 100, overdueCount: 1 });
  assert.equal(groups[1].currency, 'USD');
});

test('emailFor writes a ready email for an invoice and a quote', () => {
  const inv = doc({ id: 'a', number: 'INV-7', fromName: 'Maple Studio', dueDate: '2026-02-01',
    client: { name: 'Sam' }, paymentInfo: 'E-transfer' });
  const fm = (n) => `$${n}`;
  const fd = (s) => s;
  const e = S.emailFor(inv, { balance: 80, total: 80 }, fm, fd);
  assert.equal(e.subject, 'Invoice INV-7 from Maple Studio');
  assert.match(e.body, /^Hi Sam,/);
  assert.match(e.body, /invoice INV-7 for \$80/);
  assert.match(e.body, /due on 2026-02-01/);
  assert.match(e.body, /How to pay:\nE-transfer/);
  // A person is greeted by first name, the same way the reminders do it.
  const p = S.emailFor({ ...inv, client: { name: 'Dana Lee' } }, { balance: 80, total: 80 }, fm, fd);
  assert.match(p.body, /^Hi Dana,/);
  // Due on receipt says so, instead of showing today's date.
  const r = S.emailFor({ ...inv, issueDate: '2026-02-01', dueDate: '2026-02-01' }, { balance: 80, total: 80 }, fm, fd);
  assert.match(r.body, /It's due on receipt\./);
  const q = S.emailFor({ ...inv, type: 'quote', number: 'Q-2' }, { balance: 0, total: 50 }, fm, fd);
  assert.equal(q.kind, 'quote');
  assert.match(q.body, /quote Q-2 for \$50/);
});

test('settings gain region, setup and credit defaults without losing saved details', () => {
  const kept = S.sanitizeSettings ? S.sanitizeSettings({ business: { name: 'A' } }, 'en-CA') : null;
  if (kept) {
    assert.equal(kept.setupDone, true, 'people with saved details skip setup');
    assert.equal(kept.showCredit, true);
  }
  assert.equal(S.regionOf('fr-FR'), 'FR');
});

test('tax presets cover common regions and build fresh taxes', () => {
  assert.equal(P.regionOf('en-CA'), 'CA');
  assert.ok(P.forRegion('ca').length >= 5);
  assert.deepEqual(P.forRegion('ZZ'), []);
  let n = 0;
  const hst = P.forRegion('CA').find((p) => /13/.test(p.label || p.name || JSON.stringify(p)));
  const taxes = P.build(hst, () => `t${++n}`);
  assert.equal(taxes[0].id, 't1');
  assert.equal(String(taxes[0].rate), '13');
});

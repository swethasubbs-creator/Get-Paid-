'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/reminders.js');

const inv = (over) => ({ type: 'invoice', status: 'sent', issueDate: '2026-11-01', dueDate: '2026-11-30', reminders: [], ...over });

test('days late counts whole days and handles month ends', () => {
  assert.equal(R.daysLate('2026-11-30', '2026-12-07'), 7);
  assert.equal(R.daysLate('2026-12-07', '2026-11-30'), -7);
  assert.equal(R.addDays('2026-02-26', 3), '2026-03-01');
});

test('nothing to chase for drafts, quotes, paid invoices or a zero balance', () => {
  assert.deepEqual(R.plan(inv({ status: 'draft' }), '2026-12-20', 100), []);
  assert.deepEqual(R.plan(inv({ type: 'quote' }), '2026-12-20', 100), []);
  assert.deepEqual(R.plan(inv({ status: 'paid' }), '2026-12-20', 100), []);
  assert.deepEqual(R.plan(inv(), '2026-12-20', 0), []);
});

test('only the latest missed reminder is due; earlier ones are marked passed', () => {
  const rows = R.plan(inv(), '2026-12-16', 100); // 16 days late
  const byId = Object.fromEntries(rows.map((r) => [r.id, r.state]));
  assert.deepEqual(byId, { before: 'passed', due: 'passed', late7: 'passed', late14: 'due', late30: 'upcoming' });
  assert.equal(R.next(inv(), '2026-12-16', 100).id, 'late14');
});

test('a sent reminder covers the earlier stages and the next waits for its day', () => {
  const doc = inv({ reminders: [{ stage: 'late7', date: '2026-12-07' }] });
  const rows = R.plan(doc, '2026-12-10', 100);
  assert.equal(rows.find((r) => r.id === 'late7').state, 'sent');
  assert.equal(rows.find((r) => r.id === 'late7').sentOn, '2026-12-07');
  assert.equal(R.next(doc, '2026-12-10', 100), null);
  assert.equal(R.next(doc, '2026-12-14', 100).id, 'late14');
});

test('due on receipt skips the "before" and "on the day" reminders; the first is a week late', () => {
  const doc = inv({ issueDate: '2026-11-30' });
  const rows = R.plan(doc, '2026-11-30', 100);
  assert.ok(!rows.some((r) => r.id === 'before'));
  assert.ok(!rows.some((r) => r.id === 'due'), 'no reminder on the day the invoice went out');
  assert.equal(R.next(doc, '2026-11-30', 100), null);
  assert.equal(R.next(doc, '2026-12-07', 100).id, 'late7');
});

test('short terms still get an "on the due date" reminder', () => {
  const doc = inv({ issueDate: '2026-11-27' });
  assert.equal(R.next(doc, '2026-11-30', 100).id, 'due');
});

test('the chase list puts the most overdue first, then the biggest', () => {
  const docs = [
    inv({ id: 'a', dueDate: '2026-12-01' }),
    inv({ id: 'b', dueDate: '2026-11-20' }),
    inv({ id: 'c', dueDate: '2026-12-01' }),
    inv({ id: 'd', status: 'paid' }),
  ];
  const bal = { a: 100, b: 50, c: 300, d: 999 };
  const list = R.chaseList(docs, (d) => ({ balance: bal[d.id] }), '2026-12-10');
  assert.deepEqual(list.map((x) => x.doc.id), ['b', 'c', 'a']);
});

test('wording goes from friendly to firm without threats', () => {
  const ctx = { number: 'INV-0007', amount: '$85.00', dueDate: 'Nov 30, 2026', client: 'Priya Shah', business: 'Maple Bakery', paymentInfo: 'E-transfer' };
  const friendly = R.draft({ ...ctx, tone: 'friendly', late: -3 });
  const firm = R.draft({ ...ctx, tone: 'firm', late: 14 });
  const final = R.draft({ ...ctx, tone: 'final', late: 30 });
  for (const m of [friendly, firm, final]) {
    assert.match(m.subject, /INV-0007/);
    assert.match(m.body, /\$85\.00/);
    assert.match(m.body, /^Hi Priya,/);
    assert.match(m.body, /E-transfer/);
    assert.match(m.body, /Maple Bakery/);
    assert.doesNotMatch(m.body, /lawyer|court|collections agency|legal action/i);
  }
  assert.notEqual(friendly.body, firm.body);
  assert.match(final.subject, /Final reminder/);
});

test('a company name is used whole in the greeting', () => {
  assert.equal(R.firstName('Riverside Cafe Ltd'), 'Riverside Cafe Ltd');
  assert.equal(R.firstName('Priya Shah'), 'Priya');
  assert.equal(R.firstName(''), '');
  // Found when testing as an owner: a business without Ltd or Inc was greeted by its first word.
  assert.equal(R.firstName('Riverside Cafe'), 'Riverside Cafe');
  assert.equal(R.firstName('Maple Street Bakery'), 'Maple Street Bakery');
  assert.equal(R.firstName('Smith & Sons'), 'Smith & Sons');
  assert.equal(R.firstName('Dr. Ana Ruiz'), 'Dr. Ana Ruiz');
  assert.equal(R.firstName('Dana Lee'), 'Dana');
  assert.equal(R.firstName('  Dana   Lee '), 'Dana');
});

test('the AI never sees names, amounts or payment details, and they come back after', () => {
  const ctx = { tone: 'firm', number: 'INV-0007', amount: '$85.00', dueDate: 'Nov 30, 2026', late: 14, client: 'Priya Shah', business: 'Maple Bakery', paymentInfo: 'E-transfer to pay@maple.example' };
  const { system, prompt } = R.aiPrompt(ctx, 'They usually pay late');
  const sent = system + prompt;
  for (const secret of ['Priya', 'Maple Bakery', '$85.00', 'INV-0007', 'pay@maple.example']) {
    assert.ok(!sent.includes(secret), `the AI request must not include ${secret}`);
  }
  const back = R.fromAI('Subject: About [INVOICE]\n\nHi [CLIENT],\n[AMOUNT] is now two weeks late.\n[HOW TO PAY]\n\n[BUSINESS]', ctx);
  assert.equal(back.subject, 'About INV-0007');
  assert.match(back.body, /Hi Priya,/);
  assert.match(back.body, /\$85\.00 is now two weeks late/);
  assert.match(back.body, /pay@maple\.example/);
  assert.match(back.body, /Maple Bakery$/);
});

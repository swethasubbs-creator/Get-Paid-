// Drives the real page in a simulated browser (jsdom).
// Needs `npm install` first; skipped when jsdom isn't installed.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let JSDOM = null;
try { ({ JSDOM } = require('jsdom')); } catch (_) { /* optional */ }
const SKIP = !JSDOM && 'run npm install to enable';

const ROOT = path.join(__dirname, '..');
// Kept from the Invoice & Quote Builder days so saved data still loads.
const KEY = 'sbk.invoice-quote-builder.v1';

function memoryStorage(initial) {
  const m = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

function isoDay(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function openPage(saved) {
  const local = memoryStorage(saved ? { [KEY]: typeof saved === 'string' ? saved : JSON.stringify(saved) } : null);
  const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(w) {
      Object.defineProperty(w, 'localStorage', { value: local });
      Object.defineProperty(w, 'sessionStorage', { value: memoryStorage() });
      w.confirm = () => true;
      w.print = () => { w.printed = true; };
      w.fetch = () => { throw new Error('the page must not make network requests in tests'); };
    },
  });
  await new Promise((resolve) => dom.window.addEventListener('load', resolve));
  const w = dom.window;
  const $ = (s, el = w.document) => el.querySelector(s);
  const $$ = (s, el = w.document) => Array.from(el.querySelectorAll(s));
  const set = (el, value) => {
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = value === undefined ? true : value;
    else el.value = value;
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  // Text of an element with a space between each piece, like a screen shows it.
  const text = (el) => {
    const parts = [];
    const walk = w.document.createTreeWalker(el, w.NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) parts.push(walk.currentNode.nodeValue);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  };
  const stored = () => { w.dispatchEvent(new w.Event('pagehide')); return JSON.parse(local.getItem(KEY)); };
  return { w, $, $$, set, text, local, stored };
}

/** Saved data for a business that already set up, with the given documents. */
function savedWith(documents, settings) {
  return {
    version: 1,
    settings: {
      business: { name: 'Maple Bakery', email: 'hello@maple.example' },
      currency: 'CAD', locale: 'en-CA', region: 'CA', termsDays: '0', setupDone: true, showCredit: true, taxes: [],
      ...settings,
    },
    documents,
    currentId: documents[0] ? documents[0].id : '',
  };
}

function sentInvoice(over) {
  return {
    id: 'inv1', type: 'invoice', status: 'sent', number: 'INV-0001', currency: 'CAD', locale: 'en-CA',
    issueDate: isoDay(-40), dueDate: isoDay(-10),
    from: { name: 'Maple Bakery' }, client: { name: 'Riverside Cafe', email: 'owner@riverside.example' },
    taxes: [], lines: [{ id: 'l1', description: 'Sourdough loaves', qty: '10', price: '8.50', taxIds: [] }],
    paid: '', paymentInfo: 'E-transfer to the email above',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

test('first visit asks for business details once, then starts an invoice due on receipt', { skip: SKIP }, async () => {
  const { $, set, text, stored } = await openPage();
  assert.equal($('#setup').hidden, false, 'set-up shows on the first visit');
  assert.equal($('#editor').hidden, true);

  $('#setupSave').click();
  assert.match($('#setupError').textContent, /business name/, 'the name is the one thing it needs');

  set($('#setupName'), 'Maple Bakery');
  set($('#setupRegion'), 'CA');
  assert.equal($('#setupCurrency').value, 'CAD', 'choosing Canada picks Canadian dollars');
  set($('#setupPay'), 'E-transfer to hello@maple.example');
  $('#setupSave').click();

  assert.equal($('#setup').hidden, true);
  assert.equal($('#editor').hidden, false);
  assert.equal($('#currency').value, 'CAD');
  const paper = text($('#paper'));
  assert.match(paper, /Maple Bakery/);
  assert.match(paper, /Due On receipt/, 'the default terms are due on receipt');
  assert.match(paper, /How to pay E-transfer/);
  const s = stored();
  assert.equal(s.settings.setupDone, true);
  assert.equal(s.documents[0].dueDate, s.documents[0].issueDate);
});

test('make an invoice with two taxes and a deposit, then print', { skip: SKIP }, async () => {
  const { w, $, $$, set, text } = await openPage(savedWith([]));
  assert.equal($('#setup').hidden, true, 'no set-up screen once it is done');
  set($('#clientName'), 'Riverside Cafe');

  $('[data-action="add-tax"]').click();
  $('[data-action="add-tax"]').click();
  const [gst, pst] = $$('.app-tax-row');
  set($('[data-tax-field="name"]', gst), 'GST');
  set($('[data-tax-field="rate"]', gst), '5');
  set($('[data-tax-field="name"]', pst), 'PST');
  set($('[data-tax-field="rate"]', pst), '7');

  let line = $('.app-line');
  set($('[data-line-field="description"]', line), 'Sourdough loaves');
  set($('[data-line-field="qty"]', line), '10');
  set($('[data-line-field="price"]', line), '8.50');
  $('[data-action="add-line"]').click();
  line = $$('.app-line')[1];
  set($('[data-line-field="description"]', line), 'Delivery');
  set($('[data-line-field="price"]', line), '15');
  set($$('[data-line-tax]', line)[1], false); // no PST on delivery
  set($('#paid'), '50');

  const paper = text($('#paper'));
  assert.match(paper, /Subtotal \$100\.00/);
  assert.match(paper, /GST 5% \$5\.00/);
  assert.match(paper, /PST 7% \$5\.95/);
  assert.match(paper, /Total \$110\.95/);
  assert.match(paper, /Balance due \$60\.95/);

  $('[data-action="print"]').click();
  assert.equal(w.printed, true);
});

test('one tap adds a common tax for the business region', { skip: SKIP }, async () => {
  const { $, $$, set, text } = await openPage(savedWith([], { region: 'CA' }));
  const presetBtn = $$('#taxPick [data-preset]').find((b) => /13%/.test(b.textContent));
  assert.ok(presetBtn, 'a 13% HST rate is offered for Canada');
  presetBtn.click();
  set($('[data-line-field="description"]'), 'Cake');
  set($('[data-line-field="price"]'), '100');
  assert.match(text($('#paper')), /13% \$13\.00/);
  assert.match(text($('#taxPick')), /13%/);
});

test('send: a ready email, a mail link, and mark as sent puts it in what you are owed', { skip: SKIP }, async () => {
  const { $, set, text, stored } = await openPage(savedWith([]));
  set($('#clientName'), 'Riverside Cafe');
  set($('#clientEmail'), 'owner@riverside.example');
  set($('[data-line-field="description"]'), 'Catering');
  set($('[data-line-field="price"]'), '200');

  $('#sendBtn').click();
  assert.equal($('#sendPanel').hidden, false);
  assert.equal($('#emailSubject').value, 'Invoice INV-0001 from Maple Bakery');
  assert.match($('#emailBody').value, /\$200\.00/);
  assert.match($('#mailtoLink').getAttribute('href'), /^mailto:owner@riverside\.example\?subject=Invoice%20INV-0001/);

  $('#markSentBtn').click();
  assert.equal($('#sendPanel').hidden, true);
  assert.equal(stored().documents[0].status, 'sent');
  assert.match(text($('#owedTotals')), /\$200\.00 unpaid on 1 invoice/);
  assert.match(text($('#chaseList')), /INV-0001 Riverside Cafe \$200\.00 due today/);
});

test('reminders: the late invoice shows first, the right reminder is ready, and paid clears it', { skip: SKIP }, async () => {
  const { $, $$, text, stored } = await openPage(savedWith([sentInvoice()]));
  assert.match(text($('#owedTotals')), /\$85\.00 unpaid.*\$85\.00 overdue/);
  assert.match(text($('#chaseList')), /10 days late/);

  assert.equal($('#reminders').hidden, false);
  assert.equal($$('#remList .app-rem--due').length, 1, 'only one reminder is due at a time');
  assert.match(text($('#remList .app-rem--due')), /1 week late/);

  $('#chaseList [data-chase]').click();
  assert.equal($('#sendPanel').hidden, false);
  assert.match($('#sendTitle').textContent, /1 week late/);
  assert.match($('#emailSubject').value, /INV-0001/);
  assert.match($('#emailBody').value, /\$85\.00/);
  assert.doesNotMatch($('#emailBody').value, /\bfee|interest|legal/i, 'a polite nudge makes no threats');
  assert.equal($('#aiRow').hidden, true, 'no AI button unless the owner turned AI on');

  $('#markSentBtn').click();
  assert.deepEqual(stored().documents[0].reminders.map((r) => r.stage), ['late7']);
  assert.equal($$('#remList .app-rem--due').length, 0, 'the next reminder waits for its day');

  $('#chaseList [data-paid]').click();
  const doc = stored().documents[0];
  assert.equal(doc.status, 'paid');
  assert.ok(doc.paidDate);
  assert.match(text($('#owedTotals')), /Nothing owed right now/);
  assert.match(text($('#paper')), /Paid/);
});

test('remembers clients and items from past invoices', { skip: SKIP }, async () => {
  const { $, $$, set } = await openPage(savedWith([sentInvoice({ status: 'paid' })]));
  $('[data-action="new-invoice"]').click();
  assert.ok($$('#clientList option').some((o) => o.value === 'Riverside Cafe'));
  set($('#clientName'), 'riverside cafe');
  assert.equal($('#clientEmail').value, 'owner@riverside.example', 'a known client fills in their email');
  set($('[data-line-field="description"]'), 'Sourdough loaves');
  assert.equal($('[data-line-field="price"]').value, '8.50', 'a known item fills in its last price');
});

test('turn an accepted quote into an invoice', { skip: SKIP }, async () => {
  const { $, set, text } = await openPage(savedWith([]));
  $('[data-action="new-quote"]').click();
  set($('#clientName'), 'Hilltop Gym');
  set($('[data-line-field="description"]'), 'Protein bars');
  set($('[data-line-field="price"]'), '40');
  assert.match(text($('#paper')), /Q-0001/);
  $('#convertBtn').click();
  assert.match(text($('#paper')), /Reference Q-0001/);
  assert.match(text($('#docList')), /Quote Q-0001 Accepted Hilltop Gym/);
});

test('text typed by the owner is shown as text, never as page code', { skip: SKIP }, async () => {
  const { w, $, set } = await openPage(savedWith([]));
  set($('#clientName'), '<img src=x onerror="window.hacked=1">');
  assert.equal(w.hacked, undefined);
  assert.equal($('#paper img'), null);
});

test('the "Made with" line can be switched off', { skip: SKIP }, async () => {
  const { $, set, text } = await openPage(savedWith([]));
  assert.match(text($('#paper')), /Made with Get Paid/);
  set($('#creditToggle'), false);
  assert.doesNotMatch(text($('#paper')), /Made with/);
  assert.doesNotMatch(text($('#paper')), /\bnull\b|undefined/, 'no stray words when a part is left out');
});

test('data saved by the old Invoice & Quote Builder still loads, with no set-up screen', { skip: SKIP }, async () => {
  const old = savedWith([sentInvoice({ status: 'draft' })]);
  delete old.settings.setupDone;
  delete old.settings.showCredit;
  const { $, text } = await openPage(old);
  assert.equal($('#setup').hidden, true);
  assert.match(text($('#docList')), /Invoice INV-0001/);
  assert.match(text($('#paper')), /Riverside Cafe/);
});

test('work is saved and comes back after a reload', { skip: SKIP }, async () => {
  const first = await openPage(savedWith([]));
  first.set(first.$('#clientName'), 'Corner Shop');
  const second = await openPage(first.stored());
  assert.equal(second.$('#clientName').value, 'Corner Shop');
});

// ------------------------------------------------------------ owner journeys
// Written as a plumber, Rivera Plumbing, would use the tool on a busy day.

test('plumber: prices typed with commas and dollar signs are read the way they were meant', { skip: SKIP }, async () => {
  const { w, $, set, text, stored } = await openPage(savedWith([], { business: { name: 'Rivera Plumbing' } }));
  set($('#clientName'), 'Dana Lee');
  set($('[data-line-field="description"]'), 'Water heater install');
  const price = $('[data-line-field="price"]');
  assert.equal(price.type, 'text', 'a plain text box, so a comma is never dropped');
  assert.equal(price.getAttribute('inputmode'), 'decimal', 'phones still show the number keypad');
  set(price, '1,200');
  assert.match(text($('#paper')), /Total \$1,200\.00/);
  assert.equal(stored().documents[0].lines[0].price, '1200');

  price.dispatchEvent(new w.FocusEvent('focusout', { bubbles: true }));
  assert.equal(price.value, '1200', 'leaving the box shows the number as it was read');

  $('[data-action="add-line"]').click();
  const parts = w.document.querySelectorAll('.app-line')[1];
  set(parts.querySelector('[data-line-field="description"]'), 'Fittings');
  set(parts.querySelector('[data-line-field="price"]'), '$45.50');
  set($('#paid'), '500');
  const paper = text($('#paper'));
  assert.match(paper, /Total \$1,245\.50/);
  assert.match(paper, /Balance due \$745\.50/);
});

test('plumber: an amount that is not a number is flagged, not silently counted', { skip: SKIP }, async () => {
  const { $, set, text } = await openPage(savedWith([]));
  set($('[data-line-field="description"]'), 'Drain cleaning');
  const qty = $('[data-line-field="qty"]');
  set(qty, 'two');
  assert.equal(qty.getAttribute('aria-invalid'), 'true');
  set(qty, '2');
  assert.equal(qty.hasAttribute('aria-invalid'), false);
  set($('[data-line-field="price"]'), '95');
  assert.match(text($('#paper')), /Total \$190\.00/);
});

test('plumber: the invoice email greets the client by first name and says due on receipt', { skip: SKIP }, async () => {
  const { $, set } = await openPage(savedWith([], { business: { name: 'Rivera Plumbing' } }));
  set($('#clientName'), 'Dana Lee');
  set($('#clientEmail'), 'dana@example.com');
  set($('[data-line-field="description"]'), 'Replace kitchen faucet');
  set($('[data-line-field="price"]'), '280');
  $('#sendBtn').click();
  const body = $('#emailBody').value;
  assert.match(body, /^Hi Dana,/);
  assert.match(body, /due on receipt/i);
});

test('cafe client: a business name is never cut down to its first word', { skip: SKIP }, async () => {
  const { $, set } = await openPage(savedWith([]));
  set($('#clientName'), 'Riverside Cafe');
  set($('[data-line-field="price"]'), '50');
  $('#sendBtn').click();
  assert.match($('#emailBody').value, /^Hi Riverside Cafe,/);
});

test('an owner with many invoices can find one by number', { skip: SKIP }, async () => {
  const saved = savedWith([sentInvoice(), sentInvoice({ id: 'inv2', number: 'INV-0002', status: 'paid' })]);
  const { $, text } = await openPage(saved);
  assert.match(text($('#docList')), /INV-0001/);
  assert.match(text($('#docList')), /INV-0002/);
  // Search narrows the list for an owner with many invoices.
  const search = $('#docSearch');
  search.value = '0002';
  search.dispatchEvent(new search.ownerDocument.defaultView.Event('input', { bubbles: true }));
  assert.doesNotMatch(text($('#docList')), /INV-0001/);
  assert.match(text($('#docList')), /INV-0002/);
});

test('bakery: charging tax with no tax number shows a tip, and it goes once the number is added', { skip: SKIP }, async () => {
  const { $, $$, set, text } = await openPage(savedWith([], { region: 'CA' }));
  assert.equal($('#taxIdTip'), null, 'no tip before any tax is charged');
  $$('#taxPick [data-preset]').find((b) => /13%/.test(b.textContent)).click();
  assert.ok($('#taxIdTip'), 'the tip shows once tax is charged');
  assert.doesNotMatch(text($('#taxPick')), /null/);
  $('#taxIdTip [data-action="open-setup"]').click();
  assert.equal($('#setup').hidden, false, 'the tip opens business details');
  set($('#setupTaxId'), '123456789 RT0001');
  $('#setupSave').click();
  assert.equal($('#setup').hidden, true, 'business details close after saving');
  assert.equal($('#taxIdTip'), null, 'the tip goes once the number is saved');
  assert.match(text($('#paper')), /123456789 RT0001/);
});

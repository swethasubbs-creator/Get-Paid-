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
const KEY = 'sbk.invoice-quote-builder.v1';

function memoryStorage(initial) {
  const m = new Map(Object.entries(initial || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

async function openPage(saved) {
  const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(w) {
      Object.defineProperty(w, 'localStorage', { value: memoryStorage(saved ? { [KEY]: saved } : null) });
      w.confirm = () => true;
      w.print = () => { w.printed = true; };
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
  return { w, $, $$, set, text };
}

test('make an invoice with two taxes, a deposit and a PDF print', { skip: SKIP }, async () => {
  const { w, $, $$, set, text } = await openPage();
  set($('#fromName'), 'Maple Bakery');
  set($('#clientName'), 'Riverside Cafe');
  set($('#currency'), 'CAD');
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

  const totals = text($('.paper-totals'));
  assert.match(totals, /Subtotal CA\$100\.00/);
  assert.match(totals, /GST 5% CA\$5\.00/);
  assert.match(totals, /PST 7% CA\$5\.95/);
  assert.match(totals, /Total CA\$110\.95/);
  assert.match(totals, /Balance due CA\$60\.95/);

  $('[data-action="print"]').click();
  assert.equal(w.printed, true);

  const saved = JSON.parse(w.localStorage.getItem(KEY));
  assert.equal(saved.settings.business.name, 'Maple Bakery');
  assert.deepEqual(saved.settings.taxes.map((t) => t.name), ['GST', 'PST']);
});

test('turn a quote into an invoice', { skip: SKIP }, async () => {
  const { $, $$, set, text } = await openPage();
  $('[data-action="new-quote"]').click();
  assert.equal($('#number').value, 'Q-0001');
  assert.equal($('#convertBtn').hidden, false);
  set($('#clientName'), 'Hilltop Gym');
  set($('.app-line [data-line-field="price"]'), '200');
  $('[data-action="convert"]').click();
  assert.equal($('#editor-title').textContent, 'Edit invoice');
  assert.equal($('#reference').value, 'Q-0001');
  const list = $$('#docList button').map(text);
  assert.ok(list.some((x) => x.startsWith('Quote Q-0001 Accepted Hilltop Gym')));
  assert.ok(list.some((x) => /^Invoice INV-\d{4} Draft Hilltop Gym/.test(x)));
});

test('text typed by the user is never run as HTML', { skip: SKIP }, async () => {
  const { $, set } = await openPage();
  set($('#clientName'), '<img src=x onerror="window.hacked=1">');
  assert.equal($('#paper img[src="x"]'), null);
  assert.match($('#paper').textContent, /<img src=x/);
});

test('work is still there after a reload', { skip: SKIP }, async () => {
  const first = await openPage();
  first.set(first.$('#clientName'), 'Northwind Studio');
  first.w.dispatchEvent(new first.w.Event('pagehide'));
  const saved = first.w.localStorage.getItem(KEY);
  const second = await openPage(saved);
  assert.equal(second.$('#clientName').value, 'Northwind Studio');
});

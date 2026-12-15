/*
 * Invoice & Quote Builder — the page.
 * Part of Small Business Kit. MIT License.
 */
(function () {
  'use strict';

  const C = window.InvoiceCalc;
  const S = window.InvoiceStore;
  const UI_LOCALE = navigator.language || 'en-US';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  let state = S.load(window.localStorage, UI_LOCALE);
  let doc = null; // the document being edited
  const totalsCache = new Map();

  // ---------------------------------------------------------------- helpers

  /** Build an element. Text is always set as text, never parsed as HTML. */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    });
    kids.flat(Infinity).forEach((c) => {
      if (c === null || c === undefined || c === false || c === '') return;
      el.append(c instanceof Node ? c : String(c));
    });
    return el;
  }

  function today() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  function setPath(obj, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    const target = keys.reduce((o, k) => (o[k] = o[k] || {}), obj);
    target[last] = value;
  }

  let toastTimer = null;
  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  const money = (minor, d = doc) => C.formatMoney(minor, d.currency, d.locale || undefined);

  function fmtDate(iso, d = doc) {
    if (!iso) return '';
    const [y, m, day] = iso.split('-').map(Number);
    try {
      return new Intl.DateTimeFormat(d.locale || undefined, { dateStyle: 'medium', timeZone: 'UTC' })
        .format(new Date(Date.UTC(y, m - 1, day)));
    } catch (_) {
      return iso;
    }
  }

  const STATUS_LABEL = {
    draft: 'Draft', sent: 'Sent', paid: 'Paid', void: 'Void', accepted: 'Accepted', declined: 'Declined', overdue: 'Overdue',
  };

  function totalsFor(d) {
    const hit = totalsCache.get(d.id);
    if (hit && hit.updatedAt === d.updatedAt) return hit.totals;
    const totals = C.computeTotals(d);
    totalsCache.set(d.id, { updatedAt: d.updatedAt, totals });
    return totals;
  }

  function displayStatus(d) {
    if (d.type === 'invoice' && d.status === 'sent' && d.dueDate && d.dueDate < today() && totalsFor(d).balance > 0) {
      return 'overdue';
    }
    return d.status;
  }

  // ---------------------------------------------------------------- saving

  let saveTimer = null;
  let warnedFull = false;
  function persistSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, 250);
  }
  function persistNow() {
    clearTimeout(saveTimer);
    state.currentId = doc ? doc.id : '';
    const ok = S.save(window.localStorage, state);
    if (!ok && !warnedFull) {
      warnedFull = true;
      toast('This browser could not save. Its storage may be full: download a backup, then remove old documents or the logo.');
    }
    if (ok) warnedFull = false;
  }
  function touch() {
    doc.updatedAt = new Date().toISOString();
    persistSoon();
  }

  // ---------------------------------------------------------------- documents

  function blankLine() {
    return { id: S.newId(), description: '', qty: '1', price: '', discountPct: '', taxIds: doc ? doc.taxes.map((t) => t.id) : [] };
  }

  function numberFor(type) {
    const prefix = type === 'quote' ? state.settings.quotePrefix : state.settings.invoicePrefix;
    return C.nextNumber(prefix, state.documents.filter((d) => d.type === type).map((d) => d.number));
  }

  function newDoc(type) {
    const s = state.settings;
    const issue = today();
    const taxes = s.taxes.map((t) => ({ ...t }));
    return S.sanitizeDoc({
      id: S.newId(),
      type,
      status: 'draft',
      number: numberFor(type),
      issueDate: issue,
      dueDate: C.addDays(issue, type === 'quote' ? s.quoteValidDays : s.termsDays),
      currency: s.currency,
      locale: s.locale,
      from: { ...s.business },
      logo: s.logo,
      client: {},
      taxes,
      taxMode: s.taxMode,
      rounding: s.rounding,
      lines: [{ id: S.newId(), qty: '1', price: '', description: '', discountPct: '', taxIds: taxes.map((t) => t.id) }],
      docDiscount: { type: 'percent', value: '' },
      paid: '',
      notes: s.notes,
      terms: s.terms,
      paymentInfo: s.paymentInfo,
    });
  }

  function createDoc(type) {
    const d = newDoc(type);
    state.documents.unshift(d);
    openDoc(d.id);
    persistNow();
    $('#clientName').focus();
  }

  function openDoc(id) {
    doc = state.documents.find((d) => d.id === id) || state.documents[0] || null;
    if (!doc) {
      const d = newDoc('invoice');
      state.documents.unshift(d);
      doc = d;
    }
    state.currentId = doc.id;
    fillForm();
    renderTaxes();
    renderLines();
    renderAll();
  }

  function copyOf(source, type) {
    const s = state.settings;
    const issue = today();
    const copy = S.sanitizeDoc(JSON.parse(JSON.stringify(source)));
    copy.id = S.newId();
    copy.type = type;
    copy.status = 'draft';
    copy.number = numberFor(type);
    copy.issueDate = issue;
    copy.dueDate = C.addDays(issue, type === 'quote' ? s.quoteValidDays : s.termsDays);
    copy.paid = '';
    copy.convertedFrom = '';
    copy.lines.forEach((l) => { l.id = S.newId(); });
    copy.createdAt = copy.updatedAt = new Date().toISOString();
    return copy;
  }

  function duplicateDoc() {
    const copy = copyOf(doc, doc.type);
    state.documents.unshift(copy);
    openDoc(copy.id);
    persistNow();
    toast(`Made a copy: ${copy.number}`);
  }

  function convertQuote() {
    if (doc.type !== 'quote') return;
    const quote = doc;
    const inv = copyOf(quote, 'invoice');
    inv.convertedFrom = quote.id;
    inv.reference = inv.reference || quote.number;
    quote.status = 'accepted';
    quote.updatedAt = new Date().toISOString();
    state.documents.unshift(inv);
    openDoc(inv.id);
    persistNow();
    toast(`Invoice ${inv.number} made from quote ${quote.number}`);
  }

  function deleteDoc() {
    const label = doc.number || (doc.type === 'quote' ? 'this quote' : 'this invoice');
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Delete ${label}? This can't be undone. You can download a backup first.`)) return;
    state.documents = state.documents.filter((d) => d.id !== doc.id);
    totalsCache.delete(doc.id);
    openDoc(state.documents[0] ? state.documents[0].id : '');
    persistNow();
    toast(`Deleted ${label}`);
  }

  function changeType(type) {
    if (type === doc.type) return;
    const oldPrefix = doc.type === 'quote' ? state.settings.quotePrefix : state.settings.invoicePrefix;
    doc.type = type;
    const allowed = type === 'quote' ? S.QUOTE_STATUS : S.INVOICE_STATUS;
    if (!allowed.includes(doc.status)) doc.status = 'draft';
    if (!doc.number || (oldPrefix && doc.number.startsWith(oldPrefix))) doc.number = numberFor(type);
    fillForm();
  }

  // ---------------------------------------------------------------- the form

  function fillStatusOptions() {
    const sel = $('#status');
    const list = doc.type === 'quote' ? S.QUOTE_STATUS : S.INVOICE_STATUS;
    sel.replaceChildren(...list.map((s) => h('option', { value: s, text: STATUS_LABEL[s] })));
    sel.value = doc.status;
  }

  function fillForm() {
    $$('#editor [data-field]').forEach((el) => {
      const value = getPath(doc, el.dataset.field);
      if (el.type === 'radio') el.checked = el.value === value;
      else if (el.type === 'checkbox') el.checked = !!value;
      else if (el.tagName === 'SELECT') {
        if (el.id === 'currency') ensureCurrencyOption(value);
        el.value = value == null ? '' : value;
      } else el.value = value == null ? '' : value;
    });
    fillStatusOptions();
    const quote = doc.type === 'quote';
    $('#numberLabel').textContent = quote ? 'Quote number' : 'Invoice number';
    $('#dueLabel').textContent = quote ? 'Valid until' : 'Due date';
    $('#editor-title').textContent = quote ? 'Edit quote' : 'Edit invoice';
    $('#convertBtn').hidden = !quote;
    $('#fromSummary').textContent = doc.from.name ? doc.from.name : 'Add your name, address and logo';
    if (!doc.from.name) $('#fromCard').open = true;
    fillLogo();
  }

  function fillLogo() {
    const thumb = $('#logoThumb');
    thumb.hidden = !doc.logo;
    if (doc.logo) thumb.src = doc.logo; else thumb.removeAttribute('src');
    $('#removeLogo').hidden = !doc.logo;
  }

  // Fields that are also remembered as defaults for the next document.
  function rememberDefault(field, value) {
    const s = state.settings;
    if (field.startsWith('from.')) s.business[field.slice(5)] = value;
    else if (['currency', 'locale', 'taxMode', 'rounding', 'paymentInfo'].includes(field)) s[field] = value;
  }

  function onFieldInput(el) {
    if (el.type === 'radio' && !el.checked) return;
    const field = el.dataset.field;
    const value = el.value;
    if (field === 'type') {
      changeType(value);
    } else {
      setPath(doc, field, value);
      rememberDefault(field, value);
    }
    if (field === 'from.name') $('#fromSummary').textContent = value || 'Add your name, address and logo';
    if (field === 'issueDate' && !doc.dueDate) {
      doc.dueDate = C.addDays(value, doc.type === 'quote' ? state.settings.quoteValidDays : state.settings.termsDays);
      $('#dueDate').value = doc.dueDate;
    }
    touch();
    renderAll();
  }

  // ---------------------------------------------------------------- items

  function lineRow(line, index) {
    const n = index + 1;
    const fid = (name) => `${name}-${line.id}`;
    const input = (name, label, attrs) => h('div', { class: `kit-field app-line-${name}` },
      h('label', { for: fid(name), text: label }),
      h('input', { id: fid(name), class: 'kit-input', 'data-line': line.id, 'data-line-field': name === 'disc' ? 'discountPct' : name, value: line[name === 'disc' ? 'discountPct' : name], ...attrs }));

    const taxBox = doc.taxes.length
      ? doc.taxes.map((t) => h('label', { class: 'kit-check' },
        h('input', { type: 'checkbox', 'data-line': line.id, 'data-line-tax': t.id, checked: line.taxIds.includes(t.id) }),
        `${t.name || 'Tax'} ${t.rate || 0}%`))
      : h('span', { class: 'kit-hint', text: 'No tax set up. Add one below if you charge tax.' });

    return h('div', { class: 'app-line', role: 'group', 'aria-label': `Item ${n}` },
      h('div', { class: 'kit-field app-line-desc' },
        h('label', { for: fid('description'), text: `Item ${n} description` }),
        h('textarea', { id: fid('description'), class: 'kit-textarea', rows: 1, 'data-line': line.id, 'data-line-field': 'description', value: line.description, placeholder: 'What you sold or did' })),
      input('qty', 'Quantity', { type: 'number', step: 'any', inputmode: 'decimal' }),
      input('price', 'Unit price', { type: 'number', step: 'any', inputmode: 'decimal' }),
      input('disc', 'Discount %', { type: 'number', step: 'any', min: 0, max: 100, inputmode: 'decimal' }),
      h('output', { class: 'app-line-amount', id: `amount-${line.id}`, 'aria-label': `Item ${n} amount` }),
      h('div', { class: 'app-line-tax' }, taxBox),
      h('button', { type: 'button', class: 'kit-btn kit-btn--sm kit-btn--ghost kit-btn--danger app-line-remove', 'data-remove-line': line.id, 'aria-label': `Remove item ${n}`, text: 'Remove' }));
  }

  function renderLines() {
    $('#lines').replaceChildren(...doc.lines.map(lineRow));
  }

  function addLine() {
    const line = blankLine();
    doc.lines.push(line);
    renderLines();
    touch();
    renderAll();
    $(`#description-${line.id}`).focus();
  }

  function removeLine(id) {
    const i = doc.lines.findIndex((l) => l.id === id);
    if (i < 0) return;
    doc.lines.splice(i, 1);
    renderLines();
    touch();
    renderAll();
    const prev = doc.lines[Math.max(0, i - 1)];
    (prev ? $(`#description-${prev.id}`) : $('[data-action="add-line"]')).focus();
    toast(`Removed item ${i + 1}`);
  }

  function onLineInput(el) {
    const line = doc.lines.find((l) => l.id === el.dataset.line);
    if (!line) return;
    if (el.dataset.lineTax) {
      const id = el.dataset.lineTax;
      line.taxIds = el.checked ? Array.from(new Set([...line.taxIds, id])) : line.taxIds.filter((x) => x !== id);
    } else {
      line[el.dataset.lineField] = el.value;
    }
    touch();
    renderAll();
  }

  // ---------------------------------------------------------------- taxes

  function renderTaxes() {
    $('#taxes').replaceChildren(...doc.taxes.map((t, i) => {
      const fid = (n) => `tax-${n}-${t.id}`;
      return h('div', { class: 'app-tax-row', role: 'group', 'aria-label': `Tax ${i + 1}` },
        h('div', { class: 'kit-field' },
          h('label', { for: fid('name'), text: 'Tax name' }),
          h('input', { id: fid('name'), class: 'kit-input', 'data-tax': t.id, 'data-tax-field': 'name', value: t.name, placeholder: 'e.g. VAT' })),
        h('div', { class: 'kit-field' },
          h('label', { for: fid('rate'), text: 'Rate %' }),
          h('input', { id: fid('rate'), class: 'kit-input', type: 'number', step: 'any', min: 0, inputmode: 'decimal', 'data-tax': t.id, 'data-tax-field': 'rate', value: t.rate })),
        h('label', { class: 'kit-check', title: 'Charged on the price plus the other taxes' },
          h('input', { type: 'checkbox', 'data-tax': t.id, 'data-tax-field': 'compound', checked: t.compound }),
          'Charge on top of other taxes'),
        h('button', { type: 'button', class: 'kit-btn kit-btn--sm kit-btn--ghost kit-btn--danger', 'data-remove-tax': t.id, 'aria-label': `Remove ${t.name || `tax ${i + 1}`}`, text: 'Remove' }));
    }));
  }

  function syncTaxDefaults() {
    state.settings.taxes = doc.taxes.map((t) => ({ ...t }));
  }

  function addTax() {
    const t = { id: S.newId(), name: '', rate: '', compound: false };
    doc.taxes.push(t);
    doc.lines.forEach((l) => l.taxIds.push(t.id));
    syncTaxDefaults();
    renderTaxes();
    renderLines();
    touch();
    renderAll();
    $(`#tax-name-${t.id}`).focus();
  }

  function removeTax(id) {
    doc.taxes = doc.taxes.filter((t) => t.id !== id);
    doc.lines.forEach((l) => { l.taxIds = l.taxIds.filter((x) => x !== id); });
    syncTaxDefaults();
    renderTaxes();
    renderLines();
    touch();
    renderAll();
    $('[data-action="add-tax"]').focus();
  }

  function onTaxInput(el) {
    const t = doc.taxes.find((x) => x.id === el.dataset.tax);
    if (!t) return;
    const f = el.dataset.taxField;
    t[f] = f === 'compound' ? el.checked : el.value;
    syncTaxDefaults();
    renderLines(); // labels on the item tick boxes show the tax name and rate
    touch();
    renderAll();
  }

  // ---------------------------------------------------------------- preview

  function lines(text, cls) {
    return text ? h('div', { class: `paper-pre ${cls || ''}`, text }) : null;
  }

  function renderPreview(t) {
    const quote = doc.type === 'quote';
    const f = doc.from;
    const c = doc.client;
    const anyDiscount = doc.lines.some((l) => Number(l.discountPct) > 0);
    const showTaxCol = doc.taxes.length > 1;
    const taxNames = new Map(doc.taxes.map((x) => [x.id, x.name || 'Tax']));

    const head = h('div', { class: 'paper-head' },
      h('div', {},
        doc.logo ? h('img', { class: 'paper-logo', src: doc.logo, alt: f.name ? `${f.name} logo` : 'Logo' }) : null,
        h('div', { class: 'paper-from-name', text: f.name || 'Your business name' }),
        lines(f.address, 'paper-muted'),
        [f.email, f.phone, f.website].filter(Boolean).map((x) => h('div', { class: 'paper-muted', text: x })),
        f.taxId ? h('div', { class: 'paper-muted', text: `Tax no. ${f.taxId}` }) : null),
      h('div', { class: 'paper-title' },
        h('h1', { text: quote ? 'Quote' : 'Invoice' }),
        h('table', { class: 'paper-meta' }, h('tbody', {},
          h('tr', {}, h('th', { text: quote ? 'Quote no.' : 'Invoice no.' }), h('td', { text: doc.number })),
          h('tr', {}, h('th', { text: 'Date' }), h('td', { text: fmtDate(doc.issueDate) })),
          doc.dueDate ? h('tr', {}, h('th', { text: quote ? 'Valid until' : 'Due' }), h('td', { text: fmtDate(doc.dueDate) })) : null,
          doc.reference ? h('tr', {}, h('th', { text: 'Reference' }), h('td', { text: doc.reference })) : null,
          !quote ? h('tr', {}, h('th', { text: 'Amount due' }), h('td', { text: money(t.balance) })) : null)),
        doc.status === 'paid' ? h('div', { class: 'paper-stamp', text: 'Paid' }) : null,
        doc.status === 'void' ? h('div', { class: 'paper-stamp', text: 'Void' }) : null));

    const parties = h('div', { class: 'paper-parties' },
      h('div', {},
        h('div', { class: 'paper-label', text: quote ? 'Prepared for' : 'Bill to' }),
        c.name ? h('div', { class: 'paper-from-name', text: c.name }) : h('div', { class: 'paper-empty', text: 'Client name' }),
        lines(c.address),
        c.email ? h('div', { text: c.email }) : null,
        c.taxId ? h('div', { class: 'paper-muted', text: `Tax no. ${c.taxId}` }) : null));

    const filled = doc.lines.filter((l) => l.description || l.price);
    const body = filled.length
      ? doc.lines.map((l, i) => {
        if (!l.description && !l.price) return null;
        const lt = t.lines[i];
        return h('tr', {},
          h('td', {}, lines(l.description) || h('span', { class: 'paper-empty', text: 'Item' })),
          h('td', { class: 'num', text: l.qty || '0' }),
          h('td', { class: 'num', text: money(C.lineGross('1', l.price, t.digits)) }),
          anyDiscount ? h('td', { class: 'num', text: Number(l.discountPct) > 0 ? `${l.discountPct}%` : '' }) : null,
          showTaxCol ? h('td', { class: 'paper-sub', text: l.taxIds.map((id) => taxNames.get(id)).filter(Boolean).join(', ') }) : null,
          h('td', { class: 'num', text: money(lt.net) }));
      })
      : [h('tr', {}, h('td', { colspan: 6, class: 'paper-empty', text: 'Your items will show here.' }))];

    const items = h('table', { class: 'paper-items' },
      h('thead', {}, h('tr', {},
        h('th', { text: 'Description' }),
        h('th', { class: 'num', text: 'Qty' }),
        h('th', { class: 'num', text: 'Unit price' }),
        anyDiscount ? h('th', { class: 'num', text: 'Discount' }) : null,
        showTaxCol ? h('th', { text: 'Tax' }) : null,
        h('th', { class: 'num', text: 'Amount' }))),
      h('tbody', {}, body));

    const row = (label, value, cls) => h('tr', { class: cls }, h('th', { scope: 'row', text: label }), h('td', { text: value }));
    const taxLabel = (x) => `${x.name || 'Tax'} ${x.rate || 0}%`;
    const inclusive = t.taxMode === 'inclusive';
    const totalRows = [
      (t.docDiscount > 0 || (!inclusive && t.taxes.length > 0)) ? row('Subtotal', money(t.subtotal)) : null,
      t.docDiscount > 0 ? row('Discount', money(-t.docDiscount)) : null,
      inclusive ? null : t.taxes.map((x) => row(taxLabel(x), money(x.amount))),
      row(inclusive && t.taxTotal > 0 ? 'Total (tax included)' : 'Total', money(t.total), 'grand'),
      inclusive ? t.taxes.map((x) => row(`Includes ${taxLabel(x)}`, money(x.amount), 'paper-sub')) : null,
      t.paid > 0 ? row('Paid', money(-t.paid)) : null,
      (!quote && t.paid > 0) ? row('Balance due', money(t.balance), 'due') : null,
    ];
    const totals = h('table', { class: 'paper-totals' }, h('tbody', {}, totalRows));

    const notes = h('div', { class: 'paper-notes' },
      doc.paymentInfo ? h('div', {}, h('div', { class: 'paper-label', text: 'How to pay' }), lines(doc.paymentInfo)) : null,
      doc.notes ? h('div', {}, h('div', { class: 'paper-label', text: 'Notes' }), lines(doc.notes)) : null,
      doc.terms ? h('div', {}, h('div', { class: 'paper-label', text: 'Terms' }), lines(doc.terms)) : null);

    $('#paper').replaceChildren(head, parties, items, totals, notes);
    document.title = `${doc.number || (quote ? 'Quote' : 'Invoice')}${c.name ? ` · ${c.name}` : ''} · Invoice & Quote Builder`;
  }

  // ---------------------------------------------------------------- list

  function renderList() {
    const q = $('#docSearch').value.trim().toLowerCase();
    const docs = state.documents
      .filter((d) => !q || [d.number, d.client.name, d.reference].some((x) => (x || '').toLowerCase().includes(q)))
      .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
    const list = $('#docList');
    if (!docs.length) {
      list.replaceChildren(h('li', { class: 'app-empty', text: q ? 'Nothing matches that search.' : 'No documents yet.' }));
      return;
    }
    list.replaceChildren(...docs.map((d) => {
      const st = displayStatus(d);
      return h('li', {}, h('button', {
        type: 'button', 'data-open': d.id, 'aria-current': d.id === doc.id ? 'true' : 'false',
      },
      h('span', { class: 'app-doc-num', text: `${d.type === 'quote' ? 'Quote' : 'Invoice'} ${d.number}` }),
      h('span', { class: `kit-badge kit-badge--${st}`, text: STATUS_LABEL[st] || st }),
      h('span', { class: 'app-doc-client', text: d.client.name || 'No client yet' }),
      h('span', { class: 'app-doc-total', text: money(totalsFor(d).total, d) })));
    }));
  }

  function renderAll() {
    const t = totalsFor(doc);
    t.lines.forEach((lt, i) => {
      const out = document.getElementById(`amount-${doc.lines[i].id}`);
      if (out) out.textContent = money(lt.net);
    });
    renderPreview(t);
    renderList();
  }

  // ---------------------------------------------------------------- selects

  const COMMON_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'INR', 'JPY', 'CNY', 'SGD', 'HKD', 'CHF', 'MXN', 'BRL', 'ZAR', 'NGN', 'KES', 'AED', 'SAR', 'PHP'];
  const LOCALES = ['en-US', 'en-GB', 'en-CA', 'fr-CA', 'en-AU', 'en-IN', 'en-NG', 'en-ZA', 'de-DE', 'fr-FR', 'es-ES', 'es-MX', 'it-IT', 'nl-NL', 'pt-BR', 'pt-PT', 'sv-SE', 'pl-PL', 'tr-TR', 'ar-AE', 'hi-IN', 'ja-JP', 'zh-CN', 'ko-KR', 'id-ID', 'vi-VN', 'th-TH', 'sw-KE'];

  let currencyNames = null;
  try { currencyNames = new Intl.DisplayNames([UI_LOCALE], { type: 'currency' }); } catch (_) { /* older browser */ }
  const currencyLabel = (code) => {
    let name = '';
    try { name = currencyNames ? currencyNames.of(code) : ''; } catch (_) { /* unknown */ }
    return name && name !== code ? `${code} · ${name}` : code;
  };

  function ensureCurrencyOption(code) {
    const sel = $('#currency');
    if (code && !$$('option', sel).some((o) => o.value === code)) sel.append(h('option', { value: code, text: currencyLabel(code) }));
  }

  function fillSelects() {
    let all = [];
    try { all = Intl.supportedValuesOf('currency'); } catch (_) { all = COMMON_CURRENCIES.slice(); }
    const common = COMMON_CURRENCIES.filter((c) => C.isValidCurrency(c));
    const rest = all.filter((c) => !common.includes(c));
    $('#currency').replaceChildren(
      h('optgroup', { label: 'Common' }, common.map((c) => h('option', { value: c, text: currencyLabel(c) }))),
      h('optgroup', { label: 'All currencies' }, rest.map((c) => h('option', { value: c, text: currencyLabel(c) }))));

    let langNames = null;
    try { langNames = new Intl.DisplayNames([UI_LOCALE], { type: 'language' }); } catch (_) { /* older browser */ }
    const sample = (loc) => {
      try { return new Intl.NumberFormat(loc || undefined).format(1234.5); } catch (_) { return ''; }
    };
    const name = (loc) => { try { return langNames ? langNames.of(loc) : loc; } catch (_) { return loc; } };
    $('#locale').replaceChildren(
      h('option', { value: '', text: `This browser's style (${sample('')})` }),
      LOCALES.map((loc) => h('option', { value: loc, text: `${name(loc)} (${sample(loc)})` })));
  }

  // ---------------------------------------------------------------- logo and backup

  const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
  function onLogoFile(file) {
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) { toast('Please choose a PNG, JPG, WebP or SVG image.'); return; }
    if (file.size > 250 * 1024) { toast('That image is over 250 KB. A smaller logo keeps your saved data light.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      doc.logo = String(reader.result);
      state.settings.logo = doc.logo;
      fillLogo();
      touch();
      renderAll();
    };
    reader.readAsDataURL(file);
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportBackup() {
    persistNow();
    download(`invoice-quote-backup-${today()}.json`, S.exportJSON(state), 'application/json');
    toast(`Backup downloaded with ${state.documents.length} document${state.documents.length === 1 ? '' : 's'}.`);
  }

  function importBackup(file) {
    if (!file) return;
    file.text().then((text) => {
      const res = S.importJSON(text, state, UI_LOCALE);
      state = res.state;
      totalsCache.clear();
      openDoc(state.currentId);
      persistNow();
      toast(`Restored ${res.added} new and ${res.replaced} updated document${res.added + res.replaced === 1 ? '' : 's'}.`);
    }).catch((err) => toast(err.message || 'That backup could not be read.'));
  }

  // ---------------------------------------------------------------- events

  function onAction(action, el) {
    switch (action) {
      case 'new-invoice': return createDoc('invoice');
      case 'new-quote': return createDoc('quote');
      case 'add-line': return addLine();
      case 'add-tax': return addTax();
      case 'duplicate': return duplicateDoc();
      case 'convert': return convertQuote();
      case 'delete': return deleteDoc();
      case 'print': persistNow(); return window.print();
      case 'export': return exportBackup();
      case 'import': return $('#importFile').click();
      case 'choose-logo': return $('#logoFile').click();
      case 'remove-logo':
        doc.logo = '';
        state.settings.logo = '';
        fillLogo();
        touch();
        renderAll();
        return $('[data-action="choose-logo"]').focus();
      default: return el;
    }
  }

  function wire() {
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-action],[data-open],[data-remove-line],[data-remove-tax],[data-days]');
      if (!el) return;
      if (el.dataset.action) onAction(el.dataset.action, el);
      else if (el.dataset.open) { persistNow(); openDoc(el.dataset.open); persistNow(); $('#editor').focus(); }
      else if (el.dataset.removeLine) removeLine(el.dataset.removeLine);
      else if (el.dataset.removeTax) removeTax(el.dataset.removeTax);
      else if (el.dataset.days !== undefined) {
        doc.dueDate = C.addDays(doc.issueDate || today(), el.dataset.days);
        $('#dueDate').value = doc.dueDate;
        touch();
        renderAll();
      }
    });

    const onEdit = (e) => {
      const el = e.target;
      if (el.dataset.field) onFieldInput(el);
      else if (el.dataset.line) onLineInput(el);
      else if (el.dataset.tax) onTaxInput(el);
    };
    $('#editor').addEventListener('input', onEdit);
    $('#editor').addEventListener('change', (e) => {
      // Selects, radios and check boxes: 'input' already fired in modern browsers,
      // and handling it twice is harmless.
      if (['SELECT'].includes(e.target.tagName) || ['radio', 'checkbox'].includes(e.target.type)) onEdit(e);
    });

    $('#docSearch').addEventListener('input', renderList);
    $('#logoFile').addEventListener('change', (e) => { onLogoFile(e.target.files[0]); e.target.value = ''; });
    $('#importFile').addEventListener('change', (e) => { importBackup(e.target.files[0]); e.target.value = ''; });

    // Keep two open tabs from overwriting each other.
    window.addEventListener('storage', (e) => {
      if (e.key !== S.KEY) return;
      const id = doc && doc.id;
      state = S.load(window.localStorage, UI_LOCALE);
      totalsCache.clear();
      openDoc(id);
      toast('Updated with changes from another tab.');
    });
    window.addEventListener('beforeunload', persistNow);
    window.addEventListener('pagehide', persistNow);
  }

  // ---------------------------------------------------------------- start

  fillSelects();
  wire();
  openDoc(state.currentId);
  persistNow();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
  }
}());

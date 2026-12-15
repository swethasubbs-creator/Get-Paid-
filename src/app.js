/*
 * Get Paid — the page.
 * Nothing here sends anything. The owner sends invoices and reminders from
 * their own email; the only network call is an AI rewording the owner turns
 * on and asks for.
 * Part of Small Business Kit. MIT License.
 */
(function () {
  'use strict';

  const C = window.InvoiceCalc;
  const S = window.InvoiceStore;
  const P = window.InvoicePresets;
  const R = window.GetPaidReminders;
  const AI = window.KitAI;
  const UI_LOCALE = navigator.language || 'en-US';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  let state = S.load(window.localStorage, UI_LOCALE);
  let doc = null; // the document being edited
  let sendMode = null; // null, { kind: 'send' } or { kind: 'remind', stage }
  let aiCfg = AI.defaults();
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
    toastTimer = setTimeout(() => { el.hidden = true; }, 3600);
  }

  const money = (minor, d = doc) => C.formatMoney(minor, d.currency, d.locale || undefined);

  function fmtDate(iso, d = doc) {
    if (!iso) return '';
    const [y, m, day] = iso.split('-').map(Number);
    try {
      return new Intl.DateTimeFormat((d && d.locale) || undefined, { dateStyle: 'medium', timeZone: 'UTC' })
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

  const onReceipt = (d) => d.type === 'invoice' && d.dueDate && d.dueDate === d.issueDate;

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
  function touch(d = doc) {
    d.updatedAt = new Date().toISOString();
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
    closeSend();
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
    copy.reminders = [];
    copy.sentDate = '';
    copy.paidDate = '';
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

  function markPaid(d) {
    if (d.type !== 'invoice') return;
    d.status = 'paid';
    d.paidDate = today();
    touch(d);
    persistNow();
    if (d === doc) { fillForm(); closeSend(); }
    renderAll();
    toast(`Marked ${d.number} as paid. Nice.`);
  }

  function markSent() {
    if (!sendMode) return;
    if (sendMode.kind === 'remind') {
      doc.reminders = doc.reminders.filter((r) => r.stage !== sendMode.stage.id).concat({ stage: sendMode.stage.id, date: today() });
      toast('Reminder marked as sent. The next one will show when it\'s due.');
    } else {
      doc.status = 'sent';
      doc.sentDate = doc.sentDate || today();
      toast(doc.type === 'quote' ? `Quote ${doc.number} marked as sent.` : `${doc.number} marked as sent. It now shows in what you're owed.`);
    }
    touch();
    persistNow();
    closeSend();
    fillForm();
    renderAll();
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
      } else if (el !== document.activeElement) el.value = value == null ? '' : value;
    });
    fillStatusOptions();
    const quote = doc.type === 'quote';
    $('#numberLabel').textContent = quote ? 'Quote number' : 'Invoice number';
    $('#dueLabel').textContent = quote ? 'Valid until' : 'Due date';
    $('#step1Text').textContent = quote ? 'Who is the quote for?' : 'Who are you billing?';
    $('#step3Text').textContent = quote ? 'How long is the quote good for?' : 'How do you get paid?';
    $('#editor-title').textContent = quote ? 'Edit quote' : 'Edit invoice';
    $('#convertBtn').hidden = !quote;
    const balance = totalsFor(doc).balance;
    $('#markPaidBtn').hidden = quote || doc.status === 'paid' || doc.status === 'void' || !(balance > 0);
    $('#sendBtn').textContent = doc.status === 'draft' ? 'Send' : 'Send again';
    const st = displayStatus(doc);
    $('#statusBadge').textContent = STATUS_LABEL[st] || st;
    $('#statusBadge').className = `kit-badge kit-badge--${st}`;
    $('#fromSummary').textContent = doc.from.name
      ? `${doc.from.name}. Changes apply to new documents and to drafts.`
      : 'Add your business name, address and logo.';
    $('#creditToggle').checked = state.settings.showCredit;
    renderTaxPick();
  }

  // Fields that are also remembered as defaults for the next document.
  function rememberDefault(field, value) {
    const s = state.settings;
    if (['currency', 'locale', 'taxMode', 'rounding', 'paymentInfo'].includes(field)) s[field] = value;
  }

  /** Fill a known client's details when the name matches one exactly. */
  function fillKnownClient(name) {
    const match = S.findByName(S.knownClients(state.documents, doc.id), 'name', name);
    if (!match) return;
    ['email', 'address', 'taxId', 'phone'].forEach((k) => {
      if (!doc.client[k] && match[k]) doc.client[k] = match[k];
    });
    doc.client.name = match.name;
    ['clientEmail', 'clientAddress', 'clientTaxId'].forEach((id) => {
      const el = document.getElementById(id);
      el.value = getPath(doc, el.dataset.field) || '';
    });
  }

  function onFieldInput(el) {
    if (el.type === 'radio' && !el.checked) return;
    const field = el.dataset.field;
    const value = AMOUNT_DOC_FIELDS.includes(field) ? readAmount(el) : el.value;
    if (field === 'type') {
      changeType(value);
    } else {
      setPath(doc, field, value);
      rememberDefault(field, value);
    }
    if (field === 'client.name') fillKnownClient(value);
    if (field === 'issueDate' && !doc.dueDate) {
      doc.dueDate = C.addDays(value, doc.type === 'quote' ? state.settings.quoteValidDays : state.settings.termsDays);
      $('#dueDate').value = doc.dueDate;
    }
    touch();
    if (field === 'status' || field === 'paid' || field === 'type') fillForm();
    renderAll();
  }

  // ---------------------------------------------------------------- items

  // Amount boxes are plain text with a number keypad, so "1,200" or
  // "$45.50" is read the way the owner meant it. A number box would drop
  // the comma or the whole value without a word.
  const AMOUNT_ATTRS = { type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false' };
  const AMOUNT_LINE_FIELDS = ['qty', 'price', 'discountPct'];
  const AMOUNT_DOC_FIELDS = ['paid', 'docDiscount.value'];

  /** Read an amount box. Marks it when it can't be read. */
  function readAmount(el) {
    const norm = C.normalizeAmount(el.value);
    if (norm === null) {
      el.setAttribute('aria-invalid', 'true');
      el.title = 'Use numbers only, for example 1200 or 1,200.50';
      return '';
    }
    el.removeAttribute('aria-invalid');
    el.removeAttribute('title');
    return norm;
  }

  /** When the owner leaves an amount box, show the number as it was read. */
  function tidyAmount(el) {
    const norm = C.normalizeAmount(el.value);
    if (norm !== null && norm !== el.value) el.value = norm;
  }

  function lineRow(line, index) {
    const n = index + 1;
    const fid = (name) => `${name}-${line.id}`;
    const input = (name, label, attrs) => h('div', { class: `kit-field app-line-${name}` },
      h('label', { for: fid(name), text: label }),
      h('input', { id: fid(name), class: 'kit-input', 'data-line': line.id, 'data-line-field': name === 'disc' ? 'discountPct' : name, value: line[name === 'disc' ? 'discountPct' : name], ...attrs }));

    const taxBox = doc.taxes.length > 1
      ? doc.taxes.map((t) => h('label', { class: 'kit-check' },
        h('input', { type: 'checkbox', 'data-line': line.id, 'data-line-tax': t.id, checked: line.taxIds.includes(t.id) }),
        `${t.name || 'Tax'} ${t.rate || 0}%`))
      : (doc.taxes.length === 1
        ? h('label', { class: 'kit-check' },
          h('input', { type: 'checkbox', 'data-line': line.id, 'data-line-tax': doc.taxes[0].id, checked: line.taxIds.includes(doc.taxes[0].id) }),
          `Charge ${doc.taxes[0].name || 'tax'} ${doc.taxes[0].rate || 0}% on this item`)
        : null);

    return h('div', { class: 'app-line', role: 'group', 'aria-label': `Item ${n}` },
      h('div', { class: 'kit-field app-line-desc' },
        h('label', { for: fid('description'), text: doc.lines.length > 1 ? `Item ${n}` : 'Item' }),
        h('input', { id: fid('description'), class: 'kit-input', list: 'itemList', autocomplete: 'off', 'data-line': line.id, 'data-line-field': 'description', value: line.description, placeholder: 'What you sold or did' })),
      input('qty', 'Quantity', AMOUNT_ATTRS),
      input('price', 'Price each', AMOUNT_ATTRS),
      input('disc', 'Discount %', AMOUNT_ATTRS),
      h('output', { class: 'app-line-amount', id: `amount-${line.id}`, 'aria-label': `Item ${n} amount` }),
      taxBox ? h('div', { class: 'app-line-tax' }, taxBox) : null,
      doc.lines.length > 1
        ? h('button', { type: 'button', class: 'kit-btn kit-btn--sm kit-btn--ghost kit-btn--danger app-line-remove', 'data-remove-line': line.id, 'aria-label': `Remove item ${n}`, text: 'Remove' })
        : null);
  }

  function renderLines() {
    $('#lines').replaceChildren(...doc.lines.map(lineRow));
    $('#itemList').replaceChildren(...S.knownItems(state.documents, doc.id).slice(0, 200)
      .map((it) => h('option', { value: it.description })));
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
    } else if (AMOUNT_LINE_FIELDS.includes(el.dataset.lineField)) {
      line[el.dataset.lineField] = readAmount(el);
    } else {
      line[el.dataset.lineField] = el.value;
      // A saved item fills its last price, if no price is typed yet.
      if (el.dataset.lineField === 'description' && !line.price) {
        const known = S.findByName(S.knownItems(state.documents, doc.id), 'description', el.value);
        if (known && known.price) {
          line.price = known.price;
          const priceEl = document.getElementById(`price-${line.id}`);
          if (priceEl) priceEl.value = known.price;
        }
      }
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
    renderTaxPick();
  }

  /** In step 2: one tap to charge a common tax for the owner's region. */
  function renderTaxPick() {
    const box = $('#taxPick');
    if (doc.taxes.length) {
      const names = doc.taxes.map((t) => `${t.name || 'Tax'} ${t.rate || 0}%`).join(' + ');
      const noTaxNumber = !String((doc.from && doc.from.taxId) || (state.settings.business || {}).taxId || '').trim();
      box.replaceChildren(h('p', { class: 'kit-hint' }, `Tax: ${names}. `,
        h('button', { type: 'button', class: 'kit-btn kit-btn--sm kit-btn--ghost', 'data-action': 'edit-taxes', text: 'Change tax' })),
      // Many places expect your tax registration number on an invoice that
      // charges tax, and business clients need it to claim the tax back.
      noTaxNumber && doc.type === 'invoice'
        ? h('p', { class: 'kit-hint', id: 'taxIdTip' }, 'If you charge tax, your tax registration number usually needs to be on the invoice. ',
          h('button', { type: 'button', class: 'kit-btn kit-btn--sm kit-btn--ghost', 'data-action': 'open-setup', text: 'Add it in Business details' }))
        : '');
      return;
    }
    const presets = P.forRegion(state.settings.region);
    box.replaceChildren(h('div', { class: 'app-taxpick-row', role: 'group', 'aria-label': 'Add tax' },
      h('span', { class: 'kit-label', text: 'Charge tax?' }),
      presets.slice(0, 6).map((p, i) => h('button', { type: 'button', class: 'kit-btn kit-btn--sm', 'data-preset': `${state.settings.region}:${i}`, text: p.label })),
      h('button', { type: 'button', class: 'kit-btn kit-btn--sm kit-btn--ghost', 'data-action': 'edit-taxes', text: presets.length ? 'Other rate' : 'Add a tax' })),
    h('p', { class: 'kit-hint', text: 'No tax is added unless you choose one. Rates change, so check yours with your tax office.' }));
  }

  function fillPresetSelect() {
    const groups = Object.keys(P.PRESETS).map((region) => h('optgroup', { label: P.NAMES[region] || region },
      P.PRESETS[region].map((p, i) => h('option', { value: `${region}:${i}`, text: p.label }))));
    $('#presetAll').replaceChildren(h('option', { value: '', text: 'Use a common rate…' }), ...groups);
  }

  function applyPreset(key) {
    const [region, i] = String(key).split(':');
    const preset = P.forRegion(region)[Number(i)];
    if (!preset) return;
    const taxes = P.build(preset, S.newId);
    if (taxes.length === 1 && taxes[0].rate === '') {
      // "Enter your rate": add the tax and send the owner to its rate box.
      doc.taxes = taxes;
      doc.lines.forEach((l) => { l.taxIds = taxes.map((t) => t.id); });
      syncTaxDefaults();
      renderTaxes(); renderLines(); touch(); renderAll();
      $('#more').open = true;
      $(`#tax-rate-${taxes[0].id}`).focus();
      return;
    }
    doc.taxes = taxes;
    doc.lines.forEach((l) => { l.taxIds = taxes.map((t) => t.id); });
    syncTaxDefaults();
    renderTaxes();
    renderLines();
    touch();
    renderAll();
    toast(`Added ${preset.label} to every item. Untick it on any item that's exempt.`);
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
    renderTaxPick();
    touch();
    renderAll();
  }

  // ---------------------------------------------------------------- set up once

  function fillRegionSelect() {
    const regions = Object.keys(P.NAMES).sort((a, b) => P.NAMES[a].localeCompare(P.NAMES[b]));
    $('#setupRegion').replaceChildren(
      h('option', { value: '', text: 'Somewhere else' }),
      ...regions.map((r) => h('option', { value: r, text: P.NAMES[r] })));
  }

  function openSetup() {
    const s = state.settings;
    const b = s.business;
    $('#setupName').value = b.name;
    $('#setupEmail').value = b.email;
    $('#setupPhone').value = b.phone;
    $('#setupWebsite').value = b.website;
    $('#setupAddress').value = b.address;
    $('#setupTaxId').value = b.taxId;
    $('#setupRegion').value = P.NAMES[s.region] ? s.region : '';
    ensureCurrencyOption(s.currency, '#setupCurrency');
    $('#setupCurrency').value = s.currency;
    $('#setupTerms').value = ['0', '7', '14', '30', '60'].includes(s.termsDays) ? s.termsDays : '0';
    $('#setupPay').value = s.paymentInfo;
    $('#setupCredit').checked = s.showCredit;
    $('#setupError').textContent = '';
    $('#setupSkip').textContent = s.setupDone ? 'Cancel' : 'Skip for now';
    $('#setupSave').textContent = s.setupDone ? 'Save' : 'Save and start';
    fillLogo();
    $('#setup').hidden = false;
    $('#editor').hidden = true;
    $('#setup').focus();
  }

  function closeSetup() {
    $('#setup').hidden = true;
    $('#editor').hidden = false;
  }

  function saveSetup() {
    const s = state.settings;
    const name = $('#setupName').value.trim();
    if (!name) {
      $('#setupError').textContent = 'Add your business name. It goes at the top of every invoice.';
      $('#setupName').focus();
      return;
    }
    s.business = {
      ...s.business,
      name,
      email: $('#setupEmail').value.trim(),
      phone: $('#setupPhone').value.trim(),
      website: $('#setupWebsite').value.trim(),
      address: $('#setupAddress').value.trim(),
      taxId: $('#setupTaxId').value.trim(),
    };
    s.region = $('#setupRegion').value;
    s.currency = $('#setupCurrency').value || s.currency;
    s.termsDays = $('#setupTerms').value;
    s.paymentInfo = $('#setupPay').value.trim();
    s.showCredit = $('#setupCredit').checked;
    s.setupDone = true;
    // Bring a draft up to date; sent documents keep what the client saw.
    if (doc && doc.status === 'draft') {
      doc.from = { ...s.business };
      doc.logo = s.logo;
      doc.paymentInfo = s.paymentInfo;
      const untouched = !doc.lines.some((l) => l.description || l.price);
      if (untouched) {
        doc.currency = s.currency;
        if (doc.type === 'invoice') doc.dueDate = C.addDays(doc.issueDate || today(), s.termsDays);
      }
      touch();
    }
    persistNow();
    closeSetup();
    fillForm();
    renderAll();
    toast('Saved. Your details will fill in on every new invoice.');
    $('#clientName').focus();
  }

  // ---------------------------------------------------------------- send and remind

  function reminderContext(stage) {
    const t = totalsFor(doc);
    return {
      tone: stage.tone,
      number: doc.number,
      amount: money(t.balance),
      dueDate: onReceipt(doc) ? fmtDate(doc.dueDate) : fmtDate(doc.dueDate),
      late: R.daysLate(doc.dueDate, today()),
      client: doc.client.name,
      business: doc.from.name,
      paymentInfo: doc.paymentInfo,
    };
  }

  function setMail(subject, body) {
    $('#emailSubject').value = subject;
    $('#emailBody').value = body;
    updateMailto();
  }

  function updateMailto() {
    const to = doc.client.email ? encodeURIComponent(doc.client.email).replace(/%40/g, '@') : '';
    const q = `subject=${encodeURIComponent($('#emailSubject').value)}&body=${encodeURIComponent($('#emailBody').value)}`;
    $('#mailtoLink').setAttribute('href', `mailto:${to}?${q}`);
  }

  function openSend(mode) {
    sendMode = mode;
    const quote = doc.type === 'quote';
    const panel = $('#sendPanel');
    if (mode.kind === 'remind') {
      const st = mode.stage;
      $('#sendTitle').textContent = `Reminder: ${st.label.toLowerCase()} (${R.TONE_LABEL[st.tone]})`;
      const m = R.draft(reminderContext(st));
      setMail(m.subject, m.body);
      $('#markSentText').textContent = 'When you\'ve sent it, mark it so the next reminder shows at the right time.';
      $('#markSentBtn').textContent = 'Mark reminder as sent';
    } else {
      $('#sendTitle').textContent = quote ? 'Send this quote' : 'Send this invoice';
      const m = S.emailFor(doc, totalsFor(doc), (v) => money(v), (v) => fmtDate(v));
      setMail(m.subject, m.body);
      $('#markSentText').textContent = quote ? 'When it\'s sent, mark it as sent.' : 'When it\'s sent, mark it so you can track what\'s owed.';
      $('#markSentBtn').textContent = 'Mark as sent';
    }
    $('#markSentBtn').hidden = mode.kind === 'send' && doc.status !== 'draft';
    const aiOn = mode.kind === 'remind' && AI.isReady(aiCfg);
    $('#aiRow').hidden = !aiOn;
    $('#aiNote').hidden = !aiOn;
    panel.hidden = false;
    panel.focus();
  }

  function closeSend() {
    sendMode = null;
    $('#sendPanel').hidden = true;
  }

  function copyText(text) {
    const done = () => toast('Email copied. Paste it into a new email and attach the PDF.');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    } else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = h('textarea', { value: text, style: 'position:fixed;opacity:0' });
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    if (ok) done(); else toast('Copy didn\'t work here. Select the message and copy it yourself.');
  }

  async function aiReword() {
    if (!sendMode || sendMode.kind !== 'remind') return;
    const btn = $('#aiBtn');
    const ctx = reminderContext(sendMode.stage);
    btn.disabled = true;
    btn.textContent = 'Working…';
    try {
      const answer = await AI.complete(aiCfg, R.aiPrompt(ctx, $('#aiNotes').value));
      const m = R.fromAI(answer, ctx);
      setMail(m.subject || $('#emailSubject').value, m.body);
      toast('Reworded. Read it through before you send it.');
    } catch (err) {
      toast(err.message || 'The AI could not reword this. The ready-made text is still there.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Reword with AI';
    }
  }

  function renderReminders() {
    const box = $('#reminders');
    const t = totalsFor(doc);
    const rows = R.plan(doc, today(), t.balance);
    box.hidden = !rows.length;
    if (!rows.length) return;
    const late = R.daysLate(doc.dueDate, today());
    $('#remLead').textContent = late > 0
      ? `${money(t.balance)} is ${late} day${late === 1 ? '' : 's'} late. Reminders start friendly and get firmer. You send each one yourself.`
      : `${money(t.balance)} is due ${late === 0 ? 'today' : `on ${fmtDate(doc.dueDate)}`}. Here's when to remind ${doc.client.name || 'your client'} if it isn't paid.`;
    $('#remList').replaceChildren(...rows.map((r) => {
      const when = r.state === 'sent' ? `Sent ${fmtDate(r.sentOn)}` : fmtDate(r.date);
      return h('li', { class: `app-rem app-rem--${r.state}` },
        h('span', { class: 'app-rem-label' }, h('strong', { text: r.label }), ` · ${R.TONE_LABEL[r.tone]}`),
        h('span', { class: 'app-rem-when', text: when }),
        r.state === 'sent' ? null : h('button', {
          type: 'button',
          class: `kit-btn kit-btn--sm${r.state === 'due' ? ' kit-btn--primary' : ' kit-btn--ghost'}`,
          'data-remind': r.id,
          text: r.state === 'due' ? 'Write this reminder' : 'Write now',
        }));
    }));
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
    const due = onReceipt(doc) ? 'On receipt' : fmtDate(doc.dueDate);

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
          doc.dueDate ? h('tr', {}, h('th', { text: quote ? 'Valid until' : 'Due' }), h('td', { text: quote ? fmtDate(doc.dueDate) : due })) : null,
          doc.reference ? h('tr', {}, h('th', { text: 'Reference' }), h('td', { text: doc.reference })) : null,
          !quote ? h('tr', {}, h('th', { text: 'Amount due' }), h('td', { text: money(doc.status === 'paid' ? 0 : t.balance) })) : null)),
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
        h('th', { class: 'num', text: 'Price' }),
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

    const credit = state.settings.showCredit
      ? h('div', { class: 'paper-credit', text: 'Made with Get Paid, a free tool from Small Business Kit · swethasubbs-creator.github.io/small-business-kit' })
      : null;

    $('#paper').replaceChildren(...[head, parties, items, totals, notes, credit].filter(Boolean));
    document.title = `${doc.number || (quote ? 'Quote' : 'Invoice')}${c.name ? ` · ${c.name}` : ''} · Get Paid`;
  }

  // ---------------------------------------------------------------- what's owed and the list

  function renderOwed() {
    const now = today();
    const groups = S.owed(state.documents, totalsFor, now);
    const fmt = (minor, cur) => C.formatMoney(minor, cur, state.settings.locale || undefined);
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    $('#owedTotals').replaceChildren(...(groups.length
      ? groups.map((g) => h('p', { class: 'app-owed-line' },
        h('strong', { class: 'app-owed-amount', text: fmt(g.unpaid, g.currency) }),
        ` unpaid on ${plural(g.unpaidCount, 'invoice')}`,
        g.overdueCount ? h('span', { class: 'app-owed-late', text: ` · ${fmt(g.overdue, g.currency)} overdue on ${plural(g.overdueCount, 'invoice')}` }) : null))
      : [h('p', { class: 'kit-hint', text: 'Nothing owed right now. Invoices you mark as sent show here until they\'re paid.' })]));

    const list = R.chaseList(state.documents, totalsFor, now).slice(0, 6);
    $('#chaseList').replaceChildren(...list.map((x) => {
      const d = x.doc;
      const when = x.late > 0 ? `${x.late} day${x.late === 1 ? '' : 's'} late` : (x.late === 0 ? 'due today' : `due ${fmtDate(d.dueDate, d)}`);
      return h('li', { class: `app-chase-item${x.late > 0 ? ' app-chase-item--late' : ''}` },
        h('button', { type: 'button', class: 'app-chase-open', 'data-open': d.id },
          h('span', { class: 'app-doc-num', text: d.number }),
          h('span', { class: 'app-doc-client', text: d.client.name || 'No client name' }),
          h('span', { class: 'app-chase-amt', text: money(x.balance, d) }),
          h('span', { class: 'app-chase-when', text: when })),
        h('span', { class: 'kit-toolbar' },
          x.reminder ? h('button', { type: 'button', class: 'kit-btn kit-btn--sm kit-btn--primary', 'data-chase': d.id, 'aria-label': `Write reminder for ${d.number}`, text: 'Remind' }) : null,
          h('button', { type: 'button', class: 'kit-btn kit-btn--sm', 'data-paid': d.id, 'aria-label': `Mark ${d.number} as paid`, text: 'Paid' })));
    }));
  }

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

  function renderClients() {
    $('#clientList').replaceChildren(...S.knownClients(state.documents, doc.id).slice(0, 300)
      .map((c) => h('option', { value: c.name })));
  }

  function renderAll() {
    const t = totalsFor(doc);
    t.lines.forEach((lt, i) => {
      const out = document.getElementById(`amount-${doc.lines[i].id}`);
      if (out) out.textContent = money(lt.net);
    });
    renderPreview(t);
    renderOwed();
    renderList();
    renderClients();
    renderReminders();
    if (sendMode && sendMode.kind === 'send') updateMailto();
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

  function ensureCurrencyOption(code, sel = '#currency') {
    const el = $(sel);
    if (code && !$$('option', el).some((o) => o.value === code)) el.append(h('option', { value: code, text: currencyLabel(code) }));
  }

  function currencyOptions() {
    let all = [];
    try { all = Intl.supportedValuesOf('currency'); } catch (_) { all = COMMON_CURRENCIES.slice(); }
    const common = COMMON_CURRENCIES.filter((c) => C.isValidCurrency(c));
    const rest = all.filter((c) => !common.includes(c));
    return [
      h('optgroup', { label: 'Common' }, common.map((c) => h('option', { value: c, text: currencyLabel(c) }))),
      h('optgroup', { label: 'All currencies' }, rest.map((c) => h('option', { value: c, text: currencyLabel(c) }))),
    ];
  }

  function fillSelects() {
    $('#currency').replaceChildren(...currencyOptions());
    $('#setupCurrency').replaceChildren(...currencyOptions());

    let langNames = null;
    try { langNames = new Intl.DisplayNames([UI_LOCALE], { type: 'language' }); } catch (_) { /* older browser */ }
    const sample = (loc) => {
      try { return new Intl.NumberFormat(loc || undefined).format(1234.5); } catch (_) { return ''; }
    };
    const name = (loc) => { try { return langNames ? langNames.of(loc) : loc; } catch (_) { return loc; } };
    $('#locale').replaceChildren(
      h('option', { value: '', text: `This browser's style (${sample('')})` }),
      ...LOCALES.map((loc) => h('option', { value: loc, text: `${name(loc)} (${sample(loc)})` })));
    fillRegionSelect();
    fillPresetSelect();
  }

  // ---------------------------------------------------------------- logo and backup

  function fillLogo() {
    const logo = state.settings.logo;
    const thumb = $('#logoThumb');
    thumb.hidden = !logo;
    if (logo) thumb.src = logo; else thumb.removeAttribute('src');
    $('#removeLogo').hidden = !logo;
  }

  function setLogo(value) {
    state.settings.logo = value;
    if (doc && doc.status === 'draft') { doc.logo = value; touch(); }
    fillLogo();
    persistNow();
    renderAll();
  }

  const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
  function onLogoFile(file) {
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) { toast('Please choose a PNG, JPG, WebP or SVG image.'); return; }
    if (file.size > 250 * 1024) { toast('That image is over 250 KB. A smaller logo keeps your saved data light.'); return; }
    const reader = new FileReader();
    reader.onload = () => setLogo(String(reader.result));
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
    download(`get-paid-backup-${today()}.json`, S.exportJSON(state), 'application/json');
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
      case 'edit-taxes':
        $('#more').open = true;
        if (!doc.taxes.length) return addTax();
        return $(`#tax-name-${doc.taxes[0].id}`).focus();
      case 'duplicate': return duplicateDoc();
      case 'convert': return convertQuote();
      case 'delete': return deleteDoc();
      case 'send': closeSetup(); return openSend({ kind: 'send' });
      case 'close-send': closeSend(); return $('#sendBtn').focus();
      case 'mark-sent': return markSent();
      case 'mark-paid': return markPaid(doc);
      case 'copy-email': return copyText(`${$('#emailBody').value}`);
      case 'ai-reword': return aiReword();
      case 'print': persistNow(); return window.print();
      case 'export': return exportBackup();
      case 'import': return $('#importFile').click();
      case 'open-setup': return openSetup();
      case 'close-setup':
        if (!state.settings.setupDone) { state.settings.setupDone = true; persistNow(); }
        closeSetup();
        return $('#clientName').focus();
      case 'choose-logo': return $('#logoFile').click();
      case 'remove-logo':
        setLogo('');
        return $('[data-action="choose-logo"]').focus();
      default: return el;
    }
  }

  function openReminder(docId, stageId) {
    if (docId !== doc.id) { persistNow(); openDoc(docId); }
    const rows = R.plan(doc, today(), totalsFor(doc).balance);
    const stage = rows.find((r) => r.id === stageId) || rows.find((r) => r.state === 'due');
    if (stage) openSend({ kind: 'remind', stage });
  }

  function wire() {
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-action],[data-open],[data-remove-line],[data-remove-tax],[data-days],[data-preset],[data-remind],[data-chase],[data-paid]');
      if (!el) return;
      if (el.dataset.action) { e.preventDefault(); onAction(el.dataset.action, el); } else if (el.dataset.open) {
        persistNow(); closeSetup(); openDoc(el.dataset.open); persistNow(); $('#editor').focus();
      } else if (el.dataset.removeLine) removeLine(el.dataset.removeLine);
      else if (el.dataset.removeTax) removeTax(el.dataset.removeTax);
      else if (el.dataset.preset) applyPreset(el.dataset.preset);
      else if (el.dataset.remind) openReminder(doc.id, el.dataset.remind);
      else if (el.dataset.chase) { closeSetup(); openReminder(el.dataset.chase); }
      else if (el.dataset.paid) {
        const d = state.documents.find((x) => x.id === el.dataset.paid);
        if (d) markPaid(d);
      } else if (el.dataset.days !== undefined) {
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
    $('#editor').addEventListener('focusout', (e) => {
      const el = e.target;
      if (AMOUNT_LINE_FIELDS.includes(el.dataset.lineField) || AMOUNT_DOC_FIELDS.includes(el.dataset.field)) tidyAmount(el);
    });
    $('#editor').addEventListener('change', (e) => {
      // Selects, radios and check boxes: 'input' already fired in modern browsers,
      // and handling it twice is harmless.
      if (['SELECT'].includes(e.target.tagName) || ['radio', 'checkbox'].includes(e.target.type)) onEdit(e);
    });
    $('#emailSubject').addEventListener('input', updateMailto);
    $('#emailBody').addEventListener('input', updateMailto);
    $('#presetAll').addEventListener('change', (e) => {
      if (e.target.value) applyPreset(e.target.value);
      e.target.value = '';
    });
    $('#creditToggle').addEventListener('change', (e) => {
      state.settings.showCredit = e.target.checked;
      persistNow();
      renderAll();
    });
    $('#setupRegion').addEventListener('change', (e) => {
      const cur = S.currencyForRegion(e.target.value);
      if (cur) { ensureCurrencyOption(cur, '#setupCurrency'); $('#setupCurrency').value = cur; }
    });
    $('#setupForm').addEventListener('submit', (e) => { e.preventDefault(); saveSetup(); });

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
  try {
    const panel = AI.mountPanel($('#aiPanel'), (cfg) => { aiCfg = cfg; });
    aiCfg = panel.get();
  } catch (_) { aiCfg = AI.defaults(); }
  openDoc(state.currentId);
  if (!state.settings.setupDone) openSetup();
  persistNow();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
  }
}());

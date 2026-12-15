/*
 * Get Paid (formerly Invoice & Quote Builder) — saving, loading, backup and restore.
 * Everything is kept in this browser's localStorage. Nothing is sent anywhere.
 * Part of Small Business Kit. MIT License.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.InvoiceStore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KEY = 'sbk.invoice-quote-builder.v1';
  // The storage key keeps its first name so invoices saved before the rename still load.
  const APP = 'get-paid';
  const APPS = ['get-paid', 'invoice-quote-builder'];
  const VERSION = 1;

  const EURO = 'AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' ');
  const REGION_CURRENCY = {
    US: 'USD', CA: 'CAD', GB: 'GBP', AU: 'AUD', NZ: 'NZD', IN: 'INR', JP: 'JPY', CN: 'CNY',
    HK: 'HKD', SG: 'SGD', MY: 'MYR', PH: 'PHP', ID: 'IDR', TH: 'THB', VN: 'VND', KR: 'KRW',
    BR: 'BRL', MX: 'MXN', AR: 'ARS', CL: 'CLP', CO: 'COP', PE: 'PEN', ZA: 'ZAR', NG: 'NGN',
    KE: 'KES', GH: 'GHS', EG: 'EGP', MA: 'MAD', AE: 'AED', SA: 'SAR', IL: 'ILS', TR: 'TRY',
    CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', CZ: 'CZK', HU: 'HUF', RO: 'RON',
    PK: 'PKR', BD: 'BDT', LK: 'LKR', JM: 'JMD', TT: 'TTD',
  };
  EURO.forEach((r) => { REGION_CURRENCY[r] = 'EUR'; });

  /** Region code from a locale like "en-CA" ("" if the locale has none). */
  function regionOf(locale) {
    const m = /[-_]([A-Za-z]{2})\b/.exec(String(locale || ''));
    return m ? m[1].toUpperCase() : '';
  }

  /** Best guess at a currency from a locale like "en-CA" or "fr-FR". */
  function guessCurrency(locale) {
    return REGION_CURRENCY[regionOf(locale)] || 'USD';
  }

  /** Currency usually used in a region, or "" if not known. */
  function currencyForRegion(region) {
    return REGION_CURRENCY[String(region || '').toUpperCase()] || '';
  }

  const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : (typeof v === 'number' && Number.isFinite(v) ? String(v) : ''));
  const num = (v) => {
    const s = str(v, 40).trim();
    return /^-?\d*(\.\d*)?$/.test(s) ? s : '';
  };
  const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(str(v, 10)) ? v : '');
  const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);
  const LOGO_RE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
  const logoOrEmpty = (v) => { const s = str(v, 400000); return LOGO_RE.test(s) ? s : ''; };
  const id = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  function sanitizeParty(p) {
    p = p && typeof p === 'object' ? p : {};
    return {
      name: str(p.name, 200),
      address: str(p.address, 1000),
      email: str(p.email, 200),
      phone: str(p.phone, 100),
      taxId: str(p.taxId, 100),
      website: str(p.website, 300),
    };
  }

  function sanitizeTax(t) {
    t = t && typeof t === 'object' ? t : {};
    return { id: str(t.id, 40) || id(), name: str(t.name, 60), rate: num(t.rate), compound: !!t.compound };
  }

  function sanitizeLine(l) {
    l = l && typeof l === 'object' ? l : {};
    return {
      id: str(l.id, 40) || id(),
      description: str(l.description, 2000),
      qty: num(l.qty),
      price: num(l.price),
      discountPct: num(l.discountPct),
      taxIds: Array.isArray(l.taxIds) ? l.taxIds.map((x) => str(x, 40)).filter(Boolean) : [],
    };
  }

  const INVOICE_STATUS = ['draft', 'sent', 'paid', 'void'];
  const QUOTE_STATUS = ['draft', 'sent', 'accepted', 'declined'];

  function sanitizeDoc(d) {
    d = d && typeof d === 'object' ? d : {};
    const type = oneOf(d.type, ['invoice', 'quote'], 'invoice');
    const dd = d.docDiscount && typeof d.docDiscount === 'object' ? d.docDiscount : {};
    return {
      id: str(d.id, 40) || id(),
      type,
      status: oneOf(d.status, type === 'quote' ? QUOTE_STATUS : INVOICE_STATUS, 'draft'),
      number: str(d.number, 60),
      reference: str(d.reference, 120),
      issueDate: date(d.issueDate),
      dueDate: date(d.dueDate),
      currency: /^[A-Za-z]{3}$/.test(str(d.currency, 3)) ? d.currency.toUpperCase() : 'USD',
      locale: str(d.locale, 35),
      from: sanitizeParty(d.from),
      logo: logoOrEmpty(d.logo),
      client: sanitizeParty(d.client),
      taxes: Array.isArray(d.taxes) ? d.taxes.slice(0, 10).map(sanitizeTax) : [],
      taxMode: oneOf(d.taxMode, ['exclusive', 'inclusive'], 'exclusive'),
      rounding: oneOf(d.rounding, ['document', 'line'], 'document'),
      lines: Array.isArray(d.lines) ? d.lines.slice(0, 500).map(sanitizeLine) : [],
      docDiscount: { type: oneOf(dd.type, ['percent', 'amount'], 'percent'), value: num(dd.value) },
      paid: num(d.paid),
      notes: str(d.notes, 4000),
      terms: str(d.terms, 4000),
      paymentInfo: str(d.paymentInfo, 2000),
      convertedFrom: str(d.convertedFrom, 40),
      // Reminders the owner marked as sent: [{ stage, date }].
      reminders: Array.isArray(d.reminders)
        ? d.reminders.slice(0, 20).filter((r) => r && typeof r === 'object').map((r) => ({ stage: str(r.stage, 20), date: date(r.date) })).filter((r) => r.stage)
        : [],
      sentDate: date(d.sentDate),
      paidDate: date(d.paidDate),
      createdAt: str(d.createdAt, 40) || new Date().toISOString(),
      updatedAt: str(d.updatedAt, 40) || new Date().toISOString(),
    };
  }

  function defaultSettings(locale) {
    return {
      business: sanitizeParty({}),
      logo: '',
      currency: guessCurrency(locale),
      locale: '',
      taxes: [],
      taxMode: 'exclusive',
      rounding: 'document',
      // Due on receipt: invoices asking for payment on receipt are paid late far less often.
      termsDays: '0',
      quoteValidDays: '30',
      invoicePrefix: 'INV-',
      quotePrefix: 'Q-',
      notes: 'Thank you for your business.',
      terms: '',
      paymentInfo: '',
      region: regionOf(locale),
      setupDone: false,
      showCredit: true,
    };
  }

  function sanitizeSettings(s, locale) {
    const base = defaultSettings(locale);
    s = s && typeof s === 'object' ? s : {};
    return {
      business: sanitizeParty(s.business),
      logo: logoOrEmpty(s.logo),
      currency: /^[A-Za-z]{3}$/.test(str(s.currency, 3)) ? s.currency.toUpperCase() : base.currency,
      locale: str(s.locale, 35),
      taxes: Array.isArray(s.taxes) ? s.taxes.slice(0, 10).map(sanitizeTax) : [],
      taxMode: oneOf(s.taxMode, ['exclusive', 'inclusive'], 'exclusive'),
      rounding: oneOf(s.rounding, ['document', 'line'], 'document'),
      termsDays: num(s.termsDays) || base.termsDays,
      quoteValidDays: num(s.quoteValidDays) || base.quoteValidDays,
      invoicePrefix: str(s.invoicePrefix, 20) || (s.invoicePrefix === '' ? '' : base.invoicePrefix),
      quotePrefix: str(s.quotePrefix, 20) || (s.quotePrefix === '' ? '' : base.quotePrefix),
      notes: typeof s.notes === 'string' ? str(s.notes, 4000) : base.notes,
      terms: str(s.terms, 4000),
      paymentInfo: str(s.paymentInfo, 2000),
      region: /^[A-Za-z]{2}$/.test(str(s.region, 2)) ? s.region.toUpperCase() : base.region,
      // People who used the first version already have their details saved.
      setupDone: typeof s.setupDone === 'boolean' ? s.setupDone : !!(s.business && s.business.name),
      showCredit: typeof s.showCredit === 'boolean' ? s.showCredit : true,
    };
  }

  // ---------------------------------------------------------------- remembered clients and items

  const norm = (x) => String(x || '').trim().toLowerCase();
  const newestFirst = (docs) => docs.slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

  /** Clients from past documents, newest details first, one per name. */
  function knownClients(documents, excludeId) {
    const seen = new Map();
    newestFirst(documents).forEach((d) => {
      if (d.id === excludeId) return;
      const key = norm(d.client && d.client.name);
      if (key && !seen.has(key)) seen.set(key, { ...d.client });
    });
    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Items from past documents: description and the price last used. */
  function knownItems(documents, excludeId) {
    const seen = new Map();
    newestFirst(documents).forEach((d) => {
      if (d.id === excludeId) return;
      d.lines.forEach((l) => {
        const key = norm(l.description);
        if (key && !seen.has(key)) seen.set(key, { description: l.description.trim(), price: l.price });
      });
    });
    return Array.from(seen.values()).sort((a, b) => a.description.localeCompare(b.description));
  }

  function findByName(list, field, value) {
    const key = norm(value);
    return key ? list.find((x) => norm(x[field]) === key) || null : null;
  }

  /**
   * What clients owe: invoices marked sent with a balance left, grouped by
   * currency because amounts in different currencies can't be added up.
   */
  function owed(documents, totalsFn, todayIso) {
    const groups = new Map();
    documents.forEach((d) => {
      if (d.type !== 'invoice' || d.status !== 'sent') return;
      const t = totalsFn(d);
      if (!(t.balance > 0)) return;
      const g = groups.get(d.currency) || { currency: d.currency, unpaid: 0, unpaidCount: 0, overdue: 0, overdueCount: 0 };
      g.unpaid += t.balance;
      g.unpaidCount++;
      if (d.dueDate && d.dueDate < todayIso) { g.overdue += t.balance; g.overdueCount++; }
      groups.set(d.currency, g);
    });
    return Array.from(groups.values()).sort((a, b) => b.unpaidCount - a.unpaidCount || a.currency.localeCompare(b.currency));
  }

  /** A ready-to-send email for a document. fmtMoney and fmtDate format values. */
  // Same rule as the reminders: a person's first name, a business's whole name.
  // Uses the reminders module when it's loaded, so the two always agree.
  function greetName(name) {
    const R = (typeof globalThis !== 'undefined' && globalThis.GetPaidReminders) || null;
    if (R && R.firstName) return R.firstName(name);
    try { return require('./reminders.js').firstName(name); } catch (_) { return name; }
  }

  function emailFor(d, t, fmtMoney, fmtDate) {
    const quote = d.type === 'quote';
    const kind = quote ? 'quote' : 'invoice';
    const from = d.from.name || '';
    const first = greetName((d.client.name || '').trim());
    const subject = `${quote ? 'Quote' : 'Invoice'} ${d.number}${from ? ` from ${from}` : ''}`;
    const lines = [first ? `Hi ${first},` : 'Hi,', ''];
    if (quote) {
      lines.push(`Please find attached quote ${d.number} for ${fmtMoney(t.total)}.`);
      if (d.dueDate) lines.push(`It's valid until ${fmtDate(d.dueDate)}.`);
      lines.push('', 'Let me know if you have any questions or would like to go ahead.');
    } else {
      lines.push(`Please find attached invoice ${d.number} for ${fmtMoney(t.balance)}.`);
      if (d.dueDate && d.dueDate === d.issueDate) lines.push("It's due on receipt.");
      else if (d.dueDate) lines.push(`It's due on ${fmtDate(d.dueDate)}.`);
      if (d.paymentInfo) lines.push('', 'How to pay:', d.paymentInfo);
      lines.push('', 'Thank you for your business.');
    }
    lines.push('', from ? `Best regards,\n${from}` : 'Best regards');
    return { subject, body: lines.join('\n'), kind };
  }

  function sanitizeState(data, locale) {
    data = data && typeof data === 'object' ? data : {};
    return {
      version: VERSION,
      settings: sanitizeSettings(data.settings, locale),
      documents: Array.isArray(data.documents) ? data.documents.map(sanitizeDoc) : [],
      currentId: str(data.currentId, 40),
    };
  }

  function load(storage, locale) {
    try {
      const raw = storage.getItem(KEY);
      return sanitizeState(raw ? JSON.parse(raw) : null, locale);
    } catch (_) {
      return sanitizeState(null, locale);
    }
  }

  /** Returns true when saved, false when the browser refused (e.g. storage full). */
  function save(storage, state) {
    try {
      storage.setItem(KEY, JSON.stringify(state));
      return true;
    } catch (_) {
      return false;
    }
  }

  function exportJSON(state) {
    return JSON.stringify({
      app: APP,
      version: VERSION,
      exportedAt: new Date().toISOString(),
      settings: state.settings,
      documents: state.documents,
    }, null, 2);
  }

  /**
   * Merge a backup into the current state. Documents with the same id are
   * replaced by the backup copy; everything else is kept.
   * Throws an Error with a readable message if the file isn't a backup.
   */
  function importJSON(text, state, locale) {
    let data;
    try { data = JSON.parse(text); } catch (_) { throw new Error('That file is not valid JSON.'); }
    if (!data || !APPS.includes(data.app) || !Array.isArray(data.documents)) {
      throw new Error('That file is not a Get Paid backup.');
    }
    const incoming = data.documents.map(sanitizeDoc);
    const byId = new Map(state.documents.map((d) => [d.id, d]));
    let added = 0;
    let replaced = 0;
    incoming.forEach((d) => {
      if (byId.has(d.id)) replaced++; else added++;
      byId.set(d.id, d);
    });
    const hasSettings = state.settings.business.name || state.documents.length;
    return {
      state: {
        version: VERSION,
        settings: hasSettings ? state.settings : sanitizeSettings(data.settings, locale),
        documents: Array.from(byId.values()),
        currentId: state.currentId,
      },
      added,
      replaced,
    };
  }

  return {
    KEY,
    INVOICE_STATUS,
    QUOTE_STATUS,
    guessCurrency,
    regionOf,
    currencyForRegion,
    knownClients,
    knownItems,
    findByName,
    owed,
    emailFor,
    newId: id,
    defaultSettings,
    sanitizeDoc,
    sanitizeState,
    load,
    save,
    exportJSON,
    importJSON,
  };
});

/*
 * Get Paid — core math.
 * Part of Small Business Kit. MIT License.
 *
 * All money is handled as whole numbers of the currency's minor unit
 * (cents, pence, yen...) using BigInt, so there are no floating point
 * surprises like 0.1 + 0.2 = 0.30000000000000004.
 *
 * Works in the browser (window.InvoiceCalc) and in Node (require()).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.InvoiceCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Exact intermediate amounts carry P extra digits below the minor unit.
  const P = 10;
  const E = 10n ** BigInt(P);
  // Tax rates are percentages with up to 6 decimals, so as a fraction
  // they have at most 8 decimals: rate = n / D.
  const RATE_DECIMALS = 6;
  const D = 10n ** 8n;
  const MAX_INPUT_DECIMALS = 8;

  const pow10 = (n) => 10n ** BigInt(n);
  const abs = (n) => (n < 0n ? -n : n);
  const min = (a, b) => (a < b ? a : b);
  const max = (a, b) => (a > b ? a : b);

  /** Divide two BigInts, rounding half away from zero. */
  function divRound(n, d) {
    if (d === 0n) throw new RangeError('Division by zero');
    const q = n / d;
    const r = n % d;
    if (r === 0n) return q;
    if (2n * abs(r) >= abs(d)) return q + ((n < 0n) !== (d < 0n) ? -1n : 1n);
    return q;
  }

  /**
   * Parse a plain decimal ("12", "-3.5", ".25", 4.2) into { v, s }
   * meaning v / 10^s. Returns null for empty or invalid input.
   * More than 8 decimals are rounded to 8.
   */
  function parseDecimal(input, maxDecimals = MAX_INPUT_DECIMALS) {
    if (input === null || input === undefined) return null;
    let str;
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) return null;
      str = String(input);
      if (/e/i.test(str)) str = input.toFixed(12);
    } else if (typeof input === 'string') {
      str = input.trim();
    } else if (typeof input === 'bigint') {
      return { v: input, s: 0 };
    } else {
      return null;
    }
    const m = /^([+-])?(\d*)(?:\.(\d*))?$/.exec(str);
    if (!m) return null;
    const intPart = m[2] || '';
    let frac = m[3] || '';
    if (intPart === '' && frac === '') return null;
    let v = BigInt((intPart || '0') + frac);
    let s = frac.length;
    if (s > maxDecimals) {
      v = divRound(v, pow10(s - maxDecimals));
      s = maxDecimals;
    }
    if (m[1] === '-') v = -v;
    return { v, s };
  }

  /**
   * Turn an amount the way people type it ("1,200", "$1,200.50",
   * "1 200,50", "1.200,50", "12,5") into a plain decimal string
   * ("1200", "1200.50", "1200.50", "1200.50", "12.5"). Returns '' for
   * empty input and null when it can't be read as a number.
   * A single comma followed by exactly three digits is read as a thousands
   * separator, because prices like "1,200" are far more common than "1.2"
   * written that way. A single dot is always the decimal point.
   */
  function normalizeAmount(input) {
    if (input === null || input === undefined) return '';
    let str = String(input).replace(/[\s\u00a0\u202f']/g, '');
    // Drop currency signs and codes around the number.
    if (str === '') return '';
    str = str.replace(/^[^\d.,+-]+/, '').replace(/[^\d.,]+$/, '');
    if (str === '') return null;
    let sign = '';
    if (/^[+-]/.test(str)) { sign = str[0] === '-' ? '-' : ''; str = str.slice(1); }
    if (!/^[\d.,]+$/.test(str)) return null;
    const lastComma = str.lastIndexOf(',');
    const lastDot = str.lastIndexOf('.');
    let out;
    if (lastComma >= 0 && lastDot >= 0) {
      const decSep = lastComma > lastDot ? ',' : '.';
      const thouSep = decSep === ',' ? '.' : ',';
      const parts = str.split(decSep);
      if (parts.length !== 2) return null;
      out = `${parts[0].split(thouSep).join('')}.${parts[1]}`;
      if (parts[1].includes(thouSep)) return null;
    } else if (lastComma >= 0 || lastDot >= 0) {
      const sep = lastComma >= 0 ? ',' : '.';
      const parts = str.split(sep);
      const groupsOfThree = parts.length > 1 && parts.slice(1).every((g) => g.length === 3) && parts[0].length > 0;
      if (parts.length > 2) {
        if (!groupsOfThree) return null;
        out = parts.join('');
      } else if (sep === ',' && groupsOfThree && parts[0] !== '0') {
        out = parts.join('');
      } else {
        out = `${parts[0]}.${parts[1]}`;
      }
    } else {
      out = str;
    }
    return parseDecimal(sign + out) ? sign + out : null;
  }

  const ZERO = { v: 0n, s: 0 };
  const dec = (x, maxDecimals) => parseDecimal(x, maxDecimals) || ZERO;

  /** Clamp a decimal between lo and hi (given as plain numbers). */
  function clampDec(d, lo, hi) {
    const scale = pow10(d.s);
    if (d.v < BigInt(lo) * scale) return { v: BigInt(lo), s: 0 };
    if (d.v > BigInt(hi) * scale) return { v: BigInt(hi), s: 0 };
    return d;
  }

  /** Convert a decimal to whole minor units, rounding half away from zero. */
  function toMinor(d, digits) {
    return divRound(d.v * pow10(digits), pow10(d.s));
  }

  /** Number of decimals a currency uses (USD 2, JPY 0, KWD 3). */
  function minorDigits(currency) {
    try {
      const fmt = new Intl.NumberFormat('en', { style: 'currency', currency });
      return fmt.resolvedOptions().maximumFractionDigits;
    } catch (_) {
      return 2;
    }
  }

  function isValidCurrency(code) {
    if (typeof code !== 'string' || !/^[A-Za-z]{3}$/.test(code)) return false;
    try {
      new Intl.NumberFormat('en', { style: 'currency', currency: code });
      return true;
    } catch (_) {
      return false;
    }
  }

  /** qty × unit price, rounded to minor units. */
  function lineGross(qty, price, digits) {
    const q = dec(qty);
    const p = dec(price);
    return divRound(q.v * p.v * pow10(digits), pow10(q.s + p.s));
  }

  /** pct% of a minor-unit amount, rounded to minor units. */
  function percentOf(amount, pct) {
    return divRound(amount * pct.v, 100n * pow10(pct.s));
  }

  /** A tax rate as a numerator over D (rate = n / D). */
  function rateNumerator(rate) {
    const r = clampDec(dec(rate, RATE_DECIMALS), 0, 1000);
    return r.v * pow10(8 - r.s - 2);
  }

  /**
   * Split `total` across weights in proportion, so the parts always add
   * up to exactly `total` (largest remainder method).
   */
  function allocate(total, weights) {
    const sum = weights.reduce((a, w) => a + w, 0n);
    if (sum <= 0n || total === 0n) return weights.map(() => 0n);
    const parts = weights.map((w) => (total * w) / sum);
    const rems = weights.map((w, i) => ({ i, r: abs(total * w - parts[i] * sum) }));
    let left = total - parts.reduce((a, p) => a + p, 0n);
    const step = left < 0n ? -1n : 1n;
    rems.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
    for (let k = 0; left !== 0n && k < rems.length; k++) {
      if (weights[rems[k].i] === 0n) continue;
      parts[rems[k].i] += step;
      left -= step;
    }
    return parts;
  }

  /** Round an exact amount (minor units × E) to minor units. */
  const roundExact = (x) => divRound(x, E);

  /**
   * Work out every total for a document.
   *
   * doc = {
   *   currency: 'USD',
   *   taxMode: 'exclusive' | 'inclusive',   // do prices include tax?
   *   rounding: 'document' | 'line',        // where tax is rounded
   *   taxes: [{ id, name, rate: '13', compound: false }],
   *   lines: [{ qty, price, discountPct, taxIds: [] }],
   *   docDiscount: { type: 'percent' | 'amount', value },
   *   paid
   * }
   *
   * Every amount returned is a Number of minor units.
   */
  function computeTotals(doc) {
    const currency = doc && isValidCurrency(doc.currency) ? doc.currency.toUpperCase() : 'USD';
    const digits = minorDigits(currency);
    const inclusive = doc.taxMode === 'inclusive';
    const perLine = doc.rounding === 'line';
    const taxes = (doc.taxes || []).map((t) => ({
      id: String(t.id),
      name: String(t.name || ''),
      rate: t.rate,
      n: rateNumerator(t.rate),
      compound: !!t.compound,
    }));
    const lines = doc.lines || [];

    // 1. Line amounts after each line's own discount.
    const rows = lines.map((l) => {
      const gross = lineGross(l.qty, l.price, digits);
      const pct = clampDec(dec(l.discountPct), 0, 100);
      const discount = percentOf(gross, pct);
      return { gross, discount, net: gross - discount };
    });
    const subtotal = rows.reduce((a, r) => a + r.net, 0n);

    // 2. Document discount, spread over the lines with a positive amount.
    const weights = rows.map((r) => max(r.net, 0n));
    const positive = weights.reduce((a, w) => a + w, 0n);
    const dd = (doc.docDiscount && doc.docDiscount.value !== undefined) ? doc.docDiscount : { type: 'percent', value: 0 };
    let docDiscount;
    if (dd.type === 'amount') {
      docDiscount = min(max(toMinor(dec(dd.value), digits), 0n), positive);
    } else {
      docDiscount = percentOf(positive, clampDec(dec(dd.value), 0, 100));
    }
    const alloc = allocate(docDiscount, weights);

    // 3. Taxes per line, kept exact (minor units × E) until rounding.
    const taxExact = {};
    const taxBaseExact = {};
    taxes.forEach((t) => { taxExact[t.id] = 0n; taxBaseExact[t.id] = 0n; });
    const taxRounded = {};
    taxes.forEach((t) => { taxRounded[t.id] = 0n; });

    rows.forEach((row, i) => {
      const line = lines[i];
      row.docDiscount = alloc[i];
      row.amount = row.net - alloc[i];
      const ids = new Set((line.taxIds || []).map(String));
      const applied = taxes.filter((t) => ids.has(t.id));
      const simple = applied.filter((t) => !t.compound);
      const compound = applied.filter((t) => t.compound);
      const nS = simple.reduce((a, t) => a + t.n, 0n);
      const nC = compound.reduce((a, t) => a + t.n, 0n);

      let baseE = row.amount * E;
      if (inclusive && applied.length) {
        baseE = divRound(row.amount * E * D * D, (D + nS) * (D + nC));
      }
      row.taxes = {};
      let simpleSumE = 0n;
      simple.forEach((t) => {
        const tx = divRound(baseE * t.n, D);
        simpleSumE += tx;
        row.taxes[t.id] = tx;
        taxBaseExact[t.id] += baseE;
      });
      const compBaseE = baseE + simpleSumE;
      compound.forEach((t) => {
        row.taxes[t.id] = divRound(compBaseE * t.n, D);
        taxBaseExact[t.id] += compBaseE;
      });
      Object.keys(row.taxes).forEach((id) => {
        taxExact[id] += row.taxes[id];
        if (perLine) taxRounded[id] += roundExact(row.taxes[id]);
      });
    });

    if (!perLine) taxes.forEach((t) => { taxRounded[t.id] = roundExact(taxExact[t.id]); });

    const taxTotal = taxes.reduce((a, t) => a + taxRounded[t.id], 0n);
    const amountSum = rows.reduce((a, r) => a + r.amount, 0n);
    const total = inclusive ? amountSum : amountSum + taxTotal;
    const net = inclusive ? amountSum - taxTotal : amountSum;
    const paid = max(toMinor(dec(doc.paid), digits), 0n);

    const N = Number;
    return {
      currency,
      digits,
      taxMode: inclusive ? 'inclusive' : 'exclusive',
      rounding: perLine ? 'line' : 'document',
      lines: rows.map((r) => ({
        gross: N(r.gross),
        discount: N(r.discount),
        net: N(r.net),
        docDiscount: N(r.docDiscount),
        amount: N(r.amount),
      })),
      subtotal: N(subtotal),
      docDiscount: N(docDiscount),
      net: N(net),
      taxes: taxes
        .filter((t) => taxBaseExact[t.id] !== 0n || taxRounded[t.id] !== 0n)
        .map((t) => ({
          id: t.id,
          name: t.name,
          rate: String(t.rate),
          compound: t.compound,
          base: N(roundExact(taxBaseExact[t.id])),
          amount: N(taxRounded[t.id]),
        })),
      taxTotal: N(taxTotal),
      total: N(total),
      paid: N(paid),
      balance: N(total - paid),
    };
  }

  /** Format minor units as money, e.g. 123456 USD -> "$1,234.56". */
  function formatMoney(minor, currency, locale) {
    const code = isValidCurrency(currency) ? currency.toUpperCase() : 'USD';
    const digits = minorDigits(code);
    let n = BigInt(Math.round(Number(minor) || 0));
    const neg = n < 0n;
    if (neg) n = -n;
    const scale = pow10(digits);
    const whole = (n / scale).toString();
    const frac = digits ? (n % scale).toString().padStart(digits, '0') : '';
    const plain = (neg ? '-' : '') + whole + (digits ? '.' + frac : '');
    let fmt;
    try {
      fmt = new Intl.NumberFormat(locale || undefined, {
        style: 'currency',
        currency: code,
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
    } catch (_) {
      fmt = new Intl.NumberFormat(undefined, { style: 'currency', currency: code });
    }
    // Intl accepts decimal strings (exact) in current engines.
    try { return fmt.format(plain); } catch (_) { return fmt.format(Number(plain)); }
  }

  /** Add days to a yyyy-mm-dd date. Returns '' for invalid input. */
  function addDays(iso, days) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    const n = Number(days);
    if (!m || !Number.isFinite(n)) return '';
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]) + Math.trunc(n) * 86400000;
    return new Date(t).toISOString().slice(0, 10);
  }

  /** Next document number for a prefix: ['INV-0007'] -> 'INV-0008'. */
  function nextNumber(prefix, existing, pad = 4) {
    const pre = String(prefix || '');
    let top = 0;
    let width = pad;
    (existing || []).forEach((num) => {
      const s = String(num || '');
      if (!s.startsWith(pre)) return;
      const m = /^(\d+)$/.exec(s.slice(pre.length));
      if (!m) return;
      top = Math.max(top, parseInt(m[1], 10));
      width = Math.max(width, m[1].length);
    });
    return pre + String(top + 1).padStart(width, '0');
  }

  return {
    parseDecimal,
    normalizeAmount,
    divRound,
    minorDigits,
    isValidCurrency,
    lineGross,
    allocate,
    computeTotals,
    formatMoney,
    addDays,
    nextNumber,
  };
});

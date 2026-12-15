/*
 * Get Paid — the reminder schedule and its wording.
 *
 * A reminder is never sent by the app. The owner sees each one, edits it if
 * they like, sends it from their own email, then marks it as sent here.
 * The wording starts friendly and gets firmer, but never rude, and it never
 * adds late fees or threats the owner didn't write themselves.
 * Part of Small Business Kit. MIT License.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GetPaidReminders = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // offset: days after the due date (negative = before it).
  const STAGES = [
    { id: 'before', offset: -3, tone: 'friendly', label: '3 days before it\'s due' },
    { id: 'due', offset: 0, tone: 'friendly', label: 'On the due date' },
    { id: 'late7', offset: 7, tone: 'polite', label: '1 week late' },
    { id: 'late14', offset: 14, tone: 'firm', label: '2 weeks late' },
    { id: 'late30', offset: 30, tone: 'final', label: '30 days late' },
  ];

  const TONE_LABEL = { friendly: 'Friendly', polite: 'Polite nudge', firm: 'Firm', final: 'Final notice' };

  function toUTC(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }
  function addDays(iso, days) {
    const t = new Date(toUTC(iso) + days * 86400000);
    return t.toISOString().slice(0, 10);
  }
  /** Whole days from dueIso to todayIso (positive when late). */
  function daysLate(dueIso, todayIso) {
    if (!dueIso || !todayIso) return 0;
    return Math.round((toUTC(todayIso) - toUTC(dueIso)) / 86400000);
  }

  /**
   * The schedule for one invoice:
   * [{ id, label, tone, date, state }], state is one of
   *   'sent'     the owner marked this reminder as sent
   *   'due'      the one to send now (only ever one)
   *   'passed'   its day passed and a later one replaces it
   *   'upcoming' not yet
   * Returns [] for quotes, drafts and anything not owed.
   */
  function plan(doc, todayIso, balance) {
    if (!doc || doc.type !== 'invoice' || doc.status !== 'sent' || !(balance > 0) || !doc.dueDate) return [];
    const sent = new Map((doc.reminders || []).map((r) => [r.stage, r.date]));
    // With "due on receipt" there's no "before it's due" reminder.
    const onReceipt = doc.issueDate && daysLate(doc.issueDate, doc.dueDate) <= 3;
    const rows = STAGES
      .filter((s) => !(s.id === 'before' && onReceipt))
      // Due the day it was sent: the invoice email already said so, so the
      // first reminder waits until it's a week late.
      .filter((s) => !(s.id === 'due' && doc.issueDate && doc.issueDate === doc.dueDate))
      .map((s) => ({ ...s, date: addDays(doc.dueDate, s.offset), state: sent.has(s.id) ? 'sent' : 'upcoming', sentOn: sent.get(s.id) || '' }));
    // Of the stages whose day has come and that weren't sent, only the latest is due.
    let dueIndex = -1;
    rows.forEach((r, i) => { if (r.state !== 'sent' && r.date <= todayIso) dueIndex = i; });
    // A reminder sent later than an earlier stage covers that stage.
    const lastSent = rows.reduce((a, r, i) => (r.state === 'sent' ? i : a), -1);
    rows.forEach((r, i) => {
      if (r.state === 'sent') return;
      if (i === dueIndex && i > lastSent) r.state = 'due';
      else if (r.date <= todayIso) r.state = 'passed';
    });
    return rows;
  }

  function next(doc, todayIso, balance) {
    return plan(doc, todayIso, balance).find((r) => r.state === 'due') || null;
  }

  /**
   * Invoices to chase, most overdue first, then biggest balance first.
   * totalsFn(doc) must return { balance } in minor units.
   */
  function chaseList(documents, totalsFn, todayIso) {
    return documents
      .filter((d) => d.type === 'invoice' && d.status === 'sent' && d.dueDate)
      .map((d) => ({ doc: d, balance: totalsFn(d).balance, late: daysLate(d.dueDate, todayIso) }))
      .filter((x) => x.balance > 0)
      .map((x) => ({ ...x, reminder: next(x.doc, todayIso, x.balance) }))
      .sort((a, b) => b.late - a.late || b.balance - a.balance);
  }

  // Words that mark a business rather than a person, so "Riverside Cafe"
  // gets "Hi Riverside Cafe," and not "Hi Riverside,".
  const BUSINESS_WORDS = /\b(inc|ltd|llc|llp|plc|corp|co|company|limited|gmbh|pty|group|studio|services?|cafe|café|coffee|bakery|restaurant|bistro|bar|pub|kitchen|catering|deli|shop|store|market|salon|spa|barber|gym|fitness|clinic|dental|pharmacy|plumbing|electric|construction|contracting|builders|roofing|landscaping|cleaning|consulting|agency|partners|associates|solutions|design|media|marketing|realty|properties|school|academy|church|foundation|society|association|club|hotel|inn|farm|farms|garage|auto|motors|trust|bank|centre|center|office|department|team|the)\b/i;

  const firstName = (name) => {
    const n = String(name || '').trim().replace(/\s+/g, ' ');
    // A company name reads better whole; a person's name uses the first word.
    if (!n) return '';
    const words = n.split(' ');
    if (words.length === 1 || words.length > 3) return n;
    if (BUSINESS_WORDS.test(n) || /[0-9&@/]/.test(n)) return n;
    if (/^(mr|mrs|ms|miss|mx|dr|prof)\.?$/i.test(words[0])) return n;
    return words[0];
  };

  /**
   * Reminder wording.
   * ctx: { tone, number, amount, dueDate, late, client, business, paymentInfo }
   * amount and dueDate are already formatted for display.
   */
  function draft(ctx) {
    const hi = ctx.client ? `Hi ${firstName(ctx.client)},` : 'Hi,';
    const inv = `invoice ${ctx.number}`;
    const pay = ctx.paymentInfo ? ['', 'How to pay:', ctx.paymentInfo] : [];
    const sign = ['', ctx.business ? `Thanks,\n${ctx.business}` : 'Thanks'];
    const days = Math.max(0, ctx.late || 0);
    const dayWord = days === 1 ? '1 day' : `${days} days`;
    let subject;
    let body;
    switch (ctx.tone) {
      case 'polite':
        subject = `Reminder: ${inv} is now overdue`;
        body = [hi, '', `Just checking in on ${inv} for ${ctx.amount}, which was due on ${ctx.dueDate}.`,
          'It may have slipped through, so I\'ve attached it again. Could you let me know when you expect to pay?', ...pay];
        break;
      case 'firm':
        subject = `Overdue: ${inv} (${dayWord} late)`;
        body = [hi, '', `${inv[0].toUpperCase()}${inv.slice(1)} for ${ctx.amount} is now ${dayWord} past its due date of ${ctx.dueDate}, and I haven't received payment yet.`,
          'Please arrange payment this week, or reply to let me know if there\'s a problem with the invoice so we can sort it out.', ...pay];
        break;
      case 'final':
        subject = `Final reminder: ${inv} is ${dayWord} overdue`;
        body = [hi, '', `This is a final reminder that ${inv} for ${ctx.amount} is ${dayWord} overdue. It was due on ${ctx.dueDate}.`,
          'I\'ve sent a few reminders and haven\'t heard back. Please pay the balance within 7 days, or contact me today to agree a payment plan.',
          'If I don\'t hear from you, I\'ll need to look at next steps to recover the amount.', ...pay];
        break;
      default: {
        const dueNow = (ctx.late || 0) >= 0;
        subject = dueNow ? `${inv[0].toUpperCase()}${inv.slice(1)} is due today` : `Friendly reminder: ${inv} is due on ${ctx.dueDate}`;
        body = [hi, '', dueNow
          ? `A quick reminder that ${inv} for ${ctx.amount} is due today.`
          : `A quick reminder that ${inv} for ${ctx.amount} is due on ${ctx.dueDate}.`,
        'I\'ve attached it again for easy reference.', ...pay];
      }
    }
    return { subject, body: [...body, ...sign].join('\n') };
  }

  /**
   * The request to an AI model to rewrite a reminder. Names and amounts are
   * swapped for placeholders, so the model only sees the shape of the message.
   */
  function aiPrompt(ctx, notes) {
    const ph = { [ctx.client || '\u0000']: '[CLIENT]', [ctx.business || '\u0000']: '[BUSINESS]', [ctx.amount || '\u0000']: '[AMOUNT]', [ctx.number || '\u0000']: '[INVOICE]' };
    let base = draft(ctx);
    let text = `${base.subject}\n\n${base.body}`;
    Object.entries(ph).forEach(([real, tag]) => { if (real !== '\u0000') text = text.split(real).join(tag); });
    if (ctx.paymentInfo) text = text.split(ctx.paymentInfo).join('[HOW TO PAY]');
    if (ctx.client) text = text.split(firstName(ctx.client)).join('[CLIENT]');
    base = null;
    const system = [
      'You help a small business owner write payment reminder emails to their own clients.',
      'Rewrite the draft so it sounds like a real person, stays courteous and is clear about what is owed.',
      'Keep every placeholder in square brackets exactly as written. Do not invent amounts, dates, fees, interest, legal threats or promises.',
      'Reply with the subject on the first line, a blank line, then the email body. No other commentary.',
    ].join(' ');
    const tone = TONE_LABEL[ctx.tone] || 'Friendly';
    const prompt = `Tone: ${tone}. The invoice is ${ctx.late > 0 ? `${ctx.late} days late` : 'not late yet'}.${notes ? ` The owner adds: ${String(notes).slice(0, 500)}` : ''}\n\nDraft:\n${text}`;
    return { system, prompt };
  }

  /** Put the real values back into an AI answer. Returns { subject, body }. */
  function fromAI(answer, ctx) {
    let t = String(answer || '').replace(/\r/g, '').trim();
    const put = (tag, val) => { t = t.split(tag).join(val || ''); };
    put('[CLIENT]', firstName(ctx.client));
    put('[BUSINESS]', ctx.business);
    put('[AMOUNT]', ctx.amount);
    put('[INVOICE]', ctx.number);
    put('[HOW TO PAY]', ctx.paymentInfo);
    const lines = t.split('\n');
    const subject = lines.shift().replace(/^subject:\s*/i, '').trim();
    while (lines.length && !lines[0].trim()) lines.shift();
    return { subject, body: lines.join('\n').trim() };
  }

  return { STAGES, TONE_LABEL, addDays, daysLate, plan, next, chaseList, firstName, draft, aiPrompt, fromAI };
});

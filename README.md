# Get Paid

Free invoices and late payment reminders for small businesses, in any currency.
No account, no server, no tracking. Everything you type stays on your device.

**[Open Get Paid](https://swethasubbs-creator.github.io/get-paid/)** · Part of [Small Business Kit](https://swethasubbs-creator.github.io/small-business-kit/), a set of free tools for small businesses.

[Watch the 15-second video](assets/video/launch-15s.mp4) (MP4, 0.5 MB, music and no speech). It also plays on the Get Paid page.

## Who it's for

Freelancers, trades, consultants, cleaners, tutors, small shops and studios: anyone who sends invoices to clients and wants to be paid on time without signing up for accounting software or a monthly plan.

It isn't bookkeeping software. It doesn't do payroll, expenses or bank feeds, and it doesn't take card payments. It makes the invoice, tells you who owes you, and helps you ask.

## Quick start

1. **[Open Get Paid](https://swethasubbs-creator.github.io/get-paid/)** in any modern browser, on your phone or computer.
2. **Set up your business once:** your name, logo, currency, tax and how clients pay you. You can press **Skip for now** and come back through **Business details**.
3. **New invoice:** who it's for, what it's for, and how to pay. Clients and items you've used before fill in as you type.
4. **Preview**, then **Save PDF** (your browser's print dialog makes the file on your device).
5. **Send:** copy the ready email or open your email app, send it from your own account, then press **Mark as sent**.
6. When the money arrives, press **Mark as paid**. Until then, the reminders for that invoice show what to send and when.

## Why this one

Making an invoice is easy, and plenty of free tools do it. The hard part is getting paid on time. In QuickBooks' 2026 small business survey, 59% of owners had invoices more than 30 days overdue, and invoices due on receipt were far less likely to run late than ones on 30-day terms.

So Get Paid is built around what happens after you send:

- **Due on receipt by default.** You can still pick 7, 14, 30 or 60 days.
- **What you're owed, at a glance.** Unpaid and overdue totals, and a list of who to chase, most overdue first.
- **A reminder schedule.** Friendly before it's due, a polite nudge at one week, firm at two weeks, a final reminder at 30 days. Each one is ready to send with the right amount, invoice number and how to pay.
- **You send everything yourself.** Get Paid never emails anyone. It gives you the PDF and a ready email to send from your own account, and you mark it as sent.

## What it does

- **Set up once.** Your business name, logo, currency, tax rates and how you get paid fill in on every invoice.
- **Three steps.** Who it's for, what it's for, how to get paid. Everything else is under "More options".
- **Remembers clients and items.** Start typing a client's name and their email and address fill in. Items fill in the price you used last.
- **Common tax rates, one tap.** Suggested rates for your country (VAT, GST, HST, sales tax), or your own. Two taxes at once, or one charged on top of another.
- **Any currency,** with the right decimals (yen has none, dinar has three) and the number style your clients expect.
- **Quotes too.** Turn an accepted quote into an invoice with one click.
- **PDF without an upload.** Your browser's print dialog makes the PDF on your device.
- **Phone first.** Big buttons, a bottom bar for Preview and Send, and it installs like an app.
- **Works offline.** After the first visit it opens without a connection.
- **Backup and restore.** One file with all your documents.

## Optional AI help with reminder wording

Off unless you turn it on, under **Business details > AI help**. Then a **Reword with AI** button appears on reminders, and you can tell it things like "they're a regular, keep it warm".

- **Your own key:** a Claude API key from your own Anthropic account. It's kept for this visit only unless you tick "Remember on this device".
- **A model on your own computer:** [Ollama](https://ollama.com), so nothing leaves your machine.

Before anything goes to the AI, your client's name, your business name, the amount, the invoice number and your payment details are swapped for placeholders like `[CLIENT]` and `[AMOUNT]`, then put back on your device. You read and edit the result before you send it.

## Your data

Documents, your business details and your logo are saved in this browser's local storage. The page's Content Security Policy blocks every network request except the two AI options above, and those only run when you turn AI on and press the button. There are no analytics. Clearing your browser data deletes your documents, so use **Download backup** now and then.

Already used the Invoice & Quote Builder? Get Paid is the same tool, renamed and grown up. Your saved invoices load as they were, and old backups restore.

## The money math

Every amount is a whole number of the currency's smallest unit, worked out with exact integer arithmetic, so `3 × 0.10` is always `0.30`. Discounts on the whole document are spread across items so tax is charged on what the client pays; tax is rounded once on the total by default, or per item if your tax office asks; tax-inclusive prices keep the total you typed. It's all in [`src/calc.js`](src/calc.js), with tests.

Get Paid does the arithmetic. It doesn't know your local tax rules, so check rates and invoice requirements with your tax office or accountant. Reminder wording is a starting point, not legal advice.

## Run it yourself

No build step. Any static file server works:

```sh
git clone https://github.com/Swethasubbs-creator/get-paid.git
cd get-paid
npx serve .            # or: python3 -m http.server 8080
```

To publish your own copy, fork the repo and turn on GitHub Pages with **Settings > Pages > Source: GitHub Actions**.

## Tests

```sh
npm install   # only needed for the in-browser tests
npm test
```

The tests cover the money math, saving and backups, remembered clients and items, the reminder schedule and its wording (including that the AI never sees names or amounts), the AI settings, and the real page driven in a simulated browser.

## Project layout

```
index.html          the page
assets/kit.css      Small Business Kit design tokens (shared by every tool)
assets/app.css      this tool's layout and the printable page
src/calc.js         money math
src/store.js        saving, backups, remembered clients and items, what's owed
src/presets.js      common tax rates by country
src/reminders.js    the reminder schedule and its wording
src/kit-ai.js       optional AI (your own key or a local model), shared by Small Business Kit tools
src/app.js          the page itself
sw.js               offline support
```

## Common questions

**Is it really free?** Yes. It's open source under the MIT license. There's no paid tier and no account.

**Where are my invoices kept?** In your browser's local storage on the device you used. They don't sync between devices. To move them, use **Download backup** on one device and **Restore backup** on the other.

**Does it send emails for me?** No. It writes the email; you send it from your own account. That keeps your client list off anyone's server, and replies come straight to you.

**Can I use it in my country?** The math works in any currency, and there are suggested tax rates for a number of countries. Invoice rules differ by country, so check what yours must show.

**What happens if I clear my browser data?** Your documents are deleted. Download a backup now and then.

**Do I need AI?** No. Everything works without it. AI only rewords reminders, only if you turn it on, and never sees names or amounts.

## Roadmap

These are ideas, not promises, and the order may change with feedback from owners who test it:

- Translations, starting with the reminder wording
- CSV export for your bookkeeper
- Recurring invoices
- A payment QR code on the printed page
- More tax presets, each with a source link

## Contributing

Ideas, bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Good first issues:

1. **Translate the interface,** starting with the reminder wording.
2. **More tax presets,** with a source link for each rate.
3. **CSV export** of all invoices for your bookkeeper.
4. **Recurring invoices:** "make next month's invoice" from an existing one.
5. **A payment QR code** on the printed page, made in the browser.

## License

[MIT](LICENSE)

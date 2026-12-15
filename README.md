# Invoice & Quote Builder

Make clean invoices and quotes in any currency, with your own tax rates, and save them as PDF.
No account, no server, no tracking. Everything you type stays in your own browser.

**[Open the app](https://swethasubbs-creator.github.io/invoice-quote-builder/)** · Part of [Small Business Kit](https://github.com/Swethasubbs-creator), a set of free tools for small businesses.

## What it does

- **Invoices and quotes.** Number them automatically (`INV-0001`, `Q-0001`), track status, and turn an accepted quote into an invoice with one click.
- **Any currency.** Every ISO currency, with the right decimals (yen has none, dinar has three) and the number style your clients expect.
- **Your taxes, not ours.** Add the taxes you charge (VAT, GST, HST, sales tax, two at once, or one charged on top of another), tick which items they apply to, and choose whether your prices already include tax.
- **Discounts and deposits.** Per item or on the whole document. Deposits show a balance due.
- **PDF without an upload.** Uses your browser's print dialog, so the PDF is made on your device.
- **Works offline.** After the first visit it opens without a connection. You can also download the folder and open `index.html`.
- **Backup and restore.** One JSON file with all your documents, so you can move to another computer.

## Your data

Documents, your business details and your logo are saved in this browser's local storage. Nothing is sent anywhere: the page blocks network requests with a Content Security Policy, and there are no analytics.

That also means clearing your browser data deletes your documents. Use **Download backup** now and then.

## The money math

Money is never stored as a floating point number. Every amount is a whole number of the currency's smallest unit, worked out with exact integer arithmetic, so `3 × 0.10` is always `0.30`.

- Item amount = quantity × unit price, minus the item discount.
- A discount on the whole document is spread across items in proportion to their amounts, so tax is charged on what the client actually pays. The pieces always add up to the exact discount.
- Tax is rounded once on the total by default, or on each item if your tax office asks for that.
- A tax marked **Charge on top of other taxes** is worked out on the price plus the other taxes on that item.
- With **prices already include tax**, the total stays exactly what you typed, and the tax inside it is shown underneath.
- Rounding is half away from zero (2.345 becomes 2.35).

All of this lives in [`src/calc.js`](src/calc.js) and is covered by tests.

This tool does the arithmetic. It doesn't know your local tax rules, so check rates and invoice requirements with your tax office or accountant.

## Run it yourself

No build step. Any static file server works:

```sh
git clone https://github.com/Swethasubbs-creator/invoice-quote-builder.git
cd invoice-quote-builder
npx serve .            # or: python3 -m http.server 8080
```

Or double-click `index.html`. (Offline caching only switches on when it's served over http or https.)

To publish your own copy, fork the repo and turn on GitHub Pages with **Settings > Pages > Source: GitHub Actions**. The included workflow does the rest.

## Tests

```sh
npm install   # only needed for the in-browser tests
npm test
```

`tests/calc.test.cjs` covers the money math (currencies with 0, 2 and 3 decimals, stacked and compound taxes, tax-inclusive prices, both rounding modes, discount splitting). `tests/store.test.cjs` covers saving and backups. `tests/ui.test.cjs` drives the real page in a simulated browser.

## Project layout

```
index.html          the page
assets/kit.css      Small Business Kit design tokens and components (shared by every tool)
assets/app.css      this tool's layout and the printable page
src/calc.js         money math, no browser needed
src/store.js        saving, loading, backup and restore
src/app.js          the editor and live preview
sw.js               offline support
```

## Contributing

Ideas, bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

Good first issues, if you'd like to help:

1. **Translate the interface.** Move the visible text into a small strings file and add a second language.
2. **Banker's rounding.** Some countries round half to even. Add it as an option in `calc.js` with tests.
3. **More invoice styles.** A second print layout (for example a compact one with the logo on the right).
4. **CSV export.** A list of all invoices with number, client, date, total, paid and status, for your bookkeeper.
5. **Recurring invoices.** "Make next month's invoice" from an existing one.
6. **QR code for payment.** Optional QR with payment details on the printed page, made in the browser.

## License

[MIT](LICENSE)

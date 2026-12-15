# Contributing

Thanks for helping. This tool is used by people running real businesses, so the bar is: correct money, clear words, and nothing that leaves their device.

## Ground rules

- **No servers, accounts or trackers.** The app must keep working from a plain folder of files, offline.
- **No runtime dependencies.** Plain HTML, CSS and JavaScript. Dev tools for tests are fine.
- **Money stays exact.** Amounts are whole minor units (BigInt in `calc.js`). Don't introduce floating point money math.
- **Any change to the math comes with a test** that shows the before and after.
- **Accessible by default.** Every input has a label, everything works with a keyboard, and colours keep at least 4.5:1 contrast.
- **Plain words.** Write the interface for a shop owner, not an accountant or a developer.

## Getting set up

```sh
git clone https://github.com/Swethasubbs-creator/invoice-quote-builder.git
cd invoice-quote-builder
npm install
npm test
npx serve .
```

## Making a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the approach.
2. Create a branch, make the change, and add or update tests.
3. Run `npm test`.
4. If you changed any file the app loads, bump `VERSION` in `sw.js` so returning visitors get the update.
5. Open a pull request that says what changed and why. A screenshot helps for anything visual.

## Shared design

`assets/kit.css` is shared by every tool in Small Business Kit. If a change belongs in all tools (a colour, a button style), say so in the pull request and it will be copied across. Tool-specific styling goes in `assets/app.css`.

## Reporting a security problem

If you find a way for typed text to run as code, or for data to leave the browser, please open an issue titled "Security" without the details, and the maintainer will get in touch to arrange a private report.

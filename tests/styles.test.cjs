// Anything marked hidden must stay hidden in real browsers, even when a
// class gives it a display value. Without this rule the set-up panel stayed
// open and buttons meant to be hidden showed up.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('kit.css keeps hidden things hidden', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'assets', 'kit.css'), 'utf8');
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
});

'use strict';
// The short launch video stays light: it loads only when pressed and is never kept offline.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');

test('the launch video loads only when pressed and is described in words', () => {
  const doc = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')).window.document;
  const videos = doc.querySelectorAll('video');
  assert.equal(videos.length, 1);
  const v = videos[0];
  assert.ok(v.hasAttribute('controls'));
  assert.equal(v.getAttribute('preload'), 'none');
  assert.ok(!v.hasAttribute('autoplay'));
  const about = doc.getElementById(v.getAttribute('aria-describedby'));
  assert.ok(about && about.textContent.length > 60, 'a written description of the video');
  const poster = path.join(ROOT, v.getAttribute('poster'));
  assert.ok(fs.existsSync(poster), 'poster image exists');
  const src = path.join(ROOT, v.querySelector('source').getAttribute('src'));
  assert.ok(fs.statSync(src).size < 1.5 * 1024 * 1024, 'video stays small');
});

test('the offline cache leaves videos alone', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.ok(!/\.mp4'/.test(sw), 'no video in the precache list');
  assert.match(sw, /range/);
  assert.match(sw, /mp4\|webm/);
});

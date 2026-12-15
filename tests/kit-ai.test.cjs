'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const AI = require('../src/kit-ai.js');

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), size: () => m.size };
}

test('AI is off unless the owner turns it on', () => {
  const cfg = AI.load(memoryStorage(), memoryStorage());
  assert.equal(cfg.provider, 'none');
  assert.equal(AI.isReady(cfg), false);
  assert.throws(() => AI.buildRequest(cfg, { prompt: 'x' }), /turned off/);
});

test('a key is kept for this visit only, unless the owner asks to remember it', () => {
  const session = memoryStorage();
  const local = memoryStorage();
  AI.save({ provider: 'anthropic', apiKey: 'sk-ant-test-key-123' }, session, local);
  assert.equal(local.size(), 0);
  assert.equal(AI.load(session, local).apiKey, 'sk-ant-test-key-123');

  AI.save({ provider: 'anthropic', apiKey: 'sk-ant-test-key-123', remember: true }, session, local);
  assert.equal(session.size(), 0);
  assert.equal(AI.load(memoryStorage(), local).remember, true);

  AI.forget(session, local);
  assert.equal(AI.load(session, local).provider, 'none');
});

test('a "local" model address can only point at this computer', () => {
  assert.equal(AI.sanitize({ provider: 'ollama', ollamaUrl: 'https://evil.example' }).ollamaUrl, 'http://localhost:11434');
  assert.equal(AI.sanitize({ provider: 'ollama', ollamaUrl: 'http://127.0.0.1:8080' }).ollamaUrl, 'http://127.0.0.1:8080');
  assert.equal(AI.sanitize({ provider: 'something-else' }).provider, 'none');
});

test('the Claude request uses the owner key and asks for a fallback on a refusal', () => {
  const cfg = AI.sanitize({ provider: 'anthropic', apiKey: 'sk-ant-test-key-123' });
  const { url, init } = AI.buildRequest(cfg, { system: 'S', prompt: 'P' });
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.headers['x-api-key'], 'sk-ant-test-key-123');
  assert.equal(init.headers['anthropic-version'], '2023-06-01');
  const body = JSON.parse(init.body);
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(body.system, 'S');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'P' }]);
  assert.equal(body.fallbacks, 'default');
  assert.equal(init.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
});

test('answers, refusals and errors read plainly', async () => {
  const cfg = AI.sanitize({ provider: 'anthropic', apiKey: 'sk-ant-test-key-123' });
  const reply = (status, json) => async () => ({ status, json: async () => json });
  assert.equal(await AI.complete(cfg, { prompt: 'P' }, reply(200, { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: ' Hello ' }] })), 'Hello');
  await assert.rejects(AI.complete(cfg, { prompt: 'P' }, reply(200, { stop_reason: 'refusal', content: [] })), /declined/);
  await assert.rejects(AI.complete(cfg, { prompt: 'P' }, reply(401, { error: { message: 'bad key' } })), /API key/);
  await assert.rejects(AI.complete(cfg, { prompt: 'P' }, async () => { throw new Error('offline'); }), /internet/);

  const local = AI.sanitize({ provider: 'ollama' });
  assert.equal(await AI.complete(local, { prompt: 'P' }, reply(200, { message: { content: 'Hi there' } })), 'Hi there');
  await assert.rejects(AI.complete(local, { prompt: 'P' }, async () => { throw new Error('refused'); }), /Ollama/);
});

/*
 * Small Business Kit — optional AI help, shared by every tool.
 *
 * Off by default. Nothing is sent anywhere until the owner turns it on and
 * presses a button that asks the AI for something. Two choices:
 *   - "anthropic": the owner's own Claude API key, called straight from this
 *     browser. The key stays on this device: for this visit only, or saved on
 *     this device if they tick "Remember on this device".
 *   - "ollama": a model running on the owner's own computer (Ollama), so the
 *     text never leaves the machine.
 *
 * Plain fetch is used rather than an SDK because the tools are single static
 * pages with no build step and a strict Content-Security-Policy.
 * Part of Small Business Kit. MIT License.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KitAI = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KEY = 'sbk.ai.v1';
  const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
  const DEFAULT_MODEL = 'claude-opus-5-5';
  const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
  const DEFAULT_OLLAMA_MODEL = 'llama3.2';
  // Models that accept server-side fallbacks when a request is declined.
  const FALLBACK_MODELS = ['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'];

  function defaults() {
    return { provider: 'none', apiKey: '', model: DEFAULT_MODEL, ollamaUrl: DEFAULT_OLLAMA_URL, ollamaModel: DEFAULT_OLLAMA_MODEL, remember: false };
  }

  const s = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

  function sanitize(c) {
    c = c && typeof c === 'object' ? c : {};
    const d = defaults();
    const url = s(c.ollamaUrl, 200);
    return {
      provider: ['none', 'anthropic', 'ollama'].includes(c.provider) ? c.provider : 'none',
      apiKey: s(c.apiKey, 300),
      model: /^[a-z0-9.\-]{3,80}$/.test(s(c.model, 80)) ? s(c.model, 80) : d.model,
      // Only a model on this computer: anything else would send text elsewhere.
      ollamaUrl: /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(url) ? url : d.ollamaUrl,
      ollamaModel: /^[\w.:\-/]{1,80}$/.test(s(c.ollamaModel, 80)) ? s(c.ollamaModel, 80) : d.ollamaModel,
      remember: !!c.remember,
    };
  }

  function read(storage) {
    try { const raw = storage && storage.getItem(KEY); return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
  }

  /** Saved settings win over this-visit settings. */
  function load(session, local) {
    const saved = read(local);
    if (saved) return sanitize({ ...saved, remember: true });
    return sanitize(read(session));
  }

  function save(cfg, session, local) {
    const c = sanitize(cfg);
    const text = JSON.stringify(c);
    try {
      if (c.remember) { local.setItem(KEY, text); if (session) session.removeItem(KEY); } else {
        session.setItem(KEY, text);
        if (local) local.removeItem(KEY);
      }
      return true;
    } catch (_) { return false; }
  }

  function forget(session, local) {
    try { if (session) session.removeItem(KEY); if (local) local.removeItem(KEY); } catch (_) { /* nothing to do */ }
  }

  function isReady(cfg) {
    if (cfg.provider === 'anthropic') return cfg.apiKey.length > 10;
    return cfg.provider === 'ollama';
  }

  /** The HTTP request to make, as { url, init }. */
  function buildRequest(cfg, opts) {
    const system = String(opts.system || '');
    const prompt = String(opts.prompt || '');
    if (cfg.provider === 'anthropic') {
      const body = {
        model: cfg.model || DEFAULT_MODEL,
        max_tokens: opts.maxTokens || 2048,
        system,
        messages: [{ role: 'user', content: prompt }],
        // Short writing tasks: keep the model's thinking light and quick.
        output_config: { effort: 'low' },
      };
      const headers = {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      };
      if (FALLBACK_MODELS.includes(body.model)) {
        body.fallbacks = 'default';
        headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      }
      return { url: ANTHROPIC_URL, init: { method: 'POST', headers, body: JSON.stringify(body) } };
    }
    if (cfg.provider === 'ollama') {
      const body = {
        model: cfg.ollamaModel || DEFAULT_OLLAMA_MODEL,
        stream: false,
        messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      };
      return { url: `${cfg.ollamaUrl || DEFAULT_OLLAMA_URL}/api/chat`, init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } };
    }
    throw new Error('AI help is turned off.');
  }

  /** The text of a reply, or an Error with a message an owner can act on. */
  function parseResponse(cfg, status, json) {
    if (cfg.provider === 'anthropic') {
      if (status === 401) throw new Error('Claude did not accept that API key. Check it and try again.');
      if (status === 429) throw new Error('Claude says too many requests right now. Wait a minute and try again.');
      if (status >= 400 || !json) {
        const msg = json && json.error && json.error.message ? `: ${String(json.error.message).slice(0, 200)}` : '';
        throw new Error(`Claude returned an error (${status})${msg}`);
      }
      if (json.stop_reason === 'refusal') throw new Error('The AI declined this request. You can still use the ready-made text.');
      const text = (json.content || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('').trim();
      if (!text) throw new Error('The AI sent back an empty answer. Try again.');
      return text;
    }
    if (status >= 400 || !json) throw new Error(`The model on your computer returned an error (${status}). Is Ollama running?`);
    const text = String((json.message && json.message.content) || '').trim();
    if (!text) throw new Error('The model on your computer sent back an empty answer.');
    return text;
  }

  async function complete(cfg, opts, fetchFn) {
    const f = fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    if (!f) throw new Error('This browser cannot make the request.');
    const { url, init } = buildRequest(cfg, opts);
    let res;
    try {
      res = await f(url, init);
    } catch (_) {
      throw new Error(cfg.provider === 'ollama'
        ? 'Could not reach Ollama on this computer. Start it, and allow this page (see "How to use a model on your computer").'
        : 'Could not reach Claude. Check your internet connection.');
    }
    let json = null;
    try { json = await res.json(); } catch (_) { json = null; }
    return parseResponse(cfg, res.status, json);
  }

  // ------------------------------------------------------------ settings panel (browser only)

  /**
   * Draw the "AI help (optional)" settings into a container element.
   * onChange(cfg) runs whenever the settings change.
   */
  function mountPanel(container, onChange, env) {
    const doc = container.ownerDocument;
    const session = (env && env.session) || window.sessionStorage;
    const local = (env && env.local) || window.localStorage;
    let cfg = load(session, local);
    const el = (tag, attrs, ...kids) => {
      const e = doc.createElement(tag);
      Object.entries(attrs || {}).forEach(([k, v]) => {
        if (v === null || v === undefined || v === false) return;
        if (k === 'text') e.textContent = v; else if (k === 'class') e.className = v;
        else if (k === 'value') e.value = v; else if (k === 'checked') e.checked = !!v;
        else e.setAttribute(k, v === true ? '' : String(v));
      });
      kids.flat().forEach((c) => { if (c) e.append(c); });
      return e;
    };
    const pid = (n) => `ai-${n}`;
    const radio = (value, label, hint) => el('label', { class: 'kit-check kit-ai-choice' },
      el('input', { type: 'radio', name: 'ai-provider', value, checked: cfg.provider === value }),
      el('span', {}, el('strong', { text: label }), hint ? el('span', { class: 'kit-hint', text: ` ${hint}` }) : null));

    const keyField = el('div', { class: 'kit-field', 'data-ai-for': 'anthropic' },
      el('label', { for: pid('key'), text: 'Your Claude API key' }),
      el('input', { id: pid('key'), class: 'kit-input', type: 'password', autocomplete: 'off', spellcheck: 'false', value: cfg.apiKey, placeholder: 'sk-ant-…' }),
      el('span', { class: 'kit-hint', text: 'Get one at console.anthropic.com. You pay Anthropic for what you use, usually well under a cent per reply. The key stays in this browser and is sent only to Anthropic.' }));
    const modelField = el('div', { class: 'kit-field', 'data-ai-for': 'anthropic' },
      el('label', { for: pid('model'), text: 'Model' }),
      el('input', { id: pid('model'), class: 'kit-input', value: cfg.model, spellcheck: 'false' }));
    const ollamaFields = el('div', { class: 'kit-grid', 'data-ai-for': 'ollama' },
      el('div', { class: 'kit-field' },
        el('label', { for: pid('ollama-model'), text: 'Model name in Ollama' }),
        el('input', { id: pid('ollama-model'), class: 'kit-input', value: cfg.ollamaModel, spellcheck: 'false' })),
      el('div', { class: 'kit-field' },
        el('label', { for: pid('ollama-url'), text: 'Ollama address' }),
        el('input', { id: pid('ollama-url'), class: 'kit-input', value: cfg.ollamaUrl, spellcheck: 'false' })),
      el('details', { class: 'kit-ai-help' },
        el('summary', { text: 'How to use a model on your computer' }),
        el('ol', {},
          el('li', { text: 'Install Ollama from ollama.com and download a model, for example: ollama pull llama3.2' }),
          el('li', { text: 'Let this page talk to it: set OLLAMA_ORIGINS to this site\'s address, then restart Ollama.' }),
          el('li', { text: 'Text you send stays on your computer.' }))));
    const remember = el('label', { class: 'kit-check' },
      el('input', { type: 'checkbox', id: pid('remember'), checked: cfg.remember }),
      'Remember on this device (leave off on a shared computer)');
    const status = el('p', { class: 'kit-hint', role: 'status' });

    const body = el('div', { class: 'kit-ai-body' },
      el('fieldset', { class: 'kit-ai-choices' },
        el('legend', { class: 'kit-label', text: 'Use AI for writing help?' }),
        radio('none', 'No AI', 'Ready-made text only. Nothing leaves this device.'),
        radio('anthropic', 'Claude, with my own API key', 'Only the text you ask about is sent to Anthropic.'),
        radio('ollama', 'A model on my own computer', 'Uses Ollama. Nothing leaves your computer.')),
      keyField, modelField, ollamaFields, remember,
      el('div', { class: 'kit-toolbar' }, el('button', { type: 'button', class: 'kit-btn kit-btn--sm kit-btn--ghost', 'data-ai-forget': '1', text: 'Remove AI settings from this device' })),
      status);
    container.replaceChildren(body);

    function show() {
      container.querySelectorAll('[data-ai-for]').forEach((n) => { n.hidden = n.getAttribute('data-ai-for') !== cfg.provider; });
      remember.hidden = cfg.provider === 'none';
      status.textContent = cfg.provider === 'none' ? 'AI help is off.'
        : (isReady(cfg) ? 'AI help is on. You will always see and edit the text before using it.' : 'Add your API key to turn AI help on.');
    }
    function update() {
      const picked = container.querySelector('input[name="ai-provider"]:checked');
      cfg = sanitize({
        provider: picked ? picked.value : 'none',
        apiKey: doc.getElementById(pid('key')).value,
        model: doc.getElementById(pid('model')).value,
        ollamaUrl: doc.getElementById(pid('ollama-url')).value,
        ollamaModel: doc.getElementById(pid('ollama-model')).value,
        remember: doc.getElementById(pid('remember')).checked,
      });
      save(cfg, session, local);
      show();
      if (onChange) onChange(cfg);
    }
    container.addEventListener('input', update);
    container.addEventListener('change', update);
    container.addEventListener('click', (e) => {
      if (!e.target.closest('[data-ai-forget]')) return;
      forget(session, local);
      cfg = defaults();
      doc.getElementById(pid('key')).value = '';
      doc.getElementById(pid('model')).value = cfg.model;
      doc.getElementById(pid('ollama-url')).value = cfg.ollamaUrl;
      doc.getElementById(pid('ollama-model')).value = cfg.ollamaModel;
      doc.getElementById(pid('remember')).checked = false;
      container.querySelector('input[name="ai-provider"][value="none"]').checked = true;
      show();
      status.textContent = 'AI settings removed from this device.';
      if (onChange) onChange(cfg);
    });
    show();
    return { get: () => cfg };
  }

  return { KEY, DEFAULT_MODEL, defaults, sanitize, load, save, forget, isReady, buildRequest, parseResponse, complete, mountPanel };
});

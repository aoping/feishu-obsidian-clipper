/*
 * template.mjs  (ES module)
 * Settings storage + template / frontmatter rendering, modelled on Obsidian
 * Web Clipper's template system:
 *   - {{variables}} with chained |filters
 *   - multiple templates, each auto-selected by URL triggers
 *   - typed YAML properties (text / multitext / number / checkbox / date / datetime)
 *   - prompt variables {{"..."}} resolved by the Interpreter (AI)
 */

import { applyFilters, splitPipes } from './filters.mjs';

/* ------------------------------ defaults ------------------------------ */
export function defaultTemplate(over) {
  return Object.assign({
    id: 'default',
    name: '默认模板',
    appliesTo: 'any',                     // 'any' | 'feishu' | 'web'
    triggers: [],                         // URL patterns; empty = fallback template
    folder: 'Feishu/{{date}}',
    filenameTemplate: '{{title|safe_name}}',
    addFrontmatter: true,
    properties: [
      { key: 'title', value: '{{title}}', type: 'text' },
      { key: 'source', value: '{{url}}', type: 'text' },
      { key: 'author', value: '{{author}}', type: 'text' },
      { key: 'doc_type', value: '{{docType}}', type: 'text' },
      { key: 'clipped', value: '{{datetime}}', type: 'datetime' },
      { key: 'tags', value: 'feishu/clipping', type: 'multitext' }
    ],
    bodyTemplate: '{{content}}',
    // interpreter context per-template (extra instruction sent to the model)
    context: ''
  }, over || {});
}

// Default template tuned for arbitrary web pages (the universal Web Clipper flow).
export function webTemplate(over) {
  return defaultTemplate(Object.assign({
    id: 'web-default',
    name: '网页剪藏',
    appliesTo: 'web',
    triggers: [],
    folder: 'Clippings/{{date}}',
    filenameTemplate: '{{title|safe_name}}',
    properties: [
      { key: 'title', value: '{{title}}', type: 'text' },
      { key: 'source', value: '{{url}}', type: 'text' },
      { key: 'author', value: '{{author}}', type: 'text' },
      { key: 'published', value: '{{published}}', type: 'date' },
      { key: 'site', value: '{{siteName}}', type: 'text' },
      { key: 'clipped', value: '{{datetime}}', type: 'datetime' },
      { key: 'tags', value: 'clippings/web', type: 'multitext' }
    ],
    bodyTemplate: '{{content}}'
  }, over || {}));
}

export const DEFAULT_SETTINGS = {
  // --- Feishu OpenAPI access ---
  apiBaseUrl: 'https://open.feishu.cn/open-apis',
  authMode: 'app',               // 'app' | 'token'
  appId: '',
  appSecret: '',
  accessToken: '',
  // --- save ---
  saveMode: 'fs',                 // 'fs' | 'uri' | 'download'
  vaultName: '',
  downloadImages: true,
  attachmentsFolder: 'attachments',
  imageLinkStyle: 'wikilink',     // 'wikilink' | 'markdown'
  overwrite: false,
  // --- templates (Web Clipper style) ---
  templates: [defaultTemplate({ appliesTo: 'feishu' }), webTemplate()],
  // --- Interpreter (AI) ---
  interpreter: {
    enabled: false,
    provider: 'openai',          // label only
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    autoRun: false               // run prompts automatically on clip
  }
};

/* ------------------------------ storage ------------------------------ */
export async function getSettings() {
  return new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.storage) return resolve(migrate({ ...DEFAULT_SETTINGS }));
    chrome.storage.local.get('settings', (res) => resolve(migrate(res && res.settings)));
  });
}

export async function saveSettings(settings) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ settings: migrate(settings) }, resolve);
  });
}

// Merge defaults and migrate legacy single-template settings into templates[].
export function migrate(s) {
  const out = { ...DEFAULT_SETTINGS, ...(s || {}) };
  out.interpreter = { ...DEFAULT_SETTINGS.interpreter, ...(s && s.interpreter) };

  const hasTemplates = s && Array.isArray(s.templates) && s.templates.length;
  // Legacy schema: folder/filenameTemplate/properties/bodyTemplate at top level.
  const hasLegacy = s && (s.folder || s.filenameTemplate || s.bodyTemplate ||
    (Array.isArray(s.properties) && s.properties.length));

  if (hasTemplates) {
    out.templates = out.templates.map((t) => defaultTemplate({
      ...t,
      appliesTo: t.appliesTo || 'any',
      properties: (Array.isArray(t.properties) ? t.properties : []).map(normalizeProp),
      triggers: Array.isArray(t.triggers) ? t.triggers : []
    }));
    // make sure a web-capable template exists for universal web clipping
    if (!out.templates.some((t) => t.appliesTo === 'web' || t.appliesTo === 'any')) {
      out.templates.push(webTemplate());
    }
  } else if (hasLegacy) {
    out.templates = [defaultTemplate({
      appliesTo: 'feishu',
      folder: s.folder || DEFAULT_SETTINGS.templates[0].folder,
      filenameTemplate: s.filenameTemplate || DEFAULT_SETTINGS.templates[0].filenameTemplate,
      addFrontmatter: s.addFrontmatter != null ? !!s.addFrontmatter : true,
      properties: (Array.isArray(s.properties) && s.properties.length)
        ? s.properties.map(normalizeProp)
        : DEFAULT_SETTINGS.templates[0].properties.slice(),
      bodyTemplate: s.bodyTemplate || '{{content}}'
    })];
  } else {
    // Fresh install: keep the built-in Feishu + Web templates.
    out.templates = DEFAULT_SETTINGS.templates.map((t) => defaultTemplate({
      ...t, properties: (t.properties || []).map(normalizeProp)
    }));
  }
  return out;
}

function normalizeProp(p) {
  p = p || {};
  let type = p.type;
  if (!type) type = /^tags?$|^aliases?$/i.test(p.key || '') ? 'multitext' : 'text';
  return { key: p.key || '', value: p.value || '', type };
}

/* ------------------------------ triggers ------------------------------ */
// Choose the first template whose any trigger matches the URL. A trigger can be:
//   - /regex/flags   -> regex test against the full URL
//   - any other text  -> URL starts-with OR contains the text
// Templates with no triggers are fallbacks (the first such one is used if nothing matches).
export function selectTemplate(templates, url, pageType) {
  let list = Array.isArray(templates) && templates.length ? templates : [defaultTemplate()];
  url = url || '';
  // restrict to templates valid for this page kind ('feishu' | 'web'), if given
  if (pageType) {
    const filtered = list.filter((t) => !t.appliesTo || t.appliesTo === 'any' || t.appliesTo === pageType);
    if (filtered.length) list = filtered;
  }
  for (const t of list) {
    for (const raw of (t.triggers || [])) {
      const trig = String(raw || '').trim();
      if (!trig) continue;
      const rx = trig.match(/^\/(.*)\/([a-z]*)$/i);
      try {
        if (rx) { if (new RegExp(rx[1], rx[2]).test(url)) return t; }
        else if (url.startsWith(trig) || url.indexOf(trig) >= 0) return t;
      } catch (e) { /* bad regex -> ignore */ }
    }
  }
  const fallback = list.find((t) => !(t.triggers || []).some((x) => String(x).trim()));
  return fallback || list[0];
}

/* ------------------------------ variables ------------------------------ */
export function buildVars(meta) {
  const now = new Date();
  meta = meta || {};
  const vars = {
    title: meta.title || 'untitled',
    url: meta.url || '',
    author: meta.author || '',
    description: meta.description || '',
    date: meta.clippedDate || now.toISOString().slice(0, 10),
    datetime: meta.clippedAt || now.toISOString(),
    time: now.toTimeString().slice(0, 8),
    today: now.toISOString().slice(0, 10),
    docId: meta.docId || '',
    docType: meta.docType || '',
    revision: meta.revision != null ? String(meta.revision) : '',
    breadcrumb: (meta.breadcrumb || []).join(' / '),
    domain: safeHost(meta.url),
    wordCount: meta.wordCount != null ? String(meta.wordCount) : '',
    imageCount: meta.imageCount != null ? String(meta.imageCount) : '',
    blockCount: meta.blockCount != null ? String(meta.blockCount) : '',
    highlights: meta.highlights || '',
    highlightCount: meta.highlightCount != null ? String(meta.highlightCount) : '',
    siteName: meta.siteName || '',
    published: meta.published || '',
    excerpt: meta.description || ''
  };
  // expose any extra meta fields (e.g. interpreter prompt responses keyed by text)
  if (meta.extra && typeof meta.extra === 'object') Object.assign(vars, meta.extra);
  return vars;
}

function safeHost(url) { try { return new URL(url).host; } catch (e) { return ''; } }

/* ------------------------------ rendering ------------------------------ */
// Resolve a single {{ ... }} expression body (variable + filters + optional prompt).
function resolveExpr(body, vars, prompts) {
  body = body.trim();
  // prompt variable: {{"do something"}} or {{"prompt"|filter}}
  const { variable, filters } = splitPipes(body);
  let value;
  if (/^["'].*["']$/.test(variable) || /^["']/.test(variable)) {
    const promptText = variable.replace(/^["']|["']$/g, '');
    value = (prompts && prompts[promptText] != null) ? prompts[promptText] : '';
  } else {
    value = lookup(vars, variable);
  }
  value = applyFilters(value, filters);
  return value;
}

function lookup(vars, key) {
  if (key in vars) return vars[key];
  // dotted path support
  const parts = key.split('.');
  let cur = vars;
  for (const p of parts) { cur = (cur != null) ? cur[p] : undefined; }
  return cur != null ? cur : '';
}

export function renderTemplate(tpl, vars, prompts) {
  return String(tpl == null ? '' : tpl).replace(/\{\{([\s\S]*?)\}\}/g, (m, body) => {
    const v = resolveExpr(body, vars, prompts);
    return v == null ? '' : (typeof v === 'string' ? v : stringifyVal(v));
  });
}

function stringifyVal(v) {
  if (Array.isArray(v)) return v.join(', ');
  try { return JSON.stringify(v); } catch (e) { return String(v); }
}

// Extract every prompt variable {{"..."}} referenced by a template (for the Interpreter).
export function collectPrompts(template) {
  const texts = new Set();
  const scan = (s) => {
    String(s || '').replace(/\{\{([\s\S]*?)\}\}/g, (m, body) => {
      const v = splitPipes(body.trim()).variable;
      const pm = v.match(/^["']([\s\S]*?)["']$/);
      if (pm) texts.add(pm[1]);
      return m;
    });
  };
  scan(template.bodyTemplate);
  scan(template.filenameTemplate);
  scan(template.folder);
  (template.properties || []).forEach((p) => scan(p.value));
  return Array.from(texts);
}

/* ----------------------------- frontmatter ----------------------------- */
function yamlScalar(v) {
  if (v === '' || v == null) return '""';
  const s = String(v);
  if (s.includes('\n')) return JSON.stringify(s);
  // Only quote when the value would otherwise be ambiguous as a YAML plain scalar:
  // leading indicator chars, a "colon+space" / "space+hash", trailing : or #, or edge spaces.
  const needs = /^[\s>|*&!%@`"'#,\[\]{}-]/.test(s) || /:\s/.test(s) || /\s#/.test(s) || /[:#]$/.test(s) || /^\s|\s$/.test(s);
  return needs ? JSON.stringify(s) : s;
}

function renderProperty(p, vars, prompts) {
  const raw = renderTemplate(p.value, vars, prompts).trim();
  const type = p.type || 'text';
  if (type === 'multitext' || type === 'list') {
    const items = raw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
    if (!items.length) return `${p.key}: []`;
    return `${p.key}:\n` + items.map((it) => `  - ${yamlScalar(it)}`).join('\n');
  }
  if (type === 'number') {
    const n = parseFloat(raw);
    return `${p.key}: ${isNaN(n) ? 0 : n}`;
  }
  if (type === 'checkbox') {
    return `${p.key}: ${/^(true|yes|1|✓|on)$/i.test(raw)}`;
  }
  if (type === 'date') {
    return `${p.key}: ${raw ? yamlScalar(raw.slice(0, 10)) : '""'}`;
  }
  if (type === 'datetime') {
    return `${p.key}: ${raw ? yamlScalar(raw) : '""'}`;
  }
  return `${p.key}: ${yamlScalar(raw)}`;
}

export function buildFrontmatter(properties, vars, prompts) {
  const lines = ['---'];
  for (const p of properties || []) {
    if (!p || !p.key) continue;
    lines.push(renderProperty(p, vars, prompts));
  }
  lines.push('---');
  return lines.join('\n');
}

/* ------------------------------ assembly ------------------------------ */
// Assemble the full note for a chosen template.
// @returns {{filename, folder, content}}
export function buildNote(template, meta, markdown, prompts) {
  const t = defaultTemplate(template || {});
  const vars = { ...buildVars(meta), content: markdown };
  const body = renderTemplate(t.bodyTemplate || '{{content}}', vars, prompts);
  const front = t.addFrontmatter ? buildFrontmatter(t.properties, vars, prompts) + '\n\n' : '';
  const filename = sanitize(renderTemplate(t.filenameTemplate || '{{title}}', vars, prompts) || 'untitled');
  const folder = renderTemplate(t.folder || '', vars, prompts)
    .split('/').map((s) => sanitize(s)).filter(Boolean).join('/');
  return { filename, folder, content: front + body };
}

function sanitize(name) {
  return (name || '')
    .replace(/[\\/:*?"<>|#^[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

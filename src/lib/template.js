/*
 * template.js  (ES module)
 * Settings storage + template / frontmatter rendering, modelled on Obsidian
 * Web Clipper's template system ({{variables}} + YAML properties).
 */

export const DEFAULT_SETTINGS = {
  // --- Feishu OpenAPI access ---
  apiBaseUrl: 'https://open.feishu.cn/open-apis', // 国际版 open.larksuite.com，内部部署填对应网关
  authMode: 'app',               // 'app'(app_id+secret) | 'token'(直接粘贴 access token)
  appId: '',
  appSecret: '',
  accessToken: '',
  // --- save ---
  saveMode: 'fs',                 // 'fs' | 'uri' | 'download'
  vaultName: '',                 // used by obsidian:// URI mode
  folder: 'Feishu/{{date}}',     // sub-folder inside the vault (supports vars)
  filenameTemplate: '{{title}}',
  downloadImages: true,
  attachmentsFolder: 'attachments',
  imageLinkStyle: 'wikilink',     // 'wikilink' -> ![[name]] (Obsidian 原生，最稳)；'markdown' -> ![](attachments/name)
  addFrontmatter: true,
  // YAML frontmatter properties (key + value template), like Web Clipper.
  properties: [
    { key: 'title', value: '{{title}}' },
    { key: 'source', value: '{{url}}' },
    { key: 'author', value: '{{author}}' },
    { key: 'doc_type', value: '{{docType}}' },
    { key: 'clipped', value: '{{datetime}}' },
    { key: 'tags', value: 'feishu/clipping' }
  ],
  // Body template. {{content}} is replaced by the converted Markdown.
  bodyTemplate: '{{content}}',
  overwrite: false
};

export async function getSettings() {
  return new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.storage) return resolve({ ...DEFAULT_SETTINGS });
    chrome.storage.local.get('settings', (res) => {
      resolve(mergeDefaults(res && res.settings));
    });
  });
}

export async function saveSettings(settings) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ settings: mergeDefaults(settings) }, resolve);
  });
}

function mergeDefaults(s) {
  const out = { ...DEFAULT_SETTINGS, ...(s || {}) };
  if (!Array.isArray(out.properties)) out.properties = DEFAULT_SETTINGS.properties.slice();
  return out;
}

/* ------------------------------ rendering ------------------------------ */
export function buildVars(meta) {
  const now = new Date();
  return {
    title: meta.title || 'untitled',
    url: meta.url || '',
    author: meta.author || '',
    date: meta.clippedDate || now.toISOString().slice(0, 10),
    datetime: meta.clippedAt || now.toISOString(),
    time: now.toTimeString().slice(0, 5),
    docId: meta.docId || '',
    docType: meta.docType || '',
    breadcrumb: (meta.breadcrumb || []).join(' / '),
    domain: safeHost(meta.url)
  };
}

function safeHost(url) {
  try { return new URL(url).host; } catch (e) { return ''; }
}

export function renderTemplate(tpl, vars) {
  return String(tpl || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k) =>
    (vars[k] != null ? String(vars[k]) : '')
  );
}

/** YAML-escape a scalar value. */
function yamlValue(v) {
  if (v === '' || v == null) return '""';
  const s = String(v);
  // multi-value (comma separated) -> YAML list for nicer Obsidian properties
  if (/[,]/.test(s) && /tags?|aliases?/i) {
    // keep simple: only split for tags/aliases handled by caller
  }
  if (/[:#\-?\[\]{}&*!|>'"%@`]/.test(s) || /^\s|\s$/.test(s) || s.includes('\n')) {
    return JSON.stringify(s);
  }
  return s;
}

export function buildFrontmatter(properties, vars) {
  const lines = ['---'];
  for (const p of properties || []) {
    if (!p || !p.key) continue;
    const val = renderTemplate(p.value, vars).trim();
    if (/^tags?$/i.test(p.key) || /^aliases?$/i.test(p.key)) {
      const items = val.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
      if (!items.length) { lines.push(`${p.key}: []`); continue; }
      lines.push(`${p.key}:`);
      items.forEach((it) => lines.push(`  - ${yamlValue(it)}`));
    } else {
      lines.push(`${p.key}: ${yamlValue(val)}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

/**
 * Assemble the full note.
 * @returns {{filename:string, folder:string, content:string}}
 */
export function buildNote(settings, meta, markdown) {
  const vars = buildVars(meta);
  const body = renderTemplate(settings.bodyTemplate || '{{content}}',
    { ...vars, content: markdown });
  const front = settings.addFrontmatter ? buildFrontmatter(settings.properties, vars) + '\n\n' : '';
  const filename = sanitize(renderTemplate(settings.filenameTemplate || '{{title}}', vars) || 'untitled');
  const folder = renderTemplate(settings.folder || '', vars)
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

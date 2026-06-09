/* options.js — settings + multi-template manager + interpreter + import/export */
import { getSettings, saveSettings, DEFAULT_SETTINGS, defaultTemplate } from '../lib/template.mjs';
import { fsSupported, pickVault, getVaultHandle, clearVault } from '../lib/vault.mjs';

const $ = (id) => document.getElementById(id);
let settings;
let activeIdx = 0;

const PROP_TYPES = ['text', 'multitext', 'number', 'checkbox', 'date', 'datetime'];

init();

async function init() {
  settings = await getSettings();
  if (!settings.templates.length) settings.templates = [defaultTemplate()];
  render();
  bind();
  refreshVault();
}

/* ------------------------------ render ------------------------------ */
function render() {
  $('apiBaseUrl').value = settings.apiBaseUrl || 'https://open.feishu.cn/open-apis';
  setRadio('authMode', settings.authMode || 'app');
  $('appId').value = settings.appId || '';
  $('appSecret').value = settings.appSecret || '';
  $('accessToken').value = settings.accessToken || '';
  toggleAuth();

  setRadio('saveMode', settings.saveMode || 'fs');
  $('vaultInput').value = settings.vaultName || '';
  $('downloadImages').checked = !!settings.downloadImages;
  $('attachmentsFolder').value = settings.attachmentsFolder || 'attachments';
  $('imageLinkStyle').value = settings.imageLinkStyle || 'wikilink';
  $('overwrite').checked = !!settings.overwrite;
  toggleBoxes();

  // interpreter
  const it = settings.interpreter || DEFAULT_SETTINGS.interpreter;
  $('intEnabled').checked = !!it.enabled;
  $('intBaseUrl').value = it.baseUrl || 'https://api.openai.com/v1';
  $('intApiKey').value = it.apiKey || '';
  $('intModel').value = it.model || 'gpt-4o-mini';
  $('intAutoRun').checked = !!it.autoRun;
  toggleInterpreter();

  renderTplSelect();
  renderTplEditor();

  if (!fsSupported) {
    const fsRadio = document.querySelector('input[value="fs"]');
    if (fsRadio) { fsRadio.disabled = true; fsRadio.closest('.mode').style.opacity = .5; }
  }
}

function renderTplSelect() {
  const sel = $('tplSelect');
  sel.innerHTML = '';
  settings.templates.forEach((t, i) => {
    const o = document.createElement('option');
    o.value = i; o.textContent = (t.name || '未命名') + (t.triggers && t.triggers.length ? ' ●' : '');
    sel.appendChild(o);
  });
  if (activeIdx >= settings.templates.length) activeIdx = 0;
  sel.value = String(activeIdx);
}

function renderTplEditor() {
  const t = settings.templates[activeIdx] || defaultTemplate();
  $('tplName').value = t.name || '';
  if ($('tplAppliesTo')) $('tplAppliesTo').value = t.appliesTo || 'any';
  $('tplTriggers').value = (t.triggers || []).join('\n');
  $('tplFolder').value = t.folder || '';
  $('tplFilename').value = t.filenameTemplate || '';
  $('tplFrontmatter').checked = !!t.addFrontmatter;
  $('tplBody').value = t.bodyTemplate || '{{content}}';
  $('tplContext').value = t.context || '';
  renderProps();
}

function renderProps() {
  const t = settings.templates[activeIdx];
  const box = $('props');
  box.innerHTML = '';
  (t.properties || []).forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'prop';
    const opts = PROP_TYPES.map((ty) => `<option value="${ty}" ${ty === (p.type || 'text') ? 'selected' : ''}>${ty}</option>`).join('');
    row.innerHTML =
      `<input class="field key" placeholder="键" value="${esc(p.key)}" data-i="${i}" data-f="key" />
       <input class="field" placeholder="值 / 模板" value="${esc(p.value)}" data-i="${i}" data-f="value" />
       <select class="field" style="max-width:110px" data-i="${i}" data-f="type">${opts}</select>
       <button class="del" data-i="${i}" title="删除">×</button>`;
    box.appendChild(row);
  });
  box.querySelectorAll('input,select').forEach((inp) => {
    const ev = inp.tagName === 'SELECT' ? 'change' : 'input';
    inp.addEventListener(ev, () => {
      const i = +inp.dataset.i, f = inp.dataset.f;
      settings.templates[activeIdx].properties[i][f] = inp.value;
    });
  });
  box.querySelectorAll('.del').forEach((b) => {
    b.onclick = () => { settings.templates[activeIdx].properties.splice(+b.dataset.i, 1); renderProps(); };
  });
}

/* ------------------------------ bind ------------------------------ */
function bind() {
  document.querySelectorAll('input[name="authMode"]').forEach((r) => {
    r.onchange = () => { settings.authMode = r.value; toggleAuth(); };
  });
  document.querySelectorAll('input[name="saveMode"]').forEach((r) => {
    r.onchange = () => { settings.saveMode = r.value; toggleBoxes(); };
  });
  $('pickVault').onclick = async () => {
    try { const h = await pickVault(); $('vaultName').textContent = '📁 ' + h.name; }
    catch (e) { if (e.name !== 'AbortError') flash('选择失败：' + (e.message || e), true); }
  };
  $('clearVault').onclick = async () => { await clearVault(); $('vaultName').textContent = '未连接'; };

  // template manager
  $('tplSelect').onchange = () => { commitEditor(); activeIdx = +$('tplSelect').value; renderTplEditor(); };
  $('addTpl').onclick = () => { commitEditor(); settings.templates.push(defaultTemplate({ id: 'tpl-' + Date.now(), name: '新模板', triggers: [] })); activeIdx = settings.templates.length - 1; renderTplSelect(); renderTplEditor(); };
  $('dupTpl').onclick = () => {
    commitEditor();
    const copy = JSON.parse(JSON.stringify(settings.templates[activeIdx]));
    copy.id = 'tpl-' + Date.now(); copy.name = (copy.name || '模板') + ' 副本';
    settings.templates.splice(activeIdx + 1, 0, copy); activeIdx++; renderTplSelect(); renderTplEditor();
  };
  $('delTpl').onclick = () => {
    if (settings.templates.length <= 1) { flash('至少保留一个模板', true); return; }
    settings.templates.splice(activeIdx, 1); activeIdx = Math.max(0, activeIdx - 1); renderTplSelect(); renderTplEditor();
  };
  $('addProp').onclick = () => { commitEditor(); settings.templates[activeIdx].properties.push({ key: '', value: '', type: 'text' }); renderProps(); };

  // import / export
  $('exportTpl').onclick = onExport;
  $('importTpl').onclick = () => $('importFile').click();
  $('importFile').onchange = onImport;

  // interpreter
  $('intEnabled').onchange = toggleInterpreter;
  $('grantHost').onclick = onGrantHost;

  $('save').onclick = onSave;
  $('reset').onclick = async () => {
    settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    activeIdx = 0; render(); await saveSettings(settings); flash('已恢复默认设置');
  };
}

function commitEditor() {
  const t = settings.templates[activeIdx];
  if (!t) return;
  t.name = $('tplName').value.trim() || '未命名';
  if ($('tplAppliesTo')) t.appliesTo = $('tplAppliesTo').value || 'any';
  t.triggers = $('tplTriggers').value.split('\n').map((s) => s.trim()).filter(Boolean);
  t.folder = $('tplFolder').value.trim();
  t.filenameTemplate = $('tplFilename').value.trim() || '{{title}}';
  t.addFrontmatter = $('tplFrontmatter').checked;
  t.bodyTemplate = $('tplBody').value || '{{content}}';
  t.context = $('tplContext').value.trim();
}

/* ------------------------------ import/export ------------------------------ */
function onExport() {
  commitEditor();
  const blob = new Blob([JSON.stringify(settings.templates, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'feishu-clipper-templates.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  flash('已导出 ' + settings.templates.length + ' 个模板');
}

function onImport(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      let data = JSON.parse(reader.result);
      if (!Array.isArray(data)) data = [data];
      const imported = data.map((t) => defaultTemplate({
        ...t,
        id: t.id || 'tpl-' + Math.random().toString(36).slice(2),
        properties: (t.properties || []).map((p) => ({ key: p.key || '', value: p.value || '', type: p.type || 'text' }))
      }));
      settings.templates = settings.templates.concat(imported);
      activeIdx = settings.templates.length - imported.length;
      renderTplSelect(); renderTplEditor();
      flash('已导入 ' + imported.length + ' 个模板');
    } catch (err) { flash('导入失败：JSON 解析错误', true); }
    e.target.value = '';
  };
  reader.readAsText(file);
}

/* ------------------------------ interpreter ------------------------------ */
async function onGrantHost() {
  let origin = $('intBaseUrl').value.trim();
  try { const u = new URL(origin); origin = u.origin + '/*'; } catch (e) { flash('请先填写有效的 Base URL', true); return; }
  try {
    const granted = await chrome.permissions.request({ origins: [origin] });
    flash(granted ? ('已授权访问 ' + origin) : '未授权', !granted);
  } catch (e) { flash('授权失败：' + (e.message || e), true); }
}

/* ------------------------------ toggles ------------------------------ */
function setRadio(name, val) { document.querySelectorAll(`input[name="${name}"]`).forEach((r) => (r.checked = r.value === val)); }
function toggleBoxes() {
  $('fsBox').classList.toggle('hidden', settings.saveMode !== 'fs');
  $('uriBox').classList.toggle('hidden', settings.saveMode !== 'uri');
}
function toggleAuth() {
  const mode = settings.authMode || 'app';
  $('appBox').classList.toggle('hidden', mode !== 'app');
  $('tokenBox').classList.toggle('hidden', mode !== 'token');
}
function toggleInterpreter() { $('intBox').classList.toggle('hidden', !$('intEnabled').checked); }

async function refreshVault() {
  if (!fsSupported) { $('vaultName').textContent = '浏览器不支持'; return; }
  const h = await getVaultHandle().catch(() => null);
  $('vaultName').textContent = h ? '📁 ' + h.name : '未连接';
}

/* ------------------------------ save ------------------------------ */
async function onSave() {
  commitEditor();
  settings.apiBaseUrl = $('apiBaseUrl').value.trim() || 'https://open.feishu.cn/open-apis';
  settings.authMode = (document.querySelector('input[name="authMode"]:checked') || {}).value || 'app';
  settings.appId = $('appId').value.trim();
  settings.appSecret = $('appSecret').value.trim();
  settings.accessToken = $('accessToken').value.trim();
  settings.saveMode = (document.querySelector('input[name="saveMode"]:checked') || {}).value || 'fs';
  settings.vaultName = $('vaultInput').value.trim();
  settings.downloadImages = $('downloadImages').checked;
  settings.attachmentsFolder = $('attachmentsFolder').value.trim() || 'attachments';
  settings.imageLinkStyle = $('imageLinkStyle').value || 'wikilink';
  settings.overwrite = $('overwrite').checked;

  settings.interpreter = {
    enabled: $('intEnabled').checked,
    provider: 'openai',
    baseUrl: $('intBaseUrl').value.trim() || 'https://api.openai.com/v1',
    apiKey: $('intApiKey').value.trim(),
    model: $('intModel').value.trim() || 'gpt-4o-mini',
    autoRun: $('intAutoRun').checked
  };

  // clean empty properties per template
  settings.templates.forEach((t) => { t.properties = (t.properties || []).filter((p) => p.key && p.key.trim()); });

  await saveSettings(settings);
  flash('✅ 设置已保存');
}

function flash(text, err) {
  const m = $('msg');
  m.textContent = text;
  m.style.color = err ? 'var(--danger)' : 'var(--success)';
  setTimeout(() => (m.textContent = ''), 2600);
}

function esc(s) { return String(s == null ? '' : s).replace(/"/g, '&quot;'); }

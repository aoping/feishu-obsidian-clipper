/* options.js */
import { getSettings, saveSettings, DEFAULT_SETTINGS } from '../lib/template.js';
import { fsSupported, pickVault, getVaultHandle, clearVault } from '../lib/vault.js';

const $ = (id) => document.getElementById(id);
let settings;

init();

async function init() {
  settings = await getSettings();
  render();
  bind();
  refreshVault();
}

function render() {
  $('apiBaseUrl').value = settings.apiBaseUrl || 'https://open.feishu.cn/open-apis';
  document.querySelectorAll('input[name="authMode"]').forEach((r) => (r.checked = r.value === (settings.authMode || 'app')));
  $('appId').value = settings.appId || '';
  $('appSecret').value = settings.appSecret || '';
  $('accessToken').value = settings.accessToken || '';
  toggleAuth();
  document.querySelectorAll('input[name="saveMode"]').forEach((r) => (r.checked = r.value === settings.saveMode));
  $('vaultInput').value = settings.vaultName || '';
  $('folder').value = settings.folder || '';
  $('filenameTemplate').value = settings.filenameTemplate || '';
  $('downloadImages').checked = !!settings.downloadImages;
  $('attachmentsFolder').value = settings.attachmentsFolder || 'attachments';
  $('imageLinkStyle').value = settings.imageLinkStyle || 'wikilink';
  $('overwrite').checked = !!settings.overwrite;
  $('addFrontmatter').checked = !!settings.addFrontmatter;
  $('bodyTemplate').value = settings.bodyTemplate || '{{content}}';
  renderProps();
  toggleBoxes();
  if (!fsSupported) {
    const fsRadio = document.querySelector('input[value="fs"]');
    if (fsRadio) { fsRadio.disabled = true; fsRadio.closest('.mode').style.opacity = .5; }
  }
}

function renderProps() {
  const box = $('props');
  box.innerHTML = '';
  (settings.properties || []).forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'prop';
    row.innerHTML =
      `<input class="field key" placeholder="键" value="${esc(p.key)}" data-i="${i}" data-f="key" />
       <input class="field" placeholder="值 / 模板" value="${esc(p.value)}" data-i="${i}" data-f="value" />
       <button class="del" data-i="${i}" title="删除">×</button>`;
    box.appendChild(row);
  });
  box.querySelectorAll('input').forEach((inp) => {
    inp.oninput = () => {
      const i = +inp.dataset.i, f = inp.dataset.f;
      settings.properties[i][f] = inp.value;
    };
  });
  box.querySelectorAll('.del').forEach((b) => {
    b.onclick = () => { settings.properties.splice(+b.dataset.i, 1); renderProps(); };
  });
}

function bind() {
  document.querySelectorAll('input[name="authMode"]').forEach((r) => {
    r.onchange = () => { settings.authMode = r.value; toggleAuth(); };
  });
  document.querySelectorAll('input[name="saveMode"]').forEach((r) => {
    r.onchange = () => { settings.saveMode = r.value; toggleBoxes(); };
  });
  $('addProp').onclick = () => { settings.properties.push({ key: '', value: '' }); renderProps(); };
  $('pickVault').onclick = async () => {
    try { const h = await pickVault(); $('vaultName').textContent = '📁 ' + h.name; }
    catch (e) { if (e.name !== 'AbortError') flash('选择失败：' + (e.message || e), true); }
  };
  $('clearVault').onclick = async () => { await clearVault(); $('vaultName').textContent = '未连接'; };
  $('save').onclick = onSave;
  $('reset').onclick = async () => {
    settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    render(); await saveSettings(settings); flash('已恢复默认设置');
  };
}

function toggleBoxes() {
  $('fsBox').classList.toggle('hidden', settings.saveMode !== 'fs');
  $('uriBox').classList.toggle('hidden', settings.saveMode !== 'uri');
}

function toggleAuth() {
  const mode = settings.authMode || 'app';
  $('appBox').classList.toggle('hidden', mode !== 'app');
  $('tokenBox').classList.toggle('hidden', mode !== 'token');
}

async function refreshVault() {
  if (!fsSupported) { $('vaultName').textContent = '浏览器不支持'; return; }
  const h = await getVaultHandle().catch(() => null);
  $('vaultName').textContent = h ? '📁 ' + h.name : '未连接';
}

async function onSave() {
  settings.apiBaseUrl = $('apiBaseUrl').value.trim() || 'https://open.feishu.cn/open-apis';
  settings.authMode = (document.querySelector('input[name="authMode"]:checked') || {}).value || 'app';
  settings.appId = $('appId').value.trim();
  settings.appSecret = $('appSecret').value.trim();
  settings.accessToken = $('accessToken').value.trim();
  settings.vaultName = $('vaultInput').value.trim();
  settings.folder = $('folder').value.trim();
  settings.filenameTemplate = $('filenameTemplate').value.trim() || '{{title}}';
  settings.downloadImages = $('downloadImages').checked;
  settings.attachmentsFolder = $('attachmentsFolder').value.trim() || 'attachments';
  settings.imageLinkStyle = $('imageLinkStyle').value || 'wikilink';
  settings.overwrite = $('overwrite').checked;
  settings.addFrontmatter = $('addFrontmatter').checked;
  settings.bodyTemplate = $('bodyTemplate').value || '{{content}}';
  settings.properties = settings.properties.filter((p) => p.key && p.key.trim());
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

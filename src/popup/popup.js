/* popup.js — orchestrates clipping & saving */
import {
  fsSupported, pickVault, getVaultHandle, ensurePermission, writeNote,
  buildObsidianUri, openObsidian, downloadMarkdown, dataUrlToBlob
} from '../lib/vault.js';
import { getSettings, saveSettings, buildNote } from '../lib/template.js';

const $ = (id) => document.getElementById(id);
const el = {
  statusDot: $('statusDot'), statusText: $('statusText'),
  vaultName: $('vaultName'), pickVault: $('pickVault'),
  fsRow: $('fsRow'), uriRow: $('uriRow'), vaultInput: $('vaultInput'),
  filename: $('filename'), folder: $('folder'), tags: $('tags'), dlImages: $('dlImages'),
  preview: $('preview'), blockCount: $('blockCount'),
  progress: $('progress'), progressBar: $('progressBar'), progressText: $('progressText'),
  clipBtn: $('clipBtn'), saveBtn: $('saveBtn'), copyBtn: $('copyBtn'),
  openSettings: $('openSettings'), toast: $('toast')
};

let settings;
let activeTab;
let clipResult = null;   // { meta, markdown, images, blockCount }
let vaultHandle = null;

init();

async function init() {
  settings = await getSettings();
  // hydrate fields
  el.dlImages.checked = settings.downloadImages;
  el.tags.value = (settings.properties.find((p) => /^tags?$/i.test(p.key)) || {}).value || '';
  setMode(fsSupported ? settings.saveMode : (settings.saveMode === 'fs' ? 'download' : settings.saveMode));
  el.vaultInput.value = settings.vaultName || '';

  // vault handle (fs mode)
  vaultHandle = await getVaultHandle().catch(() => null);
  renderVault();

  activeTab = await getActiveTab();
  await detectDoc();

  bindEvents();
}

function bindEvents() {
  el.openSettings.onclick = () => chrome.runtime.openOptionsPage();
  el.pickVault.onclick = onPickVault;
  el.clipBtn.onclick = onClip;
  el.saveBtn.onclick = onSave;
  el.copyBtn.onclick = onCopy;
  document.querySelectorAll('input[name="saveMode"]').forEach((r) => {
    r.onchange = () => { setMode(r.value); persistPartial(); };
  });
  [el.filename, el.folder, el.tags, el.vaultInput].forEach((i) =>
    i.addEventListener('change', persistPartial));
  el.dlImages.addEventListener('change', persistPartial);
}

function setMode(mode) {
  settings.saveMode = mode;
  document.querySelectorAll('input[name="saveMode"]').forEach((r) => (r.checked = r.value === mode));
  el.fsRow.classList.toggle('hidden', mode !== 'fs');
  el.uriRow.classList.toggle('hidden', mode !== 'uri');
}

async function persistPartial() {
  settings.downloadImages = el.dlImages.checked;
  settings.vaultName = el.vaultInput.value.trim();
  // keep tags in properties
  const tagProp = settings.properties.find((p) => /^tags?$/i.test(p.key));
  if (tagProp) tagProp.value = el.tags.value;
  await saveSettings(settings);
}

/* ----------------------------- vault ----------------------------- */
async function onPickVault() {
  try {
    vaultHandle = await pickVault();
    renderVault();
    toast('已连接 Obsidian 仓库目录：' + vaultHandle.name, 'ok');
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    toast('选择目录失败：' + (e.message || e), 'err');
  }
}

function renderVault() {
  if (!fsSupported) {
    el.pickVault.disabled = true;
    el.vaultName.textContent = '浏览器不支持直接写入，请用 obsidian:// 或下载';
    return;
  }
  el.vaultName.textContent = vaultHandle ? '📁 ' + vaultHandle.name : '未连接仓库目录';
  el.pickVault.textContent = vaultHandle ? '更换' : '选择仓库目录';
}

/* ----------------------------- detect ----------------------------- */
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendToTab(action, payload) {
  try {
    return await chrome.tabs.sendMessage(activeTab.id, { action, ...payload });
  } catch (e) {
    // content script not present (SPA / late load) -> inject then retry once
    await injectContentScripts();
    return await chrome.tabs.sendMessage(activeTab.id, { action, ...payload });
  }
}

async function injectContentScripts() {
  await chrome.scripting.executeScript({
    target: { tabId: activeTab.id },
    files: [
      'src/lib/turndown.js', 'src/lib/turndown-plugin-gfm.js',
      'src/content/feishu-to-md.js', 'src/content/extractor.js'
    ]
  });
}

async function detectDoc() {
  if (!activeTab || !/^https?:/.test(activeTab.url || '')) {
    return setStatus('bad', '请在飞书 / Lark 文档页面使用本插件');
  }
  try {
    const res = await sendToTab('ping');
    if (res && res.isDoc) {
      setStatus('ok', `已识别文档：${res.title || ''}（${res.docType}）`);
      if (!el.filename.value) el.filename.value = settings.filenameTemplate;
      if (!el.folder.value) el.folder.value = settings.folder;
      el.clipBtn.disabled = false;
    } else {
      setStatus('bad', '当前页面不是飞书文档（docx / wiki / doc）');
    }
  } catch (e) {
    setStatus('bad', '无法连接页面，请刷新文档页后重试');
  }
}

function setStatus(kind, text) {
  el.statusDot.className = 'dot ' + (kind || '');
  el.statusText.textContent = text;
}

/* ----------------------------- clip ----------------------------- */
async function onClip() {
  el.clipBtn.disabled = true;
  el.progress.classList.remove('hidden');
  setProgress(0, '准备抓取…');
  const progressListener = (m) => {
    if (m && m.action === 'clipProgress') setProgress(m.pct || 0, `已捕获 ${m.count} 个区块 (${m.pct||0}%)`);
  };
  chrome.runtime.onMessage.addListener(progressListener);

  try {
    const res = await sendToTab('clip', {
      options: {
        downloadImages: el.dlImages.checked,
        attachmentsFolder: settings.attachmentsFolder
      }
    });
    if (!res || !res.ok) throw new Error(res ? res.error : '抓取失败');
    clipResult = res.data;
    // apply fields into meta-derived defaults if user left blank
    renderPreview();
    setProgress(100, `完成：${clipResult.blockCount} 个区块`);
    el.saveBtn.classList.remove('hidden');
    el.copyBtn.classList.remove('hidden');
    el.clipBtn.textContent = '重新抓取';
    toast('抓取完成，可预览后保存', 'ok');
  } catch (e) {
    toast('抓取失败：' + (e.message || e), 'err');
    setProgress(0, '');
  } finally {
    chrome.runtime.onMessage.removeListener(progressListener);
    el.clipBtn.disabled = false;
    setTimeout(() => el.progress.classList.add('hidden'), 1200);
  }
}

function setProgress(pct, text) {
  el.progressBar.style.width = Math.max(2, pct) + '%';
  el.progressText.textContent = text || '';
}

function currentSettings() {
  // merge live UI field values into a settings snapshot for this save
  const s = JSON.parse(JSON.stringify(settings));
  s.filenameTemplate = el.filename.value || '{{title}}';
  s.folder = el.folder.value || '';
  s.downloadImages = el.dlImages.checked;
  const tagProp = s.properties.find((p) => /^tags?$/i.test(p.key));
  if (tagProp) tagProp.value = el.tags.value;
  return s;
}

function renderPreview() {
  if (!clipResult) return;
  const note = buildNote(currentSettings(), clipResult.meta, clipResult.markdown);
  el.preview.textContent = note.content.slice(0, 6000);
  el.blockCount.textContent = `${clipResult.blockCount} 区块 · ${clipResult.images.length} 图片`;
}

/* ----------------------------- save ----------------------------- */
async function onSave() {
  if (!clipResult) return;
  el.saveBtn.disabled = true;
  const s = currentSettings();
  const note = buildNote(s, clipResult.meta, clipResult.markdown);

  try {
    // resolve images (fetch in page context to carry auth) for fs mode
    let images = [];
    if (s.downloadImages && clipResult.images.length && s.saveMode === 'fs') {
      setProgress(10, '下载图片…'); el.progress.classList.remove('hidden');
      images = await resolveImages(clipResult.images);
    }

    if (s.saveMode === 'fs') {
      if (!vaultHandle) throw new Error('请先选择 Obsidian 仓库目录');
      if (!(await ensurePermission(vaultHandle))) throw new Error('未授予目录写入权限');
      const r = await writeNote({
        handle: vaultHandle, folder: note.folder, filename: note.filename,
        content: note.content, overwrite: s.overwrite,
        images, attachmentsFolder: s.attachmentsFolder
      });
      toast(`✅ 已保存到 ${vaultHandle.name}/${r.path}` + (r.images ? `（含 ${r.images} 张图片）` : ''), 'ok');
    } else if (s.saveMode === 'uri') {
      const vault = el.vaultInput.value.trim();
      if (!vault) throw new Error('请填写 Obsidian 仓库名称');
      const uri = buildObsidianUri({
        vault, file: note.filename, folder: note.folder,
        content: note.content, overwrite: s.overwrite
      });
      openObsidian(uri);
      toast('已通过 obsidian:// 发送到 Obsidian', 'ok');
    } else {
      downloadMarkdown((note.folder ? note.folder.replace(/\//g, '_') + '_' : '') + note.filename, note.content);
      toast('已下载 Markdown 文件', 'ok');
    }
  } catch (e) {
    toast('保存失败：' + (e.message || e), 'err');
  } finally {
    el.saveBtn.disabled = false;
    el.progress.classList.add('hidden');
  }
}

async function resolveImages(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    setProgress(10 + Math.round((i / list.length) * 60), `下载图片 ${i + 1}/${list.length}`);
    try {
      const r = await sendToTab('fetchImage', { src: list[i].src });
      if (r && r.dataUrl) out.push({ name: list[i].name, blob: dataUrlToBlob(r.dataUrl) });
    } catch (e) { /* skip */ }
  }
  return out;
}

async function onCopy() {
  if (!clipResult) return;
  const note = buildNote(currentSettings(), clipResult.meta, clipResult.markdown);
  await navigator.clipboard.writeText(note.content);
  toast('已复制 Markdown 到剪贴板', 'ok');
}

/* ----------------------------- toast ----------------------------- */
let toastTimer;
function toast(msg, kind) {
  el.toast.textContent = msg;
  el.toast.className = 'toast ' + (kind || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 3200);
}

// live preview when editing fields after a clip
['filename', 'folder', 'tags'].forEach((id) =>
  $(id).addEventListener('input', () => clipResult && renderPreview()));

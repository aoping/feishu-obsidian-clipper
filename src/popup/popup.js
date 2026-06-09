/* popup.js — clip Feishu docs (OpenAPI) OR any web page (content script),
   with web highlighting, template selection, interpreter, and Obsidian save. */
import {
  fsSupported, pickVault, getVaultHandle, ensurePermission, writeNote, writeAttachments,
  buildObsidianUri, openObsidian, downloadMarkdown, downloadFile
} from '../lib/vault.mjs';
import { getSettings, saveSettings, buildNote, selectTemplate, collectPrompts, defaultTemplate } from '../lib/template.mjs';

const $ = (id) => document.getElementById(id);
const el = {
  statusDot: $('statusDot'), statusText: $('statusText'),
  vaultName: $('vaultName'), pickVault: $('pickVault'),
  fsRow: $('fsRow'), uriRow: $('uriRow'), vaultInput: $('vaultInput'),
  hlCard: $('hlCard'), hlCount: $('hlCount'), hlToggleBtn: $('hlToggleBtn'), hlClearBtn: $('hlClearBtn'),
  tplSelect: $('tplSelect'),
  filename: $('filename'), folder: $('folder'), tags: $('tags'), dlImages: $('dlImages'),
  preview: $('preview'), blockCount: $('blockCount'),
  progress: $('progress'), progressBar: $('progressBar'), progressText: $('progressText'),
  clipBtn: $('clipBtn'), aiBtn: $('aiBtn'), saveBtn: $('saveBtn'), copyBtn: $('copyBtn'), diagBtn: $('diagBtn'),
  openSettings: $('openSettings'), toast: $('toast')
};

let settings, activeTab, clipResult = null, vaultHandle = null;
let activeTplIdx = 0, prompts = {}, pageKind = 'none', hlActive = false;

init();

async function init() {
  settings = await getSettings();
  el.dlImages.checked = settings.downloadImages;
  setMode(fsSupported ? settings.saveMode : (settings.saveMode === 'fs' ? 'download' : settings.saveMode));
  el.vaultInput.value = settings.vaultName || '';
  vaultHandle = await getVaultHandle().catch(() => null);
  renderVault();
  renderTplSelect();
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await detectPage();
  loadTplFields();
  bindEvents();
  await maybeAutoClip();
}

function bindEvents() {
  el.openSettings.onclick = () => chrome.runtime.openOptionsPage();
  el.pickVault.onclick = onPickVault;
  el.clipBtn.onclick = onClip;
  el.aiBtn.onclick = onRunAI;
  el.saveBtn.onclick = onSave;
  el.copyBtn.onclick = onCopy;
  el.diagBtn.onclick = onDiagnose;
  el.hlToggleBtn.onclick = onToggleHighlighter;
  el.hlClearBtn.onclick = onClearHighlights;
  el.tplSelect.onchange = () => { activeTplIdx = +el.tplSelect.value; prompts = {}; loadTplFields(); if (clipResult) renderPreview(); };
  document.querySelectorAll('input[name="saveMode"]').forEach((r) => { r.onchange = () => { setMode(r.value); persistPartial(); }; });
  document.querySelectorAll('input[name="clipMode"]').forEach((r) => { r.onchange = () => { if (clipResult) clipResult = null; }; });
  [el.filename, el.folder, el.tags, el.vaultInput].forEach((i) => i.addEventListener('change', persistPartial));
  el.dlImages.addEventListener('change', persistPartial);
  ['filename', 'folder', 'tags'].forEach((id) => $(id).addEventListener('input', () => clipResult && renderPreview()));
}

/* --------------------------- content-script bridge --------------------------- */
function sendTab(action, extra) {
  return new Promise((resolve) => {
    try { chrome.tabs.sendMessage(activeTab.id, Object.assign({ action }, extra || {}), (r) => { void chrome.runtime.lastError; resolve(r); }); }
    catch (e) { resolve(null); }
  });
}
async function ensureContent() {
  const ping = await sendTab('hl-state');
  if (ping && ping.ok) return true;
  try {
    await chrome.scripting.executeScript({ target: { tabId: activeTab.id }, files: ['src/lib/html-to-md.js', 'src/content/highlighter.js'] });
    await chrome.scripting.insertCSS({ target: { tabId: activeTab.id }, files: ['src/content/highlighter.css'] });
    return true;
  } catch (e) { return false; }
}

/* ------------------------------ template UI ------------------------------ */
function renderTplSelect() {
  el.tplSelect.innerHTML = '';
  settings.templates.forEach((t, i) => {
    const o = document.createElement('option');
    o.value = i; o.textContent = t.name || ('模板 ' + (i + 1));
    el.tplSelect.appendChild(o);
  });
  el.tplSelect.value = String(activeTplIdx);
}
function currentTpl() { return settings.templates[activeTplIdx] || defaultTemplate(); }
function loadTplFields() {
  const t = currentTpl();
  el.filename.value = t.filenameTemplate || '{{title}}';
  el.folder.value = t.folder || '';
  const tagProp = (t.properties || []).find((p) => /^tags?$/i.test(p.key));
  el.tags.value = tagProp ? tagProp.value : '';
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
  await saveSettings(settings);
}

/* vault */
async function onPickVault() {
  try { vaultHandle = await pickVault(); renderVault(); toast('已连接仓库目录：' + vaultHandle.name, 'ok'); }
  catch (e) { if (e && e.name !== 'AbortError') toast('选择目录失败：' + (e.message || e), 'err'); }
}
function renderVault() {
  if (!fsSupported) { el.pickVault.disabled = true; el.vaultName.textContent = '浏览器不支持直接写入'; return; }
  el.vaultName.textContent = vaultHandle ? '📁 ' + vaultHandle.name : '未连接仓库目录';
  el.pickVault.textContent = vaultHandle ? '更换' : '选择仓库目录';
}

/* --------------------- detect page kind + select template --------------------- */
async function detectPage() {
  if (!activeTab || !/^https?:/.test(activeTab.url || '')) {
    pageKind = 'none'; setStatus('bad', '请在网页或飞书文档页面使用'); el.clipBtn.disabled = true;
    el.hlCard.classList.add('hidden'); return;
  }
  const res = await chrome.runtime.sendMessage({ action: 'detect', url: activeTab.url }).catch(() => null);
  if (res && res.ok && res.parsed && res.parsed.type) {
    pageKind = 'feishu';
    el.hlCard.classList.add('hidden');
    el.dlImages.parentElement.classList.remove('hidden');
    el.diagBtn.classList.remove('hidden');
    const picked = selectTemplate(settings.templates, activeTab.url, 'feishu');
    activeTplIdx = Math.max(0, settings.templates.indexOf(picked));
    renderTplSelect();
    setStatus('ok', `已识别飞书文档（${res.parsed.type}）· 模板「${picked.name}」`);
    el.clipBtn.disabled = false; el.clipBtn.textContent = '抓取并预览';
  } else {
    // any other http(s) page -> universal web clip
    pageKind = 'web';
    el.hlCard.classList.remove('hidden');
    el.dlImages.parentElement.classList.add('hidden'); // web images stay as remote links
    el.diagBtn.classList.add('hidden');
    const picked = selectTemplate(settings.templates, activeTab.url, 'web');
    activeTplIdx = Math.max(0, settings.templates.indexOf(picked));
    renderTplSelect();
    const host = safeHost(activeTab.url);
    const p = res && res.parsed;
    if (p && (p.unsupported || p.feishuHost)) setStatus('ok', `飞书页面（非文档）· 将按网页正文剪藏 · ${host}`);
    else setStatus('ok', `网页：${host} · 模板「${picked.name}」`);
    el.clipBtn.disabled = false; el.clipBtn.textContent = '剪藏网页';
    await ensureContent();
    await refreshHlState();
  }
}
function setStatus(kind, text) { el.statusDot.className = 'dot ' + (kind || ''); el.statusText.textContent = text; }
function safeHost(u) { try { return new URL(u).host; } catch (e) { return u || ''; } }

/* ------------------------------ highlighter ------------------------------ */
async function refreshHlState() {
  const r = await sendTab('hl-state');
  if (r && r.ok) {
    hlActive = !!r.active;
    el.hlCount.textContent = (r.count || 0) + ' 条';
    el.hlToggleBtn.textContent = hlActive ? '退出高亮模式' : '开启高亮模式';
    el.hlToggleBtn.classList.toggle('on', hlActive);
  }
}
async function onToggleHighlighter() {
  await ensureContent();
  await sendTab('hl-toggle');
  await refreshHlState();
  if (hlActive) { window.close(); } // get out of the way so the user can highlight
}
async function onClearHighlights() {
  await ensureContent();
  await sendTab('hl-clear');
  await refreshHlState();
  toast('已清除本页高亮', 'ok');
}
function currentClipMode() {
  const r = document.querySelector('input[name="clipMode"]:checked');
  return r ? r.value : 'page';
}

/* effective template from editable popup fields */
function effectiveTpl() {
  const t = JSON.parse(JSON.stringify(currentTpl()));
  t.filenameTemplate = el.filename.value || '{{title}}';
  t.folder = el.folder.value || '';
  const tagProp = (t.properties || []).find((p) => /^tags?$/i.test(p.key));
  if (tagProp) tagProp.value = el.tags.value;
  else if (el.tags.value.trim()) t.properties.push({ key: 'tags', value: el.tags.value, type: 'multitext' });
  return t;
}

/* ------------------------------- clip ------------------------------- */
async function onClip() {
  if (pageKind === 'web') return onClipWeb();
  return onClipFeishu();
}

async function onClipWeb() {
  el.clipBtn.disabled = true;
  el.progress.classList.remove('hidden');
  setProgress(35, '正在提取网页正文…');
  try {
    await ensureContent();
    const mode = currentClipMode();
    const res = await sendTab('web-extract', { mode });
    if (!res || !res.ok) throw new Error(res ? res.error : '提取失败（请刷新页面后重试）');
    clipResult = {
      meta: res.data.meta, markdown: res.data.markdown,
      blockCount: 0, imageCount: 0, images: [], imageOkCount: 0, imageErrors: [],
      downloadImages: false, unsupported: {}, fileCount: 0
    };
    prompts = {};
    renderPreview();
    setProgress(100, `完成：${res.data.meta.wordCount || 0} 词 · 高亮 ${res.data.meta.highlightCount || 0} 条`);
    el.saveBtn.classList.remove('hidden');
    el.copyBtn.classList.remove('hidden');
    el.clipBtn.textContent = '重新提取';

    const promptList = collectPrompts(effectiveTpl());
    if (promptList.length && settings.interpreter && settings.interpreter.enabled) {
      el.aiBtn.classList.remove('hidden');
      if (settings.interpreter.autoRun) await runInterpreter(promptList);
    } else { el.aiBtn.classList.add('hidden'); }

    toast(`已提取「${res.data.meta.title}」，可预览后保存`, 'ok');
  } catch (e) {
    toast('提取失败：' + (e.message || e), 'err');
    setProgress(0, '');
  } finally {
    el.clipBtn.disabled = false;
    setTimeout(() => el.progress.classList.add('hidden'), 1200);
  }
}

async function onClipFeishu() {
  el.clipBtn.disabled = true;
  el.progress.classList.remove('hidden');
  let p = 8; setProgress(p, '正在通过飞书 OpenAPI 获取文档…');
  const timer = setInterval(() => { p = Math.min(90, p + 6); setProgress(p, '正在获取并转换…'); }, 400);
  try {
    const res = await chrome.runtime.sendMessage({
      action: 'clip', url: activeTab.url,
      options: { downloadImages: el.dlImages.checked, attachmentsFolder: settings.attachmentsFolder, imageLinkStyle: settings.imageLinkStyle }
    });
    if (!res || !res.ok) throw new Error(res ? res.error : '获取失败');
    clipResult = res.data;
    prompts = {};
    renderPreview();
    const okN = clipResult.imageOkCount || 0, totalN = clipResult.imageCount || 0;
    setProgress(100, `完成：${clipResult.blockCount} 块 · 图片 ${okN}/${totalN}`);
    el.saveBtn.classList.remove('hidden');
    el.copyBtn.classList.remove('hidden');
    el.clipBtn.textContent = '重新获取';

    const promptList = collectPrompts(effectiveTpl());
    if (promptList.length && settings.interpreter && settings.interpreter.enabled) {
      el.aiBtn.classList.remove('hidden');
      if (settings.interpreter.autoRun) await runInterpreter(promptList);
    } else { el.aiBtn.classList.add('hidden'); }

    if (totalN && !clipResult.downloadImages) {
      toast('已获取文档，但「下载图片」未开启——附件不会写入，请勾选后重新获取', 'err');
    } else if (clipResult.imageErrors && clipResult.imageErrors.length) {
      toast(`有 ${clipResult.imageErrors.length} 张图未下载：${clipResult.imageErrors[0]}`, 'err');
    } else {
      toast(`已获取文档（图片 ${okN}/${totalN}）${unsupportedSummary(clipResult.unsupported)}，可预览后保存`, 'ok');
    }
  } catch (e) {
    toast('获取失败：' + (e.message || e), 'err');
    setProgress(0, '');
  } finally {
    clearInterval(timer);
    el.clipBtn.disabled = false;
    setTimeout(() => el.progress.classList.add('hidden'), 1200);
  }
}

// One-click clip when invoked from the in-page toolbar (stores pendingClipMode).
async function maybeAutoClip() {
  if (pageKind !== 'web') return;
  const pend = await new Promise((r) => { try { chrome.storage.local.get('pendingClipMode', (x) => r(x && x.pendingClipMode)); } catch (e) { r(null); } });
  if (!pend) return;
  try { chrome.storage.local.remove('pendingClipMode'); } catch (e) {}
  const radio = document.querySelector('input[name="clipMode"][value="' + pend + '"]');
  if (radio) radio.checked = true;
  await onClipWeb();
}

function setProgress(pct, text) { el.progressBar.style.width = Math.max(2, pct) + '%'; el.progressText.textContent = text || ''; }

function renderPreview() {
  if (!clipResult) return;
  const note = buildNote(effectiveTpl(), clipResult.meta, clipResult.markdown, prompts);
  el.preview.textContent = note.content.slice(0, 6000);
  if (pageKind === 'web') {
    el.blockCount.textContent = `${clipResult.meta.wordCount || 0} 词 · 高亮 ${clipResult.meta.highlightCount || 0} 条`;
  } else {
    el.blockCount.textContent = `${clipResult.blockCount} 块 · ${clipResult.imageCount} 图`;
  }
}

/* interpreter */
async function onRunAI() {
  const promptList = collectPrompts(effectiveTpl());
  if (!promptList.length) { toast('当前模板没有 AI 提示变量 {{"..."}}', 'err'); return; }
  await runInterpreter(promptList);
}
async function runInterpreter(promptList) {
  el.aiBtn.disabled = true;
  const prev = el.aiBtn.textContent; el.aiBtn.textContent = '…';
  try {
    const res = await chrome.runtime.sendMessage({
      action: 'interpret',
      payload: {
        interpreter: settings.interpreter, prompts: promptList,
        context: currentTpl().context || '', title: clipResult.meta.title, content: clipResult.markdown
      }
    });
    if (!res || !res.ok) throw new Error(res ? res.error : 'AI 处理失败');
    prompts = Object.assign({}, prompts, res.data.responses || {});
    renderPreview();
    toast('AI 处理完成，已填入提示变量', 'ok');
  } catch (e) {
    toast('AI 处理失败：' + (e.message || e), 'err');
  } finally { el.aiBtn.disabled = false; el.aiBtn.textContent = prev; }
}

/* save */
function base64ToBlob(b64, type) {
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: type || 'application/octet-stream' });
}

async function onSave() {
  if (!clipResult) return;
  el.saveBtn.disabled = true;
  const note = buildNote(effectiveTpl(), clipResult.meta, clipResult.markdown, prompts);
  const imageBlobs = (clipResult.images || []).map((im) => ({ name: im.name, blob: base64ToBlob(im.base64, im.contentType) }));
  const s = settings;
  try {
    if (s.saveMode === 'fs') {
      if (!vaultHandle) throw new Error('请先选择 Obsidian 仓库目录');
      if (!(await ensurePermission(vaultHandle))) throw new Error('未授予目录写入权限');
      const r = await writeNote({
        handle: vaultHandle, folder: note.folder, filename: note.filename,
        content: note.content, overwrite: s.overwrite, images: imageBlobs, attachmentsFolder: s.attachmentsFolder
      });
      const attPath = (note.folder ? note.folder + '/' : '') + s.attachmentsFolder + '/';
      if (clipResult.imageCount && !imageBlobs.length) {
        toast(`⚠️ 笔记已存到 ${vaultHandle.name}/${r.path}，但 ${clipResult.imageCount} 张图未下载，附件未写入`, 'err');
      } else {
        toast(`✅ 已保存到 ${vaultHandle.name}/${r.path}` + (r.images ? `（${r.images} 图写入 ${attPath}）` : ''), 'ok');
      }
    } else if (s.saveMode === 'uri') {
      const vault = el.vaultInput.value.trim();
      if (!vault) throw new Error('请填写 Obsidian 仓库名称');
      let imgN = 0;
      if (imageBlobs.length && vaultHandle && (await ensurePermission(vaultHandle).catch(() => false))) {
        imgN = await writeAttachments({ handle: vaultHandle, folder: note.folder, images: imageBlobs, attachmentsFolder: s.attachmentsFolder });
      }
      openObsidian(buildObsidianUri({ vault, file: note.filename, folder: note.folder, content: note.content, overwrite: s.overwrite }));
      toast('已通过 obsidian:// 发送到 Obsidian' + (imgN ? `（已写入 ${imgN} 图）` : ''), 'ok');
    } else {
      downloadMarkdown((note.folder ? note.folder.replace(/\//g, '_') + '_' : '') + note.filename, note.content);
      imageBlobs.forEach((im) => downloadFile(im.name, im.blob));
      toast(`已下载 Markdown` + (imageBlobs.length ? ` 及 ${imageBlobs.length} 张图片` : ''), 'ok');
    }
  } catch (e) {
    toast('保存失败：' + (e.message || e), 'err');
  } finally { el.saveBtn.disabled = false; }
}

async function onCopy() {
  if (!clipResult) return;
  const note = buildNote(effectiveTpl(), clipResult.meta, clipResult.markdown, prompts);
  await navigator.clipboard.writeText(note.content);
  toast('已复制 Markdown 到剪贴板', 'ok');
}

function unsupportedSummary(un) {
  const keys = un ? Object.keys(un) : [];
  if (!keys.length) return '';
  return '（' + keys.map((k) => `${k}×${un[k]}`).join('、') + ' 无法转 MD）';
}

/* self-diagnostic (Feishu only) */
async function onDiagnose() {
  if (!activeTab || !/^https?:/.test(activeTab.url || '')) { toast('请在飞书文档页面使用', 'err'); return; }
  el.diagBtn.disabled = true;
  el.preview.textContent = '正在自检（读文档 / 列块 / 下图片 / 导画板）…';
  try {
    const res = await chrome.runtime.sendMessage({ action: 'diagnose', url: activeTab.url });
    if (!res || !res.ok) throw new Error(res ? res.error : '自检失败');
    const lines = (res.data.steps || []).map((s) => `${s.ok ? '✅' : '❌'} ${s.name}${s.msg ? '：' + s.msg : ''}`);
    const fails = (res.data.steps || []).filter((s) => !s.ok);
    el.preview.textContent = '【自检结果】\n' + lines.join('\n') +
      (fails.length ? '\n\n→ 多数失败为「应用权限未开通」或「应用对该文档无访问权限」。请到飞书开放平台补齐权限并发布版本后重试。' : '\n\n→ 全部通过，可正常剪藏。');
    toast(fails.length ? `自检发现 ${fails.length} 项问题，详见预览` : '自检全部通过', fails.length ? 'err' : 'ok');
  } catch (e) {
    el.preview.textContent = '自检失败：' + (e.message || e);
    toast('自检失败：' + (e.message || e), 'err');
  } finally { el.diagBtn.disabled = false; }
}

let toastTimer;
function toast(msg, kind) {
  el.toast.textContent = msg; el.toast.className = 'toast ' + (kind || '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 3400);
}

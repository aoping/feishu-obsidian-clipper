/* popup.js — drives clipping via background OpenAPI + saving to Obsidian */
import {
  fsSupported, pickVault, getVaultHandle, ensurePermission, writeNote, writeAttachments,
  buildObsidianUri, openObsidian, downloadMarkdown, downloadFile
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
  clipBtn: $('clipBtn'), saveBtn: $('saveBtn'), copyBtn: $('copyBtn'), diagBtn: $('diagBtn'),
  openSettings: $('openSettings'), toast: $('toast')
};

let settings, activeTab, clipResult = null, vaultHandle = null;

init();

async function init() {
  settings = await getSettings();
  el.dlImages.checked = settings.downloadImages;
  el.tags.value = (settings.properties.find((p) => /^tags?$/i.test(p.key)) || {}).value || '';
  setMode(fsSupported ? settings.saveMode : (settings.saveMode === 'fs' ? 'download' : settings.saveMode));
  el.vaultInput.value = settings.vaultName || '';
  vaultHandle = await getVaultHandle().catch(() => null);
  renderVault();
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await detectDoc();
  bindEvents();
}

function bindEvents() {
  el.openSettings.onclick = () => chrome.runtime.openOptionsPage();
  el.pickVault.onclick = onPickVault;
  el.clipBtn.onclick = onClip;
  el.saveBtn.onclick = onSave;
  el.copyBtn.onclick = onCopy;
  el.diagBtn.onclick = onDiagnose;
  document.querySelectorAll('input[name="saveMode"]').forEach((r) => {
    r.onchange = () => { setMode(r.value); persistPartial(); };
  });
  [el.filename, el.folder, el.tags, el.vaultInput].forEach((i) => i.addEventListener('change', persistPartial));
  el.dlImages.addEventListener('change', persistPartial);
  ['filename', 'folder', 'tags'].forEach((id) => $(id).addEventListener('input', () => clipResult && renderPreview()));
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
  const tagProp = settings.properties.find((p) => /^tags?$/i.test(p.key));
  if (tagProp) tagProp.value = el.tags.value;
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

/* detect */
async function detectDoc() {
  if (!activeTab || !/^https?:/.test(activeTab.url || '')) return setStatus('bad', '请在飞书 / Lark 文档页面使用');
  const res = await chrome.runtime.sendMessage({ action: 'detect', url: activeTab.url }).catch(() => null);
  if (res && res.ok && res.parsed) {
    setStatus('ok', `已识别飞书文档（${res.parsed.type}）· 将通过 OpenAPI 获取全文`);
    if (!el.filename.value) el.filename.value = settings.filenameTemplate;
    if (!el.folder.value) el.folder.value = settings.folder;
    el.clipBtn.disabled = false;
  } else {
    setStatus('bad', '当前页面不是飞书文档（docx / wiki / doc）');
  }
}
function setStatus(kind, text) { el.statusDot.className = 'dot ' + (kind || ''); el.statusText.textContent = text; }

/* clip via OpenAPI (background) */
async function onClip() {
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
    renderPreview();
    const okN = clipResult.imageOkCount || 0, totalN = clipResult.imageCount || 0;
    setProgress(100, `完成：${clipResult.blockCount} 块 · 图片 ${okN}/${totalN}`);
    el.saveBtn.classList.remove('hidden');
    el.copyBtn.classList.remove('hidden');
    el.clipBtn.textContent = '重新获取';
    if (totalN && !clipResult.downloadImages) {
      toast('已获取文档，但「下载图片」未开启——附件不会写入，请在设置/弹窗勾选后重新获取', 'err');
    } else if (clipResult.imageErrors && clipResult.imageErrors.length) {
      toast(`有 ${clipResult.imageErrors.length} 张图未下载：${clipResult.imageErrors[0]}`, 'err');
      console.warn('[飞书剪藏] 图片下载失败明细：\n' + clipResult.imageErrors.join('\n'));
    } else {
      toast(`已获取文档（图片 ${okN}/${totalN}）${unsupportedSummary(clipResult.unsupported)}，可预览后保存`, 'ok');
    }
    const uns = unsupportedSummary(clipResult.unsupported);
    if (uns) console.warn('[飞书剪藏] 注意：以下块无法转为 Markdown' + uns);
  } catch (e) {
    toast('获取失败：' + (e.message || e), 'err');
    setProgress(0, '');
  } finally {
    clearInterval(timer);
    el.clipBtn.disabled = false;
    setTimeout(() => el.progress.classList.add('hidden'), 1200);
  }
}
function setProgress(pct, text) { el.progressBar.style.width = Math.max(2, pct) + '%'; el.progressText.textContent = text || ''; }

function currentSettings() {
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
  el.blockCount.textContent = `${clipResult.blockCount} 块 · ${clipResult.imageCount} 图`;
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
  const s = currentSettings();
  const note = buildNote(s, clipResult.meta, clipResult.markdown);
  const imageBlobs = (clipResult.images || []).map((im) => ({ name: im.name, blob: base64ToBlob(im.base64, im.contentType) }));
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
        toast(`⚠️ 笔记已存到 ${vaultHandle.name}/${r.path}，但文档有 ${clipResult.imageCount} 张图却没下载到字节（多为画板权限/令牌问题），附件未写入。详见「重新获取」后的提示`, 'err');
      } else {
        toast(`✅ 已保存到 ${vaultHandle.name}/${r.path}` + (r.images ? `（${r.images} 图写入 ${attPath}）` : ''), 'ok');
      }
    } else if (s.saveMode === 'uri') {
      const vault = el.vaultInput.value.trim();
      if (!vault) throw new Error('请填写 Obsidian 仓库名称');
      // 把图片也写入 Obsidian 目录（若已授权仓库目录），保证 obsidian:// 笔记内的图片能渲染
      let imgN = 0;
      if (imageBlobs.length && vaultHandle && (await ensurePermission(vaultHandle).catch(() => false))) {
        imgN = await writeAttachments({ handle: vaultHandle, folder: note.folder, images: imageBlobs, attachmentsFolder: s.attachmentsFolder });
      }
      openObsidian(buildObsidianUri({ vault, file: note.filename, folder: note.folder, content: note.content, overwrite: s.overwrite }));
      toast('已通过 obsidian:// 发送到 Obsidian' + (imgN ? `（已写入 ${imgN} 图到附件目录）` : (imageBlobs.length ? '（提示：连接仓库目录后图片可一并写入）' : '')), 'ok');
    } else {
      // download mode：md + 逐张图片一起下载，便于放进 Obsidian 目录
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
  const note = buildNote(currentSettings(), clipResult.meta, clipResult.markdown);
  await navigator.clipboard.writeText(note.content);
  toast('已复制 Markdown 到剪贴板', 'ok');
}

function unsupportedSummary(un) {
  const keys = un ? Object.keys(un) : [];
  if (!keys.length) return '';
  return '（' + keys.map((k) => `${k}×${un[k]}`).join('、') + ' 无法转 MD）';
}

/* self-diagnostic: pinpoint whether a problem is permission/scope or content */
async function onDiagnose() {
  if (!activeTab || !/^https?:/.test(activeTab.url || '')) { toast('请在飞书文档页面使用', 'err'); return; }
  el.diagBtn.disabled = true;
  el.preview.textContent = '正在自检（读文档 / 列块 / 下图片 / 导画板）…';
  try {
    const res = await chrome.runtime.sendMessage({ action: 'diagnose', url: activeTab.url });
    if (!res || !res.ok) throw new Error(res ? res.error : '自检失败');
    const lines = (res.data.steps || []).map((s) => `${s.ok ? '✅' : '❌'} ${s.name}${s.msg ? '：' + s.msg : ''}`);
    const fails = (res.data.steps || []).filter((s) => !s.ok);
    el.preview.textContent =
      '【自检结果】\n' + lines.join('\n') +
      (fails.length
        ? '\n\n→ 多数失败为「应用权限未开通」或「应用对该文档无访问权限」。请到飞书开放平台为自建应用补齐对应权限并发布版本后重试。'
        : '\n\n→ 全部通过，可正常剪藏。');
    toast(fails.length ? `自检发现 ${fails.length} 项问题，详见预览` : '自检全部通过', fails.length ? 'err' : 'ok');
  } catch (e) {
    el.preview.textContent = '自检失败：' + (e.message || e);
    toast('自检失败：' + (e.message || e), 'err');
  } finally {
    el.diagBtn.disabled = false;
  }
}

let toastTimer;
function toast(msg, kind) {
  el.toast.textContent = msg; el.toast.className = 'toast ' + (kind || '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 3400);
}

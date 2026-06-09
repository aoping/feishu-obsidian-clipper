/*
 * vault.mjs  (ES module, used by popup + options pages)
 * Save layer for getting Markdown into an Obsidian vault.
 *
 * Three strategies, in order of fidelity to "存放到 Obsidian 目录":
 *   1) File System Access API  -> write .md (and attachments) DIRECTLY into the
 *      chosen vault folder. The directory handle is persisted in IndexedDB so the
 *      user only picks the vault once. This is the default & recommended path.
 *   2) obsidian:// URI         -> hand the note to the Obsidian desktop app
 *      (faithful to the official Web Clipper), which writes it into the vault.
 *   3) Download                 -> fall back to a .md download (browser w/o FS API).
 */

/* --------------------------- IndexedDB handle store --------------------------- */
const DB_NAME = 'feishu-clipper';
const STORE = 'handles';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, val) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const r = tx.objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function idbDel(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ------------------------------ FS Access API ------------------------------ */
export const fsSupported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

export async function pickVault(id = 'default') {
  if (!fsSupported) throw new Error('当前浏览器不支持 File System Access API，请改用 obsidian:// 或下载模式。');
  const handle = await window.showDirectoryPicker({ id: 'obsidian-vault', mode: 'readwrite' });
  await idbSet(id, handle);
  return handle;
}

export async function getVaultHandle(id = 'default') {
  return idbGet(id);
}

export async function clearVault(id = 'default') {
  return idbDel(id);
}

export async function ensurePermission(handle, mode = 'readwrite') {
  if (!handle) return false;
  const opts = { mode };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  return (await handle.requestPermission(opts)) === 'granted';
}

/** Resolve (creating as needed) a nested sub-directory from a path like "a/b/c". */
async function resolveDir(root, path, { create = true } = {}) {
  let dir = root;
  const parts = (path || '').split('/').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(sanitizeSegment(part), { create });
  }
  return dir;
}

function sanitizeSegment(seg) {
  return seg.replace(/[\\/:*?"<>|]+/g, '_').replace(/\.+$/, '').trim() || '_';
}

export function sanitizeFilename(name) {
  return (name || 'untitled')
    .replace(/[\\/:*?"<>|#^[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'untitled';
}

async function fileExists(dir, name) {
  try { await dir.getFileHandle(name); return true; } catch (e) { return false; }
}

async function uniqueName(dir, baseName) {
  if (!(await fileExists(dir, baseName))) return baseName;
  const m = /^(.*?)(\.md)$/i.exec(baseName) || [null, baseName, ''];
  for (let i = 2; i < 1000; i++) {
    const cand = `${m[1]} ${i}${m[2]}`;
    if (!(await fileExists(dir, cand))) return cand;
  }
  return `${m[1]} ${Date.now()}${m[2]}`;
}

/**
 * Write a note (and optional attachments) into the vault via FS Access API.
 * @returns {Promise<{path:string, images:number}>}
 */
export async function writeNote({
  handle, folder = '', filename, content, overwrite = false,
  images = [], attachmentsFolder = 'attachments'
}) {
  if (!(await ensurePermission(handle))) throw new Error('未获得 Obsidian 仓库目录的写入权限。');
  const dir = await resolveDir(handle, folder, { create: true });
  let name = sanitizeFilename(filename);
  if (!/\.md$/i.test(name)) name += '.md';
  if (!overwrite) name = await uniqueName(dir, name);

  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(content);
  await w.close();

  const written = await writeAttachments({ handle, folder, images, attachmentsFolder });
  return { path: joinPath(folder, name), images: written };
}

/**
 * Write ONLY the attachment images into the vault (no note). Used so that the
 * images land inside the Obsidian directory even in obsidian:// / download save
 * modes (where the note itself is delivered another way).
 * @returns {Promise<number>} number of images actually written
 */
export async function writeAttachments({
  handle, folder = '', images = [], attachmentsFolder = 'attachments'
}) {
  if (!handle || !images || !images.length) return 0;
  if (!(await ensurePermission(handle))) throw new Error('未获得 Obsidian 仓库目录的写入权限。');
  const attDir = await resolveDir(handle, joinPath(folder, attachmentsFolder), { create: true });
  let written = 0;
  for (const img of images) {
    if (!img.blob && !img.dataUrl) continue;
    try {
      const ih = await attDir.getFileHandle(sanitizeSegment(img.name), { create: true });
      const iw = await ih.createWritable();
      await iw.write(img.blob || dataUrlToBlob(img.dataUrl));
      await iw.close();
      written++;
    } catch (e) { /* skip a single bad image */ }
  }
  return written;
}

function joinPath(a, b) {
  return [a, b].map((s) => (s || '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
}

export function dataUrlToBlob(dataUrl) {
  const [head, b64] = dataUrl.split(',');
  const mime = (head.match(/data:(.*?);base64/) || [])[1] || 'application/octet-stream';
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

/* ------------------------------ obsidian:// URI ------------------------------ */
export function buildObsidianUri({ vault, file, content, folder = '', overwrite = false }) {
  const path = joinPath(folder, /\.md$/i.test(file) ? file : file + '.md');
  const params = new URLSearchParams();
  if (vault) params.set('vault', vault);
  params.set('file', path);
  params.set('content', content);
  if (overwrite) params.set('overwrite', 'true');
  else params.set('append', 'false');
  return 'obsidian://new?' + params.toString();
}

export function openObsidian(uri) {
  // Opening the URI hands off to the Obsidian desktop app.
  window.open(uri, '_blank');
}

/* -------------------------------- download -------------------------------- */
export function downloadMarkdown(filename, content) {
  let name = sanitizeFilename(filename);
  if (!/\.md$/i.test(name)) name += '.md';
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Download a single binary file (e.g. an attachment image) to the browser. */
export function downloadFile(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = sanitizeSegment(filename || 'file');
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

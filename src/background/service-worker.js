/* service-worker.js (classic worker — uses importScripts) */
importScripts('../lib/blocks-to-md.js', '../lib/feishu-api.js');

var DOC_MATCHES = [
  'https://*.feishu.cn/*', 'https://*.feishu.net/*',
  'https://*.larksuite.com/*', 'https://*.larkoffice.com/*',
  'https://bytedance.larkoffice.com/*'
];

chrome.runtime.onInstalled.addListener(function () {
  try {
    chrome.contextMenus.create({
      id: 'clip-feishu', title: '剪藏此飞书文档到 Obsidian',
      contexts: ['page'], documentUrlPatterns: DOC_MATCHES
    });
  } catch (e) {}
});

function openPopup() {
  if (chrome.action.openPopup) chrome.action.openPopup().catch(flashBadge);
  else flashBadge();
}
function flashBadge() {
  try {
    chrome.action.setBadgeText({ text: '●' });
    chrome.action.setBadgeBackgroundColor({ color: '#7c5cff' });
    setTimeout(function () { chrome.action.setBadgeText({ text: '' }); }, 4000);
  } catch (e) {}
}
chrome.commands.onCommand.addListener(function (c) { if (c === 'clip-current-doc') openPopup(); });
chrome.contextMenus.onClicked.addListener(function (i) { if (i.menuItemId === 'clip-feishu') openPopup(); });

/* --------------------------- settings --------------------------- */
function getSettings() {
  return new Promise(function (resolve) {
    chrome.storage.local.get('settings', function (r) { resolve((r && r.settings) || {}); });
  });
}

function buildApiCfg(s) {
  return {
    baseUrl: s.apiBaseUrl || 'https://open.feishu.cn/open-apis',
    authMode: s.authMode || (s.appId ? 'app' : 'token'),
    appId: s.appId || '', appSecret: s.appSecret || '',
    accessToken: s.accessToken || ''
  };
}

/* --------------------------- clip via OpenAPI --------------------------- */
async function clip(url, options) {
  var s = await getSettings();
  var cfg = buildApiCfg(s);
  if (cfg.authMode === 'token' && !cfg.accessToken) throw new Error('请先在「设置」中配置访问令牌或自建应用凭证');
  if (cfg.authMode === 'app' && (!cfg.appId || !cfg.appSecret)) throw new Error('请先在「设置」中配置 App ID / App Secret');

  var parsed = FeishuAPI.parseDocUrl(url);
  if (!parsed) throw new Error('无法从当前页面识别飞书文档（需 docx / wiki / doc 链接）');

  var client = FeishuAPI.api(cfg);

  // resolve wiki -> real docx token
  var docId = parsed.token;
  var docType = parsed.type;
  var wikiToken = parsed.type === 'wiki' ? parsed.token : '';
  if (parsed.type === 'wiki') {
    var node = await client.resolveWikiNode(parsed.token);
    if (node.obj_type && node.obj_type !== 'docx') {
      throw new Error('该 wiki 节点类型为 ' + node.obj_type + '，暂仅支持文档（docx）');
    }
    docId = node.obj_token || parsed.token;
    docType = 'docx';
  }

  var info = await client.getDocumentInfo(docId);
  var items = await client.listAllBlocks(docId);

  var attachmentsFolder = (options && options.attachmentsFolder) || s.attachmentsFolder || 'attachments';
  var imageLinkStyle = (options && options.imageLinkStyle) || s.imageLinkStyle || 'wikilink';
  var conv = BlocksMD.blocksToMarkdown(items, { attachmentsFolder: attachmentsFolder, imageLinkStyle: imageLinkStyle });

  // download images / boards bytes if requested
  var imagesOut = [];
  var imageErrors = [];
  if (options && options.downloadImages && conv.images.length) {
    for (var i = 0; i < conv.images.length; i++) {
      var asset = conv.images[i];
      try {
        var media = asset.kind === 'board'
          ? await client.downloadBoardImage(asset.token)
          : await client.downloadMedia(asset.token, { routeToken: docId, wikiToken: wikiToken });
        imagesOut.push({ name: asset.name, base64: media.base64, contentType: media.contentType });
      } catch (e) {
        imageErrors.push((asset.kind === 'board' ? '画板 ' : '图片 ') + asset.name + '：' + String(e && e.message || e));
      }
    }
  }

  var meta = {
    title: (info && info.title) || 'untitled',
    url: url.split('#')[0],
    docId: docId,
    docType: docType,
    revision: info && info.revision_id,
    author: '',
    breadcrumb: [],
    clippedAt: new Date().toISOString(),
    clippedDate: new Date().toISOString().slice(0, 10)
  };

  return { meta: meta, markdown: conv.markdown, images: imagesOut,
    imageCount: conv.images.length, imageOkCount: imagesOut.length,
    imageErrors: imageErrors, downloadImages: !!(options && options.downloadImages),
    unsupported: conv.unsupported || {},
    fileCount: conv.files.length, blockCount: items.length };
}

/* --------------------------- self-diagnostic --------------------------- */
// 逐步验证「读文档 / 列块 / 下图片 / 导画板」四个环节，定位是权限还是代码问题。
async function diagnose(url) {
  var steps = [];
  function add(name, ok, msg) { steps.push({ name: name, ok: ok, msg: msg || '' }); }

  var s = await getSettings();
  var cfg = buildApiCfg(s);
  if (cfg.authMode === 'token' && !cfg.accessToken) { add('凭证配置', false, '未配置访问令牌'); return { steps: steps }; }
  if (cfg.authMode === 'app' && (!cfg.appId || !cfg.appSecret)) { add('凭证配置', false, '未配置 App ID / App Secret'); return { steps: steps }; }
  add('凭证配置', true, cfg.authMode === 'app' ? '自建应用凭证' : '访问令牌');

  var parsed = FeishuAPI.parseDocUrl(url);
  if (!parsed) { add('识别文档链接', false, '当前页面不是飞书 docx/wiki/doc 链接'); return { steps: steps }; }
  add('识别文档链接', true, parsed.type + ' · ' + parsed.token);

  var client = FeishuAPI.api(cfg);
  var docId = parsed.token;
  var wikiToken = parsed.type === 'wiki' ? parsed.token : '';
  if (parsed.type === 'wiki') {
    try {
      var node = await client.resolveWikiNode(parsed.token);
      docId = node.obj_token || parsed.token;
      add('解析知识库节点', true, '类型 ' + (node.obj_type || '?'));
      if (node.obj_type && node.obj_type !== 'docx') add('文档类型', false, '该 wiki 节点为 ' + node.obj_type + '，仅支持 docx');
    } catch (e) { add('解析知识库节点', false, String(e && e.message || e)); return { steps: steps }; }
  }

  try { var info = await client.getDocumentInfo(docId); add('读取文档信息', true, '《' + (info.title || 'untitled') + '》'); }
  catch (e) { add('读取文档信息', false, String(e && e.message || e)); return { steps: steps }; }

  var items = [];
  try { items = await client.listAllBlocks(docId); add('列出全部块', true, items.length + ' 个块'); }
  catch (e) { add('列出全部块', false, String(e && e.message || e)); return { steps: steps }; }

  var conv = BlocksMD.blocksToMarkdown(items, {});
  var firstMedia = conv.images.find(function (a) { return a.kind === 'media'; });
  var firstBoard = conv.images.find(function (a) { return a.kind === 'board'; });

  if (firstMedia) {
    try { await client.downloadMedia(firstMedia.token, { routeToken: docId, wikiToken: wikiToken }); add('下载图片（样例）', true, '成功'); }
    catch (e) { add('下载图片（样例）', false, String(e && e.message || e)); }
  } else { add('下载图片（样例）', true, '文档无内嵌图片'); }

  if (firstBoard) {
    try { await client.downloadBoardImage(firstBoard.token); add('导出画板/时序图（样例）', true, '成功'); }
    catch (e) { add('导出画板/时序图（样例）', false, String(e && e.message || e)); }
  } else { add('导出画板/时序图（样例）', true, '文档无画板'); }

  var un = conv.unsupported || {};
  var unKeys = Object.keys(un);
  if (unKeys.length) add('不可转换的块', false, unKeys.map(function (k) { return k + '×' + un[k]; }).join('、') + '（仅能在原文档查看）');
  else add('不可转换的块', true, '无');

  return { steps: steps, docId: docId, blockCount: items.length };
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || !msg.action) return;
  if (msg.action === 'detect') {
    sendResponse({ ok: true, parsed: FeishuAPI.parseDocUrl(msg.url) });
    return;
  }
  if (msg.action === 'clip') {
    clip(msg.url, msg.options)
      .then(function (data) { sendResponse({ ok: true, data: data }); })
      .catch(function (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); });
    return true; // async
  }
  if (msg.action === 'diagnose') {
    diagnose(msg.url)
      .then(function (data) { sendResponse({ ok: true, data: data }); })
      .catch(function (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); });
    return true; // async
  }
});

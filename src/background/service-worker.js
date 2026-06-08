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

  // download images (and files) bytes if requested
  var imagesOut = [];
  if (options && options.downloadImages && conv.images.length) {
    for (var i = 0; i < conv.images.length; i++) {
      try {
        var media = await client.downloadMedia(conv.images[i].token);
        imagesOut.push({ name: conv.images[i].name, base64: media.base64, contentType: media.contentType });
      } catch (e) { /* skip a failed image */ }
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
    imageCount: conv.images.length, fileCount: conv.files.length, blockCount: items.length };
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
});

/* service-worker.js (classic worker — uses importScripts) */
importScripts('../lib/blocks-to-md.js', '../lib/feishu-api.js');

var DOC_MATCHES = [
  'https://*.feishu.cn/*', 'https://*.feishu.net/*',
  'https://*.larksuite.com/*', 'https://*.larkoffice.com/*',
  'https://bytedance.larkoffice.com/*'
];

chrome.runtime.onInstalled.addListener(function () {
  try {
    chrome.contextMenus.removeAll(function () {
      chrome.contextMenus.create({ id: 'clip-feishu', title: '剪藏此飞书文档到 Obsidian', contexts: ['page'], documentUrlPatterns: DOC_MATCHES });
      chrome.contextMenus.create({ id: 'clip-page', title: '剪藏整页到 Obsidian', contexts: ['page'] });
      chrome.contextMenus.create({ id: 'clip-selection', title: '剪藏选区到 Obsidian', contexts: ['selection'] });
      chrome.contextMenus.create({ id: 'hl-selection', title: '高亮选中文本', contexts: ['selection'] });
      chrome.contextMenus.create({ id: 'hl-toggle', title: '开启/关闭网页高亮模式', contexts: ['page'] });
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

// Talk to the content script in a given (or the active) tab.
function sendToTab(tabId, message) {
  return new Promise(function (resolve) {
    try { chrome.tabs.sendMessage(tabId, message, function (r) { void chrome.runtime.lastError; resolve(r); }); }
    catch (e) { resolve(null); }
  });
}
function withActiveTab(cb) {
  chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) { if (tabs && tabs[0]) cb(tabs[0]); });
}

chrome.commands.onCommand.addListener(function (c) {
  if (c === 'clip-current-doc') openPopup();
  else if (c === 'toggle-highlighter') withActiveTab(function (t) { sendToTab(t.id, { action: 'hl-toggle' }); });
});

chrome.contextMenus.onClicked.addListener(function (i, tab) {
  if (i.menuItemId === 'clip-feishu' || i.menuItemId === 'clip-page' || i.menuItemId === 'clip-selection') {
    openPopup();
  } else if (i.menuItemId === 'hl-selection') {
    if (tab) sendToTab(tab.id, { action: 'hl-add-selection' });
  } else if (i.menuItemId === 'hl-toggle') {
    if (tab) sendToTab(tab.id, { action: 'hl-toggle' });
  }
});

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
  if (!parsed || !parsed.type) {
    if (parsed && parsed.unsupported) throw new Error('检测到飞书「' + parsed.subtype + '」对象，仅支持转换新版文档(docx)与知识库(wiki)文档；多维表格/电子表格/思维笔记/文件等请在原应用查看');
    throw new Error('无法从当前页面识别飞书文档（需 docx / wiki / doc 链接）。当前地址：' + ((parsed && (parsed.host + parsed.path)) || url));
  }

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

  var wordCount = (conv.markdown.replace(/[#>*`\-\[\]()|]/g, ' ').match(/[\u4e00-\u9fa5]|[A-Za-z0-9]+/g) || []).length;
  var meta = {
    title: (info && info.title) || 'untitled',
    url: url.split('#')[0],
    docId: docId,
    docType: docType,
    revision: info && info.revision_id,
    author: '',
    description: conv.markdown.replace(/[#>*`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200),
    breadcrumb: [],
    wordCount: wordCount,
    blockCount: items.length,
    imageCount: conv.images.length,
    clippedAt: new Date().toISOString(),
    clippedDate: new Date().toISOString().slice(0, 10)
  };

  return { meta: meta, markdown: conv.markdown, images: imagesOut,
    imageCount: conv.images.length, imageOkCount: imagesOut.length,
    imageErrors: imageErrors, downloadImages: !!(options && options.downloadImages),
    unsupported: conv.unsupported || {},
    fileCount: conv.files.length, blockCount: items.length };
}

/* --------------------------- Interpreter (AI) --------------------------- */
// Resolve prompt variables {{"..."}} by calling an OpenAI-compatible chat API.
// Returns a map { promptText: answer }. One request answers all prompts as JSON.
async function interpret(payload) {
  var cfg = (payload && payload.interpreter) || {};
  if (!cfg.enabled) throw new Error('Interpreter（AI）未启用，请在设置中开启并填写 API Key');
  if (!cfg.apiKey) throw new Error('未配置 Interpreter 的 API Key');
  var prompts = (payload.prompts || []).filter(Boolean);
  if (!prompts.length) return { responses: {} };

  var base = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  var content = String(payload.content || '').slice(0, 12000);
  var ctx = payload.context ? ('\n\n附加说明：' + payload.context) : '';

  var sys = '你是一个网页/文档剪藏助手。基于提供的文档内容回答每条指令（prompt）。' +
    '严格只返回一个 JSON 对象，键为 prompt 的数字下标（"0","1",...），值为对应回答的纯文本（Markdown 可用），不要包含多余解释。';
  var userList = prompts.map(function (p, i) { return i + '. ' + p; }).join('\n');
  var user = '文档标题：' + (payload.title || '') + ctx +
    '\n\n=== 文档内容开始 ===\n' + content + '\n=== 文档内容结束 ===\n\n' +
    '请逐条处理以下指令并返回 JSON：\n' + userList;

  var res = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.apiKey },
    body: JSON.stringify({
      model: cfg.model || 'gpt-4o-mini',
      temperature: 0.2,
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
      response_format: { type: 'json_object' }
    })
  });
  var j = null;
  try { j = await res.json(); } catch (e) {}
  if (!res.ok) {
    var em = (j && j.error && j.error.message) || ('HTTP ' + res.status);
    throw new Error('Interpreter 请求失败：' + em + '（请检查 Base URL / API Key / 模型名，并确认已授权该接口域名访问）');
  }
  var text = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content || '{}';
  var obj = {};
  try { obj = JSON.parse(text); } catch (e) {
    var m = text.match(/\{[\s\S]*\}/); if (m) { try { obj = JSON.parse(m[0]); } catch (e2) {} }
  }
  var responses = {};
  prompts.forEach(function (p, i) { responses[p] = obj[String(i)] != null ? String(obj[String(i)]) : (obj[p] != null ? String(obj[p]) : ''); });
  return { responses: responses };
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
  if (!parsed || !parsed.type) {
    var why = (parsed && parsed.unsupported)
      ? ('检测到飞书「' + parsed.subtype + '」对象，仅支持新版文档(docx)/知识库(wiki)文档；多维表格/电子表格/思维笔记/文件暂不支持')
      : (parsed && parsed.feishuHost)
        ? ('已是飞书域名但地址里没有 docx/wiki 文档标识：' + parsed.path + '。请确认这是一篇「新版文档」或「知识库」文档（旧版 doc 需 /docs/、/doc/ 形式）')
        : ('当前页面不是飞书文档：' + ((parsed && (parsed.host + parsed.path)) || url));
    add('识别文档链接', false, why);
    return { steps: steps };
  }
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
  if (msg.action === 'open-popup') {
    try { if (msg.clipMode) chrome.storage.local.set({ pendingClipMode: msg.clipMode }); } catch (e) {}
    openPopup();
    sendResponse({ ok: true });
    return;
  }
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
  if (msg.action === 'interpret') {
    interpret(msg.payload)
      .then(function (data) { sendResponse({ ok: true, data: data }); })
      .catch(function (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); });
    return true; // async
  }
});

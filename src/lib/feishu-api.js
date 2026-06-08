/*
 * feishu-api.js  (classic script, loaded in the background service worker via
 * importScripts; also CommonJS-exported for tests)
 *
 * Thin client for the Feishu/Lark Open Platform REST API used to read docx content:
 *   - tenant_access_token via app_id/app_secret (internal app), cached
 *   - GET /docx/v1/documents/{id}            -> title / revision
 *   - GET /docx/v1/documents/{id}/blocks     -> all blocks (paginated, page_size 500)
 *   - GET /wiki/v2/spaces/get_node           -> resolve wiki token -> real obj_token
 *   - GET /drive/v1/medias/{token}/download  -> image / file bytes
 */
(function (root) {
  'use strict';

  var tokenCache = { value: '', expireAt: 0 };

  function api(cfg) {
    var base = (cfg.baseUrl || 'https://open.feishu.cn/open-apis').replace(/\/+$/, '');

    async function getToken() {
      if (cfg.authMode === 'token') {
        if (!cfg.accessToken) throw new Error('未配置访问令牌（access token）');
        return cfg.accessToken.trim();
      }
      // app credential mode -> tenant_access_token
      if (!cfg.appId || !cfg.appSecret) throw new Error('未配置 App ID / App Secret');
      var now = Date.now();
      if (tokenCache.value && tokenCache.expireAt - 60000 > now) return tokenCache.value;
      var res = await fetch(base + '/auth/v3/tenant_access_token/internal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ app_id: cfg.appId.trim(), app_secret: cfg.appSecret.trim() })
      });
      var j = await res.json();
      if (j.code !== 0) throw new Error('获取 tenant_access_token 失败: ' + (j.msg || j.code));
      tokenCache.value = j.tenant_access_token;
      tokenCache.expireAt = now + (j.expire || 7200) * 1000;
      return tokenCache.value;
    }

    async function authedGet(pathQuery) {
      var token = await getToken();
      var res = await fetch(base + pathQuery, {
        headers: { 'Authorization': 'Bearer ' + token }
      });
      var j = await res.json();
      if (j.code !== 0) {
        var hint = (j.code === 99991663 || j.code === 99991661) ? '（令牌无效或过期）'
          : (j.code === 1062502 || j.code === 131006 || res.status === 403) ? '（无文档访问权限，请确认应用/用户对该文档有读取权限）' : '';
        throw new Error('API 错误 ' + j.code + ': ' + (j.msg || '') + hint);
      }
      return j.data;
    }

    async function getDocumentInfo(docId) {
      var data = await authedGet('/docx/v1/documents/' + docId);
      return data.document || {};
    }

    async function listAllBlocks(docId) {
      var items = [];
      var pageToken = '';
      var guard = 0;
      do {
        var q = '/docx/v1/documents/' + docId + '/blocks?page_size=500&document_revision_id=-1' +
          (pageToken ? '&page_token=' + encodeURIComponent(pageToken) : '');
        var data = await authedGet(q);
        items = items.concat(data.items || []);
        pageToken = data.has_more ? data.page_token : '';
        guard++;
      } while (pageToken && guard < 200);
      return items;
    }

    // wiki node token -> { obj_token, obj_type }
    async function resolveWikiNode(wikiToken) {
      var data = await authedGet('/wiki/v2/spaces/get_node?token=' + encodeURIComponent(wikiToken) + '&obj_type=wiki');
      return data.node || {};
    }

    // download media bytes -> { base64, contentType } (token mode-aware via auth header)
    async function downloadMedia(fileToken) {
      var token = await getToken();
      var res = await fetch(base + '/drive/v1/medias/' + fileToken + '/download', {
        headers: { 'Authorization': 'Bearer ' + token }
      });
      if (!res.ok) throw new Error('下载媒体失败 HTTP ' + res.status);
      var buf = await res.arrayBuffer();
      var ct = res.headers.get('Content-Type') || 'application/octet-stream';
      return { base64: arrayBufferToBase64(buf), contentType: ct };
    }

    return {
      getDocumentInfo: getDocumentInfo,
      listAllBlocks: listAllBlocks,
      resolveWikiNode: resolveWikiNode,
      downloadMedia: downloadMedia
    };
  }

  function arrayBufferToBase64(buf) {
    var bytes = new Uint8Array(buf);
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  // Parse a Feishu doc URL -> { type, token }. type: 'docx' | 'wiki' | 'doc'
  function parseDocUrl(url) {
    try {
      var u = new URL(url);
      var m = u.pathname.match(/\/(docx|wiki|docs|doc)\/([A-Za-z0-9]+)/);
      if (!m) return null;
      var type = m[1] === 'docs' || m[1] === 'doc' ? 'doc' : m[1];
      return { type: type, token: m[2], host: u.host };
    } catch (e) { return null; }
  }

  var out = { api: api, parseDocUrl: parseDocUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  if (root) root.FeishuAPI = out;
})(typeof self !== 'undefined' ? self : this);

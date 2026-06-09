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
          : (j.code === 1062502 || j.code === 131006 || res.status === 403) ? '（无文档访问权限：请为应用开通「查看新版文档」docx:document:readonly 权限，并确认应用/用户对该文档有读取权限）' : '';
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

    // download media bytes -> { base64, contentType }
    // 素材下载的鉴权路由依场景不同：普通图片可直接下载；docx 内嵌素材用
    // extra={"drive_route_token":"<doc_id>"}；知识库(wiki)内的素材可能需要
    // extra={"mount_point":"wiki","mount_node_token":"<wiki_node_token>"}。
    // 因此按 普通 → docx路由 → wiki路由 依次尝试，命中即返回，最大化成功率。
    // opts: { routeToken?: docx_obj_token, wikiToken?: wiki_node_token }
    async function downloadMedia(fileToken, opts) {
      opts = opts || {};
      var token = await getToken();

      async function attempt(extraObj) {
        var q = '/drive/v1/medias/' + fileToken + '/download';
        if (extraObj) q += '?extra=' + encodeURIComponent(JSON.stringify(extraObj));
        var res = await fetch(base + q, { headers: { 'Authorization': 'Bearer ' + token } });
        var ct = res.headers.get('Content-Type') || '';
        if (res.ok && ct.indexOf('application/json') < 0) {
          var buf = await res.arrayBuffer();
          return { ok: true, base64: arrayBufferToBase64(buf), contentType: ct || 'application/octet-stream' };
        }
        var ej = null;
        try { ej = await res.json(); } catch (e) {}
        return { ok: false, status: res.status, body: ej };
      }

      var tries = [null]; // 1) 普通直接下载
      if (opts.routeToken) tries.push({ drive_route_token: opts.routeToken });                 // 2) docx 路由
      if (opts.wikiToken) tries.push({ mount_point: 'wiki', mount_node_token: opts.wikiToken }); // 3) wiki 路由

      var last = null;
      for (var i = 0; i < tries.length; i++) {
        var r = await attempt(tries[i]);
        if (r.ok) return { base64: r.base64, contentType: r.contentType };
        if (!last || (r.status && r.status !== 200)) last = r;
      }

      var ej = last && last.body;
      var detail = ej && (ej.msg || ej.code) ? (ej.msg || '') + '(' + ej.code + ')' : '';
      var hint = (last && (last.status === 403 || (ej && (ej.code === 1062502 || ej.code === 1061045))))
        ? '（403 无权限：①请开通「下载云文档中的图片和附件」scope=docs:document.media:download 并发布版本；'
          + '②若文档在知识库(wiki)中，需把本应用(机器人)加为该「知识空间」成员或文档协作者——仅授权文档给个人不够；'
          + '③或在设置里改用 user_access_token（你能看到的文档即可下载，最省事））'
        : (last && last.status === 400)
          ? '（400：素材路由鉴权失败，已尝试普通/docx/wiki 三种方式；多为令牌类型或路由 token 不匹配）'
          : '';
      throw new Error('下载媒体失败 HTTP ' + (last ? last.status : '?') + (detail ? ' · ' + detail : '') + hint);
    }

    // 画板（含新版流程图/时序图/UML）导出为图片 -> { base64, contentType }
    // GET /board/v1/whiteboards/{whiteboard_id}/download_as_image （whiteboard_id == 画板 block 的 board.token）
    async function downloadBoardImage(boardToken) {
      var token = await getToken();
      var res = await fetch(base + '/board/v1/whiteboards/' + boardToken + '/download_as_image', {
        headers: { 'Authorization': 'Bearer ' + token }
      });
      var ct = res.headers.get('Content-Type') || '';
      // 出错时后端返回 JSON 而非图片（即便 HTTP 200 也可能是错误体）
      if (!res.ok || ct.indexOf('application/json') >= 0) {
        var j = null;
        try { j = await res.json(); } catch (e) {}
        var d = j && (j.msg || j.code) ? (j.msg || '') + '(' + j.code + ')' : ('HTTP ' + res.status);
        throw new Error('下载画板图片失败：' + d + '（请为应用开通「查看画板节点」board:whiteboard:node:read 权限，并确认对该文档/画板有访问权限）');
      }
      var buf = await res.arrayBuffer();
      return { base64: arrayBufferToBase64(buf), contentType: ct || 'image/png' };
    }

    return {
      getDocumentInfo: getDocumentInfo,
      listAllBlocks: listAllBlocks,
      resolveWikiNode: resolveWikiNode,
      downloadMedia: downloadMedia,
      downloadBoardImage: downloadBoardImage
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
  // Returns { unsupported:true, subtype } for recognised-but-unconvertible objects
  // (base/sheet/mindnote/file…) so the UI can show a precise reason.
  function isFeishuHost(host) {
    return /(^|\.)feishu\.(cn|net)$/.test(host) || /(^|\.)larksuite\.com$/.test(host) ||
      /(^|\.)larkoffice\.com$/.test(host) || /(^|\.)larksuite\.com$/.test(host) ||
      host === 'bytedance.larkoffice.com' || /\.larkoffice\.com$/.test(host);
  }

  function parseDocUrl(url) {
    try {
      var u = new URL(url);
      // The doc identifier can appear anywhere in the path; tokens are long base62.
      var m = u.pathname.match(/\/(docx|docs|doc|wiki)\/([A-Za-z0-9]{6,})/);
      if (m) {
        var type = (m[1] === 'docs' || m[1] === 'doc') ? 'doc' : m[1];
        return { type: type, token: m[2], host: u.host };
      }
      // Recognise other Feishu object types to produce a precise, helpful message.
      var other = u.pathname.match(/\/(base|bitable|sheets|sheet|file|minutes|mindnote|mindnotes|drive|slides)\/([A-Za-z0-9]{6,})/);
      if (other) {
        return { unsupported: true, subtype: other[1], token: other[2], host: u.host };
      }
      return { unrecognized: true, host: u.host, path: u.pathname, feishuHost: isFeishuHost(u.host) };
    } catch (e) { return null; }
  }

  var out = { api: api, parseDocUrl: parseDocUrl, isFeishuHost: isFeishuHost };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  if (root) root.FeishuAPI = out;
})(typeof self !== 'undefined' ? self : this);

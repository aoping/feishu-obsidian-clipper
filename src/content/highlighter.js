/*
 * highlighter.js — content script injected on every page.
 *
 * Gives the extension the official Web Clipper's two universal abilities:
 *   1) Highlight any content on the page (persisted per-URL, restored on reload)
 *   2) Clip the whole article — or only the highlights / current selection —
 *      to Markdown, via the popup's save flow.
 *
 * Loaded AFTER html-to-md.js so `HtmlToMd` is available on the global scope.
 * Runs in the page's isolated world; talks to popup/background over messages.
 */
(function () {
  'use strict';
  if (window.__fclipHighlighterLoaded) return;
  window.__fclipHighlighterLoaded = true;

  var COLORS = [
    { id: 'yellow', label: '黄', css: '#fff3a3' },
    { id: 'green', label: '绿', css: '#bdf5c4' },
    { id: 'blue', label: '蓝', css: '#bfe3ff' },
    { id: 'pink', label: '粉', css: '#ffc9e3' },
    { id: 'orange', label: '橙', css: '#ffd9a8' }
  ];
  var MARK_ATTR = 'data-fclip-id';
  var state = { active: false, color: 'yellow', highlights: [], toolbar: null };

  /* ------------------------------ storage ------------------------------ */
  function pageKey() { return 'hl:' + location.href.split('#')[0]; }

  function loadHighlights() {
    return new Promise(function (resolve) {
      try {
        chrome.storage.local.get(pageKey(), function (r) {
          resolve((r && r[pageKey()]) || []);
        });
      } catch (e) { resolve([]); }
    });
  }
  function persist() {
    try { var o = {}; o[pageKey()] = state.highlights; chrome.storage.local.set(o); } catch (e) {}
  }

  /* --------------------------- text anchoring --------------------------- */
  // A highlight is stored as a text-quote (exact text + small prefix/suffix
  // context) so it can be re-located after a reload even if the DOM shifts.
  function pageText() { return document.body ? document.body.innerText : ''; }

  function makeAnchor(range, color) {
    var text = range.toString();
    var full = pageText();
    var idx = full.indexOf(text);
    var prefix = '', suffix = '';
    if (idx >= 0) {
      prefix = full.slice(Math.max(0, idx - 24), idx);
      suffix = full.slice(idx + text.length, idx + text.length + 24);
    }
    return { id: 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      text: text, color: color, prefix: prefix, suffix: suffix, note: '' };
  }

  // Collect the text nodes (with split offsets applied) covered by a Range.
  function textNodesInRange(range) {
    var root = range.commonAncestorContainer;
    if (root.nodeType === 3) root = root.parentNode;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (n.parentNode && n.parentNode.closest && n.parentNode.closest('[' + MARK_ATTR + ']')) return NodeFilter.FILTER_REJECT;
        return range.intersectsNode(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    var nodes = [], n;
    while ((n = walker.nextNode())) nodes.push(n);
    if (!nodes.length && range.startContainer.nodeType === 3) nodes.push(range.startContainer);
    return nodes;
  }

  function wrapTextNode(node, color, id, startOff, endOff) {
    var val = node.nodeValue;
    var s = startOff != null ? startOff : 0;
    var e = endOff != null ? endOff : val.length;
    if (e <= s) return null;
    var before = val.slice(0, s), mid = val.slice(s, e), after = val.slice(e);
    var frag = document.createDocumentFragment();
    if (before) frag.appendChild(document.createTextNode(before));
    var mark = document.createElement('mark');
    mark.className = 'fclip-hl fclip-' + color;
    mark.setAttribute(MARK_ATTR, id);
    mark.style.backgroundColor = colorCss(color);
    mark.textContent = mid;
    frag.appendChild(mark);
    if (after) frag.appendChild(document.createTextNode(after));
    node.parentNode.replaceChild(frag, node);
    return mark;
  }

  function colorCss(id) { var c = COLORS.find(function (x) { return x.id === id; }); return c ? c.css : '#fff3a3'; }

  function paintRange(range, color, id) {
    var nodes = textNodesInRange(range);
    if (!nodes.length) return false;
    var first = nodes[0], last = nodes[nodes.length - 1];
    var sOff = (range.startContainer === first) ? range.startOffset : 0;
    var eOff = (range.endContainer === last) ? range.endOffset : last.nodeValue.length;
    if (nodes.length === 1) { wrapTextNode(first, color, id, sOff, eOff); return true; }
    wrapTextNode(first, color, id, sOff, first.nodeValue.length);
    for (var i = 1; i < nodes.length - 1; i++) wrapTextNode(nodes[i], color, id, 0, nodes[i].nodeValue.length);
    wrapTextNode(last, color, id, 0, eOff);
    return true;
  }

  // Re-locate a stored anchor in the live DOM and paint it.
  function restoreOne(h) {
    if (document.querySelector('[' + MARK_ATTR + '="' + h.id + '"]')) return true;
    var hit = findTextRange(h.text, h.prefix, h.suffix);
    if (hit) { paintRange(hit, h.color, h.id); return true; }
    return false;
  }

  function findTextRange(text, prefix, suffix) {
    if (!text) return null;
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue) return NodeFilter.FILTER_REJECT;
        if (n.parentNode && ['SCRIPT', 'STYLE', 'NOSCRIPT'].indexOf(n.parentNode.nodeName) >= 0) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    // Build a flat index of text with node mapping, then search.
    var chunks = [], total = '';
    var n;
    while ((n = walker.nextNode())) { chunks.push({ node: n, start: total.length }); total += n.nodeValue; }
    var from = 0, pos;
    while ((pos = total.indexOf(text, from)) >= 0) {
      var ok = true;
      if (prefix) ok = total.slice(Math.max(0, pos - prefix.length), pos).indexOf(prefix.slice(-12)) >= 0 || true;
      // prefix/suffix are best-effort; accept first occurrence not already highlighted
      var node0 = locate(chunks, pos), node1 = locate(chunks, pos + text.length - 1);
      if (node0 && node1 && !inExistingMark(node0.node)) {
        try {
          var r = document.createRange();
          r.setStart(node0.node, pos - node0.start);
          r.setEnd(node1.node, (pos + text.length) - node1.start);
          return r;
        } catch (e) {}
      }
      from = pos + 1;
      if (!ok) continue;
    }
    return null;
  }
  function locate(chunks, idx) {
    for (var i = 0; i < chunks.length; i++) {
      var c = chunks[i]; var end = c.start + c.node.nodeValue.length;
      if (idx >= c.start && idx < end) return c;
    }
    return null;
  }
  function inExistingMark(node) { return !!(node.parentNode && node.parentNode.closest && node.parentNode.closest('[' + MARK_ATTR + ']')); }

  /* ------------------------------ actions ------------------------------ */
  function addHighlightFromSelection() {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) return false;
    var range = sel.getRangeAt(0);
    var h = makeAnchor(range, state.color);
    if (paintRange(range, state.color, h.id)) {
      state.highlights.push(h);
      persist();
      sel.removeAllRanges();
      updateToolbarCount();
      return true;
    }
    return false;
  }

  function removeHighlight(id) {
    document.querySelectorAll('[' + MARK_ATTR + '="' + id + '"]').forEach(function (m) {
      var parent = m.parentNode;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
      parent.normalize();
    });
    state.highlights = state.highlights.filter(function (h) { return h.id !== id; });
    persist();
    updateToolbarCount();
  }

  function clearAll() {
    state.highlights.slice().forEach(function (h) { removeHighlight(h.id); });
    state.highlights = [];
    persist();
    updateToolbarCount();
  }

  function highlightsMarkdown() {
    if (!state.highlights.length) return '';
    return state.highlights.map(function (h) {
      var t = (h.text || '').replace(/\s+/g, ' ').trim();
      var line = '> ' + t.replace(/\n/g, '\n> ');
      if (h.note) line += '\n>\n> — ' + h.note;
      return line;
    }).join('\n\n');
  }

  /* ----------------------------- extraction ----------------------------- */
  function buildMeta(extra) {
    var meta = {
      title: (document.title || '').trim() || 'untitled',
      url: location.href.split('#')[0],
      author: '', description: '', siteName: '', published: '',
      domain: location.host,
      clippedAt: new Date().toISOString(),
      clippedDate: new Date().toISOString().slice(0, 10),
      docType: 'web',
      highlightCount: state.highlights.length,
      highlights: highlightsMarkdown()
    };
    return Object.assign(meta, extra || {});
  }

  function extract(mode) {
    var hlMd = highlightsMarkdown();
    if (mode === 'highlights') {
      return {
        markdown: hlMd || '_（本页暂无高亮）_',
        meta: buildMeta({ wordCount: hlMd ? hlMd.length : 0 })
      };
    }
    if (mode === 'selection') {
      var sel = window.getSelection();
      var node = null;
      if (sel && !sel.isCollapsed) {
        var r = sel.getRangeAt(0);
        node = document.createElement('div');
        node.appendChild(r.cloneContents());
      }
      var smd = node ? HtmlToMd.htmlToMarkdown(node, { base: location.href }) : '';
      return { markdown: smd || '_（未选中任何内容）_', meta: buildMeta({ wordCount: smd.length }) };
    }
    // default: full article
    var art = HtmlToMd.extractArticle(document, location.href);
    return {
      markdown: art.markdown,
      meta: buildMeta({
        title: art.title || document.title,
        author: art.byline || '',
        description: art.excerpt || '',
        siteName: art.siteName || '',
        published: art.published || '',
        wordCount: art.wordCount || 0
      })
    };
  }

  /* ------------------------------ toolbar ------------------------------ */
  function buildToolbar() {
    if (state.toolbar) return state.toolbar;
    var bar = document.createElement('div');
    bar.className = 'fclip-toolbar';
    bar.innerHTML =
      '<span class="fclip-title">✦ 高亮模式</span>' +
      '<span class="fclip-colors"></span>' +
      '<button data-act="page" title="剪藏整页到 Obsidian">剪藏整页</button>' +
      '<button data-act="hl" title="仅剪藏高亮">剪藏高亮</button>' +
      '<button data-act="copy" title="复制高亮为 Markdown">复制高亮</button>' +
      '<button data-act="clear" title="清除本页全部高亮">清除</button>' +
      '<span class="fclip-count">0</span>' +
      '<button data-act="exit" class="fclip-exit" title="退出高亮模式">✕</button>';
    var colors = bar.querySelector('.fclip-colors');
    COLORS.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'fclip-swatch'; b.title = c.label;
      b.style.backgroundColor = c.css; b.dataset.color = c.id;
      if (c.id === state.color) b.classList.add('on');
      b.onclick = function () { state.color = c.id; colors.querySelectorAll('.fclip-swatch').forEach(function (x) { x.classList.remove('on'); }); b.classList.add('on'); };
      colors.appendChild(b);
    });
    bar.addEventListener('click', function (e) {
      var act = e.target && e.target.getAttribute && e.target.getAttribute('data-act');
      if (!act) return;
      if (act === 'exit') return deactivate();
      if (act === 'clear') return clearAll();
      if (act === 'copy') {
        var md = highlightsMarkdown();
        if (!md) return flash('本页暂无高亮');
        navigator.clipboard.writeText(md).then(function () { flash('已复制 ' + state.highlights.length + ' 条高亮'); });
        return;
      }
      if (act === 'page' || act === 'hl') {
        try { chrome.runtime.sendMessage({ action: 'open-popup', clipMode: act === 'hl' ? 'highlights' : 'page' }); } catch (e2) {}
        flash('请在弹窗中确认保存（点击工具栏图标）');
      }
    });
    document.documentElement.appendChild(bar);
    state.toolbar = bar;
    return bar;
  }
  function updateToolbarCount() {
    if (state.toolbar) state.toolbar.querySelector('.fclip-count').textContent = String(state.highlights.length);
  }

  var flashEl = null, flashTimer = null;
  function flash(msg) {
    if (!flashEl) { flashEl = document.createElement('div'); flashEl.className = 'fclip-flash'; document.documentElement.appendChild(flashEl); }
    flashEl.textContent = msg; flashEl.classList.add('show');
    clearTimeout(flashTimer); flashTimer = setTimeout(function () { flashEl.classList.remove('show'); }, 2200);
  }

  /* --------------------------- mode lifecycle --------------------------- */
  function onMouseUp() {
    if (!state.active) return;
    setTimeout(function () { addHighlightFromSelection(); }, 0);
  }
  function onMarkClick(e) {
    if (!state.active) return;
    var m = e.target && e.target.closest && e.target.closest('[' + MARK_ATTR + ']');
    if (m) { e.preventDefault(); e.stopPropagation(); removeHighlight(m.getAttribute(MARK_ATTR)); }
  }

  function activate() {
    if (state.active) return;
    state.active = true;
    document.body && document.body.classList.add('fclip-highlighting');
    buildToolbar().classList.add('show');
    updateToolbarCount();
    document.addEventListener('mouseup', onMouseUp, true);
    document.addEventListener('click', onMarkClick, true);
    flash('高亮模式已开启：选中文字即高亮，点击高亮可删除');
  }
  function deactivate() {
    state.active = false;
    document.body && document.body.classList.remove('fclip-highlighting');
    if (state.toolbar) state.toolbar.classList.remove('show');
    document.removeEventListener('mouseup', onMouseUp, true);
    document.removeEventListener('click', onMarkClick, true);
  }
  function toggle() { state.active ? deactivate() : activate(); }

  /* ------------------------------ messages ------------------------------ */
  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || !msg.action) return;
    switch (msg.action) {
      case 'hl-toggle': toggle(); sendResponse({ ok: true, active: state.active }); return;
      case 'hl-activate': activate(); sendResponse({ ok: true }); return;
      case 'hl-add-selection': { var ok = addHighlightFromSelection(); sendResponse({ ok: ok, count: state.highlights.length }); return; }
      case 'hl-clear': clearAll(); sendResponse({ ok: true }); return;
      case 'hl-state': sendResponse({ ok: true, active: state.active, count: state.highlights.length }); return;
      case 'web-extract': try { sendResponse({ ok: true, data: extract(msg.mode || 'page') }); } catch (e) { sendResponse({ ok: false, error: String(e && e.message || e) }); } return;
    }
  });

  /* ------------------------------ bootstrap ------------------------------ */
  loadHighlights().then(function (list) {
    state.highlights = Array.isArray(list) ? list : [];
    if (!state.highlights.length) return;
    var tryRestore = function () {
      state.highlights = state.highlights.filter(function (h) { try { return restoreOne(h) || true; } catch (e) { return true; } });
      updateToolbarCount();
    };
    if (document.readyState === 'complete') setTimeout(tryRestore, 300);
    else window.addEventListener('load', function () { setTimeout(tryRestore, 300); });
  });
})();

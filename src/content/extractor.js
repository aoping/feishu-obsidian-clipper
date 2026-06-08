/*
 * extractor.js  (content script)
 * Runs inside Feishu/Lark doc pages. Responsibilities:
 *   1. Detect whether the current page is a clippable doc.
 *   2. Capture the FULL document, including virtualised blocks, by auto-scrolling
 *      the scroll container top->bottom and accumulating blocks by stable id.
 *   3. Extract metadata (title, author, url, breadcrumbs, created/updated time).
 *   4. Convert blocks to Markdown via FeishuMD (loaded before this script).
 *   5. Respond to popup/background messages.
 */
(function () {
  'use strict';

  const FEISHU = (self.FeishuMD && self.FeishuMD.FEISHU) || {};

  /* --------------------------- page detection --------------------------- */
  function isDocPage() {
    return /\/(docx|docs|wiki|doc)\//.test(location.pathname) ||
      !!document.querySelector(FEISHU.blockSelector || '[data-record-id],[data-block-id],[data-node-id]');
  }

  function getDocType() {
    const p = location.pathname;
    if (/\/docx\//.test(p)) return 'docx';
    if (/\/wiki\//.test(p)) return 'wiki';
    if (/\/sheets?\//.test(p)) return 'sheet';
    if (/\/base\//.test(p)) return 'bitable';
    if (/\/(docs?)\//.test(p)) return 'doc';
    return 'unknown';
  }

  /* --------------------------- scroll container --------------------------- */
  function findScrollContainer() {
    for (const sel of (FEISHU.scrollContainers || [])) {
      const el = document.querySelector(sel);
      if (el && el.scrollHeight > el.clientHeight + 40) return el;
    }
    // generic: pick the tallest scrollable element overlapping content
    let best = null, bestH = 0;
    document.querySelectorAll('div,main,section').forEach((el) => {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight - el.clientHeight > 200) {
        const h = el.scrollHeight;
        if (h > bestH) { bestH = h; best = el; }
      }
    });
    return best || document.scrollingElement || document.documentElement;
  }

  function findContentRoot() {
    for (const sel of (FEISHU.contentRoots || [])) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return document.body;
  }

  /* --------------------------- block capture --------------------------- */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function blockKey(el, fallbackIndex) {
    for (const a of (FEISHU.idAttrs || [])) {
      const v = el.getAttribute(a);
      if (v) return a + ':' + v;
    }
    // no stable id — derive from short text + tag + index to reduce collisions
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return 'h:' + el.nodeName + ':' + t + ':' + fallbackIndex;
  }

  // Only keep *top-level* content blocks (skip nested blocks captured inside parents).
  function topLevelBlocks(root) {
    const sel = FEISHU.blockSelector || '[data-record-id],[data-block-id],[data-node-id]';
    const all = Array.from(root.querySelectorAll(sel));
    return all.filter((el) => !el.parentElement || !el.parentElement.closest(sel) ||
      el.parentElement.closest(sel) === el);
  }

  async function captureAllBlocks(onProgress) {
    const scroller = findScrollContainer();
    const root = findContentRoot();
    const seen = new Set();
    const ordered = [];
    let idx = 0;

    const harvest = () => {
      const blocks = topLevelBlocks(root);
      for (const el of blocks) {
        if (!el.textContent.trim() && !el.querySelector('img,table,hr')) continue;
        const key = blockKey(el, idx);
        if (seen.has(key)) continue;
        seen.add(key);
        ordered.push(el);
        idx++;
      }
    };

    const maxScroll = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const step = Math.max(200, Math.floor(scroller.clientHeight * 0.8));

    // start at top
    scroller.scrollTo ? scroller.scrollTo(0, 0) : (scroller.scrollTop = 0);
    await sleep(250);
    harvest();

    let pos = 0;
    let stagnant = 0;
    let lastHeight = scroller.scrollHeight;
    const hardCap = 4000; // safety: max scroll iterations
    for (let i = 0; i < hardCap; i++) {
      pos = Math.min(pos + step, maxScroll());
      scroller.scrollTo ? scroller.scrollTo(0, pos) : (scroller.scrollTop = pos);
      await sleep(180);
      const before = ordered.length;
      harvest();
      if (onProgress) onProgress(ordered.length, Math.round((pos / (maxScroll() || 1)) * 100));

      // lazy content may extend the page; keep going if it grew
      if (scroller.scrollHeight > lastHeight + 4) { lastHeight = scroller.scrollHeight; stagnant = 0; }
      if (pos >= maxScroll()) {
        // reached bottom; do one more harvest then stop if nothing new
        await sleep(220);
        harvest();
        if (ordered.length === before) { stagnant++; if (stagnant >= 2) break; }
        else stagnant = 0;
      }
    }
    // settle: scroll back to top (nicer UX)
    scroller.scrollTo ? scroller.scrollTo(0, 0) : (scroller.scrollTop = 0);
    return ordered;
  }

  /* ----------------------------- metadata ----------------------------- */
  function textOf(sel) {
    const el = document.querySelector(sel);
    return el ? el.textContent.trim() : '';
  }

  function getTitle() {
    return (
      textOf('.docx-title, .doc-title, .title-input, [data-page-title], h1.title') ||
      (document.title || '').replace(/\s*[-–]\s*(飞书云文档|Feishu Docs|Lark Docs).*$/i, '').trim() ||
      'untitled'
    );
  }

  function getMeta() {
    const breadcrumb = Array.from(
      document.querySelectorAll('.breadcrumb a, .wiki-tree-breadcrumb a, [class*="breadcrumb"] a')
    ).map((a) => a.textContent.trim()).filter(Boolean);
    return {
      title: getTitle(),
      url: location.href.split('#')[0],
      docId: (location.pathname.match(/\/(?:docx|docs|wiki|doc)\/([A-Za-z0-9]+)/) || [])[1] || '',
      docType: getDocType(),
      author:
        textOf('[class*="author"] [class*="name"], .doc-owner-name, [data-owner-name]') || '',
      breadcrumb,
      clippedAt: new Date().toISOString(),
      clippedDate: new Date().toISOString().slice(0, 10)
    };
  }

  /* --------------------------- public clip --------------------------- */
  async function clip(opts, onProgress) {
    opts = opts || {};
    if (!isDocPage()) {
      throw new Error('当前页面不是可剪藏的飞书文档（需打开 docx / wiki / doc 页面）。');
    }
    if (getDocType() === 'sheet' || getDocType() === 'bitable') {
      throw new Error('暂不支持电子表格 / 多维表格，仅支持文档（docx / wiki / doc）。');
    }
    const meta = getMeta();
    const blocks = await captureAllBlocks(onProgress);

    if (blocks.length === 0) {
      throw new Error('未找到文档内容区块。如果页面已加载完毕，可能是飞书更新了结构，或者该类型文档暂不支持。');
    }

    const images = [];
    const onImage = (src, alt) => {
      if (!opts.downloadImages) return src;
      const name = makeImageName(src, images.length, meta.title);
      images.push({ src, name, alt });
      const folder = (opts.attachmentsFolder || 'attachments').replace(/\/+$/, '');
      return `${folder}/${name}`;
    };

    const md = self.FeishuMD.documentToMarkdown(blocks, { onImage });
    return { meta, markdown: md, images, blockCount: blocks.length };
  }

  function makeImageName(src, i, title) {
    let ext = (src.split('?')[0].match(/\.(png|jpe?g|gif|webp|svg|bmp)$/i) || [])[1] || 'png';
    const base = (title || 'feishu').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 30);
    return `${base}-${String(i + 1).padStart(2, '0')}.${ext.toLowerCase()}`;
  }

  // Fetch an image in page context (carries Feishu auth cookies) -> dataURL.
  async function fetchImageDataURL(src) {
    try {
      const res = await fetch(src, { credentials: 'include' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      return await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve({ dataUrl: fr.result, type: blob.type });
        fr.onerror = reject;
        fr.readAsDataURL(blob);
      });
    } catch (e) {
      return { error: String(e) };
    }
  }

  /* ----------------------------- messaging ----------------------------- */
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.action) return;
    if (msg.action === 'ping') {
      sendResponse({ ok: true, isDoc: isDocPage(), docType: getDocType(), title: getTitle() });
      return; // sync
    }
    if (msg.action === 'clip') {
      clip(msg.options, (count, pct) => {
        try { chrome.runtime.sendMessage({ action: 'clipProgress', count, pct }); } catch (e) {}
      })
        .then((data) => sendResponse({ ok: true, data }))
        .catch((err) => sendResponse({ ok: false, error: String(err && err.message || err) }));
      return true; // async
    }
    if (msg.action === 'fetchImage') {
      fetchImageDataURL(msg.src).then((r) => sendResponse(r));
      return true; // async
    }
  });

  // expose for debugging in page console
  self.__feishuClipper = { clip, getMeta, captureAllBlocks };
})();

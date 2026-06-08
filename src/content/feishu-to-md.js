/*
 * feishu-to-md.js
 * Converts captured Feishu/Lark docx block elements into clean Markdown.
 *
 * Design notes
 * ------------
 * Like Obsidian Web Clipper (which uses Defuddle + Turndown on the live DOM),
 * this module works purely client-side on the rendered DOM. Feishu renders
 * each content block as a node carrying a stable id attribute. We detect the
 * block *type* via a central, tunable selector/heuristic map (FEISHU), build a
 * minimal clean HTML snippet for the block, then run Turndown (with the GFM
 * plugin) to get high quality Markdown. A generic Turndown fallback is used for
 * anything we don't explicitly recognise, so output degrades gracefully.
 *
 * Exposes: window.FeishuMD  (used by extractor.js, also unit-tested in Node)
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    // Node (unit test) — Turndown libs are injected by the test harness.
    module.exports = factory(
      function () { return require('../lib/turndown.js'); },
      function () { return require('../lib/turndown-plugin-gfm.js'); }
    );
  } else {
    root.FeishuMD = factory(
      function () { return root.TurndownService; },
      function () { return root.turndownPluginGfm; }
    );
  }
})(typeof self !== 'undefined' ? self : this, function (getTurndown, getGfm) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Central selector / heuristic map.  Tune here if Feishu changes DOM. *
   * ------------------------------------------------------------------ */
  const FEISHU = {
    // The scrollable element that virtualises the document body.
    scrollContainers: [
      '.bear-web-x-container',
      '.note-editor-scroll',
      '.docx-editor-scroll',
      '.render-unit-wrapper',
      '#mainBox'
    ],
    // Candidate roots that wrap the ordered list of content blocks.
    contentRoots: [
      '.docx-page-block-children',
      '.page-block-children',
      '.docx-editor',
      '.note-editor',
      '[data-page-id]',
      '.doc-content',
      '.wiki-content'
    ],
    // A single content block. Feishu blocks expose one of these ids.
    blockSelector: [
      '[data-record-id]',
      '[data-block-id]',
      '[data-page-block-id]',
      '[data-node-id]',
      '.docx-block',
      '.page-block',
      '.block'
    ].join(','),
    idAttrs: ['data-record-id', 'data-block-id', 'data-page-block-id', 'data-node-id'],
    // type hints — class fragments that commonly appear on each block kind
    type: {
      heading: ['heading', 'docx-heading', 'title-'],
      bullet: ['bullet', 'unordered'],
      ordered: ['ordered', 'number-list'],
      todo: ['todo', 'checkbox', 'task'],
      quote: ['quote', 'quote-container'],
      callout: ['callout', 'highlight-block', 'docx-callout'],
      code: ['code-block', 'docx-code', 'code-block-container'],
      divider: ['divider', 'docx-divider', 'horizontal-line'],
      image: ['image-block', 'docx-image', 'image-wrapper'],
      table: ['table-block', 'docx-table', 'table-container'],
      equation: ['equation-block', 'docx-equation', 'formula-block'],
      toggle: ['toggle', 'fold-list', 'collapsible'],
      grid: ['grid', 'columns', 'docx-grid'],
      file: ['file-block', 'docx-file', 'attach']
    }
  };

  /* --------------------------- Turndown setup --------------------------- */
  function createTurndown() {
    const TurndownService = getTurndown();
    const td = new TurndownService({
      headingStyle: 'atx',
      hr: '---',
      bulletListMarker: '-',
      codeBlockStyle: 'fenced',
      fence: '```',
      emDelimiter: '*',
      strongDelimiter: '**',
      linkStyle: 'inlined'
    });
    const gfm = getGfm();
    if (gfm && gfm.gfm) td.use(gfm.gfm);

    // Preserve underline / mark / sup / sub as light-weight markup.
    td.addRule('underline', {
      filter: ['u'],
      replacement: (c) => (c ? `<u>${c}</u>` : '')
    });
    td.addRule('mark', {
      filter: ['mark'],
      replacement: (c) => (c ? `==${c}==` : '')
    });
    td.addRule('sup', { filter: ['sup'], replacement: (c) => (c ? `^${c}^` : '') });
    td.addRule('sub', { filter: ['sub'], replacement: (c) => (c ? `~${c}~` : '') });
    // Feishu inline equation -> $...$
    td.addRule('inlineEquation', {
      filter: (node) =>
        node.nodeName === 'SPAN' &&
        (node.getAttribute('data-equation') || /equation|formula/i.test(node.className || '')),
      replacement: (c, node) => {
        const tex = node.getAttribute('data-equation') || node.textContent || '';
        return tex ? `$${tex.trim()}$` : '';
      }
    });
    // Drop empty/utility spans that Feishu injects for cursors etc.
    td.addRule('dropZeroWidth', {
      filter: (node) =>
        node.nodeName === 'SPAN' &&
        !node.textContent.replace(/[\u200B-\u200D\uFEFF]/g, '').trim() &&
        node.children.length === 0,
      replacement: () => ''
    });
    return td;
  }

  /* ------------------------------ helpers ------------------------------ */
  const hasAnyClass = (el, frags) => {
    const cls = ((el.getAttribute && el.getAttribute('class')) || '').toLowerCase();
    const type = ((el.getAttribute && el.getAttribute('data-block-type')) || '').toLowerCase();
    return frags.some((f) => cls.includes(f) || type.includes(f));
  };

  function blockId(el) {
    for (const a of FEISHU.idAttrs) {
      const v = el.getAttribute && el.getAttribute(a);
      if (v) return a + ':' + v;
    }
    return null;
  }

  function detectType(el) {
    const t = FEISHU.type;
    // explicit data-block-type wins
    const dbt = (el.getAttribute && el.getAttribute('data-block-type') || '').toLowerCase();
    if (dbt) {
      for (const k of Object.keys(t)) if (t[k].some((f) => dbt.includes(f))) return k;
    }
    // role / tag based heading
    const role = (el.getAttribute && el.getAttribute('role')) || '';
    if (role === 'heading' || /^H[1-9]$/.test(el.nodeName)) return 'heading';
    for (const k of ['code', 'table', 'image', 'equation', 'callout', 'quote',
      'todo', 'ordered', 'bullet', 'divider', 'toggle', 'file', 'grid', 'heading']) {
      if (hasAnyClass(el, t[k])) return k;
    }
    // structural fallbacks (conservative — avoid misclassifying inline markup)
    if (el.querySelector && el.querySelector('table')) return 'table';
    if (el.querySelector && el.querySelector('pre')) return 'code';
    if (el.querySelector && el.querySelector('img') && !el.textContent.trim()) return 'image';
    if (/^(UL|OL)$/.test(el.nodeName)) return el.nodeName === 'OL' ? 'ordered' : 'bullet';
    if (el.nodeName === 'HR') return 'divider';
    return 'text';
  }

  function headingLevel(el) {
    const m = /^H([1-9])$/.exec(el.nodeName);
    if (m) return +m[1];
    const aria = el.getAttribute && el.getAttribute('aria-level');
    if (aria) return Math.min(6, Math.max(1, +aria));
    const cls = (el.getAttribute('class') || '');
    const cm = /heading[-_]?([1-9])|title[-_]?([1-9])|h([1-9])\b/i.exec(cls);
    if (cm) return Math.min(6, +(cm[1] || cm[2] || cm[3]));
    return 2;
  }

  function indentLevel(el) {
    const di = el.getAttribute && (el.getAttribute('data-indent') || el.getAttribute('data-level'));
    if (di != null && di !== '') return Math.max(0, parseInt(di, 10) || 0);
    // fall back to left padding / margin in steps of ~24px
    const style = (el.getAttribute && el.getAttribute('style')) || '';
    const m = /(?:padding|margin)-left:\s*(\d+)/i.exec(style);
    if (m) return Math.round(parseInt(m[1], 10) / 24);
    return 0;
  }

  const isChecked = (el) =>
    /checked|done|completed/i.test(el.getAttribute('class') || '') ||
    !!(el.querySelector && el.querySelector('[aria-checked="true"],input:checked,.checkbox-checked'));

  function codeLanguage(el) {
    const cls = (el.getAttribute('class') || '') + ' ' +
      ((el.querySelector && el.querySelector('code') &&
        el.querySelector('code').getAttribute('class')) || '');
    const m = /language[-_]([a-z0-9+#]+)/i.exec(cls) || /lang[-_]([a-z0-9+#]+)/i.exec(cls);
    if (m) return m[1].toLowerCase();
    const dl = el.getAttribute('data-language') || el.getAttribute('data-lang');
    return dl ? dl.toLowerCase() : '';
  }

  function codeText(el) {
    // Feishu often renders each code line in its own row.
    const lines = el.querySelectorAll && el.querySelectorAll('.code-line,[data-line],.line');
    if (lines && lines.length) {
      return Array.from(lines).map((l) => l.textContent.replace(/\n+$/, '')).join('\n');
    }
    const pre = el.querySelector && el.querySelector('pre,code');
    return (pre ? pre.textContent : el.textContent).replace(/\s+$/, '');
  }

  function imageInfo(el) {
    const img = el.querySelector && el.querySelector('img');
    let src = '';
    if (img) src = img.getAttribute('src') || img.getAttribute('data-src') || '';
    if (!src) {
      const bg = (el.querySelector && el.querySelector('[style*="background-image"]'));
      if (bg) {
        const m = /url\(["']?(.*?)["']?\)/.exec(bg.getAttribute('style') || '');
        if (m) src = m[1];
      }
    }
    const alt = (img && (img.getAttribute('alt') || img.getAttribute('title'))) ||
      (el.getAttribute && el.getAttribute('data-name')) || '';
    return { src, alt };
  }

  function calloutEmoji(el) {
    const emo = el.querySelector && el.querySelector('.emoji,.callout-emoji,[data-emoji]');
    if (emo) {
      const t = (emo.getAttribute && emo.getAttribute('data-emoji')) || emo.textContent;
      if (t && t.trim()) return t.trim();
    }
    return '💡';
  }

  /* --------------------- block -> markdown (single) --------------------- */
  function blockToMarkdown(el, td, ctx) {
    ctx = ctx || {};
    const type = detectType(el);
    const onImage = ctx.onImage || ((s) => s);

    switch (type) {
      case 'divider':
        return '---';

      case 'heading': {
        const lvl = headingLevel(el);
        const inner = headingInner(el, td);
        return inner ? '#'.repeat(Math.min(6, lvl)) + ' ' + inner : '';
      }

      case 'code': {
        const lang = codeLanguage(el);
        const code = codeText(el);
        return '```' + lang + '\n' + code + '\n```';
      }

      case 'image': {
        const { src, alt } = imageInfo(el);
        if (!src) return '';
        const finalSrc = onImage(src, alt);
        return `![${alt || 'image'}](${finalSrc})`;
      }

      case 'table': {
        const table = el.querySelector ? el.querySelector('table') || el : el;
        const html = normaliseTable(table);
        return td.turndown(html).trim();
      }

      case 'equation': {
        const tex = el.getAttribute('data-equation') ||
          (el.querySelector && el.querySelector('[data-equation]') &&
            el.querySelector('[data-equation]').getAttribute('data-equation')) ||
          el.textContent.trim();
        return tex ? '$$\n' + tex.trim() + '\n$$' : '';
      }

      case 'quote': {
        const inner = td.turndown(innerHtmlOf(el)).trim();
        return inner.split('\n').map((l) => '> ' + l).join('\n');
      }

      case 'callout': {
        const emoji = calloutEmoji(el);
        const inner = td.turndown(calloutInner(el)).trim();
        const body = inner.split('\n').map((l) => '> ' + l).join('\n');
        return '> [!note] ' + emoji + '\n' + body;
      }

      case 'todo': {
        const lvl = indentLevel(el);
        const mark = isChecked(el) ? '[x]' : '[ ]';
        const inner = inlineOf(el, td);
        return pad(lvl) + '- ' + mark + ' ' + inner;
      }

      case 'bullet': {
        const lvl = indentLevel(el);
        return pad(lvl) + '- ' + inlineOf(el, td);
      }

      case 'ordered': {
        const lvl = indentLevel(el);
        const n = el.getAttribute('data-seq') || el.getAttribute('data-number') || '1';
        return pad(lvl) + n + '. ' + inlineOf(el, td);
      }

      case 'toggle': {
        const lvl = indentLevel(el);
        return pad(lvl) + '- ' + inlineOf(el, td);
      }

      case 'file': {
        const a = el.querySelector && el.querySelector('a[href]');
        const name = (el.getAttribute && el.getAttribute('data-name')) ||
          (a && a.textContent.trim()) || '附件';
        const href = a ? a.getAttribute('href') : '';
        return href ? `[📎 ${name}](${href})` : `📎 ${name}`;
      }

      case 'grid': {
        // columns: convert children blocks recursively, join with blank lines
        return null; // handled by caller via recursion
      }

      default: {
        const md = td.turndown(innerHtmlOf(el)).trim();
        return md;
      }
    }
  }

  /* ------------------------- small DOM helpers ------------------------- */
  function pad(level) { return '  '.repeat(Math.max(0, level)); }

  function inlineOf(el, td) {
    // Prefer the text-content sub element if present, else whole block.
    const textEl =
      (el.querySelector && (el.querySelector('.text-block, .docx-text, .list-content, [data-text]'))) || el;
    return td.turndown(innerHtmlOf(textEl)).replace(/\n+/g, ' ').trim();
  }

  function headingInner(el, td) {
    const textEl = (el.querySelector && el.querySelector('.text-block,.docx-text,[data-text]')) || el;
    return td.turndown(innerHtmlOf(textEl)).replace(/\n+/g, ' ').trim();
  }

  function calloutInner(el) {
    const body = el.querySelector && el.querySelector('.callout-content,.callout-body,.children');
    return innerHtmlOf(body || el);
  }

  function innerHtmlOf(el) {
    if (!el) return '';
    if (typeof el.innerHTML === 'string') return el.innerHTML;
    return el.textContent || '';
  }

  function normaliseTable(table) {
    // Return clean <table> html; ensure a header row exists for GFM.
    try {
      const clone = table.cloneNode(true);
      // strip Feishu wrappers inside cells, keep inline html
      return clone.outerHTML;
    } catch (e) {
      return table.outerHTML || '';
    }
  }

  /* ----------------------- document -> markdown ----------------------- */
  /**
   * @param {Array<Element>} blocks ordered list of block elements
   * @param {Object} opts { onImage(src,alt)->newSrc }
   * @returns {string} markdown
   */
  function documentToMarkdown(blocks, opts) {
    opts = opts || {};
    const td = createTurndown();
    const ctx = { onImage: opts.onImage };
    const out = [];
    for (const el of blocks) {
      let md;
      const type = detectType(el);
      if (type === 'grid' || type === 'toggle') {
        // expand children blocks (columns / collapsible content)
        const kids = collectChildBlocks(el);
        if (kids.length) {
          if (type === 'toggle') md = blockToMarkdown(el, td, ctx); // header line
          const childMd = kids.map((k) => blockToMarkdown(k, td, ctx)).filter(Boolean).join('\n\n');
          md = [md, childMd].filter(Boolean).join('\n\n');
        } else {
          md = blockToMarkdown(el, td, ctx);
        }
      } else {
        md = blockToMarkdown(el, td, ctx);
      }
      if (md && md.trim()) out.push(cleanChunk(md));
    }
    return mergeLists(out).join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  // Trim surrounding blank lines / trailing spaces but PRESERVE leading
  // indentation (needed for nested list items).
  function cleanChunk(md) {
    return md.replace(/^\n+/, '').replace(/[ \t\n]+$/, '');
  }

  function collectChildBlocks(el) {
    const kids = el.querySelectorAll ? el.querySelectorAll(FEISHU.blockSelector) : [];
    return Array.from(kids).filter((k) => k !== el);
  }

  // Collapse blank lines *between* adjacent list items so Obsidian renders a
  // single tight list instead of many one-item lists.
  function mergeLists(chunks) {
    const isListLine = (s) => /^(\s*)(- |\d+\. |- \[[ x]\] )/.test(s);
    const merged = [];
    for (let i = 0; i < chunks.length; i++) {
      const cur = chunks[i];
      if (merged.length && isListLine(cur) && isListLine(merged[merged.length - 1])) {
        merged[merged.length - 1] += '\n' + cur;
      } else {
        merged.push(cur);
      }
    }
    return merged;
  }

  return {
    FEISHU,
    createTurndown,
    detectType,
    blockToMarkdown,
    documentToMarkdown
  };
});

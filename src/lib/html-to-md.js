/*
 * html-to-md.js  (UMD: classic global in content script + CommonJS in tests)
 *
 * Two responsibilities, both DOM-based so the same code runs inside the page
 * (real `document`) and inside Node tests (jsdom `document`):
 *   1) htmlToMarkdown(node)     -> convert an element subtree to Markdown
 *   2) extractArticle(doc,url)  -> Readability-lite: find the main article,
 *                                  pull title / byline / excerpt + Markdown
 *
 * No external deps; constants (nodeType 1/3) are universal across DOM impls.
 */
(function (root) {
  'use strict';

  var ELEMENT = 1, TEXT = 3;

  /* ----------------------------- tiny helpers ----------------------------- */
  function isEl(n) { return n && n.nodeType === ELEMENT; }
  function isText(n) { return n && n.nodeType === TEXT; }
  function tag(n) { return isEl(n) ? String(n.tagName || '').toLowerCase() : ''; }
  function attr(n, name) { return (isEl(n) && n.getAttribute && n.getAttribute(name)) || ''; }
  function childNodes(n) { return n && n.childNodes ? Array.prototype.slice.call(n.childNodes) : []; }
  function trimBlank(s) { return String(s == null ? '' : s).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); }

  // Elements we never emit content for.
  var SKIP = {
    script: 1, style: 1, noscript: 1, template: 1, head: 1, title: 1,
    iframe: 1, object: 1, embed: 1, svg: 1, canvas: 1, form: 1, button: 1,
    input: 1, select: 1, textarea: 1, nav: 1, 'aside': 0
  };

  // Inline-level tags (kept on the same line, no surrounding blank lines).
  var INLINE = {
    a: 1, b: 1, strong: 1, i: 1, em: 1, u: 1, s: 1, strike: 1, del: 1, ins: 1,
    code: 1, span: 1, sub: 1, sup: 1, small: 1, mark: 1, abbr: 1, cite: 1,
    q: 1, kbd: 1, samp: 1, var: 1, time: 1, label: 1, big: 1, tt: 1, font: 1, br: 1
  };

  function escapeInline(s) {
    return String(s)
      .replace(/\\/g, '\\\\')
      .replace(/([*_`[\]])/g, '\\$1');
  }

  function collapseWS(s) { return String(s).replace(/[ \t\r\n]+/g, ' '); }

  function absUrl(url, base) {
    if (!url) return '';
    try { return new URL(url, base || (typeof location !== 'undefined' ? location.href : undefined)).href; }
    catch (e) { return url; }
  }

  /* ------------------------------ inline pass ----------------------------- */
  // Render the inline content of an element (its children) to a single line-ish
  // string. Block children encountered here are converted too (defensive).
  function inline(node, ctx) {
    var out = '';
    childNodes(node).forEach(function (c) {
      if (isText(c)) { out += escapeInline(collapseWS(c.nodeValue)); return; }
      if (!isEl(c)) return;
      var t = tag(c);
      if (SKIP[t]) return;
      out += inlineEl(c, t, ctx);
    });
    return out;
  }

  function inlineEl(c, t, ctx) {
    switch (t) {
      case 'br': return '  \n';
      case 'img': return imageMd(c, ctx);
      case 'a': {
        var txt = inline(c, ctx).trim();
        var href = absUrl(attr(c, 'href'), ctx && ctx.base);
        if (!href || /^javascript:/i.test(href)) return txt;
        if (!txt) txt = href;
        return '[' + txt + '](' + href + ')';
      }
      case 'strong': case 'b': {
        var s = inline(c, ctx).trim(); return s ? '**' + s + '**' : '';
      }
      case 'em': case 'i': {
        var e = inline(c, ctx).trim(); return e ? '*' + e + '*' : '';
      }
      case 's': case 'strike': case 'del': {
        var d = inline(c, ctx).trim(); return d ? '~~' + d + '~~' : '';
      }
      case 'code': case 'kbd': case 'samp': case 'tt': {
        var code = textOf(c).replace(/`/g, '');
        return code ? '`' + code + '`' : '';
      }
      case 'sup': { var sp = inline(c, ctx).trim(); return sp ? '^' + sp : ''; }
      case 'sub': { var sb = inline(c, ctx).trim(); return sb ? '~' + sb : ''; }
      default:
        return inline(c, ctx);
    }
  }

  function textOf(n) {
    if (isText(n)) return n.nodeValue || '';
    if (!isEl(n)) return '';
    if (SKIP[tag(n)]) return '';
    return childNodes(n).map(textOf).join('');
  }

  function imageMd(c, ctx) {
    var src = attr(c, 'src') || attr(c, 'data-src') || attr(c, 'data-original') || '';
    if (!src) {
      var ss = attr(c, 'srcset'); if (ss) src = ss.split(',')[0].trim().split(' ')[0];
    }
    if (!src) return '';
    var alt = (attr(c, 'alt') || '').replace(/[\[\]]/g, '');
    return '![' + alt + '](' + absUrl(src, ctx && ctx.base) + ')';
  }

  /* ------------------------------ block pass ------------------------------ */
  // Convert a container element's children into block-level Markdown.
  function convertContainer(node, ctx) {
    var blocks = [];
    var buf = '';
    function flush() { var s = buf.trim(); if (s) blocks.push(s); buf = ''; }

    childNodes(node).forEach(function (c) {
      if (isText(c)) {
        var t = collapseWS(c.nodeValue);
        if (t.trim()) buf += escapeInline(t);
        return;
      }
      if (!isEl(c)) return;
      var name = tag(c);
      if (SKIP[name]) return;
      if (INLINE[name]) { buf += inlineEl(c, name, ctx); return; }
      if (name === 'img') { buf += imageMd(c, ctx); return; }
      flush();
      var b = blockEl(c, name, ctx);
      if (b && b.trim()) blocks.push(b.trim());
    });
    flush();
    return blocks.join('\n\n');
  }

  function blockEl(c, name, ctx) {
    switch (name) {
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
        var hl = +name[1];
        var ht = inline(c, ctx).trim();
        return ht ? (new Array(hl + 1).join('#') + ' ' + ht) : '';
      }
      case 'p': return inline(c, ctx).trim();
      case 'hr': return '---';
      case 'br': return '';
      case 'pre': return preMd(c, ctx);
      case 'blockquote': {
        var inner = convertContainer(c, ctx);
        return inner.split('\n').map(function (l) { return l ? '> ' + l : '>'; }).join('\n');
      }
      case 'ul': case 'ol': return listMd(c, name, ctx, '');
      case 'figure': return figureMd(c, ctx);
      case 'figcaption': return '*' + inline(c, ctx).trim() + '*';
      case 'table': return tableMd(c, ctx);
      case 'dl': return dlMd(c, ctx);
      case 'details': {
        var sum = c.querySelector ? c.querySelector('summary') : null;
        var head = sum ? inline(sum, ctx).trim() : '';
        return (head ? '**' + head + '**\n\n' : '') + convertContainer(c, ctx);
      }
      default:
        // div / section / article / main / header / footer / span-as-block ...
        return convertContainer(c, ctx);
    }
  }

  function preMd(c, ctx) {
    var codeEl = c.querySelector ? c.querySelector('code') : null;
    var langSrc = codeEl || c;
    var cls = attr(langSrc, 'class') || '';
    var m = cls.match(/(?:language|lang|brush:|highlight-source)[-:\s]?([a-z0-9#+]+)/i);
    var lang = m ? m[1] : '';
    var code = textOf(codeEl || c).replace(/\n$/, '');
    return '```' + lang + '\n' + code + '\n```';
  }

  function figureMd(c, ctx) {
    var parts = [];
    var img = c.querySelector ? c.querySelector('img') : null;
    if (img) parts.push(imageMd(img, ctx));
    var cap = c.querySelector ? c.querySelector('figcaption') : null;
    if (cap) { var ct = inline(cap, ctx).trim(); if (ct) parts.push('*' + ct + '*'); }
    if (!parts.length) return convertContainer(c, ctx);
    return parts.join('\n\n');
  }

  function listMd(listNode, name, ctx, indent) {
    var ordered = name === 'ol';
    var start = ordered ? (parseInt(attr(listNode, 'start'), 10) || 1) : 1;
    var lines = [];
    var idx = start;
    childNodes(listNode).forEach(function (li) {
      if (tag(li) !== 'li') return;
      var marker = ordered ? (idx++ + '. ') : '- ';
      // checkbox support (task lists)
      var cb = li.querySelector ? li.querySelector('input[type=checkbox]') : null;
      var box = '';
      if (cb) box = cb.checked || cb.getAttribute('checked') != null ? '[x] ' : '[ ] ';

      // separate nested lists from inline content
      var nested = [];
      var inlineParts = '';
      childNodes(li).forEach(function (ch) {
        var ct = tag(ch);
        if (ct === 'ul' || ct === 'ol') { nested.push(listMd(ch, ct, ctx, indent + '  ')); return; }
        if (isText(ch)) { inlineParts += escapeInline(collapseWS(ch.nodeValue)); return; }
        if (!isEl(ch)) return;
        if (ct === 'input') return;
        if (INLINE[ct]) inlineParts += inlineEl(ch, ct, ctx);
        else if (ct === 'p') inlineParts += inline(ch, ctx);
        else if (ct === 'img') inlineParts += imageMd(ch, ctx);
        else inlineParts += inline(ch, ctx);
      });
      var head = (inlineParts || '').replace(/\s+/g, ' ').trim();
      lines.push(indent + marker + box + head);
      nested.forEach(function (n) { if (n) lines.push(n); });
    });
    return lines.join('\n');
  }

  function dlMd(c, ctx) {
    var lines = [];
    childNodes(c).forEach(function (ch) {
      var t = tag(ch);
      if (t === 'dt') lines.push('**' + inline(ch, ctx).trim() + '**');
      else if (t === 'dd') lines.push(': ' + inline(ch, ctx).trim());
    });
    return lines.join('\n');
  }

  function tableMd(tableNode, ctx) {
    var rows = [];
    var trs = tableNode.querySelectorAll ? tableNode.querySelectorAll('tr') : [];
    Array.prototype.forEach.call(trs, function (tr) {
      var cells = [];
      childNodes(tr).forEach(function (cell) {
        var ct = tag(cell);
        if (ct !== 'td' && ct !== 'th') return;
        cells.push(inline(cell, ctx).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim());
      });
      if (cells.length) rows.push(cells);
    });
    if (!rows.length) return '';
    var width = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    var pad = function (r) { while (r.length < width) r.push(''); return r; };
    var head = pad(rows[0].slice());
    var body = rows.slice(1).map(function (r) { return pad(r.slice()); });
    var out = ['| ' + head.join(' | ') + ' |', '| ' + head.map(function () { return '---'; }).join(' | ') + ' |'];
    body.forEach(function (r) { out.push('| ' + r.join(' | ') + ' |'); });
    return out.join('\n');
  }

  /* ------------------------------ public API ------------------------------ */
  function htmlToMarkdown(node, opts) {
    if (!node) return '';
    var ctx = { base: (opts && opts.base) || (typeof location !== 'undefined' ? location.href : '') };
    return trimBlank(convertContainer(node, ctx));
  }

  /* -------------------------- Readability-lite ---------------------------- */
  var UNLIKELY = /(^|[\s_-])(comment|comments|disqus|share|sharing|social|related|recommend|promo|advert|ad-|ads|sponsor|sidebar|footer|header|nav|menu|breadcrumb|pager|pagination|popup|modal|cookie|banner|subscribe|newsletter|signup|login|masthead|copyright|meta|toolbar|widget|hidden)([\s_-]|$)/i;
  var POSITIVE = /(article|content|main|body|post|entry|story|text|markdown|prose|blog|page)/i;

  function removeNoise(rootEl) {
    var kill = rootEl.querySelectorAll
      ? rootEl.querySelectorAll('script,style,noscript,template,iframe,svg,canvas,form,nav,aside,footer,header,button,figure>svg')
      : [];
    Array.prototype.slice.call(kill).forEach(function (n) {
      var t = tag(n);
      // keep <header>/<footer> only when clearly NOT the page chrome
      if ((t === 'header' || t === 'footer' || t === 'aside') && n.closest && n.closest('article')) return;
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    // strip obviously-unlikely containers by id/class
    var all = rootEl.querySelectorAll ? rootEl.querySelectorAll('div,section,aside,ul,ol') : [];
    Array.prototype.slice.call(all).forEach(function (n) {
      var sig = (attr(n, 'id') + ' ' + attr(n, 'class'));
      if (sig && UNLIKELY.test(sig) && !POSITIVE.test(sig)) {
        if (n.parentNode) n.parentNode.removeChild(n);
      }
    });
  }

  function scoreNode(n) {
    var text = textOf(n);
    var len = text.replace(/\s+/g, ' ').trim().length;
    if (len < 25) return 0;
    var score = len;
    var commas = (text.match(/[,，。、.]/g) || []).length;
    score += commas * 3;
    var sig = attr(n, 'id') + ' ' + attr(n, 'class');
    if (POSITIVE.test(sig)) score += 120;
    if (UNLIKELY.test(sig)) score -= 120;
    var t = tag(n);
    if (t === 'article') score += 200;
    if (t === 'main') score += 120;
    if (attr(n, 'role') === 'main') score += 120;
    var ps = n.getElementsByTagName ? n.getElementsByTagName('p').length : 0;
    score += ps * 12;
    // penalise link-heavy blocks (menus/indexes)
    var aLen = 0, as = n.getElementsByTagName ? n.getElementsByTagName('a') : [];
    Array.prototype.forEach.call(as, function (a) { aLen += textOf(a).length; });
    if (len > 0 && aLen / len > 0.5) score *= 0.3;
    return score;
  }

  function pickArticleRoot(doc) {
    var direct = doc.querySelector && (doc.querySelector('article') ||
      doc.querySelector('[role=main]') || doc.querySelector('main'));
    var candidates = [];
    var pool = doc.querySelectorAll ? doc.querySelectorAll('article,main,section,div,[role=main]') : [];
    Array.prototype.forEach.call(pool, function (n) {
      var s = scoreNode(n);
      if (s > 0) candidates.push({ n: n, s: s });
    });
    candidates.sort(function (a, b) { return b.s - a.s; });
    var best = candidates.length ? candidates[0].n : null;
    if (direct && best) {
      // prefer the explicit semantic root unless a candidate clearly wins
      var ds = scoreNode(direct);
      if (ds * 1.2 >= candidates[0].s) return direct;
    }
    return best || direct || doc.body || doc.documentElement;
  }

  function metaContent(doc, names) {
    for (var i = 0; i < names.length; i++) {
      var sel = names[i];
      var el = doc.querySelector && doc.querySelector(sel);
      if (el) { var v = el.getAttribute('content') || el.getAttribute('value') || el.textContent; if (v && v.trim()) return v.trim(); }
    }
    return '';
  }

  function getTitle(doc) {
    return metaContent(doc, ['meta[property="og:title"]', 'meta[name="twitter:title"]']) ||
      (doc.querySelector && doc.querySelector('h1') && doc.querySelector('h1').textContent.trim()) ||
      (doc.title || '').trim() || 'untitled';
  }

  function getByline(doc) {
    return metaContent(doc, [
      'meta[name="author"]', 'meta[property="article:author"]',
      'meta[property="og:article:author"]', '[rel="author"]',
      '[itemprop="author"]', '.byline', '.author'
    ]);
  }

  function getExcerpt(doc) {
    return metaContent(doc, ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']);
  }

  function getPublished(doc) {
    return metaContent(doc, [
      'meta[property="article:published_time"]', 'meta[name="date"]',
      'meta[itemprop="datePublished"]', 'time[datetime]'
    ]) || ((doc.querySelector && doc.querySelector('time[datetime]') && doc.querySelector('time[datetime]').getAttribute('datetime')) || '');
  }

  function getSiteName(doc) {
    return metaContent(doc, ['meta[property="og:site_name"]']);
  }

  // Clone the document so noise-removal never mutates the live page.
  function extractArticle(doc, url) {
    doc = doc || (typeof document !== 'undefined' ? document : null);
    if (!doc) return { title: 'untitled', markdown: '', byline: '', excerpt: '' };
    var base = url || (doc.URL) || (typeof location !== 'undefined' ? location.href : '');

    var title = getTitle(doc);
    var byline = getByline(doc);
    var excerpt = getExcerpt(doc);
    var published = getPublished(doc);
    var siteName = getSiteName(doc);

    // work on a clone of <body> so we can prune safely
    var src = doc.body || doc.documentElement;
    var work = src.cloneNode(true);
    removeNoise(work);
    var rootEl = pickArticleRoot({
      querySelector: work.querySelector ? work.querySelector.bind(work) : null,
      querySelectorAll: work.querySelectorAll ? work.querySelectorAll.bind(work) : null,
      body: work, documentElement: work
    });

    var markdown = htmlToMarkdown(rootEl, { base: base });
    if (!excerpt) {
      excerpt = markdown.replace(/[#>*`!\[\]()]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
    }
    var words = (markdown.replace(/[#>*`\-\[\]()|]/g, ' ').match(/[\u4e00-\u9fa5]|[A-Za-z0-9]+/g) || []).length;

    return {
      title: title, byline: byline, excerpt: excerpt,
      published: published, siteName: siteName,
      markdown: markdown, wordCount: words, url: base
    };
  }

  var api = {
    htmlToMarkdown: htmlToMarkdown,
    extractArticle: extractArticle,
    // exposed for reuse / testing
    _internals: { convertContainer: convertContainer, tableMd: tableMd, listMd: listMd, scoreNode: scoreNode }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof root !== 'undefined') { root.HtmlToMd = api; }
  if (typeof globalThis !== 'undefined') globalThis.HtmlToMd = api;
})(typeof self !== 'undefined' ? self : this);

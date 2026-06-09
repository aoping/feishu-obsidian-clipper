/*
 * blocks-to-md.js
 * Convert the OFFICIAL Feishu/Lark docx block JSON (from
 * GET /open-apis/docx/v1/documents/{id}/blocks) into Markdown.
 *
 * No DOM required — operates purely on the block schema, so it is robust against
 * Feishu front-end DOM changes (the reason we moved away from DOM scraping).
 *
 * Dual export: attaches to `self.BlocksMD` (classic worker via importScripts) and
 * to `module.exports` (Node unit test).
 */
(function (root) {
  'use strict';

  // block_type enum (docx v1)
  var T = {
    PAGE: 1, TEXT: 2,
    H1: 3, H2: 4, H3: 5, H4: 6, H5: 7, H6: 8, H7: 9, H8: 10, H9: 11,
    BULLET: 12, ORDERED: 13, CODE: 14, QUOTE: 15, TODO: 17,
    BITABLE: 18, CALLOUT: 19, CHAT_CARD: 20, DIAGRAM: 21, DIVIDER: 22,
    FILE: 23, GRID: 24, GRID_COLUMN: 25, IFRAME: 26, IMAGE: 27, ISV: 28,
    MINDNOTE: 29, SHEET: 30, TABLE: 31, TABLE_CELL: 32, VIEW: 33,
    QUOTE_CONTAINER: 34, TASK: 35, OKR: 36, ADD_ONS: 40, BOARD: 43,
    AGENDA: 44, AGENDA_ITEM: 45, AGENDA_ITEM_TITLE: 46, AGENDA_ITEM_CONTENT: 47,
    LINK_PREVIEW: 48, SOURCE_SYNCED: 49, REFERENCE_SYNCED: 50
  };
  var HEADING_FIELD = {
    3: 'heading1', 4: 'heading2', 5: 'heading3', 6: 'heading4', 7: 'heading5',
    8: 'heading6', 9: 'heading7', 10: 'heading8', 11: 'heading9'
  };

  // docx code language enum -> markdown fence language
  var LANG = {
    1: '', 7: 'bash', 8: 'csharp', 9: 'cpp', 10: 'c', 12: 'css', 15: 'dart',
    18: 'dockerfile', 19: 'erlang', 22: 'go', 24: 'groovy', 25: 'html',
    28: 'haskell', 29: 'json', 30: 'java', 31: 'javascript', 33: 'kotlin',
    34: 'latex', 38: 'lua', 40: 'makefile', 41: 'markdown', 42: 'nginx',
    43: 'objectivec', 45: 'php', 46: 'perl', 50: 'protobuf', 51: 'python',
    52: 'r', 54: 'ruby', 55: 'rust', 57: 'scss', 58: 'sql', 59: 'scala',
    62: 'shell', 63: 'swift', 64: 'thrift', 65: 'typescript', 68: 'xml',
    69: 'yaml', 71: 'diff', 73: 'graphql', 76: 'solidity', 77: 'toml'
  };

  function pad(n) { return '  '.repeat(Math.max(0, n)); }
  function decode(u) { try { return decodeURIComponent(u || ''); } catch (e) { return u || ''; } }

  /* --------------------------- inline elements --------------------------- */
  function renderElements(elements) {
    if (!elements || !elements.length) return '';
    var out = '';
    for (var i = 0; i < elements.length; i++) {
      var e = elements[i];
      if (e.text_run) out += styleWrap(e.text_run.content || '', e.text_run.text_element_style || {});
      else if (e.equation) out += '$' + String(e.equation.content || '').trim() + '$';
      else if (e.mention_doc) out += '[' + (e.mention_doc.title || '文档') + '](' + decode(e.mention_doc.url) + ')';
      else if (e.mention_user) out += '@' + (e.mention_user.name || e.mention_user.user_id || '');
      else if (e.reminder) out += (e.reminder.is_whole_day ? '📅 ' : '⏰ ');
      else if (e.inline_file) out += '📎 ' + (e.inline_file.file_name || '');
      // unknown element types are skipped silently
    }
    return out;
  }

  function styleWrap(content, s) {
    var c = content;
    if (!c) return c;
    // collapse a pure soft-newline run handled by block separation
    if (s.inline_code) c = '`' + c + '`';
    if (s.bold) c = '**' + c + '**';
    if (s.italic) c = '*' + c + '*';
    if (s.strikethrough) c = '~~' + c + '~~';
    if (s.underline) c = '<u>' + c + '</u>';
    if (s.link && s.link.url) c = '[' + c + '](' + decode(s.link.url) + ')';
    return c;
  }

  function fieldElements(block, field) {
    var f = block[field];
    return f ? renderElements(f.elements) : '';
  }

  /* ------------------------------ main walk ------------------------------ */
  function blocksToMarkdown(items, opts) {
    opts = opts || {};
    var map = {};
    var i;
    for (i = 0; i < items.length; i++) map[items[i].block_id] = items[i];

    var ctx = {
      map: map,
      images: [],      // { token, name }
      files: [],       // { token, name }
      unsupported: {}, // { typeName: count } — blocks that can't be fully converted (for diagnostics)
      onImage: opts.onImage,
      attachmentsFolder: (opts.attachmentsFolder || 'attachments').replace(/\/+$/, ''),
      // 'wikilink' -> ![[name.png]] (Obsidian resolves by filename across the vault,
      //               robust no matter which sub-folder the note is saved in);
      // 'markdown' -> ![name](attachments/name.png) (relative path link)
      imageLinkStyle: opts.imageLinkStyle === 'markdown' ? 'markdown' : 'wikilink'
    };

    // root = page block (block_type 1) or the first block without parent
    var page = null;
    for (i = 0; i < items.length; i++) {
      if (items[i].block_type === T.PAGE) { page = items[i]; break; }
    }
    var rootIds = page ? (page.children || []) : items.filter(function (b) {
      return !b.parent_id || !map[b.parent_id];
    }).map(function (b) { return b.block_id; });

    var blocks = renderChildren(rootIds, 0, ctx);
    var md = mergeAndClean(blocks);
    return { markdown: md, images: ctx.images, files: ctx.files, unsupported: ctx.unsupported };
  }

  function renderChildren(ids, indent, ctx) {
    var out = [];
    var orderedCount = 0;
    for (var i = 0; i < (ids || []).length; i++) {
      var b = ctx.map[ids[i]];
      if (!b) continue;
      if (b.block_type === T.ORDERED) orderedCount++; else orderedCount = 0;
      var md = renderBlock(b, indent, ctx, orderedCount);
      if (md !== null && md !== undefined && md !== '') out.push(md);
    }
    return out;
  }

  function renderBlock(b, indent, ctx, orderedCount) {
    var t = b.block_type;
    var children = b.children || [];

    if (HEADING_FIELD[t]) {
      var lvl = t - 2; // H1=3 -> 1
      var htext = fieldElements(b, HEADING_FIELD[t]);
      var head = '#'.repeat(Math.min(6, lvl)) + ' ' + htext;
      var hsub = children.length ? renderChildren(children, 0, ctx).join('\n\n') : '';
      return hsub ? head + '\n\n' + hsub : head;
    }

    switch (t) {
      case T.PAGE:
        return renderChildren(children, indent, ctx).join('\n\n');

      case T.TEXT: {
        var txt = fieldElements(b, 'text');
        var line = txt ? pad(indent) + txt : '';
        var sub = children.length ? '\n\n' + renderChildren(children, indent, ctx).join('\n\n') : '';
        return line + sub;
      }

      case T.BULLET:
        return listItem(b, 'bullet', pad(indent) + '- ', indent, ctx);
      case T.ORDERED:
        return listItem(b, 'ordered', pad(indent) + orderedCount + '. ', indent, ctx);
      case T.TODO: {
        var done = b.todo && b.todo.style && b.todo.style.done;
        return listItem(b, 'todo', pad(indent) + '- [' + (done ? 'x' : ' ') + '] ', indent, ctx);
      }

      case T.CODE: {
        var lang = (b.code && b.code.style && LANG[b.code.style.language]) || '';
        var code = codeContent(b.code);
        return '```' + lang + '\n' + code + '\n```';
      }

      case T.QUOTE:
        return '> ' + fieldElements(b, 'quote');

      case T.QUOTE_CONTAINER: {
        var inner = renderChildren(children, 0, ctx).join('\n\n');
        return prefixLines(inner, '> ');
      }

      case T.CALLOUT: {
        var emoji = (b.callout && b.callout.emoji_id) ? ':' + b.callout.emoji_id + ':' : '💡';
        var body = renderChildren(children, 0, ctx).join('\n\n');
        return '> [!note] ' + emoji + '\n' + prefixLines(body, '> ');
      }

      case T.DIVIDER:
        return '---';

      case T.IMAGE: {
        var itok = b.image && b.image.token;
        if (!itok) return '';
        var iname = imgName('image', itok, ctx.images.length);
        ctx.images.push({ token: itok, name: iname, kind: 'media' });
        return imageEmbed(iname, ctx);
      }

      // 画板 / 新版流程图·时序图·UML：均为 board 块，可经 board API 导出为图片
      case T.BOARD: {
        var btok = b.board && b.board.token;
        if (!btok) return '> [!info] 此处为飞书画板内容，请在原文档中查看。';
        var bname = imgName('board', btok, ctx.images.length);
        ctx.images.push({ token: btok, name: bname, kind: 'board' });
        return imageEmbed(bname, ctx);
      }

      case T.FILE: {
        var ftok = b.file && b.file.token;
        var fname = (b.file && b.file.name) || ('file-' + (ctx.files.length + 1));
        if (ftok) {
          ctx.files.push({ token: ftok, name: fname });
          return '[📎 ' + fname + '](' + ctx.attachmentsFolder + '/' + fname + ')';
        }
        return '📎 ' + fname;
      }

      case T.TABLE:
        return renderTable(b, ctx);

      case T.GRID:
        return renderChildren(children, indent, ctx).join('\n\n');
      case T.GRID_COLUMN:
        return renderChildren(children, indent, ctx).join('\n\n');
      case T.TABLE_CELL:
        return renderChildren(children, indent, ctx).join('\n\n');

      // 同步块（source 49 / reference 50）：内容内联在 children 中，递归渲染，避免正文缺失
      case T.SOURCE_SYNCED:
      case T.REFERENCE_SYNCED:
        return children.length ? renderChildren(children, indent, ctx).join('\n\n') : '';
      // 议程（44-47）：递归渲染其子块
      case T.AGENDA:
      case T.AGENDA_ITEM:
      case T.AGENDA_ITEM_TITLE:
      case T.AGENDA_ITEM_CONTENT:
        return children.length ? renderChildren(children, indent, ctx).join('\n\n') : '';

      case T.CHAT_CARD:
        return '';
      case T.LINK_PREVIEW: {
        var lpurl = b.link_preview && b.link_preview.url;
        return lpurl ? '[🔗 ' + decode(lpurl) + '](' + decode(lpurl) + ')' : '';
      }
      case T.IFRAME: {
        var url = b.iframe && b.iframe.component && b.iframe.component.url;
        return url ? '[🔗 嵌入内容](' + decode(url) + ')' : '';
      }
      case T.DIAGRAM:
      case T.MINDNOTE:
      case T.SHEET:
      case T.BITABLE:
      case T.VIEW:
      case T.ISV:
      case T.ADD_ONS:
        markUnsupported(ctx, t);
        return '> [!info] 此处为飞书' + typeName(t) + '内容，无法转为 Markdown，请在原文档中查看。';

      default: {
        // unknown block: try to render any *.elements found, else its children
        var keys = Object.keys(b);
        for (var k = 0; k < keys.length; k++) {
          var v = b[keys[k]];
          if (v && v.elements) {
            var e = renderElements(v.elements);
            if (e) return pad(indent) + e;
          }
        }
        return children.length ? renderChildren(children, indent, ctx).join('\n\n') : '';
      }
    }
  }

  function listItem(b, field, prefix, indent, ctx) {
    var text = fieldElements(b, field);
    var line = prefix + text;
    if (b.children && b.children.length) {
      var sub = renderChildren(b.children, indent + 1, ctx);
      if (sub.length) line += '\n' + sub.join('\n');
    }
    return line;
  }

  function codeContent(code) {
    if (!code || !code.elements) return '';
    // code elements are text_runs; join their raw content (no styling)
    var s = '';
    for (var i = 0; i < code.elements.length; i++) {
      var e = code.elements[i];
      if (e.text_run) s += e.text_run.content || '';
    }
    return s.replace(/\s+$/, '');
  }

  function renderTable(b, ctx) {
    var tb = b.table || {};
    var cols = (tb.property && tb.property.column_size) || 0;
    var cellIds = tb.cells || [];
    if (!cols || !cellIds.length) return '';
    var rows = [];
    for (var i = 0; i < cellIds.length; i += cols) {
      var row = [];
      for (var c = 0; c < cols; c++) {
        var cell = ctx.map[cellIds[i + c]];
        var content = cell ? renderChildren(cell.children || [], 0, ctx).join(' ') : '';
        row.push(content.replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim());
      }
      rows.push(row);
    }
    if (!rows.length) return '';
    var head = rows[0];
    var lines = ['| ' + head.join(' | ') + ' |', '| ' + head.map(function () { return '---'; }).join(' | ') + ' |'];
    for (var r = 1; r < rows.length; r++) lines.push('| ' + rows[r].join(' | ') + ' |');
    return lines.join('\n');
  }

  function prefixLines(text, prefix) {
    if (!text) return prefix.replace(/\s+$/, '');
    return text.split('\n').map(function (l) { return prefix + l; }).join('\n');
  }

  function imgName(prefix, token, i) {
    return (prefix || 'image') + '-' + String(i + 1).padStart(2, '0') + '-' + String(token).slice(-8) + '.png';
  }

  // Build the image embed in the chosen style.
  // wikilink (default): ![[name.png]] — Obsidian finds the attachment by filename
  //   anywhere in the vault, so it renders even when the note sits in a sub-folder.
  // markdown: ![name](attachments/name.png) — relative path link.
  function imageEmbed(name, ctx) {
    if (ctx.onImage) return ctx.onImage(name, ctx);
    if (ctx.imageLinkStyle === 'markdown') {
      var rel = (ctx.attachmentsFolder ? ctx.attachmentsFolder + '/' : '') + name;
      return '![' + name + '](' + rel.replace(/ /g, '%20') + ')';
    }
    return '![[' + name + ']]';
  }

  function typeName(t) {
    return ({
      21: '流程图/UML', 29: '思维笔记', 30: '电子表格', 18: '多维表格',
      33: '内嵌视图', 28: '小组件(ISV)', 40: '文档小组件'
    })[t] || '块';
  }

  function markUnsupported(ctx, t) {
    var n = typeName(t);
    ctx.unsupported[n] = (ctx.unsupported[n] || 0) + 1;
  }

  // join blocks, keep tight lists, squeeze >2 blank lines
  function mergeAndClean(blocks) {
    var isList = function (s) { return /^(\s*)(- |\d+\. |- \[[ x]\] )/.test(s); };
    var merged = [];
    for (var i = 0; i < blocks.length; i++) {
      var cur = blocks[i];
      if (merged.length && isList(cur) && isList(merged[merged.length - 1])) {
        merged[merged.length - 1] += '\n' + cur;
      } else {
        merged.push(cur);
      }
    }
    return merged.join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  var api = { blocksToMarkdown: blocksToMarkdown, T: T, LANG: LANG };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BlocksMD = api;
})(typeof self !== 'undefined' ? self : this);

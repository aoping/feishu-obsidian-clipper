/*
 * filters.mjs  (ES module)
 * A faithful, original re-implementation of Obsidian Web Clipper's filter system.
 *
 * Filters transform template variable values inside `{{ var | filter:arg | ... }}`.
 * They are chained left-to-right; the output of one filter becomes the input of
 * the next. Arguments use a colon, e.g. `date:"YYYY-MM-DD"` or `truncate:80`.
 *
 * The engine is value-type aware: a value can be a string, number, boolean,
 * array or object. Filters coerce as needed (mirroring Web Clipper semantics).
 */

/* ----------------------------- value helpers ----------------------------- */
function asString(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v) || (typeof v === 'object')) {
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }
  return String(v);
}

function asArray(v) {
  if (Array.isArray(v)) return v;
  if (v == null || v === '') return [];
  if (typeof v === 'string') {
    var s = v.trim();
    if ((s[0] === '[' && s.slice(-1) === ']')) {
      try { var p = JSON.parse(s); if (Array.isArray(p)) return p; } catch (e) {}
    }
    return [v];
  }
  return [v];
}

function toNumber(v) {
  var n = parseFloat(asString(v).replace(/[^0-9eE+\-.]/g, ''));
  return isNaN(n) ? 0 : n;
}

/* ------------------------------ date helpers ------------------------------ */
var MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
var DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

function parseDate(v) {
  if (v instanceof Date) return v;
  var s = asString(v).trim();
  if (!s) return new Date(NaN);
  var d = new Date(s);
  if (!isNaN(d.getTime())) return d;
  // fall back to date-only YYYY-MM-DD
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  return new Date(NaN);
}

function p2(n) { return String(n).padStart(2, '0'); }

// dayjs-like token formatter (subset that covers the common Web Clipper cases)
function formatDate(d, fmt) {
  if (isNaN(d.getTime())) return '';
  fmt = fmt || 'YYYY-MM-DD';
  var H = d.getHours();
  var h12 = H % 12 || 12;
  var map = {
    YYYY: d.getFullYear(),
    YY: String(d.getFullYear()).slice(-2),
    MMMM: MONTHS[d.getMonth()],
    MMM: MONTHS[d.getMonth()].slice(0, 3),
    MM: p2(d.getMonth() + 1),
    M: d.getMonth() + 1,
    DD: p2(d.getDate()),
    D: d.getDate(),
    dddd: DAYS[d.getDay()],
    ddd: DAYS[d.getDay()].slice(0, 3),
    HH: p2(H),
    H: H,
    hh: p2(h12),
    h: h12,
    mm: p2(d.getMinutes()),
    m: d.getMinutes(),
    ss: p2(d.getSeconds()),
    s: d.getSeconds(),
    A: H < 12 ? 'AM' : 'PM',
    a: H < 12 ? 'am' : 'pm'
  };
  // replace longest tokens first
  return fmt.replace(/YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|A|a/g, function (t) {
    return map[t] != null ? String(map[t]) : t;
  });
}

function modifyDate(d, expr) {
  // expr like "+1 day", "-3 weeks", "+2 months", "+1 year"
  var m = asString(expr).trim().match(/^([+-]?\d+)\s*(year|month|week|day|hour|minute|second)s?$/i);
  if (!m) return d;
  var n = parseInt(m[1], 10);
  var unit = m[2].toLowerCase();
  var r = new Date(d.getTime());
  if (unit === 'year') r.setFullYear(r.getFullYear() + n);
  else if (unit === 'month') r.setMonth(r.getMonth() + n);
  else if (unit === 'week') r.setDate(r.getDate() + n * 7);
  else if (unit === 'day') r.setDate(r.getDate() + n);
  else if (unit === 'hour') r.setHours(r.getHours() + n);
  else if (unit === 'minute') r.setMinutes(r.getMinutes() + n);
  else if (unit === 'second') r.setSeconds(r.getSeconds() + n);
  return r;
}

/* ------------------------------ case helpers ------------------------------ */
function words(s) {
  return asString(s)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ----------------------------- markdown utils ----------------------------- */
function stripTags(s) { return asString(s).replace(/<[^>]*>/g, ''); }
function stripMd(s) {
  return asString(s)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')          // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')        // links -> text
    .replace(/(\*\*|__)(.*?)\1/g, '$2')             // bold
    .replace(/(\*|_)(.*?)\1/g, '$2')                // italic
    .replace(/~~(.*?)~~/g, '$1')                     // strike
    .replace(/`{1,3}([^`]*)`{1,3}/g, '$1')          // code
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')             // headings
    .replace(/^\s{0,3}>\s?/gm, '')                  // quotes
    .replace(/^\s*[-*+]\s+/gm, '')                  // bullets
    .replace(/^\s*\d+\.\s+/gm, '')                  // ordered
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function prefixLines(s, prefix) {
  return asString(s).split('\n').map(function (l) { return prefix + l; }).join('\n');
}

function safeName(s) {
  return asString(s)
    .replace(/[\\/:*?"<>|#^[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function unescapeHtml(s) {
  return asString(s)
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
}

/* -------------------------- the filter registry -------------------------- */
export const FILTERS = {
  /* case */
  upper: function (v) { return asString(v).toUpperCase(); },
  lower: function (v) { return asString(v).toLowerCase(); },
  capitalize: function (v) { var s = asString(v); return s.charAt(0).toUpperCase() + s.slice(1); },
  title: function (v) {
    return words(v).split(' ').map(function (w) { return w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w; }).join(' ');
  },
  camel: function (v) {
    return words(v).toLowerCase().split(' ').map(function (w, i) { return i ? w.charAt(0).toUpperCase() + w.slice(1) : w; }).join('');
  },
  pascal: function (v) {
    return words(v).toLowerCase().split(' ').map(function (w) { return w ? w[0].toUpperCase() + w.slice(1) : w; }).join('');
  },
  snake: function (v) { return words(v).toLowerCase().replace(/ /g, '_'); },
  kebab: function (v) { return words(v).toLowerCase().replace(/ /g, '-'); },
  uncamel: function (v) { return words(v).toLowerCase(); },

  /* string ops */
  trim: function (v) { return asString(v).trim(); },
  length: function (v) { return Array.isArray(v) ? v.length : asString(v).length; },
  replace: function (v, a, b) {
    if (a == null) return asString(v);
    var search = String(a), repl = b == null ? '' : String(b);
    return asString(v).split(search).join(repl);
  },
  remove_html: function (v) { return stripTags(v); },
  strip_tags: function (v) { return stripTags(v); },
  strip_md: function (v) { return stripMd(v); },
  strip_attr: function (v) { return asString(v).replace(/(<[a-zA-Z][a-zA-Z0-9]*)\s+[^>]*?(\/?>)/g, '$1$2'); },
  unescape: function (v) { return unescapeHtml(v); },
  safe_name: function (v) { return safeName(v); },
  slice: function (v, a, b) {
    var start = a == null ? 0 : parseInt(a, 10);
    var end = b == null || b === '' ? undefined : parseInt(b, 10);
    if (Array.isArray(v)) return v.slice(start, end);
    return asString(v).slice(start, end);
  },
  truncate: function (v, n, suffix) {
    var len = parseInt(n, 10) || 0;
    var s = asString(v);
    if (!len || s.length <= len) return s;
    return s.slice(0, len) + (suffix != null ? suffix : '...');
  },
  split: function (v, sep) {
    if (sep == null) sep = ',';
    return asString(v).split(sep);
  },
  default: function (v, fallback) {
    var s = asString(v);
    return s ? v : (fallback == null ? '' : fallback);
  },

  /* number */
  round: function (v, digits) {
    var d = digits == null ? 0 : parseInt(digits, 10);
    var f = Math.pow(10, d);
    return String(Math.round(toNumber(v) * f) / f);
  },
  number_format: function (v) {
    var n = toNumber(v);
    return n.toLocaleString('en-US');
  },

  /* date */
  date: function (v, fmt) { return formatDate(parseDate(v), fmt ? String(fmt) : 'YYYY-MM-DD'); },
  date_modify: function (v, expr) { return formatDate(modifyDate(parseDate(v), expr), 'YYYY-MM-DD'); },

  /* array / list */
  first: function (v) { var a = asArray(v); return a.length ? a[0] : ''; },
  last: function (v) { var a = asArray(v); return a.length ? a[a.length - 1] : ''; },
  nth: function (v, i) { var a = asArray(v); var n = parseInt(i, 10) || 0; return a[n] != null ? a[n] : ''; },
  join: function (v, sep) { return asArray(v).map(asString).join(sep == null ? ',' : sep); },
  map: function (v, tpl) {
    // {{var|map: "- ${value}"}}  — ${value} placeholder per item
    var a = asArray(v);
    var t = tpl == null ? '${value}' : String(tpl);
    return a.map(function (item, i) {
      return t.replace(/\$\{value\}/g, asString(item)).replace(/\$\{index\}/g, String(i));
    });
  },
  list: function (v, kind) {
    var a = asArray(v).map(asString).filter(function (x) { return x !== ''; });
    if (kind === 'numbered' || kind === 'ordered') {
      return a.map(function (x, i) { return (i + 1) + '. ' + x; }).join('\n');
    }
    if (kind === 'task' || kind === 'todo') {
      return a.map(function (x) { return '- [ ] ' + x; }).join('\n');
    }
    return a.map(function (x) { return '- ' + x; }).join('\n');
  },
  table: function (v) {
    var a = asArray(v);
    if (!a.length) return '';
    if (typeof a[0] === 'object' && a[0] && !Array.isArray(a[0])) {
      var keys = Object.keys(a[0]);
      var head = '| ' + keys.join(' | ') + ' |';
      var sep = '| ' + keys.map(function () { return '---'; }).join(' | ') + ' |';
      var rows = a.map(function (o) { return '| ' + keys.map(function (k) { return asString(o[k]); }).join(' | ') + ' |'; });
      return [head, sep].concat(rows).join('\n');
    }
    return '| ' + (a.length ? 'value' : '') + ' |\n| --- |\n' + a.map(function (x) { return '| ' + asString(x) + ' |'; }).join('\n');
  },

  /* markdown wrappers */
  blockquote: function (v) { return prefixLines(asString(v), '> '); },
  callout: function (v, type, title) {
    var t = type || 'note';
    var head = '> [!' + t + ']' + (title ? ' ' + title : '');
    return head + '\n' + prefixLines(asString(v), '> ');
  },
  wikilink: function (v, alias) {
    var s = asString(v);
    if (Array.isArray(v)) return v.map(function (x) { return '[[' + asString(x) + ']]'; }).join(', ');
    return alias ? '[[' + s + '|' + alias + ']]' : '[[' + s + ']]';
  },
  link: function (v, text) {
    var s = asString(v);
    return '[' + (text || s) + '](' + s + ')';
  },
  image: function (v, alt) {
    var s = asString(v);
    return '![' + (alt || '') + '](' + s + ')';
  },
  footnote: function (v) {
    var a = asArray(v);
    return a.map(function (x, i) { return '[^' + (i + 1) + ']: ' + asString(x); }).join('\n');
  },

  /* data */
  stringify: function (v) { try { return JSON.stringify(v, null, 2); } catch (e) { return asString(v); } },
  json: function (v) { try { return JSON.stringify(v); } catch (e) { return asString(v); } },
  template: function (v, tpl) {
    // render an object/array with a ${key} template
    if (tpl == null) return asString(v);
    var t = String(tpl);
    function fill(obj) {
      return t.replace(/\$\{([\w.]+)\}/g, function (m, k) {
        var parts = k.split('.'); var cur = obj;
        for (var i = 0; i < parts.length; i++) { cur = cur != null ? cur[parts[i]] : ''; }
        return asString(cur);
      });
    }
    if (Array.isArray(v)) return v.map(fill).join('\n');
    return fill(v || {});
  }
};

/* --------------------------- argument parsing --------------------------- */
// split "filter:arg1:arg2" but keep quoted/JSON-ish segments intact
function parseFilterToken(token) {
  token = token.trim();
  var name = '';
  var rest = '';
  var ci = token.indexOf(':');
  if (ci < 0) return { name: token, args: [] };
  name = token.slice(0, ci).trim();
  rest = token.slice(ci + 1);
  return { name: name, args: splitArgs(rest) };
}

function splitArgs(s) {
  var args = [];
  var cur = '';
  var depth = 0;
  var quote = '';
  var quoted = false;
  function push() { args.push(quoted ? cur : cur.trim()); cur = ''; quoted = false; }
  for (var i = 0; i < s.length; i++) {
    var ch = s[i];
    if (quote) {
      if (ch === quote) { quote = ''; }
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; quoted = true; continue; }
    if (ch === '[' || ch === '{' || ch === '(') { depth++; cur += ch; continue; }
    if (ch === ']' || ch === '}' || ch === ')') { depth--; cur += ch; continue; }
    if (ch === ':' && depth === 0) { push(); continue; }
    cur += ch;
  }
  push();
  return args;
}

/* ------------------------------ public API ------------------------------ */
// Apply a chain like ["upper", "truncate:10", 'date:"YYYY"'] to a value.
export function applyFilters(value, filterTokens) {
  var v = value;
  for (var i = 0; i < (filterTokens || []).length; i++) {
    var tok = filterTokens[i];
    if (!tok) continue;
    var parsed = parseFilterToken(tok);
    var fn = FILTERS[parsed.name];
    if (!fn) continue; // unknown filter -> pass through unchanged
    v = fn.apply(null, [v].concat(parsed.args));
  }
  return v;
}

// Split a `{{ ... }}` body into the variable expression and its filter chain,
// respecting quotes so a `|` or `:` inside a quoted argument is not a separator.
export function splitPipes(body) {
  var parts = [];
  var cur = '';
  var quote = '';
  var depth = 0;
  for (var i = 0; i < body.length; i++) {
    var ch = body[i];
    if (quote) { if (ch === quote) quote = ''; cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[' || ch === '{' || ch === '(') { depth++; cur += ch; continue; }
    if (ch === ']' || ch === '}' || ch === ')') { depth--; cur += ch; continue; }
    if (ch === '|' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  // strip surrounding quotes from each filter token's quoted args is handled in splitArgs
  return { variable: parts[0].trim(), filters: parts.slice(1).map(function (s) { return s.trim(); }) };
}

export default { FILTERS: FILTERS, applyFilters: applyFilters, splitPipes: splitPipes };

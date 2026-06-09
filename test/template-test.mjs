/*
 * template-test.mjs — validates template.js: rendering with filters, typed
 * frontmatter properties, URL-trigger template selection, prompt collection,
 * and legacy settings migration.
 * Run: node test/template-test.mjs
 */
import {
  renderTemplate, buildFrontmatter, buildNote, selectTemplate, collectPrompts,
  migrate, defaultTemplate
} from '../src/lib/template.mjs';

let pass = 0, fail = 0;
const check = (n, cond) => { cond ? (pass++, console.log('  ✓ ' + n)) : (fail++, console.log('  ✗ ' + n)); };

console.log('\n================ TEMPLATE TESTS ================\n');

const meta = {
  title: 'My Doc: Part 1', url: 'https://x.feishu.cn/docx/abc', author: 'Alice',
  docId: 'abc', docType: 'docx', clippedAt: '2026-06-09T10:00:00Z', clippedDate: '2026-06-09'
};
const vars = { title: meta.title, url: meta.url, author: meta.author, date: '2026-06-09', tags: 'a,b' };

// rendering + filters
check('var substitution', renderTemplate('# {{title}}', vars) === '# My Doc: Part 1');
check('filter in template', renderTemplate('{{title|upper}}', vars) === 'MY DOC: PART 1');
check('safe_name filter', renderTemplate('{{title|safe_name}}', vars) === 'My Doc Part 1');
check('chained filters', renderTemplate('{{title|lower|replace:" ":"-"}}', vars) === 'my-doc:-part-1');
check('missing var -> empty', renderTemplate('[{{nope}}]', vars) === '[]');

// prompt variables
check('prompt resolves from map', renderTemplate('{{"summary"}}', vars, { summary: 'a short summary' }) === 'a short summary');
check('prompt empty without map', renderTemplate('{{"summary"}}', vars) === '');

// typed frontmatter
const props = [
  { key: 'title', value: '{{title}}', type: 'text' },
  { key: 'tags', value: 'a, b, c', type: 'multitext' },
  { key: 'rating', value: '4.5', type: 'number' },
  { key: 'fav', value: 'true', type: 'checkbox' },
  { key: 'day', value: '{{date}}', type: 'date' }
];
const fm = buildFrontmatter(props, vars);
check('fm text quoted (colon)', /title: "My Doc: Part 1"/.test(fm));
check('fm multitext as YAML list', /tags:\n  - a\n  - b\n  - c/.test(fm));
check('fm number unquoted', /rating: 4.5/.test(fm));
check('fm checkbox boolean', /fav: true/.test(fm));
check('fm date only', /day: 2026-06-09/.test(fm));

// buildNote
const tpl = defaultTemplate({
  folder: 'Feishu/{{date}}', filenameTemplate: '{{title|safe_name}}',
  bodyTemplate: '{{content}}', addFrontmatter: true,
  properties: [{ key: 'source', value: '{{url}}', type: 'text' }]
});
const note = buildNote(tpl, meta, 'BODY CONTENT', {});
check('buildNote folder rendered', note.folder === 'Feishu/2026-06-09');
check('buildNote filename safe', note.filename === 'My Doc Part 1');
check('buildNote body + frontmatter', note.content.includes('source: https://x.feishu.cn/docx/abc') && note.content.includes('BODY CONTENT'));

// template selection by trigger
const templates = [
  defaultTemplate({ id: 'wiki', name: 'Wiki', triggers: ['/\\/wiki\\//'] }),
  defaultTemplate({ id: 'docx', name: 'Docx', triggers: ['https://x.feishu.cn/docx/'] }),
  defaultTemplate({ id: 'fallback', name: 'Fallback', triggers: [] })
];
check('select by regex trigger', selectTemplate(templates, 'https://x.feishu.cn/wiki/zzz').id === 'wiki');
check('select by prefix trigger', selectTemplate(templates, 'https://x.feishu.cn/docx/abc').id === 'docx');
check('select fallback when none match', selectTemplate(templates, 'https://other.com/foo').id === 'fallback');

// prompt collection
const promptTpl = defaultTemplate({
  bodyTemplate: '{{content}}\n\n{{"summarize this"}}',
  properties: [{ key: 'summary', value: '{{"one line summary"}}', type: 'text' }]
});
const collected = collectPrompts(promptTpl);
check('collectPrompts finds both', collected.includes('summarize this') && collected.includes('one line summary'));

// migration of legacy single-template settings
const legacy = migrate({ folder: 'Old/{{date}}', filenameTemplate: '{{title}}', bodyTemplate: '{{content}}', properties: [{ key: 'tags', value: 'x' }] });
check('migrate creates templates[]', Array.isArray(legacy.templates) && legacy.templates.length === 1);
check('migrate keeps legacy folder', legacy.templates[0].folder === 'Old/{{date}}');
check('migrate infers tags type=multitext', legacy.templates[0].properties[0].type === 'multitext');
check('migrate adds interpreter defaults', legacy.interpreter && legacy.interpreter.enabled === false);

console.log(`\nResult: ${pass} passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);

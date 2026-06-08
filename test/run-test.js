/*
 * run-test.js — validates the conversion pipeline (feishu-to-md.js) in Node
 * using jsdom to provide a DOM. Loads the *browser* builds of Turndown so we
 * test exactly the code that ships in the extension.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// runScripts:'dangerously' executes injected scripts in the jsdom realm, where
// `document` is a real global (required by Turndown's HTML parser).
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { runScripts: 'dangerously' });
const { window } = dom;

function inject(p) {
  const s = window.document.createElement('script');
  s.textContent = read(p);
  window.document.body.appendChild(s);
}
inject('src/lib/turndown.js');
inject('src/lib/turndown-plugin-gfm.js');
inject('src/content/feishu-to-md.js');

const FeishuMD = window.FeishuMD;
if (!FeishuMD) throw new Error('FeishuMD failed to load');

// Build the block list from the fixture.
const container = window.document.createElement('div');
container.innerHTML = read('test/fixture.html');
window.document.body.appendChild(container);
const sel = FeishuMD.FEISHU.blockSelector;
const blocks = Array.from(window.document.querySelectorAll(sel)).filter(
  (el) => !el.parentElement || !el.parentElement.closest(sel)
);

const md = FeishuMD.documentToMarkdown(blocks, { downloadImages: false });

console.log('\n================ GENERATED MARKDOWN ================\n');
console.log(md);
console.log('====================================================\n');

/* ----------------------------- assertions ----------------------------- */
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name); }
}

console.log('Assertions:');
check('captured all 18 blocks', blocks.length === 18);
check('H1 heading', md.includes('# 飞书剪藏测试文档'));
check('H2 heading', md.includes('## 列表'));
check('paragraph inline formatting', /\*\*加粗\*\*/.test(md) && /\*斜体\*/.test(md) && /`code`/.test(md) && /\[链接\]\(https:\/\/example\.com\)/.test(md));
check('inline equation $mc^2$', md.includes('$mc^2$'));
check('bullet list item', /^- 第一项/m.test(md));
check('nested bullet indented', /^ {2}- 嵌套子项/m.test(md));
check('ordered list', /^1\. 步骤一/m.test(md) && /^2\. 步骤二/m.test(md));
check('todo unchecked', md.includes('- [ ] 未完成任务'));
check('todo checked', md.includes('- [x] 已完成任务'));
check('quote', md.includes('> 这是一段引用文字'));
check('callout', md.includes('> [!note] ⚠️') && md.includes('> 注意'));
check('code block fenced w/ language', md.includes('```javascript') && md.includes("return 'hello';"));
check('divider', /^---$/m.test(md));
check('image markdown', md.includes('![架构图](https://internal.example.com'));
check('GFM table', md.includes('| 名称 | 说明 |') && md.includes('| --- | --- |'));
check('block equation $$', md.includes('$$') && md.includes('\\frac{n(n+1)}{2}'));
check('tight list (no blank line between bullets)', /- 第一项.*\n {2}- 嵌套子项/.test(md));

console.log(`\nResult: ${pass} passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);

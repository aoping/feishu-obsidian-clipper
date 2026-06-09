/*
 * run-test.js — validates blocks-to-md.js against a realistic sample of the
 * official Feishu docx blocks API response (GET /docx/v1/documents/{id}/blocks).
 * Pure JSON -> Markdown, no DOM / no jsdom required.
 */
const { blocksToMarkdown } = require('../src/lib/blocks-to-md.js');

const tr = (content, style) => ({ text_run: { content, text_element_style: style || {} } });

// A faithful subset of a real /blocks response (flat list, tree via children[]).
const items = [
  { block_id: 'page', block_type: 1, children: ['h1', 'p1', 'p2', 'h2', 'b1', 'b2', 'b3', 'o1', 'o2', 't1', 't2', 'qc', 'cal', 'code', 'div', 'img', 'board', 'tbl', 'eq', 'sync', 'sheet'] },

  { block_id: 'h1', parent_id: 'page', block_type: 3, heading1: { elements: [tr('飞书剪藏测试文档')] } },

  { block_id: 'p1', parent_id: 'page', block_type: 2, text: { elements: [
    tr('包含 '), tr('加粗', { bold: true }), tr('、'), tr('斜体', { italic: true }), tr('、'),
    tr('行内码', { inline_code: true }), tr(' 和 '), tr('链接', { link: { url: 'https%3A%2F%2Fexample.com' } }), tr('。')
  ] } },

  { block_id: 'p2', parent_id: 'page', block_type: 2, text: { elements: [
    tr('行内公式 E = '), { equation: { content: 'mc^2' } }, tr('。')
  ] } },

  { block_id: 'h2', parent_id: 'page', block_type: 4, heading2: { elements: [tr('列表')] } },

  { block_id: 'b1', parent_id: 'page', block_type: 12, bullet: { elements: [tr('第一项 '), tr('重点', { bold: true })] }, children: ['b1a'] },
  { block_id: 'b1a', parent_id: 'b1', block_type: 12, bullet: { elements: [tr('嵌套子项')] } },
  { block_id: 'b2', parent_id: 'page', block_type: 12, bullet: { elements: [tr('第二项')] } },
  { block_id: 'b3', parent_id: 'page', block_type: 12, bullet: { elements: [tr('第三项')] } },

  { block_id: 'o1', parent_id: 'page', block_type: 13, ordered: { elements: [tr('步骤一')] } },
  { block_id: 'o2', parent_id: 'page', block_type: 13, ordered: { elements: [tr('步骤二')] } },

  { block_id: 't1', parent_id: 'page', block_type: 17, todo: { elements: [tr('未完成')], style: { done: false } } },
  { block_id: 't2', parent_id: 'page', block_type: 17, todo: { elements: [tr('已完成')], style: { done: true } } },

  { block_id: 'qc', parent_id: 'page', block_type: 34, children: ['qc1'] },
  { block_id: 'qc1', parent_id: 'qc', block_type: 2, text: { elements: [tr('这是一段引用。')] } },

  { block_id: 'cal', parent_id: 'page', block_type: 19, callout: { emoji_id: 'warning' }, children: ['cal1'] },
  { block_id: 'cal1', parent_id: 'cal', block_type: 2, text: { elements: [tr('注意：高亮提示。')] } },

  { block_id: 'code', parent_id: 'page', block_type: 14, code: { style: { language: 22 }, elements: [tr('func hi() string {\n  return "hello"\n}')] } },

  { block_id: 'div', parent_id: 'page', block_type: 22, divider: {} },

  { block_id: 'img', parent_id: 'page', block_type: 27, image: { token: 'boxcnIMGTOKEN1234567', width: 800, height: 600 } },

  { block_id: 'board', parent_id: 'page', block_type: 43, board: { token: 'WBxyBOARDTOKEN98765', align: 1 } },

  { block_id: 'tbl', parent_id: 'page', block_type: 31, table: { property: { row_size: 2, column_size: 2 }, cells: ['c00', 'c01', 'c10', 'c11'] } },
  { block_id: 'c00', parent_id: 'tbl', block_type: 32, children: ['c00t'] }, { block_id: 'c00t', parent_id: 'c00', block_type: 2, text: { elements: [tr('名称')] } },
  { block_id: 'c01', parent_id: 'tbl', block_type: 32, children: ['c01t'] }, { block_id: 'c01t', parent_id: 'c01', block_type: 2, text: { elements: [tr('说明')] } },
  { block_id: 'c10', parent_id: 'tbl', block_type: 32, children: ['c10t'] }, { block_id: 'c10t', parent_id: 'c10', block_type: 2, text: { elements: [tr('标题')] } },
  { block_id: 'c11', parent_id: 'tbl', block_type: 32, children: ['c11t'] }, { block_id: 'c11t', parent_id: 'c11', block_type: 2, text: { elements: [tr('文档标题')] } },

  { block_id: 'eq', parent_id: 'page', block_type: 2, text: { elements: [{ equation: { content: '\\sum_{i=1}^n i' } }] } },

  // 同步块（source 49）：内容内联在 children 中，必须被递归渲染（避免正文缺失）
  { block_id: 'sync', parent_id: 'page', block_type: 49, children: ['synct'] },
  { block_id: 'synct', parent_id: 'sync', block_type: 2, text: { elements: [tr('同步块里的正文。')] } },

  // 电子表格块（30）：无法转 MD，应记入 unsupported 并保留占位
  { block_id: 'sheet', parent_id: 'page', block_type: 30, sheet: { token: 'shtSHEETTOKEN' } }
];

const { markdown, images, unsupported } = blocksToMarkdown(items, { attachmentsFolder: 'attachments' });
const md2 = blocksToMarkdown(items, { attachmentsFolder: 'attachments', imageLinkStyle: 'markdown' }).markdown;

console.log('\n================ GENERATED MARKDOWN ================\n');
console.log(markdown);
console.log('====================================================\n');

let pass = 0, fail = 0;
const check = (n, c) => { c ? (pass++, console.log('  ✓ ' + n)) : (fail++, console.log('  ✗ ' + n)); };

console.log('Assertions:');
check('H1', markdown.includes('# 飞书剪藏测试文档'));
check('H2', markdown.includes('## 列表'));
check('inline bold/italic/code/link', /\*\*加粗\*\*/.test(markdown) && /\*斜体\*/.test(markdown) && /`行内码`/.test(markdown) && markdown.includes('[链接](https://example.com)'));
check('inline equation decoded', markdown.includes('$mc^2$'));
check('bullet', /^- 第一项 \*\*重点\*\*/m.test(markdown));
check('nested bullet indented 2 spaces', /^ {2}- 嵌套子项/m.test(markdown));
check('ordered 1 & 2', /^1\. 步骤一/m.test(markdown) && /^2\. 步骤二/m.test(markdown));
check('todo unchecked/checked', markdown.includes('- [ ] 未完成') && markdown.includes('- [x] 已完成'));
check('quote container', markdown.includes('> 这是一段引用。'));
check('callout', markdown.includes('> [!note] :warning:') && markdown.includes('> 注意'));
check('code go fence + content', markdown.includes('```go') && markdown.includes('return "hello"'));
check('divider', /^---$/m.test(markdown));
check('image default = Obsidian wikilink embed', /!\[\[image-01-[0-9A-Za-z]+\.png\]\]/.test(markdown));
check('image markdown style = relative path', md2.includes('![') && md2.includes('](attachments/image-01'));
check('board(画板/时序图) embedded as image wikilink', /!\[\[board-02-[0-9A-Za-z]+\.png\]\]/.test(markdown));
check('assets collected w/ kind', images.length === 2 && images[0].kind === 'media' && images[0].token === 'boxcnIMGTOKEN1234567' && images[1].kind === 'board' && images[1].token === 'WBxyBOARDTOKEN98765');
check('table header + separator', markdown.includes('| 名称 | 说明 |') && markdown.includes('| --- | --- |') && markdown.includes('| 标题 | 文档标题 |'));
check('block equation as $...$', markdown.includes('$\\sum_{i=1}^n i$'));
check('tight list', /- 第一项 \*\*重点\*\*\n {2}- 嵌套子项/.test(markdown));
check('synced block content rendered (no body loss)', markdown.includes('同步块里的正文。'));
check('unsupported block tracked (电子表格)', unsupported && unsupported['电子表格'] === 1);
check('unsupported placeholder kept', markdown.includes('此处为飞书电子表格内容'));

console.log(`\nResult: ${pass} passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);

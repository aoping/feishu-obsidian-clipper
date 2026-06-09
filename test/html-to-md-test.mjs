/*
 * html-to-md-test.mjs — validates the universal HTML→Markdown converter and the
 * Readability-lite article extractor using jsdom (no browser needed).
 */
import { JSDOM } from 'jsdom';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { htmlToMarkdown, extractArticle } = require('../src/lib/html-to-md.js');

let pass = 0, fail = 0;
const check = (n, c) => { c ? (pass++, console.log('  ✓ ' + n)) : (fail++, console.log('  ✗ ' + n)); };
function md(html, base) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  return htmlToMarkdown(dom.window.document.body, { base: base || 'https://ex.com/p' });
}

console.log('html-to-md: inline + block');
check('h1..h3', md('<h1>A</h1><h2>B</h2><h3>C</h3>') === '# A\n\n## B\n\n### C');
check('paragraph', md('<p>hello world</p>') === 'hello world');
check('bold/italic/strike', md('<p><b>a</b> <i>b</i> <s>c</s></p>') === '**a** *b* ~~c~~');
check('inline code', md('<p>use <code>x=1</code> now</p>') === 'use `x=1` now');
check('link absolutised', md('<p><a href="/foo">L</a></p>', 'https://ex.com/p') === '[L](https://ex.com/foo)');
check('image with alt', md('<p><img src="/a.png" alt="cat"></p>') === '![cat](https://ex.com/a.png)');
check('blockquote', md('<blockquote><p>q1</p><p>q2</p></blockquote>') === '> q1\n>\n> q2');
check('hr', md('<p>x</p><hr><p>y</p>') === 'x\n\n---\n\ny');

console.log('html-to-md: lists');
check('ul', md('<ul><li>one</li><li>two</li></ul>') === '- one\n- two');
check('ol with start', md('<ol start="3"><li>a</li><li>b</li></ol>') === '3. a\n4. b');
check('nested ul indented', md('<ul><li>a<ul><li>a1</li></ul></li><li>b</li></ul>') === '- a\n  - a1\n- b');
check('task list', md('<ul><li><input type=checkbox checked>done</li><li><input type=checkbox>todo</li></ul>') === '- [x] done\n- [ ] todo');

console.log('html-to-md: pre / table');
check('code fence with lang', md('<pre><code class="language-js">const a=1;</code></pre>') === '```js\nconst a=1;\n```');
check('table', md('<table><tr><th>H1</th><th>H2</th></tr><tr><td>a</td><td>b</td></tr></table>')
  === '| H1 | H2 |\n| --- | --- |\n| a | b |');
check('pipe escaped in cell', md('<table><tr><td>a|b</td></tr></table>').includes('a\\|b'));

console.log('html-to-md: noise skipped');
check('script/style removed', md('<p>keep</p><script>bad()</script><style>x{}</style>') === 'keep');

console.log('extractArticle: readability-lite');
{
  const html = `<!doctype html><html><head>
    <title>Site — Post</title>
    <meta property="og:title" content="My Great Post">
    <meta name="author" content="Jane Doe">
    <meta name="description" content="An excerpt here.">
    <meta property="article:published_time" content="2024-05-01T08:00:00Z">
    <meta property="og:site_name" content="ExampleSite">
    </head><body>
    <header class="masthead"><nav><a href="/">Home</a><a href="/about">About</a></nav></header>
    <article class="post content">
      <h1>My Great Post</h1>
      <p>This is the first substantial paragraph of the article with enough text to score well, commas, and detail.</p>
      <p>Second paragraph also has a fair amount of words so the scorer treats this container as the main content body.</p>
      <ul><li>point one</li><li>point two</li></ul>
    </article>
    <aside class="sidebar related"><a href="/x">related junk link</a><a href="/y">more junk</a></aside>
    <footer class="footer">© 2024</footer>
    </body></html>`;
  const dom = new JSDOM(html, { url: 'https://example.com/great-post' });
  const a = extractArticle(dom.window.document, 'https://example.com/great-post');
  check('title from og:title', a.title === 'My Great Post');
  check('byline from meta author', a.byline === 'Jane Doe');
  check('excerpt from meta description', a.excerpt === 'An excerpt here.');
  check('published parsed', a.published === '2024-05-01T08:00:00Z');
  check('siteName parsed', a.siteName === 'ExampleSite');
  check('markdown has heading', a.markdown.includes('# My Great Post'));
  check('markdown has list', a.markdown.includes('- point one'));
  check('nav/sidebar/footer excluded', !a.markdown.includes('related junk') && !a.markdown.includes('Home') && !a.markdown.includes('© 2024'));
  check('wordCount > 0', a.wordCount > 10);
}

console.log(`\nResult: ${pass} passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);

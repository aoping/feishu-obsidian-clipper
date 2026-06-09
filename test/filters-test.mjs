/*
 * filters-test.mjs — validates the Web Clipper-style filter engine (filters.js).
 * Run: node test/filters-test.mjs
 */
import { applyFilters, splitPipes, FILTERS } from '../src/lib/filters.mjs';

let pass = 0, fail = 0;
const check = (n, cond) => { cond ? (pass++, console.log('  ✓ ' + n)) : (fail++, console.log('  ✗ ' + n)); };
const f = (val, chain) => applyFilters(val, chain);

console.log('\n================ FILTER TESTS ================\n');

// case
check('upper', f('hello', ['upper']) === 'HELLO');
check('lower', f('HeLLo', ['lower']) === 'hello');
check('capitalize', f('hello world', ['capitalize']) === 'Hello world');
check('title', f('hello world', ['title']) === 'Hello World');
check('camel', f('hello world test', ['camel']) === 'helloWorldTest');
check('pascal', f('hello world', ['pascal']) === 'HelloWorld');
check('snake', f('Hello World', ['snake']) === 'hello_world');
check('kebab', f('Hello World', ['kebab']) === 'hello-world');
check('uncamel', f('helloWorld', ['uncamel']) === 'hello world');

// string
check('trim', f('  hi  ', ['trim']) === 'hi');
check('replace', f('a-b-c', ['replace:"-":"_"']) === 'a_b_c');
check('truncate w/ default ellipsis', f('abcdefgh', ['truncate:3']) === 'abc...');
check('truncate custom suffix', f('abcdefgh', ['truncate:3:"…"']) === 'abc…');
check('slice', f('abcdef', ['slice:1:3']) === 'bc');
check('split -> array len', Array.isArray(f('a,b,c', ['split:","'])) && f('a,b,c', ['split:","']).length === 3);
check('default when empty', f('', ['default:"none"']) === 'none');
check('default keeps value', f('x', ['default:"none"']) === 'x');
check('safe_name strips illegal', f('a/b:c*?d', ['safe_name']) === 'a b c d');
check('strip_md', f('# Title **bold** [l](u)', ['strip_md']).indexOf('**') < 0);
check('strip_tags', f('<b>hi</b>', ['strip_tags']) === 'hi');
check('length string', f('abcd', ['length']) === 4);

// number
check('round', f('3.14159', ['round:2']) === '3.14');
check('number_format', f('1234567', ['number_format']) === '1,234,567');

// date
check('date YMD', f('2026-06-09T10:20:30Z', ['date:"YYYY/MM/DD"']) === '2026/06/09' || /2026\/06\/0[89]/.test(f('2026-06-09T10:20:30Z', ['date:"YYYY/MM/DD"'])));
check('date month name', /June|May|July/.test(f('2026-06-09', ['date:"MMMM"'])));
check('date_modify +1 day', f('2026-06-09', ['date_modify:"+1 day"']) === '2026-06-10');

// array / list
check('join', f(['a', 'b', 'c'], ['join:", "']) === 'a, b, c');
check('first', f(['x', 'y'], ['first']) === 'x');
check('last', f(['x', 'y'], ['last']) === 'y');
check('nth', f(['x', 'y', 'z'], ['nth:1']) === 'y');
check('list bullets', f(['a', 'b'], ['list']) === '- a\n- b');
check('list numbered', f(['a', 'b'], ['list:numbered']) === '1. a\n2. b');
check('list task', f(['a'], ['list:task']) === '- [ ] a');
check('map template', JSON.stringify(f(['a', 'b'], ['map:"- ${value}"'])) === JSON.stringify(['- a', '- b']));
check('split|map|join chain', f('a,b', ['split:","', 'map:"[[${value}]]"', 'join:", "']) === '[[a]], [[b]]');

// markdown wrappers
check('blockquote', f('line1\nline2', ['blockquote']) === '> line1\n> line2');
check('callout', f('body', ['callout:warning:Heads up']) === '> [!warning] Heads up\n> body');
check('wikilink string', f('Note', ['wikilink']) === '[[Note]]');
check('wikilink alias', f('Note', ['wikilink:Alias']) === '[[Note|Alias]]');
check('link', f('https://x.com', ['link:"site"']) === '[site](https://x.com)');

// data
check('stringify object', f({ a: 1 }, ['stringify']).indexOf('"a": 1') >= 0);

// pipe splitting respects quotes
const sp = splitPipes('title | replace:"|":"-" | upper');
check('splitPipes keeps quoted pipe', sp.variable === 'title' && sp.filters.length === 2);

// unknown filter passes through
check('unknown filter passthrough', f('x', ['nope']) === 'x');

console.log(`\nResult: ${pass} passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);

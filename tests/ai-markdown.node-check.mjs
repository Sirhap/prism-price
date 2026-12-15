import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/ai-markdown.js', import.meta.url), 'utf8');
const origin = 'https://parity.example';

// Minimal plain DOM: no HTML parser, network or event handlers.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.classList = new Set();
    this.attrs = {};
  }
  get textContent() { return this.children.map(child => child.textContent ?? child).join(''); }
  set textContent(value) { this.children = [value]; }
  append(value) { this.children.push(value); }
  appendChild(el) { this.children.push(el); }
  replaceChildren(el) { this.children = el.tag === '#fragment' ? el.children : [el]; }
  setAttribute(key, value) { this.attrs[key] = value; }
  all(tag) {
    return this.children.flatMap(el => {
      if (!(el instanceof Element)) return [];
      return [...(!tag || el.tag === tag ? [el] : []), ...el.all(tag)];
    });
  }
}

function render(markdown, container = new Element('div')) {
  const ctx = vm.createContext({
    window: { location: { origin } }, URL, markdown, container,
    document: {
      createElement: tag => new Element(tag),
      createDocumentFragment: () => new Element('#fragment'),
    },
  });
  vm.runInContext(source, ctx);
  vm.runInContext('window.PrismMarkdown.render(container, markdown)', ctx, { timeout: 2000 });
  return container;
}

test('后台示例：中文加粗、行内代码、列表、缩进表格和后续问法', () => {
  const answer = render([
    '- **对接码 ≠ 店铺数**：天地一家大Ai盟同时有 `sheras` 和 `SHERAS`。',
    '- 头部店铺示例（按在售商品数排序）：',
    '  | 店铺 | 对接码 | 在售商品数 |',
    '  |---|---|---|',
    '  | 各类低价对接汇总 | DJDJ | 3267 |',
    '  | 天地一家大Ai盟 | sheras / SHERAS | 1763 |',
    '',
    '如果需要进一步细分，我可以帮你：',
    '1. 按**卡网系统类型**统计；',
    '2. 只看**当前有在售商品**且有对接码的店铺数量；',
  ].join('\r\n'));
  assert.ok(answer.classList.has('ai-markdown'));
  assert.deepEqual(answer.all('strong').map(el => el.textContent), ['对接码 ≠ 店铺数', '卡网系统类型', '当前有在售商品']);
  assert.deepEqual(answer.all('code').map(el => el.textContent), ['sheras', 'SHERAS']);
  assert.equal(answer.all('ul')[0].all('li').length, 2);
  assert.equal(answer.all('ol')[0].all('li').length, 2);
  const wrapper = answer.all('div')[0];
  assert.equal(wrapper.className, 'ai-markdown-table');
  assert.equal(wrapper.tabIndex, 0);
  assert.equal(wrapper.attrs.role, 'region');
  assert.ok(wrapper.attrs['aria-label']);
  assert.deepEqual(wrapper.all('th').map(el => el.textContent), ['店铺', '对接码', '在售商品数']);
  assert.ok(wrapper.all('th').every(el => el.attrs.scope === 'col'));
  assert.equal(wrapper.all('tbody')[0].all('tr').length, 2);
  assert.deepEqual(wrapper.all('td').map(el => el.textContent), ['各类低价对接汇总', 'DJDJ', '3267', '天地一家大Ai盟', 'sheras / SHERAS', '1763']);
  assert.doesNotMatch(answer.textContent, /\*\*|`|\|---/);
});

test('表格支持对齐、转义竖线、代码中的竖线，以及无外边框的表头', () => {
  const answer = render('店铺 | 代码 | 价格\n:--- | :---: | ---:\nA\\|B | `x|y` | **123**\nC | `m\\|n` | 222');
  assert.deepEqual(answer.all('th').map(el => el.className), ['ai-md-left', 'ai-md-center', 'ai-md-right']);
  assert.deepEqual(answer.all('td').map(el => el.textContent), ['A|B', 'x|y', '123', 'C', 'm|n', '222']);
  assert.equal(answer.all('strong')[0].textContent, '123');
  const malformed = render('a | b\n---|---|---\n1 | 2');
  assert.equal(malformed.all('table').length, 0);
  assert.match(malformed.textContent, /---\|---\|---/);
});

test('标题、引用、嵌套列表、换行、分隔线和围栏代码按结构展示', () => {
  const answer = render([
    '## *结果*', '> **参考** `**原样**`', '> 下一行', '',
    '3. 报价', '   - ~~已失效~~', '   - __有效__', '4. 联系', '',
    '---', '```html', '<b>**不是粗体**</b>', '\ta_b_c', '```',
  ].join('\n'));
  assert.equal(answer.all('h2')[0].all('em')[0].textContent, '结果');
  assert.equal(answer.all('blockquote')[0].all('code')[0].textContent, '**原样**');
  assert.equal(answer.all('blockquote')[0].all('br').length, 1);
  assert.equal(answer.all('ol')[0].start, 3);
  assert.equal(answer.all('ol')[0].all('ul')[0].all('li').length, 2);
  assert.equal(answer.all('del')[0].textContent, '已失效');
  assert.equal(answer.all('hr').length, 1);
  assert.equal(answer.all('pre')[0].tabIndex, 0);
  assert.equal(answer.all('pre')[0].all('code')[0].textContent, '<b>**不是粗体**</b>\n\ta_b_c');
  assert.deepEqual(answer.all('strong').map(el => el.textContent), ['参考', '有效']);
});

test('只允许明确的 HTTP(S) 或站内路径；HTML、图片和危险地址不生成可执行节点', () => {
  const answer = render([
    '[站内](/tools?q=ai&lang=en) [外站](https://docs.example/zh) [http](http://docs.example/)',
    '<script>alert(1)</script><svg onload="alert()"><iframe srcdoc="..."></iframe><img src=x>',
    '![追踪](https://spy.example/pixel) [a](javascript:bad) [b](JaVaScRiPt:bad)',
    '[c](data:text/html,html) [d](//bad.example) [e](/\\bad.example) [f](vbscript:bad)',
    '[g](javascript&#58;bad) [h](https://trusted.example@bad.example) [i](https:///bad.example)',
    '[j](java\tscript:bad) [k](java\u0001script:bad) [l](file:///tmp/name) \\[m](https://escaped.example)',
    '`[n](https://code.example)` [正常\\]标签](/shops)',
  ].join('\n'));
  const links = answer.all('a');
  assert.deepEqual(links.map(el => el.href), [origin + '/tools?q=ai&lang=en', 'https://docs.example/zh', 'http://docs.example/', origin + '/shops']);
  assert.equal(links.at(-1).textContent, '正常]标签');
  assert.ok(links.every(el => el.target === '_blank' && el.rel.includes('noopener noreferrer')));
  assert.ok(answer.all().every(el => ['p', 'br', 'a', 'code'].includes(el.tag)));
  assert.match(answer.textContent, /<script>alert\(1\)<\/script>/);
  assert.match(answer.textContent, /追踪/);
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});

test('不完整或过长的答案可读，更新时只保留新内容，极端输入退回完整纯文本', () => {
  const container = render('**未完\n```js\nconst a = 1;');
  assert.match(container.textContent, /\*\*未完/);
  assert.equal(container.all('pre')[0].textContent, 'const a = 1;');
  render('**新回答**', container);
  assert.equal(container.textContent, '新回答');
  assert.equal(container.all('pre').length, 0);
  assert.equal(render('第一行\n' + 'a'.repeat(9000)).textContent, '第一行' + 'a'.repeat(9000));
  for (const raw of ['x'.repeat(66000), '- **x**\n'.repeat(2300), '\\*'.repeat(7000).match(/.{1,2000}/g).join('\n')]) {
    const el = render(raw);
    assert.equal(el.all('pre').length, 1);
    assert.equal(el.textContent, raw);
  }
  assert.equal(render('['.repeat(8000)).textContent.length, 8000);
  assert.match(render('>'.repeat(10000) + '保留').textContent, /保留/);
});

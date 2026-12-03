import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { build } from 'esbuild';

const source = readFileSync(new URL('../public/ai-assistant.js', import.meta.url), 'utf8');

function extractSlice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `Cannot find slice ${startMarker} -> ${endMarker}`);
  return source.slice(start, end);
}

async function importTsModule(relativePath) {
  const result = await build({
    entryPoints: [new URL(relativePath, import.meta.url).pathname],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node22',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('toPageUrl 为 /api/shops 自动补充 mode=shop 并保留筛选条件', () => {
  const code = extractSlice('function toPageUrl(', '/** 在气泡内直接渲染真实报价卡片');
  const links = [];
  const ctx = vm.createContext({
    URL,
    location: { origin: 'https://parity.sirhao.top' },
    safeInternalUrl: (raw) => (typeof raw === 'string' && raw.startsWith('/') ? raw : null),
    t: (zh) => zh,
    document: {
      createElement: () => ({
        className: '',
        href: '',
        textContent: '',
      }),
    },
  });
  vm.runInContext(code, ctx);

  assert.equal(
    ctx.toPageUrl('/api/shops?hasIntegrationCode=1&systemType=ldxp&page=1&pageSize=6'),
    '/?hasIntegrationCode=1&systemType=ldxp&mode=shop',
  );
  assert.equal(
    ctx.toPageUrl('/api/products?group=Claude&hideRecentOutOfStock=1&page=1&pageSize=6'),
    '/?group=Claude&hideRecentOutOfStock=1',
  );

  const bubble = { appendChild: (el) => links.push(el) };
  ctx.addActionLink(bubble, '/api/shops?hasIntegrationCode=1&page=1&pageSize=6');
  assert.equal(links.length, 1);
  assert.equal(links[0].href, '/?hasIntegrationCode=1&mode=shop');
  assert.equal(links[0].textContent, '查看匹配店铺 →');
});

test('英文模式下点击快捷建议应发送英文问题，且卡片按 total 控制全部结果链接', () => {
  const code = extractSlice('function renderSuggestions(', 'function renderPayload(');
  const clicked = [];
  const appended = [];
  const makeNode = () => ({
    type: '',
    className: '',
    textContent: '',
    href: '',
    children: [],
    listeners: {},
    replaceChildren() { this.children = []; },
    appendChild(child) { this.children.push(child); },
    addEventListener(evt, fn) { this.listeners[evt] = fn; },
  });
  const suggestionsEl = makeNode();
  const ctx = vm.createContext({
    suggestions: suggestionsEl,
    t: (_zh, en) => en,
    sendQuestion: (q) => clicked.push(q),
    buildProductCard: (item) => ({ item }),
    addActionLink: (_b, url, total) => appended.push({ url, total }),
    scrollToBottom: () => {},
    document: { createElement: () => makeNode() },
  });
  vm.runInContext(code, ctx);

  ctx.renderSuggestions([{ zh: '怎么开店', en: 'How to open a store' }]);
  assert.equal(suggestionsEl.children.length, 1);
  assert.equal(suggestionsEl.children[0].textContent, 'How to open a store');
  suggestionsEl.children[0].listeners.click();
  assert.deepEqual(clicked, ['How to open a store']);

  const bubble1 = makeNode();
  ctx.renderItemCards(bubble1, [{ name: 'A' }, { name: 'B' }], '/api/products?group=Claude', 2);
  assert.equal(appended.length, 0);

  const bubble2 = makeNode();
  ctx.renderItemCards(bubble2, [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }], '/api/products?group=Claude', 12);
  assert.deepEqual(appended, [{ url: '/api/products?group=Claude', total: 12 }]);
});

test('规则分类与知识库召回对齐新分类、商品类型和英文关键词', async () => {
  const { classifyIntent } = await importTsModule('../src/ai/intent.ts');
  const { matchKnowledge } = await importTsModule('../src/ai/knowledge.ts');

  const kimi = classifyIntent('便宜的 Kimi 月付');
  assert.equal(kimi.intent, 'compare');
  assert.equal(kimi.filters.group, 'Kimi');
  assert.equal(kimi.filters.duration, 'month');
  assert.equal(kimi.filters.sort, 'price-asc');

  const ready = classifyIntent('ChatGPT 成品号');
  assert.equal(ready.filters.group, 'ChatGPT');
  assert.equal(ready.filters.type, 'ready');

  const pro50 = classifyIntent('ChatGPT pro50 套餐');
  assert.equal(pro50.filters.plan, 'all');

  const fallback = classifyIntent('便宜的 Notion');
  assert.equal(fallback.intent, 'compare');
  assert.equal(fallback.filters.q, 'notion');

  assert.equal(matchKnowledge('How to open a store')[0]?.id, 'open-store');
  assert.equal(matchKnowledge('为什么触发人机验证')[0]?.id, 'verification');
  assert.equal(matchKnowledge('完全无关的问题').length, 0);
});

test('LLM 客户端支持 max_completion_tokens 自动重试与工具不支持识别', async () => {
  const { callChatModelWithToolsOutcome } = await importTsModule('../src/ai/llm.ts');
  const originalFetch = globalThis.fetch;
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    const config = { baseUrl: 'https://llm.example/v1', apiKey: 'sk-test', model: 'reasoning-m' };

    let attempt = 0;
    globalThis.fetch = async (_url, init) => {
      attempt += 1;
      const body = JSON.parse(String(init.body));
      if (attempt === 1) {
        assert.ok(body.max_tokens > 0);
        return Response.json({ error: { message: 'Use max_completion_tokens instead' } }, { status: 400 });
      }
      assert.equal(body.max_tokens, undefined);
      assert.ok(body.max_completion_tokens > 0);
      return Response.json({
        choices: [{ message: { content: null, tool_calls: [{ type: 'function', function: { name: 'get_site_guide', arguments: { topic: '开店' } } }] } }],
      });
    };

    const okOutcome = await callChatModelWithToolsOutcome({}, [{ role: 'user', content: '怎么开店' }], [], 2000, 5000, config);
    assert.equal(okOutcome.ok, true);
    assert.equal(attempt, 2);
    assert.match(okOutcome.result.toolCalls[0].id, /^call_[a-f0-9-]+_0$/);

    globalThis.fetch = async () => Response.json({ error: { message: 'tools are not supported by this model' } }, { status: 400 });
    const unsupported = await callChatModelWithToolsOutcome(
      {},
      [{ role: 'user', content: 'hi' }],
      [{ type: 'function', function: { name: 'get_site_guide', description: 'guide', parameters: {} } }],
      2000,
      5000,
      config,
    );
    assert.deepEqual(unsupported, { ok: false, reason: 'unsupported_tools' });
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = origWarn;
  }
});

test('Agent 达到 3 轮工具上限后会无工具汇总并保留去重来源', async () => {
  const { runAgentWithOutcome } = await importTsModule('../src/ai/agent.ts');
  const originalFetch = globalThis.fetch;
  const config = { baseUrl: 'https://llm.example/v1', apiKey: 'sk-test', model: 'chat-m' };

  try {
    let calls = 0;
    const seenBodies = [];
    globalThis.fetch = async (_url, init) => {
      calls += 1;
      const body = JSON.parse(String(init.body));
      seenBodies.push(body);
      if (calls <= 3) {
        return Response.json({
          choices: [{
            message: {
              content: null,
              tool_calls: [{
                id: `c_${calls}`,
                type: 'function',
                function: { name: 'get_site_guide', arguments: JSON.stringify({ topic: '开店' }) },
              }],
            },
          }],
        });
      }
      assert.equal(body.tools, undefined);
      return Response.json({
        choices: [{ message: { content: '开店前可在对接码目录复制货源识别码。' } }],
      });
    };

    const outcome = await runAgentWithOutcome({}, '怎么开店', config);
    assert.equal(calls, 4);
    assert.ok(seenBodies[0].tools.some((t) => t.function.name === 'search_products'));
    const searchProductsTool = seenBodies[0].tools.find((t) => t.function.name === 'search_products');
    assert.ok(searchProductsTool.function.parameters.properties.group.enum.includes('Kimi'));
    assert.ok(searchProductsTool.function.parameters.properties.type.enum.includes('ready'));
    assert.equal(outcome.result?.message, '开店前可在对接码目录复制货源识别码。');
    assert.equal(outcome.result?.sources?.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('POST /api/ai 隔离规则/模型缓存，模型异常降级不缓存，且命中缓存不扣限流', async () => {
  const { handleAiRequest } = await importTsModule('../src/routes/ai.ts');
  const originalFetch = globalThis.fetch;
  const origWarn = console.warn;
  console.warn = () => {};

  const cache = new Map();
  const rate = new Map();
  let llmRow = { ai_api_base: null, ai_api_key: null, ai_model: null };

  const fakeDb = {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) { args = values; return stmt; },
        async first() {
          if (sql.includes('FROM admin_settings')) return { ...llmRow };
          if (sql.includes('FROM ai_cache')) {
            const entry = cache.get(args[0]);
            return entry && entry.expires_at > args[1] ? { response_json: entry.response_json } : null;
          }
          if (sql.includes('INTO ai_rate_limit')) {
            const hits = (rate.get(args[0]) || 0) + 1;
            rate.set(args[0], hits);
            return { hits };
          }
          return null;
        },
        async run() {
          if (sql.includes('INTO ai_cache')) {
            cache.set(args[0], { intent: args[1], response_json: args[2], created_at: args[3], expires_at: args[4] });
          }
          return { success: true };
        },
      };
      return stmt;
    },
  };

  const ask = (question) => handleAiRequest(new Request('https://parity.sirhao.top/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
    body: JSON.stringify({ question }),
  }), { DB: fakeDb });

  try {
    // 1. 规则模式命中并写入缓存；重复请求不额外消耗限流计数
    const r1 = await (await ask('今天天气怎么样')).json();
    assert.equal(r1.meta.source, 'rule');
    assert.equal(r1.meta.cached, false);
    const hitsAfterFirst = rate.get([...rate.keys()][0]);
    const r2 = await (await ask('今天天气怎么样')).json();
    assert.equal(r2.meta.cached, true);
    assert.equal(rate.get([...rate.keys()][0]), hitsAfterFirst);

    // 2. 启用模型但接口故障时降级为规则，且不写入缓存
    llmRow = { ai_api_base: 'https://llm.example/v1', ai_api_key: 'sk-test', ai_model: 'chat-m' };
    let fail = true;
    globalThis.fetch = async () => {
      if (fail) return new Response('upstream error', { status: 502 });
      return Response.json({ choices: [{ message: { content: '我主要是棱镜比价检索助手，你可以问我商品比价或开店指南。' } }] });
    };

    const r3 = await (await ask('今天天气怎么样')).json();
    assert.equal(r3.meta.source, 'rule');
    assert.equal(r3.meta.cached, false);

    // 3. 上游恢复后，之前故障降级的问题可立即成功走模型，不会被旧降级或旧规则缓存锁死
    fail = false;
    const r4 = await (await ask('今天天气怎么样')).json();
    assert.equal(r4.meta.source, 'model');
    assert.equal(r4.meta.cached, false);
    assert.match(r4.message, /棱镜比价/);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = origWarn;
  }
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const toPlain = (value) => JSON.parse(JSON.stringify(value));

const ENABLED_SETTINGS = {
  enabled: true,
  endpoint: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  apiKey: "sk-test",
};

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof payload === "string" ? payload : JSON.stringify(payload);
    },
  };
}

function loadBackground({
  settings,
  cache,
  fetchImpl,
  permissions = {},
  extraStorage = {},
  sidePanelOpen = () => Promise.resolve(),
} = {}) {
  const data = { ...extraStorage };
  if (settings !== undefined) data.llmSettings = settings;
  if (cache !== undefined) data.llmCache = cache;
  const fetchCalls = [];
  const sidePanelState = { behavior: null, openCalls: [] };
  const tabsCreated = [];
  let messageListener = null;
  let optionsOpened = 0;

  const chrome = {
    storage: {
      local: {
        get(keys, callback) {
          const result = {};
          for (const key of keys) {
            if (key in data) result[key] = data[key];
          }
          callback(result);
        },
        set(items, callback) {
          for (const [key, value] of Object.entries(items)) data[key] = value;
          if (typeof callback === "function") callback();
        },
      },
      onChanged: { addListener() {} },
    },
    permissions: {
      contains(query, callback) {
        const origin = query.origins[0];
        callback(permissions[origin] !== false);
      },
    },
    sidePanel: {
      setPanelBehavior(behavior) {
        sidePanelState.behavior = behavior;
        return Promise.resolve();
      },
      open(options) {
        sidePanelState.openCalls.push(options);
        return sidePanelOpen(options);
      },
    },
    tabs: {
      create(options) {
        tabsCreated.push(options);
      },
    },
    runtime: {
      onMessage: {
        addListener(listener) {
          messageListener = listener;
        },
      },
      openOptionsPage() {
        optionsOpened++;
      },
      getURL(path) {
        return `chrome-extension://test-extension/${path}`;
      },
    },
  };

  const context = vm.createContext({
    chrome,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
    fetch: async (url, init) => {
      fetchCalls.push({ url, init, body: init && init.body ? JSON.parse(init.body) : null });
      if (typeof fetchImpl === "function") return fetchImpl(url, init);
      throw new Error("unexpected fetch");
    },
  });
  context.importScripts = (...names) => {
    for (const name of names) {
      const filePath = path.join(root, "src/js", name);
      vm.runInContext(fs.readFileSync(filePath, "utf8"), context, { filename: filePath });
    }
  };
  const filePath = path.join(root, "src/js/background.js");
  vm.runInContext(fs.readFileSync(filePath, "utf8"), context, { filename: filePath });

  function send(message, sender = {}) {
    return new Promise((resolve) => {
      messageListener(message, sender, resolve);
    });
  }

  return {
    send,
    chrome,
    fetchCalls,
    data,
    sidePanelState,
    tabsCreated,
    getOptionsOpened: () => optionsOpened,
  };
}

for (const readme of [false, true]) {
  const key = readme ? "llmReadmeCache" : "llmCache";
  test(`${key} 并发翻译后两条结果均能命中缓存`, async () => {
    const env = loadBackground({
      settings: ENABLED_SETTINGS,
      fetchImpl: async () => {
        const content = JSON.stringify(readme ? { translations: { 0: "部署" } } : { translated: "部署" });
        return jsonResponse(200, { choices: [{ message: { content } }] });
      },
    });
    const translate = (text) => env.send(readme
      ? { type: "githubcn:readme-translate", blocks: [{ id: "0", text }] }
      : { type: "githubcn:llm-suggest", text });
    const texts = ["View deployments", "Deploy"];
    const results = await Promise.all(texts.map(translate));
    assert.ok(results.every((result) => result.ok));
    assert.equal(Object.keys(env.data[key]).length, 2);
    await Promise.all(texts.map(translate));
    assert.equal(env.fetchCalls.length, 2);
  });
}

test("清除两类缓存后，在途请求仍返回译文但不会重新写入", async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const env = loadBackground({
    settings: ENABLED_SETTINGS,
    cache: { old: { value: "旧词条" } },
    extraStorage: { llmReadmeCache: { old: { value: "旧正文" } } },
    fetchImpl: () => pending,
  });
  const message = { type: "githubcn:llm-suggest", text: "Deploy" };
  const request = env.send(message);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(env.fetchCalls.length, 1);
  const result = await env.send({ type: "githubcn:clear-cache" });
  finish(jsonResponse(200, { choices: [{ message: { content: '{"translated":"部署"}' } }] }));
  assert.equal(result.ok, true);
  assert.equal((await request).translation, "部署");
  assert.deepEqual(toPlain(env.data.llmCache), {});
  assert.deepEqual(toPlain(env.data.llmReadmeCache), {});
  assert.equal((await env.send(message)).cached, false);
  assert.equal((await env.send(message)).cached, true);
});

test("缓存写入失败不丢失译文，清理失败可见，后续写入能恢复", async () => {
  const env = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: () => jsonResponse(200, { choices: [{ message: { content: '{"translated":"部署"}' } }] }),
  });
  const local = env.chrome.storage.local;
  const originalSet = local.set;
  local.set = (_, callback) => {
    env.chrome.runtime.lastError = { message: "quota" };
    callback();
    delete env.chrome.runtime.lastError;
  };
  const message = { type: "githubcn:llm-suggest", text: "Deploy" };
  assert.equal((await env.send(message)).translation, "部署");
  const result = await env.send({ type: "githubcn:clear-cache" });
  assert.deepEqual(toPlain(result), { ok: false, error: "quota" });
  local.set = originalSet;
  assert.equal((await env.send(message)).cached, false);
  assert.equal((await env.send(message)).cached, true);
});

test("未启用或配置不完整时不发请求", async () => {
  const disabled = loadBackground({ settings: { ...ENABLED_SETTINGS, enabled: false } });
  const r1 = await disabled.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.equal(toPlain(r1).ok, false);
  assert.match(r1.error, /尚未启用/);
  assert.equal(disabled.fetchCalls.length, 0);

  const incomplete = loadBackground({ settings: { enabled: true, endpoint: "", model: "m", apiKey: "" } });
  const r2 = await incomplete.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /设置不完整/);
  assert.equal(incomplete.fetchCalls.length, 0);

  const empty = await disabled.send({ type: "githubcn:llm-suggest", text: "   " });
  assert.equal(empty.ok, false);
  assert.match(empty.error, /原文为空/);
});

test("LLM 建议：请求成功、结果校验并写入缓存，第二次命中缓存不再请求", async () => {
  const env = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async () =>
      jsonResponse(200, {
        choices: [{ message: { content: '```json\n{"translated": "部署"}\n```' } }],
      }),
  });

  const first = await env.send({ type: "githubcn:llm-suggest", text: "  View deployments " });
  assert.deepEqual(toPlain(first), { ok: true, translation: "部署", cached: false });
  assert.equal(env.fetchCalls.length, 1);
  const call = env.fetchCalls[0];
  assert.equal(call.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.Authorization, "Bearer sk-test");
  assert.equal(call.body.model, "gpt-4o-mini");
  assert.equal(call.body.messages[1].content, "View deployments");
  const cacheKeys = Object.keys(env.data.llmCache);
  assert.equal(cacheKeys.length, 1);
  assert.equal(env.data.llmCache[cacheKeys[0]].value, "部署");

  // 第二次同文本：命中缓存
  const second = await env.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.deepEqual(toPlain(second), { ok: true, translation: "部署", cached: true });
  assert.equal(env.fetchCalls.length, 1);
});

test("LLM 建议：API Key 留空时不发送 Authorization（本地模型）", async () => {
  const env = loadBackground({
    settings: { enabled: true, endpoint: "http://localhost:11434/v1", model: "qwen2.5", apiKey: "" },
    fetchImpl: async () => jsonResponse(200, { choices: [{ message: { content: '{"translated":"部署"}' } }] }),
  });
  const result = await env.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.equal(result.ok, true);
  assert.equal(env.fetchCalls[0].url, "http://localhost:11434/v1/chat/completions");
  assert.equal("Authorization" in env.fetchCalls[0].init.headers, false);
});

test("LLM 建议：自定义请求头随请求发送（如 Azure api-key / OpenRouter 额外头）", async () => {
  const env = loadBackground({
    settings: {
      enabled: true,
      endpoint: "https://example.openai.azure.com/openai/v1",
      model: "gpt-4o-mini",
      apiKey: "",
      headers: "api-key: azure-secret\nX-Title: GithubCN\nHTTP-Referer: https://github.com",
    },
    fetchImpl: async () => jsonResponse(200, { choices: [{ message: { content: '{"translated":"部署"}' } }] }),
  });
  const result = await env.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.equal(result.ok, true);
  const sent = env.fetchCalls[0];
  assert.equal(sent.init.headers["api-key"], "azure-secret");
  assert.equal(sent.init.headers["X-Title"], "GithubCN");
  assert.equal(sent.init.headers["HTTP-Referer"], "https://github.com");
  assert.equal(sent.init.headers["Content-Type"], "application/json");
  assert.equal("Authorization" in sent.init.headers, false);
});

test("LLM 建议：持久化的自定义请求头不合法时返回明确错误且不发请求", async () => {
  const env = loadBackground({
    settings: { ...ENABLED_SETTINGS, headers: "BrokenHeader" },
    fetchImpl: async () => {
      throw new Error("should not fetch");
    },
  });
  const result = await env.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.equal(result.ok, false);
  assert.match(result.error, /自定义请求头第 1 行/);
  assert.equal(env.fetchCalls.length, 0);
});

test("LLM 建议：未授权接口域名时给出明确提示且不发请求", async () => {
  const env = loadBackground({
    settings: ENABLED_SETTINGS,
    permissions: { "https://api.openai.com/*": false },
    fetchImpl: async () => {
      throw new Error("should not fetch");
    },
  });
  const result = await env.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.equal(result.ok, false);
  assert.match(result.error, /尚未授权/);
  assert.equal(env.fetchCalls.length, 0);
});

test("LLM 建议：处理供应商错误、非 JSON 响应与网络异常", async () => {
  const auth = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async () => jsonResponse(401, { error: { message: "Invalid API key" } }),
  });
  const r1 = await auth.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /API Key 无效或没有权限（401）.*Invalid API key/);
  assert.equal("llmCache" in auth.data, false);

  const broken = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async () => jsonResponse(200, "<html>not json</html>"),
  });
  const r2 = await broken.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /无法解析/);

  const offline = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  const r3 = await offline.send({ type: "githubcn:llm-suggest", text: "View deployments" });
  assert.equal(r3.ok, false);
  assert.match(r3.error, /无法连接 LLM 接口：network down/);
});

test("LLM 建议：拒绝非中文、与原文相同、专有名词与格式错误的返回", async () => {
  const cases = [
    ['{"translated":"View deployments"}', /与原文相同/],
    ['{"translated":"Some English explanation"}', /不是中文译文/],
    ["Here is the translation: 部署", /不是有效 JSON/],
    ['{"foo":"bar"}', /缺少 translated/],
    ['{"translated":null}', /专有名词或无需翻译/],
    ["", /空内容/],
  ];
  for (const [content, pattern] of cases) {
    const env = loadBackground({
      settings: ENABLED_SETTINGS,
      fetchImpl: async () => jsonResponse(200, { choices: [{ message: { content } }] }),
    });
    const result = await env.send({ type: "githubcn:llm-suggest", text: "View deployments" });
    assert.equal(result.ok, false, `content=${content}`);
    assert.match(result.error, pattern);
    assert.equal("llmCache" in env.data, false, `cache should stay empty for ${content}`);
  }
});

test("LLM 测试连接与打开选项页消息", async () => {
  const env = loadBackground({
    settings: ENABLED_SETTINGS,
    cache: {},
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.messages[1].content, "Issues");
      return jsonResponse(200, { choices: [{ message: { content: '{"translated":"问题"}' } }] });
    },
  });

  const testResult = await env.send({ type: "githubcn:llm-test" });
  assert.deepEqual(toPlain(testResult), { ok: true, translation: "问题" });
  assert.equal(env.fetchCalls.length, 1);
  // 测试连接不写入建议缓存
  assert.deepEqual(toPlain(env.data.llmCache), {});

  await env.send({ type: "githubcn:open-options" });
  assert.equal(env.getOptionsOpened(), 1);

  const disabled = loadBackground({ settings: { ...ENABLED_SETTINGS, enabled: false } });
  const disabledResult = await disabled.send({ type: "githubcn:llm-test" });
  assert.equal(disabledResult.ok, false);
  assert.match(disabledResult.error, /请先勾选/);
});

test("README 翻译：按段落请求 LLM、校验占位符并写入独立缓存", async () => {
  const env = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      const payload = JSON.parse(body.messages[1].content);
      assert.equal(body.messages[0].content.includes("README"), true);
      const translations = {};
      for (const block of payload.blocks) {
        translations[block.id] = block.text === "Use ⟦0⟧ to install." ? "使用 ⟦0⟧ 安装。" : "普通段落。";
      }
      return jsonResponse(200, { choices: [{ message: { content: JSON.stringify({ translations }) } }] });
    },
  });

  const first = await env.send({
    type: "githubcn:readme-translate",
    blocks: [
      { id: "0", text: "Use ⟦0⟧ to install." },
      { id: "1", text: "Plain paragraph." },
    ],
  });
  assert.deepEqual(toPlain(first), {
    ok: true,
    translations: { "0": "使用 ⟦0⟧ 安装。", "1": "普通段落。" },
  });
  assert.equal(env.fetchCalls.length, 1);
  assert.equal(Object.keys(env.data.llmReadmeCache).length, 2);
  assert.equal("llmCache" in env.data, false, "README 缓存应与界面短文案缓存分开");

  // 第二次全部命中缓存，不再请求
  const second = await env.send({
    type: "githubcn:readme-translate",
    blocks: [
      { id: "0", text: "Use ⟦0⟧ to install." },
      { id: "1", text: "Plain paragraph." },
    ],
  });
  assert.equal(second.ok, true);
  assert.equal(second.translations["0"], "使用 ⟦0⟧ 安装。");
  assert.equal(env.fetchCalls.length, 1);

  // 新增段落只请求新增部分，旧段落走缓存
  const env2 = loadBackground({
    settings: ENABLED_SETTINGS,
    extraStorage: { llmReadmeCache: env.data.llmReadmeCache },
    fetchImpl: async (_url, init) => {
      const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
      assert.deepEqual(payload.blocks.map((b) => b.id), ["2"]);
      return jsonResponse(200, { choices: [{ message: { content: '{"translations":{"2":"新段落。"}}' } }] });
    },
  });
  const third = await env2.send({
    type: "githubcn:readme-translate",
    blocks: [
      { id: "0", text: "Use ⟦0⟧ to install." },
      { id: "2", text: "New paragraph." },
    ],
  });
  assert.equal(third.ok, true);
  assert.equal(third.translations["0"], "使用 ⟦0⟧ 安装。");
  assert.equal(third.translations["2"], "新段落。");
  assert.equal(env2.fetchCalls.length, 1);
});

test("README 翻译：拒绝未保留占位符的译文，不写入缓存", async () => {
  const env = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async () =>
      jsonResponse(200, { choices: [{ message: { content: '{"translations":{"0":"使用命令安装。"}}' } }] }),
  });
  const result = await env.send({
    type: "githubcn:readme-translate",
    blocks: [{ id: "0", text: "Use ⟦0⟧ command." }],
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /占位符/);
  assert.equal("llmReadmeCache" in env.data, false);
});

test("README 翻译：参数与配置校验", async () => {
  const disabled = loadBackground({ settings: { ...ENABLED_SETTINGS, enabled: false } });
  const r1 = await disabled.send({ type: "githubcn:readme-translate", blocks: [{ id: "0", text: "Hello" }] });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /尚未启用/);
  assert.equal(disabled.fetchCalls.length, 0);

  const enabled = loadBackground({ settings: ENABLED_SETTINGS });
  const r2 = await enabled.send({ type: "githubcn:readme-translate", blocks: [] });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /没有可翻译/);
  const r3 = await enabled.send({ type: "githubcn:readme-translate", blocks: [{ id: "0", text: "   " }] });
  assert.equal(r3.ok, false);
  assert.match(r3.error, /没有可翻译/);
  const r4 = await enabled.send({
    type: "githubcn:readme-translate",
    blocks: [{ id: "0", text: "x".repeat(4001) }],
  });
  assert.equal(r4.ok, false);
  assert.match(r4.error, /段落过长/);
});

test("内容翻译：支持取消进行中的请求，取消后不写入缓存", async () => {
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const env = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        markStarted();
        init.signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      }),
  });

  const pending = env.send({
    type: "githubcn:readme-translate",
    requestId: "req-cancel-1",
    blocks: [{ id: "0", text: "Use ⟦0⟧ command." }],
  });
  await started;
  const cancel = await env.send({ type: "githubcn:cancel", requestId: "req-cancel-1" });
  assert.equal(cancel.ok, true);

  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.canceled, true);
  assert.match(result.error, /已取消/);
  assert.equal("llmReadmeCache" in env.data, false);

  const unknown = await env.send({ type: "githubcn:cancel", requestId: "not-running" });
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /没有进行中的请求/);
});

test("内容翻译：不同卡片/页面共享同一段落缓存，只请求未命中的段落", async () => {
  const env = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async (_url, init) => {
      const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
      const translations = {};
      for (const block of payload.blocks) translations[block.id] = `译文：${block.text}`;
      return jsonResponse(200, { choices: [{ message: { content: JSON.stringify({ translations }) } }] });
    },
  });

  const first = await env.send({
    type: "githubcn:readme-translate",
    requestId: "card-a",
    blocks: [{ id: "0", text: "First card paragraph." }],
  });
  assert.equal(first.ok, true);
  assert.equal(first.translations["0"], "译文：First card paragraph.");
  assert.equal(env.fetchCalls.length, 1);

  // 另一个卡片/页面出现相同段落 + 一个新段落：相同段落走缓存，只请求新段落
  const second = await env.send({
    type: "githubcn:readme-translate",
    requestId: "card-b",
    blocks: [
      { id: "0", text: "First card paragraph." },
      { id: "1", text: "Second card paragraph." },
    ],
  });
  assert.equal(second.ok, true);
  assert.equal(second.translations["0"], "译文：First card paragraph.");
  assert.equal(second.translations["1"], "译文：Second card paragraph.");
  assert.equal(env.fetchCalls.length, 2);
  const secondPayload = JSON.parse(env.fetchCalls[1].body.messages[1].content);
  assert.deepEqual(secondPayload.blocks, [{ id: "1", text: "Second card paragraph." }]);
});

test("扩展图标点击配置为打开侧边栏；管理词库消息打开侧边栏并在失败时回退到标签页", async () => {
  const env = loadBackground({ settings: { ...ENABLED_SETTINGS, enabled: false } });
  assert.deepEqual(toPlain(env.sidePanelState.behavior), { openPanelOnActionClick: true });

  const opened = await env.send({ type: "githubcn:open-panel" }, { tab: { windowId: 7 } });
  assert.deepEqual(toPlain(opened), { ok: true });
  assert.deepEqual(toPlain(env.sidePanelState.openCalls), [{ windowId: 7 }]);
  assert.equal(env.tabsCreated.length, 0);

  // 缺少 windowId 时退化为新标签页打开 sidepanel.html
  const noTab = await env.send({ type: "githubcn:open-panel" }, {});
  assert.equal(noTab.ok, true);
  assert.equal(noTab.fallback, "tab");
  assert.equal(env.tabsCreated[0].url, "chrome-extension://test-extension/sidepanel.html");

  // sidePanel.open 被拒绝（如缺少用户手势）时同样回退到新标签页
  const failing = loadBackground({
    settings: { ...ENABLED_SETTINGS, enabled: false },
    sidePanelOpen: () => Promise.reject(new Error("sidePanel.open() may only be called in response to a user gesture")),
  });
  const fallback = await failing.send({ type: "githubcn:open-panel" }, { tab: { windowId: 9 } });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.fallback, "tab");
  assert.equal(failing.tabsCreated.length, 1);
  assert.equal(failing.tabsCreated[0].url, "chrome-extension://test-extension/sidepanel.html");
});

test("完整术语命中时直接返回本地建议，不访问模型", async () => {
  const env = loadBackground();
  const result = await env.send({ type: "githubcn:llm-suggest", text: "  secrets AND variables " });
  assert.deepEqual(toPlain(result), { ok: true, translation: "机密和变量", local: true, cached: false });
  assert.equal(env.fetchCalls.length, 0);
});

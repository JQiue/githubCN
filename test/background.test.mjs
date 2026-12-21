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

function loadBackground({ settings, cache, fetchImpl, permissions = {}, extraStorage = {} } = {}) {
  const data = { ...extraStorage };
  if (settings !== undefined) data.llmSettings = settings;
  if (cache !== undefined) data.llmCache = cache;
  const fetchCalls = [];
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
    runtime: {
      onMessage: {
        addListener(listener) {
          messageListener = listener;
        },
      },
      openOptionsPage() {
        optionsOpened++;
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

  function send(message) {
    return new Promise((resolve) => {
      const keptOpen = messageListener(message, {}, resolve);
      if (keptOpen !== true) {
        // 同步响应已通过 resolve 返回
      }
    });
  }

  return {
    send,
    fetchCalls,
    data,
    getOptionsOpened: () => optionsOpened,
  };
}

test("未启用或配置不完整时不发请求", async () => {
  const disabled = loadBackground({ settings: { ...ENABLED_SETTINGS, enabled: false } });
  const r1 = await disabled.send({ type: "githubcn:llm-suggest", text: "Deployments" });
  assert.equal(toPlain(r1).ok, false);
  assert.match(r1.error, /尚未启用/);
  assert.equal(disabled.fetchCalls.length, 0);

  const incomplete = loadBackground({ settings: { enabled: true, endpoint: "", model: "m", apiKey: "" } });
  const r2 = await incomplete.send({ type: "githubcn:llm-suggest", text: "Deployments" });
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

  const first = await env.send({ type: "githubcn:llm-suggest", text: "  Deployments " });
  assert.deepEqual(toPlain(first), { ok: true, translation: "部署", cached: false });
  assert.equal(env.fetchCalls.length, 1);
  const call = env.fetchCalls[0];
  assert.equal(call.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.Authorization, "Bearer sk-test");
  assert.equal(call.body.model, "gpt-4o-mini");
  assert.equal(call.body.messages[1].content, "Deployments");
  const cacheKeys = Object.keys(env.data.llmCache);
  assert.equal(cacheKeys.length, 1);
  assert.equal(env.data.llmCache[cacheKeys[0]].value, "部署");

  // 第二次同文本：命中缓存
  const second = await env.send({ type: "githubcn:llm-suggest", text: "Deployments" });
  assert.deepEqual(toPlain(second), { ok: true, translation: "部署", cached: true });
  assert.equal(env.fetchCalls.length, 1);
});

test("LLM 建议：API Key 留空时不发送 Authorization（本地模型）", async () => {
  const env = loadBackground({
    settings: { enabled: true, endpoint: "http://localhost:11434/v1", model: "qwen2.5", apiKey: "" },
    fetchImpl: async () => jsonResponse(200, { choices: [{ message: { content: '{"translated":"部署"}' } }] }),
  });
  const result = await env.send({ type: "githubcn:llm-suggest", text: "Deployments" });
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
  const result = await env.send({ type: "githubcn:llm-suggest", text: "Deployments" });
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
  const result = await env.send({ type: "githubcn:llm-suggest", text: "Deployments" });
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
  const result = await env.send({ type: "githubcn:llm-suggest", text: "Deployments" });
  assert.equal(result.ok, false);
  assert.match(result.error, /尚未授权/);
  assert.equal(env.fetchCalls.length, 0);
});

test("LLM 建议：处理供应商错误、非 JSON 响应与网络异常", async () => {
  const auth = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async () => jsonResponse(401, { error: { message: "Invalid API key" } }),
  });
  const r1 = await auth.send({ type: "githubcn:llm-suggest", text: "Deployments" });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /API Key 无效或没有权限（401）.*Invalid API key/);
  assert.equal("llmCache" in auth.data, false);

  const broken = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async () => jsonResponse(200, "<html>not json</html>"),
  });
  const r2 = await broken.send({ type: "githubcn:llm-suggest", text: "Deployments" });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /无法解析/);

  const offline = loadBackground({
    settings: ENABLED_SETTINGS,
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  const r3 = await offline.send({ type: "githubcn:llm-suggest", text: "Deployments" });
  assert.equal(r3.ok, false);
  assert.match(r3.error, /无法连接 LLM 接口：network down/);
});

test("LLM 建议：拒绝非中文、与原文相同、专有名词与格式错误的返回", async () => {
  const cases = [
    ['{"translated":"Deployments"}', /与原文相同/],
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
    const result = await env.send({ type: "githubcn:llm-suggest", text: "Deployments" });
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

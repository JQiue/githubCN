import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const toPlain = (value) => JSON.parse(JSON.stringify(value));

const context = vm.createContext({ URL });
for (const file of ["src/js/core.js", "src/js/llm.js"]) {
  const filePath = path.join(root, file);
  vm.runInContext(fs.readFileSync(filePath, "utf8"), context, { filename: filePath });
}
const llm = context.GithubCNLLM;

test("normalizeSettings 提供默认值并规范化字段", () => {
  assert.deepEqual(toPlain(llm.normalizeSettings(null)), toPlain(llm.DEFAULT_SETTINGS));
  assert.deepEqual(toPlain(llm.normalizeSettings({ enabled: 1, endpoint: " https://x.test/v1 ", model: " m ", apiKey: " k " })), {
    enabled: true,
    endpoint: "https://x.test/v1",
    model: "m",
    apiKey: "k",
  });
  // 显式清空 endpoint 不会被默认值覆盖
  assert.equal(llm.normalizeSettings({ endpoint: "" }).endpoint, "");
  assert.equal(llm.isLlmConfigured({ enabled: true, endpoint: "", model: "m" }), false);
  assert.equal(llm.isLlmConfigured({ enabled: false, endpoint: "https://x.test/v1", model: "m" }), false);
  assert.equal(llm.isLlmConfigured({ enabled: true, endpoint: "https://x.test/v1", model: "m" }), true);
});

test("resolveChatCompletionsUrl 支持基础地址与完整地址", () => {
  assert.equal(llm.resolveChatCompletionsUrl("https://api.openai.com/v1"), "https://api.openai.com/v1/chat/completions");
  assert.equal(llm.resolveChatCompletionsUrl("https://api.openai.com/v1/"), "https://api.openai.com/v1/chat/completions");
  assert.equal(
    llm.resolveChatCompletionsUrl("https://api.deepseek.com/chat/completions"),
    "https://api.deepseek.com/chat/completions"
  );
  assert.equal(llm.resolveChatCompletionsUrl("http://localhost:11434/v1"), "http://localhost:11434/v1/chat/completions");
  assert.throws(() => llm.resolveChatCompletionsUrl("ftp://example.com/v1"), /http/);
  assert.throws(() => llm.resolveChatCompletionsUrl("not a url"), /接口地址格式不正确/);
  assert.throws(() => llm.resolveChatCompletionsUrl(""), /接口地址格式不正确/);
});

test("getOriginPattern 生成不含端口的权限匹配模式", () => {
  assert.equal(llm.getOriginPattern("https://api.openai.com/v1"), "https://api.openai.com/*");
  assert.equal(llm.getOriginPattern("http://localhost:11434/v1"), "http://localhost/*");
  assert.equal(llm.getOriginPattern("https://api.deepseek.com/v1/chat/completions"), "https://api.deepseek.com/*");
  assert.throws(() => llm.getOriginPattern("file:///tmp/x"), /http/);
});

test("buildPromptMessages 包含文本、JSON 输出要求与术语表", () => {
  const messages = toPlain(llm.buildPromptMessages("Deployments", [["Issues", "问题"]]));
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, "system");
  assert.match(messages[0].content, /JSON/);
  assert.match(messages[0].content, /Issues=问题/);
  assert.deepEqual(messages[1], { role: "user", content: "Deployments" });

  const defaultMessages = llm.buildPromptMessages("Deployments");
  assert.match(defaultMessages[0].content, /Pull requests=拉取请求/);
});

test("buildChatRequest 构造请求头与请求体，API Key 可留空", () => {
  const request = llm.buildChatRequest(
    { enabled: true, endpoint: "https://api.openai.com/v1", model: "gpt-4o-mini", apiKey: "sk-test" },
    "Deployments"
  );
  assert.equal(request.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(request.headers.Authorization, "Bearer sk-test");
  assert.equal(request.headers["Content-Type"], "application/json");
  assert.equal(request.body.model, "gpt-4o-mini");
  assert.equal(request.body.stream, false);
  assert.equal(request.body.messages[1].content, "Deployments");

  const noKey = llm.buildChatRequest(
    { enabled: true, endpoint: "http://localhost:11434/v1", model: "qwen2.5", apiKey: "" },
    "Deployments"
  );
  assert.equal("Authorization" in noKey.headers, false);

  assert.throws(() => llm.buildChatRequest({ enabled: true, endpoint: "", model: "m" }, "x"), /接口地址/);
  assert.throws(() => llm.buildChatRequest({ enabled: true, endpoint: "https://x.test/v1", model: "" }, "x"), /模型/);
});

test("parseSuggestionContent 解析 JSON、代码块包裹与 null", () => {
  assert.deepEqual(toPlain(llm.parseSuggestionContent('{"translated":"部署"}')), { ok: true, translation: "部署" });
  assert.deepEqual(toPlain(llm.parseSuggestionContent('```json\n{"translated": " 部署 项目 "}\n```')), {
    ok: true,
    translation: "部署 项目",
  });
  assert.deepEqual(toPlain(llm.parseSuggestionContent('{"translated":null}')), { ok: true, translation: null });
  assert.equal(llm.parseSuggestionContent("").ok, false);
  assert.equal(llm.parseSuggestionContent("   ").ok, false);
  assert.equal(llm.parseSuggestionContent("not json").ok, false);
  assert.equal(llm.parseSuggestionContent('{"translation":"部署"}').ok, false);
  assert.equal(llm.parseSuggestionContent('{"translated":123}').ok, false);
  assert.equal(llm.parseSuggestionContent('{"translated":"   "}').ok, false);
  assert.equal(llm.parseSuggestionContent("[]").ok, false);
});

test("validateSuggestion 拒绝原文、空译文、非中文与超长译文", () => {
  assert.deepEqual(toPlain(llm.validateSuggestion("Deployments", "部署")), { ok: true, translation: "部署" });
  assert.equal(llm.validateSuggestion("Deployments", "Deployments").ok, false);
  assert.equal(llm.validateSuggestion("Deployments", "  ").ok, false);
  assert.equal(llm.validateSuggestion("Deployments", "This is an explanation in English").ok, false);
  assert.equal(llm.validateSuggestion("Deployments", "部".repeat(61)).ok, false);
  assert.equal(llm.validateSuggestion("A", "甲".repeat(60)).ok, true);
});

test("makeCacheKey 区分接口地址、模型与文本", () => {
  const base = { endpoint: "https://api.openai.com/v1", model: "gpt-4o-mini" };
  const key = llm.makeCacheKey(base, "  Deployments ");
  assert.equal(key, llm.makeCacheKey(base, "Deployments"));
  assert.notEqual(key, llm.makeCacheKey({ ...base, model: "other" }, "Deployments"));
  assert.notEqual(key, llm.makeCacheKey({ ...base, endpoint: "https://x.test/v1" }, "Deployments"));
  assert.notEqual(key, llm.makeCacheKey(base, "Issues"));
});

test("mergeCacheEntry 写入条目并淘汰最旧记录", () => {
  let cache = {};
  cache = llm.mergeCacheEntry(cache, "a", "甲", 100);
  cache = llm.mergeCacheEntry(cache, "b", "乙", 200);
  cache = llm.mergeCacheEntry(cache, "c", "丙", 300);
  assert.deepEqual(toPlain(cache), {
    a: { value: "甲", at: 100 },
    b: { value: "乙", at: 200 },
    c: { value: "丙", at: 300 },
  });

  cache = llm.mergeCacheEntry(cache, "d", "丁", 400, 3);
  assert.equal("a" in cache, false);
  assert.deepEqual(Object.keys(cache).sort(), ["b", "c", "d"]);

  // 非法缓存输入会被重置为对象
  assert.deepEqual(toPlain(llm.mergeCacheEntry(null, "x", "叉", 1)), { x: { value: "叉", at: 1 } });
  assert.deepEqual(toPlain(llm.mergeCacheEntry([], "x", "叉", 1)), { x: { value: "叉", at: 1 } });
});

test("extractProviderError 输出友好的中文错误信息", () => {
  assert.match(llm.extractProviderError(401, '{"error":{"message":"Incorrect API key"}}'), /API Key 无效或没有权限（401）.*Incorrect API key/);
  assert.match(llm.extractProviderError(403, ""), /API Key 无效或没有权限（403）/);
  assert.match(llm.extractProviderError(404, ""), /接口地址或模型不存在（404）/);
  assert.match(llm.extractProviderError(429, ""), /请求过于频繁或额度不足（429）/);
  assert.match(llm.extractProviderError(400, '{"error":"bad request"}'), /拒绝了请求（400）：bad request/);
  assert.match(llm.extractProviderError(503, "upstream unavailable"), /服务暂时不可用（503）/);
  assert.match(llm.extractProviderError(418, ""), /LLM 请求失败（418）/);
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const toPlain = (value) => JSON.parse(JSON.stringify(value));

const context = vm.createContext({ URL });
for (const file of ["src/js/core.js", "src/js/rich-text.js", "src/js/glossary.js", "src/js/llm.js"]) {
  const filePath = path.join(root, file);
  vm.runInContext(fs.readFileSync(filePath, "utf8"), context, { filename: filePath });
}
const llm = context.GithubCNLLM;

test("normalizeSettings 提供默认值并规范化字段", () => {
  assert.deepEqual(toPlain(llm.normalizeSettings(null)), toPlain(llm.DEFAULT_SETTINGS));
  assert.deepEqual(
    toPlain(llm.normalizeSettings({ enabled: 1, endpoint: " https://x.test/v1 ", model: " m ", apiKey: " k ", headers: " X-A: 1 \r\n\r\n X-B: 2 " })),
    {
      enabled: true,
      endpoint: "https://x.test/v1",
      model: "m",
      apiKey: "k",
      headers: "X-A: 1 \n\n X-B: 2",
    }
  );
  // 也兼容对象形式的请求头设置
  assert.equal(llm.normalizeSettings({ headers: { "X-A": "1", "X-B": 2 } }).headers, "X-A: 1\nX-B: 2");
  // 显式清空 endpoint 不会被默认值覆盖
  assert.equal(llm.normalizeSettings({ endpoint: "" }).endpoint, "");
  assert.equal(llm.isLlmConfigured({ enabled: true, endpoint: "", model: "m" }), false);
  assert.equal(llm.isLlmConfigured({ enabled: false, endpoint: "https://x.test/v1", model: "m" }), false);
  assert.equal(llm.isLlmConfigured({ enabled: true, endpoint: "https://x.test/v1", model: "m" }), true);
});

test("parseCustomHeaders 解析每行 Key: Value 并校验非法输入", () => {
  assert.deepEqual(toPlain(llm.parseCustomHeaders("")), { ok: true, headers: {} });
  assert.deepEqual(toPlain(llm.parseCustomHeaders("  \n\n")), { ok: true, headers: {} });
  assert.deepEqual(
    toPlain(
      llm.parseCustomHeaders(
        "X-Custom-Header: abc\napi-key: secret-123\nHTTP-Referer: https://example.com/a?b=c\nX-Empty-Line: value:with:colon"
      )
    ),
    {
      ok: true,
      headers: {
        "X-Custom-Header": "abc",
        "api-key": "secret-123",
        "HTTP-Referer": "https://example.com/a?b=c",
        "X-Empty-Line": "value:with:colon",
      },
    }
  );
  // 大小写不敏感去重，后者覆盖前者
  assert.deepEqual(toPlain(llm.parseCustomHeaders("X-Test: 1\nx-test: 2")), { ok: true, headers: { "x-test": "2" } });
  // 对象输入
  assert.deepEqual(toPlain(llm.parseCustomHeaders({ "X-A": "1" })), { ok: true, headers: { "X-A": "1" } });
  // 非法输入
  assert.match(llm.parseCustomHeaders("NoColonHere").error, /第 1 行格式应为 Key: Value/);
  assert.match(llm.parseCustomHeaders("X-Ok: 1\n: empty-name").error, /第 2 行格式/);
  assert.match(llm.parseCustomHeaders("Bad Header: x").error, /第 1 行的名称不合法/);
  assert.match(llm.parseCustomHeaders("X-Empty:").error, /第 1 行缺少值/);
  assert.match(llm.parseCustomHeaders("Host: evil.test").error, /不支持设置请求头 Host/);
  assert.match(llm.parseCustomHeaders("Cookie: a=b").error, /不支持设置请求头 Cookie/);
  assert.match(llm.parseCustomHeaders("X-Long: " + "a".repeat(2001)).error, /过长/);
  const many = Array.from({ length: 31 }, (_, i) => `X-H${i}: v`).join("\n");
  assert.match(llm.parseCustomHeaders(many).error, /最多 30 个/);
  assert.equal(llm.parseCustomHeaders(123).ok, false);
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
  assert.match(defaultMessages[0].content, /Deployments=部署/);
  assert.doesNotMatch(defaultMessages[0].content, /Pull requests=拉取请求/);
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

test("buildChatRequest 合并自定义请求头：覆盖同名默认头，未指定时保留默认值", () => {
  const request = llm.buildChatRequest(
    {
      enabled: true,
      endpoint: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      apiKey: "sk-default",
      headers: "X-Custom-Header: abc\napi-key: azure-secret\nAuthorization: Custom token\nHTTP-Referer: https://example.com",
    },
    "Deployments"
  );
  assert.equal(request.headers["Content-Type"], "application/json");
  assert.equal(request.headers["X-Custom-Header"], "abc");
  assert.equal(request.headers["api-key"], "azure-secret");
  assert.equal(request.headers["HTTP-Referer"], "https://example.com");
  // 自定义 Authorization 覆盖 API Key 生成的默认 Bearer
  assert.equal(request.headers.Authorization, "Custom token");
  const authorizationKeys = Object.keys(request.headers).filter((key) => key.toLowerCase() === "authorization");
  assert.equal(authorizationKeys.length, 1);

  // 自定义 content-type 时不再追加默认的 Content-Type
  const customContentType = llm.buildChatRequest(
    { enabled: true, endpoint: "https://x.test/v1", model: "m", apiKey: "", headers: "content-type: application/json; charset=utf-8" },
    "Deployments"
  );
  const contentTypeKeys = Object.keys(customContentType.headers).filter((key) => key.toLowerCase() === "content-type");
  assert.deepEqual(contentTypeKeys, ["content-type"]);
  assert.equal(customContentType.headers["content-type"], "application/json; charset=utf-8");

  // 只有自定义头、没有 API Key 时也不自动添加 Authorization
  const customOnly = llm.buildChatRequest(
    { enabled: true, endpoint: "https://x.test/v1", model: "m", apiKey: "", headers: "api-key: k" },
    "Deployments"
  );
  assert.equal("Authorization" in customOnly.headers, false);
  assert.equal(customOnly.headers["api-key"], "k");

  // 非法的自定义请求头会阻止请求构造
  assert.throws(
    () => llm.buildChatRequest({ enabled: true, endpoint: "https://x.test/v1", model: "m", headers: "InvalidHeaderLine" }, "x"),
    /自定义请求头第 1 行/
  );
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

test("README 翻译：提示词、请求构造、JSON 解析与占位符校验", () => {
  const blocks = [
    { id: "0", text: "Use ⟦0⟧ to install ⟦1⟧GitHubCN⟦/1⟧." },
    { id: "1", text: "Plain paragraph." },
  ];
  const messages = toPlain(llm.buildReadmePromptMessages(blocks));
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /README/);
  assert.match(messages[0].content, /⟦0⟧/);
  const payload = JSON.parse(messages[1].content);
  assert.deepEqual(payload.blocks, blocks);

  const request = llm.buildReadmeChatRequest(
    { enabled: true, endpoint: "https://api.openai.com/v1", model: "gpt-4o-mini", apiKey: "sk-test", headers: "X-Test: 1" },
    blocks
  );
  assert.equal(request.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(request.headers["X-Test"], "1");
  assert.equal(request.headers.Authorization, "Bearer sk-test");
  assert.equal(request.body.messages.length, 2);
  assert.equal(request.body.stream, false);

  assert.deepEqual(toPlain(llm.parseReadmeTranslations('{"translations":{"0":"使用 ⟦0⟧ 安装 ⟦1⟧GitHubCN⟦/1⟧。","1":"纯文本段落。"}}', blocks)), {
    ok: true,
    translations: { "0": "使用 ⟦0⟧ 安装 ⟦1⟧GitHubCN⟦/1⟧。", "1": "纯文本段落。" },
  });
  // 代码块包裹与部分返回
  assert.deepEqual(toPlain(llm.parseReadmeTranslations('```json\n{"translations":{"0":"译文"}}\n```', blocks)), {
    ok: true,
    translations: { "0": "译文" },
  });
  // 直接返回 id 映射也兼容
  assert.deepEqual(toPlain(llm.parseReadmeTranslations('{"1":"段落"}', blocks)), { ok: true, translations: { "1": "段落" } });
  assert.equal(llm.parseReadmeTranslations("not json", blocks).ok, false);
  assert.equal(llm.parseReadmeTranslations("[]", blocks).ok, false);
  assert.equal(llm.parseReadmeTranslations('{"translations":{}}', blocks).ok, false);
  assert.equal(llm.parseReadmeTranslations("", blocks).ok, false);

  assert.deepEqual(toPlain(llm.extractReadmeTokens("a ⟦1⟧ b ⟦0⟧ c ⟦/1⟧")), ["⟦/1⟧", "⟦0⟧", "⟦1⟧"]);
  assert.equal(llm.hasPreservedReadmeTokens("Use ⟦0⟧ and ⟦1⟧link⟦/1⟧", "使用 ⟦1⟧链接⟦/1⟧ 和 ⟦0⟧"), true);
  assert.equal(llm.hasPreservedReadmeTokens("Use ⟦0⟧", "使用命令"), false);
  assert.equal(llm.hasPreservedReadmeTokens("Use ⟦0⟧", "使用 ⟦1⟧"), false);
  assert.equal(llm.hasPreservedReadmeTokens("Use ⟦0⟧ ⟦0⟧", "使用 ⟦0⟧"), false);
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

test("动态术语按词界和最长短语匹配，去重且不跨段拼接", () => {
  const prompt = llm.buildPromptMessages("Use SSH keys and SECRETS   AND variables, then SSH keys.")[0].content;
  assert.match(prompt, /Secrets and variables=机密和变量/);
  assert.equal(prompt.split("SSH keys=SSH 密钥").length, 2);
  assert.doesNotMatch(prompt, /Secrets=|Variables=|Repository=/);
  const overlap = llm.buildPromptMessages("Manage repository secrets and variables")[0].content;
  assert.match(overlap, /Secrets and variables=机密和变量/);
  assert.match(overlap, /Repository=仓库/);
  assert.doesNotMatch(overlap, /Repository secrets=/);
  assert.doesNotMatch(llm.buildPromptMessages("Starship my_secret id_settings")[0].content, /术语表/);
  const blocks = [{ id: "a", text: "Review pull" }, { id: "b", text: "requests for secret scanning." }];
  const messages = llm.buildReadmePromptMessages(blocks);
  assert.match(messages[0].content, /Secret scanning=机密扫描/);
  assert.doesNotMatch(messages[0].content, /Pull requests=|Secret=/);
  assert.deepEqual(JSON.parse(messages[1].content), { blocks });
  assert.match(llm.makeCacheKey({}, "text"), /^terms-v[0-9]+::/);
});

test("术语表无重复，同名内置词条一致，每次请求最多匹配 32 项", () => {
  const terms = context.GithubCNGlossary;
  const builtin = new Map(context.GithubCN.parseEntriesText(fs.readFileSync(path.join(root, "src/js/translations.js"), "utf8")));
  const keys = terms.entries.map(([key]) => key.toLowerCase());
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(terms.match(keys).length, 32);
  for (const [key, value] of terms.entries) {
    if (builtin.has(key)) assert.equal(builtin.get(key), value, key);
  }
});

test("富文本允许同级换序，拒绝丢失、重复、错位和交叉嵌套", () => {
  const source = "Open ⟦0⟧your ⟦1⟧settings⟦/1⟧⟦/0⟧ with ⟦2⟧.";
  assert.match(llm.buildPromptMessages(source)[0].content, /完整保留/);
  assert.ok(llm.validateSuggestion(source, "用⟦2⟧打开⟦0⟧你的⟦1⟧设置⟦/1⟧⟦/0⟧。").ok);
  for (const bad of [
    "打开设置", "⟦0⟧你的⟦1⟧ ⟦/1⟧⟦/0⟧⟦2⟧", "⟦0⟧⟦1⟧设置⟦/0⟧⟦/1⟧⟦2⟧", "⟦0⟧你的⟦/0⟧⟦1⟧设置⟦/1⟧⟦2⟧",
    "⟦2⟧⟦0⟧⟦1⟧设置⟦/1⟧⟦/0⟧⟦2⟧",
  ]) assert.equal(llm.validateSuggestion(source, bad).ok, false);
});

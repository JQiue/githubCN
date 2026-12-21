// GitHubCN LLM 辅助翻译的纯逻辑：配置规范化、提示词、请求构造、响应解析与校验、缓存。
(function (root) {
  const core = root.GithubCN;
  if (!core) throw new Error("GithubCN core.js must be loaded before llm.js");

  const DEFAULT_SETTINGS = {
    enabled: false,
    endpoint: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    apiKey: "",
    headers: "",
  };

  const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
  const MAX_CUSTOM_HEADERS = 30;
  const FORBIDDEN_HEADER_NAMES = new Set([
    "host",
    "content-length",
    "connection",
    "transfer-encoding",
    "upgrade",
    "expect",
    "cookie",
    "set-cookie",
  ]);

  const DEFAULT_GLOSSARY = [
    ["Issues", "问题"],
    ["Issue", "问题"],
    ["Pull requests", "拉取请求"],
    ["Pull request", "拉取请求"],
    ["Repository", "仓库"],
    ["Repositories", "仓库"],
    ["Branch", "分支"],
    ["Branches", "分支"],
    ["Commit", "提交"],
    ["Commits", "提交"],
    ["Releases", "发布"],
    ["Fork", "复刻"],
    ["Star", "标星"],
    ["Watch", "关注"],
    ["Merge", "合并"],
    ["Rebase", "变基"],
    ["Labels", "标签"],
    ["Milestones", "里程碑"],
    ["Organization", "组织"],
    ["Code review", "代码评审"],
    ["Workflow", "工作流"],
    ["Settings", "设置"],
    ["Notifications", "通知"],
    ["Discussions", "讨论"],
  ];

  function stringifyHeadersSetting(source) {
    if (typeof source === "string") return source.replace(/\r\n?/g, "\n").trim();
    if (source && typeof source === "object" && !Array.isArray(source)) {
      return Object.entries(source)
        .map(([name, value]) => `${name}: ${value ?? ""}`)
        .join("\n");
    }
    return "";
  }

  function normalizeSettings(input) {
    const source = input && typeof input === "object" ? input : {};
    return {
      enabled: Boolean(source.enabled),
      endpoint: String(source.endpoint ?? DEFAULT_SETTINGS.endpoint).trim(),
      model: String(source.model ?? DEFAULT_SETTINGS.model).trim(),
      apiKey: String(source.apiKey ?? "").trim(),
      headers: stringifyHeadersSetting(source.headers),
    };
  }

  /**
   * 解析自定义请求头：每行一个 `Key: Value`（也接受对象映射）。
   * 返回 { ok: true, headers } 或 { ok: false, error }。
   */
  function parseCustomHeaders(input) {
    let text;
    if (typeof input === "string") text = input;
    else if (input == null) text = "";
    else if (typeof input === "object" && !Array.isArray(input)) text = stringifyHeadersSetting(input);
    else return { ok: false, error: "自定义请求头格式不正确" };

    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const collected = new Map();

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index].trim();
      if (!line) continue;

      const colon = line.indexOf(":");
      if (colon <= 0) {
        return { ok: false, error: `自定义请求头第 ${index + 1} 行格式应为 Key: Value` };
      }
      const name = line.slice(0, colon).trim();
      const value = line.slice(colon + 1).trim();
      if (!HEADER_NAME_PATTERN.test(name)) {
        return { ok: false, error: `自定义请求头第 ${index + 1} 行的名称不合法：${name}` };
      }
      if (!value) {
        return { ok: false, error: `自定义请求头第 ${index + 1} 行缺少值` };
      }
      if (FORBIDDEN_HEADER_NAMES.has(name.toLowerCase())) {
        return { ok: false, error: `不支持设置请求头 ${name}` };
      }
      if (name.length > 100 || value.length > 2000) {
        return { ok: false, error: `自定义请求头第 ${index + 1} 行过长` };
      }

      const key = name.toLowerCase();
      if (!collected.has(key) && collected.size >= MAX_CUSTOM_HEADERS) {
        return { ok: false, error: `自定义请求头最多 ${MAX_CUSTOM_HEADERS} 个` };
      }
      collected.set(key, { name, value });
    }

    const headers = {};
    for (const { name, value } of collected.values()) headers[name] = value;
    return { ok: true, headers };
  }

  function isLlmConfigured(settings) {
    const s = normalizeSettings(settings);
    return Boolean(s.enabled && s.endpoint && s.model);
  }

  function parseEndpoint(endpoint) {
    let url;
    try {
      url = new URL(String(endpoint ?? "").trim());
    } catch {
      throw new Error("接口地址格式不正确，请填写完整的 http(s) 地址");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("接口地址必须以 http:// 或 https:// 开头");
    }
    if (!url.hostname) {
      throw new Error("接口地址缺少域名或主机名");
    }
    return url;
  }

  /** 拼接 OpenAI 兼容的 chat/completions 地址；已填写完整地址时原样使用。 */
  function resolveChatCompletionsUrl(endpoint) {
    const url = parseEndpoint(endpoint);
    const path = url.pathname.replace(/\/+$/, "");
    if (/\/chat\/completions$/i.test(path)) {
      url.pathname = path;
    } else {
      url.pathname = `${path}/chat/completions`;
    }
    url.hash = "";
    return url.toString();
  }

  /** 生成用于 chrome.permissions.request 的 origin 匹配模式（不含端口，匹配该主机所有端口）。 */
  function getOriginPattern(endpoint) {
    const url = parseEndpoint(endpoint);
    return `${url.protocol}//${url.hostname}/*`;
  }

  function buildPromptMessages(text, glossary = DEFAULT_GLOSSARY) {
    const glossaryText = (glossary || [])
      .map(([source, target]) => `${source}=${target}`)
      .join("；");

    const system = [
      "你是 GitHub 网页界面的中文本地化助手。用户会给出 GitHub 页面上的一段英文界面文案，请翻译为简体中文。",
      "规则：",
      '1. 只翻译界面文案；如果文本是用户名、仓库名、组织名、分支名等专有名词，或本身不需要翻译，返回 {"translated": null}。',
      "2. 译文简洁自然，使用简体中文；术语优先遵循下方术语表。",
      "3. 不要解释、不要输出 Markdown、不要添加原文没有的信息。",
      '4. 只输出一个 JSON 对象：{"translated": "中文译文"} 或 {"translated": null}。',
      glossaryText ? `术语表：${glossaryText}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    return [
      { role: "system", content: system },
      { role: "user", content: String(text) },
    ];
  }

  /**
   * 构造 OpenAI 兼容 /chat/completions 请求。
   * - 自定义请求头会覆盖同名默认头；
   * - 未自定义 Content-Type 时默认 application/json；
   * - API Key 留空或已自定义 Authorization 时（如本地 Ollama / Azure api-key）不自动添加 Bearer。
   */
  function createChatRequest(settings, messages) {
    const s = normalizeSettings(settings);
    if (!s.endpoint) throw new Error("请先填写 LLM 接口地址");
    if (!s.model) throw new Error("请先填写模型名称");

    const custom = parseCustomHeaders(s.headers);
    if (!custom.ok) throw new Error(custom.error);

    const headers = { ...custom.headers };
    const hasHeader = (lowerName) => Object.keys(headers).some((key) => key.toLowerCase() === lowerName);
    if (!hasHeader("content-type")) headers["Content-Type"] = "application/json";
    if (s.apiKey && !hasHeader("authorization")) headers.Authorization = `Bearer ${s.apiKey}`;

    return {
      url: resolveChatCompletionsUrl(s.endpoint),
      headers,
      body: {
        model: s.model,
        messages,
        stream: false,
      },
    };
  }

  function buildChatRequest(settings, text) {
    return createChatRequest(settings, buildPromptMessages(text));
  }

  function buildReadmePromptMessages(blocks) {
    const system = [
      "你是 GitHub 页面内容翻译助手。用户会给出若干段从 GitHub 页面（README、Issue、Pull Request、评论等）提取的文本，请逐段翻译为简体中文。",
      "规则：",
      "1. 只翻译自然语言，保持技术含义准确、表达自然。",
      "2. 文本中的占位符形如 ⟦0⟧ 或 ⟦1⟧...⟦/1⟧，代表行内代码、图片或链接。必须原样保留所有占位符（数字与斜杠都不能改），不要翻译或删除它们，可以按中文语序调整位置。",
      "3. 不要输出 Markdown 代码块、不要解释，只输出一个 JSON 对象。",
      '4. JSON 格式：{"translations":{"<id>":"<中文译文>"}}，每个输入的 id 都必须返回对应译文。',
    ].join("\n");

    const payload = {
      blocks: (blocks || []).map((block) => ({
        id: String(block.id),
        text: String(block.text ?? ""),
      })),
    };

    return [
      { role: "system", content: system },
      { role: "user", content: JSON.stringify(payload) },
    ];
  }

  function buildReadmeChatRequest(settings, blocks) {
    return createChatRequest(settings, buildReadmePromptMessages(blocks));
  }

  function parseReadmeTranslations(content, blocks) {
    if (typeof content !== "string" || !content.trim()) {
      return { ok: false, error: "LLM 返回了空内容" };
    }

    let raw = content.trim();
    const fenced = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenced) raw = fenced[1].trim();

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: "LLM 返回的不是有效 JSON，请重试或更换模型" };
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "LLM 返回格式不正确" };
    }
    const map =
      parsed.translations && typeof parsed.translations === "object" && !Array.isArray(parsed.translations)
        ? parsed.translations
        : parsed;

    const translations = {};
    let count = 0;
    for (const block of blocks || []) {
      const id = String(block.id);
      const value = map[id];
      if (typeof value !== "string") continue;
      const text = value.trim();
      if (!text) continue;
      translations[id] = text;
      count++;
    }
    if (count === 0) {
      return { ok: false, error: "LLM 没有返回有效的译文" };
    }
    return { ok: true, translations };
  }

  function extractReadmeTokens(text) {
    return (String(text ?? "").match(/⟦\/?\d+⟧/g) || []).slice().sort();
  }

  /** 检查译文是否完整保留了原文中的 ⟦n⟧ / ⟦/n⟧ 占位符（数量与内容一致）。 */
  function hasPreservedReadmeTokens(source, translation) {
    const a = extractReadmeTokens(source);
    const b = extractReadmeTokens(translation);
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  /**
   * 解析模型返回的 choices[0].message.content。
   * 期望是 {"translated": "..."} 或 {"translated": null}，容忍 ```json 代码块包裹。
   */
  function parseSuggestionContent(content) {
    if (typeof content !== "string" || !content.trim()) {
      return { ok: false, error: "LLM 返回了空内容" };
    }

    let raw = content.trim();
    const fenced = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenced) raw = fenced[1].trim();

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: "LLM 返回的不是有效 JSON，请重试或更换模型" };
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !("translated" in parsed)) {
      return { ok: false, error: "LLM 返回格式缺少 translated 字段" };
    }
    if (parsed.translated === null) {
      return { ok: true, translation: null };
    }
    if (typeof parsed.translated !== "string") {
      return { ok: false, error: "LLM 返回的 translated 字段不是字符串" };
    }
    const translation = core.normalizeKey(parsed.translated);
    if (!translation) {
      return { ok: false, error: "LLM 返回了空译文" };
    }
    return { ok: true, translation };
  }

  /** 对建议译文做最终校验，避免把原文、英文解释或超长内容填进输入框。 */
  function validateSuggestion(original, translation) {
    const key = core.normalizeKey(original);
    const value = core.normalizeKey(translation);
    if (!value) return { ok: false, error: "LLM 返回了空译文" };
    if (value === key) return { ok: false, error: "LLM 返回的译文与原文相同" };
    if (!/[\u3400-\u9fff]/.test(value)) {
      return { ok: false, error: "LLM 返回的内容不是中文译文" };
    }
    const maxLength = Math.max(60, key.length * 4);
    if (value.length > maxLength) {
      return { ok: false, error: "LLM 返回的译文过长，已忽略" };
    }
    return { ok: true, translation: value };
  }

  function makeCacheKey(settings, text) {
    const s = normalizeSettings(settings);
    return `${s.endpoint}::${s.model}::${core.normalizeKey(text)}`;
  }

  /** 写入缓存并淘汰最旧条目，最多保留 maxEntries 条。 */
  function mergeCacheEntry(cache, key, translation, now, maxEntries = 500) {
    const next =
      cache && typeof cache === "object" && !Array.isArray(cache) ? { ...cache } : {};
    next[key] = { value: translation, at: now };

    const entries = Object.entries(next);
    if (entries.length > maxEntries) {
      entries.sort((a, b) => (a[1] && a[1].at ? a[1].at : 0) - (b[1] && b[1].at ? b[1].at : 0));
      for (const [oldKey] of entries.slice(0, entries.length - maxEntries)) {
        delete next[oldKey];
      }
    }
    return next;
  }

  function extractProviderError(status, bodyText) {
    let detail = "";
    try {
      const data = JSON.parse(bodyText);
      if (data && data.error) {
        detail = typeof data.error === "string" ? data.error : data.error.message || data.error.code || "";
      } else if (data && typeof data.message === "string") {
        detail = data.message;
      }
    } catch {
      // 非 JSON 错误体，忽略细节
    }
    detail = typeof detail === "string" ? core.normalizeKey(detail).slice(0, 160) : "";

    let base;
    if (status === 401 || status === 403) base = `API Key 无效或没有权限（${status}）`;
    else if (status === 404) base = "接口地址或模型不存在（404）";
    else if (status === 429) base = "请求过于频繁或额度不足（429）";
    else if (status === 400) base = "LLM 接口拒绝了请求（400）";
    else if (status >= 500) base = `LLM 服务暂时不可用（${status}）`;
    else base = `LLM 请求失败（${status}）`;

    return detail ? `${base}：${detail}` : base;
  }

  root.GithubCNLLM = {
    DEFAULT_SETTINGS,
    DEFAULT_GLOSSARY,
    normalizeSettings,
    parseCustomHeaders,
    isLlmConfigured,
    resolveChatCompletionsUrl,
    getOriginPattern,
    buildPromptMessages,
    buildChatRequest,
    buildReadmePromptMessages,
    buildReadmeChatRequest,
    parseSuggestionContent,
    parseReadmeTranslations,
    extractReadmeTokens,
    hasPreservedReadmeTokens,
    validateSuggestion,
    makeCacheKey,
    mergeCacheEntry,
    extractProviderError,
  };
})(globalThis);

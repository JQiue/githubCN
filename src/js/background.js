importScripts("core.js", "rich-text.js", "glossary.js", "llm.js", "dictionary.js", "dictionary-update.js");

// 点击工具栏的扩展图标时，从浏览器右侧打开个人词库侧边栏
try {
  if (chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === "function") {
    const behavior = chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    if (behavior && typeof behavior.catch === "function") behavior.catch(() => {});
  }
} catch {
  // 旧版浏览器不支持 sidePanel 时忽略
}

const { normalizeKey } = globalThis.GithubCN;
const {
  normalizeSettings,
  isLlmConfigured,
  buildChatRequest,
  getOriginPattern,
  parseSuggestionContent,
  parseReadmeTranslations,
  hasPreservedReadmeTokens,
  validateSuggestion,
  makeCacheKey,
  mergeCacheEntry,
  extractProviderError,
  buildReadmeChatRequest,
} = globalThis.GithubCNLLM;

const LLM_SETTINGS_KEY = "llmSettings";
const LLM_CACHE_KEY = "llmCache";
const LLM_README_CACHE_KEY = "llmReadmeCache";
const REQUEST_TIMEOUT_MS = 30000;
const README_TIMEOUT_MS = 60000;
const MAX_TEXT_LENGTH = 500;
const activeContentRequests = new Map();

function storageGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(keys, (result) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(result || {});
    });
  });
}

function storageSet(items) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(items, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

// 只串行化缓存的读改写，允许模型请求并行执行。
let cacheQueue = Promise.resolve();
let cacheGeneration = 0;

function enqueueCacheChange(change) {
  const task = cacheQueue.then(change);
  cacheQueue = task.catch(() => {});
  return task;
}

function saveTranslations(key, entries, generation, limit) {
  return enqueueCacheChange(async () => {
    if (generation !== cacheGeneration || !entries.length) return;
    const stored = await storageGet([key]);
    let cache = stored[key];
    let timestamp = Date.now();
    for (const [id, value] of entries) {
      cache = mergeCacheEntry(cache, id, value, timestamp++, limit);
    }
    await storageSet({ [key]: cache });
  }).catch(() => {
    // 缓存不可用时仍返回已取得的译文。
  });
}

function hasHostPermission(endpoint) {
  // 没有 permissions API（例如测试环境）时不拦截
  if (!chrome.permissions || typeof chrome.permissions.contains !== "function") {
    return Promise.resolve(true);
  }
  let origin;
  try {
    origin = getOriginPattern(endpoint);
  } catch (error) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    try {
      chrome.permissions.contains({ origins: [origin] }, (granted) => resolve(Boolean(granted)));
    } catch {
      resolve(false);
    }
  });
}

async function requestSuggestion(settings, text) {
  const granted = await hasHostPermission(settings.endpoint);
  if (!granted) {
    return { ok: false, error: "尚未授权访问该域名，请在 LLM 设置中重新保存并授权" };
  }

  let request;
  try {
    request = buildChatRequest(settings, text);
  } catch (error) {
    return { ok: false, error: error.message };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  let bodyText;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: controller.signal,
    });
    bodyText = await response.text();
  } catch (error) {
    if (error && error.name === "AbortError") {
      return { ok: false, error: "LLM 请求超时（30 秒），请检查网络或接口地址" };
    }
    return { ok: false, error: `无法连接 LLM 接口：${error && error.message ? error.message : "网络错误"}` };
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    return { ok: false, error: extractProviderError(response.status, bodyText) };
  }

  let data;
  try {
    data = JSON.parse(bodyText);
  } catch {
    return { ok: false, error: "LLM 接口返回了无法解析的响应" };
  }

  const content =
    data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : "";

  const parsed = parseSuggestionContent(typeof content === "string" ? content : "");
  if (!parsed.ok) return parsed;
  if (parsed.translation === null) {
    return { ok: false, error: "LLM 认为这是专有名词或无需翻译" };
  }

  const validated = validateSuggestion(text, parsed.translation);
  if (!validated.ok) return validated;
  return { ok: true, translation: validated.translation };
}

async function handleSuggest(rawText) {
  const generation = cacheGeneration;
  const text = normalizeKey(rawText);
  if (!text) return { ok: false, error: "原文为空" };
  if (text.length > MAX_TEXT_LENGTH) {
    return { ok: false, error: "原文不能超过 500 个字符" };
  }

  const local = globalThis.GithubCNGlossary.exact(text);
  if (local) return { ok: true, translation: local, local: true, cached: false };

  const stored = await storageGet([LLM_SETTINGS_KEY, LLM_CACHE_KEY]);
  const settings = normalizeSettings(stored[LLM_SETTINGS_KEY]);
  if (!settings.enabled) {
    return { ok: false, error: "尚未启用 AI 建议，请在设置页开启" };
  }
  if (!isLlmConfigured(settings)) {
    return { ok: false, error: "LLM 设置不完整，请填写接口地址和模型" };
  }

  const rawCache = stored[LLM_CACHE_KEY];
  const cache = rawCache && typeof rawCache === "object" && !Array.isArray(rawCache) ? rawCache : {};
  const cacheKey = makeCacheKey(settings, text);
  const cached = cache[cacheKey];
  if (cached && typeof cached.value === "string" && cached.value && hasPreservedReadmeTokens(text, cached.value)) {
    return { ok: true, translation: cached.value, cached: true };
  }

  const result = await requestSuggestion(settings, text);
  if (!result.ok) return result;

  await saveTranslations(LLM_CACHE_KEY, [[cacheKey, result.translation]], generation);
  return { ok: true, translation: result.translation, cached: false };
}

async function requestReadmeTranslation(settings, blocks, requestId) {
  const granted = await hasHostPermission(settings.endpoint);
  if (!granted) {
    return { ok: false, error: "尚未授权访问该接口域名，请到设置页重新保存并授权" };
  }

  let request;
  try {
    request = buildReadmeChatRequest(settings, blocks);
  } catch (error) {
    return { ok: false, error: error.message };
  }

  const controller = new AbortController();
  if (requestId) activeContentRequests.set(String(requestId), controller);
  const timer = setTimeout(() => controller.abort(), README_TIMEOUT_MS);
  let response;
  let bodyText;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: controller.signal,
    });
    bodyText = await response.text();
  } catch (error) {
    if (controller.__githubcnCanceled) {
      return { ok: false, error: "已取消", canceled: true };
    }
    if (error && error.name === "AbortError") {
      return { ok: false, error: "内容翻译请求超时（60 秒），请减少内容后重试或更换模型" };
    }
    return { ok: false, error: `无法连接 LLM 接口：${error && error.message ? error.message : "网络错误"}` };
  } finally {
    clearTimeout(timer);
    if (requestId) activeContentRequests.delete(String(requestId));
  }

  if (!response.ok) {
    return { ok: false, error: extractProviderError(response.status, bodyText) };
  }

  let data;
  try {
    data = JSON.parse(bodyText);
  } catch {
    return { ok: false, error: "LLM 接口返回了无法解析的响应" };
  }

  const content =
    data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : "";
  const parsed = parseReadmeTranslations(typeof content === "string" ? content : "", blocks);
  if (!parsed.ok) return parsed;

  const translations = {};
  for (const block of blocks) {
    const id = String(block.id);
    const value = parsed.translations[id];
    if (typeof value !== "string" || !value) continue;
    if (!hasPreservedReadmeTokens(block.text, value)) continue;
    if (value === block.text.trim()) continue;
    translations[id] = value;
  }
  if (Object.keys(translations).length === 0) {
    return { ok: false, error: "LLM 返回的译文无效或未保留行内代码/链接占位符，请重试" };
  }
  return { ok: true, translations };
}

async function handleReadmeTranslate(rawBlocks, requestId) {
  const generation = cacheGeneration;
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) {
    return { ok: false, error: "没有可翻译的内容" };
  }
  if (rawBlocks.length > 20) {
    return { ok: false, error: "单次最多翻译 20 段，请分段重试" };
  }

  const blocks = [];
  let totalChars = 0;
  for (const raw of rawBlocks) {
    if (!raw || typeof raw !== "object") continue;
    const id = String(raw.id ?? "");
    const text = normalizeKey(raw.text);
    if (!id || !text) continue;
    if (text.length > 4000) {
      return { ok: false, error: "段落过长，无法翻译" };
    }
    totalChars += text.length;
    blocks.push({ id, text });
  }
  if (blocks.length === 0) {
    return { ok: false, error: "没有可翻译的内容" };
  }
  if (totalChars > 8000) {
    return { ok: false, error: "单次翻译内容过长，请分段重试" };
  }

  const stored = await storageGet([LLM_SETTINGS_KEY, LLM_README_CACHE_KEY]);
  const settings = normalizeSettings(stored[LLM_SETTINGS_KEY]);
  if (!settings.enabled) {
    return { ok: false, error: "尚未启用 AI 建议，请在设置页开启" };
  }
  if (!isLlmConfigured(settings)) {
    return { ok: false, error: "LLM 设置不完整，请先在设置页填写接口地址和模型" };
  }

  const rawCache = stored[LLM_README_CACHE_KEY];
  const cache = rawCache && typeof rawCache === "object" && !Array.isArray(rawCache) ? rawCache : {};
  const translations = {};
  const uncached = [];

  for (const block of blocks) {
    const cacheKey = makeCacheKey(settings, block.text);
    const cached = cache[cacheKey];
    if (
      cached &&
      typeof cached.value === "string" &&
      cached.value &&
      hasPreservedReadmeTokens(block.text, cached.value)
    ) {
      translations[block.id] = cached.value;
    } else {
      uncached.push({ ...block, cacheKey });
    }
  }

  if (uncached.length > 0) {
    const result = await requestReadmeTranslation(
      settings,
      uncached.map(({ id, text }) => ({ id, text })),
      requestId
    );
    if (result.canceled) return result;
    if (!result.ok) {
      if (Object.keys(translations).length === 0) return result;
      return { ok: true, translations, warning: result.error };
    }

    const entries = [];
    for (const block of uncached) {
      const value = result.translations[block.id];
      if (!value) continue;
      translations[block.id] = value;
      entries.push([block.cacheKey, value]);
    }
    await saveTranslations(LLM_README_CACHE_KEY, entries, generation, 1000);
  }

  return { ok: true, translations };
}

async function handleTest() {
  const stored = await storageGet([LLM_SETTINGS_KEY]);
  const settings = normalizeSettings(stored[LLM_SETTINGS_KEY]);
  if (!settings.enabled) {
    return { ok: false, error: "请先勾选“启用 AI 建议”并保存设置" };
  }
  if (!isLlmConfigured(settings)) {
    return { ok: false, error: "请先填写接口地址和模型并保存设置" };
  }
  const result = await requestSuggestion(settings, "Issues");
  if (!result.ok) return result;
  return { ok: true, translation: result.translation };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "githubcn:dictionary" || message.type === "githubcn:dictionary-update") {
    const task = message.type === "githubcn:dictionary" ? dictionary.current() : dictionary.update();
    task.then(sendResponse).catch(error => sendResponse({ error: error.message }));
    return true;
  }

  if (message.type === "githubcn:open-options") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "githubcn:open-panel") {
    openDictionaryPanel(sender, sendResponse);
    return true;
  }

  if (message.type === "githubcn:clear-cache") {
    cacheGeneration++;
    enqueueCacheChange(() => storageSet({ [LLM_CACHE_KEY]: {}, [LLM_README_CACHE_KEY]: {} }))
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "githubcn:llm-suggest") {
    handleSuggest(message.text)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: `LLM 请求失败：${error && error.message ? error.message : "未知错误"}` }));
    return true;
  }

  if (message.type === "githubcn:llm-test") {
    handleTest()
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: `测试失败：${error && error.message ? error.message : "未知错误"}` }));
    return true;
  }

  if (message.type === "githubcn:readme-translate") {
    handleReadmeTranslate(message.blocks, message.requestId)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: `内容翻译失败：${error && error.message ? error.message : "未知错误"}` }));
    return true;
  }

  if (message.type === "githubcn:cancel") {
    const requestId = message.requestId ? String(message.requestId) : "";
    const controller = requestId ? activeContentRequests.get(requestId) : null;
    if (controller) {
      controller.__githubcnCanceled = true;
      controller.abort();
      sendResponse({ ok: true });
    } else {
      sendResponse({ ok: false, error: "没有进行中的请求" });
    }
    return;
  }
});

function openDictionaryPanel(sender, sendResponse) {
  const windowId =
    sender && sender.tab && typeof sender.tab.windowId === "number" ? sender.tab.windowId : null;

  const openInTab = () => {
    try {
      chrome.tabs.create({ url: chrome.runtime.getURL("sidepanel.html") });
      sendResponse({ ok: true, fallback: "tab" });
    } catch (error) {
      sendResponse({ ok: false, error: `无法打开个人词库：${error && error.message ? error.message : "未知错误"}` });
    }
  };

  if (chrome.sidePanel && typeof chrome.sidePanel.open === "function" && windowId !== null) {
    try {
      const result = chrome.sidePanel.open({ windowId });
      if (result && typeof result.then === "function") {
        result.then(() => sendResponse({ ok: true })).catch(() => openInTab());
      } else {
        sendResponse({ ok: true });
      }
      return;
    } catch {
      // 无法打开侧边栏时退化为新标签页
    }
  }
  openInTab();
}

importScripts("core.js", "llm.js");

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
  validateSuggestion,
  makeCacheKey,
  mergeCacheEntry,
  extractProviderError,
} = globalThis.GithubCNLLM;

const LLM_SETTINGS_KEY = "llmSettings";
const LLM_CACHE_KEY = "llmCache";
const REQUEST_TIMEOUT_MS = 30000;
const MAX_TEXT_LENGTH = 500;

function storageGet(keys) {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get(keys, (result) => resolve(result || {}));
    } catch {
      resolve({});
    }
  });
}

function storageSet(items) {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.set(items, () => resolve());
    } catch {
      resolve();
    }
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
    return { ok: false, error: "尚未授权访问该接口域名，请到「管理词库 → LLM 设置」重新保存并授权" };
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
  const text = normalizeKey(rawText);
  if (!text) return { ok: false, error: "原文为空" };
  if (text.length > MAX_TEXT_LENGTH) {
    return { ok: false, error: "文本过长，LLM 建议仅适合界面短文案" };
  }

  const stored = await storageGet([LLM_SETTINGS_KEY, LLM_CACHE_KEY]);
  const settings = normalizeSettings(stored[LLM_SETTINGS_KEY]);
  if (!settings.enabled) {
    return { ok: false, error: "尚未启用 LLM 建议，请在「管理词库 → LLM 设置」中开启" };
  }
  if (!isLlmConfigured(settings)) {
    return { ok: false, error: "LLM 设置不完整，请先在「管理词库 → LLM 设置」中填写接口地址和模型" };
  }

  const rawCache = stored[LLM_CACHE_KEY];
  const cache = rawCache && typeof rawCache === "object" && !Array.isArray(rawCache) ? rawCache : {};
  const cacheKey = makeCacheKey(settings, text);
  const cached = cache[cacheKey];
  if (cached && typeof cached.value === "string" && cached.value) {
    return { ok: true, translation: cached.value, cached: true };
  }

  const result = await requestSuggestion(settings, text);
  if (!result.ok) return result;

  const nextCache = mergeCacheEntry(cache, cacheKey, result.translation, Date.now());
  await storageSet({ [LLM_CACHE_KEY]: nextCache });
  return { ok: true, translation: result.translation, cached: false };
}

async function handleTest() {
  const stored = await storageGet([LLM_SETTINGS_KEY]);
  const settings = normalizeSettings(stored[LLM_SETTINGS_KEY]);
  if (!settings.enabled) {
    return { ok: false, error: "请先勾选“启用 LLM 建议”并保存设置" };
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

  if (message.type === "githubcn:open-options") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "githubcn:open-panel") {
    openDictionaryPanel(sender, sendResponse);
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

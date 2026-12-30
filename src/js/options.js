(function () {
  const {
    normalizeSettings: normalizeLlmSettings,
    parseCustomHeaders,
    getOriginPattern,
    isLlmConfigured,
  } = globalThis.GithubCNLLM;

  const LLM_SETTINGS_KEY = "llmSettings";
  const CACHE_KEYS = ["llmCache", "llmReadmeCache"];

  const storage = chrome.storage.local;
  const els = {
    llmForm: document.getElementById("llm-form"),
    llmEnabled: document.getElementById("llm-enabled"),
    llmEndpoint: document.getElementById("llm-endpoint"),
    llmModel: document.getElementById("llm-model"),
    llmApiKey: document.getElementById("llm-api-key"),
    llmHeaders: document.getElementById("llm-headers"),
    llmSave: document.getElementById("llm-save"),
    llmTest: document.getElementById("llm-test"),
    llmClearCache: document.getElementById("llm-clear-cache"),
    llmCacheCount: document.getElementById("llm-cache-count"),
    llmStatus: document.getElementById("llm-status"),
  };

  let llmSettings = normalizeLlmSettings(null);
  const cacheCounts = new Map();

  function setStatus(text, isError) {
    els.llmStatus.textContent = text || "";
    els.llmStatus.classList.toggle("error", Boolean(isError));
  }

  function updateCacheCount(key, cache) {
    const valid = cache && typeof cache === "object" && !Array.isArray(cache);
    cacheCounts.set(key, valid ? Object.keys(cache).length : 0);
    els.llmCacheCount.textContent = String([...cacheCounts.values()].reduce((a, b) => a + b, 0));
  }

  function fillLlmForm(settings) {
    els.llmEnabled.checked = settings.enabled;
    els.llmEndpoint.value = settings.endpoint;
    els.llmModel.value = settings.model;
    els.llmApiKey.value = settings.apiKey;
    els.llmHeaders.value = settings.headers;
  }

  function load() {
    storage.get([LLM_SETTINGS_KEY, ...CACHE_KEYS], (result) => {
      llmSettings = normalizeLlmSettings(result && result[LLM_SETTINGS_KEY]);
      fillLlmForm(llmSettings);
      for (const key of CACHE_KEYS) updateCacheCount(key, result && result[key]);
    });
  }

  if (chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes[LLM_SETTINGS_KEY]) {
        llmSettings = normalizeLlmSettings(changes[LLM_SETTINGS_KEY].newValue);
      }
      for (const key of CACHE_KEYS) {
        if (changes[key]) updateCacheCount(key, changes[key].newValue);
      }
    });
  }

  els.llmForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const next = normalizeLlmSettings({
      enabled: els.llmEnabled.checked,
      endpoint: els.llmEndpoint.value,
      model: els.llmModel.value,
      apiKey: els.llmApiKey.value,
      headers: els.llmHeaders.value,
    });

    const parsedHeaders = parseCustomHeaders(next.headers);
    if (!parsedHeaders.ok) {
      setStatus(parsedHeaders.error, true);
      return;
    }

    if (next.enabled) {
      if (!next.endpoint) {
        setStatus("请填写接口地址", true);
        return;
      }
      if (!next.model) {
        setStatus("请填写模型名称", true);
        return;
      }
      let pattern;
      try {
        pattern = getOriginPattern(next.endpoint);
      } catch (error) {
        setStatus(error.message, true);
        return;
      }
      if (chrome.permissions && typeof chrome.permissions.request === "function") {
        let granted = false;
        try {
          granted = await chrome.permissions.request({ origins: [pattern] });
        } catch (error) {
          setStatus(`请求域名访问权限失败：${error.message}`, true);
          return;
        }
        if (!granted) {
          setStatus("未授权访问该接口域名，设置未保存", true);
          return;
        }
      }
    }

    try {
      await new Promise((resolve, reject) => {
        storage.set({ [LLM_SETTINGS_KEY]: next }, () => {
          const error = chrome.runtime.lastError;
          if (error) reject(new Error(error.message || String(error)));
          else resolve();
        });
      });
    } catch (error) {
      setStatus(`保存失败：${error.message}`, true);
      return;
    }

    const previous = llmSettings;
    llmSettings = next;
    fillLlmForm(next);

    // 禁用或更换接口地址时，收回旧域名的可选权限
    if (chrome.permissions && typeof chrome.permissions.remove === "function" && previous.endpoint) {
      try {
        const oldPattern = getOriginPattern(previous.endpoint);
        let newPattern = "";
        if (next.enabled) newPattern = getOriginPattern(next.endpoint);
        if (oldPattern !== newPattern) {
          chrome.permissions.remove({ origins: [oldPattern] }, () => void chrome.runtime.lastError);
        }
      } catch {
        // 旧地址不合法时忽略
      }
    }

    setStatus("已保存", false);
  });

  els.llmTest.addEventListener("click", () => {
    if (!llmSettings.enabled || !isLlmConfigured(llmSettings)) {
      setStatus("请先启用 LLM 并保存", true);
      return;
    }
    setStatus("正在测试连接…", false);
    els.llmTest.disabled = true;
    chrome.runtime.sendMessage({ type: "githubcn:llm-test" }, (response) => {
      els.llmTest.disabled = false;
      const lastError = chrome.runtime.lastError;
      if (lastError) {
        setStatus(`无法连接扩展后台：${lastError.message || "未知错误"}`, true);
        return;
      }
      if (!response) {
        setStatus("扩展后台没有响应，请重试", true);
        return;
      }
      if (response.ok) {
        setStatus(`连接成功：Issues → ${response.translation}`, false);
      } else {
        setStatus(response.error || "测试失败", true);
      }
    });
  });

  els.llmClearCache.addEventListener("click", async () => {
    try {
      const result = await chrome.runtime.sendMessage({ type: "githubcn:clear-cache" });
      if (!result?.ok) throw new Error(result?.error || "扩展后台没有响应");
      setStatus("已清除 LLM 翻译缓存", false);
    } catch (error) {
      setStatus(`清除缓存失败：${error.message}`, true);
    }
  });

  const auto = document.getElementById("dictionary-auto");
  const check = document.getElementById("dictionary-check");
  const status = document.getElementById("dictionary-status");
  watchDictionary(({ version, entries }) => {
    document.getElementById("dictionary-version").textContent = "版本 " + version + " · " + entries.length + " 条";
  });
  storage.get("dictionaryAuto").then(({ dictionaryAuto }) => {
    auto.checked = dictionaryAuto !== false;
    auto.disabled = false;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.dictionaryAuto) auto.checked = changes.dictionaryAuto.newValue !== false;
  });
  auto.onchange = async () => {
    try {
      await storage.set({ dictionaryAuto: auto.checked });
    } catch {
      auto.checked = !auto.checked;
      status.textContent = "无法保存自动更新设置";
    }
  };
  check.onclick = async () => {
    check.disabled = true;
    status.classList.remove("error");
    status.textContent = "正在检查…";
    try {
      const result = await chrome.runtime.sendMessage({ type: "githubcn:dictionary-update" });
      if (!result || result.error) throw new Error(result?.error);
      status.textContent = result.updated ? "词库已更新" : "已是最新版本";
    } catch (error) {
      status.classList.add("error");
      status.textContent = "更新失败，继续使用当前词库";
      console.warn(error.message);
    } finally {
      check.disabled = false;
    }
  };

  load();
})();

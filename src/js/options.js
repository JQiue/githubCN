(function () {
  const {
    USER_DICTIONARY_KEY,
    normalizeKey,
    sanitizeUserEntries,
    formatEntries,
    parseEntriesText,
  } = globalThis.GithubCN;

  const {
    normalizeSettings: normalizeLlmSettings,
    parseCustomHeaders,
    getOriginPattern,
    isLlmConfigured,
  } = globalThis.GithubCNLLM;

  const LLM_SETTINGS_KEY = "llmSettings";
  const LLM_CACHE_KEY = "llmCache";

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
    addForm: document.getElementById("add-form"),
    addKey: document.getElementById("add-key"),
    addValue: document.getElementById("add-value"),
    addStatus: document.getElementById("add-status"),
    count: document.getElementById("count"),
    empty: document.getElementById("empty"),
    table: document.getElementById("list-table"),
    listBody: document.getElementById("list-body"),
    copySnippet: document.getElementById("copy-snippet"),
    copyJson: document.getElementById("copy-json"),
    downloadJson: document.getElementById("download-json"),
    importText: document.getElementById("import-text"),
    importMerge: document.getElementById("import-merge"),
    importReplace: document.getElementById("import-replace"),
    ioStatus: document.getElementById("io-status"),
  };

  let entries = [];
  let llmSettings = normalizeLlmSettings(null);
  let llmCache = {};

  function renderLlmCacheCount() {
    els.llmCacheCount.textContent = String(Object.keys(llmCache).length);
  }

  function fillLlmForm(settings) {
    els.llmEnabled.checked = settings.enabled;
    els.llmEndpoint.value = settings.endpoint;
    els.llmModel.value = settings.model;
    els.llmApiKey.value = settings.apiKey;
    els.llmHeaders.value = settings.headers;
  }

  function setStatus(element, text, isError) {
    element.textContent = text || "";
    element.classList.toggle("error", Boolean(isError));
  }

  function render() {
    els.count.textContent = String(entries.length);
    els.empty.hidden = entries.length > 0;
    els.table.hidden = entries.length === 0;
    els.listBody.textContent = "";

    for (const [key, value] of entries) {
      const row = document.createElement("tr");
      const keyCell = document.createElement("td");
      keyCell.textContent = key;
      const valueCell = document.createElement("td");
      valueCell.textContent = value;
      const actionCell = document.createElement("td");
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "row-delete";
      deleteButton.textContent = "删除";
      deleteButton.dataset.key = key;
      actionCell.appendChild(deleteButton);
      row.appendChild(keyCell);
      row.appendChild(valueCell);
      row.appendChild(actionCell);
      els.listBody.appendChild(row);
    }
  }

  function persist(nextEntries) {
    entries = sanitizeUserEntries(nextEntries);
    render();
    return new Promise((resolve, reject) => {
      storage.set({ [USER_DICTIONARY_KEY]: entries }, () => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message || String(error)));
        else resolve();
      });
    });
  }

  function load() {
    storage.get([USER_DICTIONARY_KEY, LLM_SETTINGS_KEY, LLM_CACHE_KEY], (result) => {
      entries = sanitizeUserEntries(result && result[USER_DICTIONARY_KEY]);
      render();
      llmSettings = normalizeLlmSettings(result && result[LLM_SETTINGS_KEY]);
      fillLlmForm(llmSettings);
      const rawCache = result && result[LLM_CACHE_KEY];
      llmCache = rawCache && typeof rawCache === "object" && !Array.isArray(rawCache) ? rawCache : {};
      renderLlmCacheCount();
    });
  }

  if (chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes[USER_DICTIONARY_KEY]) {
        entries = sanitizeUserEntries(changes[USER_DICTIONARY_KEY].newValue);
        render();
      }
      if (changes[LLM_SETTINGS_KEY]) {
        llmSettings = normalizeLlmSettings(changes[LLM_SETTINGS_KEY].newValue);
      }
      if (changes[LLM_CACHE_KEY]) {
        const rawCache = changes[LLM_CACHE_KEY].newValue;
        llmCache = rawCache && typeof rawCache === "object" && !Array.isArray(rawCache) ? rawCache : {};
        renderLlmCacheCount();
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
      setStatus(els.llmStatus, parsedHeaders.error, true);
      return;
    }

    if (next.enabled) {
      if (!next.endpoint) {
        setStatus(els.llmStatus, "请填写接口地址", true);
        return;
      }
      if (!next.model) {
        setStatus(els.llmStatus, "请填写模型名称", true);
        return;
      }
      let pattern;
      try {
        pattern = getOriginPattern(next.endpoint);
      } catch (error) {
        setStatus(els.llmStatus, error.message, true);
        return;
      }
      if (chrome.permissions && typeof chrome.permissions.request === "function") {
        let granted = false;
        try {
          granted = await chrome.permissions.request({ origins: [pattern] });
        } catch (error) {
          setStatus(els.llmStatus, `请求域名访问权限失败：${error.message}`, true);
          return;
        }
        if (!granted) {
          setStatus(els.llmStatus, "未授权访问该接口域名，设置未保存", true);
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
      setStatus(els.llmStatus, `保存失败：${error.message}`, true);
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

    setStatus(els.llmStatus, next.enabled ? "已保存并启用" : "已保存（未启用）", false);
  });

  els.llmTest.addEventListener("click", () => {
    if (!llmSettings.enabled || !isLlmConfigured(llmSettings)) {
      setStatus(els.llmStatus, "请先保存并启用设置", true);
      return;
    }
    setStatus(els.llmStatus, "正在测试连接…", false);
    els.llmTest.disabled = true;
    chrome.runtime.sendMessage({ type: "githubcn:llm-test" }, (response) => {
      els.llmTest.disabled = false;
      const lastError = chrome.runtime.lastError;
      if (lastError) {
        setStatus(els.llmStatus, `无法连接扩展后台：${lastError.message || "未知错误"}`, true);
        return;
      }
      if (!response) {
        setStatus(els.llmStatus, "扩展后台没有响应，请重试", true);
        return;
      }
      if (response.ok) {
        setStatus(els.llmStatus, `连接成功：Issues → ${response.translation}`, false);
      } else {
        setStatus(els.llmStatus, response.error || "测试失败", true);
      }
    });
  });

  els.llmClearCache.addEventListener("click", async () => {
    try {
      await new Promise((resolve, reject) => {
        storage.set({ [LLM_CACHE_KEY]: {} }, () => {
          const error = chrome.runtime.lastError;
          if (error) reject(new Error(error.message || String(error)));
          else resolve();
        });
      });
      llmCache = {};
      renderLlmCacheCount();
      setStatus(els.llmStatus, "已清除 LLM 翻译缓存", false);
    } catch (error) {
      setStatus(els.llmStatus, `清除缓存失败：${error.message}`, true);
    }
  });

  els.addForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const key = normalizeKey(els.addKey.value);
    const value = normalizeKey(els.addValue.value);
    if (!key || !value) {
      setStatus(els.addStatus, "原文和译文都不能为空", true);
      return;
    }
    if (key === value) {
      setStatus(els.addStatus, "译文不能与原文相同", true);
      return;
    }
    const existed = entries.some(([existingKey]) => existingKey === key);
    try {
      await persist([...entries, [key, value]]);
      els.addKey.value = "";
      els.addValue.value = "";
      setStatus(els.addStatus, existed ? "已更新词条" : "已保存词条", false);
    } catch (error) {
      setStatus(els.addStatus, `保存失败：${error.message}`, true);
    }
  });

  els.listBody.addEventListener("click", async (event) => {
    const target = event.target;
    if (!target || !target.classList || !target.classList.contains("row-delete")) return;
    const key = target.dataset.key;
    try {
      await persist(entries.filter(([existingKey]) => existingKey !== key));
    } catch (error) {
      setStatus(els.addStatus, `删除失败：${error.message}`, true);
    }
  });

  els.importMerge.addEventListener("click", async () => {
    const imported = parseEntriesText(els.importText.value);
    if (imported.length === 0) {
      setStatus(els.ioStatus, "没有识别到有效词条，请检查格式", true);
      return;
    }
    try {
      await persist([...entries, ...imported]);
      els.importText.value = "";
      setStatus(els.ioStatus, `已合并导入 ${imported.length} 条词条`, false);
    } catch (error) {
      setStatus(els.ioStatus, `导入失败：${error.message}`, true);
    }
  });

  els.importReplace.addEventListener("click", async () => {
    const imported = parseEntriesText(els.importText.value);
    if (imported.length === 0) {
      setStatus(els.ioStatus, "没有识别到有效词条，请检查格式", true);
      return;
    }
    try {
      await persist(imported);
      els.importText.value = "";
      setStatus(els.ioStatus, `已替换为 ${imported.length} 条词条`, false);
    } catch (error) {
      setStatus(els.ioStatus, `导入失败：${error.message}`, true);
    }
  });

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // 继续尝试降级方案
    }
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.setAttribute("readonly", "");
    helper.style.position = "fixed";
    helper.style.opacity = "0";
    document.body.appendChild(helper);
    if (typeof helper.select === "function") helper.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    helper.remove();
    return ok;
  }

  els.copySnippet.addEventListener("click", async () => {
    if (entries.length === 0) {
      setStatus(els.ioStatus, "还没有个人词条可以导出", true);
      return;
    }
    const text = formatEntries(entries) + "\n";
    const ok = await copyText(text);
    setStatus(
      els.ioStatus,
      ok
        ? `已复制 ${entries.length} 条词条代码，可粘贴到 src/js/translations.js`
        : "复制失败，请检查浏览器剪贴板权限",
      !ok
    );
  });

  els.copyJson.addEventListener("click", async () => {
    if (entries.length === 0) {
      setStatus(els.ioStatus, "还没有个人词条可以导出", true);
      return;
    }
    const ok = await copyText(JSON.stringify(entries, null, 2));
    setStatus(els.ioStatus, ok ? `已复制 ${entries.length} 条词条的 JSON` : "复制失败，请检查浏览器剪贴板权限", !ok);
  });

  els.downloadJson.addEventListener("click", () => {
    if (entries.length === 0) {
      setStatus(els.ioStatus, "还没有个人词条可以导出", true);
      return;
    }
    const blob = new Blob([JSON.stringify(entries, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "githubcn-user-dictionary.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(els.ioStatus, `已下载 ${entries.length} 条词条`, false);
  });

  load();
})();

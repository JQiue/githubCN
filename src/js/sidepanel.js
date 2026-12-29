(function () {
  const {
    USER_DICTIONARY_KEY,
    DISPLAY_KEY,
    displaySettings,
    normalizeKey,
    sanitizeUserEntries,
    formatEntries,
    parseEntriesText,
  } = globalThis.GithubCN;

  const storage = chrome.storage.local;
  const els = {
    addForm: document.getElementById("add-form"),
    addKey: document.getElementById("add-key"),
    addValue: document.getElementById("add-value"),
    addStatus: document.getElementById("add-status"),
    count: document.getElementById("count"),
    openSettings: document.getElementById("open-settings"),
    empty: document.getElementById("empty"),
    list: document.getElementById("list"),
    copySnippet: document.getElementById("copy-snippet"),
    copyJson: document.getElementById("copy-json"),
    downloadJson: document.getElementById("download-json"),
    importText: document.getElementById("import-text"),
    importMerge: document.getElementById("import-merge"),
    importReplace: document.getElementById("import-replace"),
    ioStatus: document.getElementById("io-status"),
  };

  let entries = [];
  let display = displaySettings();
  const pause = document.getElementById("pause");
  const bilingual = document.getElementById("bilingual");
  const technical = document.getElementById("technical");
  const displayStatus = document.getElementById("display-status");

  function showDisplay(value) {
    display = displaySettings(value);
    pause.textContent = display.paused ? "恢复汉化" : "暂停汉化";
    technical.checked = display.technical;
    bilingual.checked = display.mode === "bilingual";
  }

  async function changeDisplay(change) {
    try {
      await storage.set({ [DISPLAY_KEY]: { ...display, ...change } });
      setStatus(displayStatus, "");
    } catch (error) {
      showDisplay(display);
      setStatus(displayStatus, error.message, true);
    }
  }

  technical.addEventListener("change", () => changeDisplay({ technical: technical.checked }));
  pause.addEventListener("click", () => changeDisplay({ paused: !display.paused }));
  bilingual.addEventListener("change", () => changeDisplay({
    mode: bilingual.checked ? "bilingual" : "chinese",
  }));

  function setStatus(element, text, isError) {
    element.textContent = text || "";
    element.classList.toggle("error", Boolean(isError));
  }

  function makeEntryRow(key, value) {
    const item = document.createElement("li");
    item.className = "entry";

    const textBox = document.createElement("div");
    textBox.className = "entry-text";
    const keyLine = document.createElement("div");
    keyLine.className = "entry-key";
    keyLine.textContent = key;
    const valueLine = document.createElement("div");
    valueLine.className = "entry-value";
    valueLine.textContent = value;
    textBox.appendChild(keyLine);
    textBox.appendChild(valueLine);

    const actions = document.createElement("div");
    actions.className = "entry-actions";

    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "row-action";
    editButton.dataset.action = "edit";
    editButton.dataset.key = key;
    editButton.textContent = "编辑";

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "row-action danger";
    deleteButton.dataset.action = "delete";
    deleteButton.dataset.key = key;
    deleteButton.textContent = "删除";

    actions.appendChild(editButton);
    actions.appendChild(deleteButton);
    item.appendChild(textBox);
    item.appendChild(actions);
    return item;
  }

  function render() {
    els.count.textContent = String(entries.length);
    els.empty.hidden = entries.length > 0;
    els.list.textContent = "";
    for (const [key, value] of entries) {
      els.list.appendChild(makeEntryRow(key, value));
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
    storage.get([USER_DICTIONARY_KEY, DISPLAY_KEY], (result) => {
      showDisplay(result?.[DISPLAY_KEY]);
      entries = sanitizeUserEntries(result && result[USER_DICTIONARY_KEY]);
      render();
    });
  }

  if (chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes[DISPLAY_KEY]) showDisplay(changes[DISPLAY_KEY].newValue);
      if (!changes[USER_DICTIONARY_KEY]) return;
      entries = sanitizeUserEntries(changes[USER_DICTIONARY_KEY].newValue);
      render();
    });
  }

  els.openSettings.addEventListener("click", () => {
    if (chrome.runtime && typeof chrome.runtime.openOptionsPage === "function") {
      chrome.runtime.openOptionsPage();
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

  els.list.addEventListener("click", async (event) => {
    const target = event.target;
    if (!target || !target.dataset || !target.dataset.action) return;
    const key = target.dataset.key;

    if (target.dataset.action === "edit") {
      const found = entries.find(([existingKey]) => existingKey === key);
      if (!found) return;
      els.addKey.value = found[0];
      els.addValue.value = found[1];
      setStatus(els.addStatus, "修改后点击保存词条", false);
      els.addValue.focus();
      return;
    }

    if (target.dataset.action === "delete") {
      try {
        await persist(entries.filter(([existingKey]) => existingKey !== key));
      } catch (error) {
        setStatus(els.addStatus, `删除失败：${error.message}`, true);
      }
    }
  });

  els.importMerge.addEventListener("click", async () => {
    const imported = parseEntriesText(els.importText.value);
    if (imported.length === 0) {
      setStatus(els.ioStatus, "没有识别到有效词条", true);
      return;
    }
    try {
      await persist([...entries, ...imported]);
      els.importText.value = "";
      setStatus(els.ioStatus, `已合并导入 ${imported.length} 条`, false);
    } catch (error) {
      setStatus(els.ioStatus, `导入失败：${error.message}`, true);
    }
  });

  els.importReplace.addEventListener("click", async () => {
    const imported = parseEntriesText(els.importText.value);
    if (imported.length === 0) {
      setStatus(els.ioStatus, "没有识别到有效词条", true);
      return;
    }
    try {
      await persist(imported);
      els.importText.value = "";
      setStatus(els.ioStatus, `已替换为 ${imported.length} 条`, false);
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
      setStatus(els.ioStatus, "暂无个人词条", true);
      return;
    }
    const ok = await copyText(formatEntries(entries) + "\n");
    setStatus(els.ioStatus, ok ? `已复制 ${entries.length} 条词条代码` : "复制失败", !ok);
  });

  els.copyJson.addEventListener("click", async () => {
    if (entries.length === 0) {
      setStatus(els.ioStatus, "暂无个人词条", true);
      return;
    }
    const ok = await copyText(JSON.stringify(entries, null, 2));
    setStatus(els.ioStatus, ok ? `已复制 ${entries.length} 条 JSON` : "复制失败", !ok);
  });

  els.downloadJson.addEventListener("click", () => {
    if (entries.length === 0) {
      setStatus(els.ioStatus, "暂无个人词条", true);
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
    setStatus(els.ioStatus, `已下载 ${entries.length} 条`, false);
  });

  load();
})();

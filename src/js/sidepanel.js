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

  const builtin = new Map(allData);
  let entries = [];

  function additions() {
    return entries.filter(([key]) => key.length >= 3 && !builtin.has(key));
  }
  const byId = (id) => document.getElementById(id);
  const tabs = [...document.querySelectorAll("[role=tab]")];
  function activate(selected) {
    for (const tab of tabs) {
      const active = tab === selected;
      tab.setAttribute("aria-selected", active);
      tab.tabIndex = active ? 0 : -1;
      byId(tab.getAttribute("aria-controls")).hidden = !active;
    }
  }
  tabs.forEach((tab, index) => {
    tab.onclick = () => activate(tab);
    tab.onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs.at(-1)
        : tabs[(index + step + tabs.length) % tabs.length];
      activate(next);
      next.focus();
    };
  });
  activate(tabs[0]);

  let display = displaySettings();
  const technical = byId("technical");
  const modes = [...document.querySelectorAll(".modes button")];

  function showDisplay(value) {
    display = displaySettings(value);
    technical.checked = display.technical;
    for (const button of modes) {
      button.setAttribute("aria-pressed", button.id === (display.paused ? "pause" : display.mode));
    }
  }

  async function changeDisplay(change) {
    try {
      await storage.set({ [DISPLAY_KEY]: { ...display, ...change } });
      setStatus(byId("display-status"), "");
    } catch (error) {
      showDisplay(display);
      setStatus(byId("display-status"), error.message, true);
    }
  }

  technical.onchange = () => changeDisplay({ technical: technical.checked });
  for (const button of modes) {
    button.onclick = () => changeDisplay(button.id === "pause"
      ? { paused: true } : { paused: false, mode: button.id });
  }

  function setStatus(element, text, isError) {
    element.textContent = text || "";
    element.classList.toggle("error", Boolean(isError));
  }

  // 表单可被复用。切换词条、关闭或手动输入后，过期响应不再操作表单。
  function bindSuggestion(button, getKey, input, status, onDraft) {
    let revision = 0;
    function invalidate() {
      revision++;
      button.disabled = false;
      setStatus(status, "");
    }
    input.addEventListener("input", invalidate);
    button.onclick = async () => {
      const key = normalizeKey(getKey());
      if (!key) {
        setStatus(status, "请先填写英文原文", true);
        return;
      }
      const request = ++revision;
      button.disabled = true;
      setStatus(status, "正在生成建议…");
      try {
        const result = await chrome.runtime.sendMessage({ type: "githubcn:llm-suggest", text: key });
        if (request !== revision || !button.isConnected) return;
        if (!result?.ok || !result.translation) throw new Error(result?.error || "未收到译文");
        input.value = result.translation;
        onDraft?.(input.value);
        if (!button.closest("[hidden]")) input.focus();
        setStatus(status, result.local ? "已匹配本地术语，请核对后保存" : "请核对译文后保存");
      } catch (error) {
        if (request === revision) setStatus(status, error.message, true);
      } finally {
        if (request === revision) button.disabled = false;
      }
    };
    return invalidate;
  }

  const resetSuggestion = bindSuggestion(byId("add-suggest"), () => els.addKey.value, els.addValue, els.addStatus);
  els.addKey.addEventListener("input", resetSuggestion);

  function iconButton(action, icon, label, key) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon" + (icon === "delete" ? " danger" : "");
    button.dataset.action = action;
    button.dataset.key = key;
    button.title = label;
    button.setAttribute("aria-label", label + " " + key);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(svg.namespaceURI, "use");
    use.setAttribute("href", "#" + icon);
    svg.append(use);
    button.append(svg);
    return button;
  }

  function showLibrary() {
    const query = byId("filter").value.trim().toLowerCase();
    els.list.replaceChildren();
    for (const [key, value] of entries) {
      if (![key, value].some((text) => text.toLowerCase().includes(query))) continue;
      const item = document.createElement("li");
      const text = document.createElement("div");
      const translation = document.createElement("div");
      translation.className = "entry-value";
      translation.textContent = value;
      text.append(key, translation);
      item.append(text, iconButton("edit", "edit", "编辑", key), iconButton("delete", "delete", "删除", key));
      els.list.append(item);
    }
    els.empty.hidden = !!els.list.childElementCount || !els.addForm.hidden;
    els.empty.textContent = query ? "没有匹配的词条" : "暂无个人词条。点击「新增」或前往「待翻译」扫描页面。";
  }

  byId("filter").oninput = () => {
    showLibrary();
    els.list.scrollTop = 0;
  };
  function editEntry(key, value) {
    resetSuggestion();
    els.addForm.hidden = false;
    els.addKey.value = key;
    els.addKey.readOnly = !!key;
    els.addValue.value = value;
    els.empty.hidden = true;
    setStatus(els.addStatus, "");
    (key ? els.addValue : els.addKey).focus();
  }
  function closeEntry() {
    resetSuggestion();
    els.addForm.hidden = true;
    setStatus(els.addStatus, "");
    showLibrary();
  }
  byId("new").onclick = () => editEntry("", "");
  byId("cancel-add").onclick = closeEntry;
  els.addForm.onkeydown = (event) => {
    if (event.key === "Escape" && !event.isComposing) closeEntry();
  };

  function render() {
    const added = additions().length;
    const overrides = entries.filter(([key]) => builtin.has(key)).length;
    byId("contribution-summary").textContent =
      "可新增 " + added + " 条，已内置 " + overrides + " 条，过短 " +
      (entries.length - added - overrides) + " 条。复制后请检查内容，再提交 PR。";
    byId("copy-new").disabled = !added;
    els.count.textContent = String(entries.length);
    showLibrary();
    review.update(entries);
  }

  async function persist(nextEntries) {
    const next = sanitizeUserEntries(nextEntries);
    await storage.set({ [USER_DICTIONARY_KEY]: next });
    entries = next;
    render();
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
      byId("filter").value = "";
      closeEntry();
      setStatus(els.addStatus, existed ? "已更新词条" : "已保存词条", false);
    } catch (error) {
      setStatus(els.addStatus, `保存失败：${error.message}`, true);
    }
  });

  els.list.addEventListener("click", async (event) => {
    const target = event.target.closest("button");
    if (!target || !target.dataset || !target.dataset.action) return;
    const key = target.dataset.key;

    if (target.dataset.action === "edit") {
      const found = entries.find(([existingKey]) => existingKey === key);
      if (!found) return;
      editEntry(...found);
      return;
    }

    if (target.dataset.action === "delete") {
      try {
        await persist(entries.filter(([existingKey]) => existingKey !== key));
        if (els.addKey.value === key) closeEntry();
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

  const review = globalThis.GithubCNReview({
    byId, iconButton, setStatus, bindSuggestion,
    save: (key, value) => persist([...entries, [key, value]]),
  });

  document.getElementById("copy-new").onclick = async () => {
    const rows = additions();
    if (!rows.length) return;
    const ok = await copyText(formatEntries(rows) + "\n");
    setStatus(document.getElementById("contribution-status"),
      ok ? "已复制 " + rows.length + " 条新增词条代码" : "复制失败", !ok);
  };

  const syncStatus = document.getElementById("sync-status");
  for (const id of ["upload", "pull", "remove-sync"]) {
    document.getElementById(id).onclick = async () => {
      try {
        const sync = globalThis.GithubCNSync;
        if (id === "upload") {
          if (!entries.length) throw new Error("暂无个人词条");
          if (!confirm("将全部个人词条交给浏览器同步并覆盖已有备份？")) return;
          await sync.upload(chrome.storage.sync, entries);
          setStatus(syncStatus, "已写入浏览器同步存储");
        } else if (id === "pull") {
          const remote = await sync.download(chrome.storage.sync);
          const merged = sanitizeUserEntries([...remote, ...entries]);
          const added = merged.length - entries.length;
          if (added) await persist(merged);
          setStatus(syncStatus, "已合并，新增 " + added + " 条");
        } else {
          if (!confirm("删除浏览器同步备份？本机词条将保留。")) return;
          await sync.clear(chrome.storage.sync);
          setStatus(syncStatus, "已删除同步备份");
        }
      } catch (error) {
        setStatus(syncStatus, error.message, true);
      }
    };
  }

  load();
})();

// 扫描结果和未提交的译文只保存在当前侧边栏中。
globalThis.GithubCNReview = function ({ byId, iconButton, setStatus, save }) {
  const rich = globalThis.GithubCNRich;
  const { normalizeKey } = globalThis.GithubCN;
  const storage = chrome.storage.local;
  const ignoredKey = "ignoredTerms";
  const list = byId("candidates");
  const status = byId("scan-status");
  const search = byId("find");
  const abbreviations = byId("abbreviations");
  const drafts = new Map();
  let terms = null;
  let source = null;
  let known = new Map();
  let dictionary = new Map();
  let ignored = new Set();
  let active = null;
  let enabled = false;
  let saving = false;

  function apply(values) {
    if ("llmSettings" in values) {
      const settings = values.llmSettings;
      enabled = Boolean(settings?.enabled && settings.endpoint && settings.model);
      const suggest = list.querySelector(".suggest");
      if (suggest) suggest.hidden = !enabled;
    }
    if (!(ignoredKey in values)) return;
    ignored = new Set(values[ignoredKey] || []);
    byId("ignored-count").textContent = ignored.size;
    byId("ignored").replaceChildren();
    for (const key of ignored) {
      const item = document.createElement("li");
      const text = document.createElement("div");
      rich.show(text, key);
      const restore = document.createElement("button");
      restore.textContent = "恢复";
      restore.onclick = () => changeIgnore(key, false);
      item.append(text, restore);
      byId("ignored").append(item);
    }
    render();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const values = {};
    for (const key of [ignoredKey, "llmSettings"]) {
      if (changes[key]) values[key] = changes[key].newValue;
    }
    apply(values);
  });
  const ready = storage.get([ignoredKey, "llmSettings"]).then(apply);

  async function changeIgnore(key, ignore) {
    const next = new Set(ignored);
    if (ignore) next.add(key);
    else next.delete(key);
    try {
      await storage.set({ [ignoredKey]: [...next] });
    } catch (error) {
      setStatus(byId(ignore ? "scan-status" : "ignore-status"), error.message, true);
    }
  }

  function pending() {
    return (terms || []).filter((key) => !known.has(key) && (!dictionary.has(key) || drafts.has(key) || key === active) && !ignored.has(key) &&
      (abbreviations.checked || !/^[A-Z]{2,10}$/.test(key)));
  }

  function filtered() {
    const query = normalizeKey(search.value).toLowerCase();
    return pending().filter((key) => rich.plain(key).toLowerCase().includes(query));
  }

  function open(key) {
    if (saving) return;
    active = key;
    render();
    const field = list.querySelector("form input");
    if (field) rich.focus(field);
  }

  function locateButton(key) {
    const button = iconButton("locate", "locate", "在页面中定位", key);
    button.onclick = async () => {
      const origin = source;
      if (!origin) return;
      button.disabled = true;
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id !== origin.tabId) throw new Error("请切回扫描时的标签页");
        const result = await chrome.tabs.sendMessage(origin.tabId, {
          type: "githubcn:locate", scanId: origin.scanId, key,
        }, { frameId: 0 }).catch(() => null);
        if (origin !== source) return;
        if (!result || result.error) throw new Error(result?.error || "页面已更新，请重新扫描");
        setStatus(status, "");
        const count = result.total > 1 ? result.index + "/" + result.total : "";
        button.dataset.position = count;
        button.title = count ? "定位下一处（" + count + "）" : "在页面中定位";
        button.setAttribute("aria-label", button.title + " " + rich.plain(key));
      } catch (error) {
        if (origin === source) setStatus(status, error.message, true);
      } finally {
        button.disabled = false;
      }
    };
    return button;
  }

  function editor(key) {
    const form = byId("editor").content.firstElementChild.cloneNode(true);
    const input = form.querySelector("input");
    const message = form.querySelector(".status");
    form.prepend(locateButton(key));
    rich.show(form.querySelector("strong"), key);
    rich.edit(input, key, drafts.get(key) || "");
    input.oninput = () => drafts.set(key, input.value);
    form.querySelector(".cancel").onclick = () => {
      if (saving) return;
      drafts.delete(key);
      open(null);
      [...list.querySelectorAll(".term")].find((button) => button.dataset.key === key)?.focus();
    };
    input.onkeydown = (event) => {
      if (event.isComposing) return;
      if (event.key === "Escape") form.querySelector(".cancel").click();
    };
    const { button } = globalThis.GithubCN.createSuggestion({
      getKey: () => key,
      input,
      setStatus: (text, error) => setStatus(message, text, error),
      onDraft: (value) => drafts.set(key, value),
    });
    button.hidden = !enabled;
    form.querySelector(".actions").prepend(button);
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (saving) return;
      const value = normalizeKey(input.value);
      if (!value || key === value) {
        setStatus(message, "译文不能为空或与原文相同", true);
        return;
      }
      if (!rich.preserves(key, value)) {
        setStatus(message, "译文缺少行内标记", true);
        return;
      }
      const keys = filtered();
      const next = keys[keys.indexOf(key) + 1];
      saving = true;
      try {
        await save(key, value);
        drafts.delete(key);
        active = next || null;
        setStatus(status, "");
        render();
        const field = list.querySelector("form input");
        if (field && !byId("pending").hidden) rich.focus(field);
      } catch (error) {
        setStatus(message, error.message, true);
      } finally {
        saving = false;
      }
    };
    return form;
  }

  function render() {
    const count = pending().length;
    const keys = filtered();
    if (!keys.includes(active)) active = null;
    byId("remaining").textContent = count;
    byId("clear-scan").disabled = !terms;
    byId("progress").textContent = "待翻译 " + count + " 条";
    const empty = byId("scan-empty");
    empty.hidden = !!keys.length;
    empty.textContent = !terms ? "尚未扫描" :
      count ? "没有匹配的候选词" : "暂无待翻译词条";
    list.replaceChildren();
    for (const key of keys) {
      const item = document.createElement("li");
      if (active === key) {
        item.append(editor(key));
      } else {
        const term = document.createElement("button");
        term.className = "term";
        term.dataset.key = key;
        rich.show(term, key);
        term.onclick = () => open(key);
        const add = iconButton("translate", "plus", "翻译", key);
        add.onclick = term.onclick;
        const ignore = iconButton("ignore", "close", "以后忽略", key);
        ignore.onclick = () => changeIgnore(key, true);
        item.append(term, locateButton(key), add, ignore);
      }
      list.append(item);
    }
  }

  search.oninput = () => {
    render();
    list.scrollTop = 0;
  };
  abbreviations.onchange = render;
  byId("clear-scan").onclick = () => {
    terms = null;
    source = null;
    active = null;
    search.value = "";
    drafts.clear();
    setStatus(status, "");
    render();
  };
  byId("scan").onclick = async () => {
    const scan = byId("scan");
    scan.disabled = true;
    try {
      await ready;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const scanId = crypto.randomUUID();
      const result = await chrome.tabs.sendMessage(tab.id, {
        type: "githubcn:collect", ignored: [...ignored], scanId,
      }, { frameId: 0 });
      if (!Array.isArray(result)) throw new Error();
      list.scrollTop = 0;
      source = { tabId: tab.id, scanId };
      terms = result;
      for (const key of drafts.keys()) if (!terms.includes(key)) drafts.delete(key);
      search.value = "";
      active = null;
      setStatus(status, "");
      render();
    } catch {
      setStatus(status, "无法扫描，请刷新 GitHub 页面后重试", true);
    } finally {
      scan.disabled = false;
    }
  };

  return {
    update(entries, builtin) {
      known = new Map(entries);
      dictionary = builtin;
      for (const [key] of entries) drafts.delete(key);
      if (!saving) render();
    },
  };
};

// 扫描结果和未提交的译文只保存在当前侧边栏中。
globalThis.GithubCNReview = function ({ byId, iconButton, setStatus, save }) {
  const { normalizeKey } = globalThis.GithubCN;
  const storage = chrome.storage.local;
  const ignoredKey = "ignoredTerms";
  const list = byId("candidates");
  const status = byId("scan-status");
  const search = byId("find");
  const abbreviations = byId("abbreviations");
  const drafts = new Map();
  let terms = null;
  let known = new Map();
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
      text.textContent = key;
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
    return (terms || []).filter((key) => !known.has(key) && !ignored.has(key) &&
      (abbreviations.checked || !/^[A-Z]{2,10}$/.test(key)));
  }

  function filtered() {
    const query = search.value.trim().toLowerCase();
    return pending().filter((key) => key.toLowerCase().includes(query));
  }

  function open(key) {
    if (saving) return;
    active = key;
    render();
    list.querySelector("form input")?.focus();
  }

  function editor(key) {
    const form = byId("editor").content.firstElementChild.cloneNode(true);
    const input = form.querySelector("input");
    const suggest = form.querySelector(".suggest");
    const message = form.querySelector(".status");
    form.querySelector("strong").textContent = key;
    input.value = drafts.get(key) || "";
    input.oninput = () => drafts.set(key, input.value);
    form.querySelector(".cancel").onclick = () => {
      if (saving) return;
      drafts.delete(key);
      open(null);
      [...list.querySelectorAll(".term")].find((button) => button.textContent === key)?.focus();
    };
    input.onkeydown = (event) => {
      if (event.isComposing) return;
      if (event.key === "Escape") form.querySelector(".cancel").click();
    };
    suggest.hidden = !enabled;
    suggest.onclick = async () => {
      suggest.disabled = true;
      const initial = input.value;
      setStatus(message, "正在生成建议…");
      try {
        const result = await chrome.runtime.sendMessage({ type: "githubcn:llm-suggest", text: key });
        if (!result?.ok) throw new Error(result?.error || "未收到译文");
        if (!form.isConnected) return;
        if (input.value === initial) {
          input.value = result.translation;
          drafts.set(key, input.value);
          input.focus();
        }
        setStatus(message, input.value === result.translation ? "请核对译文后保存" : "已保留手动输入的译文");
      } catch (error) {
        setStatus(message, error.message, true);
      } finally {
        suggest.disabled = false;
      }
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (saving) return;
      const value = normalizeKey(input.value);
      if (!value || key === value) {
        setStatus(message, "请输入与原文不同的译文", true);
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
        if (!byId("pending").hidden) list.querySelector("form input")?.focus();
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
    byId("progress").textContent = terms ? "待翻译 " + count + " 条 · 已保存 " +
      terms.filter((key) => known.has(key)).length + " 条" : "当前页面";
    const empty = byId("scan-empty");
    empty.hidden = !!keys.length;
    empty.textContent = !terms ? "扫描 GitHub 页面，查找未翻译的控件。" :
      count ? "没有匹配的候选词" : "暂无待翻译词条";
    list.replaceChildren();
    for (const key of keys) {
      const item = document.createElement("li");
      if (active === key) {
        item.append(editor(key));
      } else {
        const term = document.createElement("button");
        term.className = "term";
        term.textContent = key;
        term.onclick = () => open(key);
        const add = iconButton("translate", "plus", "翻译", key);
        add.onclick = term.onclick;
        const ignore = iconButton("ignore", "close", "以后忽略", key);
        ignore.onclick = () => changeIgnore(key, true);
        item.append(term, add, ignore);
      }
      list.append(item);
    }
  }

  search.oninput = render;
  abbreviations.onchange = render;
  byId("clear-scan").onclick = () => {
    terms = null;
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
      const result = await chrome.tabs.sendMessage(tab.id, {
        type: "githubcn:collect", ignored: [...ignored],
      }, { frameId: 0 });
      if (!Array.isArray(result)) throw new Error();
      terms = result;
      for (const key of drafts.keys()) if (!terms.includes(key)) drafts.delete(key);
      search.value = "";
      active = null;
      setStatus(status, "");
      render();
    } catch {
      setStatus(status, "请在 GitHub 页面打开侧边栏，刷新页面后重试", true);
    } finally {
      scan.disabled = false;
    }
  };

  return {
    update(entries) {
      known = new Map(entries);
      for (const key of known.keys()) drafts.delete(key);
      if (!saving) render();
    },
  };
};

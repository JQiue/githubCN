// GitHubCN 手动翻译小窗：选中英文后出现「译」按钮，点击即可填写并保存个人译文。
(function (root) {
  const { normalizeKey, toSelectionKey } = root.GithubCN;

  const HOST_ID = "githubcn-translator-root";

  const CSS = `
    .gcn-chip, .gcn-panel, .gcn-panel * { box-sizing: border-box; }
    .gcn-chip {
      position: fixed;
      transform: translateX(-50%);
      pointer-events: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      margin: 0;
      padding: 0;
      border: 1px solid #d0d7de;
      border-radius: 50%;
      background: #ffffff;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(31, 35, 40, 0.25);
    }
    .gcn-chip:hover { background: #f6f8fa; }
    .gcn-chip-icon {
      display: block;
      width: 18px;
      height: 18px;
      pointer-events: none;
    }
    .gcn-panel {
      position: fixed;
      pointer-events: auto;
      width: 304px;
      padding: 12px;
      border: 1px solid #d0d7de;
      border-radius: 10px;
      background: #ffffff;
      color: #1f2328;
      font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", sans-serif;
      box-shadow: 0 8px 24px rgba(140, 149, 159, 0.35);
      text-align: left;
    }
    .gcn-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
    .gcn-title { font-weight: 600; font-size: 13px; color: inherit; }
    .gcn-close {
      border: 0; background: transparent; color: #656d76; cursor: pointer;
      font-size: 16px; line-height: 1; padding: 2px 4px; border-radius: 4px;
    }
    .gcn-close:hover { background: rgba(175, 184, 193, 0.25); color: #1f2328; }
    .gcn-label { display: block; margin: 0 0 4px; font-size: 12px; color: #656d76; }
    .gcn-original {
      max-height: 66px; overflow: auto; margin-bottom: 8px; padding: 6px 8px;
      border: 1px solid #d0d7de; border-radius: 6px; background: #f6f8fa;
      color: #1f2328; font: 12px/1.5 ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
      white-space: pre-wrap; word-break: break-word;
    }
    .gcn-input {
      display: block; width: 100%; margin: 0; padding: 6px 8px;
      border: 1px solid #d0d7de; border-radius: 6px; background: #ffffff; color: #1f2328;
      font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", sans-serif;
      outline: none;
    }
    .gcn-input:focus { border-color: #0969da; box-shadow: 0 0 0 2px rgba(9, 105, 218, 0.25); }
    .gcn-status { min-height: 18px; margin-top: 6px; font-size: 12px; color: #1a7f37; }
    .gcn-status.gcn-error { color: #cf222e; }
    .gcn-actions { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
    .gcn-btn {
      padding: 5px 12px; border-radius: 6px; border: 1px solid #d0d7de;
      background: #f6f8fa; color: #1f2328; font-size: 12px; font-weight: 600; line-height: 1.4; cursor: pointer;
    }
    .gcn-btn:hover { background: #eaeef2; }
    .gcn-btn:disabled { opacity: 0.6; cursor: default; }
    .gcn-btn-primary { border-color: #1f883d; background: #1f883d; color: #ffffff; }
    .gcn-btn-primary:hover { background: #1a7f37; }
    .gcn-btn-danger { color: #cf222e; }
    .gcn-spacer { flex: 1; }
    .gcn-link {
      border: 0; background: transparent; color: #0969da; cursor: pointer;
      padding: 2px; font-size: 12px; line-height: 1.4;
    }
    .gcn-link:hover { text-decoration: underline; }
    [hidden] { display: none !important; }
    @media (prefers-color-scheme: dark) {
      .gcn-chip { background: #21262d; border-color: #30363d; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5); }
      .gcn-chip:hover { background: #30363d; }
      .gcn-panel { background: #161b22; color: #e6edf3; border-color: #30363d; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6); }
      .gcn-close { color: #8b949e; }
      .gcn-close:hover { background: rgba(110, 118, 129, 0.3); color: #e6edf3; }
      .gcn-label { color: #8b949e; }
      .gcn-original { background: #0d1117; color: #e6edf3; border-color: #30363d; }
      .gcn-input { background: #0d1117; color: #e6edf3; border-color: #30363d; }
      .gcn-btn { background: #21262d; color: #e6edf3; border-color: #30363d; }
      .gcn-btn:hover { background: #30363d; }
      .gcn-btn-primary { background: #238636; border-color: #2ea043; color: #ffffff; }
      .gcn-btn-primary:hover { background: #2ea043; }
      .gcn-btn-danger { color: #ff7b72; }
      .gcn-link { color: #4493f8; }
      .gcn-status { color: #3fb950; }
      .gcn-status.gcn-error { color: #ff7b72; }
    }
  `;

  function create(options) {
    if (typeof document === "undefined" || typeof document.createElement !== "function") {
      return null;
    }
    const existingHost = document.getElementById(HOST_ID);
    if (existingHost) existingHost.remove();

    function make(tag, props, children) {
      const node = document.createElement(tag);
      if (props) {
        for (const [name, value] of Object.entries(props)) {
          if (name === "className") node.className = value;
          else if (name === "text") node.textContent = value;
          else if (name === "hidden") node.hidden = Boolean(value);
          else if (name === "on") {
            for (const [eventName, handler] of Object.entries(value)) {
              node.addEventListener(eventName, handler);
            }
          } else {
            node.setAttribute(name, value);
          }
        }
      }
      for (const child of children || []) {
        if (typeof child === "string") node.appendChild(document.createTextNode(child));
        else if (child) node.appendChild(child);
      }
      return node;
    }

    const host = document.createElement("div");
    host.id = HOST_ID;
    host.style.setProperty("all", "initial", "important");
    for (const [prop, value] of [
      ["position", "fixed"],
      ["inset", "0"],
      ["pointer-events", "none"],
      ["z-index", "2147483647"],
    ]) {
      host.style.setProperty(prop, value, "important");
    }

    const shadow = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    const style = document.createElement("style");
    style.textContent = CSS;
    shadow.appendChild(style);

    let activeKey = null;
    let pendingSelection = null;
    let saving = false;
    let requestingLlm = false;
    let llmRequestId = 0;

    const iconUrl =
      root.chrome && root.chrome.runtime && typeof root.chrome.runtime.getURL === "function"
        ? root.chrome.runtime.getURL("img/icon-48.png")
        : "";
    const chip = make(
      "button",
      {
        className: "gcn-chip",
        type: "button",
        hidden: true,
        "aria-label": "翻译选中文本为中文",
        title: "GithubCN：添加 / 修改个人译文",
      },
      iconUrl
        ? [make("img", { className: "gcn-chip-icon", src: iconUrl, alt: "", "aria-hidden": "true", draggable: "false" })]
        : ["译"]
    );

    const originalEl = make("div", { className: "gcn-original" });
    const inputEl = make("input", {
      className: "gcn-input",
      type: "text",
      placeholder: "输入中文译文…",
      "aria-label": "中文译文",
      autocomplete: "off",
      spellcheck: "false",
    });
    const statusEl = make("div", { className: "gcn-status", "aria-live": "polite" });
    const saveBtn = make("button", {
      className: "gcn-btn gcn-btn-primary",
      type: "button",
      text: "保存",
    });
    const llmBtn = make("button", {
      className: "gcn-btn",
      type: "button",
      text: "LLM 建议",
      title: "让 LLM 生成译文草稿（需先在管理词库中配置并启用）",
    });
    const deleteBtn = make("button", {
      className: "gcn-btn gcn-btn-danger",
      type: "button",
      hidden: true,
      text: "删除",
      title: "删除个人译文",
      "aria-label": "删除个人译文",
    });
    const openOptionsBtn = make("button", {
      className: "gcn-link",
      type: "button",
      text: "管理词库",
      title: "打开 GithubCN 个人词库管理页",
    });
    const closeBtn = make("button", {
      className: "gcn-close",
      type: "button",
      "aria-label": "关闭翻译窗口",
      text: "×",
    });

    const panel = make("div", { className: "gcn-panel", role: "dialog", "aria-label": "GithubCN 翻译", hidden: true }, [
      make("div", { className: "gcn-header" }, [
        make("span", { className: "gcn-title", text: "GithubCN 翻译" }),
        closeBtn,
      ]),
      make("label", { className: "gcn-label", text: "原文（选中文本）" }),
      originalEl,
      make("label", { className: "gcn-label", text: "中文译文" }),
      inputEl,
      statusEl,
      make("div", { className: "gcn-actions" }, [
        saveBtn,
        llmBtn,
        deleteBtn,
        make("span", { className: "gcn-spacer" }),
        openOptionsBtn,
      ]),
    ]);

    shadow.appendChild(chip);
    shadow.appendChild(panel);
    (document.documentElement || document.body).appendChild(host);

    function setStatus(text, isError) {
      statusEl.textContent = text || "";
      statusEl.classList.toggle("gcn-error", Boolean(isError));
    }

    function isInsideUi(event) {
      if (event && typeof event.composedPath === "function") {
        return event.composedPath().includes(host);
      }
      return false;
    }

    function hideChip() {
      chip.hidden = true;
      pendingSelection = null;
    }

    function closePanel() {
      llmRequestId++;
      requestingLlm = false;
      panel.hidden = true;
      activeKey = null;
      llmBtn.disabled = false;
      saveBtn.disabled = false;
      deleteBtn.disabled = false;
      setStatus("");
    }

    function getSelectionInfo() {
      const getSelection = root.getSelection || (typeof window !== "undefined" && window.getSelection);
      const selection = typeof getSelection === "function" ? getSelection.call(root) : null;
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;

      const key = toSelectionKey(selection.toString());
      if (!key) return null;

      const range = selection.getRangeAt(0);
      const container = range.commonAncestorContainer;
      const element = container.nodeType === 1 ? container : container.parentElement;
      if (!element) return null;
      if (typeof element.closest === "function" && element.closest("input, textarea")) return null;
      if (options.isExcluded(element)) return null;

      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return null;
      return { key, rect };
    }

    function showChip(info) {
      pendingSelection = info;
      const viewportWidth = window.innerWidth || 1024;
      const viewportHeight = window.innerHeight || 768;
      const left = Math.max(24, Math.min(info.rect.left + info.rect.width / 2, viewportWidth - 24));
      const top = Math.max(8, Math.min(info.rect.bottom + 8, viewportHeight - 40));
      chip.style.left = `${Math.round(left)}px`;
      chip.style.top = `${Math.round(top)}px`;
      chip.hidden = false;
    }

    function updateChip() {
      if (!panel.hidden) {
        hideChip();
        return;
      }
      const info = getSelectionInfo();
      if (info) showChip(info);
      else hideChip();
    }

    function scheduleChipUpdate() {
      setTimeout(updateChip, 0);
    }

    function openPanel(info) {
      llmRequestId++;
      requestingLlm = false;
      activeKey = info.key;
      const userValue = options.getUserEntry(activeKey);
      const currentValue = userValue || options.getCurrentTranslation(activeKey) || "";

      hideChip();
      originalEl.textContent = activeKey;
      inputEl.value = currentValue;
      deleteBtn.hidden = !userValue;
      llmBtn.disabled = false;
      saveBtn.disabled = false;
      deleteBtn.disabled = false;
      setStatus("", false);
      panel.hidden = false;

      const viewportWidth = window.innerWidth || 1024;
      const viewportHeight = window.innerHeight || 768;
      const margin = 8;
      const panelRect = panel.getBoundingClientRect();
      const width = panelRect.width || 304;
      const height = panelRect.height || 190;
      const rect = info.rect;

      let left = rect.left + rect.width / 2 - width / 2;
      left = Math.max(margin, Math.min(left, viewportWidth - width - margin));

      let top = rect.bottom + 10;
      if (top + height + margin > viewportHeight) top = rect.top - height - 10;
      if (top < margin) top = Math.max(margin, viewportHeight - height - margin);

      panel.style.left = `${Math.round(left)}px`;
      panel.style.top = `${Math.round(top)}px`;
      if (typeof inputEl.focus === "function") inputEl.focus();
      if (typeof inputEl.select === "function") inputEl.select();
    }

    async function handleSave() {
      if (!activeKey || saving || requestingLlm) return;
      const value = normalizeKey(inputEl.value);
      if (!value) {
        setStatus("请输入译文", true);
        if (typeof inputEl.focus === "function") inputEl.focus();
        return;
      }
      if (value === activeKey) {
        setStatus("译文不能与原文相同", true);
        return;
      }
      saving = true;
      saveBtn.disabled = true;
      try {
        await options.saveEntry(activeKey, value);
        closePanel();
      } catch {
        setStatus("保存失败，请重试", true);
      } finally {
        saving = false;
        saveBtn.disabled = false;
      }
    }

    async function handleDelete() {
      if (!activeKey || saving || requestingLlm) return;
      saving = true;
      deleteBtn.disabled = true;
      try {
        await options.deleteEntry(activeKey);
        closePanel();
      } catch {
        setStatus("删除失败，请重试", true);
      } finally {
        saving = false;
        deleteBtn.disabled = false;
      }
    }

    async function handleLlmSuggest() {
      if (!activeKey || saving || requestingLlm) return;
      if (typeof options.getLlmSuggestion !== "function") return;

      const requestKey = activeKey;
      const requestId = ++llmRequestId;
      requestingLlm = true;
      llmBtn.disabled = true;
      saveBtn.disabled = true;
      deleteBtn.disabled = true;
      setStatus("正在请求 LLM 建议…", false);

      try {
        const result = await options.getLlmSuggestion(requestKey);
        if (activeKey !== requestKey || requestId !== llmRequestId) return;
        if (!result || !result.translation) {
          setStatus("LLM 没有返回可用的译文", true);
          return;
        }
        inputEl.value = result.translation;
        setStatus(
          result.cached ? "已填入 LLM 建议（来自缓存），请确认后保存" : "已填入 LLM 建议，请确认后保存",
          false
        );
        if (typeof inputEl.focus === "function") inputEl.focus();
      } catch (error) {
        if (activeKey !== requestKey || requestId !== llmRequestId) return;
        setStatus(error && error.message ? error.message : "LLM 请求失败，请检查设置", true);
      } finally {
        if (requestId === llmRequestId) {
          requestingLlm = false;
          llmBtn.disabled = false;
          saveBtn.disabled = false;
          deleteBtn.disabled = false;
        }
      }
    }

    chip.addEventListener("mousedown", (event) => event.preventDefault());
    chip.addEventListener("click", (event) => {
      event.preventDefault();
      const info = pendingSelection || getSelectionInfo();
      if (info) openPanel(info);
    });

    closeBtn.addEventListener("click", closePanel);
    saveBtn.addEventListener("click", handleSave);
    llmBtn.addEventListener("click", handleLlmSuggest);
    deleteBtn.addEventListener("click", handleDelete);
    openOptionsBtn.addEventListener("click", () => {
      if (typeof options.openDictionary === "function") options.openDictionary();
      closePanel();
    });

    inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        handleSave();
      } else if (event.key === "Escape") {
        event.preventDefault();
        closePanel();
      }
    });

    document.addEventListener("mouseup", (event) => {
      if (isInsideUi(event)) return;
      scheduleChipUpdate();
    }, true);
    document.addEventListener("keyup", (event) => {
      if (isInsideUi(event)) return;
      scheduleChipUpdate();
    }, true);

    document.addEventListener("mousedown", (event) => {
      if (panel.hidden || isInsideUi(event)) return;
      closePanel();
    }, true);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (!panel.hidden) closePanel();
      else hideChip();
    });

    const onViewportChange = (event) => {
      if (isInsideUi(event)) return;
      hideChip();
      if (!panel.hidden) closePanel();
    };
    root.addEventListener("scroll", onViewportChange, true);
    root.addEventListener("resize", onViewportChange);

    for (const eventName of ["turbo:before-render", "turbo:load", "pjax:end"]) {
      document.addEventListener(eventName, () => {
        hideChip();
        if (!panel.hidden) closePanel();
      });
    }

    return { host, closePanel, hideChip };
  }

  root.GithubCNUI = { create };
})(globalThis);

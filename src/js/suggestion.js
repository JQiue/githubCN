// 侧边栏和页面 Shadow DOM 共用按钮、样式与请求状态。
(function (root) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    button.suggest {
      display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      padding: 0 4px; min-height: 30px; border: 0; border-radius: 6px;
      background: transparent; color: #0969da; cursor: pointer; white-space: nowrap;
      font: 500 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
    }
    button.suggest:hover { background: rgba(9, 105, 218, .08); }
    button.suggest:disabled { cursor: default; opacity: .65; }
    button.suggest svg {
      width: 16px; height: 16px; fill: none; stroke: currentColor;
      stroke-width: 1.65; stroke-linecap: round; stroke-linejoin: round;
    }
    @media (prefers-color-scheme: dark) {
      button.suggest { color: #58a6ff; }
      button.suggest:hover { background: rgba(88, 166, 255, .12); }
    }
  `);

  function createSuggestion({ scope = document, input, getKey, setStatus, onDraft, onBusy }) {
    if (!scope.adoptedStyleSheets.includes(sheet)) {
      scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
    }
    const button = document.createElement("button");
    button.className = "suggest";
    button.type = "button";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", "M8 4q1 7 7 7-6 0-7 7-1-7-7-7 6 0 7-7ZM16 1v6m-3-3h6");
    svg.append(path);
    const label = document.createTextNode("AI 建议");
    button.append(svg, label);

    let revision = 0;
    function busy(value) {
      button.disabled = value;
      label.data = value ? "生成中…" : "AI 建议";
      onBusy?.(value);
    }
    // 切换词条或手动输入后，迟到的响应不能覆盖新内容。
    function reset() {
      revision++;
      if (button.disabled) busy(false);
      setStatus("");
    }
    input.addEventListener("input", reset);
    button.onclick = async () => {
      const key = root.GithubCN.normalizeKey(getKey());
      if (!key) {
        setStatus("英文原文不能为空", true);
        return;
      }
      const request = ++revision;
      busy(true);
      setStatus("");
      try {
        const result = await chrome.runtime.sendMessage({ type: "githubcn:llm-suggest", text: key });
        if (request !== revision || !button.isConnected) return;
        if (!result?.ok || !result.translation) throw new Error(result?.error || "未收到译文");
        root.GithubCNRich.edit(input, key, result.translation, scope);
        onDraft?.(input.value);
        if (!button.closest("[hidden]")) root.GithubCNRich.focus(input);
      } catch (error) {
        if (request === revision) setStatus(error.message, true);
      } finally {
        if (request === revision) busy(false);
      }
    };
    return { button, reset };
  }

  root.GithubCN.createSuggestion = createSuggestion;
})(globalThis);

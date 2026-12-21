// GitHubCN 内容按需翻译：在 README / Issue / Pull Request 页面添加跟随内容的悬浮按钮，
// 点击后通过 LLM 翻译正文（含评论、标题），保留行内代码/链接/强调等结构，
// 支持一键切换原文/译文，并按段落缓存。
(function () {
  const BLOCK_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, td, th, summary, figcaption";
  const ATOMIC_TAGS = new Set(["code", "kbd", "img", "br", "svg", "input", "button", "hr"]);
  const WRAPPER_TAGS = new Set(["a", "strong", "em", "b", "i", "del", "s", "u", "sup", "sub", "mark", "small"]);
  const MAX_BLOCK_CHARS = 3000;
  const CHUNK_MAX_BLOCKS = 6;
  const CHUNK_MAX_CHARS = 2000;
  const TOKEN_PATTERN = /⟦(\/?)(\d+)⟧/g;

  let llmEnabled = false;
  let active = null;
  let scanTimer = null;
  let positionFrame = null;

  function loadLlmEnabled() {
    const storage = globalThis.chrome && globalThis.chrome.storage ? globalThis.chrome.storage : null;
    if (!storage || !storage.local) return;

    const apply = (settings) => {
      llmEnabled = Boolean(
        settings &&
          settings.enabled &&
          String(settings.endpoint || "").trim() &&
          String(settings.model || "").trim()
      );
      updateToolbar();
    };

    try {
      storage.local.get(["llmSettings"], (result) => apply(result && result.llmSettings));
      if (storage.onChanged && storage.onChanged.addListener) {
        storage.onChanged.addListener((changes, areaName) => {
          if (areaName !== "local" || !changes.llmSettings) return;
          apply(changes.llmSettings.newValue);
        });
      }
    } catch {
      // 存储不可用时保持禁用
    }
  }

  function findReadmeContainer() {
    const direct = document.querySelector(
      "#readme .markdown-body, [data-testid='readme'] .markdown-body, .readme .markdown-body"
    );
    if (direct) return direct;
    if (/^\/[^/]+\/[^/]+\/?$/.test(location.pathname)) {
      const article = document.querySelector("article.markdown-body");
      if (article && !article.closest(".comment-body")) return article;
    }
    return null;
  }

  function detectContext() {
    const path = location.pathname;
    if (/^\/[^/]+\/[^/]+\/issues\/\d+(\/|$)/.test(path)) {
      return { mode: "issue", baseLabel: "翻译 Issue" };
    }
    if (/^\/[^/]+\/[^/]+\/pull\/\d+(\/|$)/.test(path)) {
      return { mode: "pull", baseLabel: "翻译 Pull Request" };
    }
    const readme = findReadmeContainer();
    if (readme) return { mode: "readme", baseLabel: "翻译 README", container: readme };
    return null;
  }

  function isVisible(element) {
    if (!element || !element.isConnected) return false;
    if (typeof element.getClientRects === "function" && element.getClientRects().length === 0) return false;
    return true;
  }

  function getMarkdownContainers() {
    return Array.from(document.querySelectorAll(".markdown-body")).filter((element) => {
      if (!isVisible(element)) return false;
      if (element.parentElement && element.parentElement.closest(".markdown-body")) return false;
      if (element.closest("pre, code")) return false;
      return true;
    });
  }

  function findIssueTitle() {
    const candidates = document.querySelectorAll("bdi.js-issue-title, .js-issue-title, .markdown-title");
    for (const element of candidates) {
      if (element.closest(".markdown-body")) continue;
      if (!isVisible(element)) continue;
      return element;
    }
    return null;
  }

  function serializeBlock(block) {
    const tokens = [];
    let text = "";
    let invalid = false;

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = node.nodeValue || "";
        if (value.includes("⟦") || value.includes("⟧")) invalid = true;
        text += value;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      if (node.matches && node.matches("a.anchor")) return;
      const tag = node.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "svg" || tag === "template") return;

      if (ATOMIC_TAGS.has(tag)) {
        const id = tokens.length;
        tokens.push({ type: "atomic", node: node.cloneNode(true) });
        text += `⟦${id}⟧`;
        return;
      }

      if (WRAPPER_TAGS.has(tag)) {
        const id = tokens.length;
        tokens.push({ type: "wrapper", node: node.cloneNode(false) });
        text += `⟦${id}⟧`;
        for (const child of node.childNodes) walk(child);
        text += `⟦/${id}⟧`;
        return;
      }

      for (const child of node.childNodes) walk(child);
    }

    for (const child of block.childNodes) walk(child);
    if (invalid) return null;

    const normalized = text.replace(/\s+/g, " ").trim();
    if (!normalized) return null;
    return { text: normalized, tokens };
  }

  function collectEntries(containers, startId = 0) {
    let nextId = startId;
    const entries = [];

    for (const container of containers) {
      if (!isVisible(container)) continue;
      const blocks = Array.from(container.querySelectorAll(BLOCK_SELECTOR));
      for (const block of blocks) {
        if (block.closest("pre, code, .anchor, svg, [hidden]")) continue;
        if (block.querySelector(BLOCK_SELECTOR)) continue;

        const serialized = serializeBlock(block);
        if (!serialized) continue;
        const { text, tokens } = serialized;
        if (text.length > MAX_BLOCK_CHARS) continue;
        if (!/[A-Za-z]/.test(text.replace(/⟦\/?\d+⟧/g, ""))) continue;

        entries.push({ id: String(nextId++), block, text, tokens });
      }
    }
    return entries;
  }

  function collectActiveEntries() {
    if (!active) return [];
    if (active.mode === "readme") {
      return collectEntries([active.container], 0);
    }

    const entries = [];
    const title = findIssueTitle();
    if (title) {
      const serialized = serializeBlock(title);
      if (
        serialized &&
        serialized.text.length <= MAX_BLOCK_CHARS &&
        /[A-Za-z]/.test(serialized.text.replace(/⟦\/?\d+⟧/g, ""))
      ) {
        entries.push({ id: "0", block: title, text: serialized.text, tokens: serialized.tokens });
      }
    }
    return entries.concat(collectEntries(getMarkdownContainers(), entries.length));
  }

  function rebuildBlock(translatedText, tokens) {
    const fragment = document.createDocumentFragment();
    const stack = [];
    const used = new Set();
    let container = fragment;
    let lastIndex = 0;

    const appendText = (value) => {
      if (value) container.appendChild(document.createTextNode(value));
    };

    TOKEN_PATTERN.lastIndex = 0;
    let match;
    while ((match = TOKEN_PATTERN.exec(translatedText))) {
      appendText(translatedText.slice(lastIndex, match.index));
      lastIndex = TOKEN_PATTERN.lastIndex;

      const closing = match[1] === "/";
      const id = Number(match[2]);
      const token = tokens[id];
      if (!token) return null;

      if (closing) {
        if (token.type !== "wrapper") return null;
        if (stack.length === 0 || stack[stack.length - 1].id !== id) return null;
        stack.pop();
        container = stack.length > 0 ? stack[stack.length - 1].node : fragment;
      } else {
        if (used.has(id)) return null;
        used.add(id);
        if (token.type === "atomic") {
          container.appendChild(token.node.cloneNode(true));
        } else {
          const clone = token.node.cloneNode(false);
          container.appendChild(clone);
          stack.push({ id, node: clone });
          container = clone;
        }
      }
    }

    appendText(translatedText.slice(lastIndex));
    if (stack.length !== 0) return null;
    if (used.size !== tokens.length) return null;
    return fragment;
  }

  function requestChunk(blocks) {
    return new Promise((resolve, reject) => {
      const runtime = globalThis.chrome && globalThis.chrome.runtime;
      if (!runtime || typeof runtime.sendMessage !== "function") {
        reject(new Error("当前环境不支持 LLM 翻译"));
        return;
      }
      try {
        runtime.sendMessage({ type: "githubcn:readme-translate", blocks }, (response) => {
          const lastError = runtime.lastError;
          if (lastError) {
            reject(new Error(`无法连接扩展后台：${lastError.message || "未知错误"}`));
            return;
          }
          if (!response) {
            reject(new Error("扩展后台没有响应，请刷新页面后重试"));
            return;
          }
          if (response.ok) resolve(response.translations || {});
          else reject(new Error(response.error || "内容翻译失败"));
        });
      } catch (error) {
        reject(new Error(`内容翻译失败：${error && error.message ? error.message : "未知错误"}`));
      }
    });
  }

  function setStatus(text, isError) {
    if (!active || !active.statusEl) return;
    active.statusEl.textContent = text || "";
    active.statusEl.hidden = !text;
    active.statusEl.style.color = isError
      ? "var(--fgColor-danger, #cf222e)"
      : "var(--fgColor-muted, #656d76)";
    positionDock();
  }

  function updateToolbar() {
    if (!active) return;
    const { state, button, label, dock, baseLabel } = active;
    if (state === "translating") {
      label.textContent = "翻译中…";
      button.disabled = true;
    } else {
      button.disabled = false;
      if (state === "translated") label.textContent = "显示原文";
      else if (state === "original-shown") label.textContent = "显示译文";
      else label.textContent = baseLabel;
    }
    dock.hidden = !llmEnabled && state === "original";
    positionDock();
  }

  function getActiveRect() {
    if (!active) return null;
    if (active.mode === "readme") {
      if (!isVisible(active.container)) return null;
      return active.container.getBoundingClientRect();
    }

    const rects = [];
    const title = findIssueTitle();
    if (title) rects.push(title.getBoundingClientRect());
    for (const container of getMarkdownContainers()) {
      rects.push(container.getBoundingClientRect());
    }
    if (rects.length === 0) return null;

    const top = Math.min(...rects.map((rect) => rect.top));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    const right = Math.max(...rects.map((rect) => rect.right));
    const left = Math.min(...rects.map((rect) => rect.left));
    return { top, bottom, right, left };
  }

  function positionDock() {
    if (!active || !active.dock || !active.dock.isConnected) return;
    if (active.dock.hidden) return;

    const rect = getActiveRect();
    const viewportWidth = window.innerWidth || 1024;
    const viewportHeight = window.innerHeight || 768;
    const dockRect = active.dock.getBoundingClientRect();
    const width = dockRect.width || 140;
    const height = dockRect.height || 36;
    const margin = 12;
    const minTop = 72;

    if (!rect || rect.bottom <= minTop || rect.top >= viewportHeight) {
      active.dock.style.visibility = "hidden";
      return;
    }
    active.dock.style.visibility = "visible";

    // 优先放在正文右侧；屏幕不够宽时贴右边浮层显示，不插入正文 DOM
    let left = rect.right + 16;
    if (left + width + margin > viewportWidth) {
      left = Math.max(margin, viewportWidth - width - margin);
    }

    // 跟随内容：在内容可见范围内贴顶/贴底，内容离开视口时隐藏
    let top = rect.top + 16;
    if (top < minTop) top = minTop;
    const maxTop = rect.bottom - height - 12;
    if (top > maxTop) top = maxTop;
    if (top < 8) top = 8;

    active.dock.style.left = `${Math.round(left)}px`;
    active.dock.style.top = `${Math.round(top)}px`;
  }

  function schedulePositionDock() {
    if (positionFrame !== null) return;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (callback) => setTimeout(callback, 16);
    positionFrame = raf(() => {
      positionFrame = null;
      positionDock();
    });
  }

  function chunkEntries(entries) {
    const chunks = [];
    let current = [];
    let chars = 0;
    for (const entry of entries) {
      if (
        current.length > 0 &&
        (current.length >= CHUNK_MAX_BLOCKS || chars + entry.text.length > CHUNK_MAX_CHARS)
      ) {
        chunks.push(current);
        current = [];
        chars = 0;
      }
      current.push(entry);
      chars += entry.text.length;
    }
    if (current.length > 0) chunks.push(current);
    return chunks;
  }

  async function translateContent() {
    if (!active || active.state === "translating") return;
    const pathAtStart = active.path;
    const entries = collectActiveEntries();
    if (entries.length === 0) {
      setStatus("没有需要翻译的段落");
      return;
    }

    active.state = "translating";
    updateToolbar();

    const chunks = chunkEntries(entries);
    let doneBlocks = 0;
    let failedBlocks = 0;
    let lastError = "";

    for (let index = 0; index < chunks.length; index++) {
      if (!active || active.path !== pathAtStart) return;
      const chunk = chunks[index];
      setStatus(`正在翻译 ${doneBlocks}/${entries.length}…`);

      try {
        const translations = await requestChunk(chunk.map((entry) => ({ id: entry.id, text: entry.text })));
        for (const entry of chunk) {
          const translated = translations[entry.id];
          if (typeof translated !== "string" || !translated) {
            failedBlocks++;
            continue;
          }
          const fragment = rebuildBlock(translated, entry.tokens);
          if (!fragment) {
            failedBlocks++;
            continue;
          }
          const originalNodes = Array.from(entry.block.childNodes).map((node) => node.cloneNode(true));
          active.entries.set(entry.block, {
            originalNodes,
            translatedFragment: fragment.cloneNode(true),
          });
          entry.block.replaceChildren(fragment);
          doneBlocks++;
        }
      } catch (error) {
        failedBlocks += chunk.length;
        lastError = error && error.message ? error.message : "翻译失败";
      }
    }

    if (!active || active.path !== pathAtStart) return;

    if (doneBlocks > 0) {
      active.state = "translated";
      setStatus(
        failedBlocks > 0
          ? `已翻译 ${doneBlocks} 段，${failedBlocks} 段失败${lastError ? `：${lastError}` : ""}`
          : `已翻译 ${doneBlocks} 段`,
        failedBlocks > 0
      );
    } else {
      active.state = "original";
      setStatus(lastError || "翻译失败", true);
    }
    updateToolbar();
  }

  function toggleContent() {
    if (!active || active.state === "translating") return;

    if (active.state === "original") {
      translateContent();
      return;
    }

    if (active.state === "translated") {
      for (const [block, data] of active.entries) {
        if (!block.isConnected) continue;
        block.replaceChildren(...data.originalNodes.map((node) => node.cloneNode(true)));
      }
      active.state = "original-shown";
      updateToolbar();
      return;
    }

    if (active.state === "original-shown") {
      for (const [block, data] of active.entries) {
        if (!block.isConnected) continue;
        block.replaceChildren(data.translatedFragment.cloneNode(true));
      }
      active.state = "translated";
      updateToolbar();
    }
  }

  function createDock(context) {
    const dock = document.createElement("div");
    dock.className = "githubcn-content-dock";
    dock.style.cssText =
      "position:fixed;z-index:2147483646;display:flex;flex-direction:column;align-items:flex-end;gap:6px;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',sans-serif;font-size:13px;line-height:1.5;";

    const iconUrl =
      globalThis.chrome && globalThis.chrome.runtime && typeof globalThis.chrome.runtime.getURL === "function"
        ? globalThis.chrome.runtime.getURL("img/icon-48.png")
        : "";

    const button = document.createElement("button");
    button.type = "button";
    button.title = "GithubCN 内容翻译";
    button.style.cssText =
      "pointer-events:auto;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:6px 12px 6px 8px;border:1px solid var(--borderColor-default,#d0d7de);border-radius:999px;background:var(--button-default-bgColor-rest,#ffffff);color:var(--fgColor-default,#1f2328);box-shadow:0 4px 12px rgba(31,35,40,0.18);font-family:inherit;font-size:12px;font-weight:600;line-height:1.4;white-space:nowrap;";
    button.addEventListener("click", toggleContent);

    const label = document.createElement("span");
    label.textContent = context.baseLabel;
    if (iconUrl) {
      const icon = document.createElement("img");
      icon.src = iconUrl;
      icon.alt = "";
      icon.setAttribute("aria-hidden", "true");
      icon.style.cssText = "display:block;width:16px;height:16px;pointer-events:none;";
      button.appendChild(icon);
    }
    button.appendChild(label);

    const statusEl = document.createElement("span");
    statusEl.hidden = true;
    statusEl.style.cssText =
      "pointer-events:auto;max-width:220px;padding:4px 8px;border:1px solid var(--borderColor-default,#d0d7de);border-radius:6px;background:var(--bgColor-default,#ffffff);color:var(--fgColor-muted,#656d76);box-shadow:0 4px 12px rgba(31,35,40,0.12);font-size:12px;line-height:1.4;text-align:right;";

    dock.appendChild(button);
    dock.appendChild(statusEl);
    document.body.appendChild(dock);

    active = {
      path: location.pathname,
      mode: context.mode,
      baseLabel: context.baseLabel,
      container: context.container || null,
      dock,
      button,
      label,
      statusEl,
      state: "original",
      entries: new Map(),
    };
    updateToolbar();
  }

  function scan() {
    const context = detectContext();
    if (!context) {
      if (active && active.dock) active.dock.remove();
      active = null;
      return;
    }
    const sameTarget =
      active &&
      active.path === location.pathname &&
      active.mode === context.mode &&
      active.dock &&
      active.dock.isConnected &&
      (context.mode !== "readme" ||
        (active.container === context.container && active.container && active.container.isConnected));
    if (sameTarget) {
      updateToolbar();
      return;
    }
    if (active && active.dock) active.dock.remove();
    active = null;
    createDock(context);
  }

  function scheduleScan() {
    const targetAlive =
      active &&
      active.dock &&
      active.dock.isConnected &&
      active.path === location.pathname &&
      (active.mode !== "readme" || (active.container && active.container.isConnected));
    if (targetAlive) return;
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 400);
  }

  function init() {
    loadLlmEnabled();
    scan();
    window.addEventListener("resize", schedulePositionDock);
    window.addEventListener("scroll", schedulePositionDock, { passive: true });
    document.addEventListener("scroll", schedulePositionDock, { capture: true, passive: true });
    for (const eventName of ["turbo:load", "turbo:render", "turbo:frame-load", "pjax:end"]) {
      document.addEventListener(eventName, () => setTimeout(scan, 200));
    }
    if (document.body) {
      const observer = new MutationObserver(scheduleScan);
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  init();
})();

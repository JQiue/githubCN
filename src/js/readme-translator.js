// GitHubCN 内容按需翻译：
// - README 页面：一个悬浮按钮翻译整个 README；
// - Issue / Pull Request 页面：标题和每个正文/评论卡片各自拥有独立的翻译按钮；
// 翻译通过 LLM 完成，保留行内代码/链接/强调等结构，支持原文/译文切换，并按段落缓存。
(function () {
  const BLOCK_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, td, th, summary, figcaption";
  const ATOMIC_TAGS = new Set(["code", "kbd", "img", "br", "svg", "input", "button", "hr"]);
  const WRAPPER_TAGS = new Set(["a", "strong", "em", "b", "i", "del", "s", "u", "sup", "sub", "mark", "small"]);
  const MAX_BLOCK_CHARS = 3000;
  const CHUNK_MAX_BLOCKS = 6;
  const CHUNK_MAX_CHARS = 2000;
  const TOKEN_PATTERN = /⟦(\/?)(\d+)⟧/g;
  const EDITABLE_SELECTOR =
    "textarea, input, [contenteditable], [role='textbox'], .cm-editor, .cm-content, .CodeMirror, .monaco-editor";
  const CAN_HOVER =
    typeof window.matchMedia !== "function" || window.matchMedia("(hover: hover)").matches;

  let llmEnabled = false;
  let mode = null; // "readme" | "issue" | "pull" | null
  let pathKey = location.pathname;
  let items = [];
  let scanTimer = null;
  let positionFrame = null;
  let requestSeq = 0;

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
      for (const item of items) updateItemToolbar(item);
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

  function isVisible(element) {
    if (!element || !element.isConnected) return false;
    if (typeof element.getClientRects === "function" && element.getClientRects().length === 0) return false;
    return true;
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

  function detectMode() {
    const path = location.pathname;
    if (/^\/[^/]+\/[^/]+\/issues\/\d+(\/|$)/.test(path)) return "issue";
    if (/^\/[^/]+\/[^/]+\/pull\/\d+(\/|$)/.test(path)) return "pull";
    if (findReadmeContainer()) return "readme";
    return null;
  }

  function getMarkdownContainers() {
    return Array.from(document.querySelectorAll(".markdown-body")).filter((element) => {
      if (!isVisible(element)) return false;
      if (element.parentElement && element.parentElement.closest(".markdown-body")) return false;
      if (element.closest("pre, code")) return false;
      if (element.closest(EDITABLE_SELECTOR)) return false;
      if (element.closest("#readme, [data-testid='readme']")) return false;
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
      if (node.matches && node.matches(EDITABLE_SELECTOR)) return;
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

  function isTranslatableText(text) {
    return /[A-Za-z]/.test(text.replace(/⟦\/?\d+⟧/g, ""));
  }

  function collectEntries(container, startId = 0) {
    let nextId = startId;
    const entries = [];
    if (!isVisible(container)) return entries;

    const blocks = Array.from(container.querySelectorAll(BLOCK_SELECTOR));
    for (const block of blocks) {
      if (block.closest("pre, code, .anchor, svg, [hidden]")) continue;
      if (block.closest(EDITABLE_SELECTOR)) continue;
      if (block.querySelector(BLOCK_SELECTOR)) continue;

      const serialized = serializeBlock(block);
      if (!serialized) continue;
      const { text, tokens } = serialized;
      if (text.length > MAX_BLOCK_CHARS) continue;
      if (!isTranslatableText(text)) continue;

      entries.push({ id: String(nextId++), block, text, tokens });
    }
    return entries;
  }

  function collectItemEntries(item) {
    if (!item || !isVisible(item.container)) return [];
    if (item.container.closest(EDITABLE_SELECTOR)) return [];
    if (item.kind === "title") {
      const serialized = serializeBlock(item.container);
      if (!serialized) return [];
      if (serialized.text.length > MAX_BLOCK_CHARS) return [];
      if (!isTranslatableText(serialized.text)) return [];
      return [{ id: "0", block: item.container, text: serialized.text, tokens: serialized.tokens }];
    }
    return collectEntries(item.container, 0);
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

  function requestChunk(blocks, requestId) {
    return new Promise((resolve, reject) => {
      const runtime = globalThis.chrome && globalThis.chrome.runtime;
      if (!runtime || typeof runtime.sendMessage !== "function") {
        reject(new Error("当前环境不支持 LLM 翻译"));
        return;
      }
      try {
        runtime.sendMessage({ type: "githubcn:readme-translate", blocks, requestId }, (response) => {
          const lastError = runtime.lastError;
          if (lastError) {
            reject(new Error(`无法连接扩展后台：${lastError.message || "未知错误"}`));
            return;
          }
          if (!response) {
            reject(new Error("扩展后台没有响应，请刷新页面后重试"));
            return;
          }
          if (response.ok) {
            resolve(response.translations || {});
          } else {
            const error = new Error(response.error || "内容翻译失败");
            error.canceled = Boolean(response.canceled);
            reject(error);
          }
        });
      } catch (error) {
        reject(new Error(`内容翻译失败：${error && error.message ? error.message : "未知错误"}`));
      }
    });
  }

  function sendCancel(requestId) {
    const runtime = globalThis.chrome && globalThis.chrome.runtime;
    if (!requestId || !runtime || typeof runtime.sendMessage !== "function") return;
    try {
      runtime.sendMessage({ type: "githubcn:cancel", requestId });
    } catch {
      // 忽略取消失败
    }
  }

  function cancelItem(item) {
    if (!item || item.state !== "translating") return;
    item.cancelRequested = true;
    if (item.currentRequestId) sendCancel(item.currentRequestId);
  }

  const BUTTON_STYLE_BASE =
    "pointer-events:auto;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:6px 12px 6px 8px;border:1px solid var(--borderColor-default,#d0d7de);border-radius:999px;background:var(--button-default-bgColor-rest,#ffffff);color:var(--fgColor-default,#1f2328);box-shadow:0 4px 12px rgba(31,35,40,0.18);font-family:inherit;font-size:12px;font-weight:600;line-height:1.4;white-space:nowrap;";

  function applyButtonVariant(button, variant) {
    if (variant === "success") {
      button.style.cssText =
        BUTTON_STYLE_BASE +
        "border-color:var(--borderColor-success-emphasis,#1f883d);color:var(--fgColor-success,#1a7f37);";
    } else if (variant === "error") {
      button.style.cssText =
        BUTTON_STYLE_BASE +
        "border-color:var(--borderColor-danger-emphasis,#cf222e);color:var(--fgColor-danger,#cf222e);";
    } else {
      button.style.cssText = BUTTON_STYLE_BASE;
    }
  }

  function shouldShowDock(item) {
    if (item.state === "original" && !llmEnabled) return false;
    if (!CAN_HOVER) return true;
    if (item.state === "translating") return true;
    return Boolean(item.hoverContent || item.hoverDock);
  }

  function updateItemToolbar(item) {
    if (!item || !item.dock) return;
    const { state, button, labelEl, dock, baseLabel } = item;
    if (state === "translating") {
      labelEl.textContent = "取消";
      button.disabled = false;
      button.title = item.progressText || "取消翻译";
      applyButtonVariant(button, "neutral");
    } else {
      button.disabled = false;
      if (state === "translated") labelEl.textContent = "显示原文";
      else if (state === "original-shown") labelEl.textContent = "显示译文";
      else labelEl.textContent = baseLabel;

      if (item.errorMessage) {
        button.title = item.errorMessage;
        applyButtonVariant(button, "error");
      } else if (state === "translated" || state === "original-shown") {
        button.title = "GithubCN 内容翻译";
        applyButtonVariant(button, "success");
      } else {
        button.title = "GithubCN 内容翻译";
        applyButtonVariant(button, "neutral");
      }
    }
    dock.hidden = !shouldShowDock(item);
    dock.style.display = dock.hidden ? "none" : "flex";
    positionDock(item);
  }

  function clearHideTimer(item) {
    if (item.hideTimer) {
      clearTimeout(item.hideTimer);
      item.hideTimer = null;
    }
  }

  function scheduleHideDock(item) {
    clearHideTimer(item);
    item.hideTimer = setTimeout(() => {
      item.hideTimer = null;
      updateItemToolbar(item);
    }, 160);
  }

  function attachHover(item) {
    const onContentEnter = () => {
      item.hoverContent = true;
      clearHideTimer(item);
      updateItemToolbar(item);
    };
    const onContentLeave = () => {
      item.hoverContent = false;
      scheduleHideDock(item);
    };
    const onDockEnter = () => {
      item.hoverDock = true;
      clearHideTimer(item);
      updateItemToolbar(item);
    };
    const onDockLeave = () => {
      item.hoverDock = false;
      scheduleHideDock(item);
    };

    item.container.addEventListener("mouseenter", onContentEnter);
    item.container.addEventListener("mouseleave", onContentLeave);
    item.dock.addEventListener("mouseenter", onDockEnter);
    item.dock.addEventListener("mouseleave", onDockLeave);
    item.dispose = () => {
      clearHideTimer(item);
      item.container.removeEventListener("mouseenter", onContentEnter);
      item.container.removeEventListener("mouseleave", onContentLeave);
      item.dock.removeEventListener("mouseenter", onDockEnter);
      item.dock.removeEventListener("mouseleave", onDockLeave);
    };
  }

  function positionDock(item) {
    if (!item || !item.dock || !item.dock.isConnected) return;
    if (item.dock.hidden) return;

    const rect = isVisible(item.container) ? item.container.getBoundingClientRect() : null;
    const viewportWidth = window.innerWidth || 1024;
    const viewportHeight = window.innerHeight || 768;
    const dockRect = item.dock.getBoundingClientRect();
    const width = dockRect.width || 120;
    const height = dockRect.height || 34;
    const margin = 12;
    const minTop = 72;

    if (!rect || rect.bottom <= minTop || rect.top >= viewportHeight) {
      item.dock.style.visibility = "hidden";
      return;
    }
    item.dock.style.visibility = "visible";

    let left = rect.right + 16;
    if (left + width + margin > viewportWidth) {
      left = Math.max(margin, viewportWidth - width - margin);
    }

    let top = rect.top + 16;
    if (top < minTop) top = minTop;
    const maxTop = rect.bottom - height - 12;
    if (top > maxTop) top = maxTop;
    if (top < 8) top = 8;

    item.dock.style.left = `${Math.round(left)}px`;
    item.dock.style.top = `${Math.round(top)}px`;
  }

  function schedulePositionAll() {
    if (positionFrame !== null) return;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (callback) => setTimeout(callback, 16);
    positionFrame = raf(() => {
      positionFrame = null;
      for (const item of items) positionDock(item);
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

  async function translateItem(item) {
    if (!item || item.state === "translating" || !items.includes(item)) return;
    const entries = collectItemEntries(item);
    if (entries.length === 0) {
      item.errorMessage = "没有需要翻译的段落";
      updateItemToolbar(item);
      return;
    }

    item.cancelRequested = false;
    item.currentRequestId = null;
    item.errorMessage = "";
    item.progressText = "";
    item.entries.clear();
    item.state = "translating";
    updateItemToolbar(item);

    const chunks = chunkEntries(entries);
    let doneBlocks = 0;
    let failedBlocks = 0;
    let lastError = "";
    let canceled = false;

    for (let index = 0; index < chunks.length; index++) {
      if (item.cancelRequested || !items.includes(item) || !item.dock.isConnected) {
        canceled = item.cancelRequested;
        break;
      }
      const chunk = chunks[index];
      item.progressText = `正在翻译 ${doneBlocks}/${entries.length}…`;
      item.button.title = item.progressText;

      const requestId = `content-${Date.now()}-${++requestSeq}`;
      item.currentRequestId = requestId;
      try {
        const translations = await requestChunk(
          chunk.map((entry) => ({ id: entry.id, text: entry.text })),
          requestId
        );
        item.currentRequestId = null;
        if (item.cancelRequested || !items.includes(item) || !item.dock.isConnected) {
          canceled = item.cancelRequested;
          break;
        }
        for (const entry of chunk) {
          if (item.cancelRequested) {
            canceled = true;
            break;
          }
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
          item.entries.set(entry.block, {
            originalNodes,
            translatedFragment: fragment.cloneNode(true),
          });
          entry.block.replaceChildren(fragment);
          doneBlocks++;
        }
        if (canceled) break;
      } catch (error) {
        item.currentRequestId = null;
        if (item.cancelRequested || (error && error.canceled)) {
          canceled = true;
          break;
        }
        failedBlocks += chunk.length;
        lastError = error && error.message ? error.message : "翻译失败";
      }
    }

    if (!items.includes(item) || !item.dock.isConnected) return;

    if (canceled || item.cancelRequested) {
      // 取消时还原本次已经替换的段落，恢复到原文状态
      for (const [block, data] of item.entries) {
        if (!block.isConnected) continue;
        block.replaceChildren(...data.originalNodes.map((node) => node.cloneNode(true)));
      }
      item.entries.clear();
      item.cancelRequested = false;
      item.currentRequestId = null;
      item.errorMessage = "";
      item.progressText = "";
      item.state = "original";
      updateItemToolbar(item);
      return;
    }

    if (doneBlocks > 0) {
      item.state = "translated";
      item.errorMessage =
        failedBlocks > 0
          ? `已翻译 ${doneBlocks} 段，${failedBlocks} 段失败${lastError ? `：${lastError}` : ""}`
          : "";
      item.progressText = "";
    } else {
      item.state = "original";
      item.errorMessage = `翻译失败${failedBlocks > 0 ? `（${failedBlocks} 段）` : ""}${lastError ? `：${lastError}` : ""}`;
      item.progressText = "";
    }
    updateItemToolbar(item);
  }

  function toggleItem(item) {
    if (!item) return;
    if (item.state === "translating") {
      cancelItem(item);
      return;
    }

    if (item.state === "original") {
      translateItem(item);
      return;
    }

    if (item.state === "translated") {
      for (const [block, data] of item.entries) {
        if (!block.isConnected) continue;
        block.replaceChildren(...data.originalNodes.map((node) => node.cloneNode(true)));
      }
      item.state = "original-shown";
      updateItemToolbar(item);
      return;
    }

    if (item.state === "original-shown") {
      for (const [block, data] of item.entries) {
        if (!block.isConnected) continue;
        block.replaceChildren(data.translatedFragment.cloneNode(true));
      }
      item.state = "translated";
      updateItemToolbar(item);
    }
  }

  function createItem(kind, container, baseLabel) {
    const item = {
      kind,
      container,
      baseLabel,
      state: "original",
      entries: new Map(),
      dock: null,
      button: null,
      labelEl: null,
      cancelRequested: false,
      currentRequestId: null,
      errorMessage: "",
      progressText: "",
      hoverContent: false,
      hoverDock: false,
      hideTimer: null,
      dispose: null,
    };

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
    button.style.cssText = BUTTON_STYLE_BASE;
    button.addEventListener("click", () => toggleItem(item));

    const labelEl = document.createElement("span");
    labelEl.textContent = baseLabel;
    if (iconUrl) {
      const icon = document.createElement("img");
      icon.src = iconUrl;
      icon.alt = "";
      icon.setAttribute("aria-hidden", "true");
      icon.style.cssText = "display:block;width:16px;height:16px;pointer-events:none;";
      button.appendChild(icon);
    }
    button.appendChild(labelEl);

    dock.appendChild(button);
    document.body.appendChild(dock);

    item.dock = dock;
    item.button = button;
    item.labelEl = labelEl;
    attachHover(item);
    updateItemToolbar(item);
    return item;
  }

  function cleanupAll() {
    for (const item of items) {
      if (item.state === "translating" && item.currentRequestId) {
        item.cancelRequested = true;
        sendCancel(item.currentRequestId);
      }
      if (item.dispose) item.dispose();
      if (item.dock) item.dock.remove();
    }
    items = [];
  }

  function scan() {
    if (location.pathname !== pathKey) {
      cleanupAll();
      pathKey = location.pathname;
      mode = null;
    }

    const detected = detectMode();
    if (detected !== mode) {
      cleanupAll();
      mode = detected;
    }
    if (!mode) {
      cleanupAll();
      return;
    }

    if (mode === "readme") {
      const container = findReadmeContainer();
      if (!container) {
        cleanupAll();
        return;
      }
      if (
        items.length === 1 &&
        items[0].kind === "readme" &&
        items[0].container === container &&
        items[0].dock.isConnected
      ) {
        updateItemToolbar(items[0]);
        return;
      }
      cleanupAll();
      items = [createItem("readme", container, "翻译 README")];
      return;
    }

    // Issue / Pull Request：标题和每个正文/评论卡片独立翻译
    const title = findIssueTitle();
    const containers = getMarkdownContainers();

    items = items.filter((item) => {
      const stillValid =
        item.container &&
        item.container.isConnected &&
        (item.kind === "title" ? item.container === title : containers.includes(item.container));
      if (!stillValid) {
        if (item.dispose) item.dispose();
        item.dock.remove();
      }
      return stillValid;
    });

    if (title && !items.some((item) => item.kind === "title")) {
      items.push(createItem("title", title, "翻译标题"));
    }
    for (const container of containers) {
      if (!items.some((item) => item.kind === "card" && item.container === container)) {
        items.push(createItem("card", container, "翻译"));
      }
    }
  }

  function scheduleScan() {
    if (
      mode === "readme" &&
      items.length === 1 &&
      items[0].dock &&
      items[0].dock.isConnected &&
      items[0].container &&
      items[0].container.isConnected &&
      items[0].container === findReadmeContainer()
    ) {
      return;
    }
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 350);
  }

  function init() {
    loadLlmEnabled();
    scan();
    window.addEventListener("resize", schedulePositionAll);
    window.addEventListener("scroll", schedulePositionAll, { passive: true });
    document.addEventListener("scroll", schedulePositionAll, { capture: true, passive: true });
    for (const eventName of ["turbo:load", "turbo:render", "turbo:frame-load", "pjax:end"]) {
      document.addEventListener(eventName, () => setTimeout(scan, 200));
    }
    if (document.body) {
      const observer = new MutationObserver(scheduleScan);
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  init();
})();

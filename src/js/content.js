// GitHubCN 内容脚本：把 GitHub 界面文本翻译为中文，并支持个人词库。
(function () {
  const {
    USER_DICTIONARY_KEY,
    DISPLAY_KEY,
    displaySettings,
    TRANSLATABLE_ATTRIBUTES,
    buildDictionary,
    sanitizeUserEntries,
    resolveTerm,
    replacePreservingWhitespace,
    isTranslatableInputValue,
    normalizeKey,
  } = globalThis.GithubCN;

  // 不翻译的整棵子树：用户内容（README、评论）、代码、脚本样式、各种代码编辑器/可编辑区等。
  // 注意：header / nav / dialog / popover 不排除，否则顶栏、仓库 Tab、确认弹窗都无法翻译。
  // textarea / input 不放进这里，因为它们的 placeholder 仍需要翻译；文本节点通过 isTextExcluded 排除。
  const EXCLUDED_SELECTOR = [
    "head",
    ".githubcn-content-dock",
    "#githubcn-translator-root",
    ".markdown-body",
    ".comment-body",
    ".js-issue-title",
    ".markdown-title",
    ".Link--primary[data-hovercard-type='issue']",
    "[data-hovercard-type='pull_request']",
    ".commit-title",
    "pre",
    "code",
    "script",
    "style",
    "noscript",
    "svg",
    "[contenteditable]",
    "[role='textbox']",
    ".cm-editor",
    ".cm-content",
    ".cm-line",
    ".CodeMirror",
    ".monaco-editor",
    ".monaco-editor-background",
    ".view-lines",
    ".js-code-editor",
    "#search-suggestions-dialog",
    "[data-target='qbsearch-input']",
    "[data-target='command-palette']",
    ".react-code-text",
    ".react-code-lines",
    ".react-code-line",
    ".react-file-line",
    ".blob-code",
    ".blob-code-inner",
  ].join(",");

  // 文本节点额外排除输入框 / 文本域（GitHub 在线代码编辑器的输入区域），防止把用户正在写的代码翻译掉。
  const TEXT_EXCLUDED_SELECTOR = `${EXCLUDED_SELECTOR}, textarea, input`;

  const builtinEntries = typeof allData === "undefined" ? [] : allData;
  let userEntries = [];
  const builtin = buildDictionary(builtinEntries);
  let personal = new Map();

  let display = displaySettings();
  let peeking = false;

  function translate(source, element) {
    if (display.paused || peeking) return null;
    const key = normalizeKey(source);
    const value = resolveTerm(key, element, builtin, personal, display.technical);
    if (!value || value === key) return null;
    return display.mode === "bilingual" ? value + " (" + key + ")" : value;
  }

  // 记录被我们改过的节点/属性，词典变化（新增、修改、删除个人词条）时才能准确重译或还原。
  const textRecords = new WeakMap();
  const attributeRecords = new WeakMap();

  function isExcluded(element) {
    return Boolean(element && element.closest && element.closest(EXCLUDED_SELECTOR));
  }

  function isTextExcluded(element) {
    return Boolean(element && element.closest && element.closest(TEXT_EXCLUDED_SELECTOR));
  }

  const CONTROL_SELECTOR = "button, summary, [role=button], [role=tab], [role=menuitem], nav a";

  function originalText(node) {
    const record = textRecords.get(node);
    return record && node.nodeValue === record.translated ? record.original : node.nodeValue;
  }

  // 只合并简单的内联标签，保留按键、图标和原有节点，用于扫描和回填。
  function labelParts(control) {
    const parts = [];
    const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (isTextExcluded(parent) || parent.closest("[hidden], [aria-hidden=true], [data-hovercard-type], .sr-only")) continue;
      if (parent.closest(CONTROL_SELECTOR) !== control) continue;
      const text = normalizeKey(originalText(node));
      if (text) parts.push({ node, text });
    }
    return parts;
  }

  function combinedLabel(node) {
    const control = node.parentElement?.closest(CONTROL_SELECTOR);
    if (!control || !control.children?.length || control.childElementCount > 12) return null;
    const parts = labelParts(control);
    if (parts.length < 2 || parts.length > 6) return null;
    const index = parts.findIndex((part) => part.node === node);
    if (index < 0) return null;
    const key = parts.map((part) => part.text).join(" ");
    const translated = translate(key, control);
    if (!translated) return null;
    if (key === "Type / to search" && parts.length === 3 && translated.includes("/")) {
      const slash = translated.indexOf("/");
      return [translated.slice(0, slash).trim(), "/", translated.slice(slash + 1).trim()][index];
    }
    if (control.querySelector("kbd")) return null;
    return index === 0 ? translated : "";
  }

  function translateTextNode(node) {
    const current = node.nodeValue || "";
    const record = textRecords.get(node);
    const source = originalText(node);
    const translation = combinedLabel(node) ?? translate(source, node.parentElement);
    const desired = translation === "" ? "" : replacePreservingWhitespace(source, translation);

    if (translation !== null) {
      textRecords.set(node, { original: source, translated: desired });
    } else if (record) {
      textRecords.delete(node);
    }

    if (desired !== current) node.nodeValue = desired;
  }

  function applyAttribute(element, name) {
    const current = element.getAttribute(name);
    if (current == null) return;

    const records = attributeRecords.get(element);
    const record = records && records.get(name);
    const source = record && current === record.translated ? record.original : current;
    const translation = translate(source, element);
    const desired = translation || source;

    if (translation) {
      let map = attributeRecords.get(element);
      if (!map) {
        map = new Map();
        attributeRecords.set(element, map);
      }
      map.set(name, { original: source, translated: desired });
    } else if (record) {
      records.delete(name);
      if (records.size === 0) attributeRecords.delete(element);
    }

    if (desired !== current) element.setAttribute(name, desired);
  }

  function translateAttributes(element) {
    for (const name of TRANSLATABLE_ATTRIBUTES) {
      applyAttribute(element, name);
    }

    // 只翻译提交/按钮类 input 的 value，普通输入框的 value 是用户数据，不能动。
    if (isTranslatableInputValue(element.tagName, element.getAttribute("type"))) {
      applyAttribute(element, "value");
    }
  }

  // 使用显式栈遍历，避免深层 DOM 触发递归栈溢出。
  function translateTree(root) {
    if (!root) return;

    if (root.nodeType === Node.TEXT_NODE) {
      if (!isTextExcluded(root.parentElement)) translateTextNode(root);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    if (isExcluded(root)) return;

    const stack = [root];
    while (stack.length > 0) {
      const element = stack.pop();
      translateAttributes(element);

      // textarea 的文本子节点是它的默认值，不能翻译；但它的 placeholder 需要处理。
      if (element.tagName === "TEXTAREA" || element.tagName === "INPUT") continue;

      const children = element.childNodes;
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        if (child.nodeType === Node.ELEMENT_NODE) {
          if (child.matches(EXCLUDED_SELECTOR)) continue;
          if (child.tagName === "TEXTAREA") {
            translateAttributes(child);
            continue;
          }
          stack.push(child);
        } else if (child.nodeType === Node.TEXT_NODE) {
          translateTextNode(child);
        }
      }
    }
  }

  const observer = new MutationObserver((mutations) => {
    if (display.paused || peeking) return;
    const roots = new Set();
    const attributes = new Set();
    for (const mutation of mutations) {
      if (mutation.type === "childList") {
        for (const node of mutation.addedNodes) roots.add(node);
      } else if (mutation.type === "characterData") {
        roots.add(mutation.target);
      } else if (mutation.type === "attributes") {
        attributes.add(mutation.target);
      }
    }
    function covered(node) {
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (roots.has(parent)) return true;
      }
      return false;
    }
    for (const node of roots) {
      if (node.isConnected !== false && !covered(node)) translateTree(node);
    }
    for (const node of attributes) {
      if (!roots.has(node) && !covered(node) && !isExcluded(node)) translateAttributes(node);
    }
  });

  // ---- 个人词库（chrome.storage.local） ----
  const storageApi =
    globalThis.chrome && globalThis.chrome.storage ? globalThis.chrome.storage : null;
  const localStorage = storageApi && storageApi.local ? storageApi.local : null;

  function setUserEntries(entries) {
    const next = sanitizeUserEntries(entries);
    // 本地写入与 onChanged 可能先后通知同一次变更，避免重复扫描页面。
    if (next.length === userEntries.length &&
        next.every(([key, value], i) => key === userEntries[i][0] && value === userEntries[i][1])) return;
    userEntries = next;
    personal = new Map(userEntries);
    if (document.body) {
      translateTree(document.body);
    }
  }

  async function persistUserEntries(next) {
    if (!localStorage) throw new Error("个人词库存储不可用");
    const previous = userEntries;
    await new Promise((resolve, reject) => {
      const pending = localStorage.set({ [USER_DICTIONARY_KEY]: next }, () => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message || String(error)));
        else resolve();
      });
      if (pending && typeof pending.then === "function") pending.then(resolve, reject);
    });
    // 写入期间若已收到存储更新，以 onChanged 的内容为准。
    if (userEntries === previous) setUserEntries(next);
  }

  function saveUserEntry(key, value) {
    const next = sanitizeUserEntries([...userEntries, [key, value]]);
    return persistUserEntries(next);
  }

  function deleteUserEntry(key) {
    const normalized = normalizeKey(key);
    return persistUserEntries(userEntries.filter(([k]) => k !== normalized));
  }

  function getUserEntry(key) {
    const normalized = normalizeKey(key);
    const found = userEntries.find(([k]) => k === normalized);
    return found ? found[1] : null;
  }

  function applySettings(values) {
    const previous = userEntries;
    if (DISPLAY_KEY in values) display = displaySettings(values[DISPLAY_KEY]);
    if (USER_DICTIONARY_KEY in values) setUserEntries(values[USER_DICTIONARY_KEY]);
    if (DISPLAY_KEY in values && previous === userEntries) translateTree(document.body);
  }

  function loadUserDictionary() {
    if (!localStorage) return;
    localStorage.get([USER_DICTIONARY_KEY, DISPLAY_KEY], (result) => {
      if (result) applySettings(result);
    });
    storageApi.onChanged?.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      const values = {};
      for (const key of [USER_DICTIONARY_KEY, DISPLAY_KEY]) {
        if (changes[key]) values[key] = changes[key].newValue;
      }
      applySettings(values);
    });
  }

  function endPeek() {
    if (!peeking) return;
    peeking = false;
    translateTree(document.body);
  }

  document.addEventListener("keydown", (event) => {
    if (event.code !== "KeyG" || !event.altKey || event.ctrlKey || event.shiftKey ||
        event.metaKey || event.repeat || event.isComposing || event.defaultPrevented ||
        display.paused || peeking || event.target.closest?.("textarea, input, select, [contenteditable], [role=textbox], #githubcn-translator-root")) return;
    event.preventDefault();
    peeking = true;
    translateTree(document.body);
  }, true);
  document.addEventListener("keyup", (event) => {
    if (event.code === "KeyG" || !event.altKey) endPeek();
  }, true);
  globalThis.addEventListener?.("blur", endPeek);
  document.addEventListener("visibilitychange", endPeek);

  // 只在用户点击扫描时检查控件，不持久化页面内容。
  function collectCandidates(ignored) {
    const excluded = new Set(["github", "copilot", "github copilot", ...location.pathname.split("/").slice(1, 3)]
      .map((key) => key.toLowerCase()));
    const keys = new Set();
    function add(value) {
      const key = normalizeKey(value);
      if (keys.size >= 80 || key.length < 3 || key.length > 80 ||
          ignored.has(key) || excluded.has(key.toLowerCase()) ||
          !/^[A-Za-z][A-Za-z ’'.,!?…&()_-]*$/.test(key) ||
          resolveTerm(key, null, builtin, personal, display.technical)) return;
      keys.add(key);
    }
    const controls = CONTROL_SELECTOR + ", input, textarea";
    for (const element of document.querySelectorAll(controls)) {
      if (keys.size >= 80) break;
      if (isExcluded(element) || !element.getClientRects().length ||
          element.closest("[data-hovercard-type], [hidden], [aria-hidden=true], .author, .user-mention, [itemprop=name], .AppHeader-context")) continue;
      for (const name of ["placeholder", "title", "aria-label"]) {
        const current = element.getAttribute(name);
        const record = attributeRecords.get(element)?.get(name);
        add(record && current === record.translated ? record.original : current);
      }
      if (element.matches("input, textarea")) continue;
      const parts = labelParts(element);
      if (parts.length <= 6 && !element.querySelector("kbd")) {
        add(parts.map((part) => part.text).join(" "));
      }
    }
    return [...keys];
  }

  globalThis.chrome?.runtime?.onMessage?.addListener((message, sender, respond) => {
    if (message?.type === "githubcn:collect" && sender.id === chrome.runtime.id) {
      respond(collectCandidates(new Set(message.ignored)));
    }
  });

  function start() {
    translateTree(document.body);
    observer.observe(document.documentElement || document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRIBUTES, "value"],
    });
  }

  // GitHub 是 Turbo/pjax 单页应用：路由切换后重新扫描一遍。
  let scheduled = false;
  function scheduleScan() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      translateTree(document.body);
    });
  }
  for (const eventName of ["turbo:load", "turbo:render", "turbo:frame-load", "pjax:end"]) {
    document.addEventListener(eventName, scheduleScan);
  }

  start();
  loadUserDictionary();

  function getLlmSuggestion(key) {
    return new Promise((resolve, reject) => {
      const runtime = globalThis.chrome && globalThis.chrome.runtime;
      if (!runtime || typeof runtime.sendMessage !== "function") {
        reject(new Error("当前环境不支持 LLM 建议"));
        return;
      }
      try {
        runtime.sendMessage({ type: "githubcn:llm-suggest", text: key }, (response) => {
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
            resolve({ translation: response.translation, cached: Boolean(response.cached) });
          } else {
            reject(new Error(response.error || "LLM 请求失败"));
          }
        });
      } catch (error) {
        reject(new Error(`LLM 请求失败：${error && error.message ? error.message : "未知错误"}`));
      }
    });
  }

  if (globalThis.GithubCNUI && typeof globalThis.GithubCNUI.create === "function") {
    globalThis.GithubCNUI.create({
      isExcluded,
      getUserEntry,
      getCurrentTranslation: (key) => resolveTerm(normalizeKey(key), null, builtin, personal, display.technical),
      saveEntry: saveUserEntry,
      deleteEntry: deleteUserEntry,
      getLlmSuggestion,
      openDictionary: () => {
        try {
          globalThis.chrome.runtime.sendMessage({ type: "githubcn:open-panel" });
        } catch {
          // 忽略
        }
      },
    });
  }
})();

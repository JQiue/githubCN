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

  function readControlLabel(node) {
    const control = node.parentElement?.closest(CONTROL_SELECTOR);
    if (!control || !control.children?.length || control.childElementCount > 12) return null;
    const parts = labelParts(control);
    if (parts.length < 2 || parts.length > 6) return null;
    const index = parts.findIndex((part) => part.node === node);
    if (index < 0) return null;
    const key = parts.map((part) => part.text).join(" ");
    if (control.querySelector("kbd") && key !== "Type / to search") return null;
    return { key, control, parts, index };
  }

  function combinedLabel(node) {
    const label = readControlLabel(node);
    if (!label) return null;
    const { key, control, parts, index } = label;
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

  function visitAttribute(element, name, visit) {
    const current = element.getAttribute(name);
    if (current == null) return;
    const record = attributeRecords.get(element)?.get(name);
    const source = record && current === record.translated ? record.original : current;
    visit(element, name, source, current);
  }

  function applyAttribute(element, name, source, current) {
    const records = attributeRecords.get(element);
    const translation = translate(source, element);
    const desired = translation || source;

    if (translation) {
      let map = attributeRecords.get(element);
      if (!map) {
        map = new Map();
        attributeRecords.set(element, map);
      }
      map.set(name, { original: source, translated: desired });
    } else if (records?.has(name)) {
      records.delete(name);
      if (records.size === 0) attributeRecords.delete(element);
    }

    if (desired !== current) element.setAttribute(name, desired);
  }

  function visitAttributes(element, visit) {
    for (const name of TRANSLATABLE_ATTRIBUTES) {
      visitAttribute(element, name, visit);
    }
    // 只读取按钮类 input 的 value，不读取用户输入。
    if (isTranslatableInputValue(element.tagName, element.getAttribute("type"))) {
      visitAttribute(element, "value", visit);
    }
  }

  const rich = globalThis.GithubCNRich;
  const richSelector = "p, div, span, small, label, li, dd, dt, td, th, h1, h2, h3, h4, h5, h6, figcaption";
  const liveBlocks = new WeakMap();

  // 只接管一整句中的内联元素，不合并表单、导航组或独立控件。
  function readSentence(block) {
    if (!block.children?.length || !block.matches(richSelector) || block.childElementCount > 20 ||
        block.closest(CONTROL_SELECTOR) || block.closest(SCAN_EXCLUDED) ||
        !Array.from(block.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && /[a-z]/i.test(originalText(node)))) return null;
    const result = rich.serializeBlock(block, {
      live: true,
      read: originalText,
      excluded: (node) => node.matches(SCAN_EXCLUDED) || node.matches("[role=button], [contenteditable]") ||
        (node.localName !== "code" && node.matches(EXCLUDED_SELECTOR)),
    });
    return result?.tokens.length && result.text.length <= 500 ? result : null;
  }

  function snapshot(block, sentence) {
    const nodes = [block, ...sentence.tokens.filter((token) => token.type === "wrapper").map((token) => token.node)];
    return nodes.map((node) => [node, Array.from(node.childNodes)]);
  }

  function currentBlock(block) {
    const record = liveBlocks.get(block);
    if (!record) return null;
    // GitHub 自己更新了节点时，不用旧快照覆盖新内容。
    if (block.textContent !== record.content || record.rendered.some(([node, children]) =>
      node.childNodes.length !== children.length || children.some((child, i) => node.childNodes[i] !== child))) {
      liveBlocks.delete(block);
      return null;
    }
    return record;
  }

  function applySentence(block) {
    const previous = currentBlock(block);
    const sentence = previous?.sentence || readSentence(block);
    if (!sentence) return false;
    const { text, tokens } = sentence;
    const value = !display.paused && !peeking && resolveTerm(text, block, builtin, personal, display.technical);
    const bilingual = display.mode === "bilingual";
    if (previous && previous.value === value && previous.bilingual === bilingual) return true;
    if (previous) {
      liveBlocks.delete(block);
      for (const [node, children] of previous.original) node.replaceChildren(...children);
    }
    if (!value || !rich.preserves(text, value)) return false;
    const original = snapshot(block, sentence);
    const fragment = rich.rebuildBlock(value, tokens, true);
    if (!fragment) return false;
    if (bilingual) fragment.append(" (" + rich.plain(text) + ")");
    block.replaceChildren(fragment);
    liveBlocks.set(block, { sentence, value, bilingual, original, rendered: snapshot(block, sentence), content: block.textContent });
    return true;
  }

  function selectionKey(element, selected) {
    const block = element.closest(richSelector);
    if (!block || isExcluded(block)) return null;
    const sentence = currentBlock(block)?.sentence || readSentence(block);
    if (!sentence || normalizeKey(block.textContent) !== normalizeKey(selected)) return null;
    return sentence.text;
  }

  // 扫描和翻译使用相同的节点顺序与排除规则。扫描额外排除隐藏内容和身份信息。
  function walkInterface(root, visitText, visitAttribute, visitSentence, skip = null) {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) {
      if (!isTextExcluded(root.parentElement)) visitText(root);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE || isExcluded(root)) return;

    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      if (node.nodeType === Node.TEXT_NODE) {
        visitText(node);
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches(EXCLUDED_SELECTOR) || skip?.(node)) continue;
      visitAttributes(node, visitAttribute);
      if (visitSentence(node)) continue;
      if (node.tagName === "TEXTAREA" || node.tagName === "INPUT") continue;
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
    }
  }

  function translateTree(root) {
    walkInterface(root, translateTextNode, applyAttribute, applySentence);
  }

  const observer = new MutationObserver((mutations) => {
    if (display.paused || peeking) return;
    const roots = new Set();
    const attributes = new Set();
    for (const mutation of mutations) {
      if (mutation.type !== "attributes") {
        const target = mutation.type === "characterData" ? mutation.target.parentElement : mutation.target;
        const block = target?.closest?.(richSelector);
        if (block && (liveBlocks.has(block) || (block.children?.length && readSentence(block)))) {
          roots.add(block);
          continue;
        }
      }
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
      if (!roots.has(node) && !covered(node) && !isExcluded(node)) visitAttributes(node, applyAttribute);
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

  const SCAN_EXCLUDED = [
    "[hidden]", "[aria-hidden=true]", ".sr-only", "[data-hovercard-type]",
    ".author", ".user-mention", "[itemprop=name]", ".AppHeader-context",
    ".vcard-username", ".vcard-fullname", ".react-directory-row-name-cell",
    ".commit-message", ".issue-title", ".js-navigation-open", "time", "relative-time",
  ].join(",");

  // 只在手动扫描时读取可见文案，候选词与翻译使用相同的原文。
  function collectCandidates(ignored, targetKey = null) {
    const excluded = new Set(["github", "copilot", "github copilot"]);
    const [, owner, repo] = location.pathname.toLowerCase().split("/");
    if (!["settings", "account", "orgs", "notifications", "search", "features"].includes(owner)) {
      excluded.add(owner);
      excluded.add(repo);
    }
    const matches = new Set();
    const combined = new WeakSet();
    function visible(element) {
      return element.getClientRects().length && getComputedStyle(element).visibility === "visible";
    }
    function add(value, element) {
      const key = normalizeKey(value);
      if (targetKey !== null && key !== targetKey) return;
      const match = targetKey === null ? key : element;
      if (key.length < 3 || key.length > 500 || matches.has(match) || ignored.has(key) ||
          excluded.has(key.toLowerCase()) || !/[a-z]/i.test(key) ||
          /[\u3400-\u9fff]|https?:\/\/|\S+@\S+|^@[\w-]+$/i.test(key) ||
          resolveTerm(key, element, builtin, personal, display.technical)) return;
      if (visible(element)) matches.add(match);
    }

    function scanText(node) {
      if (combined.has(node)) return;
      const source = originalText(node);
      if (!source.trim()) return;
      const label = readControlLabel(node);
      if (label) {
        for (const part of label.parts) combined.add(part.node);
        if (label.parts.every(({ node }) => {
          const parent = node.parentElement;
          return !parent.closest(SCAN_EXCLUDED) && visible(parent);
        })) add(label.key, label.control);
        return;
      }
      if (!node.parentElement.closest("kbd")) add(source, node.parentElement);
    }

    function scanSentence(block) {
      if (currentBlock(block)) return true;
      const sentence = readSentence(block);
      if (!sentence) return false;
      if (sentence.tokens.every(({ node }) => visible(node))) add(sentence.text, block);
      return true;
    }

    walkInterface(document.body, scanText, (element, name, source) => add(source, element), scanSentence,
      (element) => element.matches(SCAN_EXCLUDED));
    return [...matches];
  }

  let lastScan = null;
  let clearHighlight = null;

  function focusCandidate(element) {
    clearHighlight?.();
    const temporary = element.tabIndex < 0 && !element.hasAttribute("tabindex");
    if (temporary) element.setAttribute("tabindex", "-1");
    element.focus?.({ preventScroll: true });
    element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });

    // 用临时动画高亮，不修改页面样式，也不拦截链接或按钮的点击。
    const highlight = element.animate([
      { outline: "3px solid #0969da", outlineOffset: "3px", boxShadow: "0 0 0 6px #54aeff55" },
      { outline: "3px solid #0969da", outlineOffset: "3px", boxShadow: "0 0 0 6px #54aeff55", offset: 0.75 },
      { outline: "3px solid transparent", outlineOffset: "3px", boxShadow: "0 0 0 6px transparent" },
    ], { duration: 2000 });
    const timer = setTimeout(cleanup, 2000);
    function cleanup() {
      clearTimeout(timer);
      highlight.cancel();
      if (temporary && element.getAttribute("tabindex") === "-1") element.removeAttribute("tabindex");
      clearHighlight = null;
    }
    clearHighlight = cleanup;
  }

  function locateCandidate({ scanId, key }) {
    if (!lastScan || scanId !== lastScan.id || lastScan.route !== location.pathname + location.search) {
      return { error: "页面已切换，请重新扫描" };
    }
    // GitHub 可能已重绘节点，定位时重新匹配，避免保存已脱离页面的 DOM 引用。
    const elements = collectCandidates(new Set(), key);
    if (!elements.length) return { error: "页面上已找不到该词条" };
    const index = (lastScan.next.get(key) || 0) % elements.length;
    focusCandidate(elements[index]);
    lastScan.next.set(key, index + 1);
    return { index: index + 1, total: elements.length };
  }

  globalThis.chrome?.runtime?.onMessage?.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === "githubcn:collect") {
      lastScan = { id: message.scanId, route: location.pathname + location.search, next: new Map() };
      respond(collectCandidates(new Set(message.ignored)));
    } else if (message?.type === "githubcn:locate" && typeof message.key === "string") {
      respond(locateCandidate(message));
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

  if (globalThis.GithubCNUI && typeof globalThis.GithubCNUI.create === "function") {
    globalThis.GithubCNUI.create({
      isExcluded,
      selectionKey,
      getUserEntry,
      getCurrentTranslation: (key) => resolveTerm(normalizeKey(key), null, builtin, personal, display.technical),
      saveEntry: saveUserEntry,
      deleteEntry: deleteUserEntry,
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

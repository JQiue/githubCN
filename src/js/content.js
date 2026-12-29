// GitHubCN 内容脚本：把 GitHub 界面文本翻译为中文，并支持个人词库。
(function () {
  const {
    USER_DICTIONARY_KEY,
    TRANSLATABLE_ATTRIBUTES,
    buildDictionary,
    sanitizeUserEntries,
    mergeDictionaries,
    lookup,
    replacePreservingWhitespace,
    isTranslatableInputValue,
    normalizeKey,
  } = globalThis.GithubCN;

  // 不翻译的整棵子树：用户内容（README、评论）、代码、脚本样式、各种代码编辑器/可编辑区等。
  // 注意：header / nav / dialog / popover 不排除，否则顶栏、仓库 Tab、确认弹窗都无法翻译。
  // textarea / input 不放进这里，因为它们的 placeholder 仍需要翻译；文本节点通过 isTextExcluded 排除。
  const EXCLUDED_SELECTOR = [
    ".markdown-body",
    ".comment-body",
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
  let dictionary = buildDictionary(builtinEntries);

  // 记录被我们改过的节点/属性，词典变化（新增、修改、删除个人词条）时才能准确重译或还原。
  const textRecords = new WeakMap();
  const attributeRecords = new WeakMap();

  function isExcluded(element) {
    return Boolean(element && element.closest && element.closest(EXCLUDED_SELECTOR));
  }

  function isTextExcluded(element) {
    return Boolean(element && element.closest && element.closest(TEXT_EXCLUDED_SELECTOR));
  }

  function translateTextNode(node) {
    const current = node.nodeValue || "";
    const record = textRecords.get(node);
    // 当前值仍是上次译文 => 源文取记录的原文；否则说明页面自己更新了该节点。
    const source = record && current === record.translated ? record.original : current;
    const translation = lookup(dictionary, source);
    const desired = translation ? replacePreservingWhitespace(source, translation) : source;

    if (translation) {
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
    const translation = lookup(dictionary, source);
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

  // 只刷新“之前被我们改过”的节点和属性：词典变化后用它来更新译文或还原英文。
  function refreshTracked(root) {
    if (!root) return;
    const stack = [root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (node.nodeType === Node.TEXT_NODE) {
        if (textRecords.has(node)) translateTextNode(node);
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;

      const attrMap = attributeRecords.get(node);
      if (attrMap) {
        for (const name of [...attrMap.keys()]) applyAttribute(node, name);
      }

      const children = node.childNodes;
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  }

  function translateAddedNode(node) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      translateTree(node);
    } else if (node.nodeType === Node.TEXT_NODE) {
      if (!isTextExcluded(node.parentElement)) translateTextNode(node);
    }
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === "childList") {
        for (const node of mutation.addedNodes) translateAddedNode(node);
      } else if (mutation.type === "characterData") {
        if (!isTextExcluded(mutation.target.parentElement)) translateTextNode(mutation.target);
      } else if (mutation.type === "attributes") {
        if (!isExcluded(mutation.target)) translateAttributes(mutation.target);
      }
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
    dictionary = mergeDictionaries(builtinEntries, userEntries);
    if (document.body) {
      refreshTracked(document.body);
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

  function loadUserDictionary() {
    if (!localStorage) return;
    try {
      localStorage.get([USER_DICTIONARY_KEY], (result) => {
        if (result && result[USER_DICTIONARY_KEY] !== undefined) {
          setUserEntries(result[USER_DICTIONARY_KEY]);
        }
      });
      if (storageApi.onChanged && storageApi.onChanged.addListener) {
        storageApi.onChanged.addListener((changes, areaName) => {
          if (areaName !== "local" || !changes[USER_DICTIONARY_KEY]) return;
          setUserEntries(changes[USER_DICTIONARY_KEY].newValue);
        });
      }
    } catch {
      // 存储不可用时退化为仅使用内置词典
    }
  }

  function start() {
    translateTree(document.body);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRIBUTES, "value"],
    });
  }

  // GitHub 是 Turbo/pjax 单页应用：路由切换后重新扫描一遍。
  for (const eventName of ["turbo:load", "turbo:render", "turbo:frame-load", "pjax:end"]) {
    document.addEventListener(eventName, () => translateTree(document.body));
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
      getCurrentTranslation: (key) => lookup(dictionary, key),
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

// GitHubCN 纯逻辑工具：不依赖 DOM，可在 Node 中直接测试。
(function (root) {
  const USER_DICTIONARY_KEY = "userDictionary";

  const DISPLAY_KEY = "interfaceDisplay";

  function displaySettings(input) {
    return {
      mode: input?.mode === "bilingual" ? "bilingual" : "chinese",
      paused: input?.paused === true,
      technical: input?.technical === true,
    };
  }

  const TRANSLATABLE_ATTRIBUTES = [
    "placeholder",
    "aria-label",
    "title",
    "data-label",
    "data-confirm",
    "data-disable-with",
    "data-signin-label",
  ];

  const TRANSLATABLE_INPUT_TYPES = ["submit", "button", "reset"];

  function normalizeKey(text) {
    return String(text ?? "")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * 把词条数组编译成 Map。
   * - 原文与译文都会做空白规范化；
   * - 跳过空 key、空译文以及译文与原文相同的条目；
   * - 重复 key 以第一条为准。
   */
  function buildDictionary(entries) {
    const map = new Map();
    for (const entry of entries || []) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const key = normalizeKey(entry[0]);
      const value = normalizeKey(entry[1]);
      if (!key || !value || key === value) continue;
      if (!map.has(key)) map.set(key, value);
    }
    return map;
  }

  /**
   * 清洗用户词条：接受 [[原文, 译文], ...]、{ 原文: 译文 } 对象或 JSON 字符串。
   * 返回规范化后的二元组数组；重复原文保留最后一条（方便“新增/覆盖”语义）。
   */
  function sanitizeUserEntries(input) {
    let source = input;

    if (typeof source === "string") {
      try {
        source = JSON.parse(source);
      } catch {
        return [];
      }
    }

    let pairs = [];
    if (Array.isArray(source)) {
      pairs = source.filter((entry) => Array.isArray(entry) && entry.length >= 2);
    } else if (source && typeof source === "object") {
      pairs = Object.keys(source).map((key) => [key, source[key]]);
    }

    const result = [];
    const indexByKey = new Map();

    for (const [rawKey, rawValue] of pairs) {
      if (typeof rawKey !== "string" || typeof rawValue !== "string") continue;
      const key = normalizeKey(rawKey);
      const value = normalizeKey(rawValue);
      if (!key || !value || key === value) continue;

      if (indexByKey.has(key)) {
        result[indexByKey.get(key)] = [key, value];
      } else {
        indexByKey.set(key, result.length);
        result.push([key, value]);
      }
    }

    return result;
  }

  /** 合并内置词典与用户词典：用户词条覆盖内置词条。 */
  function mergeDictionaries(baseEntries, userEntries) {
    const map = buildDictionary(baseEntries);
    for (const [key, value] of sanitizeUserEntries(userEntries)) {
      map.set(key, value);
    }
    return map;
  }

  function lookup(dictionary, text) {
    const key = normalizeKey(text);
    if (!key) return null;
    return dictionary.get(key) || null;
  }

  /** 替换整段文本，同时保留原文首尾空白，避免破坏页面排版。 */
  function replacePreservingWhitespace(original, translation) {
    if (!translation) return original;
    const leading = (String(original).match(/^\s*/) || [""])[0];
    const trailing = (String(original).match(/\s*$/) || [""])[0];
    return `${leading}${translation}${trailing}`;
  }

  function isTranslatableInputValue(tagName, type) {
    return (
      String(tagName).toLowerCase() === "input" &&
      TRANSLATABLE_INPUT_TYPES.includes(String(type || "").toLowerCase())
    );
  }

  /** 把选中的文字转成词条原文；不像可翻译的 UI 文本时返回 null。 */
  function toSelectionKey(text) {
    const key = normalizeKey(text);
    if (!key || key.length > 200) return null;
    // 只对含拉丁字母的文本提供手动翻译入口，已经是中文的内容不再打扰。
    if (!/[A-Za-z]/.test(key)) return null;
    return key;
  }

  function escapeEntryText(text) {
    return String(text)
      .replace(/\\/g, "\\\\")
      .replace(/`/g, "\\`")
      .replace(/\$/g, "\\$");
  }

  function unescapeEntryText(text) {
    return String(text).replace(/\\(.)/g, "$1");
  }

  /** 导出为可直接贴进 src/js/translations.js 的词条代码行。 */
  function formatEntries(entries) {
    return sanitizeUserEntries(entries)
      .map(([key, value]) => `  [\`${escapeEntryText(key)}\`, \`${escapeEntryText(value)}\`],`)
      .join("\n");
  }

  /**
   * 解析导入文本：支持本工具导出的 JSON（二元组数组或对象映射），
   * 也支持直接粘贴 `[`原文`, `译文`],` 形式的代码行。
   */
  function parseEntriesText(text) {
    if (typeof text !== "string") return [];
    const trimmed = text.trim();
    if (!trimmed) return [];

    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        return sanitizeUserEntries(JSON.parse(trimmed));
      } catch {
        // 不是 JSON，继续按词条代码行解析
      }
    }

    const entries = [];
    const pattern = /\[\s*`((?:[^`\\]|\\.)*)`\s*,\s*`((?:[^`\\]|\\.)*)`\s*,?\s*\]/g;
    let match;
    while ((match = pattern.exec(text))) {
      entries.push([unescapeEntryText(match[1]), unescapeEntryText(match[2])]);
    }
    return sanitizeUserEntries(entries);
  }

  root.GithubCN = {
    USER_DICTIONARY_KEY,
    DISPLAY_KEY,
    displaySettings,
    TRANSLATABLE_ATTRIBUTES,
    normalizeKey,
    buildDictionary,
    sanitizeUserEntries,
    mergeDictionaries,
    lookup,
    replacePreservingWhitespace,
    isTranslatableInputValue,
    toSelectionKey,
    formatEntries,
    parseEntriesText,
  };
})(globalThis);

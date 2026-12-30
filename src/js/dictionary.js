// 发布检查和扩展运行时共享同一套数据约束。
globalThis.GithubCNDictionary = (() => {
  const maxBytes = 1024 * 1024;

  function checkVersion(version, count) {
    if (!Number.isSafeInteger(version) || version < 1 ||
        !Number.isInteger(count) || count < 200 || count > 10000) {
      throw new Error("词库版本或数量异常");
    }
  }

  function validate(data) {
    if (!Array.isArray(data?.entries) || Object.keys(data).length !== 2) throw new Error("词库格式错误");
    checkVersion(data.version, data.entries.length);
    const keys = new Set();
    const invalid = value => typeof value !== "string" || !value || value.length > 1000 ||
      /[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value) ||
      value !== GithubCN.normalizeKey(value);
    for (const [i, pair] of data.entries.entries()) {
      if (!Array.isArray(pair) || pair.length !== 2 || pair.some(invalid)) {
        throw new Error("第 " + (i + 1) + " 条格式错误");
      }
      const [key, value] = pair;
      if (keys.has(key)) throw new Error("重复原文：" + key);
      if (key.length < 3 || key === value || !GithubCNRich.preserves(key, value)) {
        throw new Error("第 " + (i + 1) + " 条原文、译文或行内标记无效");
      }
      keys.add(key);
    }
    return data;
  }

  return { maxBytes, checkVersion, validate };
})();

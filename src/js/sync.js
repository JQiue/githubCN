// 固定分片数量，单次 set 覆盖旧备份中所有分片。同步途中发现混合版本则拒绝导入。
(function () {
  const slots = Array.from({ length: 12 }, (_, i) => "dictionaryPart" + i);
  const encoder = new TextEncoder();

  async function upload(storage, entries) {
    const version = crypto.randomUUID();
    const parts = slots.map(() => ({ version, rows: [] }));
    let index = 0;
    let size = 0;
    for (const row of entries) {
      const bytes = encoder.encode(JSON.stringify(row)).length + 1;
      if (bytes > 8000) throw new Error("单条词条过长，请改用 JSON 导出");
      if (size + bytes > 8000) {
        index++;
        size = 0;
      }
      if (!parts[index]) throw new Error("词库超出同步容量，请改用 JSON 导出");
      parts[index].rows.push(row);
      size += bytes;
    }
    await storage.set(Object.fromEntries(slots.map((key, i) => [key, parts[i]])));
  }

  async function download(storage) {
    const data = await storage.get(slots);
    if (!Object.keys(data).length) throw new Error("没有同步备份");
    const version = data[slots[0]]?.version;
    if (!version || slots.some((key) => data[key]?.version !== version || !Array.isArray(data[key].rows))) {
      throw new Error("备份尚未同步完整，请稍后再试");
    }
    return slots.flatMap((key) => data[key].rows);
  }

  globalThis.GithubCNSync = { upload, download, clear: (storage) => storage.remove(slots) };
})();

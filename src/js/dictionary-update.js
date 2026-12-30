const dictionary = (() => {
  const { maxBytes, checkVersion, validate } = GithubCNDictionary;
  const base = "https://raw.githubusercontent.com/JQiue/githubCN/";
  const path = "src/dictionary/zh-CN.json";
  const alarm = "dictionary-update";
  const day = 24 * 60 * 60 * 1000;
  let bundled;
  let pending;

  async function current() {
    bundled ??= fetch(chrome.runtime.getURL("dictionary/zh-CN.json"))
      .then(response => response.json()).then(validate)
      .catch(error => { bundled = null; throw error; });
    const local = await bundled;
    try {
      const { remoteDictionary } = await chrome.storage.local.get("remoteDictionary");
      if (remoteDictionary?.version > local.version) return validate(remoteDictionary);
    } catch {
      // 缓存损坏或存储不可用时，仍可使用随扩展分发的词库。
    }
    return local;
  }

  // 限制解压后的实际响应大小，不能只信 Content-Length。
  async function download(url, limit) {
    const response = await fetch(url, {
      credentials: "omit", redirect: "error", cache: "no-store",
      referrerPolicy: "no-referrer", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok || !response.body) throw new Error("词库请求失败（" + response.status + "）");
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error("词库文件过大");
      }
      chunks.push(value);
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }

  function parse(bytes) {
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      throw new Error("词库文件格式错误");
    }
  }

  async function check() {
    const meta = parse(await download(base + "dictionary/manifest.json", 4096));
    checkVersion(meta?.version, meta?.entries);
    if (meta.schema !== 1 || typeof meta.commit !== "string" || typeof meta.sha256 !== "string" ||
        !/^[a-f0-9]{40}$/.test(meta.commit) || !/^[a-f0-9]{64}$/.test(meta.sha256)) {
      throw new Error("词库清单无效");
    }
    const previous = await current();
    if (meta.version < previous.version) throw new Error("远程词库版本过旧");
    if (meta.version === previous.version) return { updated: false };
    const bytes = await download(base + meta.commit + "/" + path, maxBytes);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== meta.sha256) throw new Error("词库文件校验失败");
    const data = validate(parse(bytes));
    if (data.version !== meta.version || data.entries.length !== meta.entries) {
      throw new Error("词库与清单不一致");
    }
    await chrome.storage.local.set({ remoteDictionary: data });
    return { updated: true };
  }

  function update() {
    pending ??= check().finally(() => { pending = null; });
    return pending;
  }

  async function schedule() {
    if (await chrome.alarms.get(alarm)) return;
    const { dictionaryLastCheck = 0 } = await chrome.storage.local.get("dictionaryLastCheck");
    const delayInMinutes = Math.max(1, (dictionaryLastCheck + day - Date.now()) / 60000);
    await chrome.alarms.create(alarm, { delayInMinutes, periodInMinutes: 1440 });
  }

  chrome.runtime.onInstalled?.addListener(schedule);
  chrome.runtime.onStartup?.addListener(schedule);
  chrome.alarms?.onAlarm.addListener(async event => {
    if (event.name !== alarm) return;
    const { dictionaryAuto } = await chrome.storage.local.get("dictionaryAuto");
    if (dictionaryAuto === false) return;
    await chrome.storage.local.set({ dictionaryLastCheck: Date.now() });
    await update().catch(error => console.warn("词库更新失败", error.message));
  });

  return { current, update };
})();

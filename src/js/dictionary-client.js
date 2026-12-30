// 存储更新可能早于首次读取完成，只应用最后一次请求的结果。
globalThis.watchDictionary = function (apply) {
  let revision = 0;
  function load() {
    const request = ++revision;
    chrome.runtime.sendMessage({ type: "githubcn:dictionary" }, result => {
      if (chrome.runtime.lastError || request !== revision || !result?.entries) return;
      apply(result);
    });
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.remoteDictionary) load();
  });
  load();
};

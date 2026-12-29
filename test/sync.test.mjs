import test from "node:test";
import assert from "node:assert/strict";
import "../src/js/sync.js";

test("浏览器同步按 UTF-8 分片，拒绝部分同步与超限写入，覆盖后不残留旧词条", async () => {
  const sync = globalThis.GithubCNSync;
  let data = {};
  const storage = {
    set(values) { data = { ...data, ...values }; },
    get() { return data; },
    remove(keys) { for (const key of keys) delete data[key]; },
  };
  const rows = Array.from({ length: 300 }, (_, i) => ["Item " + i, "中文".repeat(20)]);
  await sync.upload(storage, rows);
  assert.deepEqual(await sync.download(storage), rows);
  for (const [key, value] of Object.entries(data)) {
    assert.ok(Buffer.byteLength(key + JSON.stringify(value)) <= 8192);
  }
  await assert.rejects(sync.upload(storage, [["Long", "汉".repeat(3000)]]), /过长/);
  await assert.rejects(sync.upload(storage, [...rows, ...rows, ...rows]), /容量/);
  assert.deepEqual(await sync.download(storage), rows);
  data.dictionaryPart1.version = "old";
  await assert.rejects(sync.download(storage), /完整/);
  await sync.upload(storage, rows.slice(0, 1));
  assert.deepEqual(await sync.download(storage), rows.slice(0, 1));
  await sync.clear(storage);
  await assert.rejects(sync.download(storage), /没有同步备份/);
});

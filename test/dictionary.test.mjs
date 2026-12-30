import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = new URL("../src/", import.meta.url);
const local = JSON.parse(fs.readFileSync(new URL("dictionary/zh-CN.json", source)));
const remote = { version: local.version + 1, entries: local.entries.slice(1) };
const commit = "a".repeat(40);
const base = "https://raw.githubusercontent.com/JQiue/githubCN/";

function setup() {
  const state = {};
  const events = {};
  const calls = [];
  const listener = key => ({ addListener(fn) { events[key] = fn; } });
  const storage = {
    get: async key => ({ [key]: state[key] }),
    set: async values => Object.assign(state, values),
  };
  const alarms = {
    get: async () => events.alarm,
    create: async (name, options) => { events.alarm = { name, ...options }; },
    onAlarm: listener("run"),
  };
  const server = {};
  function publish(data, meta = {}) {
    server.body = JSON.stringify(data);
    server.meta = {
      schema: 1, commit, version: data.version, entries: data.entries.length,
      sha256: createHash("sha256").update(server.body).digest("hex"), ...meta,
    };
  }
  publish(remote);
  const context = vm.createContext({
    chrome: {
      alarms, storage: { local: storage },
      runtime: { getURL: name => name, onInstalled: listener("install"), onStartup: listener("startup") },
    },
    crypto, Blob, TextDecoder, AbortSignal, console,
    async fetch(url, options) {
      if (url === "dictionary/zh-CN.json") return Response.json(local);
      calls.push(url);
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      if (server.offline) throw new Error("offline");
      if (url === base + "dictionary/manifest.json") return Response.json(server.meta);
      assert.equal(url, base + commit + "/src/dictionary/zh-CN.json");
      return new Response(server.body);
    },
  });
  for (const name of ["core", "rich-text", "dictionary", "dictionary-update"]) {
    vm.runInContext(fs.readFileSync(new URL("js/" + name + ".js", source), "utf8"), context);
  }
  return { state, storage, events, calls, server, publish, api: vm.runInContext("dictionary", context) };
}

test("离线词库立即可用，更新合并并发请求，删除的内置词条不再回填", async () => {
  const { api, state, calls, publish } = setup();
  assert.equal((await api.current()).version, local.version);
  assert.equal(calls.length, 0);
  state.userDictionary = [["Settings", "偏好设置"]];
  const results = await Promise.all([api.update(), api.update()]);
  assert.ok(results.every(result => result.updated));
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(await api.current())), remote);
  assert.equal(state.userDictionary[0][1], "偏好设置");
  assert.equal((await api.update()).updated, false);
  publish(local);
  await assert.rejects(api.update(), /过旧/);
  assert.equal(calls.length, 4);
  assert.equal((await api.current()).version, remote.version);
});

test("断网、校验失败、超限和写入错误不覆盖上次成功更新", async () => {
  const { api, server, storage, state, publish } = setup();
  await api.update();
  const previous = state.remoteDictionary;
  const next = { ...remote, version: remote.version + 1 };
  publish(next);
  server.offline = true;
  await assert.rejects(api.update(), /offline/);
  server.offline = false;
  server.body += " ";
  await assert.rejects(api.update(), /校验/);
  server.body = "x".repeat(1024 * 1024 + 1);
  await assert.rejects(api.update(), /过大/);
  publish(next, { entries: next.entries.length + 1 });
  await assert.rejects(api.update(), /不一致/);
  publish(next, { commit: "../other" });
  await assert.rejects(api.update(), /清单/);
  publish(next);
  storage.set = async () => { throw new Error("quota"); };
  await assert.rejects(api.update(), /quota/);
  assert.equal(await api.current(), previous);
  state.remoteDictionary = { version: next.version, entries: [] };
  assert.equal((await api.current()).version, local.version);
});

test("拒绝指令对象、重复键、HTML、控制字符和损坏的富文本", async () => {
  const { api, publish, state } = setup();
  for (const row of [
    { selector: "button", value: "确认" }, remote.entries[0], ["Hello", "<b>好</b>"],
    ["Hello", "你好\u202E"], ["Hello", 123], ["Hello ⟦0⟧", "你好"], ["a", "甲"],
  ]) {
    publish({ ...remote, entries: [...remote.entries, row] });
    await assert.rejects(api.update(), /格式|重复|无效/);
    assert.equal(state.remoteDictionary, undefined);
  }
});

test("每日闹钟在重启后恢复，停用自动检查仍可手动更新", async () => {
  const { api, events, state, calls } = setup();
  await events.install();
  assert.equal(events.alarm.periodInMinutes, 1440);
  state.dictionaryAuto = false;
  await events.run(events.alarm);
  assert.equal(calls.length, 0);
  await api.update();
  assert.equal(calls.length, 2);
  state.dictionaryAuto = true;
  await events.run(events.alarm);
  assert.equal(calls.length, 3);
  events.alarm = undefined;
  await events.startup();
  assert.ok(events.alarm.delayInMinutes > 1439);
});

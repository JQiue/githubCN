import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadScript(relativePath, extraContext = {}) {
  const context = vm.createContext({ ...extraContext });
  const filePath = path.join(root, relativePath);
  vm.runInContext(fs.readFileSync(filePath, "utf8"), context, { filename: filePath });
  return context;
}

const core = loadScript("src/js/core.js").GithubCN;
const dataContext = vm.createContext({});
vm.runInContext(
  `${fs.readFileSync(path.join(root, "src/js/translations.js"), "utf8")}\n;globalThis.__allData = allData;`,
  dataContext
);
const allData = dataContext.__allData;
// vm 中创建的对象/数组与测试运行环境不同源，比较前转成普通值
const toPlain = (value) => JSON.parse(JSON.stringify(value));

test("词典数据是合法的二元组且无重复", () => {
  assert.ok(Array.isArray(allData));
  assert.ok(allData.length > 200);

  const seen = new Set();
  for (const [rawKey, rawValue] of allData) {
    assert.equal(typeof rawKey, "string");
    assert.equal(typeof rawValue, "string");
    const key = core.normalizeKey(rawKey);
    const value = core.normalizeKey(rawValue);
    assert.ok(key.length >= 3, `key too short: ${JSON.stringify(key)}`);
    assert.equal(rawKey, key, `key 含多余空白: ${JSON.stringify(rawKey)}`);
    assert.equal(rawValue, value, `译文含多余空白: ${JSON.stringify(rawValue)}`);
    assert.notEqual(key, value);
    assert.ok(!seen.has(key), `重复 key: ${JSON.stringify(key)}`);
    seen.add(key);
  }
});

test("生成后的词典不再包含危险/重复条目", () => {
  const keys = new Set(allData.map(([key]) => core.normalizeKey(key)));
  assert.ok(!keys.has("s"));
  assert.ok(!keys.has("Pull"));
  assert.ok(!keys.has("request"));
  assert.equal(keys.has("All issues"), true);
  assert.equal(keys.has("Pull Requests"), true);
  assert.equal(keys.has("Pull requests"), true);
});

test("normalizeKey 去首尾空白并折叠连续空白", () => {
  assert.equal(core.normalizeKey("  Pull \n requests  "), "Pull requests");
  assert.equal(core.normalizeKey(""), "");
  assert.equal(core.normalizeKey(null), "");
  assert.equal(core.normalizeKey("New\u00a0Issue"), "New Issue");
});

test("buildDictionary 跳过非法条目并规范化空白", () => {
  const map = core.buildDictionary([
    ["  New   Issue ", "  新建问题 "],
    ["", "空 key"],
    ["Empty value", "   "],
    ["Same", "Same"],
    ["New Issue", "重复条目"],
    ["A", "短"],
  ]);
  assert.equal(map.size, 2);
  assert.equal(map.get("New Issue"), "新建问题");
  assert.equal(map.get("A"), "短");
});

test("lookup 精确匹配整段文本，不做子串替换", () => {
  const dictionary = core.buildDictionary([
    ["Issues", "问题"],
    ["New Issue", "新建问题"],
  ]);
  assert.equal(core.lookup(dictionary, "  Issues\n"), "问题");
  assert.equal(core.lookup(dictionary, "Open Issues"), null);
  assert.equal(core.lookup(dictionary, "Issues "), "问题");
  assert.equal(core.lookup(dictionary, "   "), null);
  assert.equal(core.lookup(dictionary, "不存在"), null);
});

test("replacePreservingWhitespace 保留首尾空白", () => {
  assert.equal(core.replacePreservingWhitespace("\n  Issues  \n", "问题"), "\n  问题  \n");
  assert.equal(core.replacePreservingWhitespace("Issues", "问题"), "问题");
  assert.equal(core.replacePreservingWhitespace("Issues", null), "Issues");
});

test("只有提交/按钮类 input 的 value 可以翻译", () => {
  assert.equal(core.isTranslatableInputValue("INPUT", "submit"), true);
  assert.equal(core.isTranslatableInputValue("input", "button"), true);
  assert.equal(core.isTranslatableInputValue("input", "reset"), true);
  assert.equal(core.isTranslatableInputValue("input", "text"), false);
  assert.equal(core.isTranslatableInputValue("input", null), false);
  assert.equal(core.isTranslatableInputValue("textarea", "submit"), false);
});

test("真实词典能翻译典型 GitHub 文本", () => {
  const dictionary = core.buildDictionary(allData);
  assert.equal(core.lookup(dictionary, "Issues"), "问题");
  assert.equal(core.lookup(dictionary, "New Issue"), "新建问题");
  assert.equal(core.lookup(dictionary, "All issues"), "所有问题");
  assert.equal(core.lookup(dictionary, "Pull requests"), "拉取请求");
  assert.equal(core.lookup(dictionary, "Terms"), "条款");
  assert.equal(core.lookup(dictionary, "s"), null);
  assert.equal(core.lookup(dictionary, "README content that is not in dictionary"), null);
});

test("sanitizeUserEntries 清洗个人词条：规范化、去重（后者覆盖）、跳过非法项", () => {
  const entries = core.sanitizeUserEntries([
    ["  Marketplace ", "  集市 "],
    ["", "空原文"],
    ["Empty value", "   "],
    ["Same", "Same"],
    ["Marketplace", "市场（个人）"],
    ["Bad", 123],
    "not-an-entry",
    null,
  ]);
  assert.deepEqual(toPlain(entries), [
    ["Marketplace", "市场（个人）"],
  ]);

  // 对象映射与 JSON 字符串
  assert.deepEqual(toPlain(core.sanitizeUserEntries({ " New   Issue ": " 新议题 " })), [["New Issue", "新议题"]]);
  assert.deepEqual(toPlain(core.sanitizeUserEntries('[["Deployments","部署"]]')), [["Deployments", "部署"]]);
  assert.deepEqual(toPlain(core.sanitizeUserEntries("not json")), []);
  assert.deepEqual(toPlain(core.sanitizeUserEntries(null)), []);
});

test("mergeDictionaries：用户词条覆盖内置词条，其余内置词条保留", () => {
  const dictionary = core.mergeDictionaries(
    [
      ["Issues", "问题"],
      ["Marketplace", "市场"],
    ],
    [
      ["Issues", "议题"],
      ["Deployments", "部署项"],
    ]
  );
  assert.equal(core.lookup(dictionary, "Issues"), "议题");
  assert.equal(core.lookup(dictionary, "Marketplace"), "市场");
  assert.equal(core.lookup(dictionary, "Deployments"), "部署项");
});

test("toSelectionKey 只接受含英文字母、长度合理的选区文本", () => {
  assert.equal(core.toSelectionKey("  Pull \n requests "), "Pull requests");
  assert.equal(core.toSelectionKey("已经是中文"), null);
  assert.equal(core.toSelectionKey("12345"), null);
  assert.equal(core.toSelectionKey("   "), null);
  assert.equal(core.toSelectionKey("A".repeat(201)), null);
});

test("formatEntries 与 parseEntriesText 可往返，且能处理反引号、反斜杠与 $", () => {
  const entries = [
    ["Use `code` in $PATH", "在 $PATH 中使用 `code`"],
    ["A\\B", "甲\\乙"],
  ];
  const snippet = core.formatEntries(entries);
  assert.match(snippet, /^ {2}\[`/);
  assert.deepEqual(toPlain(core.parseEntriesText(snippet)), entries);
  // 可以直接贴进 translations.js 的代码行（允许末尾逗号）
  assert.deepEqual(toPlain(core.parseEntriesText("  [`Deployments`, `部署`],\n  [`Actions`, `操作`],")), [
    ["Deployments", "部署"],
    ["Actions", "操作"],
  ]);
  assert.deepEqual(toPlain(core.parseEntriesText(JSON.stringify(entries))), entries);
  assert.deepEqual(toPlain(core.parseEntriesText('{"Deployments":"部署"}')), [["Deployments", "部署"]]);
  assert.deepEqual(toPlain(core.parseEntriesText("随便写点什么")), []);
  assert.deepEqual(toPlain(core.parseEntriesText("")), []);
});

test("parseEntriesText 能解析内置词典文件中的全部词条", () => {
  const source = fs.readFileSync(path.join(root, "src/js/translations.js"), "utf8");
  assert.ok(allData.length >= 656);
  assert.deepEqual(toPlain(core.parseEntriesText(source)), toPlain(allData));
});

test("内置词条跳过写死分支名的提示，统一 Actions 作业用语，避免单独翻译句子片段", () => {
  const terms = new Map(allData);
  assert.equal(terms.has("Commit directly to the main branch"), false);
  assert.equal(terms.has("Your main branch isn't protected"), false);
  for (const key of ["Re-run all jobs", "Re-run failed jobs"]) {
    assert.ok(terms.get(key).includes(terms.get("Jobs")));
  }
  for (const key of ["You can", "@mention", "other users and organizations to link to them."]) {
    assert.equal(terms.has(key), false);
  }
});

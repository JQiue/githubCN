import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const toPlain = (value) => JSON.parse(JSON.stringify(value));

// ---- 一个只实现 content.js 所需 API 的极简假 DOM ----
function matchesSingle(element, selector) {
  const sel = selector.trim();
  if (sel.startsWith("#")) return element.getAttribute("id") === sel.slice(1);
  if (sel.startsWith(".")) {
    return (element.getAttribute("class") || "").split(/\s+/).includes(sel.slice(1));
  }
  const attr = sel.match(/^\[([a-zA-Z0-9_-]+)(?:=['"]?([^'"\]]*)['"]?)?\]$/);
  if (attr) {
    const value = element.getAttribute(attr[1]);
    if (attr[2] === undefined) return value !== null;
    return value === attr[2];
  }
  return element.tagName.toLowerCase() === sel.toLowerCase();
}

class FakeNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  appendChild(child) {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
}

class FakeText extends FakeNode {
  constructor(value) {
    super(3);
    this.nodeValue = value;
  }
  get textContent() {
    return this.nodeValue;
  }
  set textContent(value) {
    this.nodeValue = value;
  }
}

class FakeElement extends FakeNode {
  constructor(tagName, attributes = {}) {
    super(1);
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map(Object.entries(attributes));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  matches(selectorList) {
    return selectorList.split(",").some((selector) => matchesSingle(this, selector));
  }
  closest(selectorList) {
    for (let node = this; node && node.nodeType === 1; node = node.parentNode) {
      if (node.matches(selectorList)) return node;
    }
    return null;
  }
  appendChild(child) {
    super.appendChild(child);
    return child;
  }
}

function el(tag, attributes, children = []) {
  const element = new FakeElement(tag, attributes);
  for (const child of children) {
    element.appendChild(typeof child === "string" ? new FakeText(child) : child);
  }
  return element;
}

function createEnvironment() {
  const observers = [];
  const listeners = new Map();
  const document = {
    body: null,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    dispatch(type) {
      for (const listener of listeners.get(type) || []) listener({ type });
    },
  };
  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe(target, options) {
      this.target = target;
      this.options = options;
    }
    disconnect() {}
  }
  const context = vm.createContext({
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, COMMENT_NODE: 8 },
    document,
    MutationObserver: FakeMutationObserver,
    requestAnimationFrame: (callback) => callback(),
  });
  return { context, document, observers };
}

function mount(body, environment) {
  environment.document.body = body;
  environment.context.watchDictionary = (apply) => {
    apply(JSON.parse(fs.readFileSync(path.join(root, "src/dictionary/zh-CN.json"), "utf8")));
  };
  for (const file of ["src/js/core.js", "src/js/rich-text.js", "src/js/rules.js", "src/js/content.js"]) {
    const filePath = path.join(root, file);
    vm.runInContext(fs.readFileSync(filePath, "utf8"), environment.context, { filename: filePath });
  }
}

test("初始扫描：翻译文本并保留首尾空白，跳过用户内容与代码区", () => {
  const env = createEnvironment();
  const body = el("body", {}, [
    el("header", {}, [
      el("nav", {}, [
        el("a", {}, ["  Pull requests "]),
        el("span", { title: "Settings" }, ["Sign out"]),
      ]),
    ]),
    el("main", {}, [
      el("h1", {}, ["Issues"]),
      el("div", { class: "markdown-body" }, [el("p", {}, ["Issues"]), el("h2", {}, ["Settings"])]),
      el("pre", {}, ["Pull requests"]),
      el("code", {}, ["Settings"]),
      el("div", { class: "comment-body" }, ["Marketplace"]),
    ]),
    el("input", { type: "text", placeholder: "Search or jump to…", value: "Issues" }),
    el("textarea", { placeholder: "Filter" }, ["Issues"]),
    el("input", { type: "submit", value: "Sign in" }),
  ]);
  mount(body, env);

  assert.equal(body.childNodes[0].childNodes[0].childNodes[0].childNodes[0].nodeValue, "  拉取请求 ");
  assert.equal(body.childNodes[0].childNodes[0].childNodes[1].childNodes[0].nodeValue, "退出登录");
  assert.equal(body.childNodes[0].childNodes[0].childNodes[1].getAttribute("title"), "设置");
  assert.equal(body.childNodes[1].childNodes[0].childNodes[0].nodeValue, "问题");
  // 用户内容、README、代码区保持原样
  const markdown = body.childNodes[1].childNodes[1];
  assert.equal(markdown.childNodes[0].childNodes[0].nodeValue, "Issues");
  assert.equal(markdown.childNodes[1].childNodes[0].nodeValue, "Settings");
  assert.equal(body.childNodes[1].childNodes[2].childNodes[0].nodeValue, "Pull requests");
  assert.equal(body.childNodes[1].childNodes[3].childNodes[0].nodeValue, "Settings");
  assert.equal(body.childNodes[1].childNodes[4].childNodes[0].nodeValue, "Marketplace");
  // 表单元素
  assert.equal(body.childNodes[2].getAttribute("placeholder"), "搜索或跳转至…");
  assert.equal(body.childNodes[2].getAttribute("value"), "Issues");
  assert.equal(body.childNodes[3].getAttribute("placeholder"), "筛选");
  assert.equal(body.childNodes[3].childNodes[0].nodeValue, "Issues");
  assert.equal(body.childNodes[4].getAttribute("value"), "登录");
});

test("MutationObserver：增量翻译新增节点、文本变化与属性变化", () => {
  const env = createEnvironment();
  const body = el("body", {});
  mount(body, env);
  assert.equal(env.observers.length, 1);
  const observer = env.observers[0];
  assert.equal(observer.target, body);
  assert.equal(observer.options.subtree, true);
  assert.equal(observer.options.attributes, true);
  assert.ok(observer.options.attributeFilter.includes("placeholder"));

  // 新增元素子树
  const added = el("div", {}, [el("span", {}, ["Packages"]), el("span", { class: "markdown-body" }, ["Packages"])]);
  body.appendChild(added);
  observer.callback([{ type: "childList", addedNodes: [added] }]);
  assert.equal(added.childNodes[0].childNodes[0].nodeValue, "软件包");
  assert.equal(added.childNodes[1].childNodes[0].nodeValue, "Packages");

  // 新增裸文本节点
  const text = new FakeText("Explore");
  body.appendChild(text);
  observer.callback([{ type: "childList", addedNodes: [text] }]);
  assert.equal(text.nodeValue, "探索");

  // 已有文本节点内容变化
  text.nodeValue = "Marketplace";
  observer.callback([{ type: "characterData", target: text }]);
  assert.equal(text.nodeValue, "市场");

  // 排除区内的文本变化不处理
  const readmeText = added.childNodes[1].childNodes[0];
  readmeText.nodeValue = "Discussions";
  observer.callback([{ type: "characterData", target: readmeText }]);
  assert.equal(readmeText.nodeValue, "Discussions");

  // placeholder 属性变化
  const input = el("input", { type: "text", placeholder: "Find a repository…" });
  body.appendChild(input);
  observer.callback([{ type: "attributes", target: input, attributeName: "placeholder" }]);
  assert.equal(input.getAttribute("placeholder"), "查找仓库");

  // 用户输入框的 value 属性变化不翻译
  input.setAttribute("value", "Issues");
  observer.callback([{ type: "attributes", target: input, attributeName: "value" }]);
  assert.equal(input.getAttribute("value"), "Issues");

  // 已翻译成中文的内容再次进入观察器不会变化（收敛）
  observer.callback([{ type: "characterData", target: text }]);
  assert.equal(text.nodeValue, "市场");
});

test("代码编辑器与可编辑区域不被翻译（在线提交代码安全）", () => {
  const env = createEnvironment();
  const body = el("body", {}, [
    el("div", { contenteditable: "plaintext-only" }, ["Issues"]),
    el("div", { class: "cm-editor" }, [
      el("div", { class: "cm-content", contenteditable: "true" }, [
        el("div", { class: "cm-line" }, ["Settings"]),
      ]),
    ]),
    el("div", { class: "monaco-editor" }, [el("div", { class: "view-lines" }, ["Packages"])]),
    el("textarea", {}, ["Issues"]),
    el("input", { type: "text", placeholder: "Search or jump to…", value: "Issues" }),
    el("p", {}, ["Marketplace"]),
  ]);
  mount(body, env);

  assert.equal(body.childNodes[0].childNodes[0].nodeValue, "Issues");
  assert.equal(body.childNodes[1].childNodes[0].childNodes[0].childNodes[0].nodeValue, "Settings");
  assert.equal(body.childNodes[2].childNodes[0].childNodes[0].nodeValue, "Packages");
  assert.equal(body.childNodes[3].childNodes[0].nodeValue, "Issues");
  assert.equal(body.childNodes[4].getAttribute("placeholder"), "搜索或跳转至…");
  assert.equal(body.childNodes[4].getAttribute("value"), "Issues");
  assert.equal(body.childNodes[5].childNodes[0].nodeValue, "市场");

  // 动态输入到 textarea / contenteditable 中也不翻译
  const observer = env.observers[0];
  const textareaText = body.childNodes[3].childNodes[0];
  textareaText.nodeValue = "Packages";
  observer.callback([{ type: "characterData", target: textareaText }]);
  assert.equal(textareaText.nodeValue, "Packages");

  const addedText = new FakeText("Explore");
  body.childNodes[3].appendChild(addedText);
  observer.callback([{ type: "childList", addedNodes: [addedText] }]);
  assert.equal(addedText.nodeValue, "Explore");

  const editableText = body.childNodes[0].childNodes[0];
  editableText.nodeValue = "Settings";
  observer.callback([{ type: "characterData", target: editableText }]);
  assert.equal(editableText.nodeValue, "Settings");
});

test("Turbo/pjax 路由事件触发整页重新扫描", () => {
  const env = createEnvironment();
  const span = el("span", {}, ["Repositories"]);
  const body = el("body", {}, [span]);
  mount(body, env);
  assert.equal(span.childNodes[0].nodeValue, "仓库");

  // 模拟 Turbo 直接替换文本且未经过 MutationObserver 的情况
  span.childNodes[0].nodeValue = "Following";
  env.document.dispatch("turbo:load");
  assert.equal(span.childNodes[0].nodeValue, "正在关注");
  env.document.dispatch("pjax:end");
  span.childNodes[0].nodeValue = "Discussions";
  env.document.dispatch("pjax:end");
  assert.equal(span.childNodes[0].nodeValue, "讨论");
});

function createFakeChrome(initialDictionary) {
  const data = {};
  if (initialDictionary !== undefined) data.userDictionary = initialDictionary;
  const changeListeners = [];
  const api = {
    storage: {
      local: {
        get(keys, callback) {
          const result = {};
          for (const key of keys) {
            if (key in data) result[key] = data[key];
          }
          callback(result);
        },
        set(items, callback) {
          const changes = {};
          for (const [key, value] of Object.entries(items)) {
            changes[key] = { oldValue: data[key], newValue: value };
            data[key] = value;
          }
          if (typeof callback === "function") callback();
          for (const listener of changeListeners) listener(changes, "local");
          return Promise.resolve();
        },
      },
      onChanged: {
        addListener(listener) {
          changeListeners.push(listener);
        },
      },
    },
    runtime: { sendMessage() {}, lastError: null },
  };
  return {
    api,
    data,
    fireChange(changes) {
      for (const listener of changeListeners) listener(changes, "local");
    },
  };
}

test("个人词库：加载时覆盖内置词条，并随存储变化更新与还原", () => {
  const env = createEnvironment();
  const fake = createFakeChrome([["Issues", "议题"]]);
  env.context.chrome = fake.api;

  const issues = el("span", {}, ["Issues"]);
  const marketplace = el("span", {}, ["Marketplace"]);
  const body = el("body", {}, [issues, marketplace]);
  mount(body, env);

  // 初始加载：Issues 使用个人译法，Marketplace 仍用内置译法
  assert.equal(issues.childNodes[0].nodeValue, "议题");
  assert.equal(marketplace.childNodes[0].nodeValue, "市场");

  // 其他页面（如选项页）修改了词库：更新个人译文并翻译新命中的词条
  fake.fireChange({
    userDictionary: {
      newValue: [
        ["Issues", "议题列表"],
        ["Marketplace", "集市"],
      ],
    },
  });
  assert.equal(issues.childNodes[0].nodeValue, "议题列表");
  assert.equal(marketplace.childNodes[0].nodeValue, "集市");

  // 删除个人词条：Issues 回到内置译文，Marketplace 回到内置译文
  fake.fireChange({ userDictionary: { oldValue: fake.data.userDictionary, newValue: [] } });
  assert.equal(issues.childNodes[0].nodeValue, "问题");
  assert.equal(marketplace.childNodes[0].nodeValue, "市场");
});

test("小窗写入失败时保留原词条和页面译文，仍可重试", async () => {
  const env = createEnvironment();
  const fake = createFakeChrome([["Issues", "议题"]]);
  env.context.chrome = fake.api;
  let ui;
  env.context.GithubCNUI = { create(options) { ui = options; } };
  const label = el("span", {}, ["Issues"]);
  mount(el("body", {}, [label]), env);
  const local = fake.api.storage.local;
  const originalSet = local.set;
  local.set = (_, callback) => {
    fake.api.runtime.lastError = { message: "quota" };
    callback();
    fake.api.runtime.lastError = null;
  };
  await assert.rejects(ui.saveEntry("Issues", "工单"), /quota/);
  assert.equal(ui.getUserEntry("Issues"), "议题");
  assert.equal(label.childNodes[0].nodeValue, "议题");
  local.set = () => Promise.reject(new Error("unavailable"));
  await assert.rejects(ui.deleteEntry("Issues"), /unavailable/);
  assert.equal(ui.getUserEntry("Issues"), "议题");
  assert.equal(label.childNodes[0].nodeValue, "议题");
  local.set = originalSet;
  await ui.saveEntry("Issues", "工单");
  assert.equal(label.childNodes[0].nodeValue, "工单");
});

test("小窗回调：保存/删除个人词条立即生效并持久化到 storage", async () => {
  const env = createEnvironment();
  const fake = createFakeChrome();
  env.context.chrome = fake.api;

  let uiOptions = null;
  env.context.GithubCNUI = {
    create(options) {
      uiOptions = options;
      return {};
    },
  };

  const marketplace = el("span", {}, ["Marketplace"]);
  const deployments = el("span", {}, ["Deployments"]);
  const placeholder = el("input", { type: "text", placeholder: "Find a repository…" });
  const body = el("body", {}, [marketplace, deployments, placeholder]);
  mount(body, env);

  assert.ok(uiOptions, "content.js 应初始化小窗");
  assert.equal(uiOptions.getUserEntry("Marketplace"), null);
  assert.equal(uiOptions.getCurrentTranslation("Marketplace"), "市场");
  assert.equal(marketplace.childNodes[0].nodeValue, "市场");
  assert.equal(deployments.childNodes[0].nodeValue, "Deployments");
  assert.equal(placeholder.getAttribute("placeholder"), "查找仓库");

  // 覆盖内置词条 + 翻译原本没有命中的词条
  await uiOptions.saveEntry("Marketplace", "集市");
  await uiOptions.saveEntry("Deployments", "部署项");
  assert.equal(marketplace.childNodes[0].nodeValue, "集市");
  assert.equal(deployments.childNodes[0].nodeValue, "部署项");
  assert.equal(uiOptions.getUserEntry("Marketplace"), "集市");
  assert.equal(uiOptions.getCurrentTranslation("Deployments"), "部署项");
  assert.deepEqual(toPlain(fake.data.userDictionary), [
    ["Marketplace", "集市"],
    ["Deployments", "部署项"],
  ]);

  // 再次保存相同原文 = 覆盖译文
  await uiOptions.saveEntry("Marketplace", "市场（个人）");
  assert.equal(marketplace.childNodes[0].nodeValue, "市场（个人）");
  assert.deepEqual(toPlain(fake.data.userDictionary), [
    ["Marketplace", "市场（个人）"],
    ["Deployments", "部署项"],
  ]);

  // 删除个人词条：已翻译的节点还原或回退到内置译文
  await uiOptions.deleteEntry("Marketplace");
  await uiOptions.deleteEntry("Deployments");
  assert.equal(marketplace.childNodes[0].nodeValue, "市场");
  assert.equal(deployments.childNodes[0].nodeValue, "Deployments");
  assert.equal(uiOptions.getUserEntry("Marketplace"), null);
  assert.deepEqual(toPlain(fake.data.userDictionary), []);
});

test("个人词条同样作用于属性翻译，删除后还原", async () => {
  const env = createEnvironment();
  const fake = createFakeChrome([["Find a repository…", "寻找仓库"]]);
  env.context.chrome = fake.api;

  let uiOptions = null;
  env.context.GithubCNUI = {
    create(options) {
      uiOptions = options;
      return {};
    },
  };

  const input = el("input", { type: "text", placeholder: "Find a repository…" });
  const body = el("body", {}, [input]);
  mount(body, env);
  assert.equal(input.getAttribute("placeholder"), "寻找仓库");

  await uiOptions.deleteEntry("Find a repository…");
  assert.equal(input.getAttribute("placeholder"), "查找仓库");
});

test("状态、操作与术语偏好分别匹配，个人词条优先，暂停能恢复原文", () => {
  const env = createEnvironment();
  const fake = createFakeChrome();
  env.context.chrome = fake.api;
  const state = el("span", { class: "State" }, ["Open"]);
  const button = el("button", { title: "Open" }, ["Open"]);
  const nav = el("a", {}, ["Issues"]);
  const title = el("bdi", { class: "js-issue-title" }, ["Open"]);
  const close = el("button", { class: "js-comment-and-button" }, ["Close"]);
  const closeIssue = el("button", { "data-testid": "close-issue-button" }, ["Close"]);
  mount(el("body", {}, [state, button, nav, title, close, closeIssue]), env);
  const text = (node) => node.childNodes[0].nodeValue;
  assert.equal(text(close), "关闭");
  assert.equal(text(closeIssue), "关闭问题");
  assert.equal(text(state), "未关闭");
  assert.equal(text(button), "打开");
  assert.equal(text(title), "Open");
  fake.fireChange({ interfaceDisplay: { newValue: { mode: "bilingual", technical: true } } });
  assert.equal(text(state), "未关闭 (Open)");
  assert.equal(button.getAttribute("title"), "打开 (Open)");
  assert.equal(text(nav), "Issues");
  fake.fireChange({ userDictionary: { newValue: [["Open", "开启"], ["Issues", "工单"]] } });
  assert.equal(text(state), "开启 (Open)");
  assert.equal(text(nav), "工单 (Issues)");
  fake.fireChange({ interfaceDisplay: { newValue: { paused: true } } });
  assert.equal(text(state), "Open");
  assert.equal(button.getAttribute("title"), "Open");
  fake.fireChange({ interfaceDisplay: { newValue: {} } });
  assert.equal(text(state), "开启");
});

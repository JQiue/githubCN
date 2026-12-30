import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const src = fileURLToPath(new URL("../src", import.meta.url));
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  args: ["--disable-extensions-except=" + src, "--load-extension=" + src],
});
context.setDefaultTimeout(5000);
const errors = [];
context.on("weberror", (error) => errors.push(error.error().message));

try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const base = new URL(worker.url()).host;
  const panel = await context.newPage();
  await panel.goto("chrome-extension://" + base + "/sidepanel.html");
  const page = await context.newPage();
  await context.route("https://github.com/**", (route) => route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><body>
      <nav><a id="actions-tab" href="/org/repo/actions">Actions</a></nav>
      <button id="open" title="Open">Open</button><span class="State">Open</span>
      <button id="unknown">Inspect timeline</button><input placeholder="Settings" value="Issues">
      <button id="shortcut">Type <kbd>/</kbd> to search</button>
      <nav><a href="/org">org</a><a href="/org/repo">repo</a><a>Copilot</a></nav>
      <button>OIDC</button><button id="split"><span>Interaction</span> limits</button>
      <button>Code review limits</button><button>Policy insights</button><button>Webhooks</button>
      <button>Internet access</button><button>Advanced Security</button>
      <code>Issues</code><div contenteditable>Settings</div>
      <article style="padding:50px" class="markdown-body"><p>Use <code>npm</code> now.</p><button>Secret label</button></article>
      <article style="padding:50px" class="markdown-body"><p>Another comment.</p></article>
    </body>`,
  }));
  await page.goto("https://github.com/org/repo");
  await panel.setViewportSize({ width: 360, height: 790 });
  assert.equal(await page.locator(".githubcn-content-dock").isVisible(), false, "LLM 未开启时隐藏按钮");
  const check = (selector, value) => page.waitForFunction(
    ([css, expected]) => document.querySelector(css)?.textContent === expected, [selector, value]
  );
  await check("#open", "打开");
  await check(".State", "未关闭");
  await check("#actions-tab", "GitHub Actions");
  await check("body > code", "Issues");
  await check("[contenteditable]", "Settings");
  assert.equal(await page.locator("body > input").inputValue(), "Issues");
  // 拦截后台的远程词库请求，保留扩展自身的离线资源加载。
  const settings = await context.newPage();
  await settings.goto("chrome-extension://" + base + "/options.html");
  const nextVersion = await worker.evaluate(async () => {
    const url = chrome.runtime.getURL("dictionary/zh-CN.json");
    const data = await (await fetch(url)).json();
    data.version++;
    data.entries = data.entries.filter(([key]) => key !== "Settings");
    data.entries.push(["Inspect timeline", "查看时间线"]);
    const body = JSON.stringify(data);
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    const sha256 = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
    const meta = { schema: 1, version: data.version, entries: data.entries.length, commit: "a".repeat(40), sha256 };
    globalThis.originalFetch = fetch;
    globalThis.fetch = async (target, init) => {
      if (!target.startsWith("https://raw.githubusercontent.com/")) return originalFetch(target, init);
      return new Response(target.endsWith("/manifest.json") ? JSON.stringify(meta) : body);
    };
    return data.version;
  });
  await settings.locator("#dictionary-auto").uncheck();
  await settings.click("#dictionary-check");
  await settings.getByText("词库已更新", { exact: true }).waitFor();
  await settings.getByText("版本 " + nextVersion + " · ", { exact: false }).waitFor();
  await check("#unknown", "查看时间线");
  await page.waitForFunction(() => document.querySelector("body > input").placeholder === "Settings");
  await settings.click("#dictionary-check");
  await settings.getByText("已是最新版本", { exact: true }).waitFor();
  await worker.evaluate(async () => {
    globalThis.fetch = originalFetch;
    await chrome.storage.local.remove("remoteDictionary");
  });
  await check("#unknown", "Inspect timeline");
  await page.waitForFunction(() => document.querySelector("body > input").placeholder === "设置");
  await settings.close();
  console.log("OK: dictionary update, deletion, open tab refresh and offline fallback");

  await page.keyboard.down("Alt");
  await page.keyboard.down("g");
  await check("#open", "Open");
  assert.equal(await page.locator("#open").getAttribute("title"), "Open");
  await page.keyboard.up("g");
  await page.keyboard.up("Alt");
  await check("#open", "打开");
  await panel.click("#bilingual");
  await check("#open", "打开 (Open)");
  await panel.click("#pause");
  await check("#open", "Open");
  await page.evaluate(() => {
    const el = document.createElement("button");
    el.id = "later";
    el.textContent = "Issues";
    document.body.append(el);
  });
  await check("#later", "Issues");
  await panel.click("#bilingual");
  await check("#later", "问题 (Issues)");
  await panel.click("#chinese");
  await panel.check("#technical");
  await check("#later", "Issues");
  await panel.uncheck("#technical");
  await check("#later", "问题");
  console.log("OK: display, temporary original, dynamic nodes and exclusions");

  // 侧边栏在测试环境以扩展页打开，保持 GitHub 标签页为活动页。
  await check("#shortcut", "按 / 搜索");
  await check("#shortcut kbd", "/");
  await panel.click("#tab-pending");
  await page.bringToFront();
  await panel.evaluate(() => document.querySelector("#scan").click());
  await panel.locator(".term").first().waitFor();
  await panel.bringToFront();
  const labels = panel.locator(".term");
  const names = await labels.allTextContents();
  assert.deepEqual(names, ["Inspect timeline", "Interaction limits", "Code review limits",
    "Policy insights", "Webhooks", "Internet access", "Advanced Security"]);
  await panel.check("#abbreviations");
  await panel.getByText("OIDC", { exact: true }).waitFor();
  await panel.uncheck("#abbreviations");
  await panel.fill("#find", "review");
  assert.deepEqual(await labels.allTextContents(), ["Code review limits"]);
  await panel.fill("#find", "");
  await panel.locator("[data-action=ignore]").last().click();
  await panel.waitForFunction(() => document.querySelector("#remaining").textContent === "6");
  await panel.click("#tab-tools");
  await panel.locator("summary").first().click();
  await panel.click("#ignored button");
  await panel.click("#tab-pending");
  await panel.waitForFunction(() => document.querySelector("#remaining").textContent === "7");
  await panel.getByText("Inspect timeline", { exact: true }).click();
  await panel.fill("#candidates input", "查看时间线");
  await panel.press("#candidates input", "Enter");
  await check("#unknown", "查看时间线");
  await panel.waitForFunction(() => document.activeElement === document.querySelector("#candidates input"));
  await panel.fill("#candidates input", "互动限制");
  await panel.press("#candidates input", "Escape");
  await panel.waitForSelector("#candidates input", { state: "detached" });
  await panel.click("#tab-library");
  await panel.fill("#filter", "时间线");
  assert.equal(await panel.locator("#list li").count(), 1);
  await panel.fill("#filter", "");
  await panel.click("#tab-tools");
  assert.match(await panel.textContent("#contribution-summary"), /可新增 1 条/);
  await panel.evaluate(() => {
    navigator.clipboard.writeText = async (text) => { window.copied = text; };
  });
  await panel.click("#copy-new");
  assert.match(await panel.evaluate(() => window.copied), /Inspect timeline.*查看时间线/);
  await panel.getByText("跨设备同步", { exact: true }).click();
  panel.on("dialog", (dialog) => dialog.accept());
  await panel.click("#upload");
  await panel.getByText("已写入同步存储").waitFor();
  await panel.click("#tab-library");
  await panel.click("[data-action=delete]");
  await check("#unknown", "Inspect timeline");
  await panel.click("#tab-tools");
  await panel.click("#pull");
  await check("#unknown", "查看时间线");
  await panel.click("#remove-sync");
  await panel.getByText("已删除同步备份").waitFor();
  console.log("OK: candidate review, dictionary updates and sync round trip");

  const second = await context.newPage();
  await second.goto("https://github.com/org/repo/pull/2");
  await second.waitForFunction(() => document.querySelector("#unknown").textContent === "查看时间线");
  await second.evaluate(() => {
    const label = document.createElement("span");
    label.id = "manual";
    label.textContent = "Pin this view";
    document.body.append(label);
    const selection = getSelection();
    selection.selectAllChildren(label);
    label.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await second.click(".gcn-chip");
  await second.fill(".gcn-input", "固定此视图");
  await second.press(".gcn-input", "Enter");
  await second.waitForFunction(() => document.querySelector("#manual").textContent === "固定此视图");
  await page.evaluate(() => {
    const label = document.createElement("span");
    label.id = "manual";
    label.textContent = "Pin this view";
    document.body.append(label);
  });
  await check("#manual", "固定此视图");
  await second.evaluate(() => {
    const label = document.createElement("span");
    label.textContent = "Repository secrets";
    document.body.append(label);
    getSelection().selectAllChildren(label);
    label.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await second.click(".gcn-chip");
  const popup = second.locator(".gcn-panel");
  assert.equal(await popup.locator(".gcn-header .gcn-label").textContent(), "原文");
  assert.equal(await popup.locator(".suggest").textContent(), "AI 建议");
  await popup.locator(".suggest").click();
  await second.waitForFunction(() =>
    document.querySelector("#githubcn-translator-root").shadowRoot.querySelector(".gcn-input").value === "仓库机密");
  if (process.env.CAPTURE_PANEL === "1") {
    await second.mouse.move(0, 0);
    await popup.screenshot({ path: "docs/translation-popup.png" });
  }
  await second.click(".gcn-close");
  await popup.waitFor({ state: "hidden" });
  await second.close();
  console.log("OK: manual translation popup and cross-tab updates");

  // 在隔离的测试扩展后台提供模型响应，不访问外部服务。
  await worker.evaluate(async () => {
    chrome.permissions.contains = (_, callback) => callback(true);
    globalThis.fetch = async (_, init) => {
      const prompt = JSON.parse(init.body).messages[1].content;
      if (prompt === "Deployment rules") {
        if (!JSON.parse(init.body).messages[0].content.includes("Deployment=部署")) throw new Error("missing term");
        return Response.json({ choices: [{ message: { content: '{"translated":"部署规则"}' } }] });
      }
      if (prompt === "Interaction limits") {
        return Response.json({ choices: [{ message: { content: '{"translated":"互动限制"}' } }] });
      }
      const { blocks } = JSON.parse(prompt);
      const translations = {};
      for (const { id, text } of blocks) {
        if (text.includes("Wait here")) {
          return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
        }
        translations[id] = text.replace("Use", "使用").replace("now.", "即可。").replace("Another comment.", "另一条评论。");
      }
      const content = JSON.stringify({ translations });
      return Response.json({ choices: [{ message: { content } }] });
    };
    await chrome.storage.local.set({ llmSettings: { enabled: true, model: "local", endpoint: "https://example.invalid/v1" } });
  });
  await panel.bringToFront();
  await panel.click("#tab-pending");
  await panel.getByText("Interaction limits", { exact: true }).click();
  assert.equal(await panel.textContent("#candidates .suggest"), "AI 建议");
  await panel.click("#candidates .suggest");
  await panel.waitForFunction(() => document.querySelector("#candidates input").value === "互动限制");
  await check("#split", "Interaction limits");
  assert.equal(await panel.textContent("#progress"), "待翻译 6 条");
  await panel.setViewportSize({ width: 280, height: 600 });
  assert.ok(await panel.evaluate(() => {
    const [search, scan, clear] = ["find", "scan", "clear-scan"].map((id) => document.getElementById(id).getBoundingClientRect());
    return search.right <= scan.left && scan.right <= clear.left && Math.abs(search.top - clear.top) < 3;
  }));
  assert.ok(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await panel.setViewportSize({ width: 360, height: 740 });
  await panel.evaluate(() => scrollTo(0, 0));
  if (process.env.CAPTURE_PANEL === "1") {
    await panel.screenshot({ path: "docs/sidepanel.png", fullPage: true });
    await panel.emulateMedia({ colorScheme: "dark" });
    await panel.screenshot({ path: "docs/sidepanel-dark.png", fullPage: true });
    await panel.emulateMedia({ colorScheme: "light" });
  }
  await panel.click("#candidates .btn-primary");
  await check("#split", "互动限制");
  await panel.click("#pause");
  await check("#split", "Interaction limits");
  await panel.click("#chinese");
  await check("#split", "互动限制");
  await panel.click("#tab-library");
  await panel.click("#new");
  await panel.fill("#add-key", "Deployment rules");
  assert.equal(await panel.locator("#new svg").count(), 0);
  assert.equal(await panel.textContent("#add-form .btn-primary"), "保存");
  assert.ok(await panel.locator(".brand").evaluate((icon) => icon.naturalWidth === 48));
  assert.equal(await panel.textContent("#add-suggest"), "AI 建议");
  await panel.click("#add-suggest");
  await panel.waitForFunction(() => document.querySelector("#add-value").value === "部署规则");
  assert.equal(await panel.locator("#list li").count(), 3);
  await panel.click("#add-form .btn-primary");
  await panel.getByText("部署规则", { exact: true }).waitFor();
  if (process.env.CAPTURE_PANEL === "1") {
    await panel.screenshot({ path: "docs/library.png", fullPage: true });
  }
  await panel.locator("[data-action=edit]").last().click();
  await panel.fill("#add-value", "");
  await panel.click("#add-suggest");
  await panel.waitForFunction(() => document.querySelector("#add-value").value === "部署规则");
  await panel.click("#cancel-add");
  await panel.click("#new");
  await panel.fill("#add-key", "Secrets and variables");
  await panel.click("#add-suggest");
  await panel.waitForFunction(() => document.querySelector("#add-value").value === "机密和变量");
  if (process.env.CAPTURE_PANEL === "1") {
    await panel.mouse.move(0, 0);
    await panel.screenshot({ path: "docs/add-entry.png", fullPage: true });
  }
  await panel.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (message) => message.text === "Late reply"
      ? new Promise((resolve) => { window.finishSuggestion = resolve; }) : original(message);
  });
  await panel.fill("#add-key", "Late reply");
  await panel.click("#add-suggest");
  await panel.fill("#add-value", "手动译文");
  await panel.evaluate(() => window.finishSuggestion({ ok: true, translation: "过期译文" }));
  assert.equal(await panel.inputValue("#add-value"), "手动译文");
  console.log("OK: model suggestion, narrow layout, split control translation and manual entry");
  const article = page.locator("article").first();
  await page.bringToFront();
  await article.hover();
  const dock = page.locator(".githubcn-content-dock button").first();
  await dock.click();
  await check("article p", "使用 npm 即可。");
  await check("article p code", "npm");
  await article.hover();
  await dock.click();
  await check("article p", "Use npm now.");
  await page.evaluate(() => {
    history.pushState({}, "", "/org/repo/issues/1");
    document.dispatchEvent(new Event("turbo:load"));
  });
  await page.locator(".githubcn-content-dock").nth(1).waitFor({ state: "attached" });
  await page.locator("article").nth(1).hover();
  await page.locator(".githubcn-content-dock button").nth(1).click();
  await check("article + article p", "另一条评论。");
  await check("article p", "Use npm now.");
  await page.evaluate(() => { document.querySelector("article p").textContent = "Wait here."; });
  await article.hover();
  await dock.click();
  await page.getByRole("button", { name: "取消" }).click();
  await check("article p", "Wait here.");
  await check(".githubcn-content-dock button span", "翻译");
  console.log("OK: README markup, restore, Turbo navigation, comments and cancellation");
  const options = await context.newPage();
  await options.goto("chrome-extension://" + base + "/options.html");
  await options.waitForFunction(() => document.querySelector("#llm-cache-count").textContent === "4");
  await options.click("#llm-clear-cache");
  await options.waitForFunction(() => document.querySelector("#llm-cache-count").textContent === "0");
  console.log("OK: settings cache count and clear");

  // 长原文、连续英文字符、连续中文都不能把滚动区域扩到整个侧边栏。
  await panel.bringToFront();
  await panel.click("#cancel-add");
  await panel.setViewportSize({ width: 280, height: 600 });
  await worker.evaluate(() => chrome.storage.local.set({
    userDictionary: Array.from({ length: 20 }, (_, i) => [
      i + " " + (i % 2 ? "Long label ".repeat(16) : "W".repeat(160)),
      "中文翻译".repeat(32),
    ]),
  }));
  await panel.waitForFunction(() => document.querySelectorAll("#list li").length === 20);

  async function checkListScroll(selector) {
    const layout = await panel.locator(selector).evaluate((list) => {
      const root = document.documentElement;
      const section = list.closest("[role=tabpanel]");
      const toolbar = section.querySelector(".bar, summary");
      const before = toolbar.getBoundingClientRect().top;
      list.scrollTop = list.scrollHeight;
      return {
        pageOverflow: [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight],
        listOverflowX: list.scrollWidth - list.clientWidth,
        panelOverflow: section.scrollHeight - section.clientHeight,
        scrolled: list.scrollTop > 0,
        toolbarFixed: toolbar.getBoundingClientRect().top === before,
        lastVisible: list.lastElementChild.getBoundingClientRect().bottom <= innerHeight,
      };
    });
    assert.deepEqual(layout, {
      pageOverflow: [0, 0], listOverflowX: 0, panelOverflow: 0, scrolled: true, toolbarFixed: true, lastVisible: true,
    });
  }
  await checkListScroll("#list");
  await panel.locator("#list [data-action=edit]").last().click();
  await panel.locator("#add-value").waitFor();
  await panel.setViewportSize({ width: 280, height: 420 });
  await panel.locator("#add-form .btn-primary").scrollIntoViewIfNeeded();
  assert.ok(await panel.evaluate(() => {
    const save = document.querySelector("#add-form .btn-primary").getBoundingClientRect();
    return save.bottom <= innerHeight && document.documentElement.scrollHeight === innerHeight;
  }));
  await panel.click("#cancel-add");
  await panel.setViewportSize({ width: 280, height: 600 });
  await panel.fill("#filter", "中文");
  assert.equal(await panel.locator("#list").evaluate((list) => list.scrollTop), 0);
  await page.evaluate(() => {
    for (const letter of "abcdefghijklmnop") {
      const button = document.createElement("button");
      button.textContent = "Long" + letter.repeat(74);
      document.body.append(button);
    }
  });
  await panel.click("#tab-pending");
  await page.bringToFront();
  await panel.evaluate(() => document.querySelector("#scan").click());
  await panel.waitForFunction(() => document.querySelectorAll("#candidates li").length >= 16);
  await panel.bringToFront();
  await checkListScroll("#candidates");
  await panel.locator(".term").last().click();
  await checkListScroll("#candidates");
  assert.deepEqual(errors, []);
  await worker.evaluate(() => chrome.storage.local.set({
    ignoredTerms: Array.from({ length: 40 }, (_, i) => "Ignored" + "K".repeat(72) + i),
  }));
  await panel.click("#tab-tools");
  await panel.evaluate(() => {
    for (const details of document.querySelectorAll("#tools details")) {
      details.open = !!details.querySelector("#ignored");
    }
  });
  await panel.waitForFunction(() => document.querySelectorAll("#ignored li").length === 40);
  await checkListScroll("#ignored");
  await panel.locator("#ignored button").last().click();
  await panel.waitForFunction(() => document.querySelectorAll("#ignored li").length === 39);
  await checkListScroll("#ignored");
  console.log("OK: long entries wrap and all three lists scroll independently");
  await page.goto("https://github.com/settings/profile");
  const note = "Your achievements will be shown on your profile.";
  const description = "Enabling this will hide your contributions and activity from your GitHub profile and from social features like followers, stars, feeds, leaderboards and releases.";
  await page.evaluate(({ note, description }) => {
    document.body.insertAdjacentHTML("beforeend", `
      <h2>Jobs profile</h2>
      <label><input type="checkbox">Show Achievements on my profile</label>
      <p class="note" id="achievement"></p>
      <div class="note" id="description"></div>
      <span>2FA: SSH / GPG (2)</span>
      <a href="/settings/profile">Learn about profile privacy</a>
      <input placeholder="Find a member" value="Private input">
      <input type="submit" value="Update preferences">
      <textarea>Private draft</textarea>
      <div class="comment-body">Private comment</div>
      <div class="markdown-body">Private README</div>
      <div class="js-issue-title">Private issue</div>
      <div class="author">Private author</div>
      <a data-hovercard-type="repository">Private repository</a>
      <code>Private code</code><div contenteditable>Private editor</div>
      <div style="display:none"><span>Private hidden</span></div>
      <span style="visibility:hidden">Private invisible</span>
      <p>Ignored entry</p>
    `);
    document.querySelector("#achievement").textContent = note;
    document.querySelector("#description").textContent = description;
    for (let i = 1; i <= 105; i++) {
      const row = document.createElement("div");
      row.textContent = "Preference number " + i;
      document.body.prepend(row);
    }
  }, { note, description });
  const scan = () => worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return chrome.tabs.sendMessage(tab.id, { type: "githubcn:collect", ignored: ["Ignored entry"] }, { frameId: 0 });
  });
  await page.bringToFront();
  const results = await scan();
  for (const key of [note, description, "Jobs profile", "Show Achievements on my profile",
    "2FA: SSH / GPG (2)", "Learn about profile privacy", "Find a member", "Update preferences",
    "Preference number 1", "Preference number 105"]) {
    assert.ok(results.includes(key), "Missing candidate: " + key);
  }
  assert.equal(results.filter((key) => key.startsWith("Preference number ")).length, 105);
  assert.deepEqual(results.filter((key) => /^(Private |Ignored entry$|Settings$)/.test(key)), []);
  await panel.click("#tab-pending");
  await page.bringToFront();
  await panel.evaluate(() => document.querySelector("#scan").click());
  await panel.bringToFront();
  await panel.fill("#find", note);
  await panel.locator("#candidates .term", { hasText: note }).click();
  await panel.fill("#candidates input", "你的成就将显示在个人资料中。");
  await panel.press("#candidates input", "Enter");
  await check("#achievement", "你的成就将显示在个人资料中。");
  await page.bringToFront();
  assert.ok(!(await scan()).includes(note));
  assert.deepEqual(errors, []);
  console.log("OK: profile settings, more than 80 labels, exclusions and saved translations");

  // 用真实的扩展消息、页面事件与本地存储验证富文本往返。
  const sentence = "You can manage verified email addresses in your ⟦0⟧email settings⟦/0⟧.";
  const original = "You can manage verified email addresses in your email settings.";
  const translated = "你可以在电子邮件设置中管理已验证的电子邮件地址。";
  await page.evaluate(() => {
    document.body.insertAdjacentHTML("afterbegin", `
      <p id="mention">You can <strong>@mention</strong> other users and organizations to link to them.</p>
      <p id="mail">You can manage verified email addresses in your <a href="/settings/emails">email settings</a>.</p>
      <p id="mixed">Press <kbd>Ctrl</kbd> to run <code>npm install</code> or <strong>read <em>details</em></strong><br>in <span>help</span>.</p>
      <p id="reorder">Open <a href="#one">first</a> or <a href="#two">second</a>.</p>
    `);
    window.originalLink = document.querySelector("#mail a");
    window.originalLink.addEventListener("click", (event) => {
      event.preventDefault();
      window.linkClicked = true;
    });
    scrollTo(0, 0);
  });
  const candidates = await scan();
  assert.equal(await page.locator("#mention strong").textContent(), "@ 提及");
  assert.ok(candidates.includes(sentence));
  assert.ok(!candidates.includes("email settings"));
  const mixed = candidates.find((key) => key.startsWith("Press ⟦"));
  assert.equal(mixed, "Press ⟦0⟧ to run ⟦1⟧ or ⟦2⟧read ⟦3⟧details⟦/3⟧⟦/2⟧⟦4⟧in ⟦5⟧help⟦/5⟧.");
  await worker.evaluate(async ({ sentence, mixed }) => {
    const { userDictionary } = await chrome.storage.local.get("userDictionary");
    await chrome.storage.local.set({ userDictionary: [...userDictionary,
      [mixed, "按⟦0⟧运行⟦1⟧，或在⟦5⟧帮助⟦/5⟧中⟦4⟧⟦2⟧阅读⟦3⟧详情⟦/3⟧⟦/2⟧。"],
    ] });
    globalThis.fetch = async (_, init) => {
      const messages = JSON.parse(init.body).messages;
      if (messages[1].content !== sentence) throw new Error("unexpected rich text");
      const content = JSON.stringify({ translated: "你可以在⟦0⟧电子邮件设置⟦/0⟧中管理已验证的电子邮件地址。" });
      return Response.json({ choices: [{ message: { content } }] });
    };
  }, { sentence, mixed });
  await check("#mixed strong em", "详情");
  await check("#mixed code", "npm install");
  await check("#mixed kbd", "Ctrl");
  assert.equal(await page.locator("#mixed br").count(), 1);
  await panel.evaluate(() => document.querySelector("#scan").click());
  await panel.bringToFront();
  await panel.fill("#find", original);
  await panel.locator("#candidates .term", { hasText: "email settings" }).click();
  await panel.click("#candidates .suggest");
  await panel.waitForFunction(() => document.querySelector("#candidates .rt-fields")?.textContent.includes("电子邮件设置"));
  await check("#mail", original);
  if (process.env.CAPTURE_RICH === "1") {
    await panel.setViewportSize({ width: 360, height: 650 });
    await panel.mouse.move(0, 0);
    await panel.screenshot({ path: "docs/rich-entry.png" });
  }
  await panel.click("#candidates .btn-primary");
  await check("#mail", translated);
  await page.bringToFront();
  await page.click("#mail a");
  assert.ok(await page.evaluate(() => window.linkClicked && window.originalLink === document.querySelector("#mail a")));
  assert.equal(await page.getAttribute("#mail a", "href"), "/settings/emails");
  await panel.click("#bilingual");
  await check("#mail", translated + " (" + original + ")");
  await panel.click("#pause");
  await check("#mail", original);
  await panel.click("#chinese");
  await check("#mail", translated);
  await panel.click("#tab-library");
  await panel.fill("#filter", original);
  await panel.click("#list [data-action=edit]");
  await panel.locator("#add-form .rt-chip .rt-slot").fill("");
  await panel.click("#add-form .btn-primary");
  await panel.locator("#add-status.error").waitFor();
  await check("#mail", translated);
  await panel.locator("#add-form .rt-chip .rt-slot").fill("邮箱设置");
  await panel.click("#add-form .btn-primary");
  await check("#mail a", "邮箱设置");
  await panel.fill("#filter", original);
  await panel.click("#list [data-action=delete]");
  await check("#mail", original);
  await page.bringToFront();
  await page.evaluate(() => {
    const mail = document.querySelector("#mail");
    getSelection().selectAllChildren(mail);
    mail.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.click(".gcn-chip");
  await page.locator(".gcn-panel .rt-fields > .rt-slot").first().fill("前往");
  const linkChip = page.locator(".gcn-panel .rt-fields .rt-chip");
  await linkChip.dragTo(page.locator(".gcn-panel .rt-fields > .rt-slot").first(), {
    sourcePosition: { x: 6, y: 8 }, targetPosition: { x: 1, y: 8 },
  });
  assert.equal(await page.locator(".gcn-panel .rt-fields > .rt-slot").first().textContent(), "");
  await linkChip.press("Alt+ArrowRight");
  assert.equal(await page.locator(".gcn-panel .rt-fields > .rt-slot").first().textContent(), "前往");
  await page.locator(".gcn-panel .rt-chip .rt-slot").fill("邮箱设置");
  await page.locator(".gcn-panel .rt-fields > .rt-slot").last().fill("管理邮箱。");
  await page.click(".gcn-btn-primary");
  await check("#mail", "前往邮箱设置管理邮箱。");
  assert.ok(await page.evaluate(() => window.originalLink === document.querySelector("#mail a")));
  await panel.click("#tab-pending");
  await panel.fill("#find", "Open first or second");
  await panel.locator("#candidates .term").click();
  const chips = panel.locator("#candidates .rt-fields .rt-chip");
  await chips.first().press("Alt+ArrowRight");
  assert.equal(await chips.first().textContent(), "second");
  await panel.locator("#candidates .rt-fields > .rt-slot").first().fill("打开");
  await panel.click("#candidates .btn-primary");
  await check("#reorder a", "second");
  assert.equal(await page.getAttribute("#reorder a", "href"), "#two");
  assert.deepEqual(errors, []);
  console.log("OK: rich sentence scan, AI draft, inline editing, original links, keyboard reordering and restore");

  await page.bringToFront();
  await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", `
      <p style="margin-top:1600px" id="occurrence-a">Locate this label</p>
      <button style="margin-top:1600px" id="occurrence-b" title="Locate this label">Locate this label</button>
      <div style="height:1200px"></div>
    `);
    document.querySelector("#occurrence-b").onclick = () => { window.unwantedClick = true; };
    window.scrollTo(0, 0);
  });
  await panel.evaluate(() => document.querySelector("#scan").click());
  await panel.waitForFunction(() => document.querySelector('.term[data-key="Locate this label"]'));
  const locate = () => panel.evaluate(() => {
    document.querySelector('#candidates [data-action=locate][data-key="Locate this label"]').click();
  });
  await locate();
  await page.waitForFunction(() => document.activeElement.id === "occurrence-a");
  assert.ok(await page.evaluate(() => {
    const el = document.activeElement;
    const rect = el.getBoundingClientRect();
    return el.getAnimations().length && Math.abs(rect.top + rect.height / 2 - innerHeight / 2) < 3;
  }));
  await panel.bringToFront();
  await panel.fill("#find", "Locate this label");
  await panel.click("#candidates .term");
  await panel.fill("#candidates input", "未保存草稿");
  await page.bringToFront();
  await locate();
  await page.waitForFunction(() => document.activeElement.id === "occurrence-b");
  assert.equal(await panel.inputValue("#candidates input"), "未保存草稿");
  assert.equal(await page.getAttribute("#occurrence-a", "tabindex"), null);
  assert.ok(await page.evaluate(() => !window.unwantedClick));
  await panel.waitForFunction(() => document.querySelector("#candidates [data-action=locate]").dataset.position === "2/2");
  await page.evaluate(() => {
    const node = document.querySelector("#occurrence-a");
    const replacement = node.cloneNode(true);
    replacement.id = "new-occurrence";
    node.replaceWith(replacement);
  });
  await locate();
  await page.waitForFunction(() => document.activeElement.id === "new-occurrence");
  await page.evaluate(() => history.pushState({}, "", "/settings/emails"));
  await locate();
  await panel.waitForFunction(() => document.querySelector("#scan-status").textContent.includes("重新扫描"));
  await page.waitForFunction(() => !document.querySelector("#new-occurrence").hasAttribute("tabindex"));
  assert.deepEqual(errors, []);
  console.log("OK: locate, cycle, preserve draft, handle DOM replacement and reject stale scans");

} finally {
  await context.close();
}

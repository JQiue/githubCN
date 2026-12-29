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
      <code>Issues</code><div contenteditable>Settings</div>
      <article style="padding:50px" class="markdown-body"><p>Use <code>npm</code> now.</p><button>Secret label</button></article>
      <article style="padding:50px" class="markdown-body"><p>Another comment.</p></article>
    </body>`,
  }));
  await page.goto("https://github.com/org/repo");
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
  await page.keyboard.down("Alt");
  await page.keyboard.down("g");
  await check("#open", "Open");
  assert.equal(await page.locator("#open").getAttribute("title"), "Open");
  await page.keyboard.up("g");
  await page.keyboard.up("Alt");
  await check("#open", "打开");
  await panel.check("#bilingual");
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
  await panel.click("#pause");
  await check("#later", "问题 (Issues)");
  await panel.uncheck("#bilingual");
  await panel.check("#technical");
  await check("#later", "Issues");
  await panel.uncheck("#technical");
  await check("#later", "问题");
  console.log("OK: display, temporary original, dynamic nodes and exclusions");

  // 侧边栏在测试环境以扩展页打开，保持 GitHub 标签页为活动页。
  await panel.locator("summary").first().click();
  await page.bringToFront();
  await panel.evaluate(() => document.querySelector("#scan").click());
  await panel.locator("#candidates button", { hasText: "Inspect timeline" }).click();
  assert.deepEqual(await panel.locator("#candidates button").allTextContents(), ["Inspect timeline"]);
  await panel.fill("#add-value", "查看时间线");
  if (process.env.CAPTURE_PANEL === "1") {
    await panel.setViewportSize({ width: 360, height: 800 });
    await panel.screenshot({ path: "docs/sidepanel.png", fullPage: true });
  }
  await panel.click("#add-form button");
  await check("#unknown", "查看时间线");
  assert.match(await panel.textContent("#contribution-summary"), /可新增 1 条/);
  await panel.evaluate(() => {
    navigator.clipboard.writeText = async (text) => { window.copied = text; };
  });
  await panel.click("#copy-new");
  assert.match(await panel.evaluate(() => window.copied), /Inspect timeline.*查看时间线/);
  await panel.getByText("跨设备同步", { exact: true }).click();
  panel.on("dialog", (dialog) => dialog.accept());
  await panel.click("#upload");
  await panel.getByText("已写入浏览器同步存储").waitFor();
  await panel.click("[data-action=delete]");
  await check("#unknown", "Inspect timeline");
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
  await second.close();
  console.log("OK: manual translation popup and cross-tab updates");

  // 在隔离的测试扩展后台提供模型响应，不访问外部服务。
  await worker.evaluate(async () => {
    chrome.permissions.contains = (_, callback) => callback(true);
    globalThis.fetch = async (_, init) => {
      const { blocks } = JSON.parse(JSON.parse(init.body).messages[1].content);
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
  await options.waitForFunction(() => document.querySelector("#llm-cache-count").textContent === "2");
  await options.click("#llm-clear-cache");
  await options.waitForFunction(() => document.querySelector("#llm-cache-count").textContent === "0");
  assert.deepEqual(errors, []);
  console.log("OK: settings cache count and clear");
} finally {
  await context.close();
}

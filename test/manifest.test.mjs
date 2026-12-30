import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "src");
const manifest = JSON.parse(fs.readFileSync(path.join(srcDir, "manifest.json"), "utf8"));

test("manifest：侧边栏、设置页、权限与引用文件完整", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/);
  assert.equal(manifest.version, JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version);
  assert.ok(manifest.content_scripts[0].js.includes("js/readme-translator.js"));

  // 点击扩展图标打开右侧个人词库侧边栏
  assert.equal(manifest.action.default_title, "GithubCN 个人词库");
  assert.equal(manifest.side_panel.default_path, "sidepanel.html");
  assert.ok(manifest.permissions.includes("storage"));
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.deepEqual(manifest.optional_host_permissions, ["https://*/*", "http://*/*"]);

  assert.ok(manifest.permissions.includes("alarms"));
  assert.equal(manifest.options_ui.page, "options.html");
  assert.equal(manifest.options_ui.open_in_tab, true);

  const referencedFiles = [
    "dictionary/zh-CN.json",
    ...manifest.content_scripts[0].js,
    manifest.options_ui.page,
    manifest.side_panel.default_path,
    manifest.background.service_worker,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
  ];
  for (const file of referencedFiles) {
    assert.equal(fs.existsSync(path.join(srcDir, file)), true, `missing ${file}`);
  }

  // 选中文本后的悬浮图标使用扩展 icon，需要作为 Web 可访问资源暴露给 GitHub 页面
  const war = manifest.web_accessible_resources || [];
  const iconResource = war.flatMap((entry) => entry.resources || []).find((resource) => resource === "img/icon-48.png");
  assert.equal(iconResource, "img/icon-48.png");
  for (const entry of war) {
    for (const resource of entry.resources || []) {
      assert.equal(fs.existsSync(path.join(srcDir, resource)), true, `missing web accessible resource ${resource}`);
    }
  }

  for (const page of ["options.html", "sidepanel.html"]) {
    const html = fs.readFileSync(path.join(srcDir, page), "utf8");
    for (const match of html.matchAll(/(?:src|href)="(?!#)([^"]+)"/g)) {
      assert.equal(fs.existsSync(path.join(srcDir, match[1])), true, `${page} references missing ${match[1]}`);
    }
  }

  const optionsHtml = fs.readFileSync(path.join(srcDir, "options.html"), "utf8");
  assert.match(optionsHtml, /<h1>GithubCN 设置<\/h1>/);
  assert.equal(optionsHtml.includes('id="add-form"'), false, "个人词库不应再放在设置页");
  assert.equal(optionsHtml.includes('id="llm-form"'), true);

  const sidepanelHtml = fs.readFileSync(path.join(srcDir, "sidepanel.html"), "utf8");
  assert.match(sidepanelHtml, /id="tab-library"[^>]*>个人词库/);
  for (const id of ["add-form", "add-key", "add-value", "count", "empty", "list", "copy-snippet", "copy-json", "download-json", "import-text", "import-merge", "import-replace"]) {
    assert.equal(sidepanelHtml.includes(`id="${id}"`), true, `sidepanel.html missing #${id}`);
  }
});

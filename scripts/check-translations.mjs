import fs from "node:fs";
import { createHash } from "node:crypto";
import "../src/js/core.js";
import "../src/js/rich-text.js";
import "../src/js/dictionary.js";

const bytes = fs.readFileSync(new URL("../src/dictionary/zh-CN.json", import.meta.url));
const { maxBytes, validate } = globalThis.GithubCNDictionary;
if (bytes.length > maxBytes) throw new Error("词库超过 1 MiB");
const { version, entries } = validate(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
if (process.argv[2] === "--compare") {
  const base = fs.readFileSync(process.argv[3]);
  if (!bytes.equals(base) && version <= JSON.parse(base).version) {
    throw new Error("修改词库时需要递增 version");
  }
}
console.log("translation check passed: " + entries.length + " entries");

if (process.argv.includes("--manifest")) {
  const commit = process.env.GITHUB_SHA;
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("缺少发布提交");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const manifest = { schema: 1, version, entries: entries.length, commit, sha256 };
  fs.writeFileSync("manifest.json", JSON.stringify(manifest, null, 2) + "\n");
}

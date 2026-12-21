import compressing from "compressing";
import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publishToEdgeStore, resolveAuthConfig } from "./publish-edge.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(rootDir, "src");
const zipPath = path.join(rootDir, "dist.zip");

dotenv.config({ path: path.join(rootDir, ".env") });

const zipOnly = process.argv.includes("--zip-only") || process.env.DRY_RUN === "1";

// ignoreBase: true 让 manifest.json 位于压缩包根目录（Edge 商店要求）
await compressing.zip.compressDir(srcDir, zipPath, { ignoreBase: true });
console.log("已打包 dist.zip");

if (zipOnly) {
  console.log("DRY_RUN / --zip-only：仅打包，不提交到 Edge 应用商店");
  process.exit(0);
}

const config = resolveAuthConfig(process.env);
if (!config.ok) {
  console.error(config.message);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.join(srcDir, "manifest.json"), "utf8"));
const notes = (process.env.PUBLISH_NOTES || `GithubCN ${manifest.version}`).trim();

try {
  await publishToEdgeStore({
    env: { ...process.env, PUBLISH_NOTES: notes },
    zipPath,
  });
} catch (error) {
  console.error(`发布到 Edge 应用商店失败：${error && error.message ? error.message : error}`);
  process.exit(1);
}
